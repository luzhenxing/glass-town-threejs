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
  const geometry = fracturedStoneGeometry();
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

// An irregular, chipped polyhedron: the same vertex is displaced identically
// on each triangle, so recomputed face normals stay crisp instead of tearing.
function fracturedStoneGeometry() {
  const geometry = new THREE.IcosahedronGeometry(1, 0);
  const position = geometry.attributes.position;
  const v = new THREE.Vector3();
  for (let i = 0; i < position.count; i += 1) {
    v.fromBufferAttribute(position, i);
    const chip = 0.84
      + 0.12 * Math.sin(v.x * 4.7 + 1.2) * Math.cos(v.z * 3.9 - 0.4)
      + 0.08 * Math.sin(v.y * 6.1 + 0.7);
    position.setXYZ(i, v.x * chip * 1.06, v.y * chip * 0.82, v.z * chip);
  }
  position.needsUpdate = true;
  geometry.computeVertexNormals();
  geometry.computeBoundingSphere();
  return geometry;
}

function addRock(batch, rng, source, x, z, size, material, options = {}) {
  const y = options.y ?? terrainHeight(x, z);
  const flatten = options.flatten ?? rng.range(0.58, 0.94);
  const sx = size * rng.range(0.82, 1.2);
  const sz = size * rng.range(0.78, 1.16);
  const sy = size * flatten;
  batch.add(source, material, {
    position: [x, y + sy * (options.sink ?? 0.3), z],
    rotation: [rng.range(-0.32, 0.32), rng.range(0, TAU), rng.range(-0.28, 0.28)],
    scale: [sx, sy, sz],
  });
}

function buildRocks(batch, materials, rng) {
  const rockDodeca = new THREE.DodecahedronGeometry(1, 0);
  const rockDodecaDetailed = new THREE.DodecahedronGeometry(1, 1);
  const rockIco = new THREE.IcosahedronGeometry(1, 0);
  const rockSources = [rockDodeca, rockDodecaDetailed, rockIco];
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
      addRock(batch, rng, rng.pick(rockSources), x, z, size, rng() < 0.55 ? materials.stoneDark : rng.pick(stoneMats), {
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
        addRock(batch, rng, rng.pick(rockSources), x, z, rng.range(...ring.size), mat, {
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
      addRock(batch, rng, rng.pick(rockSources), x, z, size, mat, {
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
      addRock(batch, rng, rockIco, x, z, size, rng() < 0.65 ? materials.stoneDark : materials.stoneMid, {
        y: Math.min(h, WATER_Y - 0.012),
        sink: 0.1,
        flatten: rng.range(0.5, 0.88),
      });
    }
  });
}

function createPine(batch, materials, x, z, height, rng, baseY, scopeId) {
  const y = baseY ?? terrainHeight(x, z);
  const tiers = 5;
  batch.withScope(scopeId, () => {
    batch.withTransform({ position: [x, y - 0.015, z], rotation: [0, rng.range(0, TAU), 0] }, () => {
      batch.add(trunkGeometry, materials.trunk, {
        position: [0, height * 0.29, 0],
        scale: [height * 0.032, height * 0.62, height * 0.032],
      });
      for (let i = 0; i < tiers; i += 1) {
        const radius = height * 0.235 * (1 - i * 0.17);
        const tierHeight = height * 0.31 * (1 - i * 0.075);
        const mat = i === 0 ? materials.pineDark : i >= tiers - 2 ? materials.pineLight : materials.pineMid;
        batch.add(coneGeometry, mat, {
          position: [0, height * (0.37 + i * 0.125), 0],
          rotation: [0, rng.range(0, TAU), 0],
          scale: [radius, tierHeight, radius],
        });
      }
    });
  });
}

const coneGeometry = new THREE.ConeGeometry(1, 1, 7, 1);
const trunkGeometry = new THREE.CylinderGeometry(0.68, 1, 1, 6);

function addGrassTuft(batch, materials, x, z, rng, baseY) {
  const y = baseY ?? terrainHeight(x, z);
  const blades = Math.floor(rng.range(3, 6));
  const mat = rng() < 0.55 ? materials.grass : materials.mossLight;
  for (let i = 0; i < blades; i += 1) {
    const height = rng.range(0.06, 0.145);
    const radius = rng.range(0.009, 0.016);
    batch.add(coneGeometry, mat, {
      position: [x + rng.range(-0.035, 0.035), y + height * 0.5 - 0.008, z + rng.range(-0.035, 0.035)],
      rotation: [rng.range(-0.38, 0.38), rng.range(0, TAU), rng.range(-0.38, 0.38)],
      scale: [radius, height, radius],
    });
  }
}

function addHeather(batch, materials, x, z, rng, scale = 1) {
  const y = terrainHeight(x, z);
  const moundGeo = icoGeometryDetailed;
  const moundMat = rng() < 0.5 ? materials.shrub : materials.mossDark;
  batch.add(moundGeo, moundMat, {
    position: [x, y + 0.016, z],
    rotation: [0, rng.range(0, TAU), 0],
    scale: [0.105 * scale, 0.04 * scale, 0.085 * scale],
  });
  const blossoms = Math.floor(rng.range(8, 15));
  const cols = [materials.flowerPink, materials.flowerRose, materials.flowerPale];
  for (let i = 0; i < blossoms; i += 1) {
    const angle = rng.range(0, TAU);
    const radius = Math.sqrt(rng()) * 0.09 * scale;
    const size = rng.range(0.013, 0.027) * scale;
    batch.add(blossomGeometry, rng.pick(cols), {
      position: [x + Math.cos(angle) * radius, y + 0.044 * scale + rng.range(0, 0.024) * scale, z + Math.sin(angle) * radius],
      rotation: [rng.range(0, TAU), rng.range(0, TAU), 0],
      scale: [size, size * rng.range(0.8, 1.1), size],
    });
  }
}

const icoGeometryDetailed = new THREE.IcosahedronGeometry(1, 1);
const blossomGeometry = new THREE.IcosahedronGeometry(1, 0);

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
      batch.add(icoGeometryDetailed, rng() < 0.52 ? materials.mossLight : materials.mossDark, {
        position: [x, h + 0.008, z],
        rotation: [rng.range(-0.15, 0.15), rng.range(0, TAU), rng.range(-0.15, 0.15)],
        scale: [r, rng.range(0.027, 0.05), r * rng.range(0.65, 1.05)],
      });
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
    for (let i = 0; i < 420 && heathers.length < 20; i += 1) {
      const x = rng.range(0.72, 2.12);
      const z = rng.range(0.25, 2.12);
      if (inPlantFreeZone(x, z, 0.04)) continue;
      const h = terrainHeight(x, z);
      if (h < WATER_Y + 0.07 || h > HILL.mid + 0.045 || slopeAt(x, z) > 0.45) continue;
      if (heathers.some(([hx, hz]) => Math.hypot(hx - x, hz - z) < 0.22)) continue;
      heathers.push([x, z, rng.range(0.65, 1.0)]);
    }
    heathers.forEach(([x, z, s]) => addHeather(batch, materials, x, z, rng, s));

    // Tiny secondary heather buds to feather the edges of each drift.
    heathers.slice(0, 10).forEach(([x, z, s]) => {
      for (let i = 0; i < 4; i += 1) {
        const ox = rng.range(-0.15, 0.15) * s;
        const oz = rng.range(-0.13, 0.13) * s;
        if (inPlantFreeZone(x + ox, z + oz, 0)) continue;
        const y = terrainHeight(x + ox, z + oz);
        if (y < WATER_Y + 0.055) continue;
        for (let j = 0; j < 3; j += 1) {
          const size = rng.range(0.011, 0.022);
          batch.add(blossomGeometry, rng.pick([materials.flowerPink, materials.flowerRose, materials.flowerPale]), {
            position: [x + ox + rng.range(-0.04, 0.04), y + rng.range(0.025, 0.06), z + oz + rng.range(-0.04, 0.04)],
            rotation: [rng.range(0, TAU), rng.range(0, TAU), 0],
            scale: [size, size, size],
          });
        }
      }
    });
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
