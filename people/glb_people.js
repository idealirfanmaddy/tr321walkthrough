// GLB people for the walkthrough.
//
// The walkthrough poses every person with its own small skeleton (hips, spine, head, ua/fa, th/sh/ft per side: figureBones in the
// page). This module swaps each person's simple mesh for a real model bound to that same skeleton, so every pose, desk reach, walk
// and collision check keeps working unchanged:
//   1. the model's Mixamo skeleton is posed into the walkthrough's rest pose (arms and legs straight down, joints exactly where the
//      posing skeleton has them, limb lengths matched), and the skinned vertices are baked in that pose;
//   2. each vertex's Mixamo weights are summed onto the posing skeleton's bones (Spine*/Shoulder -> spine, Arm -> ua, ...);
//   3. new hair is fitted to the baked head and weighted to the head bone.
// The female model has no rig: it is rigged to the male skeleton first (male skeleton fitted to her pose and size, weights copied
// from the nearest male vertices).
// Base models (both CC BY 4.0, credited in the page): "Rigged T-Pose Human Male w 50 Face Blendshapes" by Mike Alger and
// "Cute Korean Girl Full Body 3D Model" by HackNetAyush, both on Sketchfab.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import * as SkeletonUtils from 'three/addons/utils/SkeletonUtils.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { rng, hairMat, headField, HAIR_BUILD } from './hair.js';
import { teacherPerson } from './teacher.js';
import { meilinPerson } from './meilin.js';

const V3 = THREE.Vector3, Q = THREE.Quaternion;
// the posing skeleton's bind pose (root space, scale 1): see figureBones() in the page
const P = { thX: 0.095, thY: 0.90, kneeY: 0.47, neckY: 1.50, armY: 1.392, uaL: 0.29, faL: 0.262, ua0: 0.198 };

// ---------- smart-casual looks ----------
const TOPS = [0x2c3e5c, 0x3a3d42, 0xb08a5e, 0x5c6448, 0x6e2f3a, 0xcfc6b4, 0x51657d, 0x2f4a3c, 0xe7e0d0, 0x8d8f93, 0x7b5a44, 0x1f2024, 0x94a3b8, 0x9c6b4e];
const UNDERS = [0xf1efe9, 0xb9cde0, 0x9a9ca0, 0x26272b, 0xe8e0cc, 0xd9d3c7];
const BOTTOMS = [0xb7a583, 0x2a3448, 0x3b3d42, 0xc8bea8, 0x5d6247, 0x2e3f5c, 0x6b6e73, 0x1e1f23, 0x8a7a63];
const SHOES = [[0x5a3a26, 0.45], [0x8a5a36, 0.5], [0x1c1c1e, 0.4], [0xeeeeea, 0.75], [0x2b3346, 0.6], [0x6b5a4e, 0.55]];
const SKINS = [0xf0d2bb, 0xe2b996, 0xcc9d76, 0xa97754, 0x7e5339];
// the walkthrough's hairstyle names -> styles built here ('orig' keeps the model's own hair, recoloured)
const STYLE_F = { long: 'orig', bob: 'bob', pony: 'ponytail', braid: 'braids', wavy: 'orig', twins: 'braids', pixie: 'pixie', space: 'spacebuns', lowbun: 'lowbun',
  halfup: 'longbob', longbangs: 'bob', sidelong: 'orig', bowl: 'longbob', hijab: 'hijab', bun: 'topbun' };
// every man keeps the GLB's own hair; they differ in colour
const STYLE_M = new Proxy({}, { get: () => 'orig' }); // the men keep the GLB's own hair, recoloured
const HAIR_M = [0x14110f, 0x241a13, 0x3a281b, 0x4f3623, 0x6b4a2d, 0x8a6a3f, 0xb08a52, 0xc9a96a, 0x1c1815, 0x30221a];

// ---------- skeleton helpers (Mixamo dolls) ----------
const boneKey = (n) => n.startsWith('mixamorig_') ? n.slice(10).replace(/(_\d+)+$/, '') : '';
const wpos = (b) => b.getWorldPosition(new V3());
function setWorldQuat(b, q) { const pq = b.parent.getWorldQuaternion(new Q()); b.quaternion.copy(pq.invert().multiply(q)); b.updateMatrixWorld(true); }
function aim(b, ref, target) { // turn b about its joint so the world point ref (which moves with b) swings onto the line to target
  const p = wpos(b), d0 = ref.clone().sub(p).normalize(), d1 = target.clone().sub(p).normalize();
  setWorldQuat(b, new Q().setFromUnitVectors(d0, d1).multiply(b.getWorldQuaternion(new Q())));
}
function setWorldPos(b, t) { b.position.copy(b.parent.worldToLocal(t.clone())); b.updateMatrixWorld(true); }
function place(parent, child, t) { aim(parent, wpos(child), t); setWorldPos(child, t); }
const mid = (a, b) => wpos(a).add(wpos(b)).multiplyScalar(0.5);
function makeDoll(scene) {
  const doll = SkeletonUtils.clone(scene), B = {}, all = [];
  doll.traverse((o) => { if (o.isBone) { all.push(o); const k = boneKey(o.name); if (k && !B[k]) B[k] = o; } });
  doll.updateMatrixWorld(true);
  const base = () => { const s = [doll.position.clone(), doll.quaternion.clone(), doll.scale.clone(), all.map((b) => [b.position.clone(), b.quaternion.clone(), b.scale.clone()])]; return () => { doll.position.copy(s[0]); doll.quaternion.copy(s[1]); doll.scale.copy(s[2]); all.forEach((b, i) => { b.position.copy(s[3][i][0]); b.quaternion.copy(s[3][i][1]); b.scale.copy(s[3][i][2]); }); doll.updateMatrixWorld(true); }; };
  return { doll, B, all, byName: new Map(all.map((b, i) => [b.name, i])), base };
}

// ---------- sources: a model's parts in bind space with Mixamo weights ----------
const KIND_M = { MikeAlger_Material: 'skin', 'MikeAlger_Material.1': 'acc', 'MikeAlger_Material.2': 'top', 'MikeAlger_Material.3': 'bottom', 'MikeAlger_Material.4': 'hair', 'MikeAlger_Material.5': 'under', 'MikeAlger_Material.6': 'shoe' };
const KIND_F = { Wolf3D_Body: 'hands', Wolf3D_Skin: 'skin', Wolf3D_Eye: 'eye', Wolf3D_Teeth: 'teeth', Wolf3D_Hair: 'hair', Wolf3D_Outfit_Top: 'top', Wolf3D_Outfit_Bottom: 'bottom', Wolf3D_Outfit_Footwear: 'shoe' };
function partFrom(mesh, kind, matrix) {
  const g = mesh.geometry, n = g.attributes.position.count, pos = new Float32Array(n * 3), nor = new Float32Array(n * 3), v = new V3(), nm = new THREE.Matrix3().getNormalMatrix(matrix);
  for (let i = 0; i < n; i++) {
    v.fromBufferAttribute(g.attributes.position, i).applyMatrix4(matrix); pos.set([v.x, v.y, v.z], i * 3);
    v.fromBufferAttribute(g.attributes.normal, i).applyMatrix3(nm).normalize(); nor.set([v.x, v.y, v.z], i * 3);
  }
  return { kind, n, pos, nor, uv: g.attributes.uv.array.slice(), index: g.index ? g.index.array.slice() : null, map: mesh.material.map, rough: mesh.material.roughness ?? 0.8 };
}
function maleSource(gltf) {
  const D = makeDoll(gltf.scene), parts = [], binv = D.all.map(() => new THREE.Matrix4());
  gltf.scene.updateMatrixWorld(true);
  gltf.scene.traverse((o) => {
    if (!o.isSkinnedMesh) return;
    const p = partFrom(o, KIND_M[o.material.name] ?? 'acc', o.bindMatrix);
    const si = o.geometry.attributes.skinIndex, sw = o.geometry.attributes.skinWeight, map = o.skeleton.bones.map((b) => D.byName.get(b.name));
    o.skeleton.bones.forEach((b, i) => binv[map[i]].copy(o.skeleton.boneInverses[i]));
    p.ji = new Uint16Array(p.n * 4); p.jw = new Float32Array(p.n * 4);
    for (let i = 0; i < p.n; i++) for (let k = 0; k < 4; k++) { p.ji[i * 4 + k] = map[si.getComponent(i, k)] ?? 0; p.jw[i * 4 + k] = sw.getComponent(i, k); }
    parts.push(p);
  });
  // glTF bind data here is in the skin's own space (centimetres, unrotated); move it to world space so the parts and the doll agree:
  // G = bone world at bind x inverse bind matrix is the same for every bone, so pos' = G pos and binv' = binv G^-1
  const hi = D.all.indexOf(D.B.Hips), G = new THREE.Matrix4().multiplyMatrices(D.B.Hips.matrixWorld, binv[hi]), Gi = G.clone().invert(), nm = new THREE.Matrix3().getNormalMatrix(G), v = new V3();
  for (const p of parts) for (let i = 0; i < p.n; i++) {
    v.fromArray(p.pos, i * 3).applyMatrix4(G).toArray(p.pos, i * 3);
    v.fromArray(p.nor, i * 3).applyMatrix3(nm).normalize().toArray(p.nor, i * 3);
  }
  binv.forEach((m) => m.multiply(Gi));
  return finish({ D, parts, binv, reset: D.base() });
}
function finish(src) { // the foot joint's height above the sole, in bind space
  const shoe = src.parts.filter((p) => p.kind === 'shoe'), D = src.D;
  src.reset();
  for (const side of ['Left', 'Right']) {
    let lo = 1e9; const f = wpos(D.B[side + 'Foot']);
    for (const p of shoe) for (let i = 0; i < p.n; i++) if (Math.sign(p.pos[i * 3]) === Math.sign(f.x)) lo = Math.min(lo, p.pos[i * 3 + 1]);
    src['footH' + side] = f.y - lo;
  }
  return src;
}
// linear blend skinning of a part with a set of bone matrices (Float32Array 16 per bone) -> positions, normals
function skin(p, M, outP = new Float32Array(p.n * 3), outN = new Float32Array(p.n * 3)) {
  const m = new Float32Array(16);
  for (let i = 0; i < p.n; i++) {
    m.fill(0);
    for (let k = 0; k < 4; k++) { const w = p.jw[i * 4 + k]; if (!w) continue; const o = p.ji[i * 4 + k] * 16; for (let e = 0; e < 16; e++) m[e] += w * M[o + e]; }
    const x = p.pos[i * 3], y = p.pos[i * 3 + 1], z = p.pos[i * 3 + 2];
    outP[i * 3] = m[0] * x + m[4] * y + m[8] * z + m[12]; outP[i * 3 + 1] = m[1] * x + m[5] * y + m[9] * z + m[13]; outP[i * 3 + 2] = m[2] * x + m[6] * y + m[10] * z + m[14];
    const a = p.nor[i * 3], b = p.nor[i * 3 + 1], c = p.nor[i * 3 + 2];
    let nx = m[0] * a + m[4] * b + m[8] * c, ny = m[1] * a + m[5] * b + m[9] * c, nz = m[2] * a + m[6] * b + m[10] * c; const L = Math.hypot(nx, ny, nz) || 1;
    outN[i * 3] = nx / L; outN[i * 3 + 1] = ny / L; outN[i * 3 + 2] = nz / L;
  }
  return [outP, outN];
}
function boneMatrices(src) {
  src.D.doll.updateMatrixWorld(true);
  const M = new Float32Array(src.D.all.length * 16), t = new THREE.Matrix4();
  src.D.all.forEach((b, i) => { t.multiplyMatrices(b.matrixWorld, src.binv[i]); M.set(t.elements, i * 16); });
  return M;
}

// The female model has no rig: fit a copy of the male skeleton to her (size, hip centre, arm and leg directions and lengths),
// then copy weights from the nearest male vertices in that pose.
function femaleSource(gltf, male) {
  gltf.scene.updateMatrixWorld(true);
  const parts = [];
  gltf.scene.traverse((o) => { if (o.isMesh && KIND_F[o.material.name]) parts.push(partFrom(o, KIND_F[o.material.name], o.matrixWorld)); });
  const pp = (k) => parts.filter((p) => p.kind === k);
  const top = (ps) => ps.reduce((m, p) => { for (let i = 0; i < p.n; i++) m = Math.max(m, p.pos[i * 3 + 1]); return m; }, -1e9);
  const fit = makeDoll(male.srcScene), B = fit.B, doll = fit.doll;
  // size: head tops match
  const maleTop = top(male.parts.filter((p) => p.kind === 'skin')), girlTop = top(pp('skin'));
  doll.scale.multiplyScalar(girlTop / maleTop); doll.updateMatrixWorld(true);
  // hip centre over hers
  const hj = mid(B.LeftUpLeg, B.RightUpLeg); let x0 = 1e9, x1 = -1e9, z0 = 1e9, z1 = -1e9;
  for (const p of pp('bottom')) for (let i = 0; i < p.n; i++) if (Math.abs(p.pos[i * 3 + 1] - hj.y) < 0.05) { x0 = Math.min(x0, p.pos[i * 3]); x1 = Math.max(x1, p.pos[i * 3]); z0 = Math.min(z0, p.pos[i * 3 + 2]); z1 = Math.max(z1, p.pos[i * 3 + 2]); }
  doll.position.add(new V3((x0 + x1) / 2 - hj.x, 0, (z0 + z1) / 2 - hj.z)); doll.updateMatrixWorld(true);
  const centroid = (ps, test) => { const c = new V3(); let n = 0; for (const p of ps) for (let i = 0; i < p.n; i++) { const x = p.pos[i * 3], y = p.pos[i * 3 + 1], z = p.pos[i * 3 + 2]; if (test(x, y, z)) { c.x += x; c.y += y; c.z += z; n++; } } return c.multiplyScalar(1 / Math.max(1, n)); };
  for (const [side, s] of [['Left', 1], ['Right', -1]]) {
    // arm: swing so the palm lands on her hand, then stretch the forearm and hand to her arm's length
    const hand = centroid(pp('hands'), (x) => x * s > 0.2), arm = wpos(B[side + 'Arm']);
    const palm = () => wpos(B[side + 'Hand']).lerp(wpos(B[side + 'HandMiddle1']), 0.5);
    aim(B[side + 'Arm'], palm(), hand);
    const k = hand.distanceTo(arm) / palm().distanceTo(arm);
    B[side + 'ForeArm'].position.multiplyScalar(k); B[side + 'Hand'].position.multiplyScalar(k); doll.updateMatrixWorld(true);
    // leg: swing so the ankle sits over her shoe's top, stretch to her leg's length, keep the foot flat
    const sh = pp('shoe'); let ylo = 1e9, yhi = -1e9; for (const p of sh) for (let i = 0; i < p.n; i++) if (p.pos[i * 3] * s > 0) { ylo = Math.min(ylo, p.pos[i * 3 + 1]); yhi = Math.max(yhi, p.pos[i * 3 + 1]); }
    const ank = centroid(sh, (x, y) => x * s > 0 && y > yhi - 0.35 * (yhi - ylo)), fq = B[side + 'Foot'].getWorldQuaternion(new Q());
    const ul = wpos(B[side + 'UpLeg']); aim(B[side + 'UpLeg'], wpos(B[side + 'Foot']), ank);
    const kl = ank.distanceTo(ul) / wpos(B[side + 'Foot']).distanceTo(ul);
    B[side + 'Leg'].position.multiplyScalar(kl); B[side + 'Foot'].position.multiplyScalar(kl); doll.updateMatrixWorld(true);
    setWorldQuat(B[side + 'Foot'], fq);
  }
  // male vertices in this pose, with their weights, on a grid
  const Mm = new Float32Array(fit.all.length * 16), t = new THREE.Matrix4();
  fit.all.forEach((b, i) => { t.multiplyMatrices(b.matrixWorld, male.binv[i]); Mm.set(t.elements, i * 16); });
  const pts = [], CELL = 0.035, grid = new Map(), key = (x, y, z) => x + ',' + y + ',' + z;
  for (const p of male.parts) { const [P2] = skin(p, Mm); for (let i = 0; i < p.n; i++) pts.push([P2[i * 3], P2[i * 3 + 1], P2[i * 3 + 2], p, i]); }
  pts.forEach((q, j) => { const k = key(Math.floor(q[0] / CELL), Math.floor(q[1] / CELL), Math.floor(q[2] / CELL)); (grid.get(k) || grid.set(k, []).get(k)).push(j); });
  for (const p of parts) {
    p.ji = new Uint16Array(p.n * 4); p.jw = new Float32Array(p.n * 4);
    for (let i = 0; i < p.n; i++) {
      const x = p.pos[i * 3], y = p.pos[i * 3 + 1], z = p.pos[i * 3 + 2], cx = Math.floor(x / CELL), cy = Math.floor(y / CELL), cz = Math.floor(z / CELL);
      let best = [];
      for (let R = 1; R <= 4 && best.length < 4; R++) {
        best = [];
        for (let a = -R; a <= R; a++) for (let b = -R; b <= R; b++) for (let c = -R; c <= R; c++) {
          const l = grid.get(key(cx + a, cy + b, cz + c)); if (!l) continue;
          for (const j of l) { const q = pts[j], d = (q[0] - x) ** 2 + (q[1] - y) ** 2 + (q[2] - z) ** 2; if (best.length < 6 || d < best[best.length - 1][0]) { best.push([d, j]); best.sort((u, v) => u[0] - v[0]); if (best.length > 6) best.pop(); } }
        }
      }
      const acc = new Map();
      for (const [d, j] of best) {
        const [, , , sp, si] = pts[j], w0 = 1 / (Math.sqrt(d) + 0.004) ** 2;
        for (let k = 0; k < 4; k++) { const w = sp.jw[si * 4 + k]; if (w) acc.set(sp.ji[si * 4 + k], (acc.get(sp.ji[si * 4 + k]) || 0) + w * w0); }
      }
      const top4 = [...acc].sort((u, v) => v[1] - u[1]).slice(0, 4), sum = top4.reduce((s, e) => s + e[1], 0) || 1;
      top4.forEach(([j, w], k) => { p.ji[i * 4 + k] = j; p.jw[i * 4 + k] = w / sum; });
    }
  }
  const binv = fit.all.map((b) => b.matrixWorld.clone().invert());
  return finish({ D: fit, parts, binv, reset: fit.base() });
}

// ---------- pose a source into the walkthrough's rest pose ----------
function restPose(src, sw) {
  src.reset();
  const { B, doll } = src.D;
  // scale so the torso (hip joints to the base of the neck) matches, then put the hip joints' midpoint in place
  const L = P.neckY - P.thY, k = L / (wpos(B.Neck).y - mid(B.LeftUpLeg, B.RightUpLeg).y);
  doll.scale.multiplyScalar(k); doll.updateMatrixWorld(true);
  doll.position.add(new V3(0, P.thY, 0).sub(mid(B.LeftUpLeg, B.RightUpLeg))); doll.updateMatrixWorld(true);
  const y0 = mid(B.LeftUpLeg, B.RightUpLeg).y, yn = wpos(B.Neck).y, f = (b) => (wpos(b).y - y0) / (yn - y0);
  const fS = f(B.Spine), f1 = f(B.Spine1), f2 = f(B.Spine2), nh = wpos(B.Head).distanceTo(wpos(B.Neck));
  const footQ = { Left: B.LeftFoot.getWorldQuaternion(new Q()), Right: B.RightFoot.getWorldQuaternion(new Q()) };
  const up = (y) => new V3(0, y, 0);
  // spine straight up, neck at the posing skeleton's head joint, head on top
  place(B.Hips, B.Spine, up(P.thY + fS * L)); place(B.Spine, B.Spine1, up(P.thY + f1 * L)); place(B.Spine1, B.Spine2, up(P.thY + f2 * L));
  place(B.Spine2, B.Neck, up(P.neckY)); place(B.Neck, B.Head, up(P.neckY + nh));
  for (const [side, s] of [['Left', 1], ['Right', -1]]) {
    const X = s * P.ua0 * sw, elbow = new V3(X, P.armY - P.uaL, 0);
    place(B[side + 'Shoulder'], B[side + 'Arm'], new V3(X, P.armY, 0));
    place(B[side + 'Arm'], B[side + 'ForeArm'], elbow);
    const palm = 0.5 * wpos(B[side + 'Hand']).distanceTo(wpos(B[side + 'HandMiddle1']));
    place(B[side + 'ForeArm'], B[side + 'Hand'], new V3(X, elbow.y - (P.faL - palm), 0));
    aim(B[side + 'Hand'], wpos(B[side + 'HandMiddle1']), wpos(B[side + 'Hand']).add(new V3(0, -1, 0)));
    setWorldPos(B[side + 'UpLeg'], new V3(s * P.thX, P.thY, 0));
    place(B[side + 'UpLeg'], B[side + 'Leg'], new V3(s * P.thX, P.kneeY, 0));
    place(B[side + 'Leg'], B[side + 'Foot'], new V3(s * P.thX, 0.003 + src['footH' + side] * k, 0));
    setWorldQuat(B[side + 'Foot'], footQ[side]);
  }
  return boneMatrices(src);
}
// Mixamo bone -> posing-skeleton bone. The model's Left is +x, which is the posing skeleton's R side.
function procOf(name) {
  const k = boneKey(name), sd = k.startsWith('Left') ? 'R' : k.startsWith('Right') ? 'L' : '';
  if (/ForeArm|Hand/.test(k)) return 'fa' + sd;
  if (/Arm$/.test(k)) return 'ua' + sd;
  if (/UpLeg/.test(k)) return 'th' + sd;
  if (/Leg$/.test(k)) return 'sh' + sd;
  if (/Foot|Toe/.test(k)) return 'ft' + sd;
  if (/Neck|Head|Eye/.test(k)) return 'head';
  if (/Spine|Shoulder/.test(k)) return 'spine';
  return 'hips';
}

// ---------- materials ----------
function meanOf(part, skinOnly) { // average linear colour of the texture under this part's UVs
  const img = part.map.image, key = img;
  const cv = meanOf.cv.get(key) || (() => { const c = document.createElement('canvas'); c.width = img.width; c.height = img.height; const g = c.getContext('2d', { willReadFrequently: true }); g.drawImage(img, 0, 0); const d = g.getImageData(0, 0, c.width, c.height).data; const r = { w: c.width, h: c.height, d }; meanOf.cv.set(key, r); return r; })();
  const lin = (c) => Math.pow(c / 255, 2.2), s = [0, 0, 0]; let n = 0;
  for (let i = 0; i < part.n; i += 2) {
    const x = Math.min(cv.w - 1, Math.max(0, part.uv[i * 2] * cv.w | 0)), y = Math.min(cv.h - 1, Math.max(0, part.uv[i * 2 + 1] * cv.h | 0)), o = (y * cv.w + x) * 4;
    const r = cv.d[o], g = cv.d[o + 1], b = cv.d[o + 2];
    if (skinOnly) { const mx = Math.max(r, g, b), mn = Math.min(r, g, b); if (!(r >= b && mx > 30 && (mx - mn) / mx > 0.15 && (mx - mn) / mx < 0.6)) continue; }
    s[0] += lin(r); s[1] += lin(g); s[2] += lin(b); n++; if (skinOnly) (meanOf.keep ||= []).push([lin(r), lin(g), lin(b)]);
  }
  if (skinOnly && meanOf.keep) { // skin: the even, lit skin only (brows, lips, shadows and stubble pull a plain mean down)
    const k = meanOf.keep; meanOf.keep = null; const L = (c) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
    k.sort((u, v) => L(u) - L(v)); const sel = k.slice(Math.floor(k.length * 0.45), Math.floor(k.length * 0.9));
    return [0, 1, 2].map((j) => sel.reduce((t, c) => t + c[j], 0) / Math.max(1, sel.length));
  }
  return s.map((x) => x / Math.max(1, n));
}
meanOf.cv = new Map();
function tintMat(map, hex, mean, rough) { // recolour, keeping the texture's light and dark (folds, seams, stitching)
  const m = new THREE.MeshStandardMaterial({ map, roughness: rough, metalness: 0, side: THREE.DoubleSide });
  m.onBeforeCompile = (sh) => {
    sh.uniforms.uTint = { value: new THREE.Color(hex) }; sh.uniforms.uMean = { value: mean };
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nuniform vec3 uTint; uniform float uMean;')
      .replace('#include <map_fragment>', '#include <map_fragment>\n  diffuseColor.rgb = uTint * clamp(pow(dot(diffuseColor.rgb, vec3(0.2126, 0.7152, 0.0722)) / uMean, 0.8), 0.3, 2.0);');
  };
  m.customProgramCacheKey = () => 'glbTint';
  return m;
}
function skinMat(map, ratio, full, rough = 0.62) { // shift the skin tone; on a shared atlas only skin-coloured texels change
  const m = new THREE.MeshStandardMaterial({ map, roughness: rough, metalness: 0, side: THREE.DoubleSide });
  m.onBeforeCompile = (sh) => {
    sh.uniforms.uRatio = { value: new THREE.Color(...ratio) }; sh.uniforms.uFull = { value: full ? 1 : 0 };
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nuniform vec3 uRatio; uniform float uFull;')
      .replace('#include <map_fragment>', `#include <map_fragment>
  { vec3 c = diffuseColor.rgb; float mx = max(c.r, max(c.g, c.b)), mn = min(c.r, min(c.g, c.b)), sat = (mx - mn) / max(mx, 1e-4);
    float k = max(uFull, smoothstep(0.08, 0.2, sat) * (1.0 - smoothstep(0.7, 0.85, sat)) * step(c.b, c.r) * smoothstep(0.004, 0.02, mx));
    diffuseColor.rgb *= mix(vec3(1.0), uRatio, k); }`);
  };
  m.customProgramCacheKey = () => 'glbSkin';
  return m;
}

// ---------- one person ----------
function lookFor(J, i, shuffled) {
  const fem = !!J.fem, o = J.opts || {}, r = rng((J.seed || i + 1) * 2654 + 31);
  const [T, U, Bt, S] = shuffled;
  let top = o.jacket ?? T[i % T.length], bottom = o.bottom ?? Bt[(i * 3 + 1) % Bt.length];
  if (!o.bottom && Math.abs(new THREE.Color(top).getHSL({}).l - new THREE.Color(bottom).getHSL({}).l) < 0.08) bottom = Bt[(i * 3 + 2) % Bt.length]; // top and trousers never the same tone
  const shoe = o.shoe != null ? [o.shoe, 0.45] : S[(i * 5 + 2) % S.length];
  const styleMap = fem ? STYLE_F : STYLE_M, style = styleMap[J.hairStyle] ?? (fem ? 'bob' : 'textured');
  return { fem, top, under: U[(i * 2 + 1) % U.length], bottom, shoe, skin: J.skin ?? SKINS[i % SKINS.length], hairC: fem ? (J.hairC ?? 0x2a1d15) : HAIR_M[(i * 7 + 3) % HAIR_M.length], style, seed: (J.seed || i + 1) * 13 + 5 };
}
function buildPerson(J, src, look) {
  const bones = J.mesh.skeleton.bones, bi = new Map(bones.map((b, i) => [b.name, i]));
  const sw = Math.abs(J['uaR'].position.x) / P.ua0;
  const M = restPose(src, sw);
  const toProc = src.D.all.map((b) => bi.get(procOf(b.name)) ?? 0);
  const geos = [], mats = [];
  const shared = src.shared || (src.shared = {});
  let headPts = null, topPts = null, mesh_tail = null;
  for (const p of src.parts) {
    if (p.kind === 'hair' && look.style !== 'orig') continue;
    if (p.kind === 'under' && look.fem) continue;
    const [pos, nor] = skin(p, M);
    // weights onto the posing skeleton
    const si = new Uint16Array(p.n * 4), sw4 = new Float32Array(p.n * 4);
    for (let i = 0; i < p.n; i++) {
      const acc = new Map();
      for (let k = 0; k < 4; k++) { const w = p.jw[i * 4 + k]; if (w) { const j = toProc[p.ji[i * 4 + k]]; acc.set(j, (acc.get(j) || 0) + w); } }
      const e = [...acc].sort((a, b) => b[1] - a[1]).slice(0, 4), s = e.reduce((t, x) => t + x[1], 0) || 1;
      e.forEach(([j, w], k) => { si[i * 4 + k] = j; sw4[i * 4 + k] = w / s; });
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
    g.setAttribute('uv', new THREE.BufferAttribute(p.uv, 2)); g.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(si, 4)); g.setAttribute('skinWeight', new THREE.BufferAttribute(sw4, 4));
    g.setIndex(p.index ? new THREE.BufferAttribute(p.index, 1) : [...Array(p.n).keys()]);
    geos.push(g);
    // material
    const mean = () => (p.mean ||= meanOf(p, false)), lum = (c) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
    let mat;
    if (p.kind === 'skin' || p.kind === 'hands') {
      const ref = p.skinRef ||= meanOf(p, true), t = new THREE.Color(look.skin), lr = lum(ref) || 1;
      // keep the texture's own warmth a little, so darker tones stay lifelike
      const lt = lum([t.r, t.g, t.b]), cl = (x) => Math.min(1.5, Math.max(0.2, x));
      mat = skinMat(p.map, [cl(t.r / ref[0] * 0.85 + 0.15 * lt / lr), cl(t.g / ref[1] * 0.85 + 0.15 * lt / lr), cl(t.b / ref[2] * 0.85 + 0.15 * lt / lr)], !!look.fem);
      if (p.kind === 'skin') headPts = pos;
    } else if (p.kind === 'eye' || p.kind === 'teeth') mat = shared[p.kind] ||= new THREE.MeshStandardMaterial({ map: p.map, roughness: 0.3 });
    else if (p.kind === 'top') { mat = tintMat(p.map, look.top, lum(mean()), 0.85); topPts = pos; }
    else if (p.kind === 'under') mat = tintMat(p.map, look.under, lum(mean()) * 1.3, 0.85);
    else if (p.kind === 'bottom') mat = tintMat(p.map, look.bottom, lum(mean()), 0.8);
    else if (p.kind === 'shoe') mat = tintMat(p.map, look.shoe[0], lum(mean()), look.shoe[1]);
    else if (p.kind === 'hair') mat = tintMat(p.map, look.hairC, lum(mean()), 0.7);
    else mat = shared.acc ||= new THREE.MeshStandardMaterial({ map: p.map, roughness: 0.7 });
    mats.push(mat);
  }
  // new hair, fitted to this head and carried by the head bone
  if (look.style !== 'orig' && headPts) {
    let ty = -1e9; for (let i = 1; i < headPts.length; i += 3) ty = Math.max(ty, headPts[i]);
    const hv = []; for (let i = 0; i < headPts.length; i += 3) if (headPts[i + 1] > ty - 0.235 && Math.abs(headPts[i]) < 0.14) hv.push(new V3(headPts[i], headPts[i + 1], headPts[i + 2]));
    const H = headField(hv), tv = [];
    if (topPts) for (let i = 0; i < topPts.length; i += 3) tv.push(new V3(topPts[i], topPts[i + 1], topPts[i + 2]));
    const cz = tv.reduce((a, v) => a + v.z, 0) / Math.max(1, tv.length);
    const body = {
      cz,
      shoulderY: (x) => tv.reduce((m, v) => Math.abs(v.x - x) < 0.015 && Math.abs(v.z - cz) < 0.06 ? Math.max(m, v.y) : m, 0),
      chestZ: (x, y) => tv.reduce((m, v) => Math.abs(v.x - x) < 0.02 && Math.abs(v.y - y) < 0.02 ? Math.max(m, v.z) : m, cz),
      backZ: (y) => tv.reduce((m, v) => Math.abs(v.x) < 0.05 && Math.abs(v.y - y) < 0.03 ? Math.min(m, v.z) : m, 9),
    };
    const pieces = HAIR_BUILD[look.style](H, body, look.seed), hi = bi.get('head');
    const byM = {};
    // head share per vertex: 1 on the scalp; hanging pieces hand over to the spine away from where they are tied
    let tailAt = null;
    for (const { g, m, hang } of pieces) {
      if (hang?.pivot) tailAt = hang.pivot;
      const ps = g.attributes.position, hw = new Float32Array(ps.count).fill(1), v = new V3();
      if (hang) for (let i = 0; i < ps.count; i++) hw[i] = hang(v.fromBufferAttribute(ps, i));
      g.setAttribute('hw', new THREE.BufferAttribute(hw, 1));
      (byM[m] ||= []).push(g);
    }
    const spi = tailAt ? bones.length : bi.get('spine'); // the plumb bone is added after binding (upgradePeople)
    if (tailAt) mesh_tail = tailAt.clone();
    const hm = { hair: () => { const h = hairMat(look.hairC, look.seed); h.roughness = look.fem ? 0.5 : 0.75; h.sheen = look.fem ? 0.5 : 0.15; return h; },
      tie: () => new THREE.MeshStandardMaterial({ color: look.fem ? 0x2b2b2b : 0x1c1c1c, roughness: 0.6 }),
      part: () => new THREE.MeshStandardMaterial({ color: new THREE.Color(look.skin).multiplyScalar(0.85), roughness: 0.8 }),
      cloth: () => new THREE.MeshStandardMaterial({ color: look.top === look.bottom ? 0x6b4f6e : [0x6b4f6e, 0x34506b, 0xb7a389, 0x7a3b45, 0x4d6858][look.seed % 5], roughness: 0.9, side: THREE.DoubleSide }) };
    for (const m in byM) {
      const g = mergeGeometries(byM[m].map((x) => { const y = x.index ? x : x.setIndex([...Array(x.attributes.position.count).keys()]); for (const a of Object.keys(y.attributes)) if (!['position', 'normal', 'uv', 'hw'].includes(a)) y.deleteAttribute(a); return y; }));
      const n = g.attributes.position.count, si = new Uint16Array(n * 4), sw4 = new Float32Array(n * 4);
      const hw = g.attributes.hw;
      for (let i = 0; i < n; i++) { const w = hw.getX(i); si[i * 4] = hi; sw4[i * 4] = w; si[i * 4 + 1] = spi; sw4[i * 4 + 1] = 1 - w; }
      g.deleteAttribute('hw');
      g.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(si, 4)); g.setAttribute('skinWeight', new THREE.BufferAttribute(sw4, 4));
      geos.push(g); mats.push(hm[m]());
    }
  }
  const geo = mergeGeometries(geos, true);
  geos.forEach((g) => g.dispose());
  const mesh = new THREE.SkinnedMesh(geo, mats);
  mesh.tailAt = mesh_tail;
  // body measures the page's posing uses: thigh underside (seat), torso depth (distance from the table), forearm girth (desk height)
  const ps = geo.attributes.position, sk = geo.attributes.skinIndex, X = Math.abs(J.uaR.position.x);
  let thR = 0, butt = 9, front = 0, faR = 0;
  for (let i = 0; i < ps.count; i++) {
    const n = bones[sk.getX(i)].name, x = ps.getX(i), y = ps.getY(i), z = ps.getZ(i);
    if (n[0] === 't' && y > 0.55 && y < 0.85) thR = Math.max(thR, -z);
    if (n === 'hips' && z < -0.06 && Math.abs(x) < 0.12) butt = Math.min(butt, y); // the seat of the trousers, not the crotch
    if ((n === 'spine' || n === 'hips') && y > 0.95 && y < 1.35 && Math.abs(x) < 0.12) front = Math.max(front, z);
    if (n[0] === 'f' && n[1] === 'a' && y > P.armY - P.uaL - 0.2 && y < P.armY - P.uaL - 0.04) faR = Math.max(faR, Math.hypot(Math.abs(x) - X, z));
  }
  mesh.stats = { thighR: Math.min(0.13, Math.max(thR, 0.92 - butt - 0.02) + 0.004), seatBack: Math.max(0, front - 0.115), handLift: Math.max(0, faR - 0.04) + 0.004 };

  mesh.castShadow = true; mesh.receiveShadow = true; mesh.frustumCulled = false; mesh.name = 'glbPerson';
  return mesh;
}

// An extra bone under one of the posing skeleton's bones, pivoting at the rest-space point `at`.
function extraBone(bones, inv, parentName, name, at, bindMatrix) {
  const pi = bones.findIndex((b) => b.name === parentName), parent = bones[pi], pInv = inv[pi];
  const o = at.clone().applyMatrix4(bindMatrix).applyMatrix4(pInv); // the pivot in the parent's own frame
  const bone = new THREE.Bone(); bone.name = name; bone.position.copy(o); parent.add(bone);
  return { bone, parent, pInv, inverse: new THREE.Matrix4().makeTranslation(-o.x, -o.y, -o.z).multiply(pInv) };
}
// A bone at the ponytail's tie: it rides with the head but keeps the body's upright orientation, so the tail hangs plumb.
function plumbBone(J, bones, inv, at, bindMatrix) {
  const { bone, parent: head, pInv: hInv, inverse } = extraBone(bones, inv, 'head', 'hairTail', at, bindMatrix);
  const X = new THREE.Quaternion(), v = new V3(), sc = new V3(), qh = new THREE.Quaternion(), qr = new THREE.Quaternion();
  new THREE.Matrix4().copy(bindMatrix).invert().multiply(new THREE.Matrix4().copy(hInv).invert()).decompose(v, X, sc); // head vs body at rest
  bone.updateMatrixWorld = function (force) {
    head.matrixWorld.decompose(v, qh, sc); J.root.matrixWorld.decompose(v, qr, sc);
    this.quaternion.copy(qh.invert()).multiply(qr).multiply(X);
    THREE.Bone.prototype.updateMatrixWorld.call(this, force);
  };
  return { bone, inverse };
}

// Swap every person over. people: the walkthrough's figures (J objects from makeFigure).
export async function upgradePeople(people, base = '') {
  const load = (u) => new GLTFLoader().loadAsync(base + u);
  const [gm, gf] = await Promise.all([load('people/models/rig_male.glb'), load('people/models/rpm_girl.glb')]);
  const male = maleSource(gm); male.srcScene = gm.scene;
  const female = femaleSource(gf, male);
  const r = rng(321), shuf = (a) => { a = a.slice(); for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
  const shuffled = [shuf(TOPS), shuf(UNDERS), shuf(BOTTOMS), shuf(SHOES)];
  const swap = (J, mesh, look) => {
    const old = J.mesh;
    const bones = old.skeleton.bones.slice(), inv = old.skeleton.boneInverses.slice();
    if (mesh.tailAt) { const t = plumbBone(J, bones, inv, mesh.tailAt, old.bindMatrix); bones.push(t.bone); inv.push(t.inverse); }
    if (mesh.gestAt) { // the tutor's arms and tablet: presented by the page's gesture amount (J.gest, set in poseFigure)
      const t = extraBone(bones, inv, 'spine', 'gestArm', mesh.gestAt, old.bindMatrix), b = t.bone;
      b.updateMatrixWorld = function (force) { const g = J.gest || 0; this.rotation.set(-0.22 * g, 0.3 * g, 0); THREE.Bone.prototype.updateMatrixWorld.call(this, force); }; // lifts the tablet and turns it towards the room
      bones.push(b); inv.push(t.inverse);
    }
    mesh.bind(new THREE.Skeleton(bones, inv), old.bindMatrix);
    old.parent.add(mesh); old.visible = false;
    J.simpleMesh = old; J.mesh = mesh; J.walkFix = null; J.look = look; Object.assign(J, mesh.stats);
  };
  people.forEach((J, i) => {
    if (J.opts?.model) return; // the tutor's own model, loaded after everyone else is in place
    const look = lookFor(J, i, shuffled);
    swap(J, buildPerson(J, look.fem ? female : male, look), look);
  });
  const tutors = people.filter((J) => J.opts?.model === 'meilin'), scans = people.filter((J) => J.opts?.model === 'teacher');
  if (tutors.length) {
    const gt = await load('people/models/meilin.glb');
    for (const J of tutors) {
      swap(J, meilinPerson(J, gt, 1.78), { fem: true, own: true }); // 1.78 m in the figure's own units: the previous tutor's height
    }
  }
  if (scans.length) {
    const gt = await load('people/models/teacher.glb');
    for (const J of scans) swap(J, teacherPerson(J, gt), { fem: true, own: true });
  }
  return people.length;
}
