import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { WATER_Y } from './landscape.js';
import { GeometryBatcher, TAU, makeRng } from './utils.js';

const HALF_BEAM = 0.132;
const STRIP_MATERIALS = ['hull', 'hull', 'white', 'white', 'keel', 'keel', 'keel'];

// x, beam factor, sheer height, chine height, keel height (boat-local, waterline near -0.055)
const STATIONS = [
  [-0.435, 0.78, 0.046, -0.052, -0.108],
  [-0.36, 0.94, 0.051, -0.052, -0.118],
  [-0.22, 1.0, 0.054, -0.052, -0.124],
  [-0.04, 1.0, 0.058, -0.053, -0.127],
  [0.14, 0.96, 0.062, -0.052, -0.124],
  [0.29, 0.86, 0.066, -0.05, -0.116],
  [0.375, 0.68, 0.073, -0.043, -0.101],
  [0.425, 0.44, 0.081, -0.034, -0.083],
  [0.45, 0.13, 0.088, -0.028, -0.062],
];

function rowPoint(station, row, side) {
  const [x, beam, deckY, chineY, keelY] = station;
  const W = HALF_BEAM * beam;
  switch (row) {
    case 0: return [x, deckY, side * W];
    case 1: return [x, deckY - 0.036, side * W * 0.998];
    case 2: return [x, deckY - 0.055, side * W * 0.975];
    case 3: return [x, deckY - 0.083, side * W * 0.923];
    case 4: return [x, chineY + 0.003, side * W * 0.738];
    case 5: return [x, keelY + 0.043, side * W * 0.57];
    case 6: return [x, keelY + 0.014, side * W * 0.28];
    default: return [x, keelY, 0];
  }
}

function stationAt(x) {
  if (x <= STATIONS[0][0]) return STATIONS[0].slice();
  const last = STATIONS[STATIONS.length - 1];
  if (x >= last[0]) return last.slice();
  for (let i = 0; i < STATIONS.length - 1; i += 1) {
    const a = STATIONS[i];
    const b = STATIONS[i + 1];
    if (x <= b[0]) {
      const t = (x - a[0]) / (b[0] - a[0]);
      return a.map((v, k) => v + (b[k] - v) * t);
    }
  }
  return last.slice();
}

function sheerAt(x) { return stationAt(x)[2]; }
function deckYAt(x) { return stationAt(x)[2] - 0.011; }
function WAt(x) { return HALF_BEAM * stationAt(x)[1]; }
function gunwaleTopAt(x) { return sheerAt(x) + 0.0046; }
function deckTiltAt(x) { return Math.atan2(deckYAt(x + 0.01) - deckYAt(x - 0.01), 0.02); }

// Piecewise-linear point on a longitudinal hull row, exactly on the hull face.
function hullRowAt(x, row, side = 1) {
  if (x <= STATIONS[0][0]) return rowPoint(STATIONS[0], row, side);
  const last = STATIONS[STATIONS.length - 1];
  if (x >= last[0]) return rowPoint(last, row, side);
  for (let i = 0; i < STATIONS.length - 1; i += 1) {
    const a = STATIONS[i];
    const b = STATIONS[i + 1];
    if (x <= b[0]) {
      const t = (x - a[0]) / (b[0] - a[0]);
      const pa = rowPoint(a, row, side);
      const pb = rowPoint(b, row, side);
      return [pa[0] + (pb[0] - pa[0]) * t, pa[1] + (pb[1] - pa[1]) * t, pa[2] + (pb[2] - pa[2]) * t];
    }
  }
  return rowPoint(last, row, side);
}

// Outboard hull half-width at height y (positive z magnitude), on the outer skin.
function hullZAt(x, y) {
  const pts = [];
  for (let r = 0; r <= 7; r += 1) pts.push(hullRowAt(x, r, 1));
  if (y >= pts[0][1]) return pts[0][2];
  for (let r = 0; r < 7; r += 1) {
    const a = pts[r];
    const b = pts[r + 1];
    if (y <= a[1] && y >= b[1]) {
      const span = a[1] - b[1] || 1e-6;
      return a[2] + (b[2] - a[2]) * ((a[1] - y) / span);
    }
  }
  return 0;
}

// ---------------------------------------------------------------------------
// Small geometry helpers (kept local to the boats module).
// ---------------------------------------------------------------------------

// A chamfered box: 6 faces + 12 edge bevels + 8 corner triangles = 44 triangles.
function bevelBox(w, h, d, c = 0) {
  if (!(c > 1e-6)) return new THREE.BoxGeometry(w, h, d);
  const hx = w / 2;
  const hy = h / 2;
  const hz = d / 2;
  const C = Math.min(c, hx * 0.95, hy * 0.95, hz * 0.95);
  const X = hx; const Y = hy; const Z = hz;
  const ix = hx - C; const iy = hy - C; const iz = hz - C;
  const tris = [];
  const tri = (a, b, c) => { tris.push(a, b, c); };
  const quad = (a, b, c, d) => { tri(a, b, c); tri(a, c, d); };
  for (const s of [-1, 1]) {
    const x = s * X;
    quad([x, -iy, -iz], [x, iy, -iz], [x, iy, iz], [x, -iy, iz]);
    const y = s * Y;
    quad([-ix, y, -iz], [ix, y, -iz], [ix, y, iz], [-ix, y, iz]);
    const z = s * Z;
    quad([-ix, -iy, z], [ix, -iy, z], [ix, iy, z], [-ix, iy, z]);
  }
  for (const sy of [-1, 1]) {
    for (const sz of [-1, 1]) {
      quad([-ix, sy * Y, sz * iz], [ix, sy * Y, sz * iz], [ix, sy * iy, sz * Z], [-ix, sy * iy, sz * Z]);
    }
  }
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      quad([sx * X, -iy, sz * iz], [sx * X, iy, sz * iz], [sx * ix, iy, sz * Z], [sx * ix, -iy, sz * Z]);
    }
  }
  for (const sx of [-1, 1]) {
    for (const sy of [-1, 1]) {
      quad([sx * X, sy * iy, -iz], [sx * X, sy * iy, iz], [sx * ix, sy * Y, iz], [sx * ix, sy * Y, -iz]);
    }
  }
  for (const sx of [-1, 1]) {
    for (const sy of [-1, 1]) {
      for (const sz of [-1, 1]) {
        tri([sx * X, sy * iy, sz * iz], [sx * ix, sy * Y, sz * iz], [sx * ix, sy * iy, sz * Z]);
      }
    }
  }
  const out = [];
  for (let t = 0; t < tris.length; t += 3) {
    let a = tris[t];
    let b = tris[t + 1];
    let c = tris[t + 2];
    const abx = b[0] - a[0]; const aby = b[1] - a[1]; const abz = b[2] - a[2];
    const acx = c[0] - a[0]; const acy = c[1] - a[1]; const acz = c[2] - a[2];
    const nx = aby * acz - abz * acy;
    const ny = abz * acx - abx * acz;
    const nz = abx * acy - aby * acx;
    const cx = a[0] + b[0] + c[0];
    const cy = a[1] + b[1] + c[1];
    const cz = a[2] + b[2] + c[2];
    if (nx * cx + ny * cy + nz * cz < 0) { const tmp = b; b = c; c = tmp; }
    out.push(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(out, 3));
  g.computeVertexNormals();
  return g;
}

// Loft a closed profile (array of rings, each ring an array of [x,y,z]) along the rings.
// Hard edges across the profile, smooth along the sweep; winding is fixed from the ring centres.
function loftRings(rings, { closed = true, smoothProfile = false, capStart = false, capEnd = false } = {}) {
  const n = rings.length;
  const m = rings[0].length;
  const pos = [];
  const mainIdx = [];
  const centroids = rings.map((ring) => {
    let x = 0; let y = 0; let z = 0;
    for (const p of ring) { x += p[0]; y += p[1]; z += p[2]; }
    return new THREE.Vector3(x / m, y / m, z / m);
  });
  const edges = closed ? m : m - 1;
  if (smoothProfile) {
    for (const ring of rings) for (const p of ring) pos.push(p[0], p[1], p[2]);
    for (let i = 0; i < n - 1; i += 1) {
      for (let k = 0; k < edges; k += 1) {
        const k2 = (k + 1) % m;
        const a = i * m + k; const b = i * m + k2; const c = (i + 1) * m + k2; const d = (i + 1) * m + k;
        mainIdx.push(a, b, c, a, c, d);
      }
    }
  } else {
    for (let k = 0; k < edges; k += 1) {
      const k2 = (k + 1) % m;
      const base = pos.length / 3;
      for (let i = 0; i < n; i += 1) {
        const p = rings[i][k];
        const q = rings[i][k2];
        pos.push(p[0], p[1], p[2], q[0], q[1], q[2]);
      }
      for (let i = 0; i < n - 1; i += 1) {
        const a = base + i * 2; const b = base + i * 2 + 1; const c = base + (i + 1) * 2 + 1; const d = base + (i + 1) * 2;
        mainIdx.push(a, b, c, a, c, d);
      }
    }
  }
  let vote = 0;
  const A = new THREE.Vector3(); const B = new THREE.Vector3(); const C = new THREE.Vector3();
  for (let t = 0; t < mainIdx.length; t += 3) {
    A.fromArray(pos, mainIdx[t] * 3); B.fromArray(pos, mainIdx[t + 1] * 3); C.fromArray(pos, mainIdx[t + 2] * 3);
    const nrm = B.clone().sub(A).cross(C.clone().sub(A));
    const fc = A.clone().add(B).add(C).multiplyScalar(1 / 3);
    let best = 0; let bd = Infinity;
    for (let i = 0; i < n; i += 1) {
      const d = fc.distanceToSquared(centroids[i]);
      if (d < bd) { bd = d; best = i; }
    }
    vote += Math.sign(nrm.dot(fc.sub(centroids[best])));
  }
  if (vote < 0) {
    for (let t = 0; t < mainIdx.length; t += 3) {
      const tmp = mainIdx[t + 1]; mainIdx[t + 1] = mainIdx[t + 2]; mainIdx[t + 2] = tmp;
    }
  }
  const idx = mainIdx.slice();
  const addCap = (ringIndex, outward) => {
    const ring = rings[ringIndex];
    const c = centroids[ringIndex];
    const base = pos.length / 3;
    pos.push(c.x, c.y, c.z);
    for (const p of ring) pos.push(p[0], p[1], p[2]);
    for (let k = 0; k < m; k += 1) {
      const k2 = (k + 1) % m;
      const a = base + 1 + k; const b = base + 1 + k2;
      A.fromArray(pos, base * 3); B.fromArray(pos, a * 3); C.fromArray(pos, b * 3);
      const nrm = B.clone().sub(A).cross(C.clone().sub(A));
      if (nrm.dot(outward) >= 0) idx.push(base, a, b); else idx.push(base, b, a);
    }
  };
  if (capStart && n > 1) addCap(0, centroids[0].clone().sub(centroids[1]));
  if (capEnd && n > 1) addCap(n - 1, centroids[n - 1].clone().sub(centroids[n - 2]));
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

function makeWakeTexture() {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 128;
  const ctx = canvas.getContext('2d');
  ctx.clearRect(0, 0, 256, 128);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  // Two feathered arms opening behind the boat, plus a bright prop wash.
  for (const side of [-1, 1]) {
    for (let strand = 0; strand < 4; strand += 1) {
      ctx.beginPath();
      ctx.moveTo(232, 64 + side * 2);
      ctx.bezierCurveTo(190, 64 + side * (5 + strand * 2), 130, 64 + side * (17 + strand * 3), 12 + strand * 8, 64 + side * (27 + strand * 8));
      ctx.strokeStyle = `rgba(225, 251, 249, ${0.3 - strand * 0.055})`;
      ctx.lineWidth = 7 - strand * 1.35;
      ctx.shadowColor = 'rgba(180, 240, 240, .6)';
      ctx.shadowBlur = 8;
      ctx.stroke();
    }
  }
  ctx.shadowBlur = 0;
  const wash = ctx.createLinearGradient(20, 0, 238, 0);
  wash.addColorStop(0, 'rgba(220, 250, 248, 0)');
  wash.addColorStop(0.35, 'rgba(220, 250, 248, .18)');
  wash.addColorStop(0.72, 'rgba(230, 253, 251, .5)');
  wash.addColorStop(1, 'rgba(230, 253, 251, .72)');
  ctx.fillStyle = wash;
  ctx.beginPath();
  ctx.moveTo(236, 64);
  ctx.bezierCurveTo(176, 52, 86, 43, 6, 32);
  ctx.bezierCurveTo(62, 52, 118, 58, 168, 62);
  ctx.bezierCurveTo(120, 68, 62, 78, 22, 95);
  ctx.bezierCurveTo(96, 82, 180, 74, 236, 64);
  ctx.fill();

  const fade = ctx.createLinearGradient(0, 0, 256, 0);
  fade.addColorStop(0, 'rgba(0, 0, 0, 0)');
  fade.addColorStop(0.22, 'rgba(0, 0, 0, .32)');
  fade.addColorStop(0.5, 'rgba(0, 0, 0, .72)');
  fade.addColorStop(0.86, 'rgba(0, 0, 0, .95)');
  fade.addColorStop(1, 'rgba(0, 0, 0, .55)');
  ctx.globalCompositeOperation = 'destination-in';
  ctx.fillStyle = fade;
  ctx.fillRect(0, 0, 256, 128);
  ctx.globalCompositeOperation = 'source-over';

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.needsUpdate = true;
  return texture;
}

function buildBoat(materials, rng, config, wakeTexture) {
  const group = new THREE.Group();
  group.name = config.name;
  const batch = new GeometryBatcher();
  const M = materials;

  // ---------------------------------------------------------------------
  // Palette (reuses the shared harbor materials, no new materials added).
  // ---------------------------------------------------------------------
  const hullMat = (config.hullMaterial && M[config.hullMaterial]) || M.boatRed;
  const darkHull = M.boatRedDark;
  const white = M.boatWhite;
  const deckMat = M.boatDeck;
  const teak = M.woodBeam;
  const darkTeak = M.woodBeamDark;
  const spar = M.mast;
  const rope = M.rope;
  const tanRope = M.crateBand;
  const iron = M.iron;
  const brass = M.brass;
  const brassDark = M.brassDark;
  const coral = M.lifebuoy;
  const lit = M.windowLit;
  const glass = M.windowGlass;
  const crateMat = M.crate;
  const trimShade = M.trimShade;

  const Y = new THREE.Vector3(0, 1, 0);
  const Z_AXIS = new THREE.Vector3(0, 0, 1);
  const V = (x, y, z) => new THREE.Vector3(x, y, z);

  const add = (geometry, material, transform = {}) => batch.add(geometry, material, transform);
  const stripMat = (name) => (name === 'hull' ? hullMat : name === 'white' ? white : darkHull);

  // Oriented additive primitives (normals always face away from `ref`).
  const addTri = (material, a, b, c, ref) => {
    const pa = a; const pb = b; const pc = c;
    const va = V(...pa); const vb = V(...pb); const vc = V(...pc);
    const n = V(0, 0, 0).subVectors(vb, va).cross(V(0, 0, 0).subVectors(vc, va));
    const centroid = V(0, 0, 0).addVectors(va, vb).add(vc).multiplyScalar(1 / 3);
    let qb = pb; let qc = pc;
    if (n.dot(centroid.clone().sub(ref)) < 0) { qb = pc; qc = pb; }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute([...pa, ...qb, ...qc], 3));
    g.computeVertexNormals();
    add(g, material);
  };
  const addQuad = (material, a, b, c, d, ref) => { addTri(material, a, b, c, ref); addTri(material, a, c, d, ref); };

  const rod = (a, b, rA, rB = rA, radial = 6, mat = rope) => {
    const va = V(...a); const vb = V(...b);
    const dir = vb.clone().sub(va);
    const len = dir.length();
    if (len < 1e-6) return;
    const geom = new THREE.CylinderGeometry(rB, rA, len, radial, 1);
    const q = new THREE.Quaternion().setFromUnitVectors(Y, dir.normalize());
    const mid = va.clone().add(vb).multiplyScalar(0.5);
    const m = new THREE.Matrix4().compose(mid, q, new THREE.Vector3(1, 1, 1));
    batch.addWithMatrix(geom, mat, m);
  };
  const pipe = (points, radius, radial = 5, tubular = 20, closed = false) => {
    const curve = new THREE.CatmullRomCurve3(points.map((p) => V(...p)), closed, 'catmullrom', 0.5);
    return new THREE.TubeGeometry(curve, tubular, radius, radial, closed);
  };
  const lathe = (profile, segments = 10) => new THREE.LatheGeometry(profile.map(([r, y]) => new THREE.Vector2(r, y)), segments);

  // =====================================================================
  // 1. HULL — same stations, watertight skin, with added structure.
  // =====================================================================
  for (const side of [-1, 1]) {
    for (let s = 0; s < STATIONS.length - 1; s += 1) {
      const a = STATIONS[s];
      const b = STATIONS[s + 1];
      const ref = V((a[0] + b[0]) / 2, -0.02, 0);
      for (let r = 0; r < 7; r += 1) {
        addQuad(stripMat(STRIP_MATERIALS[r]), rowPoint(a, r, side), rowPoint(b, r, side), rowPoint(b, r + 1, side), rowPoint(a, r + 1, side), ref);
      }
      // inner bulwark face, facing the cockpit (reference is outside the hull)
      const dx = (a[0] + b[0]) / 2;
      const aTop = [a[0], a[2] - 0.004, side * (WAt(a[0]) - 0.008)];
      const aBot = [a[0], a[2] - 0.053, side * (WAt(a[0]) - 0.026)];
      const bTop = [b[0], b[2] - 0.004, side * (WAt(b[0]) - 0.008)];
      const bBot = [b[0], b[2] - 0.053, side * (WAt(b[0]) - 0.026)];
      addQuad(white, bTop, bBot, aBot, aTop, V(dx, 0.07, side * 0.25));
    }
  }

  // Transom (outer face) — same hull skin.
  {
    const s0 = STATIONS[0];
    const ref = V(-0.40, -0.01, 0);
    for (let r = 0; r < 6; r += 1) {
      addQuad(stripMat(STRIP_MATERIALS[r]), rowPoint(s0, r, -1), rowPoint(s0, r, 1), rowPoint(s0, r + 1, 1), rowPoint(s0, r + 1, -1), ref);
    }
    addTri(stripMat('keel'), rowPoint(s0, 6, -1), rowPoint(s0, 6, 1), rowPoint(s0, 7, 1), ref);
  }

  // Deck ribbon (same outline as before, slight camber left in the stations).
  for (let s = 0; s < STATIONS.length - 1; s += 1) {
    const a = STATIONS[s];
    const b = STATIONS[s + 1];
    const dx = (a[0] + b[0]) / 2;
    const aL = [a[0], a[2] - 0.011, -(WAt(a[0]) - 0.017)];
    const aR = [a[0], a[2] - 0.011, WAt(a[0]) - 0.017];
    const bL = [b[0], b[2] - 0.011, -(WAt(b[0]) - 0.017)];
    const bR = [b[0], b[2] - 0.011, WAt(b[0]) - 0.017];
    addQuad(deckMat, aL, aR, bR, bL, V(dx, deckYAt(dx) - 0.05, 0));
  }

  // Continuous white gunwale cap sweeping the whole sheer line.
  {
    const GUNWALE = [
      [-0.0105, -0.0108], [0.0030, -0.0108], [0.0050, -0.0078], [0.0050, -0.0045],
      [0.0046, 0.0], [0.0050, 0.0045], [0.0050, 0.0078], [0.0030, 0.0108], [-0.0105, 0.0108],
    ];
    const xs = STATIONS.map((s) => s[0]);
    for (const side of [-1, 1]) {
      const rings = xs.map((x) => {
        const cy = gunwaleTopAt(x);
        const cz = side * WAt(x);
        return GUNWALE.map(([dy, dz]) => [x, cy + dy, cz + dz]);
      });
      add(loftRings(rings, { capStart: true, capEnd: true }), white);
    }
  }

  // Teak transom cap closing the gunwale ends, plus aft frame & name board.
  {
    const capW = 2 * (WAt(STATIONS[0][0]) + 0.0108 + 0.0015);
    add(bevelBox(0.015, 0.008, capW, 0.0024), teak, { position: [-0.432, 0.0494, 0] });
    // name board with trim rails and brass screws
    add(bevelBox(0.008, 0.030, 0.090, 0.002), crateMat, { position: [-0.4388, 0.011, 0] });
    add(bevelBox(0.0045, 0.0045, 0.094, 0.0012), tanRope, { position: [-0.4422, 0.0236, 0] });
    add(bevelBox(0.0045, 0.0045, 0.094, 0.0012), tanRope, { position: [-0.4422, -0.0018, 0] });
    for (const sy of [-1, 1]) {
      for (const sz of [-1, 1]) {
        add(new THREE.CylinderGeometry(0.0021, 0.0021, 0.0028, 6), brass, {
          position: [-0.4426, 0.011 + sy * 0.0112, sz * 0.036],
          rotation: [0, 0, Math.PI / 2],
        });
      }
    }
    // aft frame posts & lower rail
    for (const sz of [-1, 1]) {
      add(bevelBox(0.0075, 0.074, 0.013, 0.002), teak, { position: [-0.4382, 0.0085, sz * 0.091] });
    }
    add(bevelBox(0.007, 0.0065, 0.186, 0.0018), teak, { position: [-0.4382, 0.0336, 0] });
  }

  // Dark teak rubbing strake following hull row 1.
  {
    const RUB = [[-0.0045, -0.0052], [-0.0045, 0.0052], [0.0005, 0.0060], [0.0032, 0.0036], [0.0040, 0], [0.0032, -0.0036], [0.0005, -0.0060]];
    const xs = [...STATIONS.slice(0, 8).map((s) => s[0]), 0.442];
    for (const side of [-1, 1]) {
      const rings = xs.map((x) => {
        const [px, py, pz] = rowPoint(stationAt(x), 1, side);
        return RUB.map(([dy, dz]) => [px, py + dy, pz + side * dz]);
      });
      add(loftRings(rings, { capStart: true, capEnd: true }), darkTeak);
    }
  }

  // Heavy keel bar closing the bottom of the hull.
  {
    const KEEL = [[-0.0025, -0.0075], [0.0055, -0.0075], [0.0100, -0.0042], [0.012, 0], [0.0100, 0.0042], [0.0055, 0.0075], [-0.0025, 0.0075]];
    const rings = STATIONS.map((st) => {
      const p = rowPoint(st, 7, 1);
      return KEEL.map(([dy, dz]) => [p[0], p[1] + dy, dz]);
    });
    add(loftRings(rings, { capStart: true, capEnd: true }), darkHull);
  }

  // Brass stem cutwater wrapping the bow, with stem head and bowsprit gammon band.
  {
    const shape = new THREE.Shape();
    shape.moveTo(0.440, -0.064);
    shape.lineTo(0.464, -0.070);
    shape.lineTo(0.468, -0.046);
    shape.lineTo(0.471, -0.018);
    shape.lineTo(0.475, 0.012);
    shape.lineTo(0.477, 0.045);
    shape.lineTo(0.471, 0.075);
    shape.lineTo(0.460, 0.095);
    shape.lineTo(0.446, 0.096);
    shape.lineTo(0.451, 0.070);
    shape.lineTo(0.454, 0.043);
    shape.lineTo(0.452, 0.012);
    shape.lineTo(0.447, -0.018);
    shape.lineTo(0.442, -0.044);
    shape.closePath();
    const geo = new THREE.ExtrudeGeometry(shape, { depth: 0.020, steps: 1, curveSegments: 1, bevelEnabled: true, bevelThickness: 0.0038, bevelSize: 0.0032, bevelSegments: 1 });
    geo.translate(0, 0, -0.010);
    add(geo, brass);
    // stem head block carrying the bowsprit
    add(bevelBox(0.022, 0.016, 0.030, 0.003), brass, { position: [0.451, 0.0915, 0] });
  }

  // Scuppers (freeing ports) punched through the inner bulwark.
  for (const side of [-1, 1]) {
    for (const x of [-0.305, -0.20, -0.10, 0.0, 0.10, 0.20, 0.27, 0.33]) {
      const W = WAt(x);
      const y = deckYAt(x) - 0.0135;
      add(new THREE.BoxGeometry(0.024, 0.0068, 0.0045), iron, {
        position: [x, y, side * (W - 0.0148)],
        rotation: [side * 0.29, 0, 0],
      });
    }
  }

  // Caulked deck planking: king plank, margin planks and seams.
  {
    const strip = (x0, x1, zA, zB, top = 0.0012, sink = 0.0015) => {
      const ring = (x) => {
        const yTop = deckYAt(x) + top;
        const yBot = deckYAt(x) - sink;
        return [[x, yTop, zA], [x, yTop, zB], [x, yBot, zB], [x, yBot, zA]];
      };
      return loftRings([ring(x0), ring(x1)], { capStart: true, capEnd: true });
    };
    // king plank down the centreline
    add(strip(-0.426, 0.437, -0.0155, 0.0155, 0.0011, 0.0016), teak);
    // seams at |z| = 0.022, 0.060, 0.094 (shortened as the deck narrows)
    const seamDefs = [
      [0.022, -0.421, 0.436],
      [0.060, -0.429, 0.392],
      [0.094, -0.432, 0.291],
    ];
    for (const [z, x0, x1] of seamDefs) {
      for (const side of [-1, 1]) {
        const zc = side * z;
        add(strip(x0, x1, zc - 0.0009, zc + 0.0009, 0.0006, 0.0015), darkTeak);
      }
    }
    // margin planks hugging both deck edges
    const marginXs = [-0.432, -0.36, -0.22, -0.04, 0.14, 0.29, 0.375, 0.41, 0.432, 0.441];
    for (const side of [-1, 1]) {
      const rings = marginXs.map((x) => {
        const zOut = side * (WAt(x) - 0.017);
        const zIn = zOut - side * 0.0092;
        const yTop = deckYAt(x) + 0.0012;
        const yBot = deckYAt(x) - 0.0012;
        return [[x, yTop, zOut], [x, yTop, zIn], [x, yBot, zIn], [x, yBot, zOut]];
      });
      add(loftRings(rings, { capStart: true, capEnd: true }), teak);
    }
  }

  // =====================================================================
  // 2. DECKHOUSE — teak plinth, white walls, rounded painted roofs, eaves.
  // =====================================================================
  const wallX0 = -0.149;
  const wallX1 = 0.059;
  const wallZ = 0.061;
  const houseTop = 0.128;
  const mainRoofTop = 0.146;

  // teak plinth seated into the deck slope (no more floating cabin corners)
  add(bevelBox(0.226, 0.0155, 0.146, 0.0026), teak, { position: [-0.048, 0.0472, 0] });
  // cabin walls
  add(new THREE.BoxGeometry(0.208, 0.074, 0.122), white, { position: [-0.045, 0.091, 0] });
  // corner boards
  for (const sx of [wallX0, wallX1]) {
    for (const side of [-1, 1]) {
      add(bevelBox(0.009, 0.0732, 0.009, 0.0022), teak, { position: [sx, 0.0906, side * wallZ] });
    }
  }
  // main eave (white cornice) + rounded signal-red roof
  add(bevelBox(0.228, 0.010, 0.146, 0.0025), white, { position: [-0.043, 0.128, 0] });
  add(new RoundedBoxGeometry(0.228, 0.017, 0.146, 1, 0.006), hullMat, { position: [-0.043, 0.1375, 0] });

  // wheelhouse on the roof
  const pilotX0 = -0.04;
  const pilotX1 = 0.076;
  const pilotZ = 0.05;
  const pilotBaseY = 0.143;
  const pilotTop = 0.202;
  // raised seat/plinth under the wheelhouse
  add(bevelBox(0.136, 0.007, 0.118, 0.002), darkHull, { position: [0.018, 0.146, 0] });
  add(new THREE.BoxGeometry(0.116, 0.059, 0.100), white, { position: [0.018, 0.1725, 0] });
  for (const sx of [pilotX0, pilotX1]) {
    for (const side of [-1, 1]) {
      add(new THREE.BoxGeometry(0.0062, 0.056, 0.0062), teak, { position: [sx, 0.1725, side * pilotZ] });
    }
  }
  // pilot eave + rounded roof + teak roof deck
  add(bevelBox(0.134, 0.008, 0.118, 0.002), white, { position: [0.018, 0.2015, 0] });
  add(new RoundedBoxGeometry(0.140, 0.0145, 0.124, 1, 0.0055), hullMat, { position: [0.018, 0.2105, 0] });
  const topDeckY = 0.2258;
  add(bevelBox(0.108, 0.008, 0.094, 0.0025), teak, { position: [0.018, 0.2218, 0] });

  // brass roof guard rail on the wheelhouse top
  for (const px of [-0.032, 0.066]) {
    for (const pz of [-0.040, 0.040]) {
      add(new THREE.CylinderGeometry(0.0024, 0.0028, 0.015, 6), brassDark, { position: [px, 0.2305, pz] });
    }
  }
  for (const pz of [-0.040, 0.040]) {
    rod([-0.032, 0.2392, pz], [0.066, 0.2392, pz], 0.0022, 0.0022, 6, brass);
    add(new THREE.SphereGeometry(0.0030, 5, 3), brass, { position: [-0.032, 0.2392, pz] });
    add(new THREE.SphereGeometry(0.0030, 5, 3), brass, { position: [0.066, 0.2392, pz] });
  }
  rod([-0.032, 0.2392, -0.040], [-0.032, 0.2392, 0.040], 0.0022, 0.0022, 6, brass);
  rod([0.066, 0.2392, -0.040], [0.066, 0.2392, 0.040], 0.0022, 0.0022, 6, brass);
  // mid stanchions on the side rails
  for (const pz of [-0.040, 0.040]) {
    add(new THREE.CylinderGeometry(0.0020, 0.0023, 0.014, 6), brassDark, { position: [0.017, 0.2305, pz] });
  }

  // --- side windows (cabin walls and wheelhouse sides) -----------------
  const sideWindow = ({ x, y, w, h, wallZ: wz, sign, border = 0.005, depth = 0.011, lit: isLit = false, mullion = true, sillDepth = 0.016, frame = teak }) => {
    add(new THREE.BoxGeometry(w, h, 0.004), isLit ? lit : glass, { position: [x, y, sign * (wz + 0.001)] });
    const fz = sign * (wz - 0.002 + depth / 2);
    add(new THREE.BoxGeometry(w + 2 * border, border, depth), frame, { position: [x, y + h / 2 + border / 2, fz] });
    add(new THREE.BoxGeometry(w + 2 * border, border, depth), frame, { position: [x, y - h / 2 - border / 2, fz] });
    add(new THREE.BoxGeometry(border, h, depth), frame, { position: [x - w / 2 - border / 2, y, fz] });
    add(new THREE.BoxGeometry(border, h, depth), frame, { position: [x + w / 2 + border / 2, y, fz] });
    if (mullion) add(new THREE.BoxGeometry(0.0024, h, 0.0045), frame, { position: [x, y, sign * (wz + depth - 0.006)] });
    add(bevelBox(w + 2 * border + 0.012, 0.0055, sillDepth, 0.002), frame, { position: [x, y - h / 2 - border - 0.0003, sign * (wz - 0.002 + sillDepth / 2)] });
    add(new THREE.BoxGeometry(w + 2 * border + 0.006, 0.0038, 0.011), darkTeak, { position: [x, y + h / 2 + border + 0.0006, sign * (wz + 0.0045)] });
  };

  for (const side of [-1, 1]) {
    // cabin windows, backs slightly reduced to leave room for the new teak frames
    sideWindow({ x: -0.085, y: 0.096, w: 0.034, h: 0.024, wallZ, sign: side, border: 0.005, depth: 0.011, mullion: true, sillDepth: 0.016 });
    sideWindow({ x: -0.025, y: 0.096, w: 0.034, h: 0.024, wallZ, sign: side, border: 0.005, depth: 0.011, mullion: true, sillDepth: 0.016 });
    // wheelhouse side windows
    sideWindow({ x: 0.0, y: 0.172, w: 0.027, h: 0.024, wallZ: pilotZ, sign: side, border: 0.0042, depth: 0.009, lit: true, mullion: false, sillDepth: 0.014 });
    sideWindow({ x: 0.039, y: 0.172, w: 0.027, h: 0.024, wallZ: pilotZ, sign: side, border: 0.0042, depth: 0.009, lit: true, mullion: false, sillDepth: 0.014 });
  }

  // wheelhouse front window
  {
    const y = 0.173; const z = 0; const w = 0.034; const h = 0.020; const border = 0.0045; const x0 = pilotX1;
    add(new THREE.BoxGeometry(0.004, h, w), lit, { position: [x0 + 0.001, y, z] });
    const fx = x0 - 0.002 + 0.010 / 2;
    add(bevelBox(0.010, border, w + 2 * border, 0.0018), teak, { position: [fx, y + h / 2 + border / 2, z] });
    add(bevelBox(0.010, border, w + 2 * border, 0.0018), teak, { position: [fx, y - h / 2 - border / 2, z] });
    add(bevelBox(0.010, h, border, 0.0018), teak, { position: [fx, y, z - w / 2 - border / 2] });
    add(bevelBox(0.010, h, border, 0.0018), teak, { position: [fx, y, z + w / 2 + border / 2] });
    add(new THREE.BoxGeometry(0.0045, h, 0.0024), teak, { position: [x0 + 0.006, y, z] });
    add(bevelBox(0.014, 0.005, w + 2 * border + 0.010, 0.002), teak, { position: [x0 + 0.003, y - h / 2 - border - 0.0003, z] });
    add(new THREE.BoxGeometry(0.011, 0.0035, w + 2 * border + 0.004), darkTeak, { position: [x0 + 0.0045, y + h / 2 + border + 0.0006, z] });
  }

  // window louvres aft of the cabin windows (both sides)
  for (const side of [-1, 1]) {
    const lx = -0.1305;
    add(new THREE.BoxGeometry(0.022, 0.032, 0.008), teak, { position: [lx, 0.096, side * 0.0635] });
    add(new THREE.BoxGeometry(0.0165, 0.026, 0.002), darkTeak, { position: [lx, 0.096, side * 0.0668] });
    for (let k = 0; k < 5; k += 1) {
      add(new THREE.BoxGeometry(0.016, 0.0027, 0.0045), teak, { position: [lx, 0.096 + (k - 2) * 0.0048, side * 0.0688], rotation: [-side * 0.5, 0, 0] });
    }
  }

  // cabin doors on both sides, painted red with teak casings and a brass porthole
  for (const side of [-1, 1]) {
    const dx = 0.023;
    const fz = side * (wallZ - 0.002 + 0.013 / 2);
    add(new THREE.BoxGeometry(0.027, 0.058, 0.006), hullMat, { position: [dx, 0.090, side * 0.0635] });
    // leaf kick panel
    add(new THREE.BoxGeometry(0.0245, 0.015, 0.0028), darkTeak, { position: [dx, 0.0705, side * 0.0668] });
    // brass porthole in the door
    add(new THREE.TorusGeometry(0.0080, 0.0022, 4, 10), brass, { position: [dx, 0.1055, side * 0.0668] });
    add(new THREE.CylinderGeometry(0.0074, 0.0074, 0.003, 10), glass, { position: [dx, 0.1055, side * 0.0665], rotation: [Math.PI / 2, 0, 0] });
    // casing
    add(bevelBox(0.0055, 0.0645, 0.013, 0.0018), teak, { position: [dx - 0.01625, 0.09125, fz] });
    add(bevelBox(0.0055, 0.0645, 0.013, 0.0018), teak, { position: [dx + 0.01625, 0.09125, fz] });
    add(bevelBox(0.027, 0.0055, 0.013, 0.0018), teak, { position: [dx, 0.1205, fz] });
    // threshold sitting on the plinth
    add(bevelBox(0.044, 0.0055, 0.022, 0.002), teak, { position: [dx, 0.058, side * 0.066] });
    // brass handle & hinges
    add(bevelBox(0.005, 0.014, 0.003, 0.0008), brass, { position: [0.0348, 0.090, side * 0.0675] });
    add(bevelBox(0.010, 0.0034, 0.004, 0.001), brass, { position: [0.0305, 0.0925, side * 0.0700] });
    for (const hy of [0.0738, 0.1062]) {
      add(new THREE.BoxGeometry(0.003, 0.008, 0.003), brassDark, { position: [0.0082, hy, side * 0.0672] });
    }
  }

  // brass grab rails under the cabin windows
  for (const side of [-1, 1]) {
    const gz = side * 0.0665;
    rod([-0.112, 0.0695, gz], [-0.004, 0.0695, gz], 0.0028, 0.0028, 6, brass);
    add(new THREE.SphereGeometry(0.0034, 5, 3), brass, { position: [-0.112, 0.0695, gz] });
    add(new THREE.SphereGeometry(0.0034, 5, 3), brass, { position: [-0.004, 0.0695, gz] });
    for (const bx of [-0.098, -0.018]) {
      rod([bx, 0.0695, side * 0.0605], [bx, 0.0695, side * 0.0655], 0.0018, 0.0018, 6, brassDark);
    }
  }

  // --- lifebuoy mounted on the forward cabin bulkhead -------------------
  // (it used to float over two side windows; now it has a teak backboard,
  //  reflective white bands, rope lashings and brass screws)
  {
    add(bevelBox(0.006, 0.068, 0.068, 0.002), teak, { position: [0.062, 0.0885, 0] });
    const R = 0.0232;
    const tube = 0.0066;
    const ringX = 0.0712;
    add(new THREE.TorusGeometry(R, tube, 6, 16), coral, { position: [ringX, 0.0885, 0], rotation: [0, Math.PI / 2, 0] });
    // four white reflective patches
    for (const deg of [45, 135, 225, 315]) {
      const phi = (deg * Math.PI) / 180;
      const arc = 0.38;
      const m = new THREE.Matrix4()
        .makeTranslation(ringX, 0.0885, 0)
        .multiply(new THREE.Matrix4().makeRotationY(Math.PI / 2))
        .multiply(new THREE.Matrix4().makeRotationZ(phi - arc / 2));
      batch.addWithMatrix(new THREE.TorusGeometry(R, tube + 0.00065, 5, 4, arc), white, m, true);
    }
    // rope lashings to the backboard
    for (const deg of [50, 130, 230, 310]) {
      const a = (deg * Math.PI) / 180;
      const py = 0.0885 + R * Math.cos(a);
      const pz = R * Math.sin(a);
      rod([0.0638, py, pz], [ringX + 0.002, py, pz], 0.0018, 0.0018, 5, rope);
      add(new THREE.OctahedronGeometry(0.0025, 0), rope, { position: [0.0652, py, pz] });
    }
    // brass screws in the backboard corners
    for (const sy of [-1, 1]) {
      for (const sz of [-1, 1]) {
        add(new THREE.CylinderGeometry(0.0019, 0.0019, 0.003, 6), brassDark, {
          position: [0.0648, 0.0885 + sy * 0.0295, sz * 0.0295],
          rotation: [0, 0, Math.PI / 2],
        });
      }
    }
  }

  // forward bulkhead round porthole (+Z) and aft portholes
  {
    const py = 0.094; const pz = 0.0435;
    add(new THREE.CylinderGeometry(0.0100, 0.0100, 0.0045, 10), brassDark, { position: [0.0608, py, pz], rotation: [0, 0, Math.PI / 2] });
    add(new THREE.CylinderGeometry(0.0086, 0.0086, 0.0028, 10), glass, { position: [0.0626, py, pz], rotation: [0, 0, Math.PI / 2] });
    add(new THREE.TorusGeometry(0.0092, 0.0028, 5, 12), brass, { position: [0.0638, py, pz], rotation: [0, Math.PI / 2, 0] });
    for (const sz of [-1, 1]) {
      add(new THREE.TorusGeometry(0.0090, 0.0028, 4, 10), brass, { position: [-0.1522, 0.096, sz * 0.034], rotation: [0, Math.PI / 2, 0] });
      add(new THREE.CylinderGeometry(0.0082, 0.0082, 0.005, 8), brassDark, { position: [-0.1506, 0.096, sz * 0.034], rotation: [0, 0, Math.PI / 2] });
      add(new THREE.CylinderGeometry(0.0070, 0.0070, 0.0026, 8), glass, { position: [-0.1512, 0.096, sz * 0.034], rotation: [0, 0, Math.PI / 2] });
    }
  }

  // brass lantern under a curved bracket on the forward bulkhead (-Z)
  {
    const lx = 0.075; const lz = -0.045;
    add(bevelBox(0.004, 0.012, 0.009, 0.0012), brass, { position: [0.0602, 0.116, lz] });
    add(bevelBox(0.020, 0.0032, 0.0032, 0.001), brass, { position: [0.069, 0.1175, lz] });
    rod([0.062, 0.1085, lz], [0.0725, 0.1163, lz], 0.0014, 0.0014, 5, brassDark);
    rod([0.075, 0.1165, lz], [0.075, 0.1108, lz], 0.0013, 0.0013, 5, brassDark);
    add(new THREE.TorusGeometry(0.0024, 0.0009, 4, 8), brassDark, { position: [lx, 0.1085, lz] });
    add(new THREE.CylinderGeometry(0.0022, 0.0064, 0.0052, 8), brass, { position: [lx, 0.1080, lz] });
    add(new THREE.CylinderGeometry(0.0066, 0.0066, 0.0024, 8), brassDark, { position: [lx, 0.1045, lz] });
    add(new THREE.CylinderGeometry(0.0053, 0.0053, 0.010, 8), lit, { position: [lx, 0.0990, lz] });
    add(new THREE.CylinderGeometry(0.0066, 0.0066, 0.0026, 8), brassDark, { position: [lx, 0.0934, lz] });
    add(new THREE.CylinderGeometry(0.0044, 0.0020, 0.0034, 8), brass, { position: [lx, 0.0903, lz] });
    for (let k = 0; k < 4; k += 1) {
      const a = (k / 4) * TAU + Math.PI / 4;
      rod([lx + Math.cos(a) * 0.0061, 0.0940, lz + Math.sin(a) * 0.0061], [lx + Math.cos(a) * 0.0061, 0.1042, lz + Math.sin(a) * 0.0061], 0.0008, 0.0008, 4, brassDark);
    }
  }

  // --- engine room details on the main roof ----------------------------
  // brass cowl ventilators (Dorade style) on the aft roof corners
  {
    const cowlProfile = [
      [0.0065, 0.0], [0.0072, 0.006], [0.0098, 0.012], [0.0128, 0.019], [0.0132, 0.0235],
      [0.0112, 0.0245], [0.0100, 0.020], [0.0078, 0.011], [0.0058, 0.003], [0.0, 0.003],
    ];
    const cowlGeo = lathe(cowlProfile, 8);
    for (const side of [-1, 1]) {
      const vx = -0.105; const vz = side * 0.043;
      add(new THREE.CylinderGeometry(0.0094, 0.0106, 0.004, 8), brassDark, { position: [vx, 0.1465, vz] });
      add(new THREE.CylinderGeometry(0.0036, 0.0044, 0.026, 6), brassDark, { position: [vx, 0.159, vz] });
      add(cowlGeo, brass, { position: [vx, 0.1695, vz], rotation: [0, 0, -Math.PI / 2 + 0.22] });
    }
  }
  // funnel with base skirt, brass bands, white steam band and cap
  {
    const fx = -0.064; const fz = -0.014;
    add(new THREE.CylinderGeometry(0.0185, 0.021, 0.026, 10), iron, { position: [fx, 0.153, fz] });
    add(new THREE.CylinderGeometry(0.0128, 0.0165, 0.056, 10), iron, { position: [fx, 0.191, fz] });
    add(new THREE.CylinderGeometry(0.0170, 0.0174, 0.005, 10), brass, { position: [fx, 0.1705, fz] });
    add(new THREE.CylinderGeometry(0.0142, 0.0150, 0.011, 10), white, { position: [fx, 0.196, fz] });
    add(new THREE.CylinderGeometry(0.0133, 0.0137, 0.007, 10), brass, { position: [fx, 0.2165, fz] });
    add(new THREE.CylinderGeometry(0.0098, 0.0118, 0.008, 10), brassDark, { position: [fx, 0.2225, fz] });
    add(new THREE.CylinderGeometry(0.0084, 0.0084, 0.0016, 10), iron, { position: [fx, 0.2268, fz] });
    // steam valve / whistle beside the funnel
    const vx = -0.094; const vz = -0.010;
    add(new THREE.CylinderGeometry(0.0034, 0.0038, 0.020, 6), brassDark, { position: [vx, 0.154, vz] });
    add(new THREE.TorusGeometry(0.0055, 0.0016, 4, 10), brass, { position: [vx, 0.165, vz], rotation: [Math.PI / 2, 0, 0] });
    add(new THREE.SphereGeometry(0.0038, 5, 3), brass, { position: [vx, 0.165, vz] });
  }

  // --- wheelhouse top: searchlight, trumpet horn ------------------------
  {
    // searchlight
    const sx = 0.048; const sz = 0.022;
    add(bevelBox(0.016, 0.004, 0.014, 0.0015), brassDark, { position: [sx, topDeckY + 0.0008, sz] });
    add(new THREE.CylinderGeometry(0.0028, 0.0036, 0.011, 6), brassDark, { position: [sx, topDeckY + 0.0075, sz] });
    const dir = V(Math.sin(1.32), Math.cos(1.32), 0); // mostly forward, slightly up
    const c = V(sx + dir.x * 0.006, topDeckY + 0.0165, sz);
    const q = new THREE.Quaternion().setFromUnitVectors(Y, dir);
    const body = new THREE.CylinderGeometry(0.0075, 0.0055, 0.015, 9, 1);
    batch.addWithMatrix(body, brassDark, new THREE.Matrix4().compose(c, q, new THREE.Vector3(1, 1, 1)));
    const lensC = c.clone().add(dir.clone().multiplyScalar(0.0082));
    batch.addWithMatrix(new THREE.CylinderGeometry(0.0068, 0.0068, 0.0022, 9, 1), lit, new THREE.Matrix4().compose(lensC, q, new THREE.Vector3(1, 1, 1)));
    const backC = c.clone().add(dir.clone().multiplyScalar(-0.0088));
    batch.addWithMatrix(new THREE.SphereGeometry(0.0036, 6, 4), brassDark, new THREE.Matrix4().makeTranslation(backC.x, backC.y, backC.z));

    // trumpet horn
    const hx = 0.045; const hz = -0.023;
    add(new THREE.CylinderGeometry(0.0024, 0.0028, 0.006, 6), brassDark, { position: [hx, topDeckY + 0.0015, hz] });
    const hornProfile = [
      [0.0022, 0.0], [0.0026, 0.004], [0.0032, 0.012], [0.0060, 0.022],
      [0.0088, 0.027], [0.0080, 0.0278], [0.0054, 0.022], [0.0025, 0.012], [0.0, 0.012],
    ];
    add(lathe(hornProfile, 8), brass, { position: [hx, 0.2282, hz], rotation: [0, 0, -Math.PI / 2] });
  }

  // =====================================================================
  // 3. DECK GEAR — all seated on the deck via deckYAt(), nothing floating.
  // =====================================================================

  // ---- rope coil (aft, starboard/near side) ---------------------------
  {
    const cx = -0.296; const cz = 0.060;
    const baseY = deckYAt(cx) - 0.0008;
    batch.withTransform({ position: [cx, baseY, cz], rotation: [0, 0, deckTiltAt(cx)] }, () => {
      for (const [r, lift, dx, dz] of [
        [0.0295, 0.0052, 0.0004, 0.0],
        [0.0225, 0.0136, -0.0005, 0.0007],
        [0.0155, 0.0213, 0.0007, -0.0005],
        [0.0085, 0.0286, -0.0003, 0.0004],
      ]) {
        add(new THREE.TorusGeometry(r, 0.0052, 4, 10), tanRope, { position: [dx, lift, dz], rotation: [Math.PI / 2, 0, 0] });
      }
    });
    // loose end of the rope trailing on the deck
    const tail = [
      [-0.270, deckYAt(-0.270) + 0.0048, 0.072],
      [-0.258, deckYAt(-0.258) + 0.0034, 0.074],
      [-0.246, deckYAt(-0.246) + 0.0033, 0.068],
      [-0.240, deckYAt(-0.240) + 0.0034, 0.056],
      [-0.246, deckYAt(-0.246) + 0.0033, 0.048],
    ];
    add(pipe(tail, 0.0034, 4, 12), tanRope);
  }

  // ---- fish crate with ice and catch (midship, near side) -------------
  {
    const cx = -0.176 + rng.range(-0.004, 0.004);
    const cz = 0.014 + rng.range(-0.003, 0.003);
    const yaw = 0.10 + rng.range(-0.055, 0.055);
    const baseY = deckYAt(cx) - 0.0014;
    const L = 0.092; const D = 0.068; const H = 0.040;
    const hl = L / 2; const hd = D / 2;

    batch.withTransform({ position: [cx, baseY, cz], rotation: [0, yaw, 0] }, () => {
      // bottom tray
      add(bevelBox(L, 0.006, D, 0.0016), crateMat, { position: [0, 0.003, 0] });
      // corner posts
      for (const sx of [-1, 1]) {
        for (const sz of [-1, 1]) {
          add(new THREE.BoxGeometry(0.008, 0.037, 0.008), tanRope, { position: [sx * (hl - 0.0045), 0.021, sz * (hd - 0.0045)] });
        }
      }
      // long side slats
      for (const side of [-1, 1]) {
        for (const sy of [0.0105, 0.0210, 0.0315]) {
          add(new THREE.BoxGeometry(L - 0.010, 0.0082, 0.0046), crateMat, { position: [0, sy, side * (hd - 0.0023)] });
        }
      }
      // end slats
      for (const sx of [-1, 1]) {
        for (const sz of [-1, 1]) {
          add(new THREE.BoxGeometry(0.0046, 0.030, 0.010), crateMat, { position: [sx * (hl - 0.0023), 0.021, sz * 0.016] });
        }
      }
      // top rim rails
      for (const side of [-1, 1]) {
        add(new THREE.BoxGeometry(L + 0.004, 0.007, 0.007), tanRope, { position: [0, 0.0375, side * (hd - 0.0035)] });
        add(new THREE.BoxGeometry(0.007, 0.007, D - 0.007), tanRope, { position: [side * (hl - 0.0035), 0.0375, 0] });
      }
      // ice bed
      add(new THREE.BoxGeometry(L - 0.018, 0.010, D - 0.018), white, { position: [0, 0.031, 0] });
      // crushed ice chunks
      for (let k = 0; k < 9; k += 1) {
        const r = rng.range(0.0030, 0.0052);
        const g = new THREE.OctahedronGeometry(r * 1.12, 0);
        add(g, k % 3 === 0 ? white : M.trim, {
          position: [rng.range(-0.032, 0.032), 0.0355 + r * 0.45, rng.range(-0.022, 0.022)],
          rotation: [rng.range(0, TAU), rng.range(0, TAU), rng.range(0, TAU)],
          scale: [1, rng.range(0.55, 0.85), 1],
        });
      }
      // silvery catch resting on the ice
      const fishAt = (len, pos, rot, mat) => withFish(batch, mat, len, { position: pos, rotation: rot }, iron);
      fishAt(0.036, [-0.004, 0.0420, 0.004], [0.12, 0.35, 0.08], trimShade);
      fishAt(0.029, [-0.023, 0.0423, -0.008], [0.06, 2.40, -0.10], M.boatWhite);
      fishAt(0.034, [0.019, 0.0424, 0.013], [0.10, 0.85, 0.05], trimShade);
    });
  }

  // ---- wicker fish basket with ice, catch and rope handles (far aft) --
  {
    const cx = -0.318; const cz = -0.060;
    const baseY = deckYAt(cx) - 0.0012;
    batch.withTransform({ position: [cx, baseY, cz], rotation: [0, 0, deckTiltAt(cx)] }, () => {
      const basketProfile = [
        [0.0, 0.0], [0.0190, 0.0005], [0.0220, 0.0060], [0.0255, 0.0180], [0.0285, 0.0320], [0.0308, 0.0435],
        [0.0320, 0.0465], [0.0292, 0.0475], [0.0268, 0.0380], [0.0235, 0.0260], [0.0195, 0.0140], [0.0140, 0.0085], [0.0, 0.0080],
      ];
      add(lathe(basketProfile, 10), crateMat);
      // woven hoops
      for (const [ry, rr] of [[0.012, 0.0242], [0.026, 0.0273], [0.039, 0.0302]]) {
        add(new THREE.TorusGeometry(rr, 0.0020, 4, 10), tanRope, { position: [0, ry, 0], rotation: [Math.PI / 2, 0, 0] });
      }
      // rolled rim
      add(new THREE.TorusGeometry(0.0308, 0.0032, 4, 12), tanRope, { position: [0, 0.0470, 0], rotation: [Math.PI / 2, 0, 0] });
      // rope ear handles on both ends
      for (const sx of [-1, 1]) {
        add(new THREE.TorusGeometry(0.0072, 0.0019, 4, 8, Math.PI), tanRope, { position: [sx * 0.0320, 0.0375, 0] });
      }
      // ice fill and catch
      add(new THREE.CylinderGeometry(0.0238, 0.0252, 0.010, 8), white, { position: [0, 0.0365, 0] });
      for (let k = 0; k < 4; k += 1) {
        const a = (k / 4) * TAU + 0.4;
        add(new THREE.OctahedronGeometry(0.0047, 0), k % 2 === 0 ? white : M.trim, {
          position: [Math.cos(a) * 0.016, 0.0420, Math.sin(a) * 0.016],
          rotation: [k, k * 0.7, 0.3],
        });
      }
      withFish(batch, trimShade, 0.031, { position: [-0.004, 0.0468, 0.002], rotation: [0.08, 0.95, 0.12] }, iron);
      withFish(batch, M.boatWhite, 0.026, { position: [0.004, 0.0472, -0.004], rotation: [-0.06, -0.55, 0.10] }, iron);
    });
  }

  // ---- windlass (bow) with rope wraps, crank and anchor warp ----------
  {
    const wx = 0.282;
    const baseY = deckYAt(wx);
    batch.withTransform({ position: [wx, baseY, 0], rotation: [0, 0, deckTiltAt(wx)] }, () => {
      add(bevelBox(0.066, 0.007, 0.060, 0.002), teak, { position: [0, 0.0025, 0] });
      for (const sz of [-1, 1]) {
        add(bevelBox(0.026, 0.034, 0.008, 0.002), teak, { position: [0, 0.021, sz * 0.0225] });
      }
      add(new THREE.BoxGeometry(0.012, 0.005, 0.058), darkTeak, { position: [-0.002, 0.039, 0] });
      // drum, flanges, shaft
      add(new THREE.CylinderGeometry(0.0125, 0.0125, 0.036, 10), iron, { position: [0, 0.028, 0], rotation: [Math.PI / 2, 0, 0] });
      for (const sz of [-1, 1]) {
        add(new THREE.CylinderGeometry(0.0170, 0.0170, 0.0032, 10), brassDark, { position: [0, 0.028, sz * 0.0185], rotation: [Math.PI / 2, 0, 0] });
      }
      add(new THREE.CylinderGeometry(0.0032, 0.0032, 0.076, 6), brassDark, { position: [0, 0.028, 0.004], rotation: [Math.PI / 2, 0, 0] });
      // tan anchor warp coiled on the drum
      for (const rz of [-0.0105, -0.0035, 0.0035, 0.0105]) {
        add(new THREE.TorusGeometry(0.0148, 0.0026, 4, 10), tanRope, { position: [0, 0.028, rz] });
      }
      // hand crank on the outboard end
      add(bevelBox(0.006, 0.028, 0.0045, 0.0012), brassDark, { position: [0, 0.017, 0.0335] });
      add(new THREE.CylinderGeometry(0.0032, 0.0038, 0.012, 6), brass, { position: [0, 0.0052, 0.0380], rotation: [Math.PI / 2, 0, 0] });
    });

    // anchor warp running from the drum, along the foredeck, to the bow roller
    const warp = [
      [0.282, baseY + 0.0454, 0.003],
      [0.291, baseY + 0.040, 0.008],
      [0.301, baseY + 0.019, 0.018],
      [0.310, deckYAt(0.310) + 0.0040, 0.030],
      [0.326, deckYAt(0.326) + 0.0038, 0.052],
      [0.340, deckYAt(0.340) + 0.0042, 0.072],
      [0.352, deckYAt(0.352) + 0.012, 0.091],
      [0.359, 0.0835, 0.109],
      [0.360, 0.0872, 0.1165],
    ];
    add(pipe(warp, 0.0032, 4, 26), tanRope);
  }

  // ---- bow roller / chock + hanging anchor on the near bow ------------
  {
    const bx = 0.357;
    add(bevelBox(0.036, 0.008, 0.036, 0.002), teak, { position: [0.358, 0.0745, 0.108] });
    for (const bz of [0.1105, 0.1235]) {
      add(new THREE.BoxGeometry(0.016, 0.022, 0.0045), brass, { position: [bx, 0.085, bz] });
    }
    add(new THREE.CylinderGeometry(0.0048, 0.0048, 0.009, 8), brassDark, { position: [bx, 0.0865, 0.117], rotation: [0, 0, Math.PI / 2] });
    add(new THREE.CylinderGeometry(0.0022, 0.0022, 0.022, 6), brassDark, { position: [bx, 0.0865, 0.117], rotation: [Math.PI / 2, 0, 0] });

    // anchor: ring loops over the roller, arms lean down toward the hull
    batch.withTransform({ position: [bx, 0.0800, 0.118], rotation: [0.20, 0, 0] }, () => {
      add(new THREE.TorusGeometry(0.0062, 0.0019, 4, 10), iron);
      add(bevelBox(0.0062, 0.064, 0.0056, 0.0016), iron, { position: [0, -0.035, 0] });
      rod([-0.022, -0.012, 0], [0.022, -0.012, 0], 0.0028, 0.0028, 6, iron);
      for (const sx of [-1, 1]) add(new THREE.OctahedronGeometry(0.0048, 0), iron, { position: [sx * 0.022, -0.012, 0] });
      add(new THREE.SphereGeometry(0.0048, 6, 4), iron, { position: [0, -0.066, 0] });
      add(new THREE.TorusGeometry(0.023, 0.0032, 5, 12, Math.PI), iron, { position: [0, -0.043, 0], rotation: [0, 0, Math.PI] });
      for (const sx of [-1, 1]) {
        const fluke = new THREE.ConeGeometry(0.0088, 0.018, 4, 1);
        fluke.scale(1, 1, 0.3);
        add(fluke, iron, { position: [sx * 0.024, -0.036, 0], rotation: [0, 0, -sx * 0.42] });
      }
    });
  }

  // ---- mooring cleats on the gunwale cap -------------------------------
  const capYaw = (x, side) => -side * Math.atan2(WAt(x + 0.01) - WAt(x - 0.01), 0.02);
  const addCleat = (x, z, { yaw = 0, yTop = gunwaleTopAt(x), ropeLoop = false } = {}) => {
    batch.withTransform({ position: [x, yTop, z], rotation: [0, yaw, 0] }, () => {
      add(bevelBox(0.036, 0.0045, 0.013, 0.0014), brassDark, { position: [0, 0.0012, 0] });
      add(new THREE.CylinderGeometry(0.0042, 0.0052, 0.013, 6), brassDark, { position: [0, 0.0095, 0] });
      for (const s of [-1, 1]) {
        rod([0, 0.0145, 0], [s * 0.024, 0.0112, 0], 0.0038, 0.0034, 6, brassDark);
        add(new THREE.OctahedronGeometry(0.0050, 0), brassDark, { position: [s * 0.024, 0.0112, 0] });
      }
      if (ropeLoop) {
        add(new THREE.TorusGeometry(0.0070, 0.0026, 4, 10), tanRope, { position: [0, 0.0084, 0], rotation: [Math.PI / 2, 0, 0] });
      }
    });
  };
  for (const c of [
    { x: -0.386, side: 1, loop: true },
    { x: -0.386, side: -1, loop: true },
    { x: 0.030, side: 1, loop: false },
    { x: 0.302, side: 1, loop: false },
    { x: 0.312, side: -1, loop: false },
  ]) {
    addCleat(c.x, c.side * WAt(c.x), { yaw: capYaw(c.x, c.side), ropeLoop: c.loop });
  }

  // ---- mooring lines: stern cleats to the coil and the fish basket -----
  {
    const ropeA = [
      [-0.386, 0.0660, 0.1135],
      [-0.383, 0.0600, 0.1072],
      [-0.372, 0.0512, 0.0950],
      [-0.356, deckYAt(-0.356) + 0.0046, 0.0835],
      [-0.338, deckYAt(-0.338) + 0.0040, 0.0745],
      [-0.318, deckYAt(-0.318) + 0.0140, 0.0675],
      [-0.301, deckYAt(-0.296) + 0.0338, 0.0625],
      [-0.290, deckYAt(-0.296) + 0.0360, 0.0585],
      [-0.283, deckYAt(-0.296) + 0.0340, 0.0620],
    ];
    add(pipe(ropeA, 0.0036, 4, 26), tanRope);

    const bY = deckYAt(-0.318);
    const ropeB = [
      [-0.386, 0.0660, -0.1135],
      [-0.383, 0.0600, -0.1072],
      [-0.373, 0.0515, -0.0965],
      [-0.360, deckYAt(-0.360) + 0.0040, -0.0900],
      [-0.348, deckYAt(-0.348) + 0.0038, -0.0870],
      [-0.337, bY + 0.0065, -0.0835],
      [-0.338, bY + 0.0280, -0.0780],
      [-0.348, bY + 0.0455, -0.0680],
      [-0.351, bY + 0.0470, -0.0610],
    ];
    add(pipe(ropeB, 0.0032, 4, 24), tanRope);
  }

  // ---- fenders and tyres hung along both sides -------------------------
  const addFender = (x, side, { band = 'none', size = 1 } = {}) => {
    const yC = -0.006;
    const slope = (hullZAt(x, yC + 0.018) - hullZAt(x, yC - 0.018)) / 0.036;
    const inv = 1 / Math.sqrt(1 + slope * slope);
    const rMax = 0.0178 * size;
    const d = rMax * 0.93;
    const cy = yC - slope * inv * d;
    const cz = side * (hullZAt(x, yC) + inv * d);
    const theta = side * Math.atan(slope);
    const fenderProfile = [
      [0.0, -0.0298], [0.0078, -0.0295], [0.0135, -0.0260], [0.0167, -0.0195], [0.0176, -0.0090],
      [0.0178, 0.0030], [0.0172, 0.0140], [0.0150, 0.0230], [0.0100, 0.0285], [0.0, 0.0305],
    ];
    batch.withTransform({ position: [x, cy, cz], rotation: [theta, 0, 0], scale: size }, () => {
      add(lathe(fenderProfile, 8), white);
      if (band === 'red') {
        add(new THREE.CylinderGeometry(0.0182, 0.0184, 0.0085, 8), coral, { position: [0, 0.0035, 0] });
      } else if (band === 'double') {
        add(new THREE.CylinderGeometry(0.0180, 0.0182, 0.0034, 8), coral, { position: [0, -0.001, 0] });
        add(new THREE.CylinderGeometry(0.0183, 0.0184, 0.0034, 8), coral, { position: [0, 0.007, 0] });
      }
      add(new THREE.CylinderGeometry(0.0032, 0.0040, 0.005, 6), brassDark, { position: [0, 0.0318, 0] });
      add(new THREE.TorusGeometry(0.0052, 0.0019, 4, 8), iron, { position: [0, 0.0368, 0] });
    });
    const eyeLocal = 0.0430 * size;
    const eyeY = cy + Math.cos(theta) * eyeLocal;
    const eyeZ = cz + Math.sin(theta) * eyeLocal;
    const railY = gunwaleTopAt(x);
    const fenderRope = [
      [x, eyeY - 0.002, eyeZ],
      [x, (eyeY + railY) / 2 + 0.002, eyeZ + side * 0.0055],
      [x, railY + 0.0035, side * (WAt(x) + 0.0045)],
      [x, railY + 0.0010, side * (WAt(x) - 0.0025)],
      [x, railY + 0.0002, side * (WAt(x) - 0.0105)],
    ];
    add(pipe(fenderRope, 0.0019, 4, 10), rope);
  };

  const addTire = (x, side) => {
    const yC = -0.004;
    const R = 0.0205; const tube = 0.0086;
    const slope = (hullZAt(x, yC + 0.015) - hullZAt(x, yC - 0.015)) / 0.030;
    const inv = 1 / Math.sqrt(1 + slope * slope);
    const d = tube * 0.78;
    const cy = yC - slope * inv * d;
    const cz = side * (hullZAt(x, yC) + inv * d);
    const theta = side * Math.atan(slope);
    batch.withTransform({ position: [x, cy, cz], rotation: [theta, 0, 0] }, () => {
      add(new THREE.TorusGeometry(R, tube, 5, 12), rope);
      for (let k = 0; k < 8; k += 1) {
        const a = (k / 8) * TAU + 0.22;
        const rr = R + tube - 0.0004;
        add(new THREE.BoxGeometry(0.0046, 0.0034, 0.0132), rope, {
          position: [Math.cos(a) * rr, Math.sin(a) * rr, 0],
          rotation: [0, 0, a - Math.PI / 2],
        });
      }
      // rope sling around the top of the tyre
      const sling = new THREE.TorusGeometry(R, tube + 0.0006, 4, 4, 0.8);
      add(sling, tanRope, { rotation: [0, 0, Math.PI / 2 - 0.4] });
    });
    const eyeLocal = R + tube * 0.55;
    const eyeY = cy + Math.cos(theta) * eyeLocal + 0.002;
    const eyeZ = cz + Math.sin(theta) * eyeLocal;
    const railY = gunwaleTopAt(x);
    const tireRope = [
      [x, eyeY, eyeZ],
      [x, (eyeY + railY) / 2 + 0.003, eyeZ + side * 0.0060],
      [x, railY + 0.0040, side * (WAt(x) + 0.0040)],
      [x, railY + 0.0010, side * (WAt(x) - 0.0025)],
      [x, railY + 0.0002, side * (WAt(x) - 0.0105)],
    ];
    add(pipe(tireRope, 0.0020, 4, 10), rope);
  };

  {
    const jit = () => rng.range(-0.0035, 0.0035);
    addFender(0.060 + jit(), 1, { band: 'red', size: rng.range(0.96, 1.05) });
    addFender(-0.262 + jit(), 1, { band: 'double', size: rng.range(0.95, 1.04) });
    addFender(0.042 + jit(), -1, { band: 'none', size: rng.range(0.96, 1.05) });
    addFender(-0.255 + jit(), -1, { band: 'red', size: rng.range(0.95, 1.04) });
    addTire(-0.118 + jit(), 1);
    addTire(-0.132 + jit(), -1);
  }

  // ---- small round net buoys resting on the foredeck --------------------
  const addRoundBuoy = (x, z, radius, curl, bodyMat, bandMat) => {
    const y0 = deckYAt(x) + radius * 0.93;
    add(new THREE.SphereGeometry(radius, 8, 6), bodyMat, { position: [x, y0, z], rotation: [0, 0, rng.range(-0.5, 0.5)] });
    add(new THREE.CylinderGeometry(radius * 1.018, radius * 1.018, radius * 0.42, 8), bandMat, { position: [x, y0, z] });
    add(new THREE.TorusGeometry(radius * 0.30, radius * 0.10, 4, 8), brassDark, { position: [x, y0 + radius * 1.045, z], rotation: [Math.PI / 2, 0, 0] });
    const tail = [
      [x, y0 + radius * 1.02, z],
      [x + radius * 0.15, y0 + radius * 0.55, z + radius * 0.35],
      [x + radius * 0.55, deckYAt(x + radius * 0.9) + 0.0019, z + curl * radius * 0.95],
      [x + radius * 1.15, deckYAt(x + radius * 1.5) + 0.0019, z + curl * radius * 1.05],
      [x + radius * 1.55, deckYAt(x + radius * 1.9) + 0.0019, z + curl * radius * 0.65],
      [x + radius * 1.30, deckYAt(x + radius * 1.6) + 0.0019, z + curl * radius * 0.35],
    ];
    add(pipe(tail, 0.0017, 4, 12), rope);
  };
  {
    const swap = rng() < 0.5;
    addRoundBuoy(0.102 + rng.range(-0.004, 0.004), 0.070 + rng.range(-0.004, 0.004), rng.range(0.0122, 0.0132), 1, swap ? white : coral, swap ? coral : white);
    addRoundBuoy(0.108 + rng.range(-0.004, 0.004), -0.068 + rng.range(-0.004, 0.004), rng.range(0.0110, 0.0122), -1, swap ? coral : white, swap ? white : coral);
  }

  // =====================================================================
  // 4. MAST, SPARS, SAIL HANDLING HARDWARE AND RIGGING
  // =====================================================================
  const mastFootX = 0.168;
  const mastBaseY = deckYAt(mastFootX);
  const mastTop = [0.151, 0.466, 0];
  const mastXAt = (y) => mastFootX + (mastTop[0] - mastFootX) * ((y - mastBaseY) / (mastTop[1] - mastBaseY));
  const mastRAt = (y) => 0.0102 + (0.0066 - 0.0102) * ((y - mastBaseY) / (mastTop[1] - mastBaseY));

  // mast partner, stepping block and collar
  add(bevelBox(0.042, 0.019, 0.038, 0.003), teak, { position: [mastFootX, mastBaseY + 0.008, 0] });
  add(new THREE.TorusGeometry(0.0118, 0.0022, 4, 10), brass, { position: [mastFootX, mastBaseY + 0.0185, 0], rotation: [Math.PI / 2, 0, 0] });
  for (const sx of [-1, 1]) {
    add(new THREE.BoxGeometry(0.008, 0.012, 0.016), darkTeak, { position: [mastFootX + sx * 0.0115, mastBaseY + 0.0185, 0] });
  }
  // tapering mast
  rod([mastFootX, mastBaseY + 0.012, 0], mastTop, 0.0102, 0.0066, 10, spar);

  // brass / iron mast bands
  for (const [by, mat, extra, h] of [
    [0.120, iron, 0.0009, 0.0050],
    [0.258, brassDark, 0.0018, 0.0140],
    [0.300, iron, 0.0009, 0.0045],
    [0.369, brassDark, 0.0016, 0.0120],
    [0.412, brassDark, 0.0010, 0.0060],
    [0.445, iron, 0.0009, 0.0050],
  ]) {
    add(new THREE.CylinderGeometry(mastRAt(by) + extra, mastRAt(by) + extra, h, 10), mat, { position: [mastXAt(by), by, 0] });
  }
  // gooseneck and gaff jaw pins
  rod([mastXAt(0.258), 0.258, -0.013], [mastXAt(0.258), 0.258, 0.013], 0.0034, 0.0034, 6, brass);
  rod([mastXAt(0.369), 0.369, -0.011], [mastXAt(0.369), 0.369, 0.011], 0.0030, 0.0030, 6, brass);

  // boom — raised so it clears the wheelhouse and its guard rail
  const boomA = [mastXAt(0.258) + 0.0055, 0.258, 0];
  const boomB = [-0.238, 0.2445, 0];
  rod(boomA, boomB, 0.0066, 0.0048, 8, spar);
  add(bevelBox(0.011, 0.013, 0.0065, 0.002), darkTeak, { position: [-0.233, 0.239, 0] });

  // gaff
  const gaffA = [mastXAt(0.369) + 0.0045, 0.369, 0];
  const gaffB = [-0.105, 0.404, -0.006];
  rod(gaffA, gaffB, 0.0058, 0.0040, 8, spar);
  add(new THREE.CylinderGeometry(0.0056, 0.0056, 0.007, 8), brassDark, { position: [-0.103, 0.4032, -0.006], rotation: [Math.PI / 2, 0, 0] });

  // bowsprit, its deck bitt, stem gammon band and brass U-strap
  const spritA = [0.372, 0.0835, 0];
  const spritB = [0.494, 0.117, 0];
  rod(spritA, spritB, 0.0068, 0.0046, 8, spar);
  add(bevelBox(0.020, 0.030, 0.024, 0.003), teak, { position: [0.376, deckYAt(0.376) + 0.0125, 0] });
  {
    const sd = V(spritB[0] - spritA[0], spritB[1] - spritA[1], spritB[2] - spritA[2]).normalize();
    const sq = new THREE.Quaternion().setFromUnitVectors(Z_AXIS, sd);
    const onSprit = (t) => V(spritA[0] + (spritB[0] - spritA[0]) * t, spritA[1] + (spritB[1] - spritA[1]) * t, 0);
    const bandU = onSprit((0.379 - 0.372) / 0.122);
    batch.addWithMatrix(new THREE.TorusGeometry(0.0094, 0.0022, 4, 12), brassDark, new THREE.Matrix4().compose(bandU, sq, new THREE.Vector3(1, 1, 1)));
    const bandG = onSprit((0.451 - 0.372) / 0.122);
    batch.addWithMatrix(new THREE.TorusGeometry(0.0066, 0.0020, 4, 10), brassDark, new THREE.Matrix4().compose(bandG, sq, new THREE.Vector3(1, 1, 1)));
    // bobstay eyebolt on the brass stem
    add(new THREE.TorusGeometry(0.0044, 0.0016, 4, 10), brass, { position: [0.4765, 0.045, 0], rotation: [0, Math.PI / 2, 0] });
  }

  // masthead lantern
  rod([0.151, 0.463, 0], [0.151, 0.498, 0], 0.0022, 0.0020, 6, brassDark);
  add(new THREE.CylinderGeometry(0.0078, 0.0080, 0.006, 10), brass, { position: [0.151, 0.4625, 0] });
  add(new THREE.SphereGeometry(0.0072, 9, 6), lit, { position: [0.151, 0.4815, 0] });
  for (const gy of [0.4765, 0.4865]) {
    add(new THREE.TorusGeometry(0.0079, 0.0011, 4, 10), brassDark, { position: [0.151, gy, 0], rotation: [Math.PI / 2, 0, 0] });
  }
  add(new THREE.CylinderGeometry(0.0020, 0.0084, 0.0055, 9), brass, { position: [0.151, 0.4918, 0] });
  add(new THREE.SphereGeometry(0.0028, 5, 3), brass, { position: [0.151, 0.4965, 0] });

  // ---------------- standing rigging ------------------------------------
  const forestayFoot = [spritA[0] + (spritB[0] - spritA[0]) * ((0.491 - 0.372) / 0.122), spritA[1] + (spritB[1] - spritA[1]) * ((0.491 - 0.372) / 0.122), 0];
  rod(mastTop, forestayFoot, 0.0027, 0.0027, 6, rope);

  // backstay lands on a real brass padeye on the transom cap
  add(new THREE.BoxGeometry(0.010, 0.004, 0.022), brassDark, { position: [-0.430, 0.0555, 0] });
  add(new THREE.TorusGeometry(0.0045, 0.0016, 4, 10), iron, { position: [-0.430, 0.0585, 0], rotation: [Math.PI / 2, 0, 0] });
  rod(mastTop, [-0.430, 0.058, 0], 0.0027, 0.0027, 6, rope);

  // bobstay from the bowsprit down to the stem band
  {
    const t = (0.468 - spritA[0]) / (spritB[0] - spritA[0]);
    const p = [spritA[0] + (spritB[0] - spritA[0]) * t, spritA[1] + (spritB[1] - spritA[1]) * t - 0.0050, 0];
    rod(p, [0.4765, 0.044, 0], 0.0019, 0.0019, 5, rope);
  }

  // shrouds, chainplates and rope ratlines
  const shroudFeet = [
    { x: 0.068, topY: 0.448 },
    { x: 0.138, topY: 0.432 },
  ];
  for (const side of [-1, 1]) {
    const feet = shroudFeet.map(({ x, topY }) => {
      const capTop = gunwaleTopAt(x);
      const fz = side * WAt(x);
      add(new THREE.BoxGeometry(0.014, 0.0046, 0.013), brassDark, { position: [x, capTop + 0.0006, fz] });
      return {
        top: [mastXAt(topY), topY, side * 0.0062],
        foot: [x, capTop + 0.0026, fz],
      };
    });
    for (const s of feet) rod(s.top, s.foot, 0.0021, 0.0021, 5, rope);
    // ratlines between the two shrouds
    for (const t of [0.44, 0.53, 0.62, 0.71, 0.80, 0.88]) {
      const pa = feet[0].top.map((v, k) => v + (feet[0].foot[k] - v) * t);
      const pb = feet[1].top.map((v, k) => v + (feet[1].foot[k] - v) * t);
      rod(pa, pb, 0.0015, 0.0015, 4, rope);
    }
  }

  // peak halyard & topping lift (both belayed on the mast band below the pennant)
  const bandX = mastXAt(0.412);
  rod([bandX, 0.412, 0.004], [-0.103, 0.403, -0.006], 0.0019, 0.0019, 5, rope); // peak halyard
  rod([bandX, 0.412, -0.004], [-0.234, 0.249, 0], 0.0019, 0.0019, 5, rope); // topping lift

  // mainsheet from boom end to a brass traveller eye on the aft deck
  {
    const deck = deckYAt(-0.386);
    add(new THREE.BoxGeometry(0.020, 0.006, 0.030), teak, { position: [-0.386, deck + 0.0022, 0] });
    add(new THREE.TorusGeometry(0.0052, 0.0018, 4, 10), brass, { position: [-0.386, deck + 0.0072, 0], rotation: [Math.PI / 2, 0, 0] });
    rod([-0.233, 0.2355, 0], [-0.386, deck + 0.0080, 0], 0.0021, 0.0021, 5, rope);
  }

  // ---------------- drying net swags under the gaff ---------------------
  {
    const gaffY = (x) => 0.369 + 0.1323 * (0.1595 - x);
    const gaffZ = (x) => (-0.006 * (0.1595 - x)) / 0.2645;
    const addSwag = (xA, xB, sag, zOff, radius) => {
      const pts = [];
      for (let i = 0; i <= 6; i += 1) {
        const t = i / 6;
        const x = xA + (xB - xA) * t;
        const arch = Math.sin(Math.PI * t);
        pts.push(V(x, gaffY(x) + 0.0006 - sag * arch, gaffZ(x) + zOff * arch));
      }
      const curve = new THREE.CatmullRomCurve3(pts);
      add(new THREE.TubeGeometry(curve, 18, radius, 4, false), rope);
      return curve;
    };
    addSwag(0.122, -0.065, 0.026, 0.006, 0.0034);
    const netCord = addSwag(0.105, -0.082, 0.041, -0.004, 0.0038);
    addSwag(0.132, -0.030, 0.020, 0.010, 0.0030);
    // cork / painted floats threaded on the belly of the net
    const floatMats = [coral, white, coral, M.trim];
    [0.25, 0.43, 0.61, 0.79].forEach((t, i) => {
      const p = netCord.getPoint(t);
      add(new THREE.SphereGeometry(0.0052, 5, 3), floatMats[i], { position: [p.x, p.y - 0.0045, p.z] });
    });
  }

  // Tiny pennant streaming from the masthead (same shape and colour).
  {
    const p0 = mastTop;
    const p1 = [mastTop[0] - 0.076, mastTop[1] - 0.008, 0.006];
    const p2 = [mastTop[0] - 0.012, mastTop[1] - 0.036, 0.004];
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute([...p0, ...p1, ...p2, ...p0, ...p2, ...p1], 3));
    geometry.setAttribute('uv', new THREE.Float32BufferAttribute([0, 1, 1, 1, 0.5, 0, 0, 1, 0.5, 0, 1, 1], 2));
    geometry.computeVertexNormals();
    add(geometry, coral);
  }

  batch.build(group, { castShadow: true, receiveShadow: true });

  // Wake stays flat on the water even while the hull rolls and pitches.
  const wakeMaterial = new THREE.MeshBasicMaterial({
    map: wakeTexture,
    color: 0xd5f5f3,
    transparent: true,
    opacity: 0.42,
    depthWrite: false,
    side: THREE.DoubleSide,
    toneMapped: false,
  });
  const wake = new THREE.Mesh(new THREE.PlaneGeometry(1.14, 0.4), wakeMaterial);
  wake.renderOrder = 2;
  wake.name = `${config.name}-尾流`;
  return { group, wake, wakeBaseOpacity: 0.42 };
}

// Small silvery fish used to fill the ice crate and the wicker basket.
function withFish(batch, material, len, transform, eyeMaterial) {
  batch.withTransform(transform, () => {
    const body = new THREE.SphereGeometry(1, 6, 4);
    body.scale(len * 0.5, len * 0.19, len * 0.125);
    batch.add(body, material);
    // tail fin (fans out toward -X)
    const tail = new THREE.ConeGeometry(len * 0.19, len * 0.32, 4, 1);
    tail.scale(1, 1, 0.24);
    batch.add(tail, material, { position: [-len * 0.60, 0, 0], rotation: [0, 0, -Math.PI / 2] });
    // dorsal fin
    const dorsal = new THREE.ConeGeometry(len * 0.085, len * 0.13, 4, 1);
    dorsal.scale(1, 1, 0.26);
    batch.add(dorsal, material, { position: [-len * 0.05, len * 0.15, 0], rotation: [0, 0, 0.45] });
    // eyes
    for (const sz of [-1, 1]) {
      batch.add(new THREE.OctahedronGeometry(len * 0.034, 0), eyeMaterial, { position: [len * 0.33, len * 0.04, sz * len * 0.108] });
    }
  });
}

export function createBoats(materials) {
  const group = new THREE.Group();
  group.name = 'fishing-boats';
  const wakeTexture = makeWakeTexture();
  const configs = [
    {
      name: '渔船 · 左湾',
      x: -1.38,
      z: 0.91,
      yaw: -0.14,
      scale: 1.08,
      seed: 1109,
      phase: 0.4,
      bob: 1.0,
    },
    {
      name: '渔船 · 内湾',
      x: -1.18,
      z: 1.50,
      yaw: 0.38,
      scale: 1.06,
      seed: 2911,
      phase: 2.2,
      bob: 0.82,
    },
  ];

  const boats = configs.map((config) => {
    const built = buildBoat(materials, makeRng(config.seed), config, wakeTexture);
    const floatY = WATER_Y + 0.055;
    built.group.position.set(config.x, floatY, config.z);
    built.group.rotation.y = config.yaw;
    built.group.scale.setScalar(config.scale);
    group.add(built.group);
    built.wake.scale.set(config.scale, config.scale, 1);
    const wakeOffset = 0.085 * config.scale;
    built.wake.position.set(
      config.x - Math.cos(config.yaw) * wakeOffset,
      WATER_Y + 0.013,
      config.z + Math.sin(config.yaw) * wakeOffset,
    );
    built.wake.rotation.set(-Math.PI / 2, 0, config.yaw);
    group.add(built.wake);
    return { ...built, config };
  });

  function update(time) {
    boats.forEach(({ group: boat, wake, wakeBaseOpacity, config }, index) => {
      const { x, z, yaw, phase, bob } = config;
      const driftX = Math.sin(time * 0.29 + phase) * 0.016;
      const driftZ = Math.cos(time * 0.25 + phase * 1.4) * 0.012;
      const currentYaw = yaw + Math.sin(time * 0.31 + phase) * 0.03;
      boat.position.set(x + driftX, WATER_Y + 0.055 + Math.sin(time * 0.92 + phase) * 0.0075 * bob, z + driftZ);
      boat.rotation.set(
        Math.sin(time * 0.86 + phase * 1.3) * 0.026 * bob,
        currentYaw,
        Math.sin(time * 0.72 + phase) * 0.02 * bob,
      );

      const c = Math.cos(currentYaw);
      const s = Math.sin(currentYaw);
      const wakeOffset = 0.085 * config.scale;
      wake.position.x = boat.position.x - c * wakeOffset;
      wake.position.z = boat.position.z + s * wakeOffset;
      wake.rotation.z = currentYaw;
      wake.material.opacity = wakeBaseOpacity * (0.82 + 0.18 * Math.sin(time * 1.4 + phase + index));
    });
  }

  // The atelier re-parents these two live pairs into its own named scopes;
  // exporting references (not copies) keeps the animation closure intact.
  return {
    group,
    update,
    entries: boats.map(({ group: boatGroup, wake, config }) => ({ group: boatGroup, wake, config })),
  };
}
