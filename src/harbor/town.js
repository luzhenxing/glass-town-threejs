import * as THREE from 'three';
import { inspectLabel } from './catalog.js';
import { GLASS_HALF, PEAK, WATER_Y, terrainHeight } from './landscape.js';
import { GeometryBatcher, TAU, clamp, cylinderBetween, lerp, makeRng } from './utils.js';
import { createBoats } from './boats.js';

const box = (w, h, d) => new THREE.BoxGeometry(w, h, d);
const sphere = new THREE.SphereGeometry(1, 8, 6);
const unitCylinder = new THREE.CylinderGeometry(1, 1, 1, 10);

const MAIN_DECK_Y = 0.55;
// House details stay authored at full size; this one scale keeps the seven
// waterfront houses in proportion with the fishing boats and open terrace.
const HOUSE_SCALE = 0.84;

// ---------------------------------------------------------------------------
// House & lighthouse joinery helpers. Everything below is authored at the
// full house scale and added through the shared GeometryBatcher, so the town
// view, the atelier and the exhibit isolate all keep using the same meshes.
// ---------------------------------------------------------------------------

const blossom = new THREE.IcosahedronGeometry(1, 0);
const chamferCache = new Map();

/**
 * Six flat faces, twelve edge bevels and eight corner facets (44 triangles).
 * Cheaper than a rounded box and it keeps crisp low-poly highlights.
 */
function chamferBox(w, h, d, c = 0.008) {
  const k = Math.max(0.0001, Math.min(c, w * 0.24, h * 0.24, d * 0.24));
  const key = `${w.toFixed(5)}|${h.toFixed(5)}|${d.toFixed(5)}|${k.toFixed(5)}`;
  const cached = chamferCache.get(key);
  if (cached) return cached;
  const hx = w / 2;
  const hy = h / 2;
  const hz = d / 2;
  const X = (sx, sy, sz) => [sx * hx, sy * (hy - k), sz * (hz - k)];
  const Y = (sx, sy, sz) => [sx * (hx - k), sy * hy, sz * (hz - k)];
  const Z = (sx, sy, sz) => [sx * (hx - k), sy * (hy - k), sz * hz];
  const positions = [];
  const pushTri = (a, b, c1, out) => {
    const ux = b[0] - a[0];
    const uy = b[1] - a[1];
    const uz = b[2] - a[2];
    const vx = c1[0] - a[0];
    const vy = c1[1] - a[1];
    const vz = c1[2] - a[2];
    const nx = uy * vz - uz * vy;
    const ny = uz * vx - ux * vz;
    const nz = ux * vy - uy * vx;
    if (nx * out[0] + ny * out[1] + nz * out[2] >= 0) positions.push(...a, ...b, ...c1);
    else positions.push(...a, ...c1, ...b);
  };
  const face = (verts, out) => {
    for (let i = 1; i < verts.length - 1; i += 1) pushTri(verts[0], verts[i], verts[i + 1], out);
  };
  for (const s of [-1, 1]) {
    face([X(s, -1, -1), X(s, 1, -1), X(s, 1, 1), X(s, -1, 1)], [s, 0, 0]);
    face([Y(-1, s, -1), Y(-1, s, 1), Y(1, s, 1), Y(1, s, -1)], [0, s, 0]);
    face([Z(-1, -1, s), Z(1, -1, s), Z(1, 1, s), Z(-1, 1, s)], [0, 0, s]);
  }
  // Edges parallel to X sit between the Y and Z faces, and so on.
  for (const sy of [-1, 1]) {
    for (const sz of [-1, 1]) {
      face([Y(-1, sy, sz), Y(1, sy, sz), Z(1, sy, sz), Z(-1, sy, sz)], [0, sy, sz]);
    }
  }
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      face([X(sx, -1, sz), X(sx, 1, sz), Z(sx, 1, sz), Z(sx, -1, sz)], [sx, 0, sz]);
    }
  }
  for (const sx of [-1, 1]) {
    for (const sy of [-1, 1]) {
      face([X(sx, sy, -1), X(sx, sy, 1), Y(sx, sy, 1), Y(sx, sy, -1)], [sx, sy, 0]);
    }
  }
  for (const sx of [-1, 1]) {
    for (const sy of [-1, 1]) {
      for (const sz of [-1, 1]) pushTri(X(sx, sy, sz), Y(sx, sy, sz), Z(sx, sy, sz), [sx, sy, sz]);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.computeVertexNormals();
  chamferCache.set(key, geometry);
  return geometry;
}

/**
 * A convex solid wedge following the lighthouse's Y axis and facing +Z.
 * Used for coaxial stone/plaster bands and window surrounds that hug the
 * octagonal tower without leaving gaps at the corners.
 */
function arcSolidGeometry(innerRadius, outerRadius, halfAngle, height, segments = 2) {
  const P = (r, a, y) => [Math.sin(a) * r, y, Math.cos(a) * r];
  const outer = [];
  const inner = [];
  const all = [];
  for (let i = 0; i <= segments; i += 1) {
    const a = -halfAngle + (i / segments) * 2 * halfAngle;
    outer.push([P(outerRadius, a, 0), P(outerRadius, a, height)]);
    inner.push([P(innerRadius, a, 0), P(innerRadius, a, height)]);
    all.push(P(outerRadius, a, 0), P(outerRadius, a, height), P(innerRadius, a, 0), P(innerRadius, a, height));
  }
  const centroid = all.reduce((s, p) => [s[0] + p[0], s[1] + p[1], s[2] + p[2]], [0, 0, 0]).map((v) => v / all.length);
  const positions = [];
  const tri = (a, b, c) => {
    const ux = b[0] - a[0];
    const uy = b[1] - a[1];
    const uz = b[2] - a[2];
    const vx = c[0] - a[0];
    const vy = c[1] - a[1];
    const vz = c[2] - a[2];
    const nx = uy * vz - uz * vy;
    const ny = uz * vx - ux * vz;
    const nz = ux * vy - uy * vx;
    const mx = (a[0] + b[0] + c[0]) / 3 - centroid[0];
    const my = (a[1] + b[1] + c[1]) / 3 - centroid[1];
    const mz = (a[2] + b[2] + c[2]) / 3 - centroid[2];
    if (nx * mx + ny * my + nz * mz >= 0) positions.push(...a, ...b, ...c);
    else positions.push(...a, ...c, ...b);
  };
  const quad = (a, b, c, d) => {
    tri(a, b, c);
    tri(a, c, d);
  };
  for (let i = 0; i < segments; i += 1) {
    quad(outer[i][0], outer[i][1], outer[i + 1][1], outer[i + 1][0]);
    quad(inner[i][0], inner[i + 1][0], inner[i + 1][1], inner[i][1]);
    quad(outer[i][1], outer[i + 1][1], inner[i + 1][1], inner[i][1]);
    quad(outer[i][0], inner[i][0], inner[i + 1][0], outer[i + 1][0]);
  }
  quad(outer[0][0], inner[0][0], inner[0][1], outer[0][1]);
  quad(outer[segments][0], outer[segments][1], inner[segments][1], inner[segments][0]);
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.computeVertexNormals();
  return geometry;
}

const archCache = new Map();

/** A bevelled semicircular arched surround (fanlight / gateway pediment). */
function archRingGeometry(innerRadius, outerRadius, depth, segments = 10) {
  const key = `${innerRadius.toFixed(5)}|${outerRadius.toFixed(5)}|${depth.toFixed(5)}|${segments}`;
  const cached = archCache.get(key);
  if (cached) return cached;
  const shape = new THREE.Shape();
  shape.absarc(0, 0, outerRadius, 0, Math.PI, false);
  shape.lineTo(-innerRadius, 0);
  shape.absarc(0, 0, innerRadius, Math.PI, 0, true);
  shape.closePath();
  const geometry = new THREE.ExtrudeGeometry(shape, {
    depth, bevelEnabled: false, curveSegments: segments, steps: 1,
  });
  geometry.translate(0, 0, -depth / 2);
  archCache.set(key, geometry);
  return geometry;
}

function inspectScope(parent, id) {
  const scope = new THREE.Group();
  scope.name = `inspect:${id}`;
  scope.userData.inspectableId = id;
  scope.userData.inspectableLabel = inspectLabel(id);
  parent.add(scope);
  return scope;
}

function makeRoofGeometry(length, halfSpan, rise, options = {}) {
  const { overhangSide = 0.07, overhangGable = 0.08, thickness = 0.045, tile = 0.76 } = options;
  const positions = [];
  const uvs = [];
  const xe = length / 2 + overhangGable;
  const ze = halfSpan + overhangSide;
  const ye = rise - (rise / halfSpan) * ze;
  const u0 = 0;
  const u1 = (xe * 2) / tile;

  const push = (p, uv) => {
    positions.push(p[0], p[1], p[2]);
    uvs.push(uv[0], uv[1]);
  };
  const tri = (a, b, c, ua, ub, uc) => {
    push(a, ua);
    push(b, ub);
    push(c, uc);
  };
  const add = (p, offset) => [p[0] + offset.x, p[1] + offset.y, p[2] + offset.z];

  for (const sign of [1, -1]) {
    const A = [-xe, rise, 0];
    const B = [xe, rise, 0];
    const C = [xe, ye, sign * ze];
    const D = [-xe, ye, sign * ze];
    const normal = new THREE.Vector3(0, ze, sign * (rise - ye)).normalize();
    const offset = normal.clone().multiplyScalar(-thickness);
    const A2 = add(A, offset);
    const B2 = add(B, offset);
    const C2 = add(C, offset);
    const D2 = add(D, offset);
    const ua = [u0, 1];
    const ub = [u1, 1];
    const uc = [u1, 0];
    const ud = [u0, 0];
    if (sign === 1) {
      tri(A, D, C, ua, ud, uc);
      tri(A, C, B, ua, uc, ub);
      tri(A2, B2, C2, ua, ub, uc);
      tri(A2, C2, D2, ua, uc, ud);
    } else {
      tri(A, C, D, ua, uc, ud);
      tri(A, B, C, ua, ub, uc);
      tri(A2, C2, B2, ua, uc, ub);
      tri(A2, D2, C2, ua, ud, uc);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geometry.computeVertexNormals();
  return geometry;
}

function makeGableEndsGeometry(length, halfSpan, rise, wallHeight) {
  const positions = [];
  const uvs = [];
  const tri = (a, b, c, ua, ub, uc) => {
    positions.push(...a, ...b, ...c);
    uvs.push(...ua, ...ub, ...uc);
  };
  const hx = length / 2 + 0.001;
  const vz = rise / wallHeight;
  // +X end
  tri([hx, 0, -halfSpan], [hx, rise, 0], [hx, 0, halfSpan], [0, 0], [0.5, vz], [1, 0]);
  // -X end
  tri([-hx, 0, -halfSpan], [-hx, 0, halfSpan], [-hx, rise, 0], [0, 0], [1, 0], [0.5, vz]);
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geometry.computeVertexNormals();
  return geometry;
}

/**
 * A sill-mounted planter with little leaf clumps and blossom buds. Coordinates
 * are window-local; the planter body sits (w + .032) * k wide and reaches
 * h/2 + .089 * k below the window centre.
 */
function addFlowerBox(batch, materials, { w, h, trimMat = materials.trim, planterMat = materials.woodBeam, k = 1 }) {
  const y0 = -h / 2;
  const zc = 0.054 * k;
  for (const sx of [-1, 1]) {
    batch.add(box(0.010 * k, 0.020 * k, 0.030 * k), trimMat, {
      position: [sx * (w / 2 - 0.012), y0 - 0.043 * k, 0.034 * k],
    });
  }
  batch.add(chamferBox((w + 0.032) * k, 0.030 * k, 0.044 * k, 0.006 * k), planterMat, {
    position: [0, y0 - 0.074 * k, zc],
  });
  batch.add(chamferBox((w + 0.020) * k, 0.008 * k, 0.032 * k, 0.003 * k), materials.crateBand, {
    position: [0, y0 - 0.058 * k, zc],
  });
  const rng = makeRng(7731);
  const foliage = [materials.shrub, materials.mossLight, materials.pineLight, materials.shrub, materials.mossLight];
  const blooms = [materials.flowerPink, materials.flowerPale, materials.flowerRose];
  const count = w > 0.1 ? 5 : 4;
  for (let i = 0; i < count; i += 1) {
    const t = count === 1 ? 0 : i / (count - 1) - 0.5;
    const x = t * (w + 0.012) * 0.96 + rng.range(-0.004, 0.004) * k;
    const s = (0.022 + rng.range(-0.003, 0.004)) * k;
    batch.add(blossom, foliage[i % foliage.length], {
      position: [x, y0 - 0.047 * k + rng.range(-0.003, 0.003), zc + (i % 2 ? -0.004 : 0.004) * k],
      scale: [s, s * 0.82, s * 0.9],
    });
  }
  for (let i = 0; i < 6; i += 1) {
    const t = (i / 5 - 0.5) * (w + 0.004) * 0.92 + rng.range(-0.005, 0.005);
    const s = (0.0085 + rng.range(-0.0015, 0.0025)) * k;
    batch.add(blossom, blooms[i % blooms.length], {
      position: [t, y0 - 0.031 * k + rng.range(-0.004, 0.004), zc + 0.012 * k + rng.range(-0.003, 0.004)],
      scale: [s, s, s],
    });
  }
}

/**
 * Window assembly in the wall's local frame (+Z out of the wall). `petite`
 * is the slimmer little-cabin variant; both share one options shape so every
 * call site keeps working. Envelope (for roof clearance checks):
 *   standard  x: w/2 + .035 [+ shutter sw]   y: h/2 + .032 cap / .069 brackets / .089 flowers
 *   petite    x: w/2 + .023                  y: h/2 + .027 cap / .054 brackets / .080 flowers
 */
function addWindow(batch, materials, {
  w = 0.13, h = 0.17, lit = false, trimMat = materials.trim, shutters = false,
  shutterMat = materials.walls.redDeep, cap = true, apron = true, brackets = true,
  flowers = false, planterMat = materials.woodBeam, petite = false, headMat = trimMat,
} = {}) {
  if (petite) {
    batch.add(box(w, h, 0.010), lit ? materials.windowLit : materials.windowGlass, { position: [0, 0, 0.009] });
    for (const sy of [-1, 1]) {
      batch.add(box(w + 0.046, 0.020, 0.028), trimMat, { position: [0, sy * (h / 2 + 0.006), 0.016] });
    }
    for (const sx of [-1, 1]) {
      batch.add(box(0.020, h + 0.032, 0.028), trimMat, { position: [sx * (w / 2 + 0.006), 0, 0.016] });
    }
    batch.add(chamferBox(0.010, h, 0.010, 0.002), trimMat, { position: [0, 0, 0.025] });
    batch.add(box(w, 0.0085, 0.010), trimMat, { position: [0, h * 0.08, 0.025] });
    if (w >= 0.075) {
      for (const sx of [-1, 1]) batch.add(box(0.0045, h, 0.008), trimMat, { position: [sx * w * 0.25, 0, 0.024] });
    }
    if (cap) batch.add(chamferBox(w + 0.042, 0.011, 0.034, 0.003), headMat, { position: [0, h / 2 + 0.0215, 0.016] });
    batch.add(chamferBox(w + 0.046, 0.016, 0.054, 0.0045), trimMat, { position: [0, -h / 2 - 0.025, 0.027] });
    if (apron) batch.add(box(w + 0.022, 0.009, 0.028), materials.trimShade, { position: [0, -h / 2 - 0.0375, 0.014] });
    if (brackets) {
      for (const sx of [-1, 1]) {
        batch.add(box(0.010, 0.020, 0.026), materials.trimShade, { position: [sx * (w / 2 + 0.011), -h / 2 - 0.045, 0.013] });
      }
    }
    if (flowers) addFlowerBox(batch, materials, { w, h, trimMat, planterMat, k: 0.9 });
  } else {
    batch.add(box(w, h, 0.012), lit ? materials.windowLit : materials.windowGlass, { position: [0, 0, 0.010] });
    for (const sy of [-1, 1]) {
      batch.add(box(w + 0.052, 0.026, 0.030), trimMat, { position: [0, sy * (h / 2 + 0.008), 0.017] });
    }
    for (const sx of [-1, 1]) {
      batch.add(box(0.026, h + 0.042, 0.030), trimMat, { position: [sx * (w / 2 + 0.008), 0, 0.017] });
    }
    batch.add(chamferBox(0.013, h, 0.012, 0.0025), trimMat, { position: [0, 0, 0.023] });
    batch.add(box(w, 0.011, 0.012), trimMat, { position: [0, h * 0.08, 0.023] });
    if (w >= 0.095) {
      for (const sx of [-1, 1]) batch.add(box(0.006, h, 0.009), trimMat, { position: [sx * w * 0.25, 0, 0.023] });
    }
    if (cap) batch.add(chamferBox(w + 0.070, 0.012, 0.038, 0.003), headMat, { position: [0, h / 2 + 0.026, 0.018] });
    batch.add(chamferBox(w + 0.070, 0.022, 0.064, 0.006), trimMat, { position: [0, -h / 2 - 0.031, 0.030] });
    if (apron) batch.add(box(w + 0.036, 0.012, 0.034), materials.trimShade, { position: [0, -h / 2 - 0.048, 0.016] });
    if (brackets) {
      for (const sx of [-1, 1]) {
        batch.add(box(0.014, 0.026, 0.034), materials.trimShade, { position: [sx * (w / 2 + 0.018), -h / 2 - 0.056, 0.016] });
      }
    }
    if (flowers) addFlowerBox(batch, materials, { w, h, trimMat, planterMat, k: 1 });
  }

  if (shutters) {
    const sw = w * 0.32;
    const frameMat = materials.trimShade;
    for (const side of [-1, 1]) {
      const cx = side * (w / 2 + 0.035 + sw / 2);
      batch.add(chamferBox(sw, h + 0.020, 0.022, 0.005), shutterMat, { position: [cx, 0, 0.018] });
      for (const sx of [-1, 1]) {
        batch.add(box(sw * 0.16, h + 0.024, 0.008), frameMat, { position: [cx + sx * sw * 0.41, 0, 0.032] });
      }
      for (const ry of [h / 2 + 0.002, 0, -h / 2 - 0.002]) {
        batch.add(box(sw * 0.70, 0.010, 0.008), frameMat, { position: [cx, ry, 0.032] });
      }
      for (const f of [-0.38, -0.24, -0.12, 0.12, 0.24, 0.38]) {
        batch.add(box(sw * 0.68, 0.0055, 0.012), shutterMat, { position: [cx, f * h, 0.030], rotation: [0.55, 0, 0] });
      }
    }
  }
}

function placeWindow(batch, materials, x, y, z, rotationY = 0, options = {}) {
  batch.withTransform({ position: [x, y, z], rotation: [0, rotationY, 0] }, () => addWindow(batch, materials, options));
}

/**
 * Panelled door in the wall's local frame (+Z out). Options:
 *   standard — lock rail, raised panels, jamb blocks, threshold, kick plate,
 *              brass escutcheon/knob/hinges; `double` adds the second leaf.
 *              `cornice` adds a moulded hood on two consoles.
 *              `fan` swaps the hood for a semicircular fanlight surround with
 *              glazing bars, keystone and imposts.
 *              `ironwork` adds two cross straps and two strap bands with rivets.
 *   petite   — the slim cabin door with two raised panels and a stone threshold.
 * Envelope: standard x: w/2 + .034 (cornice/fan: w/2 + .036)
 *           top: y + h/2 + .032 (+ .028 cornice, or fan arch = w/2 + .065)
 *           bottom: y - h/2 - .028;  petite x: w/2 + .022, y: ±(h/2 + .022).
 */
function addDoor(batch, materials, {
  w = 0.11, h = 0.225, material = materials.doorWood, trimMat = materials.trim, double = false,
  cornice = false, ironwork = false, fan = false, petite = false, kickMat = materials.iron,
} = {}) {
  if (petite) {
    batch.add(chamferBox(w, h, 0.022, 0.005), material, { position: [0, 0, 0.014] });
    for (const ry of [0.18, -0.16]) {
      batch.add(chamferBox(w * 0.56, h * 0.25, 0.010, 0.003), materials.crateBand, { position: [0, ry * h, 0.026] });
    }
    for (const sx of [-1, 1]) {
      batch.add(chamferBox(0.018, h + 0.028, 0.034, 0.005), trimMat, { position: [sx * (w / 2 + 0.009), 0, 0.010] });
      batch.add(chamferBox(0.026, 0.024, 0.040, 0.004), materials.trimShade, { position: [sx * (w / 2 + 0.009), -h / 2 - 0.002, 0.012] });
    }
    batch.add(chamferBox(w + 0.044, 0.022, 0.040, 0.005), trimMat, { position: [0, h / 2 + 0.011, 0.010] });
    batch.add(chamferBox(w + 0.044, 0.026, 0.062, 0.005), materials.trimShade, { position: [0, -h / 2 - 0.010, 0.021] });
    batch.add(box(w * 0.78, 0.013, 0.003), kickMat, { position: [0, -h / 2 + 0.011, 0.0265] });
    batch.add(chamferBox(0.016, 0.034, 0.005, 0.002), materials.brassDark, { position: [w * 0.30, -0.004, 0.027] });
    batch.add(blossom, materials.brass, { position: [w * 0.30, -0.004, 0.033], scale: [0.0075, 0.0075, 0.0075] });
    for (const hy of [-0.30, 0.30]) {
      batch.add(box(0.014, 0.020, 0.005), materials.brassDark, { position: [-w * 0.42, hy * h, 0.0275] });
    }
    return;
  }

  batch.add(chamferBox(w, h, 0.026, 0.006), material, { position: [0, 0, 0.015] });
  const panelW = double ? w * 0.36 : w * 0.6;
  const panelX = double ? w * 0.22 : 0;
  for (const side of double ? [-1, 1] : [0]) {
    const cx = side * panelX;
    batch.add(chamferBox(panelW, h * 0.27, 0.012, 0.003), materials.crateBand, { position: [cx, h * 0.2, 0.031] });
    batch.add(chamferBox(panelW, h * 0.31, 0.012, 0.003), materials.crateBand, { position: [cx, -h * 0.16, 0.031] });
  }
  for (const sx of [-1, 1]) {
    batch.add(chamferBox(0.030, h + 0.036, 0.042, 0.007), trimMat, { position: [sx * (w / 2 + 0.015), 0, 0.012] });
    batch.add(chamferBox(0.038, 0.034, 0.05, 0.006), trimMat, { position: [sx * (w / 2 + 0.015), -h / 2 - 0.004, 0.012] });
  }
  batch.add(chamferBox(w + 0.068, 0.032, 0.05, 0.007), trimMat, { position: [0, h / 2 + 0.016, 0.012] });
  batch.add(chamferBox(w + 0.064, 0.030, 0.078, 0.006), materials.trimShade, { position: [0, -h / 2 - 0.012, 0.024] });
  batch.add(box(w * 0.8, 0.014, 0.004), kickMat, { position: [0, -h / 2 + 0.014, 0.030] });

  // Brass furniture. The knob is a faceted jewel rather than a smooth sphere.
  const knobX = double ? w * 0.28 : w * 0.30;
  for (const s of double ? [-1, 1] : [1]) {
    batch.add(chamferBox(0.020, 0.042, 0.006, 0.002), materials.brassDark, { position: [s * knobX, -0.004, 0.033] });
    batch.add(blossom, materials.brass, { position: [s * knobX, -0.004, 0.043], scale: [0.010, 0.010, 0.010] });
    batch.add(box(0.016, 0.006, 0.005), materials.brass, { position: [s * knobX, -0.004, 0.040] });
  }
  batch.add(box(0.005, 0.011, 0.004), materials.iron, { position: [knobX, -0.028, 0.0375] });
  for (const hy of [-0.30, 0.30]) {
    batch.add(box(0.016, 0.026, 0.006), materials.brassDark, { position: [-w * 0.415, hy * h, 0.030] });
    batch.add(box(0.006, 0.006, 0.007), materials.brass, { position: [-w * 0.415, hy * h, 0.031] });
  }
  if (double) {
    batch.add(box(0.012, h * 0.92, 0.015), materials.crateBand, { position: [0, 0, 0.034] });
  }

  if (ironwork) {
    for (const ry of [h * 0.23, -h * 0.20]) {
      batch.add(chamferBox(w * 0.92, 0.016, 0.010, 0.002), materials.iron, { position: [0, ry, 0.034] });
      for (const rx of [-1, 1]) {
        batch.add(blossom, materials.iron, { position: [rx * w * 0.37, ry, 0.041], scale: [0.0045, 0.0045, 0.0045] });
      }
    }
    const strapAngle = Math.atan2(w * 0.86, h * 0.42);
    const strapLength = Math.hypot(w * 0.86, h * 0.42);
    for (const s of [-1, 1]) {
      batch.add(chamferBox(0.014, strapLength, 0.009, 0.002), materials.iron, {
        position: [0, h * 0.02, 0.0355], rotation: [0, 0, s * strapAngle],
      });
      for (const t of [-0.38, 0.38]) {
        batch.add(blossom, materials.iron, {
          position: [-s * Math.sin(strapAngle) * strapLength * t, h * 0.02 + Math.cos(strapAngle) * strapLength * t, 0.0415],
          scale: [0.0042, 0.0042, 0.0042],
        });
      }
    }
  }

  if (cornice) {
    batch.add(chamferBox(w + 0.044, 0.012, 0.06, 0.004), trimMat, { position: [0, h / 2 + 0.038, 0.020] });
    batch.add(chamferBox(w + 0.072, 0.016, 0.09, 0.005), trimMat, { position: [0, h / 2 + 0.052, 0.034] });
    for (const sx of [-1, 1]) {
      batch.add(chamferBox(0.020, 0.034, 0.034, 0.005), materials.trimShade, { position: [sx * (w / 2 + 0.022), h / 2 + 0.018, 0.034] });
    }
  } else if (fan) {
    const spring = h / 2 + 0.029;
    const innerR = w / 2 + 0.008;
    const outerR = w / 2 + 0.036;
    const depth = 0.034;
    batch.add(archRingGeometry(innerR, outerR, depth, 12), trimMat, { position: [0, spring, 0.012] });
    batch.add(new THREE.CircleGeometry(innerR - 0.001, 12, 0, Math.PI), materials.windowGlass, {
      position: [0, spring, 0.0195],
    });
    const len = innerR - 0.004;
    for (const a of [Math.PI / 4, Math.PI / 2, (Math.PI * 3) / 4]) {
      batch.add(box(0.0075, len, 0.007), trimMat, {
        position: [Math.cos(a) * len / 2, spring + Math.sin(a) * len / 2, 0.0225],
        rotation: [0, 0, a - Math.PI / 2],
      });
    }
    batch.add(box(0.016, 0.014, 0.010), trimMat, { position: [0, spring + 0.002, 0.023] });
    batch.add(chamferBox(0.022, 0.024, 0.042, 0.005), materials.trimShade, { position: [0, spring + outerR, 0.014] });
    for (const sx of [-1, 1]) {
      batch.add(chamferBox(0.018, 0.012, 0.052, 0.004), materials.trimShade, { position: [sx * (outerR - 0.008), spring - 0.002, 0.014] });
    }
  }
}

function placeDoor(batch, materials, x, y, z, rotationY = 0, options = {}) {
  batch.withTransform({ position: [x, y, z], rotation: [0, rotationY, 0] }, () => addDoor(batch, materials, options));
}

function addChimney(batch, materials, x, z, wallHeight, roofRise, extra = 0.15) {
  const top = wallHeight + roofRise + extra;
  const bottom = wallHeight + roofRise * 0.2;
  const height = top - bottom;
  batch.add(chamferBox(0.088, height, 0.088, 0.008), materials.chimney, { position: [x, bottom + height / 2, z] });
  // Two flush mortar courses break up the rendered-clay shaft.
  for (const dy of [0.048, 0.1]) {
    const yy = top - dy;
    if (yy - 0.012 > bottom + 0.03) {
      batch.add(chamferBox(0.095, 0.013, 0.095, 0.004), materials.stoneMid, { position: [x, yy, z] });
    }
  }
  // Lead shoulder, stepped crown and a tapered clay pot with an open flue.
  batch.add(chamferBox(0.116, 0.024, 0.116, 0.007), materials.stoneMid, { position: [x, top - 0.012, z] });
  batch.add(chamferBox(0.130, 0.020, 0.130, 0.007), materials.stoneDark, { position: [x, top + 0.010, z] });
  batch.add(chamferBox(0.142, 0.012, 0.142, 0.004), materials.roofRidge, { position: [x, top + 0.026, z] });
  batch.add(new THREE.CylinderGeometry(0.031, 0.037, 0.046, 10, 1, true), materials.chimney, { position: [x, top + 0.055, z] });
  batch.add(new THREE.CylinderGeometry(0.034, 0.034, 0.008, 10, 1, true), materials.stoneDark, { position: [x, top + 0.077, z] });
  batch.add(new THREE.CircleGeometry(0.031, 10), materials.roofRidge, { position: [x, top + 0.074, z], rotation: [-Math.PI / 2, 0, 0] });
}

/**
 * Ridge roll, end stops, eave fascia, gutters with hangers, gable
 * bargeboards and exposed rafter tails. Authored in the ridge's local frame:
 * origin on the ridge axis at wall-top height, ridge running along local X.
 * `length` is the wall length along the ridge, `halfSpan` the wall half-depth.
 */
function addRoofDressing(batch, materials, {
  length, halfSpan, rise, overhangSide, overhangGable, thickness,
  trimMat = materials.trim, ridgeMat = materials.roofRidge, gutterMat = materials.roofRidge, rafterMat = materials.woodBeam,
  rafterEvery = 0.105,
}) {
  const xe = length / 2 + overhangGable;
  const ze = halfSpan + overhangSide;
  const slope = rise / halfSpan;
  const angle = Math.atan(slope);
  const hyp = Math.hypot(halfSpan, rise);
  const sinA = rise / hyp;
  const cosA = halfSpan / hyp;
  const ye = rise - slope * ze;
  const tV = thickness / cosA;
  const xEdge = xe - 0.014;
  const ridgeLen = length + 2 * overhangGable + 0.012;
  // Ridge cap: a chamfered saddle plate under a rolled ridge tile.
  batch.add(chamferBox(ridgeLen, 0.022, 0.088, 0.009), ridgeMat, { position: [0, rise + 0.010, 0] });
  batch.add(new THREE.CylinderGeometry(0.0215, 0.0215, ridgeLen - 0.006, 10, 1), ridgeMat, {
    position: [0, rise + 0.023, 0], rotation: [0, 0, Math.PI / 2],
  });
  for (const ex of [-1, 1]) {
    batch.add(chamferBox(0.030, 0.054, 0.094, 0.010), ridgeMat, { position: [ex * (ridgeLen / 2 - 0.010), rise + 0.014, 0] });
  }
  const boardLen = Math.hypot(rise, ze) + 0.032;
  const bargeOffset = boardLen / 2 - 0.018;
  const fasciaLen = length + 2 * overhangGable + 0.016;
  const gutterLen = length + 2 * overhangGable + 0.05;
  const hangerCount = Math.max(3, Math.round(length / 0.13));
  const rafterCount = Math.max(3, Math.round(length / rafterEvery) + 1);
  for (const side of [-1, 1]) {
    batch.add(chamferBox(fasciaLen, 0.034, 0.026, 0.006), trimMat, { position: [0, ye - 0.018, side * (ze + 0.002)] });
    batch.add(new THREE.CylinderGeometry(0.0105, 0.0105, gutterLen, 8, 1), gutterMat, {
      position: [0, ye - 0.042, side * (ze + 0.013)], rotation: [0, 0, Math.PI / 2],
    });
    for (let i = 0; i < hangerCount; i += 1) {
      const gx = -length / 2 + 0.05 + (i / Math.max(1, hangerCount - 1)) * (length - 0.10);
      batch.add(box(0.014, 0.018, 0.030), gutterMat, { position: [gx, ye - 0.028, side * (ze + 0.002)] });
    }
    for (const ex of [-1, 1]) {
      batch.add(chamferBox(0.036, 0.056, boardLen, 0.008), trimMat, {
        position: [ex * xEdge, rise - bargeOffset * sinA, side * bargeOffset * cosA],
        rotation: [side * angle, 0, 0],
      });
    }
    for (let i = 0; i < rafterCount; i += 1) {
      const rx = -length / 2 + 0.022 + (i / Math.max(1, rafterCount - 1)) * (length - 0.044);
      const rz = ze - 0.038;
      batch.add(chamferBox(0.017, 0.021, 0.072, 0.004), rafterMat, {
        position: [rx, rise - slope * rz - tV - 0.0065, side * rz],
        rotation: [side * angle, 0, 0],
      });
    }
  }
}

/** Round iron downpipe with shoe, wall clips and an elbow into the gutter. */
function addDownspout(batch, materials, { x, z, topY, bottomY, outlet }) {
  const mat = materials.iron;
  const h = topY - bottomY;
  batch.add(new THREE.CylinderGeometry(0.0085, 0.0085, h, 8, 1), mat, { position: [x, (topY + bottomY) / 2, z] });
  batch.add(chamferBox(0.022, 0.026, 0.022, 0.004), mat, { position: [x, bottomY + 0.008, z] });
  for (const f of [0.28, 0.70]) {
    batch.add(chamferBox(0.024, 0.012, 0.032, 0.004), mat, { position: [x, bottomY + h * f, z] });
  }
  const elbow = cylinderBetween([x, topY - 0.004, z], outlet, 0.0085, 8);
  batch.addWithMatrix(elbow.geometry, mat, elbow.matrix);
}

/** Oak rain barrel with staved belly, dark lid and three iron hoops. */
function addBarrelProp(batch, materials, { x, y = 0, z, r = 0.03, h = 0.086 }) {
  batch.add(new THREE.CylinderGeometry(r * 0.86, r * 0.84, h, 12, 1), materials.crate, { position: [x, y + h / 2, z] });
  batch.add(new THREE.CylinderGeometry(r, r, h * 0.46, 12, 1), materials.crate, { position: [x, y + h / 2, z] });
  batch.add(new THREE.CylinderGeometry(r * 0.8, r * 0.8, 0.006, 12, 1), materials.woodBeamDark, { position: [x, y + h + 0.003, z] });
  for (const [f, rr] of [[0.16, r * 0.89 + 0.0012], [0.5, r + 0.0012], [0.84, r * 0.89 + 0.0012]]) {
    batch.add(new THREE.CylinderGeometry(rr, rr, 0.008, 12, 1, true), materials.iron, { position: [x, y + h * f, z] });
  }
}

/** Slatted timber bench; origin on the ground under its centre, facing +Z. */
function addBench(batch, materials, { length = 0.10, depth = 0.032, seatY = 0.042, backTop = 0.086 } = {}) {
  batch.add(chamferBox(length, 0.012, depth, 0.004), materials.woodBeam, { position: [0, seatY, 0] });
  batch.add(box(length - 0.012, 0.012, 0.006), materials.woodBeamDark, { position: [0, seatY - 0.011, depth / 2 - 0.006] });
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      batch.add(chamferBox(0.009, seatY, 0.008, 0.002), materials.woodBeamDark, {
        position: [sx * (length / 2 - 0.010), seatY / 2, sz * (depth / 2 - 0.009)],
      });
    }
    batch.add(chamferBox(0.009, backTop - seatY + 0.008, 0.009, 0.002), materials.woodBeamDark, {
      position: [sx * (length / 2 - 0.008), seatY + (backTop - seatY) / 2, -depth / 2 + 0.004],
    });
  }
  for (const yy of [seatY + 0.022, backTop - 0.010]) {
    batch.add(box(length - 0.006, 0.012, 0.006), materials.woodBeam, { position: [0, yy, -depth / 2 + 0.004] });
  }
  batch.add(chamferBox(length + 0.006, 0.011, 0.012, 0.003), materials.woodBeam, { position: [0, backTop, -depth / 2 + 0.004] });
}

/** A tapered woven fishing creel with hoops, rope handle and a net bundle. */
function addCreel(batch, materials, { x, y = 0, z, r = 0.024, h = 0.05 }) {
  batch.add(new THREE.CylinderGeometry(r, r * 0.76, h, 10, 1), materials.crate, { position: [x, y + h / 2, z] });
  batch.add(new THREE.CylinderGeometry(r * 1.08, r * 1.08, 0.007, 10, 1), materials.woodBeamDark, { position: [x, y + h - 0.002, z] });
  for (const f of [0.3, 0.62]) {
    const rr = r * (1 + (f - 0.5) * 0.08 + 0.015);
    batch.add(new THREE.CylinderGeometry(rr, rr, 0.005, 10, 1, true), materials.crateBand, { position: [x, y + h * f, z] });
  }
  batch.add(new THREE.TorusGeometry(r * 0.86, 0.0032, 4, 12, Math.PI), materials.rope, { position: [x, y + h + 0.002, z] });
  batch.add(blossom, materials.woodBeamDark, { position: [x + r * 0.25, y + h + 0.004, z + r * 0.2], scale: [r * 0.5, r * 0.32, r * 0.5] });
}

/** Little glowing lantern centred on its glass; s scales the whole fixture. */
function drawLantern(batch, materials, [lx, ly, lz], s = 1) {
  batch.add(box(0.024 * s, 0.030 * s, 0.024 * s), materials.windowLit, { position: [lx, ly, lz] });
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      batch.add(box(0.0045 * s, 0.034 * s, 0.0045 * s), materials.iron, { position: [lx + sx * 0.013 * s, ly, lz + sz * 0.013 * s] });
    }
  }
  batch.add(new THREE.ConeGeometry(0.024 * s, 0.016 * s, 4), materials.iron, { position: [lx, ly + 0.024 * s, lz], rotation: [0, Math.PI / 4, 0] });
  batch.add(chamferBox(0.032 * s, 0.007 * s, 0.032 * s, 0.002 * s), materials.iron, { position: [lx, ly - 0.019 * s, lz] });
  batch.add(blossom, materials.brass, { position: [lx, ly - 0.028 * s, lz], scale: [0.005 * s, 0.007 * s, 0.005 * s] });
  batch.add(blossom, materials.brassDark, { position: [lx, ly + 0.037 * s, lz], scale: [0.005 * s, 0.005 * s, 0.005 * s] });
}

/** Wall-anchored iron bracket lantern; (x,y,z) is the anchor on the wall. */
function addWallSconce(batch, materials, { x, y, z, rotY = 0, scale = 1 }) {
  batch.withTransform({ position: [x, y, z], rotation: [0, rotY, 0], scale: [scale, scale, scale] }, () => {
    batch.add(chamferBox(0.018, 0.030, 0.008, 0.003), materials.iron, { position: [0, 0, 0.004] });
    batch.add(box(0.007, 0.007, 0.030), materials.iron, { position: [0, 0.006, 0.017] });
    batch.add(box(0.006, 0.014, 0.006), materials.iron, { position: [0, -0.002, 0.030] });
    drawLantern(batch, materials, [0, -0.035, 0.030], 0.9);
  });
}

/** Irregular bevel-extruded flagstone; y runs 0..thick with a flat top. */
function flagstoneGeometry(rx, rz, thick, seed) {
  const rng = makeRng(seed);
  const n = 9;
  const shape = new THREE.Shape();
  for (let i = 0; i < n; i += 1) {
    const a = (i / n) * Math.PI * 2;
    const j = 1 + rng.range(-0.11, 0.12);
    const px = Math.cos(a) * rx * j;
    const pz = Math.sin(a) * rz * j;
    if (i === 0) shape.moveTo(px, pz);
    else shape.lineTo(px, pz);
  }
  shape.closePath();
  const geometry = new THREE.ExtrudeGeometry(shape, {
    depth: thick - 0.014, bevelEnabled: true, bevelThickness: 0.007, bevelSize: 0.007, bevelSegments: 1, steps: 1, curveSegments: 1,
  });
  geometry.rotateX(-Math.PI / 2);
  geometry.translate(0, 0.007, 0);
  geometry.computeVertexNormals();
  return geometry;
}

/**
 * A timber house with painted clapboard walls, a pitched slate roof, corner
 * boards, bargeboards and stone footings. Built with the ridge along local X
 * (or Z for gable-front houses); the front is always the +Z wall.
 */
function addHouse(batch, materials, spec) {
  if (!spec.inspectId) throw new Error('Every house needs an inspectId for the atelier.');
  return batch.withScope(spec.inspectId, () => buildHouse(batch, materials, spec));
}

function buildHouse(batch, materials, spec) {
  const {
    x, z, width, depth, wallHeight, roofRise, wall = 'red', rotY = 0,
    ridgeAlong = 'x', floorY: floorOverride, chimneys = [], features, scale = 1,
  } = spec;
  const ground = terrainHeight(x, z);
  const floorY = floorOverride ?? ground + 0.13;
  const Y0 = floorY + 0.06;

  // Stone footing runs down into the island so it never floats on a slope.
  // Deep bevelled plinth → slender bed moulding → projecting water-table cap
  // → ashlar courses; every layer is concentric and overlaps the next.
  const footingBottom = Math.min(ground - 0.12, floorY - 0.16);
  const capBottom = Y0 - 0.032 * scale;
  const footingTop = capBottom + 0.004 * scale;
  const plinthW = (width + 0.082) * scale;
  const plinthD = (depth + 0.082) * scale;
  batch.add(chamferBox(plinthW, footingTop - footingBottom, plinthD, 0.020 * scale), materials.foundation, {
    position: [x, (footingBottom + footingTop) / 2, z],
    rotation: [0, rotY, 0],
  });
  const deep = footingTop - footingBottom;
  const courses = Math.max(1, Math.floor(deep / (0.115 * scale)));
  for (let i = 1; i <= courses; i += 1) {
    const cy = footingBottom + deep * (i / (courses + 1));
    batch.add(chamferBox(plinthW + 0.010 * scale, 0.014 * scale, plinthD + 0.010 * scale, 0.004 * scale), materials.stoneMid, {
      position: [x, cy, z],
      rotation: [0, rotY, 0],
    });
  }
  batch.add(chamferBox((width + 0.112) * scale, 0.014 * scale, (depth + 0.112) * scale, 0.004 * scale), materials.stoneMid, {
    position: [x, Y0 - 0.038 * scale, z],
    rotation: [0, rotY, 0],
  });
  batch.add(chamferBox((width + 0.138) * scale, 0.038 * scale, (depth + 0.138) * scale, 0.012 * scale), materials.stoneLight, {
    position: [x, Y0 - 0.015 * scale, z],
    rotation: [0, rotY, 0],
  });

  batch.withTransform({ position: [x, Y0, z], rotation: [0, rotY, 0], scale: [scale, scale, scale] }, () => {
    const wallMat = materials.walls[wall];
    batch.add(box(width, wallHeight, depth), wallMat, { position: [0, wallHeight / 2, 0] });

    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        batch.add(chamferBox(0.034, wallHeight + 0.006, 0.034, 0.008), materials.trim, {
          position: [sx * (width / 2 - 0.013), wallHeight / 2 + 0.003, sz * (depth / 2 - 0.013)],
        });
        // A little plinth block where each corner board meets the stone cap.
        if (spec.cornerPlinths !== false) {
          batch.add(chamferBox(0.044, 0.018, 0.044, 0.006), materials.trimShade, {
            position: [sx * (width / 2 - 0.010), 0.010, sz * (depth / 2 - 0.010)],
          });
        }
      }
    }

    // Roof, gable infill and the shared ridge/eave dressing live in one
    // ridge-local frame so both orientations get identical joinery.
    const roofOpts = {
      overhangSide: 0.07, overhangGable: 0.08, thickness: 0.045, tile: 0.76,
      ...(spec.roof ?? {}),
    };
    const halfSpan = ridgeAlong === 'x' ? depth / 2 : width / 2;
    const length = ridgeAlong === 'x' ? width : depth;
    const roofTransform = ridgeAlong === 'x'
      ? { position: [0, wallHeight, 0] }
      : { position: [0, wallHeight, 0], rotation: [0, Math.PI / 2, 0] };
    batch.withTransform(roofTransform, () => {
      batch.add(makeGableEndsGeometry(length, halfSpan, roofRise, wallHeight), wallMat);
      batch.add(makeRoofGeometry(length, halfSpan, roofRise, roofOpts), materials.roof);
      addRoofDressing(batch, materials, {
        length, halfSpan, rise: roofRise, ...roofOpts,
        trimMat: roofOpts.trimMat ?? materials.trim,
        rafterMat: roofOpts.rafterMat ?? materials.woodBeam,
      });
    });

    // Downpipes drop from the eave gutter to the stone cap.
    const slope = roofRise / halfSpan;
    const ze = halfSpan + roofOpts.overhangSide;
    const gutterY = wallHeight - slope * roofOpts.overhangSide - 0.042;
    (spec.downspouts ?? []).forEach(([a, b]) => {
      if (ridgeAlong === 'x') {
        const px = a * (width / 2 + 0.012);
        const pz = b * (depth / 2 + 0.012);
        addDownspout(batch, materials, { x: px, z: pz, topY: gutterY - 0.016, bottomY: 0.014, outlet: [px, gutterY, b * ze] });
      } else {
        const px = a * (width / 2 + 0.012);
        const pz = b * (depth / 2 + 0.012);
        addDownspout(batch, materials, { x: px, z: pz, topY: gutterY - 0.016, bottomY: 0.014, outlet: [a * ze, gutterY, pz] });
      }
    });

    chimneys.forEach(([cx, cz, extra]) => addChimney(batch, materials, cx, cz, wallHeight, roofRise, extra ?? 0.15));

    if (features) {
      features({
        batch,
        materials,
        width,
        depth,
        halfW: width / 2,
        halfD: depth / 2,
        wallHeight,
        roofRise,
        ridgeAlong,
        roofOptions: roofOpts,
        gutterY,
      });
    }
  });
}

function buildTownHouses(batch, materials, rng) {
  const win = (x, y, z, rot, opts) => placeWindow(batch, materials, x, y, z, rot, opts);
  const door = (x, y, z, opts) => placeDoor(batch, materials, x, y, z, 0, opts);
  const stone = (cx, cy, cz, w, h, d, c, mat) => batch.add(chamferBox(w, h, d, c), mat, { position: [cx, cy, cz] });

  // 1 — the two-storey ochre merchant's house, dominating the upper terrace.
  addHouse(batch, materials, {
    inspectId: 'house-ochre',
    scale: HOUSE_SCALE,
    x: -0.17, z: -0.34, width: 0.74, depth: 0.56, wallHeight: 0.62, roofRise: 0.34,
    wall: 'yellow', ridgeAlong: 'x', rotY: -0.09,
    roof: { tile: 0.8 },
    downspouts: [[1, 1], [-1, -1]],
    chimneys: [[-0.23, -0.075], [0.2, -0.095, 0.12]],
    features: ({ halfW, halfD, wallHeight }) => {
      const fz = halfD + 0.002;
      // --- merchant entrance: fanlight, timber porch canopy, lantern, step
      const dx = -0.255;
      const dh = 0.236;
      const dw = 0.108;
      door(dx, 0.137, fz, { w: dw, h: dh, fan: true });
      const apex = 0.137 + dh / 2 + dw / 2 + 0.065;
      batch.add(chamferBox(0.044, 0.018, 0.030, 0.005), materials.trim, { position: [dx, apex + 0.009, fz + 0.004] });
      const medallionY = 0.600;
      const postTop = medallionY - 0.066;
      const postBottom = apex + 0.018;
      batch.add(chamferBox(0.022, postTop - postBottom, 0.018, 0.004), materials.trim, { position: [dx, (postTop + postBottom) / 2, fz + 0.004] });
      batch.add(chamferBox(0.036, 0.014, 0.024, 0.004), materials.trimShade, { position: [dx, postBottom + 0.012, fz + 0.004] });
      batch.add(chamferBox(0.036, 0.014, 0.024, 0.004), materials.trimShade, { position: [dx, postTop - 0.012, fz + 0.004] });
      // gilded round attic window in the front gable
      const mz = fz + 0.007;
      batch.add(new THREE.CylinderGeometry(0.070, 0.070, 0.014, 24), materials.trimShade, { position: [dx, medallionY, mz], rotation: [Math.PI / 2, 0, 0] });
      batch.add(new THREE.CircleGeometry(0.055, 24), materials.windowLit, { position: [dx, medallionY, mz + 0.0075] });
      batch.add(new THREE.TorusGeometry(0.057, 0.010, 6, 24), materials.trim, { position: [dx, medallionY, mz + 0.011] });
      batch.add(box(0.007, 0.112, 0.008), materials.trim, { position: [dx, medallionY, mz + 0.010] });
      batch.add(box(0.112, 0.007, 0.008), materials.trim, { position: [dx, medallionY, mz + 0.010] });
      batch.add(blossom, materials.brass, { position: [dx, medallionY, mz + 0.016], scale: [0.008, 0.008, 0.005] });
      batch.add(chamferBox(0.024, 0.024, 0.022, 0.005), materials.trimShade, { position: [dx, medallionY + 0.064, mz + 0.008] });
      // slate pent canopy on turned timber brackets
      const cx = dx;
      batch.add(chamferBox(0.172, 0.016, 0.066, 0.007), materials.roof, { position: [cx, 0.314, fz + 0.065], rotation: [0.2, 0, 0] });
      batch.add(new THREE.CylinderGeometry(0.011, 0.011, 0.186, 8, 1), materials.roofRidge, {
        position: [cx, 0.3235, fz + 0.0915], rotation: [0, 0, Math.PI / 2],
      });
      for (const sx of [-1, 1]) {
        batch.add(chamferBox(0.014, 0.062, 0.014, 0.004), materials.woodBeam, { position: [cx + sx * 0.077, 0.279, fz + 0.074] });
        batch.add(chamferBox(0.012, 0.012, 0.076, 0.004), materials.woodBeamDark, { position: [cx + sx * 0.077, 0.302, fz + 0.038] });
        batch.add(chamferBox(0.010, 0.079, 0.010, 0.003), materials.woodBeam, {
          position: [cx + sx * 0.077, 0.284, fz + 0.0385], rotation: [1.15, 0, 0],
        });
      }
      batch.add(box(0.005, 0.018, 0.005), materials.iron, { position: [cx + 0.060, 0.289, fz + 0.072] });
      drawLantern(batch, materials, [cx + 0.060, 0.250, fz + 0.072], 0.95);
      stone(dx, -0.006, fz + 0.028, 0.186, 0.024, 0.084, 0.008, materials.stoneLight);
      batch.add(box(0.150, 0.003, 0.014), materials.stoneMid, { position: [dx, 0.0065, fz + 0.054] });

      // ground-floor shop windows and the brass merchant plaque
      win(-0.045, 0.278, fz, 0, { w: 0.104, h: 0.128, flowers: true });
      win(0.195, 0.278, fz, 0, { w: 0.104, h: 0.128, lit: true });
      const px = -0.139;
      batch.add(chamferBox(0.034, 0.052, 0.010, 0.003), materials.brassDark, { position: [px, 0.19, fz + 0.006] });
      batch.add(blossom, materials.brass, { position: [px, 0.199, fz + 0.011], scale: [0.012, 0.012, 0.006] });
      batch.add(box(0.024, 0.005, 0.006), materials.brass, { position: [px, 0.181, fz + 0.012] });
      batch.add(box(0.018, 0.004, 0.006), materials.brass, { position: [px, 0.172, fz + 0.012] });
      // four small upper-storey casements tucked clear of the eave
      [-0.135, -0.005, 0.125, 0.255].forEach((ux, i) => {
        win(ux, 0.456, fz, 0, { w: 0.07, h: 0.07, petite: true, apron: false, brackets: false, lit: i === 1 || i === 3 });
      });

      // right-hand gable: two storeys of shuttered sash windows
      for (const pz of [-0.125, 0.125]) {
        win(halfW + 0.002, 0.29, pz, Math.PI / 2, { w: 0.098, h: 0.125, shutters: true, flowers: pz > 0, planterMat: materials.woodBeamDark });
      }
      for (const pz of [-0.12, 0.12]) {
        win(halfW + 0.002, 0.517, pz, Math.PI / 2, {
          w: 0.088, h: 0.145, shutters: true, brackets: false, lit: pz > 0,
        });
      }
      win(halfW + 0.003, wallHeight + 0.11, 0, Math.PI / 2, { w: 0.074, h: 0.086 });
      // left-hand gable mirrors it with a warm upper light
      for (const pz of [-0.125, 0.125]) {
        win(-halfW - 0.002, 0.29, pz, -Math.PI / 2, { w: 0.098, h: 0.125, shutters: true, flowers: pz > 0, planterMat: materials.woodBeamDark });
      }
      for (const pz of [-0.12, 0.12]) {
        win(-halfW - 0.002, 0.517, pz, -Math.PI / 2, {
          w: 0.088, h: 0.145, shutters: true, brackets: false, lit: pz < 0,
        });
      }
      win(-halfW - 0.003, wallHeight + 0.11, 0, -Math.PI / 2, { w: 0.074, h: 0.086 });
      // rear windows with little herb boxes under the gutter
      for (const px2 of [-0.17, 0.17]) {
        win(px2, 0.305, -fz, Math.PI, { w: 0.095, h: 0.135, shutters: true, flowers: true });
      }
    },
  });

  // 2 — red harbour warehouse, tucked against the ochre house.
  addHouse(batch, materials, {
    inspectId: 'house-warehouse',
    scale: HOUSE_SCALE,
    x: -0.61, z: 0.43, width: 0.39, depth: 0.47, wallHeight: 0.36, roofRise: 0.22,
    wall: 'red', ridgeAlong: 'x', rotY: 0.05, floorY: 0.51,
    downspouts: [[1, 1], [-1, 1]],
    chimneys: [[0.075, -0.07]],
    features: ({ batch, materials, halfW, halfD, wallHeight }) => {
      const fz = halfD + 0.002;
      // reinforced double-band door and the low loading window beside it
      door(-0.085, 0.125, fz, { w: 0.092, h: 0.2, ironwork: true, kickMat: materials.iron });
      win(0.098, 0.164, fz, 0, { w: 0.092, h: 0.128, brackets: false, apron: true, planterMat: materials.crateBand });
      stone(-0.085, 0.002, fz + 0.022, 0.15, 0.026, 0.07, 0.006, materials.stoneMid);

      // left gable: shuttered store window under a timber loading awning
      win(-halfW - 0.002, 0.205, 0.02, -Math.PI / 2, {
        w: 0.105, h: 0.14, shutters: true, shutterMat: materials.woodBeamDark, cap: true,
      });
      batch.withTransform({ position: [-halfW - 0.003, 0, 0.02], rotation: [0, -Math.PI / 2, 0] }, () => {
        batch.add(chamferBox(0.20, 0.016, 0.075, 0.006), materials.roofRidge, { position: [0, 0.327, 0.036], rotation: [0.25, 0, 0] });
        batch.add(chamferBox(0.208, 0.012, 0.012, 0.004), materials.woodBeamDark, { position: [0, 0.320, 0.070] });
        for (const sx of [-0.085, 0.085]) {
          batch.add(chamferBox(0.012, 0.050, 0.012, 0.003), materials.woodBeamDark, { position: [sx, 0.288, 0.060] });
          batch.add(chamferBox(0.028, 0.012, 0.028, 0.004), materials.iron, { position: [sx, 0.308, 0.060] });
        }
      });
      // painted freight sign + brass anchor emblem on the left gable
      batch.withTransform({ position: [-halfW - 0.008, 0.395, 0], rotation: [0, -Math.PI / 2, 0] }, () => {
        batch.add(chamferBox(0.19, 0.036, 0.010, 0.003), materials.woodBeamDark, { position: [0, 0, 0] });
        batch.add(chamferBox(0.198, 0.008, 0.014, 0.002), materials.iron, { position: [0, 0.020, 0] });
        batch.add(chamferBox(0.198, 0.008, 0.014, 0.002), materials.iron, { position: [0, -0.020, 0] });
        batch.add(new THREE.TorusGeometry(0.007, 0.0022, 4, 8), materials.brass, { position: [-0.072, 0.004, 0.007] });
        batch.add(box(0.004, 0.018, 0.004), materials.brass, { position: [-0.072, -0.006, 0.007] });
        batch.add(box(0.014, 0.0035, 0.004), materials.brass, { position: [-0.072, -0.003, 0.007] });
        // abstract painted lettering
        const glyphs = [0.016, 0.011, 0.018, 0.013, 0.016, 0.010];
        let gx = -0.03;
        glyphs.forEach((gw, i) => {
          batch.add(box(gw, 0.0028, 0.004), materials.trim, { position: [gx + gw / 2, 0.006, 0.0065] });
          batch.add(box(gw, 0.0028, 0.004), materials.trim, { position: [gx + gw / 2, -0.004, 0.0065] });
          if (i % 2 === 0) batch.add(box(0.003, 0.016, 0.004), materials.trim, { position: [gx + 0.002, 0, 0.0065] });
          else batch.add(box(0.003, 0.016, 0.004), materials.trim, { position: [gx + gw - 0.002, 0, 0.0065] });
          gx += gw + 0.005;
        });
      });
      // hoist beam, rolled-iron brace, pulley and hanging hook on the left gable
      batch.add(chamferBox(0.13, 0.038, 0.038, 0.006), materials.woodBeamDark, { position: [-halfW - 0.035, 0.472, 0] });
      batch.add(chamferBox(0.028, 0.086, 0.026, 0.004), materials.woodBeam, { position: [-halfW - 0.046, 0.4335, 0], rotation: [0, 0, 1.117] });
      batch.add(new THREE.TorusGeometry(0.022, 0.007, 6, 12), materials.iron, { position: [-halfW - 0.088, 0.435, 0.0] });
      batch.add(new THREE.CylinderGeometry(0.009, 0.009, 0.022, 8), materials.iron, { position: [-halfW - 0.088, 0.452, 0] });
      batch.add(new THREE.CylinderGeometry(0.004, 0.004, 0.16, 6), materials.rope, { position: [-halfW - 0.112, 0.362, 0.011] });
      batch.add(new THREE.TorusGeometry(0.014, 0.0045, 5, 10), materials.iron, { position: [-halfW - 0.112, 0.275, 0.011] });
      batch.add(box(0.007, 0.03, 0.007), materials.iron, { position: [-halfW - 0.122, 0.259, 0.011], rotation: [0, 0, -0.5] });

      // right gable: plainer shuttered window + low loft light
      win(halfW + 0.002, 0.205, -0.015, Math.PI / 2, { w: 0.1, h: 0.138, shutters: true, shutterMat: materials.woodBeamDark });
      for (const s of [-1, 1]) {
        win(s * (halfW + 0.003), wallHeight + 0.03, 0, s * Math.PI / 2, { w: 0.056, h: 0.066, apron: true, brackets: false });
      }
    },
  });

  // 3 & 4 — twin red cabins directly on the main boardwalk.
  addHouse(batch, materials, {
    inspectId: 'house-west-cabin',
    scale: HOUSE_SCALE,
    x: 0.28, z: 0.59, width: 0.285, depth: 0.29, wallHeight: 0.35, roofRise: 0.21,
    wall: 'redDeep', ridgeAlong: 'x', rotY: 0.035, floorY: 0.50,
    downspouts: [[1, -1]],
    chimneys: [[-0.05, -0.05, 0.11]],
    features: ({ halfW, halfD, wallHeight }) => {
      const fz = halfD + 0.002;
      door(-0.064, 0.104, fz, { w: 0.096, h: 0.186, petite: true });
      win(0.076, 0.118, fz, 0, { w: 0.07, h: 0.084, lit: true, petite: true });
      // woven door mat in front of the threshold on the stone cap
      batch.add(chamferBox(0.086, 0.007, 0.020, 0.0025), materials.rope, { position: [-0.064, 0.0065, fz + 0.055] });
      for (const s of [-1, 1]) {
        win(s * (halfW + 0.002), 0.21, 0.0, s * Math.PI / 2, {
          w: 0.085, h: 0.125, shutters: true, shutterMat: materials.pineMid, flowers: true, planterMat: materials.woodBeamDark,
        });
      }
      addCreel(batch, materials, { x: halfW + 0.043, y: 0.004, z: -0.083, r: 0.020, h: 0.042 });
    },
  });

  addHouse(batch, materials, {
    inspectId: 'house-east-cabin',
    scale: HOUSE_SCALE,
    x: 0.72, z: 0.59, width: 0.30, depth: 0.29, wallHeight: 0.36, roofRise: 0.22,
    wall: 'red', ridgeAlong: 'x', rotY: -0.04, floorY: 0.49,
    downspouts: [[-1, -1]],
    chimneys: [[0.055, -0.055, 0.12]],
    features: ({ halfW, halfD, wallHeight }) => {
      const fz = halfD + 0.002;
      door(0.06, 0.104, fz, { w: 0.095, h: 0.186, petite: true });
      win(-0.074, 0.118, fz, 0, { w: 0.072, h: 0.084, lit: true, petite: true });
      for (const s of [-1, 1]) {
        win(s * (halfW + 0.002), 0.21, 0.0, s * Math.PI / 2, {
          w: 0.085, h: 0.125, shutters: true, shutterMat: materials.walls.redDeep, flowers: true, planterMat: materials.woodBeam,
        });
      }
      // slatted bench and a fish creel resting on the eastern stone ledge
      batch.withTransform({ position: [halfW + 0.045, 0.004, 0.012], rotation: [0, Math.PI / 2, 0] }, () => {
        addBench(batch, materials, { length: 0.10, depth: 0.032, seatY: 0.042, backTop: 0.086 });
      });
      addCreel(batch, materials, { x: halfW + 0.041, y: 0.004, z: -0.078, r: 0.021, h: 0.044 });
    },
  });

  // 5 — the little ivory cottage pressed between the red gable house and heather cliff.
  addHouse(batch, materials, {
    inspectId: 'house-ivory',
    scale: HOUSE_SCALE,
    x: 1.57, z: 0.34, width: 0.40, depth: 0.44, wallHeight: 0.35, roofRise: 0.25,
    wall: 'white', ridgeAlong: 'z', rotY: 0.02, floorY: 0.60,
    roof: { trimMat: materials.trim, rafterMat: materials.trimShade },
    downspouts: [[1, -1], [-1, 1]],
    chimneys: [[0.085, -0.1, 0.1]],
    features: ({ halfW, halfD, wallHeight }) => {
      const fz = halfD + 0.002;
      // front: hooded door, flower-box window and a tiny gable casement
      door(-0.092, 0.12, fz, { w: 0.1, h: 0.215, material: materials.woodBeam, cornice: true });
      win(0.086, 0.195, fz, 0, { w: 0.09, h: 0.13, flowers: true, planterMat: materials.woodBeamDark });
      win(0, wallHeight + 0.038, fz, 0, { w: 0.07, h: 0.074, petite: true, lit: true });
      // west eave wall: two low, wide sash windows under the long eave
      for (const pz of [-0.105, 0.09]) {
        win(-halfW - 0.002, 0.133, pz, -Math.PI / 2, { w: 0.1, h: 0.132, brackets: false });
      }
      // east eave wall: one sash window and a slim back door
      win(halfW + 0.002, 0.133, -0.085, Math.PI / 2, { w: 0.10, h: 0.132, brackets: false });
      // rear gable: side/rear door under a slate canopy, hand lantern, gable casement
      const backZ = -fz;
      door(-0.06, 0.104, backZ, { w: 0.088, h: 0.186, petite: true, material: materials.woodBeam });
      batch.withTransform({ position: [0, 0, -fz], rotation: [0, Math.PI, 0] }, () => {
        const cx = 0.06;
        batch.add(chamferBox(0.196, 0.016, 0.07, 0.006), materials.roof, { position: [cx, 0.244, 0.05], rotation: [0.24, 0, 0] });
        batch.add(chamferBox(0.206, 0.012, 0.012, 0.004), materials.roofRidge, { position: [cx, 0.236, 0.085] });
        for (const sx of [-1, 1]) {
          batch.add(chamferBox(0.012, 0.046, 0.012, 0.003), materials.trimShade, { position: [cx + sx * 0.088, 0.216, 0.072] });
          batch.add(chamferBox(0.034, 0.014, 0.030, 0.004), materials.trimShade, { position: [cx + sx * 0.088, 0.248, 0.058] });
        }
        win(0, wallHeight + 0.038, 0, 0, { w: 0.07, h: 0.074, petite: true });
      });
      addWallSconce(batch, materials, { x: 0.075, y: 0.196, z: -fz + 0.001, rotY: Math.PI, scale: 0.9 });
      // climbing rose hugging the front-left corner board (clear of the door frame)
      const vine = [
        [-0.204, 0.052, 0.010, 0.021, 'shrub'], [-0.199, 0.094, 0.018, 0.024, 'pineMid'],
        [-0.206, 0.138, 0.010, 0.023, 'shrub'], [-0.201, 0.176, 0.020, 0.023, 'mossLight'],
        [-0.205, 0.218, 0.012, 0.022, 'pineMid'], [-0.208, 0.252, 0.006, 0.019, 'shrub'],
        [-0.201, 0.276, 0.016, 0.018, 'pineMid'],
      ];
      vine.forEach(([vx, vy, vz, vr, mat], i) => {
        batch.add(blossom, materials[mat], {
          position: [vx, vy, fz + vz], scale: [vr, vr * 1.08, vr * 0.82], rotation: [i * 0.7, i, 0.3],
        });
      });
      const buds = [[-0.196, 0.068, 0.030, 'flowerPink'], [-0.190, 0.108, 0.036, 'flowerPale'], [-0.197, 0.122, 0.024, 'flowerRose'],
        [-0.192, 0.168, 0.038, 'flowerPink'], [-0.198, 0.198, 0.026, 'flowerPale'], [-0.200, 0.232, 0.030, 'flowerRose'],
        [-0.195, 0.264, 0.022, 'flowerPink'], [-0.192, 0.148, 0.028, 'flowerPale']];
      buds.forEach(([bx, by, bz, mat]) => {
        batch.add(blossom, materials[mat], { position: [bx, by, fz + bz], scale: [0.0085, 0.0085, 0.0075] });
      });
      batch.add(new THREE.CylinderGeometry(0.0035, 0.0035, 0.27, 6), materials.pineMid, {
        position: [-0.205, 0.15, fz + 0.004], rotation: [0, 0, 0.03],
      });
    },
  });

  // 6 — hero red gable house on the eastern terrace.
  addHouse(batch, materials, {
    inspectId: 'house-hero-gable',
    scale: HOUSE_SCALE,
    x: 1.54, z: -0.51, width: 0.68, depth: 0.56, wallHeight: 0.44, roofRise: 0.39,
    wall: 'red', ridgeAlong: 'z', rotY: -0.13,
    roof: { tile: 0.8 },
    downspouts: [[1, 1], [-1, 1], [1, -1], [-1, -1]],
    chimneys: [[0.155, -0.08, 0.13]],
    features: ({ batch, materials, halfW, halfD, wallHeight, roofRise }) => {
      const fz = halfD + 0.002;
      const slope = roofRise / halfW;
      const tV = 0.045 * Math.hypot(halfW, roofRise) / halfW;
      // --- entrance: fanlight door, keystone, console brackets, twin stone steps
      const dw = 0.108;
      const dh = 0.222;
      const dy = 0.125;
      door(0, dy, fz, { w: dw, h: dh, fan: true, material: materials.doorWood });
      stone(0, 0.002, fz + 0.034, 0.176, 0.022, 0.085, 0.008, materials.stoneLight);
      stone(0, -0.004, fz + 0.075, 0.212, 0.024, 0.066, 0.008, materials.stoneMid);
      for (const sx of [-1, 1]) {
        batch.add(chamferBox(0.016, 0.036, 0.05, 0.005), materials.trimShade, { position: [sx * 0.088, dy - dh / 2 + 0.004, fz + 0.03] });
      }
      // --- round gable oculus on a turned pendant post over the fanlight
      const spring = dy + dh / 2 + 0.029;
      const outerR = dw / 2 + 0.036;
      const apex = spring + outerR;
      const oy = 0.6;
      const oz = fz + 0.007;
      const postTop = oy - 0.063;
      batch.add(chamferBox(0.04, 0.018, 0.028, 0.005), materials.trim, { position: [0, apex + 0.009, fz + 0.004] });
      batch.add(chamferBox(0.020, postTop - (apex + 0.018), 0.018, 0.004), materials.trim, {
        position: [0, (postTop + apex + 0.018) / 2, fz + 0.004],
      });
      batch.add(chamferBox(0.034, 0.012, 0.024, 0.004), materials.trimShade, { position: [0, apex + 0.032, fz + 0.004] });
      batch.add(chamferBox(0.034, 0.012, 0.024, 0.004), materials.trimShade, { position: [0, postTop - 0.012, fz + 0.004] });
      batch.add(new THREE.CylinderGeometry(0.07, 0.07, 0.014, 24), materials.trimShade, { position: [0, oy, oz], rotation: [Math.PI / 2, 0, 0] });
      batch.add(new THREE.CircleGeometry(0.055, 24), materials.windowLit, { position: [0, oy, oz + 0.0075] });
      batch.add(new THREE.TorusGeometry(0.057, 0.009, 6, 24), materials.trim, { position: [0, oy, oz + 0.011] });
      batch.add(box(0.007, 0.112, 0.008), materials.trim, { position: [0, oy, oz + 0.010] });
      batch.add(box(0.112, 0.007, 0.008), materials.trim, { position: [0, oy, oz + 0.010] });
      batch.add(blossom, materials.brass, { position: [0, oy, oz + 0.016], scale: [0.008, 0.008, 0.005] });
      batch.add(chamferBox(0.022, 0.022, 0.02, 0.005), materials.trimShade, { position: [0, oy + 0.065, oz + 0.008] });
      // raised oak raking battens following the gable slope
      const roofAngle = Math.atan(slope);
      const ka = Math.PI / 2 + roofAngle;
      for (const s of [-1, 1]) {
        const bx = s * 0.152;
        const by = wallHeight + roofRise - tV - slope * Math.abs(bx) - 0.02;
        batch.add(chamferBox(0.020, 0.40, 0.018, 0.005), materials.woodBeam, {
          position: [bx, by, fz + 0.004], rotation: [0, 0, s > 0 ? -ka : ka],
        });
        for (const t of [-0.16, 0.0, 0.16]) {
          batch.add(blossom, materials.brassDark, {
            position: [bx + s * Math.cos(roofAngle) * t, by - Math.sin(roofAngle) * t, fz + 0.014],
            scale: [0.0055, 0.0055, 0.004],
          });
        }
      }
      // --- ground floor front windows with deep flower boxes
      win(-0.208, 0.228, fz, 0, { w: 0.132, h: 0.165, flowers: true, planterMat: materials.woodBeamDark });
      win(0.208, 0.228, fz, 0, { w: 0.132, h: 0.165, lit: true, flowers: true, planterMat: materials.woodBeamDark });
      // eave-side sash windows, lowered clear of the eaves
      for (const [s, pz, lit] of [[1, 0.075, true], [1, -0.14, false], [-1, 0.085, false], [-1, -0.14, false]]) {
        win(s * (halfW + 0.002), 0.212, pz, s * Math.PI / 2, { w: 0.125, h: 0.162, lit });
      }
      // rear elevation: two green-shuttered windows and a small gable light
      for (const px of [-0.19, 0.19]) win(px, 0.23, -fz, Math.PI, { w: 0.12, h: 0.155, shutters: true, shutterMat: materials.pineMid });
      win(0, wallHeight + 0.105, -fz, Math.PI, { w: 0.07, h: 0.082 });
    },
  });

  // 7 — red boathouse on the raised heather-cove landing.
  addHouse(batch, materials, {
    inspectId: 'house-boathouse',
    scale: HOUSE_SCALE,
    x: 1.68, z: 1.57, width: 0.45, depth: 0.5, wallHeight: 0.37, roofRise: 0.235,
    wall: 'redDeep', ridgeAlong: 'z', rotY: 0.045, floorY: 0.535,
    roof: { tile: 0.8 },
    downspouts: [[1, -1], [-1, -1]],
    chimneys: [[0.1, -0.12, 0.11]],
    features: ({ batch, materials, halfW, halfD, wallHeight }) => {
      const fz = halfD + 0.002;
      // --- front: hooded door, landing step and flower-box window
      const dx = -0.078;
      door(dx, 0.13, fz, { w: 0.12, h: 0.228, material: materials.doorWood, cornice: true });
      // top lip on the cap + lower tread resting on the deck (local y ≈ -.0298)
      batch.add(chamferBox(0.162, 0.014, 0.038, 0.005), materials.stoneMid, { position: [dx, 0.004, halfD + 0.071] });
      batch.add(chamferBox(0.152, 0.034, 0.042, 0.007), materials.stoneLight, { position: [dx, -0.019, halfD + 0.093] });
      batch.add(chamferBox(0.11, 0.004, 0.014, 0.0015), materials.stoneMid, { position: [dx, -0.001, halfD + 0.093] });
      win(0.11, 0.198, fz, 0, { w: 0.086, h: 0.132, lit: true, flowers: true, planterMat: materials.woodBeam });
      win(0, wallHeight + 0.04, fz, 0, { w: 0.07, h: 0.08, petite: true });
      addWallSconce(batch, materials, { x: 0.11, y: 0.36, z: fz - 0.001, rotY: 0, scale: 0.9 });
      // --- west eave wall: two low sash windows
      for (const pz of [-0.09, 0.1]) win(-halfW - 0.002, 0.158, pz, -Math.PI / 2, { w: 0.1, h: 0.136 });
      // --- east eave wall: one window, a striped lifebuoy and a coiled rope
      win(halfW + 0.002, 0.158, 0.02, Math.PI / 2, { w: 0.112, h: 0.136 });
      batch.withTransform({ position: [halfW + 0.002, 0, 0], rotation: [0, Math.PI / 2, 0] }, () => {
        const bx = 0.14;
        const by = 0.185;
        batch.add(new THREE.TorusGeometry(0.046, 0.012, 8, 22), materials.trim, { position: [bx, by, 0.012] });
        for (let i = 0; i < 4; i += 1) {
          batch.add(new THREE.TorusGeometry(0.046, 0.0135, 6, 4, 0.42), materials.walls.red, {
            position: [bx, by, 0.012], rotation: [0, 0, i * Math.PI / 2 + Math.PI / 4 - 0.21],
          });
        }
        batch.add(blossom, materials.brassDark, { position: [bx, by + 0.062, 0.009], scale: [0.008, 0.008, 0.006] });
        // coiled mooring rope on a timber peg
        const cxp = -0.16;
        batch.add(new THREE.TorusGeometry(0.027, 0.006, 5, 16), materials.rope, { position: [cxp, 0.192, 0.012] });
        batch.add(new THREE.TorusGeometry(0.022, 0.006, 5, 14), materials.rope, { position: [cxp + 0.002, 0.188, 0.022] });
        batch.add(new THREE.TorusGeometry(0.017, 0.006, 5, 12), materials.rope, { position: [cxp - 0.001, 0.185, 0.031] });
        batch.add(blossom, materials.woodBeamDark, { position: [cxp, 0.218, 0.012], scale: [0.012, 0.014, 0.02] });
      });
      // --- rear gable: crossed oars hung above a little stern light
      batch.withTransform({ position: [0, 0, -fz], rotation: [0, Math.PI, 0] }, () => {
        for (const s of [-1, 1]) {
          const th = s * 0.62;
          const oy = 0.185;
          batch.add(chamferBox(0.012, 0.195, 0.012, 0.004), materials.woodBeamDark, { position: [0, oy, 0.010], rotation: [0, 0, th] });
          const ex = -Math.sin(th) * 0.095;
          const ey = Math.cos(th) * 0.095;
          batch.add(blossom, materials.woodBeam, { position: [ex, oy + ey, 0.012], scale: [0.021, 0.048, 0.008], rotation: [0, 0, th] });
          batch.add(new THREE.CylinderGeometry(0.0095, 0.0095, 0.024, 8), materials.iron, { position: [-ex, oy - ey, 0.010], rotation: [0, 0, th] });
          batch.add(blossom, materials.brassDark, { position: [-Math.sin(th) * 0.035, oy + Math.cos(th) * 0.035, 0.019], scale: [0.007, 0.007, 0.004] });
        }
        win(0, 0.41, 0, 0, { w: 0.07, h: 0.074, petite: true, lit: true });
      });
    },
  });

  // A handful of flat stepping stones up to the cove landing: three layered,
  // irregular flagstone treads (same centres, headings and footprint as before).
  const steps = [
    [1.53, 0.72], [1.58, 0.84], [1.60, 0.955],
  ];
  batch.withScope('dock-stone-steps', () => {
    steps.forEach(([sx, sz], index) => {
      const cx = sx + rng.range(-0.01, 0.01);
      const tx = rng.range(-0.03, 0.03);
      const ty = rng.range(-0.18, 0.18);
      const gy = terrainHeight(sx, sz);
      // buried foundation bed, wider than the treads so nothing floats on the slope
      batch.add(chamferBox(0.150, 0.05, 0.078, 0.008), materials.stoneMid, {
        position: [cx, gy - 0.015, sz], rotation: [0, ty, 0],
      });
      const mainMat = index % 2 ? materials.stoneMid : materials.stoneLight;
      const chipMat = index % 2 ? materials.stoneLight : materials.stoneMid;
      batch.withTransform({ position: [cx, gy + 0.006, sz], rotation: [tx, ty, 0] }, () => {
        // two tread pieces with slightly different heights, leaving a shallow joint
        batch.add(flagstoneGeometry(0.059, 0.039, 0.026, 311 + index * 7), mainMat, { position: [-0.024, 0, 0.002] });
        batch.add(flagstoneGeometry(0.046, 0.036, 0.022, 733 + index * 5), chipMat, { position: [0.029, 0, -0.003] });
        // a small wedge stone at the front shoulder
        batch.add(flagstoneGeometry(0.024, 0.020, 0.019, 977 + index * 3), chipMat, { position: [-0.014, 0, 0.030] });
      });
    });
  });
}

// ---------------------------------------------------------------------------
// Dock & harbour joinery helpers. They live here (next to the props that use
// them) so the rest of the town builder stays untouched.
// ---------------------------------------------------------------------------

// A hand-chamfered box: flat faces keep their authored size while every edge
// gets one bevel strip and every corner one triangular facet (44 triangles).
function dockBevelGeometry(w, h, d, bevel = 0.004) {
  const hx = w / 2;
  const hy = h / 2;
  const hz = d / 2;
  const bx = Math.min(bevel, hx * 0.45);
  const by = Math.min(bevel, hy * 0.45);
  const bz = Math.min(bevel, hz * 0.45);
  const X = hx - bx;
  const Y = hy - by;
  const Z = hz - bz;
  const positions = [];
  const uvs = [];
  const tri = (a, b, c, ua, ub, uc) => {
    const nx = (b[1] - a[1]) * (c[2] - a[2]) - (b[2] - a[2]) * (c[1] - a[1]);
    const ny = (b[2] - a[2]) * (c[0] - a[0]) - (b[0] - a[0]) * (c[2] - a[2]);
    const nz = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
    const side = nx * (a[0] + b[0] + c[0]) + ny * (a[1] + b[1] + c[1]) + nz * (a[2] + b[2] + c[2]);
    if (side < 0) {
      positions.push(a[0], a[1], a[2], c[0], c[1], c[2], b[0], b[1], b[2]);
      uvs.push(ua[0], ua[1], uc[0], uc[1], ub[0], ub[1]);
    } else {
      positions.push(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]);
      uvs.push(ua[0], ua[1], ub[0], ub[1], uc[0], uc[1]);
    }
  };
  const quad = (a, b, c, e) => {
    tri(a, b, c, [0, 0], [1, 0], [1, 1]);
    tri(a, c, e, [0, 0], [1, 1], [0, 1]);
  };
  // Six main faces.
  quad([hx, -Y, Z], [hx, -Y, -Z], [hx, Y, -Z], [hx, Y, Z]);
  quad([-hx, -Y, -Z], [-hx, -Y, Z], [-hx, Y, Z], [-hx, Y, -Z]);
  quad([X, hy, Z], [X, hy, -Z], [-X, hy, -Z], [-X, hy, Z]);
  quad([-X, -hy, Z], [-X, -hy, -Z], [X, -hy, -Z], [X, -hy, Z]);
  quad([-X, -Y, hz], [X, -Y, hz], [X, Y, hz], [-X, Y, hz]);
  quad([X, -Y, -hz], [-X, -Y, -hz], [-X, Y, -hz], [X, Y, -hz]);
  // Twelve edge bevels running along X, Y and Z.
  for (const sy of [-1, 1]) {
    for (const sz of [-1, 1]) {
      quad([X, sy * hy, sz * Z], [-X, sy * hy, sz * Z], [-X, sy * Y, sz * hz], [X, sy * Y, sz * hz]);
    }
  }
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      quad([sx * hx, Y, sz * Z], [sx * hx, -Y, sz * Z], [sx * X, -Y, sz * hz], [sx * X, Y, sz * hz]);
    }
  }
  for (const sx of [-1, 1]) {
    for (const sy of [-1, 1]) {
      quad([sx * X, sy * hy, Z], [sx * X, sy * hy, -Z], [sx * hx, sy * Y, -Z], [sx * hx, sy * Y, Z]);
    }
  }
  // Eight corner facets.
  for (const sx of [-1, 1]) {
    for (const sy of [-1, 1]) {
      for (const sz of [-1, 1]) {
        tri([sx * hx, sy * Y, sz * Z], [sx * X, sy * hy, sz * Z], [sx * X, sy * Y, sz * hz], [0, 0], [1, 0], [0.5, 1]);
      }
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geometry.computeVertexNormals();
  return geometry;
}

// Shared nail / rivet blank so tiny fasteners stay cheap.
const dockNailGeometry = new THREE.CylinderGeometry(1, 1, 1, 6);

// A headed stud / rivet sitting on a surface: `base` is on the surface,
// `dir` points away from it. The wide end stays flush with the surface.
function dockStudAt(batch, materials, base, dir, radius, material, height = radius * 1.05) {
  const d = new THREE.Vector3(dir[0], dir[1], dir[2]);
  if (d.lengthSq() < 1e-9) return;
  d.normalize();
  const tip = [base[0] + d.x * height, base[1] + d.y * height, base[2] + d.z * height];
  const stud = cylinderBetween(tip, base, radius, 6);
  batch.addWithMatrix(stud.geometry, material, stud.matrix);
}

// Closed, softly rounded rectangle in the XZ plane: used for rope lashings
// wrapped around crates.
function dockRoundedRectCurve(hx, hz, radius, y, cornerSteps = 2) {
  const pts = [];
  const corners = [
    [1, 1, 0], [-1, 1, Math.PI / 2], [-1, -1, Math.PI], [1, -1, Math.PI * 1.5],
  ];
  for (const [sx, sz, start] of corners) {
    for (let s = 0; s <= cornerSteps; s += 1) {
      const a = start + (s / cornerSteps) * (Math.PI / 2);
      pts.push(new THREE.Vector3(sx * (hx - radius) + Math.cos(a) * radius, y, sz * (hz - radius) + Math.sin(a) * radius));
    }
  }
  return new THREE.CatmullRomCurve3(pts, true, 'catmullrom', 0.35);
}

// One coopered barrel stave: an outer bulge surface with real edge thickness
// at the seams and closed top / bottom lips (3 rings => 16 triangles).
function dockBarrelStave(a0, a1, rings, thickness) {
  const positions = [];
  const uvs = [];
  const tri = (a, b, c, ua, ub, uc) => {
    const nx = (b[1] - a[1]) * (c[2] - a[2]) - (b[2] - a[2]) * (c[1] - a[1]);
    const ny = (b[2] - a[2]) * (c[0] - a[0]) - (b[0] - a[0]) * (c[2] - a[2]);
    const nz = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
    const side = nx * (a[0] + b[0] + c[0]) + ny * (a[1] + b[1] + c[1]) + nz * (a[2] + b[2] + c[2]);
    if (side < 0) {
      positions.push(a[0], a[1], a[2], c[0], c[1], c[2], b[0], b[1], b[2]);
      uvs.push(ua[0], ua[1], uc[0], uc[1], ub[0], ub[1]);
    } else {
      positions.push(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]);
      uvs.push(ua[0], ua[1], ub[0], ub[1], uc[0], uc[1]);
    }
  };
  const ca0 = Math.cos(a0);
  const sa0 = Math.sin(a0);
  const ca1 = Math.cos(a1);
  const sa1 = Math.sin(a1);
  const outer = rings.map(({ y, r }) => [[ca0 * r, y, sa0 * r], [ca1 * r, y, sa1 * r]]);
  const inner = rings.map(({ y, r }) => [[ca0 * (r - thickness), y, sa0 * (r - thickness)], [ca1 * (r - thickness), y, sa1 * (r - thickness)]]);
  const last = rings.length - 1;
  for (let k = 0; k < last; k += 1) {
    const v0 = k / last;
    const v1 = (k + 1) / last;
    tri(outer[k][0], outer[k][1], outer[k + 1][1], [0, v0], [0.4, v0], [0.4, v1]);
    tri(outer[k][0], outer[k + 1][1], outer[k + 1][0], [0, v0], [0.4, v1], [0, v1]);
    tri(outer[k][0], inner[k][0], inner[k + 1][0], [0, v0], [0.04, v0], [0.04, v1]);
    tri(outer[k][0], inner[k + 1][0], outer[k + 1][0], [0, v0], [0.04, v1], [0, v1]);
    tri(outer[k][1], outer[k + 1][1], inner[k + 1][1], [0.4, v0], [0.4, v1], [0.44, v1]);
    tri(outer[k][1], inner[k + 1][1], inner[k][1], [0.4, v0], [0.44, v1], [0.44, v0]);
  }
  tri(outer[0][0], outer[0][1], inner[0][1], [0, 0], [0.4, 0], [0.4, 0.05]);
  tri(outer[0][0], inner[0][1], inner[0][0], [0, 0], [0.4, 0.05], [0, 0.05]);
  tri(outer[last][0], inner[last][1], outer[last][1], [0, 1], [0.4, 0.95], [0.4, 1]);
  tri(outer[last][0], inner[last][0], inner[last][1], [0, 1], [0, 0.95], [0.4, 0.95]);
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geometry.computeVertexNormals();
  return geometry;
}

function addCrate(batch, materials, { x, y, z, rotY = 0, size = [0.105, 0.095, 0.1], handle = true, plaque = true, tied = false }) {
  const [sx, sy, sz] = size;
  const wall = 0.0085;
  const lidT = 0.011;
  batch.withTransform({ position: [x, y, z], rotation: [0, rotY, 0] }, () => {
    // Dark inner box, glimpsed through the seams between the boards.
    batch.add(box(sx * 0.9, sy * 0.93, sz * 0.9), materials.crateBand, { position: [0, sy * 0.465, 0] });

    // Three boards per wall with open seams; a few weathered boards break up the tone.
    const slatBottom = 0.003;
    const slatTop = sy - lidT - 0.0005;
    const seam = 0.0042;
    const slatH = (slatTop - slatBottom - seam * 2) / 3;
    for (let j = 0; j < 3; j += 1) {
      const cy = slatBottom + slatH / 2 + j * (slatH + seam);
      const matX = j === 2 ? materials.woodPlankC : materials.crate;
      const matZ = j === 1 ? materials.woodPlankC : materials.crate;
      const edge = Math.min(0.003, slatH * 0.22);
      for (const s of [-1, 1]) {
        batch.add(dockBevelGeometry(wall, slatH, sz - 0.012, edge), matX, {
          position: [s * (sx / 2 - 0.001 - wall / 2), cy, 0],
        });
        batch.add(dockBevelGeometry(sx - 0.012, slatH, wall, edge), matZ, {
          position: [0, cy, s * (sz / 2 - 0.001 - wall / 2)],
        });
      }
    }

    // Three bevelled lid boards; the two battens set the exact top plane.
    const lidGap = 0.003;
    const lidTotal = sz + 0.001;
    const lidD = (lidTotal - lidGap * 2) / 3;
    const lidMats = [materials.crate, materials.woodPlankA, materials.crate];
    for (let i = 0; i < 3; i += 1) {
      const lz = -lidTotal / 2 + lidD / 2 + i * (lidD + lidGap);
      batch.add(dockBevelGeometry(sx + 0.001, lidT, lidD, 0.003), lidMats[i], {
        position: [i === 1 ? 0.0018 : -0.0012, sy - lidT / 2 - 0.0005, lz],
      });
    }
    for (const s of [-1, 1]) {
      batch.add(dockBevelGeometry(0.013, 0.006, sz - 0.01, 0.002), materials.crateBand, {
        position: [s * sx * 0.29, sy - 0.003, 0],
      });
      for (const e of [-1, 1]) {
        batch.add(dockNailGeometry, materials.brassDark, {
          position: [s * sx * 0.29, sy - 0.0006, e * (sz * 0.32)],
          scale: [0.0023, 0.0012, 0.0023],
        });
      }
    }

    // Corner posts, slightly proud of the slats, wrap the vertical corners.
    const post = 0.017;
    for (const sxSign of [-1, 1]) {
      for (const szSign of [-1, 1]) {
        batch.add(dockBevelGeometry(post, sy, post, 0.0026), materials.crateBand, {
          position: [sxSign * (sx / 2 - post / 2), sy / 2, szSign * (sz / 2 - post / 2)],
        });
      }
    }

    // Raised perimeter rails, top and bottom.
    for (const ry of [0.016, sy - 0.024]) {
      for (const s of [-1, 1]) {
        batch.add(box(sx + 0.008, 0.014, 0.0075), materials.crateBand, { position: [0, ry, s * (sz / 2 + 0.0005)] });
        batch.add(box(0.0075, 0.014, sz + 0.008), materials.crateBand, { position: [s * (sx / 2 + 0.0005), ry, 0] });
      }
    }

    // Diagonal braces on the two faces that meet the walkway.
    const availX = sx - 2 * post - 0.006;
    const availY = slatTop - slatBottom - 0.004;
    const diagLen = Math.hypot(availX, availY);
    const diagAngle = Math.atan2(availY, availX);
    const diagY = (slatTop + slatBottom) / 2;
    for (const s of [-1, 1]) {
      batch.add(dockBevelGeometry(diagLen, 0.013, 0.007, 0.002), materials.crateBand, {
        position: [0, diagY, s * (sz / 2 + 0.0028)],
        rotation: [0, 0, s * diagAngle],
      });
      for (const e of [-1, 1]) {
        const ex = e * Math.cos(diagAngle) * (diagLen / 2 - 0.009);
        const ey = e * s * Math.sin(diagAngle) * (diagLen / 2 - 0.009);
        dockStudAt(batch, materials, [ex, diagY + ey, s * (sz / 2 + 0.0062)], [0, 0, s], 0.0026, materials.brassDark, 0.002);
      }
    }

    // Iron corner protectors with brass rivets on the four top corners.
    const guardH = Math.min(0.026, sy * 0.3);
    const guardY = sy - 0.018;
    for (const sxSign of [-1, 1]) {
      for (const szSign of [-1, 1]) {
        batch.add(box(0.0035, guardH, 0.026), materials.iron, {
          position: [sxSign * (sx / 2 + 0.00325), guardY, szSign * (sz / 2 - 0.013)],
        });
        batch.add(box(0.026, guardH, 0.0035), materials.iron, {
          position: [sxSign * (sx / 2 - 0.013), guardY, szSign * (sz / 2 + 0.00325)],
        });
        dockStudAt(batch, materials, [sxSign * (sx / 2 + 0.005), guardY, szSign * (sz / 2 - 0.018)], [sxSign, 0, 0], 0.0024, materials.brass, 0.002);
        dockStudAt(batch, materials, [sxSign * (sx / 2 - 0.018), guardY, szSign * (sz / 2 + 0.005)], [0, 0, szSign], 0.0024, materials.brass, 0.002);
      }
    }

    // Brand plate with a brass lozenge on the +Z face.
    if (plaque) {
      const py = sy * 0.49;
      const pw = Math.min(0.048, sx * 0.5);
      const ph = Math.min(0.021, sy * 0.26);
      batch.add(dockBevelGeometry(pw, ph, 0.007, 0.002), materials.crateBand, { position: [0, py, sz / 2 + 0.0055] });
      batch.add(box(ph * 0.42, ph * 0.42, 0.0028), materials.brass, {
        position: [0, py, sz / 2 + 0.0094],
        rotation: [0, 0, Math.PI / 4],
      });
      for (const e of [-1, 1]) {
        batch.add(dockNailGeometry, materials.brass, {
          position: [e * (pw / 2 - 0.006), py, sz / 2 + 0.0087],
          rotation: [Math.PI / 2, 0, 0],
          scale: [0.0019, 0.0022, 0.0019],
        });
      }
    }

    // Iron pull ring on a small backplate on the +X face.
    if (handle) {
      const hy = sy * 0.56;
      batch.add(box(0.0035, 0.019, 0.026), materials.iron, { position: [sx / 2 + 0.003, hy, 0] });
      for (const e of [-1, 1]) {
        const mount = cylinderBetween([sx / 2 + 0.0095, hy, e * 0.008], [sx / 2 + 0.003, hy, e * 0.008], 0.0027, 6);
        batch.addWithMatrix(mount.geometry, materials.brassDark, mount.matrix);
      }
      batch.add(new THREE.TorusGeometry(0.010, 0.0025, 5, 10), materials.brassDark, {
        position: [sx / 2 + 0.0085, hy - 0.008, 0],
        rotation: [0, Math.PI / 2, 0],
      });
    }

    // Rope lashing with a small front knot and two whipped loose ends.
    if (tied) {
      const loopY = sy * 0.72;
      const tubeR = Math.min(0.0041, sy * 0.052);
      const loop = dockRoundedRectCurve(sx / 2 + 0.0018, sz / 2 + 0.0018, 0.014, loopY, 2);
      batch.add(new THREE.TubeGeometry(loop, 24, tubeR, 5, true), materials.rope);
      batch.add(sphere, materials.rope, { position: [-0.004, loopY, sz / 2 + 0.0065], scale: [0.0058, 0.0048, 0.0048] });
      batch.add(sphere, materials.rope, { position: [0.004, loopY + 0.002, sz / 2 + 0.0068], scale: [0.0045, 0.0052, 0.0045] });
      for (const [dx0, dx1, len] of [[0.006, 0.016, 0.036], [-0.004, -0.013, 0.03]]) {
        const drop = cylinderBetween([dx1, loopY - len, sz / 2 + 0.0072], [dx0, loopY - 0.002, sz / 2 + 0.0068], tubeR * 0.82, 5);
        batch.addWithMatrix(drop.geometry, materials.rope, drop.matrix);
        batch.add(dockNailGeometry, materials.brassDark, {
          position: [dx1, loopY - len - 0.0035, sz / 2 + 0.0072],
          scale: [tubeR * 0.95, 0.007, tubeR * 0.95],
        });
      }
    }
  });
}

function addBarrel(batch, materials, { x, y, z, scale = 1 }) {
  batch.withTransform({ position: [x, y, z] }, () => {
    batch.withTransform({ scale: [scale, scale, scale] }, () => {
      const rEnd = 0.041;
      const bulge = 0.0105;
      const y0 = -0.002;
      const y1 = 0.054;
      const y2 = 0.110;
      const rAt = (yy) => rEnd + bulge * Math.sin(Math.PI * clamp((yy - y0) / (y2 - y0), 0, 1));

      // Dark inner lining glimpsed through the grooves between the staves.
      const shell = [];
      for (let i = 0; i <= 6; i += 1) {
        const yy = lerp(y0 + 0.001, y2 - 0.001, i / 6);
        shell.push(new THREE.Vector2(rAt(yy) - 0.0062, yy));
      }
      batch.add(new THREE.LatheGeometry(shell, 14), materials.woodBeamDark);

      // Fourteen coopered staves with a real, rounded belly.
      const count = 14;
      const gap = 0.026;
      for (let i = 0; i < count; i += 1) {
        const a0 = (i / count) * TAU + gap / 2;
        const a1 = ((i + 1) / count) * TAU - gap / 2;
        const stave = dockBarrelStave(a0, a1, [
          { y: y0, r: rEnd },
          { y: y1, r: rAt(y1) },
          { y: y2, r: rEnd },
        ], 0.004);
        const mat = i === 4 || i === 11 ? materials.woodPlankC : i === 7 ? materials.woodBeamDark : materials.woodBeam;
        batch.add(stave, mat);
      }

      // Recessed head boards top and bottom.
      const headR = 0.0368;
      batch.add(new THREE.CylinderGeometry(headR, headR, 0.006, 14), materials.woodPlankA, { position: [0, 0.001, 0] });
      batch.add(new THREE.CylinderGeometry(headR, headR, 0.006, 14), materials.woodPlankA, { position: [0, 0.1047, 0] });
      // Two board seams across the lid.
      batch.withTransform({ position: [0, 0.1078, 0], rotation: [0, 0.35, 0] }, () => {
        for (const zz of [-0.0115, 0.0115]) {
          batch.add(box(0.064, 0.0014, 0.0015), materials.woodBeamDark, { position: [0, 0.0003, zz] });
        }
      });
      // Turned bung in the lid, rimmed with brass, plus a small side bung.
      batch.add(new THREE.CylinderGeometry(0.0074, 0.0082, 0.005, 8), materials.woodBeamDark, { position: [0, 0.107, 0] });
      batch.add(new THREE.TorusGeometry(0.0062, 0.0014, 4, 10), materials.brass, { position: [0, 0.1096, 0], rotation: [Math.PI / 2, 0, 0] });
      const sideR = rAt(0.074);
      const sideBung = cylinderBetween([sideR + 0.0014, 0.074, 0], [sideR - 0.004, 0.074, 0], 0.0082, 8);
      batch.addWithMatrix(sideBung.geometry, materials.woodBeamDark, sideBung.matrix);
      batch.add(new THREE.TorusGeometry(0.007, 0.0011, 4, 10), materials.brass, { position: [sideR + 0.0013, 0.074, 0], rotation: [0, Math.PI / 2, 0] });

      // Three riveted iron hoops following the curve of the belly.
      for (const hy of [0.026, 0.056, 0.086]) {
        const hh = 0.0125;
        const rt = rAt(hy + hh / 2) + 0.0028;
        const rb = rAt(hy - hh / 2) + 0.0028;
        batch.add(new THREE.CylinderGeometry(rt, rb, hh, 14), materials.iron, { position: [0, hy, 0] });
        for (let j = 0; j < 4; j += 1) {
          const a = Math.PI / 4 + (j * Math.PI) / 2 + (hy > 0.05 ? Math.PI / 8 : 0);
          const rr = rAt(hy) + 0.0026;
          dockStudAt(batch, materials, [Math.cos(a) * rr, hy, Math.sin(a) * rr], [Math.cos(a), 0, Math.sin(a)], 0.0036, materials.brassDark, 0.003);
        }
      }
    });
  });
}

function addBollard(batch, materials, { x, y, z, height = 0.12, radius = 0.03, rope = false, baseDrop = 0.012, tail = null }) {
  const r = radius;
  const footY = y - baseDrop;
  const lowerTop = Math.max(y + 0.006, footY + 0.012);
  const lowerH = lowerTop - footY;
  const collarH = 0.0085;
  const postTop = y + height;

  // Two-stage iron pedestal: a wide flange reaching down into the deck and a
  // raised collar that visibly grips the timber post.
  batch.add(new THREE.CylinderGeometry(r * 1.72, r * 1.92, lowerH, 12), materials.iron, { position: [x, footY + lowerH / 2, z] });
  batch.add(new THREE.CylinderGeometry(r * 1.24, r * 1.42, collarH, 12), materials.iron, { position: [x, lowerTop + collarH / 2, z] });
  for (let i = 0; i < 4; i += 1) {
    const a = Math.PI / 4 + (i * Math.PI) / 2;
    const ca = Math.cos(a);
    const sa = Math.sin(a);
    dockStudAt(batch, materials, [x + ca * r * 1.77, footY + lowerH * 0.72, z + sa * r * 1.77], [ca, 0.12, sa], 0.0036, materials.brass, 0.0036);
  }

  // Turned timber post with a gently waisted profile.
  const postProfile = [
    [0.0001, y - 0.012],
    [r * 1.03, y - 0.012],
    [r * 1.02, y + height * 0.1],
    [r * 0.93, y + height * 0.24],
    [r * 0.86, y + height * 0.44],
    [r * 0.88, y + height * 0.62],
    [r * 0.98, y + height * 0.82],
    [r * 1.04, y + height * 0.93],
    [r * 1.04, postTop],
  ].map(([rr, yy]) => new THREE.Vector2(Math.max(0.0001, rr), yy));
  batch.add(new THREE.LatheGeometry(postProfile, 12), materials.woodBeam, { position: [x, 0, z] });

  // Iron strap hoop at the shoulder with two brass rivets.
  const bandH = 0.014;
  const bandMid = y + height * 0.86;
  batch.add(new THREE.CylinderGeometry(r * 1.085, r * 1.06, bandH, 12), materials.iron, { position: [x, bandMid, z] });
  for (const s of [-1, 1]) {
    dockStudAt(batch, materials, [x + s * r * 1.07, bandMid, z], [s, 0, 0], 0.0038, materials.brass, 0.0032);
  }

  // Rounded mushroom cap in darker turning timber.
  const capProfile = [
    [0.0001, postTop - 0.003],
    [r * 1.03, postTop - 0.003],
    [r * 1.075, postTop + 0.0005],
    [r * 1.12, postTop + 0.007],
    [r * 1.07, postTop + 0.0145],
    [r * 0.85, postTop + 0.0195],
    [r * 0.52, postTop + 0.0225],
    [0.0001, postTop + 0.024],
  ].map(([rr, yy]) => new THREE.Vector2(Math.max(0.0001, rr), yy));
  batch.add(new THREE.LatheGeometry(capProfile, 12), materials.woodBeamDark, { position: [x, 0, z] });

  if (rope) {
    // Radius factor of the turned post at a given height fraction.
    const postFactor = (frac) => {
      const keys = [[0.1, 1.02], [0.24, 0.93], [0.44, 0.86], [0.62, 0.88], [0.82, 0.98], [0.93, 1.04]];
      for (let i = 0; i < keys.length - 1; i += 1) {
        if (frac <= keys[i + 1][0]) {
          const tt = clamp((frac - keys[i][0]) / (keys[i + 1][0] - keys[i][0]), 0, 1);
          return lerp(keys[i][1], keys[i + 1][1], tt);
        }
      }
      return 1.04;
    };
    // Three stacked wraps, each sized to hug the post at its own height.
    const torus = new THREE.TorusGeometry(1, 0.16, 5, 12);
    let frac = 0.46;
    let tubeR = 0.005;
    for (let i = 0; i < 3; i += 1) {
      const k = (postFactor(frac) - 0.03) / 0.84;
      const rr = k * r;
      tubeR = 0.16 * rr;
      batch.add(torus, materials.rope, {
        position: [x + (i === 1 ? 0.001 : -0.0008), y + height * frac, z + (i === 2 ? 0.0012 : 0)],
        rotation: [Math.PI / 2 + (i % 2 ? 0.035 : -0.03), 0, i === 1 ? 0.03 : -0.022],
        scale: [rr, rr, rr],
      });
      frac += (2 * tubeR * 0.93) / height;
    }
    // Loose end: leaves the coil, drops over the deck edge and rests on the
    // timber, finished with a brass whipping.
    if (tail) {
      const { angle, length: reach, landY } = tail;
      const ca = Math.cos(angle);
      const sa = Math.sin(angle);
      const coilR = 1.16 * ((postFactor(0.46) - 0.03) / 0.84) * r;
      const startY = y + height * 0.5;
      const tailR = tubeR * 0.86;
      const restY = landY + tailR * 0.9;
      const px = -sa;
      const pz = ca;
      const pts = [
        new THREE.Vector3(x + ca * coilR * 0.86, startY, z + sa * coilR * 0.86),
        new THREE.Vector3(x + ca * (coilR + 0.003), startY - 0.007, z + sa * (coilR + 0.003)),
        new THREE.Vector3(x + ca * lerp(coilR + 0.004, reach, 0.55) + px * 0.004, lerp(startY - 0.007, restY, 0.62), z + sa * lerp(coilR + 0.004, reach, 0.55) + pz * 0.004),
        new THREE.Vector3(x + ca * (reach - 0.014) + px * 0.002, restY + 0.0065, z + sa * (reach - 0.014) + pz * 0.002),
        new THREE.Vector3(x + ca * reach, restY, z + sa * reach),
      ];
      const curve = new THREE.CatmullRomCurve3(pts, false, 'catmullrom', 0.5);
      batch.add(new THREE.TubeGeometry(curve, 18, tailR, 5, false), materials.rope);
      const end = pts[pts.length - 1];
      const ferrule = cylinderBetween(
        [end.x + ca * 0.0045, end.y, end.z + sa * 0.0045],
        [end.x - ca * 0.007, end.y, end.z - sa * 0.007],
        tailR * 1.12, 8,
      );
      batch.addWithMatrix(ferrule.geometry, materials.brass, ferrule.matrix);
    }
  }
}

function addPlankPath(batch, materials, nodes, width, rng, options = {}) {
  const plankMaterials = [materials.woodPlankA, materials.woodPlankA, materials.woodPlankB, materials.woodPlankB, materials.woodPlankC];
  const detailRng = makeRng(91731 + (options.bracing === false ? 17 : 3));
  const endLanding = options.endLanding !== false;
  for (let i = 0; i < nodes.length - 1; i += 1) {
    const a = nodes[i];
    const b = nodes[i + 1];
    const dx = b.x - a.x;
    const dz = b.z - a.z;
    const length = Math.hypot(dx, dz);
    const yaw = Math.atan2(dx, dz);
    const midX = (a.x + b.x) / 2;
    const midZ = (a.z + b.z) / 2;
    const baseY = (a.y + b.y) / 2;
    const dy = b.y - a.y;
    const cos = Math.cos(yaw);
    const sin = Math.sin(yaw);
    const localYAt = (lz) => lerp(-dy / 2, dy / 2, (lz + length / 2) / length);
    const slope = Math.atan2(dy, length);
    const isTip = i === nodes.length - 2;
    const isStart = i === 0;

    batch.withTransform({ position: [midX, baseY, midZ], rotation: [0, yaw, 0] }, () => {
      // Two longitudinal stringers under the decking, now with eased edges so they catch a rim light.
      for (const sx of [-1, 1]) {
        batch.add(dockBevelGeometry(0.058, 0.075, length + 0.022, 0.005), materials.woodBeam, {
          position: [sx * width * 0.31, -0.059, 0],
        });
      }

      // Cross joists tucked between the stringers and the underside of the boards.
      const bays = Math.max(1, Math.round(length / 0.245));
      for (let n = 0; n < bays; n += 1) {
        const lz = -length / 2 + ((n + 0.5) * length) / bays;
        batch.withTransform({ position: [0, localYAt(lz), lz], rotation: [-slope, 0, 0] }, () => {
          batch.add(dockBevelGeometry(width * 0.7, 0.044, 0.04, 0.0035), materials.woodBeam, {
            position: [0, -0.0595, 0],
          });
        });
      }

      // A ragged run of individual chamfered planks with slightly irregular overhangs and forged nail heads.
      const count = Math.max(2, Math.round(length / 0.068));
      for (let k = 0; k < count; k += 1) {
        const lz = -length / 2 + ((k + 0.5) * length) / count;
        const plankWidth = width + rng.range(-0.014, 0.025) + (k % 3 === 1 ? rng.range(-0.008, 0.008) : 0);
        const depth = (length / count) - 0.008;
        batch.withTransform({
          position: [rng.range(-0.011, 0.011), localYAt(lz) - 0.019, lz],
          rotation: [0, rng.range(-0.02, 0.02), rng.range(-0.012, 0.012)],
        }, () => {
          batch.add(dockBevelGeometry(plankWidth, 0.038, depth, 0.005), rng.pick(plankMaterials));
          if (((k + i) & 1) === 0) {
            for (const s of [-1, 1]) {
              batch.add(dockNailGeometry, materials.iron, {
                position: [
                  s * width * 0.31 + detailRng.range(-0.008, 0.008),
                  0.0185,
                  detailRng.range(-depth * 0.3, depth * 0.3),
                ],
                scale: [0.0031, 0.0016, 0.0031],
              });
            }
          }
        });
      }

      // Rim beams and a slim raised cap rail run the full length of both edges.
      const beamW = clamp(width * 0.13, 0.028, 0.04);
      const trimW = beamW * 0.55;
      for (const s of [-1, 1]) {
        const beamX = s * (width / 2 + 0.013 - beamW / 2);
        batch.withTransform({ position: [beamX, 0, 0], rotation: [-slope, 0, 0] }, () => {
          batch.add(dockBevelGeometry(beamW, 0.06, length + 0.016, 0.0045), materials.woodBeam, {
            position: [0, -0.034, 0],
          });
          const capX = s * (beamW / 2 - trimW / 2);
          batch.add(dockBevelGeometry(trimW, 0.02, length + 0.008, 0.004), materials.woodBeamDark, {
            position: [capX, -0.0075, 0],
          });
          const capNails = Math.max(1, Math.floor(length / 0.16));
          for (let q = 0; q < capNails; q += 1) {
            batch.add(dockNailGeometry, materials.iron, {
              position: [capX, 0.0032, -length / 2 + ((q + 0.5) * length) / capNails],
              scale: [0.0028, 0.0014, 0.0028],
            });
          }
        });
      }

      // Sill beams close the ends of the path; the landing tips get a raised cross board that carries the bollards.
      if (isStart || isTip) {
        const sgn = isTip ? 1 : -1;
        const endZ = sgn * length / 2 + sgn * 0.006;
        batch.withTransform({ position: [0, localYAt(endZ), endZ], rotation: [-slope, 0, 0] }, () => {
          batch.add(dockBevelGeometry(width + 0.05, 0.056, 0.056, 0.0045), materials.woodBeam, {
            position: [0, -0.032, 0],
          });
          if (isTip && endLanding) {
            batch.add(dockBevelGeometry(width + 0.026, 0.026, 0.042, 0.004), materials.woodBeamDark, {
              position: [0, 0.001, 0.006],
            });
            for (const s of [-1, 1]) {
              batch.add(dockNailGeometry, materials.iron, {
                position: [s * (width / 2 + 0.001), 0.014, 0.006],
                scale: [0.0031, 0.0016, 0.0031],
              });
            }
          }
        });
      }

      // Timber piles on both edges, stepping down through the water surface.
      for (let n = 0; n < bays; n += 1) {
        const lz = -length / 2 + ((n + 0.5) * length) / bays;
        for (const sx of [-1, 1]) {
          const px = sx * (width * 0.39);
          const wx = midX + px * cos + lz * sin;
          const wz = midZ - px * sin + lz * cos;
          const deckLocalY = localYAt(lz);
          const topLocal = deckLocalY - 0.028;
          const bottomWorld = Math.min(terrainHeight(wx, wz) - 0.035, WATER_Y - 0.11);
          const bottomLocal = bottomWorld - baseY;
          const height = topLocal - bottomLocal;
          if (height < 0.03) continue;
          batch.add(new THREE.CylinderGeometry(0.0225, 0.0265, height, 7), rng() < 0.3 ? materials.woodBeamDark : materials.woodBeam, {
            position: [px, bottomLocal + height / 2, lz],
            rotation: [rng.range(-0.02, 0.02), 0, rng.range(-0.025, 0.025)],
          });
          // Iron pile collar tucked right beneath the boards, plus a tide ring lower down the pile.
          batch.add(new THREE.CylinderGeometry(0.0335, 0.0345, 0.022, 8), materials.iron, {
            position: [px, topLocal - 0.0105, lz],
          });
          batch.add(dockNailGeometry, materials.brassDark, {
            position: [px + sx * 0.0355, topLocal - 0.0105, lz],
            rotation: [0, 0, Math.PI / 2],
            scale: [0.0042, 0.004, 0.0042],
          });
          const ringY = topLocal - 0.085;
          if (ringY > bottomLocal + 0.03) {
            batch.add(new THREE.CylinderGeometry(0.0305, 0.0298, 0.017, 8), materials.iron, {
              position: [px, ringY, lz],
            });
          }
        }
      }

      // X-bracing on the more exposed spans.
      if (options.bracing !== false && i >= 1) {
        const bayCount = Math.max(1, Math.floor(bays / 2));
        for (let j = 0; j < bayCount; j += 1) {
          const n = Math.min(bays - 1, j * 2 + (i % 2));
          const lz = -length / 2 + ((n + 0.5) * length) / bays;
          const wxLeft = midX - width * 0.39 * cos + lz * sin;
          const wzLeft = midZ + width * 0.39 * sin + lz * cos;
          const wxRight = midX + width * 0.39 * cos + lz * sin;
          const wzRight = midZ - width * 0.39 * sin + lz * cos;
          const lowY = Math.min(terrainHeight(wxLeft, wzLeft), WATER_Y) - baseY + 0.035;
          const braceHigh = localYAt(lz) - 0.075;
          const braceLow = Math.max(lowY, braceHigh - 0.3);
          if (braceHigh - braceLow < 0.05) continue;
          const braceA = cylinderBetween([-width * 0.34, braceLow, lz], [width * 0.34, braceHigh, lz], 0.013, 5);
          const braceB = cylinderBetween([width * 0.34, braceLow, lz], [-width * 0.34, braceHigh, lz], 0.013, 5);
          batch.addWithMatrix(braceA.geometry, materials.woodBeam, braceA.matrix);
          batch.addWithMatrix(braceB.geometry, materials.woodBeam, braceB.matrix);
          // Round iron gusset plates with a brass pin at each of the four brace ends.
          for (const [bx, by] of [
            [-width * 0.34, braceHigh], [width * 0.34, braceHigh],
            [-width * 0.34, braceLow], [width * 0.34, braceLow],
          ]) {
            batch.add(new THREE.CylinderGeometry(0.022, 0.022, 0.007, 8), materials.iron, {
              position: [bx, by, lz + 0.011],
              rotation: [Math.PI / 2, 0, 0],
            });
            dockStudAt(batch, materials, [bx, by, lz + 0.0145], [0, 0, 1], 0.0075, materials.brass, 0.0045);
          }
        }
      }
    });
  }
}

function addRectDeck(batch, materials, { x, z, width, depth, y, rng, postGrid = [4, 4] }) {
  const plankMaterials = [materials.woodPlankA, materials.woodPlankB, materials.woodPlankA, materials.woodPlankC, materials.woodPlankB];
  const detailRng = makeRng(41823);
  const rimX = width / 2 + 0.010;
  const rimZ = depth / 2 + 0.010;
  batch.withTransform({ position: [x, y, z] }, () => {
    const count = Math.round(depth / 0.07);
    const step = depth / count;
    for (let k = 0; k < count; k += 1) {
      const lz = -depth / 2 + (k + 0.5) * step;
      const plankWidth = width + rng.range(-0.018, 0.014);
      const plankMaterial = rng.pick(plankMaterials);
      batch.withTransform({
        position: [rng.range(-0.008, 0.008), -0.02, lz],
        rotation: [0, rng.range(-0.014, 0.014), 0],
      }, () => {
        batch.add(dockBevelGeometry(plankWidth, 0.04, step - 0.008, 0.005), plankMaterial);
        // Pairs of countersunk nail heads over the joist lines, slightly off-centre like hand-driven work.
        for (const s of [-1, 1]) {
          batch.add(dockNailGeometry, materials.iron, {
            position: [s * width * 0.35 + detailRng.range(-0.006, 0.006), 0.0196, s * (k % 2 === 0 ? 1 : -1) * step * 0.23],
            scale: [0.0034, 0.0016, 0.0034],
          });
        }
      });
    }

    // Longitudinal stringers now get eased edges and sit inside a full perimeter frame.
    for (const sx of [-1, 1]) {
      batch.add(dockBevelGeometry(0.062, 0.08, depth + 0.01, 0.005), materials.woodBeam, { position: [sx * width * 0.3, -0.062, 0] });
      batch.add(dockBevelGeometry(0.03, 0.064, depth + 0.016, 0.0045), materials.woodBeam, { position: [sx * rimX, -0.038, 0] });
      batch.add(dockBevelGeometry(0.022, 0.02, depth + 0.024, 0.0035), materials.woodBeamDark, { position: [sx * rimX, -0.0075, 0] });
    }
    for (const sz of [-1, 1]) {
      batch.add(dockBevelGeometry(width + 0.05, 0.058, 0.03, 0.0045), materials.woodBeam, { position: [0, -0.035, sz * rimZ] });
      batch.add(dockBevelGeometry(width + 0.058, 0.02, 0.022, 0.0035), materials.woodBeamDark, { position: [0, -0.0075, sz * rimZ] });
      for (let q = 0; q < 4; q += 1) {
        batch.add(dockNailGeometry, materials.iron, {
          position: [-width * 0.3 + q * width * 0.2, 0.0032, sz * rimZ],
          scale: [0.003, 0.0015, 0.003],
        });
      }
    }
    for (const sx of [-1, 1]) {
      for (let q = 0; q < 4; q += 1) {
        batch.add(dockNailGeometry, materials.iron, {
          position: [sx * rimX, 0.0032, -depth * 0.33 + q * depth * 0.22],
          scale: [0.003, 0.0015, 0.003],
        });
      }
    }

    // Forged iron corner shoes: a horizontal L-cap over the raised rail plus a vertical strap down the corner.
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        const cx = sx * rimX;
        const cz = sz * rimZ;
        batch.add(new THREE.BoxGeometry(0.072, 0.006, 0.02), materials.iron, { position: [cx - sx * 0.03, 0.006, cz] });
        batch.add(new THREE.BoxGeometry(0.02, 0.006, 0.072), materials.iron, { position: [cx, 0.006, cz - sz * 0.03] });
        batch.add(dockNailGeometry, materials.brass, { position: [cx - sx * 0.052, 0.01, cz], scale: [0.0042, 0.0018, 0.0042] });
        batch.add(dockNailGeometry, materials.brass, { position: [cx, 0.01, cz - sz * 0.052], scale: [0.0042, 0.0018, 0.0042] });
        batch.add(new THREE.BoxGeometry(0.004, 0.052, 0.034), materials.iron, { position: [cx + sx * 0.0165, -0.032, cz - sz * 0.03] });
        batch.add(new THREE.BoxGeometry(0.034, 0.052, 0.004), materials.iron, { position: [cx - sx * 0.03, -0.032, cz + sz * 0.0165] });
        dockStudAt(batch, materials, [cx + sx * 0.0185, -0.032, cz - sz * 0.03], [sx, 0, 0], 0.006, materials.brass, 0.004);
        dockStudAt(batch, materials, [cx - sx * 0.03, -0.032, cz + sz * 0.0185], [0, 0, sz], 0.006, materials.brass, 0.004);
      }
    }

    for (const [row, cols] of [[postGrid[0], postGrid[1]]]) {
      for (let ix = 0; ix < cols; ix += 1) {
        for (let iz = 0; iz < row; iz += 1) {
          const px = -width / 2 + 0.055 + (ix / (cols - 1)) * (width - 0.11);
          const pz = -depth / 2 + 0.055 + (iz / (row - 1)) * (depth - 0.11);
          const wx = x + px;
          const wz = z + pz;
          const bottomWorld = Math.min(terrainHeight(wx, wz) - 0.035, WATER_Y - 0.115);
          const topLocal = -0.028;
          const bottomLocal = bottomWorld - y;
          const height = topLocal - bottomLocal;
          if (height < 0.03) continue;
          batch.add(new THREE.CylinderGeometry(0.025, 0.03, height, 8), rng() < 0.32 ? materials.woodBeamDark : materials.woodBeam, {
            position: [px, bottomLocal + height / 2, pz],
            rotation: [rng.range(-0.015, 0.015), rng.range(0, TAU), rng.range(-0.015, 0.015)],
          });
          // Banded iron collars: one hidden up under the boards and a second tide mark lower down each pile.
          batch.add(new THREE.CylinderGeometry(0.0345, 0.0352, 0.02, 8), materials.iron, {
            position: [px, topLocal - 0.012, pz],
          });
          for (const bs of [-1, 1]) {
            batch.add(dockNailGeometry, materials.brassDark, {
              position: [px + bs * 0.0355, topLocal - 0.012, pz],
              rotation: [0, 0, Math.PI / 2],
              scale: [0.0038, 0.003, 0.0038],
            });
          }
          const lowHoopY = topLocal - 0.105;
          if (lowHoopY > bottomLocal + 0.035) {
            batch.add(new THREE.CylinderGeometry(0.0302, 0.0296, 0.017, 8), materials.iron, {
              position: [px, lowHoopY, pz],
            });
          }
          // Short corner knee braces tie the outer posts into the rim beams.
          if ((ix === 0 || ix === cols - 1) && (iz === 0 || iz === row - 1)) {
            const knee = cylinderBetween(
              [px + Math.sign(px) * 0.004, topLocal - 0.082, pz],
              [Math.sign(px) * (rimX - 0.004), -0.064, pz],
              0.014,
              5,
            );
            batch.addWithMatrix(knee.geometry, materials.woodBeam, knee.matrix);
          }
        }
      }
    }
    // Cross joists under the planks; their tops now meet the board undersides instead of leaving a gap.
    for (const lz of [-depth / 2 + 0.07, -depth / 4, 0, depth / 4, depth / 2 - 0.07]) {
      const isMain = Math.abs(lz) > depth * 0.3 || lz === 0;
      batch.add(dockBevelGeometry(isMain ? width - 0.02 : width - 0.15, isMain ? 0.06 : 0.048, isMain ? 0.051 : 0.046, 0.004), materials.woodBeam, {
        position: [0, isMain ? -0.06 : -0.063, lz],
      });
    }
  });
}

function addLanternPole(batch, materials, { x, y, z, height = 0.4, arm = 0.02 }) {
  const bead = new THREE.OctahedronGeometry(1, 0);
  const lampX = arm;
  const rAt = (t) => lerp(0.0155, 0.0105, clamp(t, 0, 1));
  batch.withTransform({ position: [x, y, z] }, () => {
    // Two-step cast-iron plinth: a bevelled foot plate with corner bolts, then a turned socket cup.
    batch.add(dockBevelGeometry(0.104, 0.018, 0.104, 0.0035), materials.iron, { position: [0, 0.009, 0] });
    batch.add(new THREE.CylinderGeometry(0.038, 0.044, 0.02, 10), materials.iron, { position: [0, 0.028, 0] });
    batch.add(new THREE.CylinderGeometry(0.026, 0.033, 0.03, 10), materials.iron, { position: [0, 0.052, 0] });
    batch.add(new THREE.CylinderGeometry(0.0225, 0.0245, 0.009, 10), materials.brassDark, { position: [0, 0.072, 0] });
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        dockStudAt(batch, materials, [sx * 0.037, 0.018, sz * 0.037], [0, 1, 0], 0.007, materials.brassDark, 0.0055);
      }
    }

    // Tapered iron shaft with a lower sleeve, brass collars and small rivets.
    batch.add(new THREE.CylinderGeometry(0.0105, 0.0155, height, 8), materials.iron, { position: [0, height / 2, 0] });
    batch.add(new THREE.CylinderGeometry(0.015, 0.0192, height * 0.24, 8), materials.iron, { position: [0, 0.076 + height * 0.12, 0] });
    for (const t of [0.37, 0.67, 0.92]) {
      const rr = rAt(t);
      const ringH = t > 0.9 ? 0.014 : 0.01;
      batch.add(new THREE.CylinderGeometry(rr + (t > 0.9 ? 0.0042 : 0.0026), rr + (t > 0.9 ? 0.003 : 0.0026), ringH, 10), t > 0.9 ? materials.iron : materials.brassDark, {
        position: [0, height * t, 0],
      });
    }
    for (const s of [-1, 1]) {
      const rr = rAt(0.37) + 0.0023;
      dockStudAt(batch, materials, [s * rr, height * 0.37, 0], [s, 0, 0], 0.0042, materials.brass, 0.0028);
      const mr = rAt(0.55) + 0.0015;
      dockStudAt(batch, materials, [0, height * 0.55, s * mr], [0, 0, s], 0.0036, materials.brassDark, 0.0024);
    }

    // Gallery platform centred on the lantern axis, carried by scrolled gussets from the post head.
    batch.add(dockBevelGeometry(0.096, 0.014, 0.096, 0.003), materials.iron, { position: [lampX, height + 0.008, 0] });
    batch.add(dockBevelGeometry(0.068, 0.006, 0.068, 0.002), materials.iron, { position: [lampX, height + 0.018, 0] });
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        const gusset = cylinderBetween(
          [sx * 0.011, height - 0.078, sz * 0.011],
          [lampX + sx * 0.044, height + 0.001, sz * 0.044],
          0.0055,
          5,
        );
        batch.addWithMatrix(gusset.geometry, materials.iron, gusset.matrix);
      }
    }
    const scroll = cylinderBetween([0, height - 0.036, 0], [lampX, height - 0.002, 0], 0.0072, 6);
    batch.addWithMatrix(scroll.geometry, materials.brassDark, scroll.matrix);

    // Lantern sill and bezel.
    batch.add(dockBevelGeometry(0.088, 0.012, 0.088, 0.003), materials.iron, { position: [lampX, height + 0.026, 0] });
    batch.add(dockBevelGeometry(0.08, 0.006, 0.08, 0.002), materials.brassDark, { position: [lampX, height + 0.035, 0] });

    // Four corner stiles plus four face beads and transoms divide the glowing glass into small panes.
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        batch.add(box(0.009, 0.095, 0.009), materials.iron, {
          position: [lampX + sx * 0.0355, height + 0.062, sz * 0.0355],
        });
      }
    }
    batch.add(box(0.062, 0.078, 0.062), materials.dockLampGlow, { position: [lampX, height + 0.06, 0] });
    for (const s of [-1, 1]) {
      batch.add(box(0.005, 0.079, 0.0035), materials.iron, { position: [lampX + s * 0.0322, height + 0.06, 0] });
      batch.add(box(0.0035, 0.079, 0.005), materials.iron, { position: [lampX, height + 0.06, s * 0.0322] });
      batch.add(box(0.069, 0.0042, 0.0038), materials.brassDark, { position: [lampX, height + 0.06, s * 0.0322] });
      batch.add(box(0.0038, 0.0042, 0.069), materials.brassDark, { position: [lampX + s * 0.0322, height + 0.06, 0] });
    }

    // Top plate, swept eaves, a second tier roof and a turned finial.
    batch.add(dockBevelGeometry(0.088, 0.01, 0.088, 0.003), materials.iron, { position: [lampX, height + 0.104, 0] });
    batch.add(new THREE.ConeGeometry(0.075, 0.03, 4, 1), materials.iron, { position: [lampX, height + 0.125, 0], rotation: [0, Math.PI / 4, 0] });
    batch.add(dockBevelGeometry(0.086, 0.007, 0.086, 0.0025), materials.iron, { position: [lampX, height + 0.143, 0] });
    batch.add(new THREE.ConeGeometry(0.056, 0.036, 4, 1), materials.iron, { position: [lampX, height + 0.164, 0], rotation: [0, Math.PI / 4, 0] });
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        batch.add(bead, materials.iron, { position: [lampX + sx * 0.0523, height + 0.103, sz * 0.0523], scale: 0.0052 });
        batch.add(new THREE.CylinderGeometry(0.0042, 0.0022, 0.012, 5), materials.iron, { position: [lampX + sx * 0.0523, height + 0.109, sz * 0.0523] });
      }
    }
    batch.add(new THREE.CylinderGeometry(0.0022, 0.0052, 0.022, 6), materials.iron, { position: [lampX, height + 0.19, 0] });
    batch.add(bead, materials.brassDark, { position: [lampX, height + 0.181, 0], scale: 0.0062 });
    batch.add(bead, materials.iron, { position: [lampX, height + 0.19, 0], scale: 0.0068 });
    batch.add(bead, materials.iron, { position: [lampX, height + 0.2, 0], scale: 0.0044 });
  });
  return [x + arm, y + height + 0.06, z];
}

function addBoardwalk(batch, materials, rng) {
  const mainPath = [
    { x: -0.69, z: 0.695, y: 0.566 },
    { x: -0.36, z: 0.77, y: 0.558 },
    { x: 0.0, z: 0.838, y: 0.552 },
    { x: 0.38, z: 0.86, y: 0.544 },
    { x: 0.76, z: 0.86, y: 0.535 },
    { x: 1.04, z: 0.918, y: 0.54 },
    { x: 1.25, z: 1.045, y: 0.552 },
    { x: 1.43, z: 1.19, y: 0.562 },
  ];
  batch.withScope('dock-main', () => addPlankPath(batch, materials, mainPath, 0.295, rng, { endLanding: false }));

  // A finger pier reaching out into the bay, and a shorter landing stage.
  batch.withScope('dock-finger', () => addPlankPath(batch, materials, [
    { x: -0.02, z: 0.87, y: 0.55 },
    { x: -0.04, z: 1.06, y: 0.53 },
    { x: -0.015, z: 1.27, y: 0.505 },
  ], 0.155, rng, { bracing: false }));

  batch.withScope('dock-west', () => addPlankPath(batch, materials, [
    { x: -0.38, z: 0.9, y: 0.552 },
    { x: -0.48, z: 1.07, y: 0.52 },
    { x: -0.54, z: 1.2, y: 0.5 },
  ], 0.14, rng, { bracing: false }));

  // The heather-cove landing stage around the boathouse.
  batch.withScope('dock-cove', () => addRectDeck(batch, materials, { x: 1.68, z: 1.49, width: 0.78, depth: 0.86, y: 0.57, rng, postGrid: [4, 4] }));

  // Mooring bollards along the water-facing edges. `baseDrop` lets each cast-iron
  // pedestal foot sink a few millimetres into the actual deck surface under it, and
  // `tail` lays a loose rope end down onto the planks at the measured landing height.
  const bollards = [
    { x: -0.59, y: 0.586, z: 0.84, height: 0.105, rope: true, baseDrop: 0.0276, tail: { angle: 2.917, length: 0.066, landY: 0.5667 } },
    { x: -0.24, y: 0.567, z: 0.93, height: 0.1, rope: false, baseDrop: 0.0194 },
    { x: 0.14, y: 0.552, z: 1.0, height: 0.11, rope: true, baseDrop: 0.0046, tail: { angle: -3.084, length: 0.068, landY: 0.5527 } },
    { x: 0.64, y: 0.535, z: 1.006, height: 0.105, rope: true, baseDrop: -0.0013, tail: { angle: Math.PI, length: 0.07, landY: 0.5419 } },
    { x: 0.92, y: 0.552, z: 0.965, height: 0.1, rope: false, baseDrop: 0.0173 },
    { x: -0.085, y: 0.505, z: 1.275, height: 0.095, rope: true, baseDrop: -0.0105, tail: { angle: -1.892, length: 0.064, landY: 0.5152 } },
    { x: 0.06, y: 0.505, z: 1.275, height: 0.095, rope: false, baseDrop: -0.0085 },
    { x: -0.59, y: 0.5, z: 1.205, height: 0.09, rope: true, baseDrop: -0.0066, tail: { angle: -2.023, length: 0.045, landY: 0.5144 } },
    { x: 1.315, y: 0.57, z: 1.86, height: 0.12, rope: true, baseDrop: 0.004, tail: { angle: -0.9, length: 0.062, landY: 0.5696 } },
    { x: 2.04, y: 0.57, z: 1.86, height: 0.12, rope: true, baseDrop: 0.004, tail: { angle: Math.PI + 0.55, length: 0.062, landY: 0.5696 } },
    { x: 2.04, y: 0.57, z: 1.14, height: 0.11, rope: false, baseDrop: 0.004 },
  ];
  batch.withScope('dock-bollards', () => {
    bollards.forEach((bollard) => addBollard(batch, materials, { ...bollard, radius: 0.031 }));
  });

  // Cargo clustered in gaps where it does not obstruct a door.
  batch.withScope('dock-cargo', () => {
    addCrate(batch, materials, { x: -0.37, y: 0.556, z: 0.842, rotY: 0.12, size: [0.108, 0.095, 0.1] });
    addCrate(batch, materials, { x: -0.375, y: 0.651, z: 0.847, rotY: -0.16, size: [0.078, 0.07, 0.075] });
    addCrate(batch, materials, { x: 0.475, y: 0.542, z: 0.89, rotY: -0.08, size: [0.1, 0.09, 0.096] });
    // The two small barrels next to the single crates were originally sunk into their
    // neighbours' corners; slide them a few centimetres clear of the crate, coil and bollard pedestal.
    addBarrel(batch, materials, { x: 0.38, y: 0.5445, z: 0.79, scale: 0.85 });
    addBarrel(batch, materials, { x: 0.845, y: 0.5375, z: 0.86, scale: 0.95 });
    addCrate(batch, materials, { x: 0.958, y: 0.535, z: 0.855, rotY: 0.3, size: [0.09, 0.082, 0.086] });
    addCrate(batch, materials, { x: 1.105, y: 0.542, z: 0.95, rotY: -0.2, size: [0.1, 0.088, 0.094] });
    addCrate(batch, materials, { x: 1.118, y: 0.63, z: 0.955, rotY: 0.08, size: [0.076, 0.065, 0.072] });

    // Boathouse apron cargo.
    addCrate(batch, materials, { x: 1.385, y: 0.57, z: 1.73, rotY: 0.14, size: [0.112, 0.1, 0.104] });
    addCrate(batch, materials, { x: 1.39, y: 0.67, z: 1.735, rotY: -0.12, size: [0.08, 0.074, 0.078] });
    addBarrel(batch, materials, { x: 1.385, y: 0.57, z: 1.49, scale: 0.96 });
    addBarrel(batch, materials, { x: 1.39, y: 0.57, z: 1.596, scale: 0.88 });
    addCrate(batch, materials, { x: 1.985, y: 0.57, z: 1.73, rotY: -0.24, size: [0.102, 0.092, 0.098] });
    addCrate(batch, materials, { x: 1.97, y: 0.57, z: 1.12, rotY: 0.18, size: [0.095, 0.085, 0.09] });
    addCrate(batch, materials, { x: 1.51, y: 0.57, z: 1.853, rotY: 0.06, size: [0.088, 0.078, 0.083] });
    addBarrel(batch, materials, { x: 1.87, y: 0.57, z: 1.865, scale: 0.86 });
  });

  // A coil of mooring line on the main deck: three nested turns pressed flat on the
  // boards, two more courses turned into their valleys, a crowning loop, laid-strand
  // ridges on the exposed faces and a loose end paying out across the timbers.
  batch.withScope('dock-rope', () => {
    const coilX = 0.635;
    const coilZ = 0.835;
    const addTurn = (r, tube, sx, sy, sz, dx, dz, yy, tilt, spin) => {
      batch.add(new THREE.TorusGeometry(r, tube, 6, 18), materials.rope, {
        position: [coilX + dx, yy, coilZ + dz],
        rotation: [Math.PI / 2 + tilt, 0, spin],
        scale: [sx, sy, sz],
      });
    };
    const turns = [
      // bottom course, slightly oval from being laid down by hand
      [0.0455, 0.0108, 1.012, 0.988, 0.9, 0.0006, 0.0004, 0.5461, 0.012, 0.25],
      [0.0312, 0.0102, 0.995, 1.006, 0.9, 0.0022, -0.0012, 0.5455, -0.016, -0.45],
      [0.0152, 0.0098, 1.0, 1.0, 0.88, -0.0012, 0.0008, 0.5451, 0.01, 0.7],
      // second course, nested into the valleys of the first
      [0.0388, 0.0104, 1.006, 0.992, 0.92, 0.0012, -0.0008, 0.5632, 0.02, 0.22],
      [0.0235, 0.0098, 1.0, 1.0, 0.92, -0.0016, 0.0009, 0.565, -0.02, -0.52],
      // crowning turn spanning the inner two rings
      [0.0298, 0.0096, 1.0, 1.01, 0.9, 0.002, -0.0012, 0.581, 0.016, 0.85],
    ];
    for (const turn of turns) addTurn(...turn);

    // Thin companion tori standing proud of the tube surface read as twisted strands.
    const addStrand = (r, sx, sy, sz, dx, dz, yy, tilt, spin, dr, dy) => {
      batch.add(new THREE.TorusGeometry(r + dr, 0.0027, 4, 16), materials.rope, {
        position: [coilX + dx, yy + dy, coilZ + dz],
        rotation: [Math.PI / 2 + tilt, 0, spin],
        scale: [sx, sy, sz],
      });
    };
    addStrand(0.0455, 1.012, 0.988, 0.9, 0.0006, 0.0004, 0.5461, 0.012, 0.25, 0.0084, 0.0004);
    addStrand(0.0455, 1.012, 0.988, 0.9, 0.0006, 0.0004, 0.5461, 0.012, 0.25, -0.0034, 0.0076);
    addStrand(0.0388, 1.006, 0.992, 0.92, 0.0012, -0.0008, 0.5632, 0.02, 0.22, 0.008, 0.0005);
    addStrand(0.0298, 1.0, 1.01, 0.9, 0.002, -0.0012, 0.581, 0.016, 0.85, 0.0076, 0.0004);
    addStrand(0.0298, 1.0, 1.01, 0.9, 0.002, -0.0012, 0.581, 0.016, 0.85, -0.0031, 0.0065);

    // Loose end peeling off the outer bottom turn and resting on the deck.
    const tailRadius = 0.0053;
    const tailPoints = [
      new THREE.Vector3(0.6788, 0.5466, 0.83),
      new THREE.Vector3(0.6878, 0.5452, 0.824),
      new THREE.Vector3(0.696, 0.5417, 0.814),
      new THREE.Vector3(0.704, 0.5409, 0.803),
      new THREE.Vector3(0.716, 0.5406, 0.795),
      new THREE.Vector3(0.7305, 0.5408, 0.791),
    ];
    const tailCurve = new THREE.CatmullRomCurve3(tailPoints, false, 'catmullrom', 0.5);
    batch.add(new THREE.TubeGeometry(tailCurve, 20, tailRadius, 6, false), materials.rope);
    // Twine whipping finishes the free end; a small dark binding keeps it
    // reading as a working dock rope rather than a bright metal fitting.
    const tipDir = new THREE.Vector3(0.968, 0.06, -0.245).normalize();
    const tip = tailPoints[tailPoints.length - 1];
    const aglet = cylinderBetween(
      tip.clone().addScaledVector(tipDir, -0.014).toArray(),
      tip.clone().addScaledVector(tipDir, 0.001).toArray(),
      tailRadius + 0.0013,
      8,
    );
    batch.addWithMatrix(aglet.geometry, materials.rope, aglet.matrix);
    const collarQuat = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1), tipDir);
    batch.addWithMatrix(
      new THREE.TorusGeometry(tailRadius + 0.0006, 0.0015, 4, 10),
      materials.brassDark,
      new THREE.Matrix4().compose(tip.clone().addScaledVector(tipDir, -0.0145), collarQuat, new THREE.Vector3(1, 1, 1)),
    );
  });
}

function buildLighthouse(batch, materials, rng, haloTexture) {
  const baseY = terrainHeight(PEAK.x, PEAK.z);
  const towerBase = baseY + 0.055;
  const towerHeight = 0.98;
  const bottomRadius = 0.212;
  const topRadius = 0.132;
  const radiusAt = (t) => lerp(bottomRadius, topRadius, clamp(t, 0, 1));
  const galleryY = towerBase + towerHeight;
  const doorAngle = 0.78;

  batch.withScope('lighthouse', () => batch.withTransform({ position: [PEAK.x, 0, PEAK.z] }, () => {
    // ------------------------------------------------------------------
    // Octagonal plinth: a wider skirt course, two stone string bands on
    // the eight flats, and a ring of coping blocks around the top rim.
    // ------------------------------------------------------------------
    batch.add(new THREE.CylinderGeometry(0.345, 0.362, 0.052, 8), materials.stoneDark, { position: [0, baseY - 0.036, 0], rotation: [0, Math.PI / 8, 0] });
    batch.add(new THREE.CylinderGeometry(0.288, 0.33, 0.16, 8), materials.foundation, { position: [0, baseY + 0.02, 0], rotation: [0, Math.PI / 8, 0] });
    const footingRadiusAt = (y) => 0.33 - ((y - (baseY - 0.06)) / 0.16) * 0.042;
    for (const [by, bh, bd, bw] of [[0.040, 0.020, 0.024, 0.190], [0.086, 0.014, 0.018, 0.186]]) {
      const apothem = footingRadiusAt(baseY + by) * Math.cos(Math.PI / 8);
      for (let k = 0; k < 8; k += 1) {
        const a = (k * Math.PI) / 4;
        batch.add(chamferBox(bw, bh, bd, 0.004), materials.stoneMid, {
          position: [Math.sin(a) * (apothem + 0.002), baseY + by, Math.cos(a) * (apothem + 0.002)],
          rotation: [0, a, 0],
        });
      }
    }
    for (let k = 0; k < 8; k += 1) {
      const a = Math.PI / 8 + (k * Math.PI) / 4;
      batch.add(chamferBox(0.074, 0.024, 0.070, 0.006), materials.stoneLight, {
        position: [Math.sin(a) * 0.262, baseY + 0.095, Math.cos(a) * 0.262],
        rotation: [0, a, 0],
      });
    }
    batch.add(new THREE.CylinderGeometry(0.242, 0.258, 0.034, 24), materials.stoneMid, { position: [0, towerBase + 0.028, 0] });

    // Alternating painted bands, tapering as they climb.
    const bands = [
      { t0: 0.0, t1: 0.16, kind: 'red' },
      { t0: 0.16, t1: 0.3, kind: 'white' },
      { t0: 0.3, t1: 0.46, kind: 'red' },
      { t0: 0.46, t1: 0.61, kind: 'white' },
      { t0: 0.61, t1: 0.75, kind: 'red' },
      { t0: 0.75, t1: 0.875, kind: 'white' },
      { t0: 0.875, t1: 1.0, kind: 'red' },
    ];
    bands.forEach(({ t0, t1, kind }) => {
      const yBottom = towerBase + 0.045 + t0 * (towerHeight - 0.045);
      const yTop = towerBase + 0.045 + t1 * (towerHeight - 0.045);
      const geometry = new THREE.CylinderGeometry(radiusAt(t1), radiusAt(t0), yTop - yBottom, 36, 1, true);
      batch.add(geometry, kind === 'red' ? materials.lighthouseRed : materials.lighthouseWhite, { position: [0, (yBottom + yTop) / 2, 0] });
    });

    // Beaded paint-line collars where each colour meets the next, a foot
    // collar above the stone drum and a moulded cornice below the gallery.
    batch.add(new THREE.TorusGeometry(bottomRadius + 0.0035, 0.0062, 6, 32), materials.trim, { position: [0, towerBase + 0.048, 0], rotation: [Math.PI / 2, 0, 0] });
    for (const tb of [0.16, 0.30, 0.46, 0.61, 0.75, 0.875]) {
      const ty = towerBase + 0.045 + tb * (towerHeight - 0.045);
      batch.add(new THREE.TorusGeometry(radiusAt(tb) + 0.0035, 0.0042, 5, 32), materials.trim, { position: [0, ty, 0], rotation: [Math.PI / 2, 0, 0] });
    }
    batch.add(new THREE.TorusGeometry(radiusAt(0.952) + 0.0035, 0.0038, 5, 32), materials.trim, { position: [0, galleryY - 0.038, 0], rotation: [Math.PI / 2, 0, 0] });
    batch.add(new THREE.CylinderGeometry(0.146, 0.135, 0.026, 32, 1), materials.trim, { position: [0, galleryY - 0.012, 0] });

    // ------------------------------------------------------------------
    // Arched tower windows: semicircular head, white pilasters and arch
    // surround, projecting stone sill on corbels, keystone and glazing bars.
    // The overall envelope is 0.113 wide × ~0.113 tall (k = 0.889).
    // ------------------------------------------------------------------
    const towerWindow = (w = 0.032) => {
      const k = w / 0.036;
      const r = w / 2;
      const yb = -0.034 * k;
      const rh = 0.050 * k;
      const springY = yb + rh;
      batch.add(box(w, rh, 0.006), materials.windowGlass, { position: [0, yb + rh / 2, 0.0065] });
      batch.add(new THREE.CircleGeometry(r - 0.0004, 10, 0, Math.PI), materials.windowGlass, { position: [0, springY, 0.0105] });
      batch.add(archRingGeometry(r, r + 0.008 * k, 0.030 * k, 10), materials.trim, { position: [0, springY, 0.009] });
      for (const sx of [-1, 1]) {
        batch.add(chamferBox(0.011 * k, rh + 0.014 * k, 0.030 * k, 0.003 * k), materials.trim, {
          position: [sx * (r + 0.0055 * k), yb + rh / 2 - 0.002 * k, 0.011 * k],
        });
        batch.add(chamferBox(0.016 * k, 0.008 * k, 0.034 * k, 0.002 * k), materials.trim, {
          position: [sx * (r + 0.006 * k), springY + 0.002 * k, 0.012 * k],
        });
        batch.add(chamferBox(0.014 * k, 0.017 * k, 0.030 * k, 0.003 * k), materials.trimShade, {
          position: [sx * (r + 0.016 * k), yb - 0.031 * k, 0.013 * k],
        });
      }
      batch.add(chamferBox(w + 0.058 * k, 0.020 * k, 0.058 * k, 0.006 * k), materials.stoneLight, { position: [0, yb - 0.010 * k, 0.022 * k] });
      batch.add(chamferBox(0.012 * k, 0.020 * k, 0.022 * k, 0.003 * k), materials.stoneLight, { position: [0, springY + r + 0.010 * k, 0.017 * k] });
      batch.add(box(0.004 * k, rh, 0.008 * k), materials.trim, { position: [0, yb + rh / 2, 0.012 * k] });
      batch.add(box(w - 0.004 * k, 0.004 * k, 0.008 * k), materials.trim, { position: [0, yb + rh * 0.54, 0.012 * k] });
      batch.add(box(0.0035 * k, r, 0.007 * k), materials.trim, { position: [0, springY + r * 0.5, 0.0135 * k] });
      batch.add(box(w * 0.5, 0.0035 * k, 0.007 * k), materials.trim, { position: [0, springY + r * 0.42, 0.0135 * k] });
    };

    // Windows sit in the white bands, facing several directions.
    const windowRows = [
      { t: 0.23, angles: [0.28, 2.2, 4.15] },
      { t: 0.535, angles: [0.86, 2.95, 5.05] },
      { t: 0.812, angles: [0.1, 1.75, 3.65, 5.5] },
    ];
    windowRows.forEach(({ t, angles }) => {
      const y = towerBase + 0.045 + t * (towerHeight - 0.045) + 0.00975 * (0.032 / 0.036);
      angles.forEach((angle) => {
        const radius = radiusAt(t) + 0.002;
        batch.withTransform({ position: [Math.sin(angle) * radius, y, Math.cos(angle) * radius], rotation: [0, angle, 0] }, () => towerWindow(0.032));
      });
    });

    // Arched timber door in a painted frame at the foot of the tower, with
    // a small glowing fanlight tympanum, stone apron and brass knocker.
    const doorY = towerBase + 0.1;
    const doorRadius = radiusAt(0.07) + 0.002;
    batch.withTransform({ position: [Math.sin(doorAngle) * doorRadius, doorY, Math.cos(doorAngle) * doorRadius], rotation: [0, doorAngle, 0] }, () => {
      addDoor(batch, materials, { w: 0.068, h: 0.125, material: materials.doorWood });
      batch.add(chamferBox(0.092, 0.046, 0.028, 0.004), materials.woodBeamDark, { position: [0, 0.0625, 0.022] });
      batch.add(new THREE.CircleGeometry(0.027, 12, 0, Math.PI), materials.windowLit, { position: [0, 0.0705, 0.0375] });
      batch.add(archRingGeometry(0.027, 0.036, 0.016, 12), materials.stoneLight, { position: [0, 0.0705, 0.042] });
      for (const f of [-0.55, 0, 0.55]) {
        batch.add(box(0.0042, 0.025, 0.005), materials.iron, {
          position: [Math.sin(f) * 0.013, 0.0705 + Math.cos(f) * 0.013, 0.0465], rotation: [0, 0, -f],
        });
      }
      batch.add(chamferBox(0.014, 0.016, 0.016, 0.003), materials.stoneLight, { position: [0, 0.109, 0.048] });
      batch.add(chamferBox(0.118, 0.02, 0.062, 0.006), materials.stoneLight, { position: [0, -0.067, 0.022] });
      batch.add(new THREE.TorusGeometry(0.009, 0.0028, 5, 10), materials.brassDark, { position: [0.002, 0.004, 0.0445] });
    });

    // Two worn, bevelled stone treads with nosing and cheek stones, aligned
    // radially to the door angle and bedded into the footing and the crown.
    const stepOriginR = 0.262;
    batch.withTransform({ position: [Math.sin(doorAngle) * stepOriginR, 0, Math.cos(doorAngle) * stepOriginR], rotation: [0, doorAngle, 0] }, () => {
      batch.add(chamferBox(0.150, 0.052, 0.085, 0.010), materials.stoneLight, { position: [0, baseY + 0.042, 0] });
      batch.add(chamferBox(0.146, 0.009, 0.022, 0.003), materials.stoneMid, { position: [0, baseY + 0.067, 0.034] });
      batch.add(chamferBox(0.190, 0.050, 0.105, 0.012), materials.stoneMid, { position: [0, baseY - 0.004, 0.060] });
      for (const sx of [-1, 1]) {
        batch.add(chamferBox(0.026, 0.066, 0.10, 0.008), materials.stoneMid, { position: [sx * 0.088, baseY + 0.034, 0.006] });
        batch.add(chamferBox(0.030, 0.060, 0.12, 0.008), materials.stoneDark, { position: [sx * 0.110, baseY - 0.008, 0.066] });
      }
    });

    // Iron gallery: deck with rolled lip, shaped corbels, three rails and
    // turned balusters.
    batch.add(new THREE.CylinderGeometry(0.262, 0.257, 0.042, 28), materials.iron, { position: [0, galleryY + 0.021, 0] });
    batch.add(new THREE.CylinderGeometry(0.274, 0.274, 0.012, 28), materials.brassDark, { position: [0, galleryY + 0.006, 0] });
    batch.add(new THREE.TorusGeometry(0.262, 0.006, 5, 32), materials.iron, { position: [0, galleryY + 0.043, 0], rotation: [Math.PI / 2, 0, 0] });
    batch.add(new THREE.TorusGeometry(0.259, 0.004, 5, 32), materials.brassDark, { position: [0, galleryY + 0.028, 0], rotation: [Math.PI / 2, 0, 0] });
    batch.add(new THREE.CylinderGeometry(0.16, 0.15, 0.052, 20), materials.iron, { position: [0, galleryY + 0.066, 0] });
    for (let i = 0; i < 14; i += 1) {
      const angle = (i / 14) * TAU;
      batch.add(chamferBox(0.036, 0.062, 0.042, 0.007), materials.iron, {
        position: [Math.sin(angle) * 0.202, galleryY - 0.025, Math.cos(angle) * 0.202],
        rotation: [0, angle, 0],
      });
      batch.add(chamferBox(0.026, 0.016, 0.030, 0.004), materials.brassDark, {
        position: [Math.sin(angle) * 0.226, galleryY - 0.048, Math.cos(angle) * 0.226],
        rotation: [0, angle, 0],
      });
      batch.add(blossom, materials.brassDark, {
        position: [Math.sin(angle) * 0.224, galleryY - 0.03, Math.cos(angle) * 0.224], scale: [0.0075, 0.0075, 0.0075],
      });
    }
    const railY0 = galleryY + 0.042;
    for (const [radius, tube, y] of [[0.257, 0.0075, railY0 + 0.165], [0.255, 0.0048, railY0 + 0.095], [0.256, 0.005, railY0 + 0.03]]) {
      const ringGeometry = new THREE.TorusGeometry(radius, tube, 6, 48);
      batch.add(ringGeometry, materials.iron, { position: [0, y, 0], rotation: [Math.PI / 2, 0, 0] });
    }
    for (let i = 0; i < 18; i += 1) {
      const angle = (i / 18) * TAU;
      const bx = Math.sin(angle) * 0.256;
      const bz = Math.cos(angle) * 0.256;
      const post = i % 3 === 0;
      batch.add(new THREE.CylinderGeometry(0.0048, 0.0058, 0.16, 6), post ? materials.brassDark : materials.iron, {
        position: [bx, railY0 + 0.084, bz],
      });
      for (const f of [0.26, 0.74]) {
        batch.add(blossom, post ? materials.brass : materials.iron, {
          position: [bx, railY0 + 0.084 + (f - 0.5) * 0.16, bz], scale: [0.0082, 0.0082, 0.0082],
        });
      }
    }

    // ------------------------------------------------------------------
    // Lantern room: iron sill plate, eight chamfered mullions with brass
    // shoes and caps, a mid astragal, Fresnel rings around the glowing lens
    // (the dynamic glass, light and halo meshes are untouched below).
    // ------------------------------------------------------------------
    const lanternY = galleryY + 0.092;
    const lanternH = 0.225;
    batch.add(new THREE.CylinderGeometry(0.142, 0.138, 0.016, 24), materials.iron, { position: [0, lanternY - 0.011, 0] });
    for (let i = 0; i < 8; i += 1) {
      const angle = (i / 8) * TAU;
      const mx = Math.sin(angle) * 0.124;
      const mz = Math.cos(angle) * 0.124;
      batch.add(chamferBox(0.012, lanternH + 0.012, 0.014, 0.003), materials.iron, {
        position: [mx, lanternY + lanternH / 2, mz], rotation: [0, angle, 0],
      });
      batch.add(chamferBox(0.022, 0.016, 0.024, 0.004), materials.brassDark, {
        position: [mx, lanternY + 0.009, mz], rotation: [0, angle, 0],
      });
      batch.add(chamferBox(0.020, 0.014, 0.022, 0.004), materials.brassDark, {
        position: [mx, lanternY + lanternH - 0.004, mz], rotation: [0, angle, 0],
      });
    }
    const ringTop = new THREE.TorusGeometry(0.127, 0.011, 6, 32);
    batch.add(ringTop, materials.iron, { position: [0, lanternY + lanternH + 0.006, 0], rotation: [Math.PI / 2, 0, 0] });
    batch.add(ringTop, materials.iron, { position: [0, lanternY - 0.002, 0], rotation: [Math.PI / 2, 0, 0], scale: [1, 1, 0.9] });
    batch.add(new THREE.TorusGeometry(0.1285, 0.0045, 5, 32), materials.brassDark, { position: [0, lanternY + lanternH * 0.5, 0], rotation: [Math.PI / 2, 0, 0] });
    // Lantern core — a small glowing lighthouse lens with brass Fresnel cage.
    batch.add(new THREE.CylinderGeometry(0.036, 0.042, 0.118, 16), materials.lanternGlow, { position: [0, lanternY + lanternH / 2, 0] });
    batch.add(new THREE.CylinderGeometry(0.058, 0.058, 0.012, 16), materials.brassDark, { position: [0, lanternY + 0.048, 0] });
    batch.add(new THREE.CylinderGeometry(0.058, 0.058, 0.012, 16), materials.brassDark, { position: [0, lanternY + 0.128, 0] });
    for (let i = 0; i < 4; i += 1) {
      const a = (i / 4) * TAU + Math.PI / 4;
      batch.add(box(0.0036, 0.092, 0.0036), materials.brassDark, { position: [Math.sin(a) * 0.044, lanternY + 0.09, Math.cos(a) * 0.044] });
    }
    for (const ry of [0.072, 0.092, 0.112]) {
      batch.add(new THREE.TorusGeometry(0.0455, 0.0032, 5, 18), materials.brassDark, { position: [0, lanternY + ry, 0], rotation: [Math.PI / 2, 0, 0] });
    }

    // ------------------------------------------------------------------
    // Cap: iron roof with patinated eave rim, raised ribs, vent collar and
    // a small weathervane on the existing mast (top height unchanged).
    // ------------------------------------------------------------------
    const roofEaveY = lanternY + lanternH + 0.012;
    const roofApexY = roofEaveY + 0.155;
    batch.add(new THREE.ConeGeometry(0.178, 0.155, 28, 1, false), materials.iron, { position: [0, roofEaveY + 0.0775, 0] });
    batch.add(new THREE.CylinderGeometry(0.186, 0.190, 0.020, 32), materials.iron, { position: [0, roofEaveY - 0.002, 0] });
    batch.add(new THREE.TorusGeometry(0.185, 0.0075, 5, 32), materials.mossDark, { position: [0, roofEaveY + 0.007, 0], rotation: [Math.PI / 2, 0, 0] });
    batch.add(new THREE.TorusGeometry(0.171, 0.0065, 5, 32), materials.brassDark, { position: [0, roofEaveY + 0.004, 0], rotation: [Math.PI / 2, 0, 0] });
    for (let i = 0; i < 8; i += 1) {
      const a = (i / 8) * TAU + Math.PI / 8;
      // Seam ribs lie flush on the cone: low at the eave (r≈.1665), high near the apex (r≈.031).
      const rib = new THREE.CylinderGeometry(0.0034, 0.0034, 0.180, 5, 1);
      rib.rotateX(-0.8544);
      rib.rotateY(a);
      batch.add(rib, materials.brassDark, { position: [Math.sin(a) * 0.0988, roofEaveY + 0.069, Math.cos(a) * 0.0988] });
    }
    batch.add(new THREE.CylinderGeometry(0.034, 0.030, 0.016, 14), materials.mossDark, { position: [0, roofApexY + 0.004, 0] });
    batch.add(new THREE.TorusGeometry(0.031, 0.0035, 5, 16), materials.brassDark, { position: [0, roofApexY + 0.013, 0], rotation: [Math.PI / 2, 0, 0] });
    batch.add(new THREE.ConeGeometry(0.028, 0.04, 12), materials.brassDark, { position: [0, roofApexY + 0.008, 0] });
    batch.add(sphere, materials.brass, { position: [0, roofApexY + 0.034, 0], scale: [0.02, 0.02, 0.02] });
    batch.add(unitCylinder, materials.iron, { position: [0, roofApexY + 0.095, 0], scale: [0.005, 0.115, 0.005] });
    batch.add(sphere, materials.brass, { position: [0, roofApexY + 0.158, 0], scale: [0.009, 0.009, 0.009] });
    batch.add(box(0.064, 0.003, 0.003), materials.brassDark, { position: [0, roofApexY + 0.112, 0], rotation: [0, 0.55, 0] });
    batch.add(box(0.003, 0.003, 0.064), materials.brassDark, { position: [0, roofApexY + 0.112, 0], rotation: [0, 0.55, 0] });
    batch.withTransform({ position: [0, roofApexY + 0.132, 0], rotation: [0, 0.55, 0] }, () => {
      batch.add(box(0.086, 0.0035, 0.0035), materials.brassDark);
      const head = new THREE.ConeGeometry(0.0085, 0.024, 8, 1);
      head.rotateZ(-Math.PI / 2);
      batch.add(head, materials.brass, { position: [0.055, 0, 0] });
      batch.add(chamferBox(0.0025, 0.022, 0.012, 0.002), materials.brass, { position: [-0.041, 0, 0] });
      batch.add(box(0.003, 0.003, 0.058), materials.brassDark);
    });
  }));

  // The curved glass room is kept as its own mesh so the physical transmission
  // effect reads cleanly against the lit lens inside.
  const glassY = galleryY + 0.092 + 0.225 / 2;
  const glass = new THREE.Mesh(
    new THREE.CylinderGeometry(0.121, 0.125, 0.225, 28, 1, true),
    materials.lighthouseGlass,
  );
  glass.position.set(PEAK.x, glassY, PEAK.z);
  glass.name = '灯塔灯室玻璃';
  glass.renderOrder = 2;

  const lightY = galleryY + 0.092 + 0.225 / 2;
  const light = new THREE.PointLight(0xffb357, 1.0, 2.4, 2);
  light.position.set(PEAK.x, lightY, PEAK.z);
  light.name = '灯塔暖光';

  const spriteMaterial = new THREE.SpriteMaterial({
    map: haloTexture,
    color: 0xffc36b,
    transparent: true,
    opacity: 0.58,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    toneMapped: false,
  });
  const halo = new THREE.Sprite(spriteMaterial);
  halo.position.set(PEAK.x, lightY, PEAK.z);
  halo.scale.setScalar(0.48);
  halo.name = '灯塔光晕';
  halo.renderOrder = 3;

  return { light, halo, glass, baseIntensity: 1.0 };
}

function makeHaloTexture() {
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 128;
  const ctx = canvas.getContext('2d');
  const gradient = ctx.createRadialGradient(64, 64, 0, 64, 64, 64);
  gradient.addColorStop(0, 'rgba(255, 238, 190, .95)');
  gradient.addColorStop(0.16, 'rgba(255, 203, 111, .68)');
  gradient.addColorStop(0.44, 'rgba(255, 154, 61, .22)');
  gradient.addColorStop(1, 'rgba(255, 130, 35, 0)');
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, 128, 128);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.needsUpdate = true;
  return texture;
}

export function createTown(materials, textures) {
  const group = new THREE.Group();
  group.name = 'town';
  const rng = makeRng(41927);
  const batch = new GeometryBatcher();
  const haloTexture = makeHaloTexture();

  buildTownHouses(batch, materials, rng);
  addBoardwalk(batch, materials, makeRng(97113));
  const lighthouse = buildLighthouse(batch, materials, rng, haloTexture);

  // Dock lanterns: geometry joins the static batch; their lights stay dynamic.
  const lampIds = ['dock-lamp-west', 'dock-lamp-east'];
  const lampSockets = [
    { id: 'dock-lamp-west', spec: { x: 0.955, y: 0.548, z: 0.985, height: 0.385, arm: -0.015 } },
    { id: 'dock-lamp-east', spec: { x: 2.015, y: 0.57, z: 1.84, height: 0.375, arm: -0.012 } },
  ].map(({ id, spec }) => batch.withScope(id, () => addLanternPole(batch, materials, spec)));
  batch.build(group, { castShadow: true, receiveShadow: true });

  // Parts that are not in the merged static batch (the curved lantern glass,
  // lights, sprites and animated boats) join the same named scopes so pulling
  // one item out never leaves behind a piece of it.
  const lighthouseScope = batch.getScopeNode('lighthouse');
  if (!lighthouseScope) throw new Error('The lighthouse scope was not built.');
  lighthouseScope.add(lighthouse.glass, lighthouse.light, lighthouse.halo);

  const lampLights = [];
  lampSockets.forEach(([x, y, z], index) => {
    const scope = batch.getScopeNode(lampIds[index]);
    if (!scope) throw new Error(`The dock lantern scope "${lampIds[index]}" was not built.`);
    const light = new THREE.PointLight(0xffb45e, index === 0 ? 0.75 : 0.55, 1.6, 2);
    light.position.set(x, y, z);
    light.name = `码头灯 ${index + 1}`;
    scope.add(light);
    const halo = new THREE.Sprite(new THREE.SpriteMaterial({
      map: haloTexture,
      color: 0xffc16b,
      transparent: true,
      opacity: 0.46,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      toneMapped: false,
    }));
    halo.position.set(x, y, z);
    halo.scale.setScalar(0.25);
    halo.renderOrder = 3;
    scope.add(halo);
    lampLights.push({ light, halo, baseIntensity: light.intensity, baseOpacity: 0.46, phase: index * 2.1 + 0.4 });
  });

  const boats = createBoats(materials);
  const boatIds = ['boat-left', 'boat-inner'];
  boats.entries.forEach(({ group: boatGroup, wake }, index) => {
    const scope = inspectScope(group, boatIds[index]);
    scope.position.copy(boats.group.position);
    // Reparent the live nodes; the shared geometry and the update closure stay
    // exactly the same, only the parent group changes.
    scope.add(boatGroup, wake);
  });

  function update(time) {
    boats.update(time);
    const flicker = 1 + 0.035 * Math.sin(time * 6.2) + 0.018 * Math.sin(time * 14.7 + 1.3);
    lighthouse.light.intensity = lighthouse.baseIntensity * flicker;
    lighthouse.halo.material.opacity = 0.58 * (0.9 + 0.1 * flicker);
    materials.lanternGlow.emissiveIntensity = 4.8 * flicker;
    lampLights.forEach(({ light, halo, baseIntensity, baseOpacity, phase }) => {
      const f = 1 + 0.06 * Math.sin(time * 5.7 + phase) + 0.035 * Math.sin(time * 12.9 + phase * 1.7);
      light.intensity = baseIntensity * f;
      halo.material.opacity = baseOpacity * f;
    });
    materials.dockLampGlow.emissiveIntensity = 3.4 * (0.94 + 0.06 * Math.sin(time * 5.8 + 0.6));
  }

  return { group, update };
}
