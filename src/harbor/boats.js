import * as THREE from 'three';
import { WATER_Y } from './landscape.js';
import { GeometryBatcher, TAU, cylinderBetween, makeRng } from './utils.js';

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
  const buffers = new Map();

  const materialFor = (key) => {
    if (key === 'hull') return config.hullMaterial ?? materials.boatRed;
    if (key === 'white') return materials.boatWhite;
    return materials.boatRedDark;
  };
  const bufferFor = (key) => {
    if (!buffers.has(key)) buffers.set(key, { position: [], uv: [] });
    return buffers.get(key);
  };
  const tri = (key, a, b, c, ua = [0, 0], ub = [0, 0], uc = [0, 0]) => {
    const buffer = bufferFor(key);
    buffer.position.push(...a, ...b, ...c);
    buffer.uv.push(...ua, ...ub, ...uc);
  };
  const uvOf = (point) => [(point[0] + 0.47) / 0.6, (point[1] + 0.14) / 0.24];
  const flip = (key, a, b, c) => tri(key, a, c, b, uvOf(a), uvOf(c), uvOf(b));

  // Outer lapstrake hull: red sheer, ivory strake, dark keel.
  for (const side of [1, -1]) {
    for (let i = 0; i < STATIONS.length - 1; i += 1) {
      for (let r = 0; r < 7; r += 1) {
        const key = STRIP_MATERIALS[r];
        const A = rowPoint(STATIONS[i], r, side);
        const B = rowPoint(STATIONS[i + 1], r, side);
        const C = rowPoint(STATIONS[i + 1], r + 1, side);
        const D = rowPoint(STATIONS[i], r + 1, side);
        if (side === 1) {
          flip(key, A, C, B);
          flip(key, A, D, C);
        } else {
          tri(key, A, B, C, uvOf(A), uvOf(B), uvOf(C));
          tri(key, A, C, D, uvOf(A), uvOf(C), uvOf(D));
        }
      }
    }
  }

  // Transom closes the stern (both windings keep it watertight from every angle).
  for (let r = 0; r < 7; r += 1) {
    const key = STRIP_MATERIALS[r];
    const P0 = rowPoint(STATIONS[0], r, -1);
    const P1 = rowPoint(STATIONS[0], r + 1, -1);
    const S0 = rowPoint(STATIONS[0], r, 1);
    const S1 = rowPoint(STATIONS[0], r + 1, 1);
    flip(key, P0, P1, S1);
    flip(key, P0, S1, S0);
    tri(key, P0, S1, P1, uvOf(P0), uvOf(S1), uvOf(P1));
    tri(key, P0, S0, S1, uvOf(P0), uvOf(S0), uvOf(S1));
  }

  // Sun-bleached deck ribbon following the sheer line.
  for (let i = 0; i < STATIONS.length - 1; i += 1) {
    const a = STATIONS[i];
    const b = STATIONS[i + 1];
    const wlA = HALF_BEAM * a[1] - 0.017;
    const wlB = HALF_BEAM * b[1] - 0.017;
    const Li = [a[0], a[2] - 0.011, -wlA];
    const Ri = [a[0], a[2] - 0.011, wlA];
    const Lj = [b[0], b[2] - 0.011, -wlB];
    const Rj = [b[0], b[2] - 0.011, wlB];
    const uv = (p) => [(p[0] + 0.46) / 0.26, (p[2] / (2 * HALF_BEAM) + 0.5) * 0.8];
    tri('deck', Li, Ri, Rj, uv(Li), uv(Ri), uv(Rj));
    tri('deck', Li, Rj, Lj, uv(Li), uv(Rj), uv(Lj));
  }

  // Inner bulwarks rise above the deck and give the hull visible thickness.
  for (const side of [1, -1]) {
    for (let i = 0; i < STATIONS.length - 1; i += 1) {
      const a = STATIONS[i];
      const b = STATIONS[i + 1];
      const aOut = HALF_BEAM * a[1] - 0.008;
      const aIn = HALF_BEAM * a[1] - 0.026;
      const bOut = HALF_BEAM * b[1] - 0.008;
      const bIn = HALF_BEAM * b[1] - 0.026;
      const A = [a[0], a[2] - 0.004, side * aOut];
      const B = [b[0], b[2] - 0.004, side * bOut];
      const D = [a[0], a[2] - 0.053, side * aIn];
      const C = [b[0], b[2] - 0.053, side * bIn];
      const uv = (p) => [(p[0] + 0.46) / 0.35, (p[1] + 0.1) / 0.16];
      // Both windings: the inner face is seen from either side of the boat.
      tri('white', A, C, B, uv(A), uv(C), uv(B));
      tri('white', A, D, C, uv(A), uv(D), uv(C));
      tri('white', A, B, C, uv(A), uv(B), uv(C));
      tri('white', A, C, D, uv(A), uv(C), uv(D));
    }
  }

  // White-capped gunwales, keel bar and a buff rub strake.
  for (const side of [1, -1]) {
    for (let i = 0; i < STATIONS.length - 1; i += 1) {
      const a = rowPoint(STATIONS[i], 0, side);
      const b = rowPoint(STATIONS[i + 1], 0, side);
      const rail = cylinderBetween(a, b, 0.008, 7);
      batch.addWithMatrix(rail.geometry, materials.boatWhite, rail.matrix);
      const rubA = rowPoint(STATIONS[i], 1, side);
      const rubB = rowPoint(STATIONS[i + 1], 1, side);
      const strake = cylinderBetween([rubA[0], rubA[1] + 0.002, rubA[2] * 1.008], [rubB[0], rubB[1] + 0.002, rubB[2] * 1.008], 0.0055, 6);
      batch.addWithMatrix(strake.geometry, materials.mast, strake.matrix);
    }
  }
  batch.add(new THREE.BoxGeometry(0.88, 0.013, 0.024), materials.boatRedDark, { position: [0.015, -0.117, 0] });

  // Finalize hull buffers as one merged geometry per material.
  for (const [key, buffer] of buffers) {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(buffer.position, 3));
    geometry.setAttribute('uv', new THREE.Float32BufferAttribute(buffer.uv, 2));
    geometry.computeVertexNormals();
    batch.add(geometry, materialFor(key));
  }

  // Cabin, wheelhouse and roofs.
  const deckY = 0.056;
  const houseH = 0.074;
  const houseW = 0.122;
  const houseBase = deckY - 0.002;
  batch.add(new THREE.BoxGeometry(0.208, houseH, houseW), materials.boatWhite, { position: [-0.046, houseBase + houseH / 2, 0] });
  batch.add(new THREE.BoxGeometry(0.228, 0.017, houseW + 0.024), materials.boatRedDark, { position: [-0.046, houseBase + houseH + 0.006, 0] });
  batch.add(new THREE.BoxGeometry(0.034, 0.012, 0.1), materials.boatDeck, { position: [-0.19, deckY + 0.006, 0] });

  const pilotBase = houseBase + houseH + 0.012;
  const pilotH = 0.059;
  batch.add(new THREE.BoxGeometry(0.116, pilotH, houseW - 0.022), materials.boatWhite, { position: [0.018, pilotBase + pilotH / 2, 0] });
  batch.add(new THREE.BoxGeometry(0.138, 0.017, houseW + 0.004), materials.boatRedDark, { position: [0.018, pilotBase + pilotH + 0.006, 0] });
  batch.add(new THREE.BoxGeometry(0.12, 0.008, houseW - 0.018), materials.boatDeck, { position: [0.018, pilotBase + pilotH + 0.018, 0] });

  // Deckhouse windows: two panes a side and a sliding cabin door forward.
  for (const side of [-1, 1]) {
    for (const wx of [-0.083, -0.025]) {
      batch.add(new THREE.BoxGeometry(0.038, 0.024, 0.007), side === 1 && wx === -0.025 ? materials.windowLit : materials.windowGlass, {
        position: [wx, houseBase + 0.042, side * (houseW / 2 + 0.002)],
      });
      batch.add(new THREE.BoxGeometry(0.046, 0.006, 0.011), materials.trim, {
        position: [wx, houseBase + 0.028, side * (houseW / 2 + 0.004)],
      });
    }
    // Wheelhouse side lights.
    for (const wx of [0.0, 0.039]) {
      batch.add(new THREE.BoxGeometry(0.029, 0.026, 0.007), side === 1 && wx === 0.0 ? materials.windowLit : materials.windowGlass, {
        position: [wx, pilotBase + 0.032, side * ((houseW - 0.022) / 2 + 0.002)],
      });
    }
  }
  // Forward wheelhouse pane, warm with lamplight.
  batch.add(new THREE.BoxGeometry(0.008, 0.028, 0.061), materials.windowLit, { position: [0.079, pilotBase + 0.032, 0] });
  batch.add(new THREE.BoxGeometry(0.006, 0.004, 0.07), materials.trim, { position: [0.084, pilotBase + 0.017, 0] });
  batch.add(new THREE.BoxGeometry(0.009, 0.031, 0.03), materials.boatRedDark, { position: [0.011, houseBase + 0.032, houseW / 2 + 0.003] });
  batch.add(new THREE.BoxGeometry(0.009, 0.031, 0.03), materials.boatRedDark, { position: [0.011, houseBase + 0.032, -houseW / 2 - 0.003] });

  // Small funnel tucked behind the wheelhouse.
  batch.add(new THREE.CylinderGeometry(0.011, 0.016, 0.07, 10), materials.boatRedDark, { position: [-0.064, houseBase + houseH + 0.04, -0.012] });
  batch.add(new THREE.CylinderGeometry(0.0125, 0.0125, 0.014, 10), materials.iron, { position: [-0.064, houseBase + houseH + 0.075, -0.012] });
  batch.add(new THREE.CylinderGeometry(0.0135, 0.0135, 0.006, 10), materials.brassDark, { position: [-0.064, houseBase + houseH + 0.045, -0.012] });

  // Lifebuoy on the near cabin wall.
  const buoyX = -0.046;
  const buoyY = houseBase + 0.041;
  const buoyZ = houseW / 2 + 0.009;
  batch.add(new THREE.TorusGeometry(0.027, 0.0075, 6, 16), materials.lifebuoy, { position: [buoyX, buoyY, buoyZ] });
  for (const [ox, oy] of [[-0.018, 0.018], [0.018, 0.018], [-0.018, -0.018], [0.018, -0.018]]) {
    batch.add(new THREE.BoxGeometry(0.008, 0.01, 0.01), materials.trim, {
      position: [buoyX + ox, buoyY + oy, buoyZ + 0.001],
      rotation: [0, 0, ox * oy > 0 ? Math.PI / 4 : -Math.PI / 4],
    });
  }

  // Rope coil, fish crates and a small winch on the aft deck.
  for (const [radius, y, ox, oz] of [[0.037, deckY + 0.006, -0.29, 0.008], [0.027, deckY + 0.016, -0.287, 0.006], [0.016, deckY + 0.025, -0.284, 0.004]]) {
    batch.add(new THREE.TorusGeometry(radius, 0.009, 5, 16), materials.rope, {
      position: [ox, y, oz],
      rotation: [Math.PI / 2, 0, 0],
    });
  }
  batch.add(new THREE.BoxGeometry(0.088, 0.036, 0.066), materials.crate, { position: [-0.17, deckY + 0.018, 0.014], rotation: [0, 0.12, 0] });
  batch.add(new THREE.BoxGeometry(0.094, 0.008, 0.072), materials.crateBand, { position: [-0.17, deckY + 0.036, 0.014], rotation: [0, 0.12, 0] });
  batch.add(new THREE.CylinderGeometry(0.015, 0.015, 0.035, 8), materials.brassDark, { position: [0.285, deckY + 0.012, -0.025], rotation: [0, 0, Math.PI / 2] });
  batch.add(new THREE.BoxGeometry(0.022, 0.036, 0.014), materials.iron, { position: [0.285, deckY + 0.005, 0.006] });

  // Mast, bowsprit and the gaff rig used for drying nets.
  const mastBase = [0.168, deckY, 0];
  const mastTop = [0.151, deckY + 0.41, 0];
  batch.add(new THREE.BoxGeometry(0.038, 0.022, 0.034), materials.boatDeck, { position: [0.168, deckY + 0.01, 0] });
  const mastTube = cylinderBetween(mastBase, mastTop, 0.0088, 8);
  batch.addWithMatrix(mastTube.geometry, materials.mast, mastTube.matrix);
  const boom = cylinderBetween([0.162, deckY + 0.14, 0], [-0.235, deckY + 0.127, 0], 0.0055, 6);
  batch.addWithMatrix(boom.geometry, materials.mast, boom.matrix);
  const gaff = cylinderBetween([0.157, deckY + 0.292, 0], [-0.09, deckY + 0.335, -0.008], 0.0052, 6);
  batch.addWithMatrix(gaff.geometry, materials.mast, gaff.matrix);

  const spritA = [0.365, deckY + 0.018, 0];
  const spritB = [0.495, deckY + 0.056, 0];
  const sprit = cylinderBetween(spritA, spritB, 0.0065, 6);
  batch.addWithMatrix(sprit.geometry, materials.mast, sprit.matrix);

  const rigging = [
    [mastTop, spritB, 0.0028],
    [mastTop, [-0.412, deckY + 0.018, 0], 0.0028],
    [mastTop, [0.085, 0.061, HALF_BEAM * 0.93], 0.0025],
    [mastTop, [0.085, 0.061, -HALF_BEAM * 0.93], 0.0025],
    [[0.157, deckY + 0.292, 0], [-0.412, deckY + 0.018, 0], 0.0021],
    [spritB, [0.42, 0.073, 0], 0.002],
  ];
  rigging.forEach(([a, b, radius]) => {
    const rope = cylinderBetween(a, b, radius, 5);
    batch.addWithMatrix(rope.geometry, materials.rope, rope.matrix);
  });

  // Tiny pennant streaming from the masthead.
  {
    const p0 = mastTop;
    const p1 = [mastTop[0] - 0.076, mastTop[1] - 0.008, 0.006];
    const p2 = [mastTop[0] - 0.012, mastTop[1] - 0.036, 0.004];
    const buffer = bufferFor('pennant');
    buffer.position.push(...p0, ...p1, ...p2, ...p0, ...p2, ...p1);
    buffer.uv.push(0, 1, 1, 1, 0.5, 0, 0, 1, 0.5, 0, 1, 1);
    // Re-point the pennant buffer at the coral material.
    const pennantBuffer = buffers.get('pennant');
    buffers.delete('pennant');
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(pennantBuffer.position, 3));
    geometry.setAttribute('uv', new THREE.Float32BufferAttribute(pennantBuffer.uv, 2));
    geometry.computeVertexNormals();
    batch.add(geometry, materials.lifebuoy);
  }

  // A small teak name board on the stern.
  batch.add(new THREE.BoxGeometry(0.006, 0.027, 0.085), materials.crate, { position: [-0.442, 0.018, 0] });
  batch.add(new THREE.BoxGeometry(0.004, 0.004, 0.068), materials.crateBand, { position: [-0.446, 0.021, 0] });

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
