// Hair for the GLB people: fits new hairstyles to a head mesh (a table of head distances by direction), and builds them.
import * as THREE from 'three';

export const ss = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
export const rng = (s) => () => ((s = Math.imul(s ^ (s >>> 15), 1 | s) + 0x6d2b79f5 | 0, ((s ^ (s >>> 7)) >>> 0) / 4294967296));

// Recolour a baked texture: keep its shading (folds, seams, stitching) as luminance, swap the hue.
export function retint(tex, hex, { contrast = 1, lift = 0 } = {}) {
  const img = tex.image, w = img.width, h = img.height;
  const cv = document.createElement('canvas'); cv.width = w; cv.height = h;
  const g = cv.getContext('2d'); g.drawImage(img, 0, 0);
  const d = g.getImageData(0, 0, w, h), p = d.data;
  let sum = 0; for (let i = 0; i < p.length; i += 4) sum += 0.2126 * p[i] + 0.7152 * p[i + 1] + 0.0722 * p[i + 2];
  const mean = sum / (p.length / 4) || 1, c = new THREE.Color(hex);
  // work in sRGB bytes; c is linear after setHex, convert back
  const cs = c.clone().convertLinearToSRGB();
  for (let i = 0; i < p.length; i += 4) {
    const L = (0.2126 * p[i] + 0.7152 * p[i + 1] + 0.0722 * p[i + 2]) / mean;
    const k = Math.max(0.25, Math.min(1.35, 1 + (L - 1) * contrast + lift));
    p[i] = Math.min(255, cs.r * 255 * k); p[i + 1] = Math.min(255, cs.g * 255 * k); p[i + 2] = Math.min(255, cs.b * 255 * k);
  }
  g.putImageData(d, 0, 0);
  const t = new THREE.CanvasTexture(cv);
  t.flipY = tex.flipY; t.colorSpace = THREE.SRGBColorSpace; t.wrapS = tex.wrapS; t.wrapT = tex.wrapT; t.anisotropy = 8;
  return t;
}

// Fine strand texture for hair: strands run along v.
export function strandTex(seed) {
  const W = 256, H = 256, cv = document.createElement('canvas'); cv.width = W; cv.height = H;
  const g = cv.getContext('2d'), r = rng(seed);
  g.fillStyle = '#d4d4d4'; g.fillRect(0, 0, W, H);
  for (let i = 0; i < 1400; i++) {
    const x = r() * W, v = 185 + r() * 70 | 0, a = 0.08 + r() * 0.18;
    g.strokeStyle = `rgba(${v},${v},${v},${a})`; g.lineWidth = 0.5 + r() * 0.9;
    g.beginPath(); g.moveTo(x, 0); g.bezierCurveTo(x + (r() - 0.5) * 6, H * 0.33, x + (r() - 0.5) * 6, H * 0.66, x + (r() - 0.5) * 4, H); g.stroke();
    g.beginPath(); g.moveTo(x - W, 0); g.lineTo(x - W, H); g.stroke();
  }
  const t = new THREE.CanvasTexture(cv); t.colorSpace = THREE.SRGBColorSpace; t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 8;
  return t;
}
export function hairMat(hex, seed, { along = 'v', rep = [10, 1] } = {}) {
  const map = strandTex(seed);
  if (along === 'u') { map.rotation = Math.PI / 2; map.center.set(0.5, 0.5); }
  map.repeat.set(rep[0], rep[1]);
  return new THREE.MeshPhysicalMaterial({ color: hex, map, roughness: 0.48, sheen: 0.6, sheenColor: new THREE.Color(hex).lerp(new THREE.Color(0xffffff), 0.35), sheenRoughness: 0.35, side: THREE.DoubleSide });
}

// The head as a table of distances from a centre, by direction (theta round the vertical, 0 = front; phi from the top),
// so new hair can be built to sit exactly on this head.
export function headField(skinVerts) {
  let top = -1e9; for (const v of skinVerts) top = Math.max(top, v.y);
  const upper = skinVerts.filter((v) => v.y > top - 0.12);
  const c = new THREE.Vector3(0, top - 0.105, upper.reduce((a, v) => a + v.z, 0) / upper.length - 0.005);
  const NT = 72, NP = 48, D = new Float32Array(NT * NP).fill(-1);
  for (const v of skinVerts) {
    const d = v.clone().sub(c), L = d.length(); if (L < 1e-4) continue;
    const th = (Math.atan2(d.x, d.z) + 2 * Math.PI) % (2 * Math.PI), ph = Math.acos(Math.max(-1, Math.min(1, d.y / L)));
    const i = Math.min(NT - 1, th / (2 * Math.PI) * NT | 0), j = Math.min(NP - 1, ph / Math.PI * NP | 0);
    D[j * NT + i] = Math.max(D[j * NT + i], L);
  }
  // fill empty bins from neighbours, then smooth
  for (let it = 0; it < 60; it++) {
    let empty = 0; const N = D.slice();
    for (let j = 0; j < NP; j++) for (let i = 0; i < NT; i++) if (D[j * NT + i] < 0) {
      let s = 0, n = 0;
      for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { const jj = j + dj; if (jj < 0 || jj >= NP) continue; const x = D[jj * NT + (i + di + NT) % NT]; if (x > 0) { s += x; n++; } }
      if (n) N[j * NT + i] = s / n; else empty++;
    }
    D.set(N); if (!empty) break;
  }
  for (let it = 0; it < 5; it++) {
    const N = D.slice();
    for (let j = 1; j < NP - 1; j++) for (let i = 0; i < NT; i++) {
      const k = j * NT + i;
      N[k] = (D[k] * 4 + D[j * NT + (i + 1) % NT] + D[j * NT + (i + NT - 1) % NT] + D[k + NT] + D[k - NT]) / 8;
    }
    D.set(N);
  }
  const at = (th, ph) => {
    const x = ((th / (2 * Math.PI)) % 1 + 1) % 1 * NT - 0.5, y = Math.max(0, Math.min(NP - 1.001, ph / Math.PI * NP - 0.5));
    const i0 = Math.floor(x), j0 = Math.floor(y), fx = x - i0, fy = y - j0, i1 = i0 + 1;
    const g = (i, j) => D[j * NT + ((i % NT) + NT) % NT];
    return (g(i0, j0) * (1 - fx) + g(i1, j0) * fx) * (1 - fy) + (g(i0, j0 + 1) * (1 - fx) + g(i1, j0 + 1) * fx) * fy;
  };
  const dir = (th, ph) => new THREE.Vector3(Math.sin(ph) * Math.sin(th), Math.cos(ph), Math.sin(ph) * Math.cos(th));
  const point = (th, ph, off = 0) => c.clone().addScaledVector(dir(th, ph), at(th, ph) + off);
  return { c, at, dir, point };
}

// a grid surface from a function (u, v) -> Vector3; u wraps round, v runs along the strands
export function gridGeo(nu, nv, fn) {
  const pos = [], uv = [], idx = [];
  for (let j = 0; j <= nv; j++) for (let i = 0; i <= nu; i++) { const p = fn(i / nu, j / nv); pos.push(p.x, p.y, p.z); uv.push(i / nu, 1 - j / nv); }
  for (let j = 0; j < nv; j++) for (let i = 0; i < nu; i++) {
    const a = j * (nu + 1) + i, b = a + 1, c = a + nu + 1, d = c + 1;
    idx.push(a, c, b, b, c, d);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx); g.computeVertexNormals();
  return g;
}

// the scalp cap: from the crown down to a hairline that is high at the forehead and low at the nape
// natural hairline: forehead, down at the temples, in front of and over the ears, low at the nape (degrees from the crown)
const HL = [[0, 0], [25, 0.08], [50, 0.45], [75, 0.7], [100, 0.72], [130, 0.82], [180, 1]];
export const hairline = (th, front = 52, back = 108) => {
  const a = Math.abs(((THREE.MathUtils.radToDeg(th) + 180) % 360 + 360) % 360 - 180);
  let k = 1; while (k < HL.length - 1 && HL[k][0] < a) k++;
  const [a0, f0] = HL[k - 1], [a1, f1] = HL[k], t = ss(0, 1, (a - a0) / (a1 - a0));
  return THREE.MathUtils.degToRad(front + (back - front) * (f0 + (f1 - f0) * t));
};
export function capGeo(H, { off = 0.008, lift = 0.006, front = 52, back = 108 } = {}) {
  return gridGeo(96, 30, (u, v) => {
    const th = u * 2 * Math.PI, ph = hairline(th, front, back) * v;
    return H.point(th, ph, (off + lift * (1 - v * v)) * (1 - 0.8 * ss(0.72, 1, v))); // the edge thins onto the scalp, no rim
  });
}


// ---------- hairstyle builders ----------
// Each returns [{ g: BufferGeometry (position, normal, uv), m: 'hair' | 'tie' | 'part' | 'cloth' }], in the head's own space.
// body: { cz, shoulderY(x), chestZ(x, y), backZ(y) } measured from the person's top, for styles that rest on the shoulders.
const D2R = THREE.MathUtils.degToRad;
// hang(p) -> 0..1: the head's share of a hanging piece (ponytail, braids) at point p; the rest follows the body
// (or, with hang.pivot, a bone at that point that stays plumb), so the hair hangs instead of swinging up when the head tilts
const out = (g, m = 'hair', hang = null) => ({ g, m, hang });
const hangFrom = (P, r0, r1) => (p) => 1 - ss(r0, r1, p.distanceTo(P));

function taperTube(curve, prof, segs = 48, rad = 14) {
  const g = new THREE.TubeGeometry(curve, segs, 1, rad, false), p = g.attributes.position, v = new THREE.Vector3();
  for (let i = 0; i <= segs; i++) {
    const c = curve.getPointAt(i / segs), r = prof(i / segs);
    for (let k = 0; k <= rad; k++) { const n = i * (rad + 1) + k; v.fromBufferAttribute(p, n).sub(c).multiplyScalar(r).add(c); p.setXYZ(n, v.x, v.y, v.z); }
  }
  g.computeVertexNormals();
  return g;
}
const sphereAt = (p, r, sx = 1, sy = 1, sz = 1, seg = [16, 12]) => new THREE.SphereGeometry(r, ...seg).scale(sx, sy, sz).translate(p.x, p.y, p.z);
function tieAt(p, dir, r, tube = r * 0.3) {
  const g = new THREE.TorusGeometry(r, tube, 8, 24), q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1), dir.clone().normalize());
  return g.applyQuaternion(q).translate(p.x, p.y, p.z);
}

// the straight-hanging curtain of a bob or long cut: from the widest point of the head down to yBot, tucked under at the ends
function curtain(H, { th0 = D2R(58), drop = 0.145, front = 0.03, off = 0.014, tuck = 0.016 } = {}) {
  return gridGeo(96, 32, (u, v) => {
    const th = th0 + u * (2 * Math.PI - 2 * th0), fr = Math.max(0, Math.cos(th));
    const yb = H.c.y - drop - front * fr, ytop = H.point(th, D2R(48), off - 0.002).y, y = ytop + (yb - ytop) * v;
    let R = 0;
    for (let ph = 48; ph <= 118; ph += 3) { const p = H.point(th, D2R(ph), off); if (p.y >= y) R = Math.max(R, Math.hypot(p.x - H.c.x, p.z - H.c.z)); }
    if (!R) R = 0.09;
    R += 0.004 + 0.01 * ss(0.2, 0.75, v) - tuck * ss(0.84, 1, v) ** 1.5 + 0.002 * Math.sin(th * 37);
    return new THREE.Vector3(H.c.x + R * Math.sin(th), y + 0.004 * ss(0.9, 1, v), H.c.z + R * Math.cos(th));
  });
}
function bangs(H, { half = 64, to = 70, off = 0.016 } = {}) {
  const tb = D2R(half);
  return gridGeo(48, 10, (u, v) => {
    const th = -tb + u * 2 * tb, p = H.point(th, D2R(34 + (to - 34 + 8 * (1 - Math.cos(th * 1.4))) * v), off + 0.004 * (1 - v));
    p.y += 0.002 * Math.sin(u * 61) * v; return p;
  });
}
function sweep(H, { from = -50, to = 55, ph0 = 40, dph = 9, amp = 0.014, off = 0.014 } = {}) {
  return gridGeo(32, 8, (u, v) => { const th = D2R(from + (to - from) * u), ph = D2R(ph0 - dph * v * (1 - 0.5 * u)); return H.point(th, ph, off + amp * Math.sin(Math.PI * u) * (1 - v)); });
}
function bunAt(H, th, ph, { r = 0.045, lift = 0.02, back = 0.02, tie = true } = {}) {
  const n = H.dir(th, D2R(ph)), P = H.point(th, D2R(ph), 0.01), c = P.clone().addScaledVector(n, r * 0.55).add(new THREE.Vector3(0, lift, -back * Math.cos(th) * 0));
  const res = [out(sphereAt(c, r, 1, 0.9, 0.95, [20, 14]))];
  if (tie) res.push(out(tieAt(P.clone().addScaledVector(n, r * 0.05), n, r * 0.8, r * 0.13), 'tie'));
  return res;
}

export const HAIR_BUILD = {
  // ---- women ----
  bob: (H) => [out(capGeo(H, { off: 0.011, lift: 0.01 })), out(curtain(H)), out(bangs(H))],
  longbob: (H) => [out(capGeo(H, { off: 0.011, lift: 0.01 })), out(curtain(H, { drop: 0.21, front: 0.035 })), out(sweep(H, { amp: 0.01 }))],
  pixie: (H) => [out(capGeo(H, { off: 0.01, lift: 0.012, front: 50, back: 104 })), out(sweep(H, { from: -60, to: 45, ph0: 44, dph: 14, amp: 0.012 }))],
  ponytail: (H, body) => {
    const res = [out(capGeo(H, { off: 0.006, lift: 0.003, front: 56, back: 114 }))];
    const th = Math.PI, P = H.point(th, D2R(66), 0.01), n = H.dir(th, D2R(66));
    const curve = new THREE.CatmullRomCurve3([P.clone().addScaledVector(n, -0.012), P.clone().addScaledVector(n, 0.024).add(new THREE.Vector3(0, -0.006, 0)),
      ...[[0.004, 0.06, 0.085, 0], [0.012, 0.2, 0.085, 0.034], [0.006, 0.32, 0.06, 0.026], [-0.004, 0.4, 0.045, 0.014]]
        .map(([x, dy, dz, r]) => new THREE.Vector3(H.c.x + x, P.y - dy, Math.min(P.z - dz, body.backZ(P.y - dy) - r - 0.008)))]);
    const prof = (t) => Math.max(0.004, 0.019 + 0.017 * Math.sin(Math.min(1, t * 2.2) * Math.PI / 2) * (1 - ss(0.35, 1, t)) - 0.013 * ss(0.75, 1, t) + 0.006 * (1 - ss(0, 0.06, t)));
    const hang = hangFrom(P, 0.02, 0.09); hang.pivot = P; // a ponytail swings from its tie and hangs plumb
    res.push(out(taperTube(curve, prof), 'hair', hang), out(tieAt(curve.getPointAt(0.07), curve.getTangentAt(0.07), 0.02, 0.008), 'tie'));
    return res;
  },
  braids: (H, body) => {
    const res = [out(capGeo(H, { off: 0.007, lift: 0.004, front: 51, back: 104 })),
      out(gridGeo(1, 20, (u, v) => H.point((u - 0.5) * 0.02, D2R(6 + 44 * v), 0.0095 + 0.004 * (1 - v))), 'part')];
    const up = new THREE.Vector3(0, 0, 1);
    for (const s of [-1, 1]) {
      const S = H.point(s * D2R(118), D2R(92), 0.006), x1 = H.c.x + s * 0.115, x2 = H.c.x + s * 0.135;
      const y1 = body.shoulderY(x1), y2 = body.shoulderY(x2);
      const curve = new THREE.CatmullRomCurve3([S, new THREE.Vector3(H.c.x + s * 0.085, S.y - 0.07, S.z - 0.005), new THREE.Vector3(x1, y1 + 0.028, body.cz),
        new THREE.Vector3(x2, y2 - 0.02, body.chestZ(x2, y2 - 0.05) + 0.03), new THREE.Vector3(x2, y2 - 0.13, body.chestZ(x2, y2 - 0.13) + 0.028),
        new THREE.Vector3(x2 - s * 0.005, y2 - 0.21, body.chestZ(x2, y2 - 0.2) + 0.028)]);
      const n = Math.round(curve.getLength() / 0.017), m = new THREE.Matrix4(), parts = [];
      for (let k = 0; k < n; k++) {
        const t = (k + 0.5) / n, p = curve.getPointAt(t), tg = curve.getTangentAt(t), side = new THREE.Vector3().crossVectors(tg, up).normalize();
        const r = 0.017 * (1 - 0.45 * t) * (t < 0.08 ? 0.85 + t * 2 : 1), alt = k % 2 ? 1 : -1;
        p.addScaledVector(side, alt * r * 0.38);
        const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), tg);
        const tilt = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3().crossVectors(tg, side).normalize(), alt * 0.55);
        m.compose(p, tilt.multiply(q), new THREE.Vector3(r * 0.95, r * 1.45, r * 0.8));
        parts.push(new THREE.SphereGeometry(1, 12, 8).applyMatrix4(m));
      }
      const hang = hangFrom(S, 0.03, 0.12);
      parts.forEach((g) => res.push(out(g, 'hair', hang)));
      res.push(out(tieAt(curve.getPointAt(1), curve.getTangentAt(1), 0.0085, 0.0038), 'tie', hang));
    }
    return res;
  },
  topbun: (H) => [out(capGeo(H, { off: 0.007, lift: 0.004, front: 52, back: 106 })), ...bunAt(H, Math.PI, 48, { r: 0.046, lift: 0.006 })],
  lowbun: (H) => [out(capGeo(H, { off: 0.007, lift: 0.004, front: 54, back: 112 })), out(gridGeo(1, 20, (u, v) => H.point(D2R(-14) + (u - 0.5) * 0.02, D2R(6 + 44 * v), 0.0095 + 0.004 * (1 - v))), 'part'), ...bunAt(H, Math.PI, 100, { r: 0.042 })],
  spacebuns: (H) => [out(capGeo(H, { off: 0.008, lift: 0.005, front: 54, back: 108 })), ...bunAt(H, D2R(-125), 40, { r: 0.034, lift: 0.008 }), ...bunAt(H, D2R(125), 40, { r: 0.034, lift: 0.008 })],
  hijab: (H) => {
    // covers the head, ears and neck, open for the face, draping out over the shoulders
    const dr = (th, ph) => { const a = Math.abs(((th + Math.PI) % (2 * Math.PI) + 2 * Math.PI) % (2 * Math.PI) - Math.PI); const fo = a < D2R(52) ? 1 : 0; return { fo, a }; };
    const f = (th, ph) => { const p = H.point(th, ph, 0.016 + 0.05 * ss(D2R(105), D2R(150), ph)); return p; };
    const back = gridGeo(80, 28, (u, v) => f(D2R(50) + u * D2R(260), D2R(150) * v));
    const top = gridGeo(24, 10, (u, v) => f(D2R(-50) + u * D2R(100), D2R(56) * v));
    const chin = gridGeo(24, 8, (u, v) => f(D2R(-50) + u * D2R(100), D2R(124) + D2R(26) * v));
    // rim round the face
    const rim = gridGeo(60, 2, (u, v) => { const t = u * 2 * Math.PI, th = D2R(50) * Math.sin(t), ph = D2R(90) - D2R(34) * Math.cos(t); return H.point(th, ph, 0.012 + 0.006 * v); });
    return [out(back, 'cloth'), out(top, 'cloth'), out(chin, 'cloth'), out(rim, 'cloth')];
  },
  // ---- men ----
  crop: (H) => [out(capGeo(H, { off: 0.011, lift: 0.012, front: 52, back: 112 })), out(sweep(H, { ph0: 50, dph: 8, amp: 0.012 }))],
  // short textured crop: tapered sides and nape, volume on top swept to one side with a soft, uneven edge
  textured: (H, body, seed = 7) => {
    const r = rng(seed), tex = gridGeo(40, 14, (u, v) => {
      const th = D2R(-70 + u * 140), ph = D2R(20 + 40 * v), bump = 0.006 * Math.sin(u * 53 + seed) * (0.5 + 0.5 * Math.sin(v * 9 + u * 7));
      return H.point(th, ph, 0.014 + 0.018 * (1 - v) * ss(0, 0.6, Math.abs(u - 0.35) * 2) + bump);
    });
    return [out(capGeo(H, { off: 0.008, lift: 0.006, front: 50, back: 104 })), out(tex)];
  },
  quiff: (H) => [out(capGeo(H, { off: 0.011, lift: 0.012, front: 52, back: 112 })), out(sweep(H, { from: -55, to: 55, ph0: 50, dph: 14, amp: 0.026, off: 0.013 }))],
  buzz: (H) => [out(capGeo(H, { off: 0.004, lift: 0.002, front: 52, back: 112 }))],
  slick: (H) => [out(capGeo(H, { off: 0.009, lift: 0.014, front: 52, back: 112 }))],
  manbun: (H) => [out(capGeo(H, { off: 0.008, lift: 0.004, front: 50, back: 98 })), ...bunAt(H, Math.PI, 56, { r: 0.05, lift: 0.004 })],
  curls: (H, body, seed = 7, big = 1) => {
    const r = rng(seed), res = [out(capGeo(H, { off: 0.01, lift: 0.006 * big, front: 52, back: 112 }))], parts = [];
    for (let i = 0; i < 400; i++) {
      const th = r() * 2 * Math.PI, ph = Math.acos(1 - r() * (1 - Math.cos(hairline(th, 52, 112) * 0.95)));
      const rad = (0.009 + r() * 0.008) * big, p = H.point(th, ph, (0.01 + 0.008 * r()) * big + (big - 1) * 0.02);
      parts.push(new THREE.IcosahedronGeometry(rad, 1).translate(p.x, p.y, p.z)); // 80 faces a curl
    }
    parts.forEach((g) => res.push(out(g)));
    return res;
  },
};
HAIR_BUILD.afro = (H, body, seed) => HAIR_BUILD.curls(H, body, seed, 1.6);
