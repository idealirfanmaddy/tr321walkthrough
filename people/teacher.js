// The tutor: a static photo-scan ("Young Teacher On The Move" by restore50, CC BY 4.0) rigged to the walkthrough's posing
// skeleton. The scan is mid-stride, head turned to one side, a tablet in both hands. Here it is straightened into the
// skeleton's rest pose (legs and the free arm hanging straight, head facing forward) and weighted to its bones; the tablet
// and the arm holding it ride on the torso, so walking and the pointing gesture drive her like everyone else.
import * as THREE from 'three';

const V3 = THREE.Vector3, M4 = THREE.Matrix4;
// Landmarks measured on the scan in its canonical frame: turned to face +z, feet on y = 0, mirrored so the free arm is on +x
// (the gesture arm), in scan units (she is 1.90 tall there).
const TL = {
  yaw: -Math.PI / 4, k: 0.95,
  neck: [0, 1.56, 0], turn: -Math.PI / 2,                                                      // her face looks along +x
  S: [0.19, 1.49, 0], E: [0.26, 1.18, 0.05], W: [0.15, 1.19, 0.22], F: [0.06, 1.22, 0.33],       // free arm
  S2: [-0.19, 1.49, 0], E2: [-0.23, 1.23, 0.08], F2: [-0.1, 1.23, 0.3],                          // tablet arm
  R: { H: [0.09, 0.85, 0], K: [0.085, 0.5, 0.14], A: [0.03, 0.12, 0.24], heel: [0.03, 0.02, 0.19], toe: [0, 0.02, 0.47] },          // front leg
  L: { H: [-0.09, 0.85, 0], K: [-0.065, 0.5, -0.17], A: [-0.03, 0.15, -0.38], heel: [-0.03, 0.1, -0.48], toe: [-0.02, 0.01, -0.23] }, // back leg
};
const DOWN = new V3(0, -1, 0);

// colour classes from the scan's own texture
function texSampler(mat) {
  const img = mat.map.image, cv = document.createElement('canvas'); cv.width = img.width; cv.height = img.height;
  const cx = cv.getContext('2d', { willReadFrequently: true }); cx.drawImage(img, 0, 0);
  const px = cx.getImageData(0, 0, cv.width, cv.height).data, W = cv.width, H = cv.height, off = mat.map.offset, rep = mat.map.repeat;
  return (u, v) => {
    u = u * rep.x + off.x; v = v * rep.y + off.y; u -= Math.floor(u); v -= Math.floor(v);
    const k = (Math.min(H - 1, v * H | 0) * W + Math.min(W - 1, u * W | 0)) * 4;
    return [px[k], px[k + 1], px[k + 2]];
  };
}
const isDark = ([r, g, b]) => Math.max(r, g, b) + Math.min(r, g, b) < 90;
const isLight = ([r, g, b]) => Math.max(r, g, b) + Math.min(r, g, b) > 190 && Math.max(r, g, b) - Math.min(r, g, b) < 30; // paper and the tablet: grey, unsaturated

function segDist(p, a, b) {
  const ax = b.x - a.x, ay = b.y - a.y, az = b.z - a.z, px = p.x - a.x, py = p.y - a.y, pz = p.z - a.z;
  const t = Math.max(0, Math.min(1, (px * ax + py * ay + pz * az) / (ax * ax + ay * ay + az * az)));
  return Math.hypot(px - t * ax, py - t * ay, pz - t * az);
}
const about = (o, m) => new M4().makeTranslation(o.x, o.y, o.z).multiply(m).multiply(new M4().makeTranslation(-o.x, -o.y, -o.z));
const turnTo = (from, to) => new M4().makeRotationFromQuaternion(new THREE.Quaternion().setFromUnitVectors(from.clone().normalize(), to.clone().normalize()));

export function teacherPerson(J, gltf) {
  const bones = J.mesh.skeleton.bones, bi = new Map(bones.map((b, i) => [b.name, i]));
  gltf.scene.updateMatrixWorld(true);
  const meshes = []; gltf.scene.traverse((o) => { if (o.isMesh) meshes.push(o); });
  const mat = meshes[0].material, sample = texSampler(mat), uvName = ['uv', 'uv1', 'uv2', 'uv3'][mat.map.channel];
  const k = TL.k, L = (a) => new V3(...a).multiplyScalar(k);

  // 1. every vertex into the canonical frame (metres)
  const toC = new M4().makeRotationY(TL.yaw), mir = new M4().makeScale(-k, k, k);
  let minY = 1e9; for (const o of meshes) { const b = new THREE.Box3().setFromBufferAttribute(o.geometry.attributes.position).applyMatrix4(new M4().multiplyMatrices(toC, o.matrixWorld)); minY = Math.min(minY, b.min.y); }
  const W0 = new M4().multiplyMatrices(mir, new M4().makeTranslation(0, -minY, 0)).multiply(toC);
  const parts = meshes.map((o) => {
    const g = o.geometry, n = g.attributes.position.count, Mw = new M4().multiplyMatrices(W0, o.matrixWorld), Nm = new THREE.Matrix3().getNormalMatrix(Mw);
    const pos = [], nor = [], tan = [], col = [];
    const v = new V3();
    for (let i = 0; i < n; i++) {
      v.fromBufferAttribute(g.attributes.position, i).applyMatrix4(Mw); pos.push(v.clone());
      nor.push(v.clone().fromBufferAttribute(g.attributes.normal, i).applyMatrix3(Nm).normalize());
      const t = g.attributes.tangent; tan.push(t ? [new V3(t.getX(i), t.getY(i), t.getZ(i)).transformDirection(Mw), -t.getW(i)] : null); // mirrored: flip handedness
      col.push(sample(g.attributes[uvName].getX(i), g.attributes[uvName].getY(i)));
    }
    return { g, n, pos, nor, tan, col };
  });

  // 2. leg transforms, scan pose -> rest pose (the arms keep carrying the tablet, so the torso and arms stay as scanned)
  const T = { hips: new M4(), spine: new M4(), head: new M4(), gest: new M4() }, n0 = L(TL.neck);
  const S = L(TL.S), E = L(TL.E), F = L(TL.F);
  const legs = {};
  for (const s of ['L', 'R']) {
    const l = TL[s], H = L(l.H), K = L(l.K), A = L(l.A), heel = L(l.heel), toe = L(l.toe);
    T['th' + s] = about(H, turnTo(K.clone().sub(H), DOWN));
    const K1 = H.clone().addScaledVector(DOWN, K.distanceTo(H)), ankY = 0.085 * k, st = (K1.y - ankY) / A.distanceTo(K);
    T['sh' + s] = new M4().makeTranslation(K1.x, K1.y, K1.z).multiply(new M4().makeScale(1, st, 1)).multiply(turnTo(A.clone().sub(K), DOWN)).multiply(new M4().makeTranslation(-K.x, -K.y, -K.z));
    const A1 = new V3(K1.x, ankY, K1.z);
    T['ft' + s] = new M4().makeTranslation(A1.x, A1.y, A1.z).multiply(turnTo(toe.clone().sub(heel), new V3(0, 0, 1))).multiply(new M4().makeTranslation(-A.x, -A.y, -A.z));
    legs[s] = { H, K, A, heel, toe };
  }

  // 3. weights: nearest capsule surface; both arms and the tablet on one gesture bone (added at binding) under the torso,
  // so she can present the tablet; the scan's hands and paper are one surface, so they never come apart
  const cap = [
    ['hips', L([0, 0.7, 0]), L([0, 0.98, 0]), 0.13 * k], ['spine', L([0, 0.98, 0]), L([0, 1.5, 0]), 0.15 * k],
    ['gest', L(TL.S2).lerp(L(TL.E2), 0.25), L(TL.E2), 0.05 * k], ['gest', L(TL.E2), L(TL.F2), 0.05 * k],
    ['head', L([0, 1.58, 0]), L([0, 1.78, 0]), 0.09 * k],
    ['gest', S.clone().lerp(E, 0.25), E, 0.05 * k], ['gest', E, F, 0.045 * k],
  ];
  for (const s of ['L', 'R']) { const l = legs[s]; cap.push(['th' + s, l.H, l.K, 0.075 * k], ['sh' + s, l.K, l.A, 0.055 * k], ['ft' + s, l.heel.clone().lerp(l.A, 0.3), l.toe, 0.04 * k]); }
  const names = Object.keys(T), idx = new Map(names.map((n, i) => [n, i])), HEAD = idx.get('head'), SPINE = idx.get('spine'), GEST = idx.get('gest');
  const tabletBox = new THREE.Box3(L([-0.2, 1.05, 0.05]), L([0.2, 1.55, 0.5]));
  const ss = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
  for (const p of parts) {
    p.w = p.pos.map((v, i) => {
      const c = p.col[i], y = v.y / k, w = new Float32Array(names.length);
      if (isLight(c) && tabletBox.containsPoint(v)) { w[GEST] = 1; p.pin ||= new Set(); p.pin.add(i); return w; }
      const r = Math.hypot(v.x - n0.x, v.z - n0.z) / k;
      // hair: the skull's hair turns with the head; the long hair stays where it lies over the shoulder (the scan has no
      // blazer under it), twisting over a short span below the skull
      if (isDark(c) && y > 1.25 && r < 0.24 && !(v.z / k > 0.1 && y < 1.5) && v.x / k < 0.14) { const h = ss(1.56, 1.63, y); w[HEAD] = h; w[SPINE] = 1 - h; return w; }
      const d = new Map();
      for (const [b, a, e, rad] of cap) { const x = Math.max(0, segDist(v, a, e) - rad); if (!d.has(b) || x < d.get(b)) d.set(b, x); }
      const best = [...d].sort((a, b) => a[1] - b[1]).slice(0, 2);
      let sum = 0; for (const [b, x] of best) { const q = 1 / (x + 0.012) ** 4; w[idx.get(b)] += q; sum += q; }
      for (let j = 0; j < w.length; j++) w[j] /= sum;
      // the neck hands over from torso to head below the jaw; above it the whole head turns as one
      if (y > 1.57 && r < 0.2) { w.fill(0); w[HEAD] = 1; }
      else if (y > 1.45 && r < 0.15 && w[HEAD] + w[SPINE] > 0.5) { const h = ss(1.47, 1.56, y); w.fill(0); w[HEAD] = h; w[SPINE] = 1 - h; }
      return w;
    });
    // smooth over the surface so seams between colour classes don't tear
    const ix = p.g.index.array, nb = Array.from({ length: p.n }, () => []);
    for (let t = 0; t < ix.length; t += 3) for (let a = 0; a < 3; a++) { nb[ix[t + a]].push(ix[t + (a + 1) % 3]); nb[ix[t + (a + 1) % 3]].push(ix[t + a]); }
    for (let it = 0; it < 4; it++) {
      p.w = p.w.map((w, i) => { const o = Float32Array.from(w, (x) => x * 2); for (const j of nb[i]) for (let b = 0; b < o.length; b++) o[b] += p.w[j][b]; const s = o.reduce((a, b) => a + b, 0); return o.map((x) => x / s); });
    }
    // the tablet and both hands move as one piece, whatever touches it
    if (p.pin) for (const i of p.pin) { p.w[i].fill(0); p.w[i][GEST] = 1; }
  }

  // 4. straighten: the legs by blending their bone transforms, the head and hair by a twist about the neck
  // (a true rotation by the head share, so a half-turned strand keeps its distance from the neck), soles onto the floor
  const Ms = names.map((n) => T[n]);
  let floor = 1e9;
  for (const p of parts) {
    p.rp = new Float32Array(p.n * 3); p.rn = new Float32Array(p.n * 3); p.rt = new Float32Array(p.n * 4);
    const m = new M4(), v = new V3(), tw = new M4();
    p.pos.forEach((x, i) => {
      const e = m.elements.fill(0), w = p.w[i];
      w.forEach((q, b) => { if (q > 1e-4) { const f = Ms[b].elements; for (let j = 0; j < 16; j++) e[j] += q * f[j]; } });
      if (w[HEAD] > 1e-3) m.premultiply(about(n0, tw.makeRotationY(TL.turn * w[HEAD])));
      v.copy(x).applyMatrix4(m); p.rp.set([v.x, v.y, v.z], i * 3); floor = Math.min(floor, v.y);
      const n = p.nor[i].clone().transformDirection(m); p.rn.set([n.x, n.y, n.z], i * 3);
      if (p.tan[i]) { const t = p.tan[i][0].clone().transformDirection(m); p.rt.set([t.x, t.y, t.z, p.tan[i][1]], i * 4); }
    });
  }

  // 5. one skinned geometry on the posing skeleton
  const geos = parts.map((p) => {
    for (let i = 1; i < p.rp.length; i += 3) p.rp[i] -= floor;
    const g = new THREE.BufferGeometry(), si = new Uint16Array(p.n * 4), sw = new Float32Array(p.n * 4);
    p.w.forEach((w, i) => {
      const top = [...w].map((q, b) => [b, q]).sort((a, b) => b[1] - a[1]).slice(0, 4), s = top.reduce((a, e) => a + e[1], 0) || 1;
      top.forEach(([b, q], j) => { si[i * 4 + j] = names[b] === 'gest' ? bones.length : bi.get(names[b]); sw[i * 4 + j] = q / s; });
    });
    g.setAttribute('position', new THREE.BufferAttribute(p.rp, 3)); g.setAttribute('normal', new THREE.BufferAttribute(p.rn, 3));
    if (p.g.attributes.tangent) g.setAttribute('tangent', new THREE.BufferAttribute(p.rt, 4));
    for (const u of ['uv', 'uv1', 'uv2', 'uv3']) if (p.g.attributes[u]) g.setAttribute(u, p.g.attributes[u]);
    g.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(si, 4)); g.setAttribute('skinWeight', new THREE.BufferAttribute(sw, 4));
    const ix = p.g.index.array.slice(); for (let t = 0; t < ix.length; t += 3) { const a = ix[t + 1]; ix[t + 1] = ix[t + 2]; ix[t + 2] = a; } // mirrored: keep faces outward
    g.setIndex(new THREE.BufferAttribute(ix, 1));
    return g;
  });
  const mesh = new THREE.SkinnedMesh(geos.length > 1 ? mergeAll(geos) : geos[0], mat);
  mesh.castShadow = true; mesh.receiveShadow = true; mesh.frustumCulled = false; mesh.name = 'glbPerson';
  mesh.stats = {};
  mesh.gestAt = S.clone().lerp(L(TL.S2), 0.5).setY(S.y - 0.06 * k - floor); // between the shoulders: arms and tablet pivot here
  return mesh;
}
function mergeAll(geos) {
  // same attributes on every part, so a plain concatenation does
  const out = new THREE.BufferGeometry(); let off = 0; const idx = [];
  for (const name of Object.keys(geos[0].attributes)) {
    const a0 = geos[0].attributes[name], arr = new a0.array.constructor(geos.reduce((s, g) => s + g.attributes[name].array.length, 0));
    let o = 0; for (const g of geos) { arr.set(g.attributes[name].array, o); o += g.attributes[name].array.length; }
    out.setAttribute(name, new THREE.BufferAttribute(arr, a0.itemSize, a0.normalized));
  }
  for (const g of geos) { for (const i of g.index.array) idx.push(i + off); off += g.attributes.position.count; }
  out.setIndex(off > 65535 ? new THREE.Uint32BufferAttribute(idx, 1) : new THREE.Uint16BufferAttribute(idx, 1));
  return out;
}
