// The tutor's gesturing arm, remodelled. The scan's sleeve is fused to the blazer's side, so it cannot be lifted without
// dragging the blazer with it. Instead the scan's sleeve is cut away (people/meilin.js) and replaced here by a separate
// sleeve: a tube fitted to the scan's own sleeve (same centre line and girth), skinned to the upper arm and forearm only,
// and textured from the scan's own blazer texture (each triangle takes the UVs of the scan's sleeve under it).
import * as THREE from 'three';

const V3 = THREE.Vector3;
const SEG = 28, STEP = 0.04, CAP = 5, PAD = 0.006; // ring segments, ring spacing (arm units), cap rings, radius over the scan's sleeve

// fit the scan's sleeve: per slice of t (0 shoulder, 1 elbow, 2 fingertip), its centre in x/z and its girth
export function fitSleeve(samples, t0, t1) {
  const bins = [];
  for (let t = t0; t <= t1 + 1e-6; t += 0.1) bins.push({ t, pts: [] });
  for (const s of samples) { const k = Math.round((s.t - t0) / 0.1); if (bins[k]) bins[k].pts.push(s); }
  const fit = bins.map(({ t, pts }) => {
    const core = pts.filter((s) => s.sh > 0.7), use = core.length > 20 ? core : pts;
    if (use.length < 10) return null;
    const cx = use.reduce((a, s) => a + s.p.x, 0) / use.length, cz = use.reduce((a, s) => a + s.p.z, 0) / use.length;
    const ds = use.map((s) => Math.hypot(s.p.x - cx, s.p.z - cz)).sort((a, b) => a - b);
    return { t, cx, cz, r: ds[Math.floor(0.9 * (ds.length - 1))] };
  }).filter(Boolean);
  // a little smoothing along the arm, so the tube has no kinks
  return fit.map((f, i) => {
    const nb = fit.slice(Math.max(0, i - 1), i + 2);
    return { t: f.t, cx: nb.reduce((a, e) => a + e.cx, 0) / nb.length, cz: nb.reduce((a, e) => a + e.cz, 0) / nb.length, r: nb.reduce((a, e) => a + e.r, 0) / nb.length };
  });
}

// the sleeve tube: from a little above the shoulder (closed with a rounded cap) down to the wrist
export function sleeveTube({ fit, line, from, to, uaI, faI, samples }) {
  const [a, b, c] = line, at = (t) => {
    const f = fit.length === 1 ? fit[0] : fit.find((e, i) => i === fit.length - 1 || fit[i + 1].t > t);
    const i = fit.indexOf(f), g = fit[Math.min(fit.length - 1, i + 1)], k = g === f ? 0 : Math.min(1, Math.max(0, (t - f.t) / (g.t - f.t)));
    const p = t <= 1 ? a.clone().lerp(b, t) : b.clone().lerp(c, t - 1);
    return { p: new V3(f.cx + (g.cx - f.cx) * k, p.y, f.cz + (g.cz - f.cz) * k), r: f.r + (g.r - f.r) * k + PAD };
  };
  const rings = []; // { c, r, t }
  for (let t = from; t <= to + 1e-6; t += STEP) { const { p, r } = at(t); rings.push({ c: p, r, t }); }
  // the cap: rings shrinking over the top, along the arm's upward direction
  const top = rings[0], up = top.c.clone().sub(rings[1].c).normalize();
  for (let k = 1; k <= CAP; k++) { const ph = (k / CAP) * Math.PI / 2; rings.unshift({ c: top.c.clone().addScaledVector(up, top.r * Math.sin(ph) * 0.85), r: Math.max(0.002, top.r * Math.cos(ph)), t: top.t }); }
  const pos = [], si = [], sw = [], idx = [], ref = new V3(1, 0, 0);
  rings.forEach((rg, i) => {
    const nx = rings[Math.min(rings.length - 1, i + 1)].c, pv = rings[Math.max(0, i - 1)].c;
    const ax = nx.clone().sub(pv).normalize(), e1 = ref.clone().addScaledVector(ax, -ref.dot(ax)).normalize(), e2 = ax.clone().cross(e1);
    const wU = 1 - smooth(0.85, 1.15, rg.t);
    for (let j = 0; j < SEG; j++) {
      const th = (j / SEG) * Math.PI * 2, q = rg.c.clone().addScaledVector(e1, Math.cos(th) * rg.r).addScaledVector(e2, Math.sin(th) * rg.r);
      pos.push(q.x, q.y, q.z); si.push(uaI, faI, 0, 0); sw.push(wU, 1 - wU, 0, 0);
    }
  });
  for (let i = 0; i < rings.length - 1; i++) for (let j = 0; j < SEG; j++) {
    const A = i * SEG + j, B = i * SEG + (j + 1) % SEG, C = A + SEG, D = B + SEG;
    idx.push(A, C, B, B, C, D);
  }
  let g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(si, 4)); g.setAttribute('skinWeight', new THREE.Float32BufferAttribute(sw, 4));
  g.setIndex(idx); g.computeVertexNormals();
  // faces outward? (the ring order decides the winding)
  const n0 = new V3().fromBufferAttribute(g.attributes.normal, (CAP + 3) * SEG), p0 = new V3().fromBufferAttribute(g.attributes.position, (CAP + 3) * SEG);
  if (n0.dot(p0.sub(rings[CAP + 3].c)) < 0) { for (let i = 0; i < idx.length; i += 3) { const t = idx[i + 1]; idx[i + 1] = idx[i + 2]; idx[i + 2] = t; } g.setIndex(idx); g.computeVertexNormals(); }
  g = g.toNonIndexed();
  g.setAttribute('uv', new THREE.Float32BufferAttribute(scanUVs(g, samples), 2));
  g.setIndex([...Array(g.attributes.position.count).keys()]);
  return g;
}

// UVs from the scan's sleeve: each triangle takes the nearest scan vertex's texture island, and each corner the nearest
// scan vertex of that island, so no triangle stretches across the texture atlas
export function scanUVs(g, samples) {
  const CELL = 0.025, grid = new Map(), key = (x, y, z) => x + ',' + y + ',' + z, cell = (v) => [Math.floor(v.x / CELL), Math.floor(v.y / CELL), Math.floor(v.z / CELL)];
  for (const s of samples) { const k = key(...cell(s.p)); (grid.get(k) || grid.set(k, []).get(k)).push(s); }
  const near = (p, island) => {
    const [x, y, z] = cell(p);
    for (let R = 1; R <= 3; R++) {
      let best = null, bd = 1e9;
      for (let i = -R; i <= R; i++) for (let j = -R; j <= R; j++) for (let k = -R; k <= R; k++) for (const s of grid.get(key(x + i, y + j, z + k)) || []) {
        if (island !== undefined && s.island !== island) continue;
        const d = s.p.distanceToSquared(p); if (d < bd) { bd = d; best = s; }
      }
      if (best) return best;
    }
    return null;
  };
  const p = g.attributes.position, n = p.count, uv = new Float32Array(n * 2), A = new V3(), B = new V3(), C = new V3();
  for (let i = 0; i < n; i += 3) {
    A.fromBufferAttribute(p, i); B.fromBufferAttribute(p, i + 1); C.fromBufferAttribute(p, i + 2);
    const m = near(A.clone().add(B).add(C).divideScalar(3)); if (!m) continue;
    [A, B, C].forEach((q, k) => { const s = near(q, m.island) || m; uv[(i + k) * 2] = s.u; uv[(i + k) * 2 + 1] = s.v; });
  }
  return uv;
}

function smooth(e0, e1, x) { const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0))); return t * t * (3 - 2 * t); }
