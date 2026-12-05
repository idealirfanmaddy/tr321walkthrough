// The tutor: "meilin_rigged.glb", already skinned to a skeleton with the walkthrough's bone names (but its own proportions
// and joint positions, and no foot bones). Here it is scaled to the tutor's height, each body part is shifted onto the
// page's own joint positions, and the same vertices are weighted to the page's bones, so every pose the page drives
// (stand, walk, gesture) works unchanged. Its own materials and textures are kept.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { fitSleeve, sleeveTube, scanUVs } from './meilin_sleeve.js';

const V3 = THREE.Vector3, HEAD_TRIM = 0.14; // the scan's head (hair included) is large for her body
const ARM_IN = 0.068, ARM_OUT = 0.08; // metres from the arm's bone line: inside stays on the arm, outside goes to the torso
const GA = 'R', WRIST_T = 1.57; // the gesturing arm, and where its sleeve ends (0 shoulder, 1 elbow, 2 fingertip)

export function meilinPerson(J, gltf, height) {
  const pb = J.mesh.skeleton.bones, pinv = J.mesh.skeleton.boneInverses, bi = new Map(pb.map((b, i) => [b.name, i]));
  const joint = pb.map((_, i) => new V3().setFromMatrixPosition(new THREE.Matrix4().copy(pinv[i]).invert())); // page joints, rest, root space
  gltf.scene.updateMatrixWorld(true);
  const srcs = []; gltf.scene.traverse((o) => { if (o.isSkinnedMesh) srcs.push(o); });
  const sk = srcs[0].skeleton, gj = sk.bones.map((b) => b.getWorldPosition(new V3()));
  // the glb's rest pose is its bind pose; take vertices as stored, in the mesh's space
  let top = -1e9, bot = 1e9;
  for (const o of srcs) { const p = o.geometry.attributes.position; for (let i = 0; i < p.count; i++) { top = Math.max(top, p.getY(i)); bot = Math.min(bot, p.getY(i)); } }
  const s = height / (top - bot);
  const delta = sk.bones.map((b, k) => { const t = bi.get(b.name); return t === undefined ? new V3() : joint[t].clone().sub(gj[k].clone().multiplyScalar(s)); });
  const geos = [], mats = [], v = new V3(), ankle = 0.075, name = (k) => sk.bones[k].name;
  // where a source vertex lands: scaled, then moved with its bones onto the page's joints
  const place = (g, i, out) => {
    const ji = g.attributes.skinIndex, jw = g.attributes.skinWeight; out.fromBufferAttribute(g.attributes.position, i).multiplyScalar(s);
    for (let k = 0; k < 4; k++) { const w = jw.getComponent(i, k); if (w) out.addScaledVector(delta[ji.getComponent(i, k)], w); }
    out.y -= bot * s; return out;
  };
  // each arm as a bone line: shoulder → elbow → fingertip (the forearm-skinned vertex farthest from the elbow)
  const J3 = (nm) => joint[bi.get(nm)], hipY = J3('hips').y + 0.05, seg = new THREE.Line3(), q = new V3();
  const ARM = { L: ['uaL', 'faL'], R: ['uaR', 'faR'] }, line = {};
  for (const sd of 'LR') {
    const a = J3('ua' + sd), b = J3('fa' + sd), tip = b.clone(), p = new V3(); let far = 0;
    for (const o of srcs) {
      const g = o.geometry, ji = g.attributes.skinIndex, jw = g.attributes.skinWeight;
      for (let i = 0; i < g.attributes.position.count; i++) for (let k = 0; k < 4; k++) {
        if (name(ji.getComponent(i, k)) !== 'fa' + sd || jw.getComponent(i, k) < 0.5) continue;
        const d = place(g, i, p).distanceTo(b); if (d > far) { far = d; tip.copy(p); }
      }
    }
    line[sd] = [a, b, tip];
  }
  const armDist = (p, sd) => { const [a, b, c] = line[sd]; let d = seg.set(a, b).closestPointToPoint(p, true, q).distanceTo(p); return Math.min(d, seg.set(b, c).closestPointToPoint(p, true, q).distanceTo(p)); };
  // along the gesturing arm: 0 at the shoulder, 1 at the elbow, 2 at the fingertip
  const [ga, gb, gc] = line[GA], gab = gb.clone().sub(ga), gbc = gc.clone().sub(gb), tq = new V3();
  const armT = (p) => { const t = tq.copy(p).sub(ga).dot(gab) / gab.lengthSq(); return t <= 1 ? t : 1 + tq.copy(p).sub(gb).dot(gbc) / gbc.lengthSq(); };
  const smooth = (e0, e1, x) => { const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0))); return t * t * (3 - 2 * t); };
  for (const o of srcs) {
    const g = o.geometry, n = g.attributes.position.count, pos = new Float32Array(n * 3), nor = new Float32Array(n * 3), uv = new Float32Array(n * 2);
    const ji = g.attributes.skinIndex, jw = g.attributes.skinWeight, si = new Uint16Array(n * 4), sw = new Float32Array(n * 4);
    const tA = new Float32Array(n), shA = new Float32Array(n); // per vertex: place along the gesturing arm, and its share of that arm's weight
    for (let i = 0; i < n; i++) {
      const acc = new Map();
      place(g, i, v);
      let hw = 0; for (let k = 0; k < 4; k++) if (name(ji.getComponent(i, k)) === 'head') hw += jw.getComponent(i, k);
      if (hw) { const hj = joint[bi.get('head')], f = 1 - HEAD_TRIM * hw; v.set(hj.x + (v.x - hj.x) * f, hj.y + (v.y - hj.y) * f, hj.z + (v.z - hj.z) * f); } // a smaller head, from the neck
      pos.set([v.x, v.y, v.z], i * 3);
      nor.set([g.attributes.normal.getX(i), g.attributes.normal.getY(i), g.attributes.normal.getZ(i)], i * 3);
      if (g.attributes.uv) uv.set([g.attributes.uv.getX(i), g.attributes.uv.getY(i)], i * 2);
      // weights onto the page's bones; the foot (low on a shin) goes to the ankle bone so the shoe can tilt in a stride
      for (let k = 0; k < 4; k++) {
        const w = jw.getComponent(i, k); if (!w) continue;
        let nm = name(ji.getComponent(i, k));
        if (/^sh[LR]$/.test(nm)) { const f = 1 - Math.min(1, Math.max(0, (v.y - ankle) / 0.05)); if (f > 0) { const ft = 'ft' + nm[2]; acc.set(ft, (acc.get(ft) || 0) + w * f); } nm = nm; acc.set(nm, (acc.get(nm) || 0) + w * (1 - f)); continue; }
        acc.set(nm, (acc.get(nm) || 0) + w);
      }
      // the scan's skin lets the arm bones pull on the blazer front and sides: a vertex that is not on the arm itself
      // (farther than a sleeve's width from the bone line) hands its arm weight to the torso, so a raised hand leaves the blazer in place
      for (const side of 'LR') {
        let aw = 0; for (const b of ARM[side]) aw += acc.get(b) || 0;
        if (side === GA) { let tot = 0; for (const w of acc.values()) tot += w; tA[i] = armT(v); shA[i] = tot ? aw / tot : 0; }
        if (!aw) continue;
        const d = armDist(v, side);
        // the gesturing arm's sleeve is rebuilt (below), so nothing of the scan but its hand follows that arm
        const f = side === GA && !(tA[i] > WRIST_T - 0.02 && d < ARM_IN && aw > 0.5) ? 1 : smooth(ARM_IN, ARM_OUT, d);
        // the hand hangs by the thigh and the scan let the leg pull on it too: below the elbow, on the arm, only the arm moves it
        if (d < ARM_IN && v.y < line[side][1].y && aw > 0.5) { for (const b of [...acc.keys()]) if (!ARM[side].includes(b)) acc.delete(b); continue; }
        if (!f) continue;
        for (const b of ARM[side]) if (acc.has(b)) acc.set(b, acc.get(b) * (1 - f));
        const to = v.y < hipY ? 'hips' : 'spine'; acc.set(to, (acc.get(to) || 0) + aw * f);
      }
      const top4 = [...acc].filter(([nm]) => bi.has(nm)).sort((a, b) => b[1] - a[1]).slice(0, 4), tot = top4.reduce((a, e) => a + e[1], 0) || 1;
      top4.forEach(([nm, w], k) => { si[i * 4 + k] = bi.get(nm); sw[i * 4 + k] = w / tot; });
    }
    const out = new THREE.BufferGeometry();
    out.setAttribute('position', new THREE.BufferAttribute(pos, 3)); out.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
    out.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    out.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(si, 4)); out.setAttribute('skinWeight', new THREE.BufferAttribute(sw, 4));
    let index = g.index ? Array.from(g.index.array) : [...Array(n).keys()];
    // the gesturing arm's sleeve: the scan's is cut away and a separate one is built in its place, with this texture
    const samples = [];
    if (o.material.map && g.attributes.uv) for (let i = 0; i < n; i++) if (shA[i] >= 0.5 && tA[i] >= -0.25 && tA[i] <= WRIST_T) samples.push({ i, t: tA[i], sh: shA[i], p: new V3(pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2]), u: uv[i * 2], v: uv[i * 2 + 1] });
    if (samples.length > 500) {
      const fit = fitSleeve(samples, -0.2, WRIST_T), at = (t) => fit.reduce((a, e) => (Math.abs(e.t - t) < Math.abs(a.t - t) ? e : a));
      const cls = new Uint8Array(n);
      for (let i = 0; i < n; i++) {
        if (shA[i] < 0.02 || tA[i] < 0 || tA[i] > WRIST_T) continue;
        const f = at(tA[i]), dx = pos[i * 3] - f.cx, dz = pos[i * 3 + 2] - f.cz, r = Math.hypot(dx, dz);
        if (r > f.r + 0.03) continue;
        // the old sleeve is pressed flat against the body, into a closed blazer side (the new sleeve covers it at rest)
        cls[i] = 1; const wall = f.cx - Math.sign(ga.x) * f.r * (0.85 - 0.55 * smooth(0.8, 1.1, tA[i])); // the forearm hangs clear of the hip: pressed less deep
        if ((pos[i * 3] - wall) * Math.sign(ga.x) > 0) pos[i * 3] = wall;
      }
      // texture islands, so the new sleeve never samples across the atlas
      const par = new Int32Array(n).map((_, i) => i), root = (x) => { while (par[x] !== x) { par[x] = par[par[x]]; x = par[x]; } return x; };
      for (let t = 0; t < index.length; t += 3) { const r0 = root(index[t]); par[root(index[t + 1])] = r0; par[root(index[t + 2])] = r0; }
      for (const sm of samples) sm.island = root(sm.i);
      // a vertex moved by the gesturing arm (its hand) never shares a triangle with one that is not: that would stretch
      const gi = new Set([bi.get('ua' + GA), bi.get('fa' + GA)]), onArm = new Uint8Array(n);
      for (let i = 0; i < n; i++) { let w = 0; for (let k = 0; k < 4; k++) if (gi.has(si[i * 4 + k])) w += sw[i * 4 + k]; onArm[i] = w >= 0.5 ? 1 : 0; }
      const kept = [];
      for (let t = 0; t < index.length; t += 3) { const a = onArm[index[t]]; if (a === onArm[index[t + 1]] && a === onArm[index[t + 2]]) kept.push(index[t], index[t + 1], index[t + 2]); }
      index = kept;
      // textured only from the sleeve's outer faces: its inner face, against the body, was photographed in shadow
      const lit = samples.filter((sm) => { const f = at(sm.t), dx = sm.p.x - f.cx; return dx * Math.sign(ga.x) > -0.2 * Math.hypot(dx, sm.p.z - f.cz); });
      const tube = sleeveTube({ fit, line: line[GA], from: -0.12, to: WRIST_T + 0.03, uaI: bi.get('ua' + GA), faI: bi.get('fa' + GA), samples: lit });
      geos.push(tube); mats.push(o.material);
      o.material.side = THREE.DoubleSide; // where the old sleeve met the blazer, any gap shows the blazer's inside rather than through the body
    }
    out.setIndex(index);
    geos.push(out); mats.push(o.material);
  }
  // the joint shifts move the soles a little: put the lowest point back on the floor
  let low = 1e9; for (const g of geos) { const p = g.attributes.position; for (let i = 1; i < p.array.length; i += 3) low = Math.min(low, p.array[i]); }
  for (const g of geos) { const p = g.attributes.position; for (let i = 1; i < p.array.length; i += 3) p.array[i] -= low - 0.002; }
  const mesh = new THREE.SkinnedMesh(mergeGeometries(geos, true), mats);
  mesh.castShadow = true; mesh.receiveShadow = true; mesh.frustumCulled = false; mesh.name = 'glbPerson'; mesh.stats = { arm: line };
  return mesh;
}
