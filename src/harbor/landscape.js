import * as THREE from 'three';
import { GeometryBatcher, TAU, clamp, fbm2, lerp, makeRng, smoothstep } from './utils.js';

export const WATER_Y = 0.23;
export const GLASS_HALF = 2.18;
// The lighthouse stands on a rocky rise *inside* the vitrine, close to the
// back-right corner. Keeping the summit inboard leaves a clear rim of glass
// around the hill instead of letting the tower crowd or cross the side pane.
export const PEAK = { x: 1.6, z: -1.48 };

/** Height of the sea floor / island above the base, before any props are placed. */
export function terrainHeight(x, z) {
  const n = fbm2(x * 0.85 + 13.2, z * 0.85 + 5.7, 3);
  const broad = 1.0 - Math.hypot((x - 0.55) / 1.82, (z + 0.08) / 1.62) + (n - 0.5) * 0.56;
  const highland = 0.92 - Math.hypot((x - PEAK.x) / 0.68, (z - PEAK.z) / 0.68) + (n - 0.5) * 0.22;
  const cove = 0.66 - Math.hypot((x - 1.25) / 0.83, (z - 1.25) / 0.71) + (n - 0.5) * 0.28;
  const land = Math.max(broad, highland, cove);

  const dx = x - PEAK.x;
  const dz = z - PEAK.z;
  const boost = 0.47 * Math.exp(-((dx * dx) / (0.62 * 0.62) + (dz * dz) / (0.58 * 0.58)));

  let height = land >= 0 ? 0.205 + land * 0.66 + boost : 0.205 + land * 0.46;
  height += (fbm2(x * 6.7 + 2.1, z * 6.7 + 9.2, 2) - 0.5) * 0.042 * smoothstep(-0.15, 0.25, land);
  return Math.max(0.012, height);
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
      const depthT = clamp((h - 0.02) / 0.17, 0, 1);
      color.copy(palette.deep).lerp(palette.seabedTeal, depthT * 0.84 + (n2 - 0.5) * 0.2);
      color.multiplyScalar(0.76 + 0.27 * depthT);
    } else {
      const slope = slopeAt(x, z);
      color.copy(palette.grassDark).lerp(palette.grass, n2).lerp(palette.moss, n1 * 0.4);
      let rockiness = smoothstep(0.55, 1.2, slope + (n2 - 0.5) * 0.65);
      rockiness = Math.max(rockiness, smoothstep(0.82, 1.02, h + (n2 - 0.5) * 0.1) * 0.95);
      if (h < WATER_Y + 0.075) {
        rockiness = Math.max(rockiness, 0.7 * (1 - smoothstep(WATER_Y - 0.03, WATER_Y + 0.08, h)));
      }
      rockColor.copy(palette.rockDark).lerp(palette.rock, n2).lerp(palette.rockLight, smoothstep(0.95, 1.25, h) * 0.75 + smoothstep(0.62, 0.92, n1) * 0.25);
      color.lerp(rockColor, clamp(rockiness, 0, 1));
      if (h < WATER_Y + 0.032) color.lerp(palette.wet, 0.55);
      color.lerp(palette.high, smoothstep(1.08, 1.3, h + n2 * 0.06) * 0.35);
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

function buildSeabed(group, materials, rng) {
  const floor = new THREE.Mesh(
    new THREE.PlaneGeometry(GLASS_HALF * 2, GLASS_HALF * 2),
    new THREE.MeshStandardMaterial({ color: 0x184451, roughness: 0.95 }),
  );
  floor.rotation.x = -Math.PI / 2;
  floor.position.y = 0.004;
  floor.name = '水底暗面';
  group.add(floor);

  const classes = [
    { material: materials.pebbleDark, count: 58 },
    { material: materials.pebbleTeal, count: 47 },
    { material: materials.pebbleGreen, count: 30 },
    { material: materials.pebbleSand, count: 31 },
  ];
  const pebbleGeometry = new THREE.IcosahedronGeometry(1, 1);
  const matrix = new THREE.Matrix4();
  const quaternion = new THREE.Quaternion();
  const euler = new THREE.Euler();
  const position = new THREE.Vector3();
  const scale = new THREE.Vector3();

  classes.forEach(({ material, count }) => {
    const mesh = new THREE.InstancedMesh(pebbleGeometry, material, count);
    let placed = 0;
    let attempts = 0;
    while (placed < count && attempts < count * 30) {
      attempts += 1;
      const x = rng.range(-2.06, 2.06);
      const z = rng.range(-2.06, 2.06);
      const floorY = terrainHeight(x, z);
      if (floorY > WATER_Y - 0.06) continue;

      const r = rng.range(0.032, 0.105);
      const sy = r * rng.range(0.42, 0.72);
      position.set(x, floorY + sy * 0.38, z);
      euler.set(rng.range(-0.25, 0.25), rng.range(0, TAU), rng.range(-0.2, 0.2));
      quaternion.setFromEuler(euler);
      scale.set(r * rng.range(0.82, 1.28), sy, r * rng.range(0.78, 1.18));
      matrix.compose(position, quaternion, scale);
      mesh.setMatrixAt(placed, matrix);
      placed += 1;
    }
    mesh.count = placed;
    mesh.instanceMatrix.needsUpdate = true;
    mesh.castShadow = false;
    mesh.receiveShadow = true;
    mesh.name = `水下卵石-${material.name}`;
    group.add(mesh);
  });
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

  // 1. A broken necklace of shoreline stones.
  let placed = 0;
  for (let i = 0; i < 420 && placed < 54; i += 1) {
    const x = rng.range(-2.1, 2.1);
    const z = rng.range(-2.1, 2.1);
    const h = terrainHeight(x, z);
    if (h < WATER_Y - 0.055 || h > WATER_Y + 0.115) continue;
    if (inPlantFreeZone(x, z, 0.0)) continue;
    const size = rng.range(0.04, 0.115);
    addRock(batch, rng, rng.pick(rockSources), x, z, size, rng() < 0.52 ? materials.stoneDark : rng.pick(stoneMats), {
      y: Math.min(h, WATER_Y - 0.015),
      sink: 0.15,
      flatten: rng.range(0.65, 1.0),
    });
    placed += 1;
  }

  // 2. Weathered boulders wrapping the lighthouse hill.
  placed = 0;
  for (let i = 0; i < 420 && placed < 60; i += 1) {
    const angle = rng.range(0, TAU);
    const radius = rng.range(0.3, 1.06);
    const x = PEAK.x + Math.cos(angle) * radius * 0.92;
    const z = PEAK.z + Math.sin(angle) * radius * 0.84;
    if (Math.abs(x) > 2.12 || Math.abs(z) > 2.12 || inPlantFreeZone(x, z, -0.02)) continue;
    const h = terrainHeight(x, z);
    if (h < 0.42) continue;
    const size = rng.range(0.055, 0.155) * (0.55 + radius * 0.55);
    const mat = rng() < 0.46 ? materials.stoneLight : rng() < 0.6 ? materials.stoneMid : materials.stoneDark;
    addRock(batch, rng, rng.pick(rockSources), x, z, size, mat, { flatten: rng.range(0.55, 0.9) });
    placed += 1;
  }

  // 3. The plateau cap around the tower: pale, chunky stone slabs.
  for (let i = 0; i < 15; i += 1) {
    const angle = (i / 15) * TAU + rng.range(-0.18, 0.18);
    const radius = rng.range(0.39, 0.55);
    const x = PEAK.x + Math.cos(angle) * radius;
    const z = PEAK.z + Math.sin(angle) * radius;
    const size = rng.range(0.075, 0.14);
    addRock(batch, rng, rng.pick(rockSources), x, z, size, rng() < 0.58 ? materials.stoneLight : materials.stoneMid, {
      flatten: rng.range(0.62, 0.95),
      sink: 0.2,
    });
  }

  // 4. Pale foreground cliffs on the seaward right-hand edge.
  placed = 0;
  for (let i = 0; i < 520 && placed < 64; i += 1) {
    const x = rng.range(0.95, 2.14);
    const z = rng.range(0.48, 2.12);
    if (inPlantFreeZone(x, z, 0.0)) continue;
    const h = terrainHeight(x, z);
    if (h < 0.22 || h > 0.95) continue;
    const size = rng.range(0.055, 0.16);
    const mat = rng() < 0.55 ? materials.stoneLight : rng() < 0.7 ? materials.stoneMid : materials.stoneDark;
    addRock(batch, rng, rng.pick(rockSources), x, z, size, mat, {
      y: h - 0.02,
      flatten: rng.range(0.6, 1.0),
      sink: 0.1,
    });
    placed += 1;
  }

  // 5. Loose small pebbles along the waterline and on shallows.
  for (let i = 0; i < 130; i += 1) {
    const x = rng.range(-2.02, 2.02);
    const z = rng.range(-2.02, 2.02);
    const h = terrainHeight(x, z);
    if (h < 0.045 || h > WATER_Y + 0.025 || inPlantFreeZone(x, z, 0)) continue;
    const size = rng.range(0.016, 0.046);
    addRock(batch, rng, rockIco, x, z, size, rng() < 0.65 ? materials.stoneDark : materials.stoneMid, {
      y: Math.min(h, WATER_Y - 0.014),
      sink: 0.1,
      flatten: rng.range(0.55, 0.95),
    });
  }

  // 6. Rocks in the bay: visible through the tinted surface like the reference.
  for (let i = 0; i < 28; i += 1) {
    const x = rng.range(-1.95, 0.7);
    const z = rng.range(0.65, 1.98);
    const h = terrainHeight(x, z);
    if (h > WATER_Y - 0.09) continue;
    addRock(batch, rng, rockDodecaDetailed, x, z, rng.range(0.035, 0.085), rng.pick(stoneMats), {
      y: h + 0.005,
      sink: 0.18,
      flatten: rng.range(0.55, 0.85),
    });
  }
}

function createPine(batch, materials, x, z, height, rng, baseY) {
  const y = baseY ?? terrainHeight(x, z);
  const tiers = 5;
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
    [0.68, -1.86, 0.76],
    [1.02, -1.88, 0.62],
    [1.43, -1.92, 0.78],
    [1.82, -1.8, 0.62],
    [2.02, -0.92, 0.8],
    [1.99, 0.32, 0.78],
    [1.76, 0.52, 0.55],
    [0.78, -1.28, 0.52],
  ];
  pines.forEach(([x, z, h]) => {
    const y = Math.max(terrainHeight(x, z), 0.28);
    createPine(batch, materials, x, z, h, rng, y);
  });

  // Small pines tucked between rocks and cabins.
  const saplings = [
    [0.46, -1.52, 0.42],
    [1.18, -1.88, 0.48],
    [1.92, -1.26, 0.44],
    [1.92, 0.86, 0.36],
    [0.15, -1.26, 0.38],
  ];
  saplings.forEach(([x, z, h]) => {
    if (!inPlantFreeZone(x, z, 0)) createPine(batch, materials, x, z, h, rng, Math.max(terrainHeight(x, z), 0.25));
  });

  // Moss cushions on stones and bare slopes.
  let mossPlaced = 0;
  for (let i = 0; i < 420 && mossPlaced < 38; i += 1) {
    const x = rng.range(-1.4, 2.12);
    const z = rng.range(-2.08, 2.05);
    if (inPlantFreeZone(x, z, 0.05)) continue;
    const h = terrainHeight(x, z);
    if (h < 0.32) continue;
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

  // Grasses in the damp crevices.
  let tufts = 0;
  for (let i = 0; i < 520 && tufts < 68; i += 1) {
    const x = rng.range(-0.7, 2.1);
    const z = rng.range(-1.9, 1.98);
    const h = terrainHeight(x, z);
    if (h < 0.28 || inPlantFreeZone(x, z, 0.02)) continue;
    addGrassTuft(batch, materials, x, z, rng);
    tufts += 1;
  }

  // Pink heather spills over the foreground cliff and the hill shoulders.
  const heatherSpots = [
    [1.52, 1.02, 1.1],
    [1.86, 0.92, 0.95],
    [1.56, 1.98, 0.95],
    [1.92, 1.72, 0.9],
    [1.13, 1.55, 0.85],
    [2.02, 0.23, 0.8],
    [1.97, -1.04, 0.82],
    [1.92, -1.62, 0.72],
    [0.53, -1.3, 0.8],
    [0.27, -1.58, 0.6],
    [1.16, -1.26, 0.78],
    [0.83, -1.16, 0.65],
  ];
  const heathers = [];
  heatherSpots.forEach(([x, z, s]) => {
    if (!inPlantFreeZone(x, z, 0.0) && terrainHeight(x, z) > 0.27) heathers.push([x, z, s]);
  });
  for (let i = 0; i < 420 && heathers.length < 20; i += 1) {
    const x = rng.range(0.72, 2.12);
    const z = rng.range(0.25, 2.12);
    if (inPlantFreeZone(x, z, 0.04)) continue;
    const h = terrainHeight(x, z);
    if (h < 0.32 || h > 0.92) continue;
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
      if (y < 0.28) continue;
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
}

function buildWater(group, materials, textures, rng) {
  const size = GLASS_HALF * 2 + 0.02;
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

  const normalMap = textures.waterNormal.clone();
  normalMap.needsUpdate = true;
  normalMap.repeat.set(3.4, 3.4);
  const waterMaterial = new THREE.MeshPhysicalMaterial({
    name: 'harbor water',
    color: 0x0f6d88,
    roughness: 0.085,
    metalness: 0.02,
    transparent: true,
    opacity: 0.68,
    normalMap,
    normalScale: new THREE.Vector2(0.58, 0.58),
    clearcoat: 0.9,
    clearcoatRoughness: 0.065,
    envMapIntensity: 1.05,
    depthWrite: false,
  });
  const water = new THREE.Mesh(geometry, waterMaterial);
  water.name = '港湾海水';
  water.position.y = 0.0;
  water.receiveShadow = true;
  water.renderOrder = 1;
  group.add(water);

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
    [1.32, 1.36, 0.08, 0.3, 0x71cfd0, 0.16],
    [-0.96, 1.14, 0.07, 0.32, 0x83d3d2, 0.16],
  ];
  const reflections = [];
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
    group.add(streak);
    reflections.push({ mesh: streak, baseX: x, baseZ: z, baseOpacity: opacity, phase: index * 1.37 + rng.range(0, 1) });
  });

  return { geometry, baseX, baseZ, position, normalMap, reflections };
}

export function createLandscape(materials, textures) {
  const group = new THREE.Group();
  group.name = 'landscape';
  texturesStoneMap = textures.stone.clone();
  texturesStoneMap.wrapS = THREE.RepeatWrapping;
  texturesStoneMap.wrapT = THREE.RepeatWrapping;
  texturesStoneMap.repeat.set(2.6, 2.6);
  texturesStoneMap.needsUpdate = true;

  const rng = makeRng(20260718);
  buildTerrain(group);
  buildSeabed(group, materials, makeRng(8871));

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
    water.normalMap.offset.x = time * 0.012;
    water.normalMap.offset.y = time * 0.008;

    for (const item of water.reflections) {
      const shimmer = 0.72 + 0.28 * Math.sin(time * 1.75 + item.phase);
      item.mesh.material.opacity = item.baseOpacity * shimmer;
      item.mesh.position.x = item.baseX + Math.sin(time * 0.64 + item.phase) * 0.013;
      item.mesh.position.z = item.baseZ + Math.cos(time * 0.52 + item.phase * 1.3) * 0.008;
    }
  }

  return { group, update };
}
