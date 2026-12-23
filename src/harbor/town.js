import * as THREE from 'three';
import { inspectLabel } from './catalog.js';
import { GLASS_HALF, PEAK, WATER_Y, terrainHeight } from './landscape.js';
import { GeometryBatcher, TAU, clamp, cylinderBetween, lerp, makeRng } from './utils.js';
import { createBoats } from './boats.js';

const box = (w, h, d) => new THREE.BoxGeometry(w, h, d);
const sphere = new THREE.SphereGeometry(1, 8, 6);
const unitCylinder = new THREE.CylinderGeometry(1, 1, 1, 10);

const MAIN_DECK_Y = 0.55;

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

function addWindow(batch, materials, { w = 0.13, h = 0.17, lit = false, trimMat = materials.trim, shutters = false, shutterMat = materials.walls.redDeep } = {}) {
  const frame = 0.026;
  batch.add(box(w, h, 0.014), lit ? materials.windowLit : materials.windowGlass, { position: [0, 0, 0.011] });
  batch.add(box(w + 0.052, frame, 0.036), trimMat, { position: [0, h / 2 + 0.008, 0.018] });
  batch.add(box(w + 0.052, frame, 0.036), trimMat, { position: [0, -h / 2 - 0.008, 0.018] });
  batch.add(box(frame, h + 0.04, 0.036), trimMat, { position: [-w / 2 - 0.008, 0, 0.018] });
  batch.add(box(frame, h + 0.04, 0.036), trimMat, { position: [w / 2 + 0.008, 0, 0.018] });
  batch.add(box(0.014, h, 0.026), trimMat, { position: [0, 0, 0.026] });
  batch.add(box(w, 0.012, 0.026), trimMat, { position: [0, h * 0.08, 0.026] });
  batch.add(box(w + 0.075, 0.028, 0.062), trimMat, { position: [0, -h / 2 - 0.03, 0.032] });

  if (shutters) {
    const sw = w * 0.32;
    for (const side of [-1, 1]) {
      const cx = side * (w / 2 + sw / 2 + 0.035);
      batch.add(box(sw, h + 0.026, 0.028), shutterMat, { position: [cx, 0, 0.02] });
      for (const sy of [-0.24, 0.24]) {
        batch.add(box(sw * 0.76, 0.012, 0.014), materials.trimShade, { position: [cx, sy * h, 0.04] });
      }
    }
  }
}

function placeWindow(batch, materials, x, y, z, rotationY = 0, options = {}) {
  batch.withTransform({ position: [x, y, z], rotation: [0, rotationY, 0] }, () => addWindow(batch, materials, options));
}

function addDoor(batch, materials, { w = 0.11, h = 0.225, material = materials.doorWood, trimMat = materials.trim, double = false } = {}) {
  batch.add(box(w, h, 0.026), material, { position: [0, 0, 0.015] });
  const panelW = double ? w * 0.36 : w * 0.6;
  const panelX = double ? w * 0.22 : 0;
  for (const side of double ? [-1, 1] : [0]) {
    const cx = side * panelX;
    batch.add(box(panelW, h * 0.29, 0.014), materials.crateBand, { position: [cx, h * 0.2, 0.032] });
    batch.add(box(panelW, h * 0.32, 0.014), materials.crateBand, { position: [cx, -h * 0.17, 0.032] });
  }
  batch.add(box(w + 0.052, 0.03, 0.044), trimMat, { position: [0, h / 2 + 0.015, 0.008] });
  batch.add(box(0.03, h + 0.04, 0.044), trimMat, { position: [-w / 2 - 0.015, 0, 0.008] });
  batch.add(box(0.03, h + 0.04, 0.044), trimMat, { position: [w / 2 + 0.015, 0, 0.008] });
  batch.add(box(w + 0.09, 0.032, 0.08), trimMat, { position: [0, -h / 2 - 0.016, 0.026] });
  batch.add(sphere, materials.brass, { position: [double ? 0.012 : w * 0.31, -0.005, 0.05], scale: [0.011, 0.011, 0.011] });
  if (double) {
    batch.add(box(0.012, h * 0.92, 0.015), materials.crateBand, { position: [0, 0, 0.034] });
  }
}

function placeDoor(batch, materials, x, y, z, rotationY = 0, options = {}) {
  batch.withTransform({ position: [x, y, z], rotation: [0, rotationY, 0] }, () => addDoor(batch, materials, options));
}

function addChimney(batch, materials, x, z, wallHeight, roofRise, extra = 0.15) {
  const top = wallHeight + roofRise + extra;
  const bottom = wallHeight + roofRise * 0.2;
  const height = top - bottom;
  batch.add(box(0.086, height, 0.086), materials.chimney, { position: [x, bottom + height / 2, z] });
  batch.add(box(0.112, 0.028, 0.112), materials.stoneDark, { position: [x, top + 0.014, z] });
  batch.add(box(0.052, 0.03, 0.052), materials.roofRidge, { position: [x, top + 0.04, z] });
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
    ridgeAlong = 'x', floorY: floorOverride, chimneys = [], features,
  } = spec;
  const ground = terrainHeight(x, z);
  const floorY = floorOverride ?? ground + 0.13;
  const Y0 = floorY + 0.06;

  // Stone footing runs down into the island so it never floats on a slope.
  const footingBottom = Math.min(ground - 0.12, floorY - 0.16);
  const footingTop = Y0;
  batch.add(box(width + 0.09, footingTop - footingBottom, depth + 0.09), materials.foundation, {
    position: [x, (footingBottom + footingTop) / 2, z],
    rotation: [0, rotY, 0],
  });
  batch.add(box(width + 0.135, 0.04, depth + 0.135), materials.stoneLight, {
    position: [x, Y0 - 0.02, z],
    rotation: [0, rotY, 0],
  });

  batch.withTransform({ position: [x, Y0, z], rotation: [0, rotY, 0] }, () => {
    const wallMat = materials.walls[wall];
    batch.add(box(width, wallHeight, depth), wallMat, { position: [0, wallHeight / 2, 0] });

    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        batch.add(box(0.034, wallHeight + 0.006, 0.034), materials.trim, {
          position: [sx * (width / 2 - 0.013), wallHeight / 2 + 0.003, sz * (depth / 2 - 0.013)],
        });
      }
    }

    const friezeY = wallHeight + 0.002;
    batch.add(box(width + 0.028, 0.03, depth + 0.028), materials.trim, { position: [0, friezeY, 0] });

    if (ridgeAlong === 'x') {
      const halfSpan = depth / 2;
      batch.add(makeGableEndsGeometry(width, halfSpan, roofRise, wallHeight), wallMat, { position: [0, wallHeight, 0] });
      batch.add(makeRoofGeometry(width, halfSpan, roofRise), materials.roof, { position: [0, wallHeight, 0] });
      batch.add(box(width + 0.17, 0.042, 0.068), materials.roofRidge, { position: [0, wallHeight + roofRise + 0.006, 0] });

      const angle = Math.atan2(roofRise, halfSpan);
      const boardLength = Math.hypot(roofRise, halfSpan) + 0.105;
      for (const ex of [-1, 1]) {
        for (const side of [-1, 1]) {
          batch.add(box(0.04, 0.062, boardLength), materials.trim, {
            position: [ex * (width / 2 + 0.064), wallHeight + roofRise / 2 - 0.012, side * (halfSpan / 2 + 0.035)],
            rotation: [side * angle, 0, 0],
          });
        }
      }
    } else {
      const halfSpan = width / 2;
      batch.add(makeGableEndsGeometry(depth, halfSpan, roofRise, wallHeight), wallMat, {
        position: [0, wallHeight, 0],
        rotation: [0, Math.PI / 2, 0],
      });
      batch.add(makeRoofGeometry(depth, halfSpan, roofRise), materials.roof, {
        position: [0, wallHeight, 0],
        rotation: [0, Math.PI / 2, 0],
      });
      batch.add(box(0.068, 0.042, depth + 0.17), materials.roofRidge, { position: [0, wallHeight + roofRise + 0.006, 0] });

      const angle = Math.atan2(roofRise, halfSpan);
      const boardLength = Math.hypot(roofRise, halfSpan) + 0.105;
      for (const ez of [-1, 1]) {
        for (const side of [-1, 1]) {
          batch.add(box(boardLength, 0.062, 0.04), materials.trim, {
            position: [side * (halfSpan / 2 + 0.035), wallHeight + roofRise / 2 - 0.012, ez * (depth / 2 + 0.064)],
            rotation: [0, 0, -side * angle],
          });
        }
      }
    }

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
      });
    }
  });
}

function buildTownHouses(batch, materials, rng) {
  const win = (x, y, z, rot, opts) => placeWindow(batch, materials, x, y, z, rot, opts);
  const door = (x, y, z, opts) => placeDoor(batch, materials, x, y, z, 0, opts);

  // 1 — the two-storey ochre merchant's house, dominating the upper terrace.
  addHouse(batch, materials, {
    inspectId: 'house-ochre',
    x: -0.17, z: -0.34, width: 0.74, depth: 0.56, wallHeight: 0.62, roofRise: 0.34,
    wall: 'yellow', ridgeAlong: 'x', rotY: -0.09,
    chimneys: [[-0.23, -0.075], [0.2, -0.095, 0.12]],
    features: ({ halfW, halfD, wallHeight }) => {
      const fz = halfD + 0.002;
      door(-0.255, 0.137, fz, { w: 0.112, h: 0.245 });
      win(-0.07, 0.305, fz, 0, { w: 0.112, h: 0.16, shutters: true });
      win(0.185, 0.305, fz, 0, { w: 0.112, h: 0.16, shutters: true });
      [-0.26, -0.09, 0.08, 0.245].forEach((px, index) => {
        win(px, 0.475, fz, 0, { w: 0.09, h: 0.152, lit: index === 2 });
      });
      for (const [pz, lit] of [[-0.13, false], [0.115, true]]) {
        win(halfW + 0.002, 0.305, pz, Math.PI / 2, { w: 0.098, h: 0.155 });
      }
      win(halfW + 0.002, 0.475, -0.12, Math.PI / 2, { w: 0.088, h: 0.145 });
      win(halfW + 0.002, 0.475, 0.095, Math.PI / 2, { w: 0.088, h: 0.145 });
      win(halfW + 0.003, wallHeight + 0.112, 0, Math.PI / 2, { w: 0.074, h: 0.086 });
      win(-halfW - 0.002, 0.475, -0.1, -Math.PI / 2, { w: 0.085, h: 0.14 });
      win(-halfW - 0.002, 0.475, 0.085, -Math.PI / 2, { w: 0.085, h: 0.14 });
      win(-halfW - 0.003, wallHeight + 0.112, 0, -Math.PI / 2, { w: 0.074, h: 0.086 });
      for (const px of [-0.17, 0.17]) win(px, 0.305, -fz, Math.PI, { w: 0.095, h: 0.15 });
    },
  });

  // 2 — red harbour warehouse, tucked against the ochre house.
  addHouse(batch, materials, {
    inspectId: 'house-warehouse',
    x: -0.61, z: 0.43, width: 0.39, depth: 0.47, wallHeight: 0.36, roofRise: 0.22,
    wall: 'red', ridgeAlong: 'x', rotY: 0.05, floorY: 0.51,
    chimneys: [[0.075, -0.07]],
    features: ({ halfW, halfD, wallHeight }) => {
      const fz = halfD + 0.002;
      door(-0.078, 0.125, fz, { w: 0.1, h: 0.22 });
      win(0.075, 0.2, fz, 0, { w: 0.108, h: 0.143 });
      win(-halfW - 0.002, 0.205, 0.02, -Math.PI / 2, { w: 0.105, h: 0.14, shutters: false });
      win(halfW + 0.003, wallHeight + 0.075, 0, Math.PI / 2, { w: 0.066, h: 0.076 });
      win(-halfW - 0.003, wallHeight + 0.075, 0, -Math.PI / 2, { w: 0.066, h: 0.076 });
    },
  });

  // 3 & 4 — twin red cabins directly on the main boardwalk.
  addHouse(batch, materials, {
    inspectId: 'house-west-cabin',
    x: 0.28, z: 0.59, width: 0.285, depth: 0.29, wallHeight: 0.35, roofRise: 0.21,
    wall: 'redDeep', ridgeAlong: 'x', rotY: 0.035, floorY: 0.50,
    chimneys: [[-0.05, -0.05, 0.11]],
    features: ({ halfW, halfD, wallHeight }) => {
      const fz = halfD + 0.002;
      door(-0.058, 0.118, fz, { w: 0.098, h: 0.208 });
      win(0.064, 0.205, fz, 0, { w: 0.098, h: 0.135 });
      win(halfW + 0.002, 0.21, -0.025, Math.PI / 2, { w: 0.085, h: 0.125 });
      win(-halfW - 0.002, 0.21, 0.0, -Math.PI / 2, { w: 0.085, h: 0.125 });
      win(halfW + 0.003, wallHeight + 0.073, 0, Math.PI / 2, { w: 0.064, h: 0.076 });
      win(-halfW - 0.003, wallHeight + 0.073, 0, -Math.PI / 2, { w: 0.064, h: 0.076 });
    },
  });

  addHouse(batch, materials, {
    inspectId: 'house-east-cabin',
    x: 0.72, z: 0.59, width: 0.30, depth: 0.29, wallHeight: 0.36, roofRise: 0.22,
    wall: 'red', ridgeAlong: 'x', rotY: -0.04, floorY: 0.49,
    chimneys: [[0.055, -0.055, 0.12]],
    features: ({ halfW, halfD, wallHeight }) => {
      const fz = halfD + 0.002;
      door(0.06, 0.122, fz, { w: 0.095, h: 0.213 });
      win(-0.064, 0.21, fz, 0, { w: 0.1, h: 0.138 });
      win(-halfW - 0.002, 0.21, -0.015, -Math.PI / 2, { w: 0.085, h: 0.125 });
      win(halfW + 0.002, 0.21, 0.01, Math.PI / 2, { w: 0.085, h: 0.125 });
      win(halfW + 0.003, wallHeight + 0.076, 0, Math.PI / 2, { w: 0.066, h: 0.078 });
      win(-halfW - 0.003, wallHeight + 0.076, 0, -Math.PI / 2, { w: 0.066, h: 0.078 });
    },
  });

  // 5 & 6 — two small pitched-roof houses standing just behind the boardwalk.
  addHouse(batch, materials, {
    inspectId: 'house-yellow-lane',
    x: 0.56, z: -0.17, width: 0.27, depth: 0.27, wallHeight: 0.33, roofRise: 0.19,
    wall: 'yellow', ridgeAlong: 'x', rotY: 0.035,
    chimneys: [[-0.04, -0.055, 0.11]],
    features: ({ halfW, halfD, wallHeight }) => {
      const fz = halfD + 0.002;
      win(-0.061, 0.195, fz, 0, { w: 0.082, h: 0.126, shutters: true, shutterMat: materials.walls.redDeep });
      door(0.073, 0.112, fz, { w: 0.085, h: 0.205 });
      win(halfW + 0.002, 0.195, -0.025, Math.PI / 2, { w: 0.085, h: 0.122 });
      win(-halfW - 0.002, 0.195, 0.0, -Math.PI / 2, { w: 0.085, h: 0.122 });
      win(halfW + 0.003, wallHeight + 0.064, 0, Math.PI / 2, { w: 0.06, h: 0.07 });
      win(-halfW - 0.003, wallHeight + 0.064, 0, -Math.PI / 2, { w: 0.06, h: 0.07 });
    },
  });

  addHouse(batch, materials, {
    inspectId: 'house-red-lane',
    x: 0.995, z: -0.18, width: 0.29, depth: 0.285, wallHeight: 0.34, roofRise: 0.21,
    wall: 'redWarm', ridgeAlong: 'x', rotY: -0.05,
    chimneys: [[0.04, -0.06, 0.12]],
    features: ({ halfW, halfD, wallHeight }) => {
      const fz = halfD + 0.002;
      door(-0.062, 0.113, fz, { w: 0.09, h: 0.207 });
      win(0.063, 0.2, fz, 0, { w: 0.1, h: 0.132 });
      win(-halfW - 0.002, 0.2, -0.02, -Math.PI / 2, { w: 0.088, h: 0.128, lit: false });
      win(halfW + 0.002, 0.2, -0.01, Math.PI / 2, { w: 0.088, h: 0.128 });
      win(halfW + 0.003, wallHeight + 0.069, 0, Math.PI / 2, { w: 0.063, h: 0.074 });
      win(-halfW - 0.003, wallHeight + 0.069, 0, -Math.PI / 2, { w: 0.063, h: 0.074 });
    },
  });

  // 7 — the little ivory cottage pressed between red gable house and heather cliff.
  addHouse(batch, materials, {
    inspectId: 'house-ivory',
    x: 1.57, z: 0.34, width: 0.40, depth: 0.44, wallHeight: 0.35, roofRise: 0.25,
    wall: 'white', ridgeAlong: 'z', rotY: 0.02, floorY: 0.60,
    chimneys: [[0.085, -0.1, 0.1]],
    features: ({ halfW, halfD, wallHeight }) => {
      const fz = halfD + 0.002;
      door(-0.07, 0.12, fz, { w: 0.1, h: 0.215, material: materials.woodBeam });
      win(0.078, 0.2, fz, 0, { w: 0.128, h: 0.148 });
      win(0, wallHeight + 0.085, fz, 0, { w: 0.074, h: 0.086 });
      for (const pz of [-0.105, 0.09]) win(-halfW - 0.002, 0.205, pz, -Math.PI / 2, { w: 0.105, h: 0.14 });
      win(halfW + 0.002, 0.205, 0.0, Math.PI / 2, { w: 0.105, h: 0.14 });
      win(-halfW - 0.003, wallHeight + 0.09, 0, -Math.PI / 2, { w: 0.07, h: 0.08 });
      win(halfW + 0.003, wallHeight + 0.09, 0, Math.PI / 2, { w: 0.07, h: 0.08 });
    },
  });

  // 8 — hero red gable house on the eastern terrace.
  addHouse(batch, materials, {
    inspectId: 'house-hero-gable',
    x: 1.54, z: -0.51, width: 0.68, depth: 0.56, wallHeight: 0.44, roofRise: 0.39,
    wall: 'red', ridgeAlong: 'z', rotY: -0.13,
    chimneys: [[0.155, -0.08, 0.13]],
    features: ({ halfW, halfD, wallHeight }) => {
      const fz = halfD + 0.002;
      door(0, 0.125, fz, { w: 0.112, h: 0.228, material: materials.doorWood });
      win(-0.208, 0.228, fz, 0, { w: 0.132, h: 0.165 });
      win(0.208, 0.228, fz, 0, { w: 0.132, h: 0.165, lit: true });
      for (const px of [-0.1, 0.1]) win(px, 0.538, fz, 0, { w: 0.074, h: 0.09 });
      // A small round-ish gable vent under the ridge.
      batch.add(box(0.055, 0.055, 0.02), materials.trim, { position: [0, wallHeight + 0.255, fz + 0.01] });
      batch.add(box(0.035, 0.035, 0.014), materials.windowGlass, { position: [0, wallHeight + 0.255, fz + 0.024] });
      for (const pz of [-0.14, 0.075]) {
        win(-halfW - 0.002, 0.23, pz, -Math.PI / 2, { w: 0.125, h: 0.162 });
        win(halfW + 0.002, 0.23, pz, Math.PI / 2, { w: 0.125, h: 0.162 });
      }
      win(0, wallHeight + 0.105, -halfD - 0.002, Math.PI, { w: 0.07, h: 0.082 });
      for (const px of [-0.19, 0.19]) win(px, 0.23, -halfD - 0.002, Math.PI, { w: 0.12, h: 0.155 });
    },
  });

  // 9 — red boathouse on the raised heather-cove landing.
  addHouse(batch, materials, {
    inspectId: 'house-boathouse',
    x: 1.68, z: 1.57, width: 0.45, depth: 0.5, wallHeight: 0.37, roofRise: 0.235,
    wall: 'redDeep', ridgeAlong: 'z', rotY: 0.045, floorY: 0.535,
    chimneys: [[0.1, -0.12, 0.11]],
    features: ({ halfW, halfD, wallHeight }) => {
      const fz = halfD + 0.002;
      door(-0.062, 0.128, fz, { w: 0.124, h: 0.232, material: materials.doorWood });
      win(0.095, 0.198, fz, 0, { w: 0.102, h: 0.138 });
      win(0, wallHeight + 0.083, fz, 0, { w: 0.068, h: 0.078 });
      for (const pz of [-0.085, 0.11]) win(-halfW - 0.002, 0.205, pz, -Math.PI / 2, { w: 0.112, h: 0.146 });
      win(halfW + 0.002, 0.205, 0.03, Math.PI / 2, { w: 0.108, h: 0.142 });
      win(halfW + 0.003, wallHeight + 0.083, 0, Math.PI / 2, { w: 0.066, h: 0.077 });
      win(-halfW - 0.003, wallHeight + 0.083, 0, -Math.PI / 2, { w: 0.066, h: 0.077 });
    },
  });

  // A handful of flat stepping stones up to the cove landing.
  const steps = [
    [1.53, 0.72], [1.58, 0.84], [1.60, 0.955],
  ];
  batch.withScope('dock-stone-steps', () => {
    steps.forEach(([sx, sz], index) => {
      batch.add(box(0.16, 0.035, 0.085), index % 2 ? materials.stoneMid : materials.stoneLight, {
        position: [sx + rng.range(-0.01, 0.01), terrainHeight(sx, sz) + 0.018, sz],
        rotation: [rng.range(-0.03, 0.03), rng.range(-0.18, 0.18), 0],
      });
    });
  });
}

function addCrate(batch, materials, { x, y, z, rotY = 0, size = [0.105, 0.095, 0.1] }) {
  const [sx, sy, sz] = size;
  batch.withTransform({ position: [x, y, z], rotation: [0, rotY, 0] }, () => {
    batch.add(box(sx * 0.94, sy * 0.94, sz * 0.94), materials.crate, { position: [0, sy / 2, 0] });
    const band = 0.015;
    for (const bx of [-1, 1]) {
      for (const bz of [-1, 1]) {
        batch.add(box(band, sy + 0.004, band), materials.crateBand, { position: [bx * (sx / 2 - band * 0.4), sy / 2, bz * (sz / 2 - band * 0.4)] });
      }
    }
    for (const by of [0.012, sy - 0.012]) {
      for (const bz of [-1, 1]) {
        batch.add(box(sx + 0.005, band, band), materials.crateBand, { position: [0, by, bz * (sz / 2 - band * 0.3)] });
      }
      for (const bx of [-1, 1]) {
        batch.add(box(band, band, sz + 0.005), materials.crateBand, { position: [bx * (sx / 2 - band * 0.3), by, 0] });
      }
    }
    // A diagonal batten on the front and back makes the box read as a crate.
    for (const bz of [-1, 1]) {
      batch.add(box(Math.hypot(sx, sy) * 0.88, 0.013, band * 0.7), materials.crateBand, {
        position: [0, sy / 2, bz * (sz / 2 - 0.001)],
        rotation: [0, 0, bz * Math.atan2(sy, sx)],
      });
    }
  });
}

function addBarrel(batch, materials, { x, y, z, scale = 1 }) {
  batch.withTransform({ position: [x, y, z] }, () => {
    batch.add(unitCylinder, materials.woodBeam, { position: [0, 0.056 * scale, 0], scale: [0.05 * scale, 0.112 * scale, 0.05 * scale] });
    const ring = new THREE.TorusGeometry(1, 0.1, 4, 14);
    for (const hy of [0.027, 0.086]) {
      batch.add(ring, materials.iron, {
        position: [0, hy * scale, 0],
        rotation: [Math.PI / 2, 0, 0],
        scale: [(0.05 + (hy === 0.086 ? 0.003 : -0.004)) * scale, (0.05 + (hy === 0.086 ? 0.003 : -0.004)) * scale, 0.004 * scale],
      });
    }
    batch.add(ring, materials.woodBeamDark, {
      position: [0, 0.11 * scale, 0],
      rotation: [Math.PI / 2, 0, 0],
      scale: [0.044 * scale, 0.044 * scale, 0.006 * scale],
    });
  });
}

function addBollard(batch, materials, { x, y, z, height = 0.12, radius = 0.03, rope = false }) {
  batch.add(unitCylinder, materials.woodBeam, { position: [x, y + height / 2, z], scale: [radius, height, radius] });
  batch.add(sphere, materials.woodBeamDark, { position: [x, y + height + 0.003, z], scale: [radius * 1.08, radius * 0.6, radius * 1.08] });
  if (rope) {
    const ring = new THREE.TorusGeometry(1, 0.19, 5, 12);
    batch.add(ring, materials.rope, {
      position: [x, y + height * 0.63, z],
      rotation: [Math.PI / 2, 0, 0],
      scale: [radius * 1.18, radius * 1.18, radius * 1.18],
    });
  }
}

function addPlankPath(batch, materials, nodes, width, rng, options = {}) {
  const plankMaterials = [materials.woodPlankA, materials.woodPlankA, materials.woodPlankB, materials.woodPlankB, materials.woodPlankC];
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

    batch.withTransform({ position: [midX, baseY, midZ], rotation: [0, yaw, 0] }, () => {
      // Two longitudinal stringers under the decking.
      for (const sx of [-1, 1]) {
        batch.add(box(0.058, 0.075, length + 0.022), materials.woodBeam, {
          position: [sx * width * 0.31, -0.059, 0],
        });
      }

      // A ragged run of individual planks with slightly irregular overhangs.
      const count = Math.max(2, Math.round(length / 0.068));
      for (let k = 0; k < count; k += 1) {
        const lz = -length / 2 + ((k + 0.5) * length) / count;
        const plankWidth = width + rng.range(-0.014, 0.025) + (k % 3 === 1 ? rng.range(-0.008, 0.008) : 0);
        batch.add(box(plankWidth, 0.038, (length / count) - 0.009), rng.pick(plankMaterials), {
          position: [rng.range(-0.011, 0.011), localYAt(lz) - 0.019, lz],
          rotation: [0, rng.range(-0.02, 0.02), rng.range(-0.012, 0.012)],
        });
      }

      // Timber piles on both edges, stepping down through the water surface.
      const bays = Math.max(1, Math.round(length / 0.245));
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
        }
      }
    });
  }
}

function addRectDeck(batch, materials, { x, z, width, depth, y, rng, postGrid = [4, 4] }) {
  const plankMaterials = [materials.woodPlankA, materials.woodPlankB, materials.woodPlankA, materials.woodPlankC, materials.woodPlankB];
  batch.withTransform({ position: [x, y, z] }, () => {
    const count = Math.round(depth / 0.07);
    const step = depth / count;
    for (let k = 0; k < count; k += 1) {
      const lz = -depth / 2 + (k + 0.5) * step;
      batch.add(box(width + rng.range(-0.018, 0.014), 0.04, step - 0.009), rng.pick(plankMaterials), {
        position: [rng.range(-0.008, 0.008), -0.02, lz],
        rotation: [0, rng.range(-0.014, 0.014), 0],
      });
    }
    for (const sx of [-1, 1]) {
      batch.add(box(0.062, 0.08, depth + 0.01), materials.woodBeam, { position: [sx * width * 0.3, -0.062, 0] });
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
        }
      }
    }
    // Cross joists under the planks.
    for (const lz of [-depth / 2 + 0.07, 0, depth / 2 - 0.07]) {
      batch.add(box(width - 0.02, 0.058, 0.052), materials.woodBeam, { position: [0, -0.061, lz] });
    }
  });
}

function addLanternPole(batch, materials, { x, y, z, height = 0.4, arm = 0.02 }) {
  batch.withTransform({ position: [x, y, z] }, () => {
    batch.add(new THREE.CylinderGeometry(0.026, 0.036, 0.055, 8), materials.iron, { position: [0, 0.0275, 0] });
    batch.add(new THREE.CylinderGeometry(0.011, 0.016, height, 8), materials.iron, { position: [0, height / 2, 0] });
    batch.add(box(0.088, 0.014, 0.088), materials.iron, { position: [0, height + 0.008, 0] });
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        batch.add(box(0.011, 0.095, 0.011), materials.iron, {
          position: [sx * 0.035 + arm, height + 0.062, sz * 0.035],
        });
      }
    }
    batch.add(box(0.062, 0.078, 0.062), materials.dockLampGlow, { position: [arm, height + 0.06, 0] });
    const cap = new THREE.ConeGeometry(0.07, 0.054, 4, 1);
    batch.add(cap, materials.iron, { position: [arm, height + 0.137, 0], rotation: [0, Math.PI / 4, 0] });
    batch.add(new THREE.ConeGeometry(0.02, 0.03, 6), materials.iron, { position: [arm, height + 0.178, 0] });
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
  batch.withScope('dock-main', () => addPlankPath(batch, materials, mainPath, 0.295, rng));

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

  // Mooring bollards along the water-facing edges.
  const bollards = [
    [-0.59, 0.586, 0.84, 0.105, true],
    [-0.24, 0.567, 0.93, 0.1, false],
    [0.14, 0.552, 1.0, 0.11, true],
    [0.64, 0.535, 1.006, 0.105, true],
    [0.92, 0.552, 0.965, 0.1, false],
    [-0.085, 0.505, 1.275, 0.095, true],
    [0.06, 0.505, 1.275, 0.095, false],
    [-0.59, 0.50, 1.205, 0.09, true],
    [1.315, 0.57, 1.86, 0.12, true],
    [2.04, 0.57, 1.86, 0.12, true],
    [2.04, 0.57, 1.14, 0.11, false],
  ];
  batch.withScope('dock-bollards', () => {
    bollards.forEach(([x, y, z, height, rope]) => addBollard(batch, materials, { x, y, z, height, radius: 0.031, rope }));
  });

  // Cargo clustered in gaps where it does not obstruct a door.
  batch.withScope('dock-cargo', () => {
    addCrate(batch, materials, { x: -0.37, y: 0.556, z: 0.842, rotY: 0.12, size: [0.108, 0.095, 0.1] });
    addCrate(batch, materials, { x: -0.375, y: 0.651, z: 0.847, rotY: -0.16, size: [0.078, 0.07, 0.075] });
    addCrate(batch, materials, { x: 0.475, y: 0.542, z: 0.89, rotY: -0.08, size: [0.1, 0.09, 0.096] });
    addBarrel(batch, materials, { x: 0.535, y: 0.542, z: 0.925, scale: 0.85 });
    addBarrel(batch, materials, { x: 0.89, y: 0.535, z: 0.875, scale: 0.95 });
    addCrate(batch, materials, { x: 0.958, y: 0.535, z: 0.855, rotY: 0.3, size: [0.09, 0.082, 0.086] });
    addCrate(batch, materials, { x: 1.105, y: 0.542, z: 0.95, rotY: -0.2, size: [0.1, 0.088, 0.094] });
    addCrate(batch, materials, { x: 1.118, y: 0.63, z: 0.955, rotY: 0.08, size: [0.076, 0.065, 0.072] });

    // Boathouse apron cargo.
    addCrate(batch, materials, { x: 1.385, y: 0.57, z: 1.73, rotY: 0.14, size: [0.112, 0.1, 0.104] });
    addCrate(batch, materials, { x: 1.39, y: 0.67, z: 1.735, rotY: -0.12, size: [0.08, 0.074, 0.078] });
    addBarrel(batch, materials, { x: 1.385, y: 0.57, z: 1.49, scale: 0.96 });
    addBarrel(batch, materials, { x: 1.39, y: 0.57, z: 1.59, scale: 0.88 });
    addCrate(batch, materials, { x: 1.985, y: 0.57, z: 1.73, rotY: -0.24, size: [0.102, 0.092, 0.098] });
    addCrate(batch, materials, { x: 1.97, y: 0.57, z: 1.12, rotY: 0.18, size: [0.095, 0.085, 0.09] });
    addCrate(batch, materials, { x: 1.51, y: 0.57, z: 1.853, rotY: 0.06, size: [0.088, 0.078, 0.083] });
    addBarrel(batch, materials, { x: 1.87, y: 0.57, z: 1.865, scale: 0.86 });
  });

  // A coil of rope on the main deck.
  batch.withScope('dock-rope', () => {
    for (const [r, yy] of [[0.046, 0.548], [0.033, 0.558], [0.02, 0.566]]) {
      const coil = new THREE.TorusGeometry(r, 0.011, 5, 16);
      batch.add(coil, materials.rope, { position: [0.64, yy, 0.835], rotation: [Math.PI / 2, 0, rng.range(0, TAU)] });
    }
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
    // Heavy octagonal footing beds the tower into the flat summit terrace.
    batch.add(new THREE.CylinderGeometry(0.288, 0.33, 0.16, 8), materials.foundation, { position: [0, baseY + 0.02, 0], rotation: [0, Math.PI / 8, 0] });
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

    // Windows sit in the white bands, facing several directions.
    const windowRows = [
      { t: 0.23, angles: [0.28, 2.2, 4.15] },
      { t: 0.535, angles: [0.86, 2.95, 5.05] },
      { t: 0.812, angles: [0.1, 1.75, 3.65, 5.5] },
    ];
    windowRows.forEach(({ t, angles }) => {
      const y = towerBase + 0.045 + t * (towerHeight - 0.045);
      angles.forEach((angle, index) => {
        const radius = radiusAt(t) + 0.002;
        batch.withTransform({ position: [Math.sin(angle) * radius, y, Math.cos(angle) * radius], rotation: [0, angle, 0] }, () => {
          addWindow(batch, materials, { w: 0.033, h: 0.068, trimMat: materials.trim });
        });
      });
    });

    // Arched timber door in a painted frame at the foot of the tower.
    const doorY = towerBase + 0.1;
    const doorRadius = radiusAt(0.07) + 0.002;
    batch.withTransform({ position: [Math.sin(doorAngle) * doorRadius, doorY, Math.cos(doorAngle) * doorRadius], rotation: [0, doorAngle, 0] }, () => {
      addDoor(batch, materials, { w: 0.068, h: 0.125, material: materials.doorWood });
      batch.add(box(0.09, 0.044, 0.03), materials.doorWood, { position: [0, 0.0625, 0.024], rotation: [0, 0, 0] });
    });

    // Two worn stone treads down from the door onto the grassy crown.
    for (let i = 0; i < 2; i += 1) {
      const r = 0.253 + i * 0.048;
      batch.add(box(0.13, 0.04, 0.07), i === 0 ? materials.stoneLight : materials.stoneMid, {
        position: [Math.sin(doorAngle) * r, towerBase - 0.018 - i * 0.034, Math.cos(doorAngle) * r],
        rotation: [0, doorAngle, 0],
      });
    }

    // Iron gallery: deck, corbels, three rails and their balusters.
    batch.add(new THREE.CylinderGeometry(0.262, 0.257, 0.042, 28), materials.iron, { position: [0, galleryY + 0.021, 0] });
    batch.add(new THREE.CylinderGeometry(0.274, 0.274, 0.012, 28), materials.brassDark, { position: [0, galleryY + 0.006, 0] });
    batch.add(new THREE.CylinderGeometry(0.16, 0.15, 0.052, 20), materials.iron, { position: [0, galleryY + 0.066, 0] });
    for (let i = 0; i < 14; i += 1) {
      const angle = (i / 14) * TAU;
      batch.add(box(0.036, 0.062, 0.04), materials.iron, {
        position: [Math.sin(angle) * 0.202, galleryY - 0.025, Math.cos(angle) * 0.202],
        rotation: [0, angle, 0],
      });
    }
    const railY0 = galleryY + 0.042;
    for (const [radius, tube, y] of [[0.257, 0.0075, railY0 + 0.165], [0.255, 0.0048, railY0 + 0.095], [0.256, 0.005, railY0 + 0.03]]) {
      const ringGeometry = new THREE.TorusGeometry(radius, tube, 6, 48);
      batch.add(ringGeometry, materials.iron, { position: [0, y, 0], rotation: [Math.PI / 2, 0, 0] });
    }
    for (let i = 0; i < 18; i += 1) {
      const angle = (i / 18) * TAU;
      batch.add(new THREE.CylinderGeometry(0.0052, 0.0052, 0.16, 5), i % 3 === 0 ? materials.brassDark : materials.iron, {
        position: [Math.sin(angle) * 0.256, railY0 + 0.084, Math.cos(angle) * 0.256],
      });
    }

    // Lantern glazing bars, warm core and the cap with finial.
    const lanternY = galleryY + 0.092;
    const lanternH = 0.225;
    for (let i = 0; i < 8; i += 1) {
      const angle = (i / 8) * TAU;
      batch.add(box(0.012, lanternH + 0.012, 0.012), materials.iron, {
        position: [Math.sin(angle) * 0.124, lanternY + lanternH / 2, Math.cos(angle) * 0.124],
        rotation: [0, angle, 0],
      });
    }
    const ringTop = new THREE.TorusGeometry(0.127, 0.011, 6, 32);
    batch.add(ringTop, materials.iron, { position: [0, lanternY + lanternH + 0.006, 0], rotation: [Math.PI / 2, 0, 0] });
    batch.add(ringTop, materials.iron, { position: [0, lanternY - 0.002, 0], rotation: [Math.PI / 2, 0, 0], scale: [1, 1, 0.9] });
    // Lantern core — a small glowing lighthouse lens.
    batch.add(new THREE.CylinderGeometry(0.036, 0.042, 0.118, 16), materials.lanternGlow, { position: [0, lanternY + lanternH / 2, 0] });
    batch.add(new THREE.CylinderGeometry(0.058, 0.058, 0.012, 16), materials.brassDark, { position: [0, lanternY + 0.048, 0] });
    batch.add(new THREE.CylinderGeometry(0.058, 0.058, 0.012, 16), materials.brassDark, { position: [0, lanternY + 0.128, 0] });

    const roofEaveY = lanternY + lanternH + 0.012;
    const roofApexY = roofEaveY + 0.155;
    batch.add(new THREE.ConeGeometry(0.178, 0.155, 28, 1, false), materials.iron, { position: [0, roofEaveY + 0.0775, 0] });
    batch.add(new THREE.TorusGeometry(0.171, 0.0075, 5, 32), materials.brassDark, { position: [0, roofEaveY + 0.004, 0], rotation: [Math.PI / 2, 0, 0] });
    batch.add(new THREE.ConeGeometry(0.028, 0.04, 12), materials.brassDark, { position: [0, roofApexY + 0.008, 0] });
    batch.add(sphere, materials.brass, { position: [0, roofApexY + 0.034, 0], scale: [0.02, 0.02, 0.02] });
    batch.add(unitCylinder, materials.iron, { position: [0, roofApexY + 0.095, 0], scale: [0.005, 0.115, 0.005] });
    batch.add(sphere, materials.brass, { position: [0, roofApexY + 0.158, 0], scale: [0.009, 0.009, 0.009] });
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
