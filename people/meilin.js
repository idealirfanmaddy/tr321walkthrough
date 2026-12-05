// The tutor: "meilin_rigged.glb", already skinned to a skeleton with the walkthrough's bone names (but its own proportions
// and joint positions, and no foot bones). Here it is scaled to the tutor's height, each body part is shifted onto the
// page's own joint positions, and the same vertices are weighted to the page's bones, so every pose the page drives
// (stand, walk, gesture) works unchanged. Its own materials and textures are kept.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

const V3 = THREE.Vector3, HEAD_TRIM = 0.14; // the scan's head (hair included) is large for her body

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
  for (const o of srcs) {
    const g = o.geometry, n = g.attributes.position.count, pos = new Float32Array(n * 3), nor = new Float32Array(n * 3), uv = new Float32Array(n * 2);
    const ji = g.attributes.skinIndex, jw = g.attributes.skinWeight, si = new Uint16Array(n * 4), sw = new Float32Array(n * 4), off = new V3();
    for (let i = 0; i < n; i++) {
      off.set(0, 0, 0);
      const acc = new Map();
      for (let k = 0; k < 4; k++) {
        const w = jw.getComponent(i, k); if (!w) continue;
        off.addScaledVector(delta[ji.getComponent(i, k)], w);
      }
      v.fromBufferAttribute(g.attributes.position, i).multiplyScalar(s).add(off).y -= bot * s;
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
      const top4 = [...acc].filter(([nm]) => bi.has(nm)).sort((a, b) => b[1] - a[1]).slice(0, 4), tot = top4.reduce((a, e) => a + e[1], 0) || 1;
      top4.forEach(([nm, w], k) => { si[i * 4 + k] = bi.get(nm); sw[i * 4 + k] = w / tot; });
    }
    const out = new THREE.BufferGeometry();
    out.setAttribute('position', new THREE.BufferAttribute(pos, 3)); out.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
    out.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    out.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(si, 4)); out.setAttribute('skinWeight', new THREE.BufferAttribute(sw, 4));
    out.setIndex(g.index ? new THREE.BufferAttribute(g.index.array, 1) : [...Array(n).keys()]);
    geos.push(out); mats.push(o.material);
  }
  // the joint shifts move the soles a little: put the lowest point back on the floor
  let low = 1e9; for (const g of geos) { const p = g.attributes.position; for (let i = 1; i < p.array.length; i += 3) low = Math.min(low, p.array[i]); }
  for (const g of geos) { const p = g.attributes.position; for (let i = 1; i < p.array.length; i += 3) p.array[i] -= low - 0.002; }
  const mesh = new THREE.SkinnedMesh(mergeGeometries(geos, true), mats);
  mesh.castShadow = true; mesh.receiveShadow = true; mesh.frustumCulled = false; mesh.name = 'glbPerson'; mesh.stats = {};
  return mesh;
}
