import * as THREE from 'three';
import { inspectLabel } from './catalog.js';
import { GeometryBatcher, TAU, clamp, fbm2, lerp, makeRng, smoothstep } from './utils.js';

export const WATER_Y = 0.4;
export const GLASS_HALF = 2.18;
// The lighthouse stands on a rocky rise *inside* the vitrine, close to the
// back-right corner. Keeping the summit inboard leaves a clear rim of glass
// around the hill instead of letting the tower crowd or cross the side pane.
export const PEAK = { x: 1.6, z: -1.48 };

// Three broad shelves replace the old pointed mound: lighthouse terrace,
// rocky middle bench and a grassy lower skirt.
const HILL = { top: 1.2, mid: 0.91, foot: 0.65 };

// Level building pads keep stone footings high and dry above the raised bay.
// rx / rz describe the flattened footprint; the terrain eases out beyond it.
const SITE_PADS = [
  { x: -0.61, z: 0.43, rx: 0.38, rz: 0.43, level: 0.5 }, // red warehouse
  { x: 1.54, z: -0.51, rx: 0.49, rz: 0.44, level: 0.56 }, // red gable house
  { x: 1.57, z: 0.34, rx: 0.46, rz: 0.43, level: 0.55 }, // ivory cottage and east pines
];

// A plain named group keeps terrain, water and props addressable by the
// atelier without changing any vertex, material or draw call in the harbour.
function inspectScope(parent, id, build) {
  const scope = new THREE.Group();
  scope.name = `inspect:${id}`;
  scope.userData.inspectableId = id;
  scope.userData.inspectableLabel = inspectLabel(id);
  parent.add(scope);
  build(scope);
  return scope;
}

/** Height of the sea floor / island above the base, before any props are placed. */
export function terrainHeight(x, z) {
  const n = fbm2(x * 0.85 + 13.2, z * 0.85 + 5.7, 3);
  const broad = 1.0 - Math.hypot((x - 0.55) / 1.82, (z + 0.08) / 1.62) + (n - 0.5) * 0.56;
  const pineBank = 0.72 - Math.hypot((x - 0.1) / 0.95, (z + 1.72) / 0.7) + (n - 0.5) * 0.3;
  const cove = 0.66 - Math.hypot((x - 1.25) / 0.83, (z - 1.25) / 0.71) + (n - 0.5) * 0.28;
  const lowland = Math.max(broad, pineBank, cove);
  let base = lowland >= 0 ? 0.205 + lowland * 0.66 : 0.205 + lowland * 0.46;
  base += (fbm2(x * 6.7 + 2.1, z * 6.7 + 9.2, 2) - 0.5) * 0.042 * smoothstep(-0.15, 0.25, lowland);

  const dx = (x - PEAK.x) / 1.05;
  const dz = (z - PEAK.z) / 0.96;
  const radial = Math.hypot(dx, dz);
  // A small angular warp keeps the shelves from reading as drawing-compass rings.
  const warp = (fbm2(x * 1.7 + 4.3, z * 1.7 + 7.7, 2) - 0.5) * 0.12;
  const shelfD = radial + warp * smoothstep(0.36, 0.58, radial);
  const topShelf = 1 - smoothstep(0.42, 0.5, shelfD);
  const middleShelf = 1 - smoothstep(0.71, 0.79, shelfD);
  const hill = HILL.foot
    + (HILL.mid - HILL.foot) * middleShelf
    + (HILL.top - HILL.mid) * topShelf
    + (fbm2(x * 7.1 + 1.4, z * 7.1 + 3.2, 2) - 0.5) * 0.016;
  const footBlend = smoothstep(0.94, 1.12, radial);
  let height = lerp(Math.max(base, hill), base, footBlend);

  for (const pad of SITE_PADS) {
    const distance = Math.hypot((x - pad.x) / pad.rx, (z - pad.z) / pad.rz);
    const weight = 1 - smoothstep(1.0, 1.34, distance);
    if (weight > 0) height = Math.max(height, lerp(height, pad.level, weight));
  }

  // Carve a shallow harbor basin right under the main boardwalk and both finger
  // piers. The shoreline now sits at the cottages' doorstep rather than out in
  // front of the dock, so the deck finally reads as a pier over tidal water.
  const basin = smoothstep(0.79, 0.89, z)
    * (1 - smoothstep(1.32, 1.52, z))
    * smoothstep(-0.8, -0.6, x)
    * (1 - smoothstep(1.0, 1.16, x));
  if (basin > 0) {
    const harborBed = 0.265 + (fbm2(x * 5.3 + 7.1, z * 5.3 + 2.4, 2) - 0.5) * 0.045;
    height = lerp(height, Math.min(height, harborBed), basin);
  }

  return Math.max(0.03, height);
}

function slopeAt(x, z) {
  const e = 0.055;
  const dx = (terrainHeight(x + e, z) - terrainHeight(x - e, z)) / (2 * e);
  const dz = (terrainHeight(x, z + e) - terrainHeight(x, z - e)) / (2 * e);
  return Math.hypot(dx, dz);
}

// Reserved footprints keep loose rocks and flowers out of walls and walkways.
const PLANT_FREE_ZONES = [
  [-0.86, 0.52, 0.02, 1.08], // red warehouse + ochre house
  [0.34, 0.98, 0.08, 1.04], // twin waterfront cabins
  [-0.44, 0.34, -0.16, 0.28], // small yellow lane house
  [1.13, 1.94, -0.94, -0.05], // right red gable house
  [1.27, 1.88, 0.08, 0.57], // white cottage
  [1.36, 1.94, 1.22, 1.82], // dock boathouse
];

function inPlantFreeZone(x, z, margin = 0.03) {
  return PLANT_FREE_ZONES.some(([x0, x1, z0, z1]) => x > x0 - margin && x < x1 + margin && z > z0 - margin && z < z1 + margin);
}

function buildTerrain(group) {
  const size = GLASS_HALF * 2;
  const segments = 112;
  const geometry = new THREE.PlaneGeometry(size, size, segments, segments);
  geometry.rotateX(-Math.PI / 2);
  const position = geometry.attributes.position;
  const colors = new Float32Array(position.count * 3);

  const palette = {
    deep: new THREE.Color(0x244f5d),
    seabedTeal: new THREE.Color(0x3e7f7f),
    wet: new THREE.Color(0x4b5c5d),
    rockDark: new THREE.Color(0x6a7575),
    rock: new THREE.Color(0x999c95),
    rockLight: new THREE.Color(0xb9b7aa),
    grassDark: new THREE.Color(0x5e7147),
    grass: new THREE.Color(0x7b8753),
    moss: new THREE.Color(0x91945b),
    high: new THREE.Color(0xb4b2a6),
  };
  const color = new THREE.Color();
  const rockColor = new THREE.Color();

  for (let i = 0; i < position.count; i += 1) {
    const x = position.getX(i);
    const z = position.getZ(i);
    const h = terrainHeight(x, z);
    position.setY(i, h);

    const n1 = fbm2(x * 1.65 + 3.1, z * 1.65 + 8.4, 3);
    const n2 = fbm2(x * 5.1 + 1.3, z * 5.1 + 2.7, 2);
    if (h < WATER_Y - 0.004) {
      const depthT = clamp((h - 0.03) / (WATER_Y - 0.03), 0, 1);
      color.copy(palette.deep).lerp(palette.seabedTeal, depthT * 0.84 + (n2 - 0.5) * 0.2);
      color.multiplyScalar(0.7 + 0.3 * depthT);
    } else {
      const slope = slopeAt(x, z);
      color.copy(palette.grassDark).lerp(palette.grass, n2).lerp(palette.moss, n1 * 0.4);
      // Shelves are cut from rock: grassy treads, stony risers, pale upper crown.
      // Only the sharp risers and the crown turn to stone, so the middle and
      // lower benches keep a clear green band between the pale rock edges.
      const slopeRock = smoothstep(0.68, 1.3, slope + (n2 - 0.5) * 0.34);
      const crownRock = smoothstep(HILL.top - 0.14, HILL.top - 0.035, h + (n1 - 0.5) * 0.04) * 0.94;
      let rockiness = Math.max(slopeRock, crownRock);
      if (h < WATER_Y + 0.085) {
        rockiness = Math.max(rockiness, 0.78 * (1 - smoothstep(WATER_Y - 0.02, WATER_Y + 0.085, h)));
      }
      rockColor.copy(palette.rockDark).lerp(palette.rock, n2).lerp(palette.rockLight, smoothstep(0.85, 1.1, h) * 0.78 + smoothstep(0.62, 0.92, n1) * 0.22);
      color.lerp(rockColor, clamp(rockiness, 0, 1));
      if (h < WATER_Y + 0.032) color.lerp(palette.wet, 0.55);
      color.lerp(palette.high, smoothstep(1.12, 1.24, h + n2 * 0.06) * 0.35);
      color.multiplyScalar(0.92 + n2 * 0.14);
    }
    colors[i * 3] = color.r;
    colors[i * 3 + 1] = color.g;
    colors[i * 3 + 2] = color.b;
  }

  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geometry.computeVertexNormals();
  const stoneMap = texturesStoneMap;
  const material = new THREE.MeshStandardMaterial({
    map: stoneMap,
    vertexColors: true,
    roughness: 0.93,
    metalness: 0,
    // The closed earth body below gives the island real volume. Keep both faces
    // here as a cheap guard for steep risers and any transparent-edge grazing
    // views; every boundary wall is provided by the solid earth itself.
    side: THREE.DoubleSide,
  });
  material.name = 'island terrain';
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = '岩石岛屿地表';
  mesh.receiveShadow = true;
  mesh.castShadow = true;
  group.add(mesh);
}

// Set by createLandscape before buildTerrain runs; keeps the terrain call tidy.
let texturesStoneMap = null;
let texturesSoilMap = null;

// The terrain is only a height field, so by itself it is a paper-thin lid.
// Fill the complete glass footprint with one continuous earth body whose roof
// follows that field just below it. There are no interior cut faces and no
// shrinking outer skirt: every hill foot, raised building pad and shelf sits
// on solid ground. Its outward-wound perimeter walls are deliberately built
// for FrontSide rendering, so back-face culling cannot open the island again.
function buildSolidEarth(group) {
  const baseY = 0.012;
  const limit = GLASS_HALF - 0.006;
  const interiorGap = 0.055;
  // Near the glazing the roof closes up to the terrain edge, avoiding a dark
  // gap between the double-sided height field and the earthen bank below it.
  const rimGap = 0.006;
  const rimBlend = 0.14;
  // Match the terrain's grid density so the buried roof never overtakes a
  // nearby ridge or pad shoulder, even on the steepest shelves.
  const nx = 112;
  const nz = 112;
  const cols = nx + 1;
  const rows = nz + 1;
  const positions = [];
  const colors = [];
  const uvs = [];
  const indices = [];
  const gridX = new Float32Array(cols * rows);
  const gridZ = new Float32Array(cols * rows);
  const gridY = new Float32Array(cols * rows);

  for (let iz = 0; iz < rows; iz += 1) {
    for (let ix = 0; ix < cols; ix += 1) {
      const index = iz * cols + ix;
      const x = lerp(-limit, limit, ix / nx);
      const z = lerp(-limit, limit, iz / nz);
      const edgeDistance = Math.min(x + limit, limit - x, z + limit, limit - z);
      const clearance = lerp(rimGap, interiorGap, smoothstep(0, rimBlend, edgeDistance));
      // Never rise above the terrain, and never drop below the underside cap.
      const topY = Math.max(baseY, terrainHeight(x, z) - clearance);
      gridX[index] = x;
      gridZ[index] = z;
      gridY[index] = topY;
      positions.push(x, topY, z);
      uvs.push(x, z);
      const grain = fbm2(x * 8.4 + 2.7, z * 8.4 + 5.1, 2);
      const shade = clamp(0.84 + (grain - 0.5) * 0.24 + (topY - baseY) * 0.08, 0.66, 1.02);
      colors.push(shade, shade * 0.985, shade * 0.95);
    }
  }

  for (let iz = 0; iz < nz; iz += 1) {
    for (let ix = 0; ix < nx; ix += 1) {
      const a = iz * cols + ix;
      const b = a + 1;
      const c = a + cols;
      const d = c + 1;
      indices.push(a, c, b, b, c, d);
    }
  }

  // Underside: one flat quad just above the seabed plate. The continuous side
  // walls below join every perimeter roof vertex to this base.
  const bottomStart = positions.length / 3;
  for (const [x, z] of [[-limit, -limit], [limit, -limit], [-limit, limit], [limit, limit]]) {
    positions.push(x, baseY, z);
    uvs.push(x, z);
    colors.push(0.6, 0.585, 0.56);
  }
  // Both triangles look downwards, out of the solid.
  indices.push(bottomStart, bottomStart + 1, bottomStart + 2, bottomStart + 1, bottomStart + 3, bottomStart + 2);

  // One counter-clockwise lap around the grid gives every bank a vertical
  // wall down to the base. For a CCW ring, (top, base, nextTop) winds outward
  // (down × tangent), and is front-facing from outside for FrontSide.
  // Corners are deliberately duplicated so each face keeps a clean outward
  // normal and unbroken texture run.
  const ring = [];
  for (let ix = 0; ix < nx; ix += 1) ring.push(nz * cols + ix);
  for (let iz = nz; iz >= 1; iz -= 1) ring.push(iz * cols + nx);
  for (let ix = nx; ix >= 1; ix -= 1) ring.push(ix);
  for (let iz = 0; iz < nz; iz += 1) ring.push(iz * cols);

  const sideShade = (x, y, z) => {
    const depth = clamp((y - baseY) / 0.95, 0, 1);
    const grain = fbm2(x * 7.2 + 4.1, z * 7.2 + 1.9, 2);
    const strata = Math.sin((y - baseY) * 18 + grain * 5.6) * 0.034;
    return clamp(0.72 + depth * 0.16 + (grain - 0.5) * 0.24 + strata, 0.6, 0.98);
  };
  let run = 0;
  for (let k = 0; k < ring.length; k += 1) {
    const i0 = ring[k];
    const i1 = ring[(k + 1) % ring.length];
    const ax = gridX[i0];
    const az = gridZ[i0];
    const ay = gridY[i0];
    const bx = gridX[i1];
    const bz = gridZ[i1];
    const by = gridY[i1];
    const length = Math.hypot(bx - ax, bz - az);
    const aTop = positions.length / 3;
    const shadeA = sideShade(ax, ay, az);
    positions.push(ax, ay, az);
    uvs.push(run, ay - baseY);
    colors.push(shadeA, shadeA * 0.985, shadeA * 0.95);
    const bTop = positions.length / 3;
    const shadeB = sideShade(bx, by, bz);
    positions.push(bx, by, bz);
    uvs.push(run + length, by - baseY);
    colors.push(shadeB, shadeB * 0.985, shadeB * 0.95);
    const aBase = positions.length / 3;
    const baseShadeA = sideShade(ax, baseY, az);
    positions.push(ax, baseY, az);
    uvs.push(run, 0);
    colors.push(baseShadeA, baseShadeA * 0.985, baseShadeA * 0.95);
    const bBase = positions.length / 3;
    const baseShadeB = sideShade(bx, baseY, bz);
    positions.push(bx, baseY, bz);
    uvs.push(run + length, 0);
    colors.push(baseShadeB, baseShadeB * 0.985, baseShadeB * 0.95);
    indices.push(aTop, aBase, bTop, bTop, aBase, bBase);
    run += length;
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  geometry.computeBoundingSphere();
  const soilMaterial = new THREE.MeshStandardMaterial({
    map: texturesSoilMap,
    vertexColors: true,
    roughness: 0.98,
    metalness: 0,
    // Intentionally single-sided: the walls above are wound outwards, so this
    // exercises real back-face culling instead of masking inverted geometry.
    side: THREE.FrontSide,
  });
  soilMaterial.name = 'packed loam';
  const soil = new THREE.Mesh(geometry, soilMaterial);
  soil.name = '岛屿实心土芯';
  soil.receiveShadow = true;
  soil.castShadow = false;
  group.add(soil);
}

function buildSeabed(group, materials, rng) {
  const floor = new THREE.Mesh(
    new THREE.PlaneGeometry(GLASS_HALF * 2, GLASS_HALF * 2),
    new THREE.MeshStandardMaterial({ color: 0x184451, roughness: 0.95 }),
  );
  floor.rotation.x = -Math.PI / 2;
  floor.position.y = 0.004;
  floor.name = '水底暗面';
  group.add(floor);

  // Small, angular fragments in a few submerged shoals. The old bed was a
  // uniform carpet of smooth, oversized cobbles; these sit in clusters beside
  // the shore instead, at a scale that stays subordinate to the boats.
  const clusters = [
    { x: -1.48, z: 1.18, radius: 0.24, count: 5 },
    { x: -0.88, z: 1.72, radius: 0.22, count: 4 },
    { x: -1.82, z: 0.62, radius: 0.16, count: 3 },
    { x: -0.46, z: 1.05, radius: 0.15, count: 3 },
    { x: 0.98, z: 1.55, radius: 0.18, count: 4 },
    { x: 1.43, z: 1.95, radius: 0.15, count: 3 },
    { x: 1.0, z: 1.95, radius: 0.16, count: 3 },
    { x: -1.25, z: 0.88, radius: 0.18, count: 3 },
  ];
  const picks = [materials.pebbleDark, materials.pebbleDark, materials.pebbleTeal, materials.pebbleTeal, materials.pebbleGreen, materials.pebbleSand];
  // Reuse the chipped rock prototype so the submerged shoals share the crisp
  // faceted language of the dry outcrops without adding another shader or mesh.
  const geometry = rockPrototypes().chip;
  const buckets = new Map();
  const matrix = new THREE.Matrix4();
  const quaternion = new THREE.Quaternion();
  const euler = new THREE.Euler();
  const position = new THREE.Vector3();
  const scale = new THREE.Vector3();

  clusters.forEach((cluster, clusterIndex) => {
    for (let i = 0; i < cluster.count; i += 1) {
      const angle = rng.range(0, TAU);
      const distance = Math.sqrt(rng()) * cluster.radius;
      const x = clamp(cluster.x + Math.cos(angle) * distance, -2.03, 2.03);
      const z = clamp(cluster.z + Math.sin(angle) * distance, -0.55, 2.03);
      // Leave the middle of each finger pier and the main walkway clear.
      if (z > 0.98 && z < 1.33 && ((x > -0.24 && x < 0.12) || (x > -0.72 && x < -0.34))) continue;
      const floorY = terrainHeight(x, z);
      if (floorY > WATER_Y - 0.06) continue;
      const r = rng.range(0.014, 0.034) * (clusterIndex < 4 && i === 0 ? 1.28 : 1);
      const sy = r * rng.range(0.36, 0.56);
      position.set(x, floorY + sy * 0.3, z);
      euler.set(rng.range(-0.3, 0.3), rng.range(0, TAU), rng.range(-0.28, 0.28));
      quaternion.setFromEuler(euler);
      scale.set(r * rng.range(0.86, 1.32), sy, r * rng.range(0.78, 1.12));
      matrix.compose(position, quaternion, scale);
      const material = rng.pick(picks);
      if (!buckets.has(material)) buckets.set(material, []);
      buckets.get(material).push(matrix.clone());
    }
  });

  const fragments = new THREE.Group();
  fragments.name = 'inspect:water-fragments';
  fragments.userData.inspectableId = 'water-fragments';
  fragments.userData.inspectableLabel = inspectLabel('water-fragments');
  group.add(fragments);

  buckets.forEach((matrices, material) => {
    const mesh = new THREE.InstancedMesh(geometry, material, matrices.length);
    matrices.forEach((m, index) => mesh.setMatrixAt(index, m));
    mesh.instanceMatrix.needsUpdate = true;
    mesh.castShadow = false;
    mesh.receiveShadow = true;
    mesh.name = `水下碎岩-${material.name}`;
    fragments.add(mesh);
  });
}

function hashSeed(...values) {
  let h = 2166136261 >>> 0;
  for (const value of values) {
    let x = Math.imul((Number(value) | 0) ^ 0x9e3779b9, 0x85ebca6b);
    x ^= x >>> 13;
    x = Math.imul(x, 0xc2b2ae35);
    x ^= x >>> 16;
    h = Math.imul(h ^ (x >>> 0), 16777619) >>> 0;
  }
  return h >>> 0;
}

function pushTriangle(positions, uvs, a, b, c, withUv) {
  positions.push(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]);
  if (!withUv) return;
  const ux = b[0] - a[0];
  const uy = b[1] - a[1];
  const uz = b[2] - a[2];
  const vx = c[0] - a[0];
  const vy = c[1] - a[1];
  const vz = c[2] - a[2];
  const nx = Math.abs(uy * vz - uz * vy);
  const ny = Math.abs(uz * vx - ux * vz);
  const nz = Math.abs(ux * vy - uy * vx);
  const s = 0.56;
  const uv = (p) => {
    if (ny >= nx && ny >= nz) return [(p[0] * s) + 0.5, (p[2] * s) + 0.5];
    if (nx >= nz) return [(p[2] * s) + 0.5, (p[1] * s) + 0.5];
    return [(p[0] * s) + 0.5, (p[1] * s) + 0.5];
  };
  for (const p of [a, b, c]) uvs.push(...uv(p));
}

function finishFlatGeometry(positions, uvs = null) {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  if (uvs) geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geometry.computeVertexNormals();
  geometry.computeBoundingSphere();
  return geometry;
}

// A ring-built solid with deliberately uneven rings. Sharp ledges appear where
// an upper ring steps inward or slides sideways; the flat per-face normals make
// every chip and cleavage plane read clearly even under the studio softbox.
function ringPoints(n, spec) {
  const {
    y = 0, rx = 1, rz = rx, cx = 0, cz = 0, phase = 0,
    profile = null, yJitter = null, tiltX = 0, tiltZ = 0,
  } = spec;
  const points = [];
  for (let i = 0; i < n; i += 1) {
    const angle = phase + (i / n) * TAU;
    const radial = profile ? profile[i % profile.length] : 1;
    const x = cx + Math.cos(angle) * rx * radial;
    const z = cz + Math.sin(angle) * rz * radial;
    const yy = y + (x - cx) * tiltX + (z - cz) * tiltZ + (yJitter ? yJitter[i % yJitter.length] : 0);
    points.push([x, yy, z]);
  }
  return points;
}

function ringSolidGeometry(ringSpecs, topCenter = null, bottomCenter = null, options = {}) {
  const { uvs = false, capTop = true, capBottom = true } = options;
  const n = ringSpecs[0].n;
  const rings = ringSpecs.map((spec) => ringPoints(n, spec));
  const positions = [];
  const coords = uvs ? [] : null;
  const face = (a, b, c) => pushTriangle(positions, coords, a, b, c, uvs);
  for (let r = 0; r < rings.length - 1; r += 1) {
    for (let i = 0; i < n; i += 1) {
      const next = (i + 1) % n;
      const l = rings[r][i];
      const ln = rings[r][next];
      const u = rings[r + 1][i];
      const un = rings[r + 1][next];
      face(l, u, ln);
      face(ln, u, un);
    }
  }
  if (topCenter && capTop) {
    const top = rings[rings.length - 1];
    for (let i = 0; i < n; i += 1) face(topCenter, top[(i + 1) % n], top[i]);
  }
  if (bottomCenter && capBottom) {
    const bottom = rings[0];
    for (let i = 0; i < n; i += 1) face(bottomCenter, bottom[i], bottom[(i + 1) % n]);
  }
  return finishFlatGeometry(positions, coords);
}

function mergeFlatGeometries(parts) {
  const positions = [];
  const uvs = [];
  for (const geometry of parts) {
    positions.push(...geometry.attributes.position.array);
    if (geometry.attributes.uv) uvs.push(...geometry.attributes.uv.array);
    geometry.dispose();
  }
  return finishFlatGeometry(positions, uvs.length ? uvs : null);
}

// Six broken silhouettes: a stepped mesa, a sheared slab, a split buttress,
// stacked strata, a long ridge shard and a chamfered block. All are modelled
// bottom-at-zero with radii near one, so existing rock placements keep their
// footprint while `embed` below roots them at the old height.
function createRockPrototypes() {
  const bottom = [0, -0.008, 0];
  const mesa = ringSolidGeometry([
    { n: 8, y: 0, rx: 1.0, rz: 0.86, cx: 0.02, cz: -0.02, phase: 0.10, tiltX: -0.05, profile: [1.02, 0.86, 0.98, 0.83, 1.05, 0.90, 0.88, 1.03] },
    { n: 8, y: 0.36, rx: 1.05, rz: 0.92, cx: 0, cz: -0.03, phase: 0.05, profile: [1.04, 0.90, 0.94, 0.84, 1.07, 0.92, 0.87, 1.0], yJitter: [0.02, -0.03, 0.02, -0.02, 0.03, -0.02, 0.01, -0.02] },
    { n: 8, y: 0.52, rx: 0.85, rz: 0.75, cx: -0.09, cz: 0.04, phase: 0.18, profile: [1.03, 0.82, 0.98, 0.90, 0.96, 0.85, 0.96, 0.92], yJitter: [0, -0.02, 0.02, 0, 0.02, -0.02, 0, 0.01] },
    { n: 8, y: 0.84, rx: 0.72, rz: 0.62, cx: -0.16, cz: 0.07, phase: 0.28, tiltX: 0.11, tiltZ: 0.07, profile: [1.04, 0.86, 0.95, 0.82, 1.05, 0.88, 0.92, 0.96] },
    { n: 8, y: 1.06, rx: 0.38, rz: 0.31, cx: -0.19, cz: 0.08, phase: 0.38, profile: [1.03, 0.88, 0.98, 0.9, 1.02, 0.86, 0.95, 0.9], yJitter: [0.03, -0.02, 0.01, -0.03, 0.03, -0.01, 0, -0.02] },
  ], [-0.21, 1.24, 0.10], bottom, { uvs: true });

  const slab = ringSolidGeometry([
    { n: 7, y: 0, rx: 1.06, rz: 0.78, phase: 0.08, tiltX: -0.06, tiltZ: 0.04, profile: [1.05, 0.82, 1.0, 0.9, 1.05, 0.86, 0.94] },
    { n: 7, y: 0.34, rx: 1.12, rz: 0.82, cx: 0.03, cz: 0.02, phase: 0.12, tiltX: -0.14, tiltZ: 0.06, profile: [1.04, 0.8, 0.96, 0.86, 1.04, 0.88, 0.9], yJitter: [0.02, -0.02, 0.02, -0.01, 0, 0.02, -0.02] },
    { n: 7, y: 0.70, rx: 0.98, rz: 0.66, cx: 0.02, cz: 0.01, phase: 0.18, tiltX: -0.23, tiltZ: 0.09, profile: [1.08, 0.82, 0.92, 0.83, 1.03, 0.84, 0.94] },
    { n: 7, y: 1.0, rx: 0.74, rz: 0.44, cx: -0.01, cz: 0, phase: 0.22, tiltX: -0.30, tiltZ: 0.11, profile: [1.1, 0.86, 0.88, 0.9, 1.04, 0.84, 0.9], yJitter: [0.02, -0.02, 0.02, -0.02, 0.02, -0.01, 0.01] },
    { n: 7, y: 1.15, rx: 0.46, rz: 0.23, cx: -0.06, cz: 0.02, phase: 0.30, tiltX: -0.24, tiltZ: 0.08, profile: [1.08, 0.88, 0.9, 0.94, 1.02, 0.88, 0.92] },
  ], [-0.10, 1.27, 0.02], bottom, { uvs: true });

  const splitA = ringSolidGeometry([
    { n: 7, y: 0, rx: 0.72, rz: 0.68, cx: -0.26, cz: -0.04, phase: 0.06, profile: [1.05, 0.82, 1.0, 0.86, 1.04, 0.88, 0.92] },
    { n: 7, y: 0.34, rx: 0.77, rz: 0.70, cx: -0.28, cz: -0.03, phase: 0.10, profile: [1.04, 0.84, 0.96, 0.86, 1.02, 0.86, 0.9], yJitter: [0.02, -0.02, 0.02, -0.01, 0.01, -0.02, 0.01] },
    { n: 7, y: 0.78, rx: 0.62, rz: 0.56, cx: -0.30, cz: 0, phase: 0.16, profile: [1.06, 0.86, 0.94, 0.86, 1.03, 0.86, 0.92] },
    { n: 7, y: 1.05, rx: 0.36, rz: 0.33, cx: -0.31, cz: 0.03, phase: 0.22, profile: [1.04, 0.88, 0.94, 0.86, 1.02, 0.88, 0.9] },
  ], [-0.32, 1.23, 0.04], [-0.25, -0.008, -0.03], { uvs: true });
  const splitB = ringSolidGeometry([
    { n: 6, y: 0, rx: 0.63, rz: 0.56, cx: 0.35, cz: 0.17, phase: 0.12, profile: [1.05, 0.84, 1.02, 0.84, 1.04, 0.86] },
    { n: 6, y: 0.28, rx: 0.66, rz: 0.58, cx: 0.37, cz: 0.18, phase: 0.16, profile: [1.04, 0.86, 0.98, 0.86, 1.02, 0.86] },
    { n: 6, y: 0.72, rx: 0.44, rz: 0.40, cx: 0.38, cz: 0.20, phase: 0.20, profile: [1.05, 0.86, 0.95, 0.86, 1.02, 0.88] },
  ], [0.40, 0.99, 0.20], [0.35, -0.008, 0.17], { uvs: true });
  const split = mergeFlatGeometries([splitA, splitB]);

  const strata = ringSolidGeometry([
    { n: 7, y: 0, rx: 1.02, rz: 0.84, phase: 0.04, profile: [1.04, 0.82, 1.0, 0.88, 1.05, 0.86, 0.92] },
    { n: 7, y: 0.28, rx: 1.08, rz: 0.90, cx: 0.04, cz: 0.02, phase: 0.08, profile: [1.03, 0.86, 0.96, 0.86, 1.04, 0.88, 0.9] },
    { n: 7, y: 0.36, rx: 0.86, rz: 0.72, cx: -0.03, cz: 0.03, phase: 0.16, profile: [1.02, 0.84, 1.02, 0.86, 1.0, 0.88, 0.9] },
    { n: 7, y: 0.64, rx: 0.94, rz: 0.76, cx: -0.08, cz: 0, phase: 0.22, profile: [1.05, 0.84, 0.94, 0.86, 1.04, 0.86, 0.9] },
    { n: 7, y: 0.72, rx: 0.67, rz: 0.55, cx: -0.03, cz: -0.02, phase: 0.30, profile: [1.03, 0.86, 0.96, 0.86, 1.02, 0.88, 0.92] },
    { n: 7, y: 0.98, rx: 0.73, rz: 0.55, cx: 0.03, cz: -0.04, phase: 0.36, profile: [1.05, 0.85, 0.95, 0.86, 1.03, 0.87, 0.9] },
  ], [0.11, 1.21, -0.05], bottom, { uvs: true });

  const ridgeA = ringSolidGeometry([
    { n: 7, y: 0, rx: 0.80, rz: 0.93, phase: 0.05, tiltZ: -0.06, profile: [1.05, 0.8, 0.94, 0.86, 1.04, 0.9, 0.86] },
    { n: 7, y: 0.42, rx: 0.86, rz: 0.84, cx: 0.04, cz: -0.04, phase: 0.10, tiltZ: -0.10, profile: [1.04, 0.82, 0.96, 0.86, 1.02, 0.88, 0.9] },
    { n: 7, y: 0.86, rx: 0.62, rz: 0.56, cx: 0.10, cz: 0.02, phase: 0.18, tiltZ: -0.10, profile: [1.04, 0.86, 0.94, 0.86, 1.03, 0.88, 0.9] },
    { n: 7, y: 1.14, rx: 0.34, rz: 0.26, cx: 0.20, cz: 0.08, phase: 0.26, profile: [1.05, 0.86, 0.94, 0.86, 1.02, 0.88, 0.9] },
  ], [0.30, 1.33, -0.04], [-0.03, -0.008, -0.04], { uvs: true });
  const ridgeB = ringSolidGeometry([
    { n: 5, y: 0, rx: 0.32, rz: 0.50, cx: -0.43, cz: 0.25, phase: 0.28, profile: [1.05, 0.86, 1.02, 0.84, 0.94] },
    { n: 5, y: 0.50, rx: 0.22, rz: 0.32, cx: -0.45, cz: 0.22, phase: 0.34 },
  ], [-0.48, 0.84, 0.18], [-0.43, -0.008, 0.25], { uvs: true });
  const ridge = mergeFlatGeometries([ridgeA, ridgeB]);

  const bevel = ringSolidGeometry([
    { n: 8, y: 0, rx: 0.90, rz: 0.96, phase: 0.02, profile: [1.04, 0.82, 1.02, 0.86, 1.0, 0.88, 0.96, 0.9] },
    { n: 8, y: 0.34, rx: 1.02, rz: 0.98, phase: 0.05, profile: [1.02, 0.88, 0.98, 0.9, 1.04, 0.9, 0.94, 0.92] },
    { n: 8, y: 0.92, rx: 0.92, rz: 0.84, phase: 0.08, profile: [1.05, 0.86, 0.96, 0.86, 1.04, 0.9, 0.9, 0.94] },
    { n: 8, y: 1.10, rx: 0.68, rz: 0.58, cx: 0.04, cz: 0, phase: 0.16, profile: [1.06, 0.86, 0.94, 0.86, 1.0, 0.86, 0.96, 0.92], yJitter: [0.02, -0.02, 0.01, -0.02, 0.02, -0.01, 0.01, -0.02] },
    { n: 8, y: 1.22, rx: 0.40, rz: 0.34, cx: 0.08, cz: -0.02, phase: 0.20, profile: [1.03, 0.9, 0.95, 0.88, 1.02, 0.9, 0.94, 0.88] },
  ], [0.10, 1.32, -0.02], bottom, { uvs: true });

  const chip = ringSolidGeometry([
    { n: 5, y: 0, rx: 1.0, rz: 0.84, phase: 0.06, profile: [1.04, 0.84, 1.0, 0.86, 0.92] },
    { n: 5, y: 0.46, rx: 1.06, rz: 0.78, cx: 0.04, cz: 0, phase: 0.12, profile: [1.02, 0.88, 0.94, 0.88, 0.96] },
    { n: 5, y: 0.78, rx: 0.60, rz: 0.44, cx: -0.06, cz: 0.04, phase: 0.20 },
  ], [-0.02, 1.04, 0.02], bottom, { uvs: true });

  const lichen = ringSolidGeometry([
    { n: 7, y: 0, rx: 1.0, rz: 0.84, phase: 0.10, profile: [1.05, 0.82, 0.98, 0.88, 1.04, 0.86, 0.92] },
    { n: 7, y: 0.62, rx: 0.72, rz: 0.58, cx: 0.04, cz: -0.02, phase: 0.26, profile: [1.03, 0.86, 0.96, 0.88, 1.0, 0.84, 0.94] },
  ], [0.05, 0.94, 0.02], null, { uvs: false });

  return { mesa, slab, split, strata, ridge, bevel, chip, lichen };
}

let rockPrototypeCache = null;
function rockPrototypes() {
  if (!rockPrototypeCache) rockPrototypeCache = createRockPrototypes();
  return rockPrototypeCache;
}

const rockSurfaceRay = new THREE.Raycaster();
const rockSurfaceOrigin = new THREE.Vector3();
const rockSurfaceDirection = new THREE.Vector3(0, -1, 0);
const rockSurfaceMeshes = new WeakMap();
const rockSurfaceUp = new THREE.Vector3(0, 1, 0);

function rockSurfaceAt(geometry, x, z) {
  let entry = rockSurfaceMeshes.get(geometry);
  if (!entry) {
    const material = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide });
    entry = new THREE.Mesh(geometry, material);
    entry.updateMatrixWorld(true);
    rockSurfaceMeshes.set(geometry, entry);
  }
  rockSurfaceOrigin.set(x, 4, z);
  rockSurfaceRay.set(rockSurfaceOrigin, rockSurfaceDirection);
  const hit = rockSurfaceRay.intersectObject(entry, false)[0];
  if (!hit) return { y: 0.7, normal: rockSurfaceUp.clone() };
  return { y: hit.point.y, normal: hit.face?.normal ? hit.face.normal.clone() : rockSurfaceUp.clone() };
}

function addRock(batch, rng, source, x, z, size, material, materials, options = {}) {
  const y = options.y ?? terrainHeight(x, z);
  // Keep the original draw order here: placements in later groups rely on the
  // same seeded stream. Only the shape and the local detail layer change.
  const flatten = options.flatten ?? rng.range(0.58, 0.94);
  const sx = size * rng.range(0.82, 1.2);
  const sz = size * rng.range(0.78, 1.16);
  const sy = size * flatten;
  const tiltX = rng.range(-0.22, 0.22);
  const rotY = rng.range(0, TAU);
  const tiltZ = rng.range(-0.2, 0.2);
  const embed = options.embed ?? Math.max(0.09, (options.sink ?? 0.18) * 0.8);
  const tiltDrop = (Math.abs(Math.sin(tiltX)) * sz + Math.abs(Math.sin(tiltZ)) * sx) * 0.72;
  // Collect the lowest ground sample under the footprint so an outcrop on a
  // slope tucks into the downhill side as well as the uphill side.
  let baseGround = y;
  const cosY = Math.cos(rotY);
  const sinY = Math.sin(rotY);
  for (let k = 0; k < 8; k += 1) {
    const a = (k / 8) * TAU;
    const lx = Math.cos(a) * sx * 0.92;
    const lz = Math.sin(a) * sz * 0.88;
    baseGround = Math.min(baseGround, terrainHeight(x + lx * cosY + lz * sinY, z - lx * sinY + lz * cosY));
  }
  const originY = baseGround - sy * embed - tiltDrop;
  const groundLocal = embed + tiltDrop / sy;
  const detailRng = makeRng(hashSeed(
    Math.round(x * 10007), Math.round(z * 10007), Math.round(size * 100003), options.salt ?? 0,
  ));
  const prototype = source.geometry ? source : { geometry: source };
  const looseChips = [];

  batch.withTransform({ position: [x, originY, z], rotation: [tiltX, rotY, tiltZ], scale: [sx, sy, sz] }, () => {
    batch.add(prototype.geometry, material, {});
    if (options.accessories === false || size < 0.034) return;
    const pale = material === materials.stoneLight ? materials.stoneMid : materials.stoneLight;
    const darker = material === materials.stoneDark ? materials.stoneMid : materials.stoneDark;
    const chipSource = prototype.geometry === rockPrototypes().chip ? prototype : rockPrototypes().chip;

    // Loose fragments hug the foot of the parent boulder. Their roots share
    // the parent's buried local base, so they cannot hover on a slope.
    const chipCount = detailRng() < 0.38 ? 2 : 1;
    for (let c = 0; c < chipCount; c += 1) {
      const angle = detailRng.range(0, TAU);
      const radius = c === 0 ? detailRng.range(0.76, 1.0) : detailRng.range(0.6, 0.86);
      const chipScale = c === 0 ? detailRng.range(0.25, 0.40) : detailRng.range(0.17, 0.28);
      const chipMaterial = detailRng() < 0.55 ? pale : darker;
      looseChips.push({
        angle, radius, chipScale, chipMaterial,
        turn: detailRng.range(0, TAU),
        leanX: detailRng.range(-0.18, 0.18),
        leanZ: detailRng.range(-0.16, 0.16),
        stretchX: detailRng.range(0.9, 1.3),
        stretchY: detailRng.range(0.72, 1.0),
        stretchZ: detailRng.range(0.78, 1.1),
      });
    }

    // A pale mineral slab breaks through one flank on a little over a third of
    // the boulders. It sits mainly inside the parent, so the silhouette stays
    // compact while the material layering becomes legible up close.
    if (detailRng() < 0.38) {
      const angle = detailRng.range(0, TAU);
      const reach = detailRng.range(0.56, 0.72);
      const slabMaterial = material === materials.stoneDark ? materials.stoneMid : pale;
      batch.add(rockPrototypes().slab, slabMaterial, {
        position: [Math.cos(angle) * reach, groundLocal - 0.10, Math.sin(angle) * reach * 0.86],
        rotation: [detailRng.range(-0.12, 0.12), -angle + detailRng.range(-0.35, 0.35), detailRng.range(-0.14, 0.14)],
        scale: [detailRng.range(0.32, 0.43), detailRng.range(0.36, 0.49), detailRng.range(0.18, 0.25)],
      });
    }

    // Lichen pads follow the sampled top plane instead of hovering above it.
    if (detailRng() < 0.42) {
      const lx = detailRng.range(-0.36, 0.36);
      const lz = detailRng.range(-0.28, 0.28);
      const sample = rockSurfaceAt(prototype.geometry, lx, lz);
      if (sample.y > groundLocal + 0.22) {
        const patchR = detailRng.range(0.16, 0.29);
        const patchH = detailRng.range(0.10, 0.17);
        const normal = sample.normal.clone().multiplyScalar(0.72).addScaledVector(rockSurfaceUp, 0.28).normalize();
        const quaternion = new THREE.Quaternion().setFromUnitVectors(rockSurfaceUp, normal);
        quaternion.multiply(new THREE.Quaternion().setFromAxisAngle(rockSurfaceUp, detailRng.range(0, TAU)));
        const localMatrix = new THREE.Matrix4().compose(
          new THREE.Vector3(lx, sample.y - 0.018, lz),
          quaternion,
          new THREE.Vector3(patchR, patchH, patchR * detailRng.range(0.62, 0.82)),
        );
        const lichenPick = detailRng();
        const lichenMaterial = lichenPick < 0.45 ? materials.mossLight : lichenPick < 0.77 ? materials.mossDark : materials.shrub;
        batch.addWithMatrix(rockPrototypes().lichen, lichenMaterial, localMatrix);
      }
    }
  });

  // Fragments live in world space so their own ground sample (rather than the
  // parent's tilted plane) determines where each little stone meets the earth.
  for (const chip of looseChips) {
    const localX = Math.cos(chip.angle) * chip.radius * 0.9;
    const localZ = Math.sin(chip.angle) * chip.radius * 0.78;
    const wx = x + (localX * sx * cosY) + (localZ * sz * sinY);
    const wz = z - (localX * sx * sinY) + (localZ * sz * cosY);
    const wsx = chip.chipScale * chip.stretchX * sx;
    const wsy = chip.chipScale * chip.stretchY * sy;
    const wsz = chip.chipScale * chip.stretchZ * sz;
    const chipDrop = Math.abs(Math.sin(chip.leanX)) * wsz * 0.8 + Math.abs(Math.sin(chip.leanZ)) * wsx * 0.82;
    batch.add(rockPrototypes().chip, chip.chipMaterial, {
      position: [wx, terrainHeight(wx, wz) - 0.004 - chipDrop - 0.008 * wsy, wz],
      rotation: [chip.leanX, chip.turn, chip.leanZ],
      scale: [wsx, wsy, wsz],
    });
  }
}

function buildRocks(batch, materials, rng) {
  const rocks = rockPrototypes();
  const rockDodeca = { geometry: rocks.mesa };
  const rockDodecaDetailed = { geometry: rocks.strata };
  const rockIco = { geometry: rocks.chip };
  const rockSources = [
    rockDodeca, { geometry: rocks.slab }, rockDodecaDetailed,
    { geometry: rocks.split }, { geometry: rocks.ridge }, { geometry: rocks.bevel },
  ];
  const stoneMats = [materials.stoneMid, materials.stoneLight, materials.stoneDark];

  // 1. A sparse broken necklace of shoreline stones.
  batch.withScope('rocks-shore', () => {
    let placed = 0;
    for (let i = 0; i < 360 && placed < 26; i += 1) {
      const x = rng.range(-2.1, 2.1);
      const z = rng.range(-2.1, 2.1);
      const h = terrainHeight(x, z);
      if (h < WATER_Y - 0.045 || h > WATER_Y + 0.085) continue;
      if (inPlantFreeZone(x, z, 0.025)) continue;
      const size = rng.range(0.032, 0.082);
      addRock(batch, rng, rng.pick(rockSources), x, z, size, rng() < 0.55 ? materials.stoneDark : rng.pick(stoneMats), materials, {
        y: Math.min(h, WATER_Y - 0.012),
        sink: 0.17,
        flatten: rng.range(0.58, 0.94),
      });
      placed += 1;
    }
  });

  // 2. Outcrops along the three shelf lips of the lighthouse rise. Each ring
  // leaves an opening in front of the door, which also keeps the hero house
  // and its little garden clear. Gentle spacing (not a random field) makes the
  // earthworks read as layered rock terraces.
  const doorAngle = 0.78;
  const rings = [
    { d: 0.5, spread: 0.035, count: 12, gap: 0.42, size: [0.048, 0.088], gapToHouse: 0.07 },
    { d: 0.79, spread: 0.04, count: 18, gap: 0.35, size: [0.055, 0.1], gapToHouse: 0.07 },
    { d: 0.99, spread: 0.035, count: 16, gap: 0.32, size: [0.05, 0.098], gapToHouse: 0.06 },
  ];
  const terraceScopes = ['rocks-terrace-crown', 'rocks-terrace-mid', 'rocks-terrace-low'];
  rings.forEach((ring, ringIndex) => {
    batch.withScope(terraceScopes[ringIndex], () => {
      for (let i = 0; i < ring.count; i += 1) {
        const angle = ((i + 0.4) / ring.count) * TAU + rng.range(-0.1, 0.1);
        // Keep the door-facing stair as a clean cut between the terraces.
        if (Math.abs(Math.atan2(Math.sin(angle - doorAngle), Math.cos(angle - doorAngle))) < ring.gap) continue;
        const d = ring.d + rng.range(-ring.spread, ring.spread);
        const x = PEAK.x + Math.cos(angle) * d * 1.05;
        const z = PEAK.z + Math.sin(angle) * d * 0.96;
        if (Math.abs(x) > 2.08 || Math.abs(z) > 2.08 || inPlantFreeZone(x, z, ring.gapToHouse)) continue;
        const mat = ringIndex === 0
          ? (rng() < 0.62 ? materials.stoneLight : materials.stoneMid)
          : ringIndex === 1
            ? rng.pick(stoneMats)
            : (rng() < 0.56 ? materials.stoneMid : rng.pick([materials.stoneDark, materials.stoneLight]));
        addRock(batch, rng, rng.pick(rockSources), x, z, rng.range(...ring.size), mat, materials, {
          flatten: rng.range(0.55, 0.88),
          sink: rng.range(0.15, 0.22),
        });
      }
    });
  });

  // 3. A few pale foreground boulders, kept off the boat landing and out of
  // the deck footprint. The lawn and the heather can show between them.
  batch.withScope('rocks-foreground', () => {
    let placed = 0;
    for (let i = 0; i < 380 && placed < 22; i += 1) {
      const x = rng.range(1.05, 2.12);
      const z = rng.range(0.62, 2.1);
      if (inPlantFreeZone(x, z, 0.04)) continue;
      if (x > 1.18 && x < 2.13 && z > 0.96 && z < 2.04) continue;
      const h = terrainHeight(x, z);
      if (h < WATER_Y - 0.035 || h > 0.92) continue;
      const size = rng.range(0.045, 0.112);
      const mat = rng() < 0.42 ? materials.stoneMid : rng() < 0.68 ? materials.stoneLight : materials.stoneDark;
      addRock(batch, rng, rng.pick(rockSources), x, z, size, mat, materials, {
        y: h - 0.022,
        flatten: rng.range(0.56, 0.95),
        sink: 0.12,
      });
      placed += 1;
    }
  });

  // 4. A handful of chips at the wet edge, nowhere else.
  batch.withScope('rocks-wet-chips', () => {
    for (let i = 0; i < 190; i += 1) {
      const x = rng.range(-2.02, 2.02);
      const z = rng.range(-2.02, 2.02);
      const h = terrainHeight(x, z);
      if (h < WATER_Y - 0.018 || h > WATER_Y + 0.04 || inPlantFreeZone(x, z, 0.015)) continue;
      const size = rng.range(0.012, 0.03);
      addRock(batch, rng, rockIco, x, z, size, rng() < 0.65 ? materials.stoneDark : materials.stoneMid, materials, {
        y: Math.min(h, WATER_Y - 0.012),
        sink: 0.12,
        flatten: rng.range(0.5, 0.88),
        accessories: false,
      });
    }
  });
}

function flatFaceted(geometry) {
  const flat = geometry.index ? geometry.toNonIndexed() : geometry.clone();
  flat.computeVertexNormals();
  return flat;
}

const coneGeometry = new THREE.ConeGeometry(1, 1, 7, 1);
// Boughs and roots use a cone whose base sits at y=0 and apex at y=1; that
// makes orienting each shard along its own growth direction straightforward.
const pineBoughGeometry = new THREE.ConeGeometry(1, 1, 7, 1);
pineBoughGeometry.translate(0, 0.5, 0);
const pineSpireGeometry = new THREE.ConeGeometry(1, 1, 6, 1);
pineSpireGeometry.translate(0, 0.5, 0);
const trunkGeometry = flatFaceted(new THREE.CylinderGeometry(0.6, 1, 1, 7, 2));
const barkRingGeometry = flatFaceted(new THREE.CylinderGeometry(0.82, 1, 1, 7, 1, true));
const pineRootGeometry = flatFaceted(pineBoughGeometry);
const growthUp = new THREE.Vector3(0, 1, 0);
const scratchPosition = new THREE.Vector3();
const scratchDirection = new THREE.Vector3();
const scratchScale = new THREE.Vector3();
const scratchQuaternion = new THREE.Quaternion();
const scratchRoll = new THREE.Quaternion();
const scratchMatrix = new THREE.Matrix4();

function addOrientedPiece(batch, geometry, material, px, py, pz, dx, dy, dz, sx, sy, sz, roll = 0) {
  scratchPosition.set(px, py, pz);
  scratchDirection.set(dx, dy, dz).normalize();
  scratchQuaternion.setFromUnitVectors(growthUp, scratchDirection);
  if (roll) {
    scratchRoll.setFromAxisAngle(growthUp, roll);
    scratchQuaternion.multiply(scratchRoll);
  }
  scratchScale.set(sx, sy, sz);
  scratchMatrix.compose(scratchPosition, scratchQuaternion, scratchScale);
  batch.addWithMatrix(geometry, material, scratchMatrix);
}

function createPine(batch, materials, x, z, height, rng, baseY, scopeId) {
  const y = baseY ?? terrainHeight(x, z);
  const tiers = 5;
  // The old tree drew one whole-tree spin and five tier spins. Keep those six
  // draws so the moss / grass / heather placement stream is byte-for-byte the
  // same, then branch all new geometry from a private, position-seeded stream.
  const treeSpin = rng.range(0, TAU);
  const tierSpins = [];
  for (let i = 0; i < tiers; i += 1) tierSpins.push(rng.range(0, TAU));
  const detailRng = makeRng(hashSeed(
    Math.round(x * 10007), Math.round(z * 10007), Math.round(height * 100003), 3301,
  ));
  const sapling = height < 0.5;

  batch.withScope(scopeId, () => {
    batch.withTransform({ position: [x, y - 0.015, z], rotation: [0, treeSpin, 0] }, () => {
      // Tapered, faceted bole with raised annual rings. The rings are open
      // collars, so the silhouette gets small bark steps without a texture.
      const trunkRadius = height * (sapling ? 0.031 : 0.034);
      const trunkHeight = height * (sapling ? 0.60 : 0.65);
      batch.add(trunkGeometry, materials.trunk, {
        position: [0, height * 0.275, 0],
        scale: [trunkRadius, trunkHeight, trunkRadius],
      });
      const ringCount = sapling ? 2 : 3;
      for (let k = 0; k < ringCount; k += 1) {
        const ringY = height * (sapling
          ? 0.085 + k * 0.13
          : 0.065 + k * 0.105);
        const taper = clamp((ringY + trunkHeight * 0.05) / trunkHeight, 0, 1);
        const ringRadius = trunkRadius * (1 - 0.31 * taper) * (1.085 + detailRng.range(-0.02, 0.045));
        batch.add(barkRingGeometry, materials.trunk, {
          position: [0, ringY, 0],
          rotation: [0, detailRng.range(0, TAU), 0],
          scale: [ringRadius, height * detailRng.range(0.010, 0.015), ringRadius],
        });
      }

      // Flared root buttresses: each root is a short wedge leaning from the
      // bole down into the soil, buried a little at its outer foot.
      const rootCount = sapling ? 4 : 6;
      for (let r = 0; r < rootCount; r += 1) {
        const angle = (r / rootCount) * TAU + detailRng.range(-0.22, 0.22);
        const rootLen = height * (sapling ? 0.074 : 0.078) * detailRng.range(0.84, 1.12);
        const rootReach = height * (sapling ? 0.054 : 0.062) * detailRng.range(0.88, 1.1);
        const rootRadius = height * (sapling ? 0.021 : 0.026) * detailRng.range(0.84, 1.12);
        const tilt = detailRng.range(0.74, 0.96);
        const dx = -Math.cos(angle) * Math.sin(tilt);
        const dy = Math.cos(tilt);
        const dz = -Math.sin(angle) * Math.sin(tilt);
        addOrientedPiece(
          batch, pineRootGeometry, materials.trunk,
          Math.cos(angle) * rootReach, -height * detailRng.range(0.015, 0.025), Math.sin(angle) * rootReach,
          dx, dy, dz, rootRadius, rootLen, rootRadius * detailRng.range(0.78, 0.96),
          detailRng.range(0, TAU),
        );
      }

      // Five drooping, staggered tiers. Each tier is a whorl of long pointed
      // boughs with a second, shorter set of sunlit / shaded filler boughs in
      // the gaps. Shards overlap around the trunk so the crown is still one
      // compact Nordic silhouette, but its rim is now feathered and faceted.
      for (let i = 0; i < tiers; i += 1) {
        const radius = height * 0.235 * (1 - i * 0.17);
        const tierHeight = height * 0.31 * (1 - i * 0.075);
        const tierTop = height * (0.525 + i * 0.1134);
        const mainCount = sapling
          ? (i < 2 ? 5 : 4)
          : (i < 2 ? 6 : i < 4 ? 5 : 4);
        const fillCount = sapling ? 2 : i < 4 ? 3 : 2;
        const accentCount = sapling ? (i < 2 ? 2 : 1) : (i < 4 ? 3 : 1);
        const phase = tierSpins[i] + i * 0.57;

        const mainMaterial = (k) => {
          if (i === 0) return k % 3 === 1 ? materials.pineMid : materials.pineDark;
          if (i === 1) return k % 3 === 1 ? materials.pineDark : materials.pineMid;
          if (i === 2) return k % 3 === 1 ? materials.pineLight : k % 3 === 2 ? materials.pineDark : materials.pineMid;
          if (i === 3) return k % 3 === 1 ? materials.pineMid : materials.pineLight;
          return k % 2 === 0 ? materials.pineLight : materials.pineMid;
        };
        const fillMaterial = i === 0 ? materials.pineDark
          : i === 1 ? materials.pineDark
            : i === 2 ? materials.pineDark
              : i === 3 ? materials.pineMid : materials.pineLight;

        const addBough = (angle, attachR, attachY, reach, drop, baseR, mat, lean) => {
          const dx = (reach - attachR) * Math.cos(angle);
          const dz = (reach - attachR) * Math.sin(angle);
          const length = Math.hypot(dx, drop, dz) * lean;
          addOrientedPiece(
            batch, pineBoughGeometry, mat,
            Math.cos(angle) * attachR, attachY, Math.sin(angle) * attachR,
            dx, -drop, dz, baseR, length, baseR * detailRng.range(0.78, 0.94),
            detailRng.range(0, TAU),
          );
        };

        for (let k = 0; k < mainCount; k += 1) {
          const angle = phase + (k / mainCount) * TAU + detailRng.range(-0.065, 0.065);
          const reach = radius * detailRng.range(0.94, 1.035);
          const attachR = radius * detailRng.range(0.085, 0.125);
          const attachY = tierTop - tierHeight * (detailRng.range(0.065, 0.12) + (i === 4 ? 0.1 : 0));
          const drop = tierHeight * detailRng.range(0.65, 0.79);
          const baseR = radius * detailRng.range(0.39, 0.47) * (sapling ? 0.95 : 1);
          addBough(angle, attachR, attachY, reach, drop, baseR, mainMaterial(k), detailRng.range(0.985, 1.02));
        }
        for (let f = 0; f < fillCount; f += 1) {
          const angle = phase + ((f + 0.5) / fillCount) * TAU + detailRng.range(-0.1, 0.1);
          const reach = radius * detailRng.range(0.70, 0.85);
          const attachR = radius * detailRng.range(0.06, 0.095);
          const attachY = tierTop - tierHeight * (detailRng.range(0.018, 0.06) + (i === 4 ? 0.07 : 0));
          const drop = tierHeight * detailRng.range(0.52, 0.65);
          const baseR = radius * detailRng.range(0.25, 0.33);
          addBough(angle, attachR, attachY, reach, drop, baseR, fillMaterial, detailRng.range(0.97, 1.01));
        }
        // A third, short set of tips sits just under the sunlit upper skirt.
        // It adds the many-pointed feathering without widening the crown.
        for (let a = 0; a < accentCount; a += 1) {
          const angle = phase + detailRng.range(0, TAU);
          const reach = radius * detailRng.range(0.86, 0.96);
          const attachR = radius * detailRng.range(0.055, 0.095);
          const attachY = tierTop - tierHeight * detailRng.range(0.028, 0.08);
          const drop = tierHeight * detailRng.range(0.42, 0.56);
          const baseR = radius * detailRng.range(0.13, 0.18);
          const accentMat = i < 2 ? materials.pineDark : i === 2 ? materials.pineMid : i === 3 ? materials.pineMid : materials.pineLight;
          addBough(angle, attachR, attachY, reach, drop, baseR, accentMat, detailRng.range(0.98, 1.02));
        }
        // Two small lower "skirt" tips break the otherwise even tier rhythm
        // and give the bottom whorl a little downward sag.
        if (!sapling || i === 0) {
          for (let s = 0; s < 2; s += 1) {
            const angle = phase + detailRng.range(0, TAU);
            addBough(
              angle,
              radius * detailRng.range(0.12, 0.18),
              tierTop - tierHeight * detailRng.range(0.14, 0.21),
              radius * detailRng.range(0.94, 1.03),
              tierHeight * detailRng.range(0.78, 0.9),
              radius * detailRng.range(0.28, 0.35),
              i < 2 ? materials.pineDark : materials.pineMid,
              detailRng.range(0.98, 1.02),
            );
          }
        }
      }

      // A slim sunlit leader finishes the silhouette at the original height.
      const spireHeight = height * (sapling ? 0.175 : 0.2);
      batch.add(pineSpireGeometry, materials.pineLight, {
        position: [0, height * (sapling ? 0.984 : 0.984) - spireHeight, 0],
        rotation: [0, detailRng.range(0, TAU), 0],
        scale: [height * (sapling ? 0.052 : 0.06), spireHeight, height * (sapling ? 0.052 : 0.06)],
      });
    });
  });
}

// A slim, pointed grass blade built from two tapering diamond sections and a
// single tip. The spine bends gently through both nodes, so it curves out of
// the tuft instead of hinging like a paper strip. Twenty triangles keep it
// closed on every side for the front-face-culled standard materials.
function createGrassBladeGeometry({ bend = 0.12, tipBend = 0.32, width = 0.1, thick = 0.06 }) {
  const positions = [];
  const ring = (x, y, halfWidth, halfThick) => [
    [x - halfWidth, y, 0],
    [x, y, halfThick],
    [x + halfWidth, y, 0],
    [x, y, -halfThick],
  ];
  const base = ring(0, 0, width, thick);
  const lower = ring(bend * 0.25, 0.32, width * 0.78, thick * 0.62);
  const upper = ring(bend * 0.88, 0.66, width * 0.43, thick * 0.34);
  const tip = [tipBend, 0.985, 0];
  const face = (a, b, c) => positions.push(...a, ...b, ...c);
  const bridge = (from, to) => {
    for (let i = 0; i < 4; i += 1) {
      const next = (i + 1) % 4;
      face(from[i], from[next], to[next]);
      face(from[i], to[next], to[i]);
    }
  };
  bridge(base, lower);
  bridge(lower, upper);
  for (let i = 0; i < 4; i += 1) face(upper[i], upper[(i + 1) % 4], tip);
  const geometry = finishFlatGeometry(positions);
  geometry.userData.tip = tip;
  return geometry;
}

const grassBladeGeometries = [
  createGrassBladeGeometry({ bend: 0.1, tipBend: 0.31, width: 0.08, thick: 0.04 }),
  createGrassBladeGeometry({ bend: 0.055, tipBend: 0.19, width: 0.071, thick: 0.033 }),
  createGrassBladeGeometry({ bend: 0.15, tipBend: 0.41, width: 0.082, thick: 0.037 }),
];
const seedHeadGeometry = flatFaceted(new THREE.ConeGeometry(1, 1, 5, 1));
const bladeUp = new THREE.Vector3(0, 1, 0);
const bladeZAxis = new THREE.Vector3(0, 0, 1);
const scratchTip = new THREE.Vector3();
const scratchAxis = new THREE.Vector3();
const scratchSeedScale = new THREE.Vector3();
const scratchBladePosition = new THREE.Vector3();
const scratchBladeQuaternion = new THREE.Quaternion();
const scratchBladeLean = new THREE.Quaternion();
const scratchSeedMatrix = new THREE.Matrix4();

function addGrassTuft(batch, materials, x, z, rng, baseY) {
  // Consume the same number of main-RNG draws as the old 3–5 cone tuft (two
  // header draws plus seven per blade). Tuft positions and every later
  // heather candidate therefore stay on their original stream.
  const legacyBlades = Math.floor(rng.range(3, 6));
  rng();
  for (let i = 0; i < legacyBlades * 7; i += 1) rng();
  const detailRng = makeRng(hashSeed(
    Math.round(x * 10007), Math.round(z * 10007), Math.round((baseY ?? 0) * 10007), 4801,
  ));
  const blades = 5 + Math.floor(detailRng() * 5);
  const hasEars = detailRng() < 0.36;
  const placed = [];
  for (let i = 0; i < blades; i += 1) {
    const variantPick = detailRng();
    const variantIndex = variantPick < 0.4 ? 0 : variantPick < 0.72 ? 1 : 2;
    const bladeGeometry = grassBladeGeometries[variantIndex];
    const height = detailRng.range(0.068, 0.153) * (i === 0 ? 1.05 : 1);
    const angle = (i / blades) * TAU + detailRng.range(-0.62, 0.62);
    const radial = detailRng.range(0.002, 0.027);
    const bx = x + Math.cos(angle) * radial;
    const bz = z + Math.sin(angle) * radial;
    if (inPlantFreeZone(bx, bz, 0)) continue;
    const gy = (baseY ?? terrainHeight(bx, bz)) - 0.004;
    if (gy < WATER_Y + 0.03) continue;
    const widthFactor = detailRng.range(0.66, 0.98);
    // Lower blades splay wider, the upright heart blades lean less.
    const lean = detailRng.range(0.09, 0.39) * (i === 0 ? 0.55 : 1);
    scratchBladeQuaternion.setFromAxisAngle(growthUp, -angle + detailRng.range(-0.42, 0.42));
    scratchBladeLean.setFromAxisAngle(bladeZAxis, -lean);
    scratchBladeQuaternion.multiply(scratchBladeLean);
    scratchBladePosition.set(bx, gy, bz);
    scratchBladePosition.y = terrainHeight(bx, bz) - 0.004;
    scratchSeedScale.set(height * widthFactor, height, height * widthFactor);
    scratchSeedMatrix.compose(scratchBladePosition, scratchBladeQuaternion, scratchSeedScale);
    const colorPick = detailRng();
    const bladeMaterial = colorPick < 0.38 || i >= blades - 2
      ? materials.mossLight
      : colorPick < 0.9 ? materials.grass : materials.shrub;
    batch.addWithMatrix(bladeGeometry, bladeMaterial, scratchSeedMatrix);
    placed.push({
      bx, bz, gy, height, widthFactor, geometry: bladeGeometry,
      quaternion: scratchBladeQuaternion.clone(),
    });
  }

  // Only the taller tufts in the damp hollows carry a couple of tiny seed
  // ears. They continue the blade's own curve and share its colour family.
  if (hasEars && placed.length) {
    placed.sort((a, b) => b.height - a.height);
    const earCount = detailRng() < 0.35 ? 2 : 1;
    for (let e = 0; e < Math.min(earCount, placed.length); e += 1) {
      const blade = placed[e === 0 ? 0 : Math.min(placed.length - 1, 1)];
      if (e === 1 && detailRng() < 0.45) continue;
      const tip = blade.geometry.userData.tip;
      scratchTip.set(tip[0] * blade.widthFactor, tip[1], 0)
        .multiplyScalar(blade.height)
        .applyQuaternion(blade.quaternion);
      scratchAxis.copy(bladeUp).applyQuaternion(blade.quaternion);
      const earRadius = blade.height * detailRng.range(0.031, 0.043);
      const earLength = blade.height * detailRng.range(0.18, 0.25);
      scratchBladePosition.set(blade.bx + scratchTip.x, blade.gy + scratchTip.y, blade.bz + scratchTip.z);
      scratchBladePosition.addScaledVector(scratchAxis, earLength * 0.32);
      scratchSeedScale.set(earRadius, earLength, earRadius);
      scratchSeedMatrix.compose(scratchBladePosition, blade.quaternion, scratchSeedScale);
      batch.addWithMatrix(seedHeadGeometry, detailRng() < 0.7 ? materials.mossLight : materials.grass, scratchSeedMatrix);
    }
  }
}

// Low, lobed pads: the underside is flattened and tucked just beneath the
// sampled ground, while the top carries a shallow dome and an irregular rim.
function createMossPadGeometry(detail, phase) {
  const geometry = new THREE.IcosahedronGeometry(1, detail);
  const position = geometry.attributes.position;
  for (let i = 0; i < position.count; i += 1) {
    const x = position.getX(i);
    const y = position.getY(i);
    const z = position.getZ(i);
    const theta = Math.atan2(z, x);
    const lobes = 1 + 0.08 * Math.sin(theta * 3 + phase) + 0.045 * Math.cos(theta * 5 - phase * 1.8 + y * 0.6);
    const rim = 0.03 * Math.sin(theta * 2 + phase) * (1 - Math.abs(y));
    position.setXYZ(i, x * lobes, (y > 0 ? Math.pow(y, 0.84) * 0.85 : y * 0.34) + rim, z * lobes * 0.86);
  }
  geometry.computeVertexNormals();
  return geometry;
}

const mossPadGeometriesDetailed = [createMossPadGeometry(2, 0), createMossPadGeometry(2, 1.7)];
const mossPadGeometriesLight = [createMossPadGeometry(1, 2.1), createMossPadGeometry(1, 0.8)];

function terrainAlignedQuaternion(x, z, yaw = 0, strength = 1) {
  const e = 0.045;
  const normal = new THREE.Vector3(
    terrainHeight(x - e, z) - terrainHeight(x + e, z),
    2 * e,
    terrainHeight(x, z - e) - terrainHeight(x, z + e),
  ).normalize();
  normal.x *= strength;
  normal.z *= strength;
  normal.normalize();
  const alignment = new THREE.Quaternion().setFromUnitVectors(growthUp, normal);
  alignment.multiply(new THREE.Quaternion().setFromAxisAngle(growthUp, yaw));
  return alignment;
}

function addMossCushion(batch, x, z, radius, thickness, rng, detailed, material) {
  const gy = terrainHeight(x, z);
  if (inPlantFreeZone(x, z, 0.025) || gy < WATER_Y + 0.045 || slopeAt(x, z) > 0.8) return false;
  const quaternion = terrainAlignedQuaternion(x, z, rng.range(0, TAU), 0.86);
  const pool = detailed ? mossPadGeometriesDetailed : mossPadGeometriesLight;
  const geometry = pool[Math.floor(rng() * pool.length) % pool.length];
  scratchBladePosition.set(x, gy + 0.003, z);
  scratchSeedScale.set(radius, thickness, radius * rng.range(0.8, 0.95));
  scratchSeedMatrix.compose(scratchBladePosition, quaternion, scratchSeedScale);
  batch.addWithMatrix(geometry, material, scratchSeedMatrix);
  return true;
}

const blossomGeometry = new THREE.IcosahedronGeometry(1, 0);
// A tiny closed octahedron makes a pointed heather bud for eight triangles.
// Stretched along a raceme or flattened into a leaf it reads quite differently
// from the old round blossom marbles, at less than half their face count.
const heatherBudGeometry = flatFaceted(new THREE.OctahedronGeometry(1, 0));

function addHeather(batch, materials, x, z, scale = 1) {
  const detailRng = makeRng(hashSeed(
    Math.round(x * 10007), Math.round(z * 10007), Math.round(scale * 100003), 6203,
  ));
  const mounds = [];

  const addMound = (cx, cz, radius, height, isMain) => {
    if (inPlantFreeZone(cx, cz, 0.022)) return false;
    const gy = terrainHeight(cx, cz);
    if (gy < WATER_Y + 0.043 || slopeAt(cx, cz) > 0.74) return false;
    const quaternion = terrainAlignedQuaternion(cx, cz, detailRng.range(0, TAU), 0.8);
    const zRatio = detailRng.range(0.82, 0.97);
    const originY = gy + (isMain ? 0.003 : 0.002);
    const bodyPick = detailRng();
    const material = isMain
      ? (bodyPick < 0.52 ? materials.shrub : bodyPick < 0.82 ? materials.mossDark : materials.mossLight)
      : (bodyPick < 0.42 ? materials.shrub : bodyPick < 0.68 ? materials.mossDark : materials.mossLight);
    const geometry = mossPadGeometriesLight[Math.floor(detailRng() * mossPadGeometriesLight.length) % mossPadGeometriesLight.length];
    scratchBladePosition.set(cx, originY, cz);
    scratchSeedScale.set(radius, height, radius * zRatio);
    scratchSeedMatrix.compose(scratchBladePosition, quaternion, scratchSeedScale);
    batch.addWithMatrix(geometry, material, scratchSeedMatrix);
    mounds.push({
      cx, cz, radius, height, zRatio, originY, quaternion, isMain,
    });
    return true;
  };

  const mainRadius = scale * detailRng.range(0.078, 0.094);
  const mainHeight = scale * detailRng.range(0.042, 0.054);
  if (!addMound(x, z, mainRadius, mainHeight, true)) return;

  // One or two lower cushions knit into the main dome, spreading most of the
  // way around it so the drift has a silhouette instead of a single blob.
  const sideTarget = 1 + Math.floor(detailRng() * 2);
  const startAngle = detailRng.range(0, TAU);
  let sidesMade = 0;
  for (let attempt = 0; attempt < 14 && sidesMade < sideTarget; attempt += 1) {
    const angle = startAngle + attempt * 2.39996 + detailRng.range(-0.3, 0.3);
    const dist = mainRadius * detailRng.range(0.48, 0.84) * (attempt > 7 ? 0.8 : 1);
    const sideRadius = mainRadius * detailRng.range(0.42, 0.64);
    const sideHeight = sideRadius * detailRng.range(0.34, 0.48);
    if (addMound(x + Math.cos(angle) * dist, z + Math.sin(angle) * dist, sideRadius, sideHeight, false)) sidesMade += 1;
  }

  const pickFlower = (lightBias = false) => {
    const roll = detailRng();
    if (lightBias) return roll < 0.48 ? materials.flowerPale : roll < 0.78 ? materials.flowerPink : materials.flowerRose;
    return roll < 0.39 ? materials.flowerPink : roll < 0.75 ? materials.flowerRose : roll < 0.94 ? materials.flowerPale : materials.flowerPink;
  };
  const anchor = new THREE.Vector3();
  const direction = new THREE.Vector3();
  const bend = new THREE.Vector3();
  let goldenAngle = detailRng.range(0, TAU);

  // Heather flowers grow as little raceme spires: a thin green stem carries
  // three to five pointed bells that shrink toward the tip, and some spires
  // open into a larger rose-pink bloom. Pink and rose dominate; pale accents
  // sit on the upper bells and tips.
  for (const mound of mounds) {
    const {
      cx, cz, radius, height, zRatio, originY, quaternion, isMain,
    } = mound;
    const spikeCount = isMain ? 7 + Math.floor(detailRng() * 3) : 3 + Math.floor(detailRng() * 2);
    for (let i = 0; i < spikeCount; i += 1) {
      goldenAngle += 2.39996;
      const anchorAngle = goldenAngle + detailRng.range(-0.28, 0.28);
      const rr = Math.sqrt(detailRng.range(0.06, 0.8));
      const localX = Math.cos(anchorAngle) * rr * radius;
      const localZ = Math.sin(anchorAngle) * rr * radius * zRatio;
      const localY = 0.85 * height * Math.sqrt(Math.max(0.04, 1 - rr * rr)) - height * 0.04;
      anchor.set(localX, localY, localZ).applyQuaternion(quaternion);
      anchor.x += cx;
      anchor.y += originY;
      anchor.z += cz;
      const outAngle = anchorAngle + detailRng.range(-0.4, 0.4);
      const tilt = detailRng.range(0.12, 0.56) * (0.48 + 0.52 * rr);
      direction.set(Math.cos(outAngle) * Math.sin(tilt), Math.cos(tilt), Math.sin(outAngle) * Math.sin(tilt))
        .applyQuaternion(quaternion).normalize();
      bend.set(-Math.sin(outAngle), 0.08, Math.cos(outAngle)).applyQuaternion(quaternion).normalize();
      const length = scale * detailRng.range(isMain ? 0.04 : 0.032, isMain ? 0.07 : 0.054) * (isMain ? 1 : 0.86 + 0.14 * rr);
      const stemMidX = anchor.x + direction.x * length * 0.5;
      const stemMidY = anchor.y + direction.y * length * 0.5;
      const stemMidZ = anchor.z + direction.z * length * 0.5;
      addOrientedPiece(
        batch, heatherBudGeometry, detailRng() < 0.55 ? materials.mossDark : materials.shrub,
        stemMidX, stemMidY, stemMidZ,
        direction.x, direction.y, direction.z,
        length * 0.036, length * 0.54, length * 0.036,
      );
      const budCount = 3 + Math.floor(detailRng() * 3);
      for (let j = 0; j < budCount; j += 1) {
        const t = 0.2 + 0.75 * ((j + 0.65) / budCount);
        const curve = Math.sin(t * Math.PI) * scale * detailRng.range(0.0015, 0.004) * (isMain ? 1 : 0.8);
        const px = anchor.x + direction.x * length * t + bend.x * curve;
        const py = anchor.y + direction.y * length * t + bend.y * curve;
        const pz = anchor.z + direction.z * length * t + bend.z * curve;
        let size = scale * detailRng.range(0.0078, 0.0118) * (1.06 - 0.34 * t) * (isMain ? 1 : 0.84);
        const isTip = j === budCount - 1;
        if (isTip && detailRng() < 0.48) {
          size *= 1.5;
          addOrientedPiece(
            batch, blossomGeometry, pickFlower(true), px, py, pz,
            direction.x, direction.y, direction.z,
            size, size * 0.88, size, detailRng.range(0, TAU),
          );
        } else {
          addOrientedPiece(
            batch, heatherBudGeometry, pickFlower(t > 0.62), px, py, pz,
            direction.x, direction.y, direction.z,
            size * 0.86, size * 1.34, size * 0.86, detailRng.range(0, TAU),
          );
        }
      }
    }
  }

  // A few narrow, pointed leaves peek from under the flower spires.
  const leafCount = 4 + Math.floor(detailRng() * 3);
  for (let i = 0; i < leafCount; i += 1) {
    const mound = mounds[Math.floor(detailRng() * mounds.length) % mounds.length];
    const angle = detailRng.range(0, TAU);
    const rr = Math.sqrt(detailRng.range(0.16, 0.82));
    const localX = Math.cos(angle) * rr * mound.radius;
    const localZ = Math.sin(angle) * rr * mound.radius * mound.zRatio;
    const localY = 0.85 * mound.height * Math.sqrt(Math.max(0.04, 1 - rr * rr)) - mound.height * 0.08;
    anchor.set(localX, localY, localZ).applyQuaternion(mound.quaternion);
    anchor.x += mound.cx;
    anchor.y += mound.originY;
    anchor.z += mound.cz;
    const outAngle = angle + detailRng.range(-0.45, 0.45);
    const leafTilt = detailRng.range(0.55, 1.08);
    direction.set(Math.cos(outAngle) * Math.sin(leafTilt), Math.cos(leafTilt), Math.sin(outAngle) * Math.sin(leafTilt))
      .applyQuaternion(mound.quaternion).normalize();
    const leafLength = scale * detailRng.range(0.026, 0.046) * (mound.isMain ? 1 : 0.82);
    const cxLeaf = anchor.x + direction.x * leafLength * 0.46;
    const cyLeaf = anchor.y + direction.y * leafLength * 0.46;
    const czLeaf = anchor.z + direction.z * leafLength * 0.46;
    addOrientedPiece(
      batch, heatherBudGeometry, detailRng() < 0.58 ? materials.grass : materials.mossLight,
      cxLeaf, cyLeaf, czLeaf,
      direction.x, direction.y, direction.z,
      leafLength * 0.16, leafLength * 0.52, leafLength * 0.07, detailRng.range(0, TAU),
    );
  }

  // A handful of detached bells rest on the surrounding soil, keeping the
  // drift from ending in a hard outline.
  const looseCount = 5 + Math.floor(detailRng() * 4);
  for (let i = 0; i < looseCount; i += 1) {
    const angle = detailRng.range(0, TAU);
    const dist = scale * detailRng.range(0.076, 0.125);
    const px = x + Math.cos(angle) * dist;
    const pz = z + Math.sin(angle) * dist;
    const size = scale * detailRng.range(0.004, 0.0065);
    const gy = terrainHeight(px, pz);
    if (inPlantFreeZone(px, pz, 0.015) || gy < WATER_Y + 0.04 || slopeAt(px, pz) > 0.72) continue;
    const quaternion = terrainAlignedQuaternion(px, pz, 0, 1);
    direction.set(0, 1, 0).applyQuaternion(quaternion);
    addOrientedPiece(
      batch, heatherBudGeometry, pickFlower(true),
      px + direction.x * size * 0.36, gy + direction.y * size * 0.36, pz + direction.z * size * 0.36,
      direction.x, direction.y, direction.z,
      size, size * 0.58, size, detailRng.range(0, TAU),
    );
  }
}

function buildVegetation(batch, materials, rng) {
  // Hero pines: a wind-bent grove behind the lighthouse and a sentinel by the cliffs.
  const pines = [
    [-0.12, -1.55, 0.74],
    [0.23, -1.78, 0.96],
    [0.78, -1.82, 0.76],
    [1.02, -1.88, 0.62],
    [0.92, -1.42, 0.52],
    [1.89, -1.99, 0.78],
    [1.82, -1.8, 0.62],
    [1.96, -1.08, 0.8],
    [1.99, 0.32, 0.78],
    [1.76, 0.52, 0.55],
  ];
  pines.forEach(([x, z, h], index) => {
    const y = Math.max(terrainHeight(x, z), WATER_Y + 0.045);
    createPine(batch, materials, x, z, h, rng, y, `pine-${String(index + 1).padStart(2, '0')}`);
  });

  // Small pines tucked between rocks and cabins.
  const saplings = [
    [0.74, -1.72, 0.42],
    [1.18, -1.88, 0.48],
    [1.92, -1.26, 0.44],
    [0.15, -1.26, 0.38],
  ];
  saplings.forEach(([x, z, h], index) => {
    if (!inPlantFreeZone(x, z, 0)) createPine(batch, materials, x, z, h, rng, Math.max(terrainHeight(x, z), WATER_Y + 0.045), `sapling-${String(index + 1).padStart(2, '0')}`);
  });

  // Moss cushions on stones and bare slopes.
  batch.withScope('moss-cushions', () => {
    let mossPlaced = 0;
    for (let i = 0; i < 420 && mossPlaced < 38; i += 1) {
      const x = rng.range(-1.4, 2.12);
      const z = rng.range(-2.08, 2.05);
      if (inPlantFreeZone(x, z, 0.05)) continue;
      const h = terrainHeight(x, z);
      if (h < WATER_Y + 0.09 || slopeAt(x, z) > 0.62) continue;
      const highland = Math.hypot(x - PEAK.x, z - PEAK.z) < 1.05;
      const coveSide = x > 1.15 && z > 0.55;
      if (!highland && !coveSide && rng() < 0.65) continue;
      const r = rng.range(0.055, 0.15);
      // Preserve the exact draw count of the old single ellipsoid so the
      // following grass and heather candidates begin from the same stream.
      const useLight = rng() < 0.52;
      rng.range(-0.15, 0.15); rng.range(0, TAU); rng.range(-0.15, 0.15);
      rng.range(0.027, 0.05); rng.range(0.65, 1.05);
      const detailRng = makeRng(hashSeed(Math.round(x * 10007), Math.round(z * 10007), 7919));
      // Tie the height to each pad's footprint: broad cushions can be plump,
      // while the smallest ones stay low instead of turning into pebbles.
      const thickness = r * detailRng.range(0.34, 0.48);
      addMossCushion(batch, x, z, r, thickness, detailRng, true, useLight ? materials.mossLight : materials.mossDark);
      const sideCount = 2 + Math.floor(detailRng() * 2);
      const sideStart = detailRng.range(0, TAU);
      for (let side = 0; side < sideCount; side += 1) {
        let landed = false;
        for (let attempt = 0; attempt < 3 && !landed; attempt += 1) {
          const angle = sideStart + side * (TAU / sideCount) + attempt * 1.37 + detailRng.range(-0.36, 0.36);
          const dist = r * detailRng.range(0.56, 0.92) * (attempt ? 0.82 : 1);
          const sideRadius = Math.max(0.023, r * detailRng.range(0.32, 0.55));
          const sideThickness = sideRadius * detailRng.range(0.34, 0.48);
          const pick = detailRng();
          const sideMaterial = pick < 0.4 ? materials.mossLight : pick < 0.72 ? materials.mossDark : pick < 0.9 ? materials.shrub : materials.mossLight;
          landed = addMossCushion(
            batch, x + Math.cos(angle) * dist, z + Math.sin(angle) * dist,
            sideRadius, sideThickness, detailRng, false, sideMaterial,
          );
        }
      }
      mossPlaced += 1;
    }
  });

  // Grasses in the damp crevices.
  batch.withScope('grass-tufts', () => {
    let tufts = 0;
    for (let i = 0; i < 520 && tufts < 68; i += 1) {
      const x = rng.range(-0.7, 2.1);
      const z = rng.range(-1.9, 1.98);
      const h = terrainHeight(x, z);
      if (h < WATER_Y + 0.055 || inPlantFreeZone(x, z, 0.02)) continue;
      addGrassTuft(batch, materials, x, z, rng);
      tufts += 1;
    }
  });

  // Pink heather spills over the foreground cliff and the hill shoulders.
  const heatherSpots = [
    [1.97, -1.04, 0.82],
    [1.92, -1.62, 0.72],
    [0.97, -1.30, 0.75],
    [0.97, -0.895, 0.72],
  ];
  batch.withScope('heather-drifts', () => {
    const heathers = [];
    heatherSpots.forEach(([x, z, s]) => {
      if (!inPlantFreeZone(x, z, 0.0) && terrainHeight(x, z) > WATER_Y + 0.05 && slopeAt(x, z) < 0.55) heathers.push([x, z, s]);
    });
    // The cliff should carry a full score of drifts. Keep the original
    // wide spacing for the first pass, then relax it only as the available
    // dry, gentle pockets thin out — still choosing every random pocket from
    // the same bounds, height, slope and plant-free filters as before.
    for (let i = 0; i < 6000 && heathers.length < 20; i += 1) {
      const x = rng.range(0.72, 2.12);
      const z = rng.range(0.25, 2.12);
      if (inPlantFreeZone(x, z, 0.04)) continue;
      const h = terrainHeight(x, z);
      if (h < WATER_Y + 0.07 || h > HILL.mid + 0.045 || slopeAt(x, z) > 0.45) continue;
      const spacing = i < 900 ? 0.22 : i < 1800 ? 0.16 : 0.115;
      if (heathers.some(([hx, hz]) => Math.hypot(hx - x, hz - z) < spacing)) continue;
      heathers.push([x, z, rng.range(0.65, 1.0)]);
    }
    heathers.forEach(([x, z, s]) => addHeather(batch, materials, x, z, s));
  });
}

function buildWater(group, materials, textures, rng) {
  // Stop a hair short of the earth mass (GLASS_HALF - 0.006). The old plane
  // poked 16 mm past the solid bank, so through the side glazing its open edge
  // drew a thin blue line across the exposed soil. Keeping the water inside
  // the bank lets the depth test hide every part of the sheet buried in land.
  const size = (GLASS_HALF - 0.007) * 2;
  const geometry = new THREE.PlaneGeometry(size, size, 84, 84);
  geometry.rotateX(-Math.PI / 2);
  const position = geometry.attributes.position;
  const baseX = new Float32Array(position.count);
  const baseZ = new Float32Array(position.count);
  for (let i = 0; i < position.count; i += 1) {
    baseX[i] = position.getX(i);
    baseZ[i] = position.getZ(i);
    position.setY(i, WATER_Y);
  }
  geometry.computeVertexNormals();
  geometry.computeBoundingSphere();

  const waterMaterial = new THREE.MeshPhysicalMaterial({
    name: 'harbor water',
    color: 0x0f6d88,
    // A calm, satin finish lit by the rolling wave geometry itself. The old
    // normal-map highlights broke into hard ovals that read like loose pebbles.
    roughness: 0.19,
    metalness: 0.02,
    transparent: true,
    opacity: 0.74,
    clearcoat: 0.26,
    clearcoatRoughness: 0.18,
    envMapIntensity: 0.82,
    depthWrite: false,
  });
  const water = new THREE.Mesh(geometry, waterMaterial);
  water.name = '港湾海水';
  water.position.y = 0.0;
  water.receiveShadow = true;
  water.renderOrder = 1;
  const waterLayer = new THREE.Group();
  waterLayer.name = 'inspect:water-surface';
  waterLayer.userData.inspectableId = 'water-surface';
  waterLayer.userData.inspectableLabel = inspectLabel('water-surface');
  waterLayer.add(water);
  group.add(waterLayer);

  const reflectionSpecs = [
    [-0.42, 1.2, 0.085, 0.62, 0xf5a14d, 0.3],
    [-0.05, 1.24, 0.065, 0.55, 0xffc56e, 0.4],
    [0.27, 1.2, 0.085, 0.52, 0xe65f48, 0.27],
    [0.58, 1.08, 0.06, 0.48, 0xffc36e, 0.35],
    [0.64, 1.47, 0.085, 0.4, 0xffa557, 0.3],
    [0.92, 1.32, 0.065, 0.35, 0xe37e58, 0.24],
    [-0.68, 1.55, 0.11, 0.36, 0x76d6d6, 0.18],
    [-0.25, 1.72, 0.12, 0.36, 0x8fd9d8, 0.17],
    [0.36, 1.76, 0.11, 0.36, 0x96d9d7, 0.14],
    [0.78, 1.88, 0.075, 0.32, 0xe7755d, 0.17],
    [-0.96, 1.14, 0.07, 0.32, 0x83d3d2, 0.16],
  ];
  const reflections = [];
  const reflectionLayer = new THREE.Group();
  reflectionLayer.name = 'inspect:water-reflections';
  reflectionLayer.userData.inspectableId = 'water-reflections';
  reflectionLayer.userData.inspectableLabel = inspectLabel('water-reflections');
  group.add(reflectionLayer);
  reflectionSpecs.forEach(([x, z, width, length, color, opacity], index) => {
    const material = new THREE.MeshBasicMaterial({
      map: textures.reflection,
      color,
      transparent: true,
      opacity,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
      toneMapped: false,
    });
    const streak = new THREE.Mesh(new THREE.PlaneGeometry(width, length), material);
    streak.rotation.x = -Math.PI / 2;
    streak.rotation.z = rng.range(-0.1, 0.1) + (index % 2 ? 0.08 : -0.06);
    streak.position.set(x, WATER_Y + 0.009, z);
    streak.renderOrder = 2;
    streak.name = '碎光倒影';
    reflectionLayer.add(streak);
    reflections.push({ mesh: streak, baseX: x, baseZ: z, baseOpacity: opacity, phase: index * 1.37 + rng.range(0, 1) });
  });

  return { geometry, baseX, baseZ, position, reflections };
}

export function createLandscape(materials, textures) {
  const group = new THREE.Group();
  group.name = 'landscape';
  texturesStoneMap = textures.stone.clone();
  texturesStoneMap.wrapS = THREE.RepeatWrapping;
  texturesStoneMap.wrapT = THREE.RepeatWrapping;
  texturesStoneMap.repeat.set(2.6, 2.6);
  texturesStoneMap.needsUpdate = true;
  texturesSoilMap = textures.soil.clone();
  texturesSoilMap.wrapS = THREE.RepeatWrapping;
  texturesSoilMap.wrapT = THREE.RepeatWrapping;
  texturesSoilMap.repeat.set(1.3, 1.3);
  texturesSoilMap.needsUpdate = true;

  const rng = makeRng(20260718);
  inspectScope(group, 'earth-core', (scope) => buildSolidEarth(scope));
  inspectScope(group, 'terrain', (scope) => buildTerrain(scope));
  inspectScope(group, 'water-bottom', (scope) => buildSeabed(scope, materials, makeRng(8871)));

  const batch = new GeometryBatcher();
  buildRocks(batch, materials, rng);
  buildVegetation(batch, materials, rng);
  batch.build(group, { castShadow: true, receiveShadow: true });

  const water = buildWater(group, materials, textures, makeRng(5519));
  let normalFrame = 0;

  function update(time) {
    const pos = water.position;
    const { baseX, baseZ } = water;
    for (let i = 0; i < pos.count; i += 1) {
      const x = baseX[i];
      const z = baseZ[i];
      pos.setY(
        i,
        WATER_Y
          + 0.0075 * Math.sin(x * 4.7 + time * 1.15 + Math.sin(z * 2.2 + time * 0.42))
          + 0.0045 * Math.sin(z * 8.2 - time * 1.45 + x * 2.7),
      );
    }
    pos.needsUpdate = true;
    normalFrame += 1;
    if (normalFrame % 2 === 0) water.geometry.computeVertexNormals();

    for (const item of water.reflections) {
      const shimmer = 0.72 + 0.28 * Math.sin(time * 1.75 + item.phase);
      item.mesh.material.opacity = item.baseOpacity * shimmer;
      item.mesh.position.x = item.baseX + Math.sin(time * 0.64 + item.phase) * 0.013;
      item.mesh.position.z = item.baseZ + Math.cos(time * 0.52 + item.phase * 1.3) * 0.008;
    }
  }

  return { group, update };
}
