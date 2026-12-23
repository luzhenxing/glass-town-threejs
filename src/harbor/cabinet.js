import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { GeometryBatcher, makeRng } from './utils.js';

export const BASE_TOP = 0.46;
export const GLASS_INNER = 2.18;
export const GLASS_THICK = 0.045;
export const GLASS_OUTER = GLASS_INNER + GLASS_THICK;
export const GLASS_BOTTOM = BASE_TOP - 0.012;
export const GLASS_TOP = BASE_TOP + 2.94;
export const GLASS_CENTER_Y = (GLASS_BOTTOM + GLASS_TOP) / 2;

const box = (w, h, d) => new THREE.BoxGeometry(w, h, d);
const rounded = (w, h, d, radius, segments = 1) => new RoundedBoxGeometry(w, h, d, segments, radius);
// Rivet domes are only a few pixels across; an eight-sided dome keeps the
// silhouette while saving room in the triangle budget for the new frame work.
const rivet = new THREE.SphereGeometry(1, 8, 4);

// Slim walnut mouldings should show grain at the same scale as the broad body
// board instead of squeezing a whole texture height into a 3 cm face.
function walnutStripUv(geometry, height) {
  const span = Math.min(1, height / 0.4);
  const uv = geometry.attributes.uv;
  for (let i = 1; i < uv.array.length; i += 2) {
    uv.array[i] = 0.47 + (uv.array[i] - 0.5) * span;
  }
  uv.needsUpdate = true;
  return geometry;
}

function makeGlassGlintTexture() {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 512;
  const ctx = canvas.getContext('2d');
  ctx.clearRect(0, 0, 512, 512);

  // Broad window-light reflections sliding diagonally across the glass.
  ctx.save();
  ctx.translate(256, 256);
  ctx.rotate(-0.47);
  const band = (x, width, alpha, tint = '235, 251, 255') => {
    const gradient = ctx.createLinearGradient(x - width / 2, 0, x + width / 2, 0);
    gradient.addColorStop(0, `rgba(${tint}, 0)`);
    gradient.addColorStop(0.3, `rgba(${tint}, ${alpha * 0.45})`);
    gradient.addColorStop(0.52, `rgba(255, 255, 255, ${alpha})`);
    gradient.addColorStop(0.66, `rgba(${tint}, ${alpha * 0.5})`);
    gradient.addColorStop(1, `rgba(${tint}, 0)`);
    ctx.fillStyle = gradient;
    ctx.fillRect(x - width / 2, -470, width, 940);
  };
  band(-112, 104, 0.36);
  band(-232, 34, 0.27);
  band(148, 72, 0.13, '194, 236, 247');
  band(286, 22, 0.16);
  ctx.restore();

  // A very soft sheen in the upper-left corner.
  const sheen = ctx.createRadialGradient(110, 100, 15, 110, 100, 250);
  sheen.addColorStop(0, 'rgba(232, 252, 255, .2)');
  sheen.addColorStop(0.5, 'rgba(214, 244, 250, .07)');
  sheen.addColorStop(1, 'rgba(214, 244, 250, 0)');
  ctx.fillStyle = sheen;
  ctx.fillRect(0, 0, 512, 512);

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.needsUpdate = true;
  return texture;
}

function buildWoodenBase(group, materials, textures) {
  const batch = new GeometryBatcher();
  const half = 2.36;
  const rng = makeRng(7821);

  // Three stepped tiers: dark foot, deep walnut body, softly rounded top lip.
  batch.add(new RoundedBoxGeometry(4.64, 0.03, 4.64, 2, 0.012), materials.baseFoot, { position: [0, 0.015, 0] });
  batch.add(new RoundedBoxGeometry(4.72, 0.4, 4.72, 4, 0.05), materials.baseWood, { position: [0, 0.225, 0] });
  batch.add(new RoundedBoxGeometry(4.76, 0.05, 4.76, 3, 0.022), materials.baseWood, { position: [0, BASE_TOP - 0.025, 0] });

  // Decorative inlaid pinstripe just below the top lip.
  batch.add(box(4.726, 0.012, 0.012), materials.brassDark, { position: [0, 0.405, 2.36 + 0.001] });
  batch.add(box(4.726, 0.012, 0.012), materials.brassDark, { position: [0, 0.405, -2.36 - 0.001] });
  batch.add(box(0.012, 0.012, 4.726), materials.brassDark, { position: [2.36 + 0.001, 0.405, 0] });
  batch.add(box(0.012, 0.012, 4.726), materials.brassDark, { position: [-2.36 - 0.001, 0.405, 0] });

  // Above the foot wraps, a slim shadow reveal and a rounded walnut astragal
  // form a two-step plinth around the body. Their corner returns butt together
  // behind the brass guard plates, so the joints never show.
  for (const s of [-1, 1]) {
    batch.add(box(4.736, 0.012, 0.012), materials.baseFoot, { position: [0, 0.116, s * 2.362] });
    batch.add(box(0.012, 0.012, 4.712), materials.baseFoot, { position: [s * 2.362, 0.116, 0] });
    batch.add(walnutStripUv(rounded(4.746, 0.032, 0.028, 0.012), 0.032), materials.baseWood, {
      position: [0, 0.140, s * 2.359],
    });
    batch.add(walnutStripUv(rounded(0.028, 0.032, 4.690, 0.012), 0.032), materials.baseWood, {
      position: [s * 2.359, 0.140, 0],
    });
  }

  // Wraparound brass corner brackets with raised rivets and scrolled feet.
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      const faceX = sx * (half - 0.123);
      const faceZ = sz * (half - 0.123);
      const outerFaceZ = sz * (half + 0.008);
      const outerFaceX = sx * (half + 0.008);
      batch.add(new RoundedBoxGeometry(0.26, 0.30, 0.018, 2, 0.012), materials.brass, { position: [faceX, 0.225, outerFaceZ] });
      batch.add(new RoundedBoxGeometry(0.018, 0.30, 0.26, 2, 0.012), materials.brass, { position: [outerFaceX, 0.225, faceZ] });
      batch.add(box(0.036, 0.305, 0.036), materials.brassDark, { position: [sx * (half + 0.011), 0.225, sz * (half + 0.011)] });

      // Lower horizontal foot wrap and a slimmer upper collar.
      batch.add(box(0.345, 0.064, 0.03), materials.brassDark, { position: [sx * (half - 0.16), 0.082, sz * (half + 0.007)] });
      batch.add(box(0.03, 0.064, 0.345), materials.brassDark, { position: [sx * (half + 0.007), 0.082, sz * (half - 0.16)] });
      batch.add(box(0.29, 0.032, 0.026), materials.brassDark, { position: [sx * (half - 0.136), 0.365, sz * (half + 0.01)] });
      batch.add(box(0.026, 0.032, 0.29), materials.brassDark, { position: [sx * (half + 0.01), 0.365, sz * (half - 0.136)] });

      // Rivets on both faces of each L-shaped guard.
      for (const column of [0.198, 0.062]) {
        for (const row of [0.125, 0.225, 0.325]) {
          const px = sx * (half - column);
          const pz = sz * (half - column);
          batch.add(rivet, materials.brassDark, { position: [px, row, sz * (half + 0.0175)], scale: [0.017, 0.017, 0.007] });
          batch.add(rivet, materials.brassDark, { position: [sx * (half + 0.0175), row, pz], scale: [0.007, 0.017, 0.017] });
        }
      }
      // A single bright stud at the scroll foot.
      batch.add(rivet, materials.brass, { position: [sx * (half - 0.295), 0.082, sz * (half + 0.023)], scale: [0.014, 0.014, 0.007] });
      batch.add(rivet, materials.brass, { position: [sx * (half + 0.023), 0.082, sz * (half - 0.295)], scale: [0.007, 0.014, 0.014] });

      // Rounded brass shoes and collars bridge each guard to the dark foot and
      // to the underside of the top lip, with a dome on either outer face.
      batch.add(rounded(0.088, 0.034, 0.088, 0.012), materials.brass, { position: [sx * 2.352, 0.045, sz * 2.352] });
      batch.add(rounded(0.088, 0.036, 0.088, 0.012), materials.brass, { position: [sx * 2.352, 0.392, sz * 2.352] });
      for (const row of [0.045, 0.392]) {
        batch.add(rivet, materials.brassDark, { position: [sx * 2.352, row, sz * 2.396], scale: [0.013, 0.013, 0.006] });
        batch.add(rivet, materials.brassDark, { position: [sx * 2.396, row, sz * 2.352], scale: [0.006, 0.013, 0.013] });
      }
    }
  }

  // Plaque: an engraved brass plate set in a rounded frame on the front face.
  const plaqueY = 0.225;
  // A darkened mounting plate gives the plaque a crisp shadow outline and
  // tucks behind the top lip instead of floating on the walnut face.
  batch.add(new RoundedBoxGeometry(1.45, 0.386, 0.02, 2, 0.03), materials.brassDark, {
    position: [0, plaqueY + 0.003, half + 0.011],
  });
  batch.add(new RoundedBoxGeometry(1.39, 0.366, 0.032, 3, 0.028), materials.brass, {
    position: [0, plaqueY, half + 0.016],
  });
  const plaque = new THREE.Mesh(
    new THREE.PlaneGeometry(1.24, 1.24 / 3.75),
    new THREE.MeshStandardMaterial({
      map: textures.plaque,
      roughness: 0.36,
      metalness: 0.28,
      envMapIntensity: 0.95,
      color: 0xffffff,
    }),
  );
  plaque.position.set(0, plaqueY, half + 0.034);
  plaque.name = '黄铜铭牌';
  group.add(plaque);

  for (const sx of [-1, 1]) {
    for (const sy of [-1, 1]) {
      batch.add(rivet, materials.brassDark, {
        position: [sx * 0.648, plaqueY + sy * 0.145, half + 0.035],
        scale: [0.015, 0.015, 0.008],
      });
    }
  }
  // Two tiny engraved maker's studs under the main lettering.
  batch.add(rivet, materials.brassDark, { position: [-0.652, plaqueY, half + 0.034], scale: [0.012, 0.012, 0.006] });
  batch.add(rivet, materials.brassDark, { position: [0.652, plaqueY, half + 0.034], scale: [0.012, 0.012, 0.006] });

  batch.build(group, { castShadow: true, receiveShadow: true });

  // Subtle wood grain randomness in the brass patina is not needed; the warm
  // key light and environment map provide the highlights.
  return { rng };
}

function buildGlass(group, materials) {
  const height = GLASS_TOP - GLASS_BOTTOM;
  const wall = GLASS_OUTER - GLASS_THICK / 2; // 2.2025
  const innerSpan = GLASS_INNER * 2;

  const panes = [
    { name: '前玻璃', size: [innerSpan, height, GLASS_THICK], pos: [0, GLASS_CENTER_Y, wall] },
    { name: '后玻璃', size: [innerSpan, height, GLASS_THICK], pos: [0, GLASS_CENTER_Y, -wall] },
    { name: '右玻璃', size: [GLASS_THICK, height, innerSpan], pos: [wall, GLASS_CENTER_Y, 0] },
    { name: '左玻璃', size: [GLASS_THICK, height, innerSpan], pos: [-wall, GLASS_CENTER_Y, 0] },
  ];
  panes.forEach(({ name, size, pos }) => {
    const mesh = new THREE.Mesh(box(...size), materials.glassWall);
    mesh.position.set(...pos);
    mesh.name = name;
    mesh.renderOrder = 2;
    mesh.castShadow = false;
    mesh.receiveShadow = false;
    group.add(mesh);
  });

  const lid = new THREE.Mesh(box(innerSpan, 0.008, innerSpan), materials.topGlass);
  lid.position.set(0, GLASS_TOP - 0.004, 0);
  lid.name = '顶玻璃';
  lid.castShadow = false;
  lid.receiveShadow = false;
  lid.renderOrder = 3;
  group.add(lid);

  // Thick polished edges: four upright corner prisms, a crown of rails and a
  // thin bright seam where the vitrine meets the walnut.
  const edgeBatch = new GeometryBatcher();
  const edgeY = (BASE_TOP + GLASS_TOP) / 2 + 0.002;
  const edgeH = GLASS_TOP - BASE_TOP + 0.014;
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      edgeBatch.add(box(0.064, edgeH, 0.064), materials.glassEdge, { position: [sx * wall, edgeY, sz * wall] });
    }
  }
  for (const s of [-1, 1]) {
    edgeBatch.add(box(innerSpan + 0.06, 0.058, 0.056), materials.glassEdge, { position: [0, GLASS_TOP - 0.023, s * wall] });
    edgeBatch.add(box(0.056, 0.058, innerSpan + 0.06), materials.glassEdge, { position: [s * wall, GLASS_TOP - 0.023, 0] });
    edgeBatch.add(box(innerSpan + 0.052, 0.028, 0.052), materials.glassEdge, { position: [0, BASE_TOP + 0.02, s * wall] });
    edgeBatch.add(box(0.052, 0.028, innerSpan + 0.052), materials.glassEdge, { position: [s * wall, BASE_TOP + 0.02, 0] });
  }
  // Tiny miter blocks at the crown corners add a jewel-like highlight.
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      edgeBatch.add(box(0.07, 0.062, 0.07), materials.glassEdge, { position: [sx * wall, GLASS_TOP - 0.021, sz * wall] });
    }
  }
  const edges = new THREE.Group();
  edges.name = '玻璃切边';
  group.add(edges);
  edgeBatch.build(edges, { castShadow: false, receiveShadow: false });
  edges.name = '玻璃切边';
  edges.traverse((child) => {
    if (child.isMesh) child.renderOrder = 4;
  });

  // Reflection glints give each pane a readable surface without hiding the
  // miniature behind it. They are plain additive sheets, not extra lighting.
  const glintMaterial = new THREE.MeshBasicMaterial({
    map: makeGlassGlintTexture(),
    transparent: true,
    opacity: 0.64,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
    toneMapped: false,
  });
  const gz = GLASS_OUTER + 0.006;
  const glintH = height - 0.16;
  const glintW = innerSpan - 0.14;
  const glints = [
    { pos: [0, GLASS_CENTER_Y, gz], rotY: 0 },
    { pos: [0, GLASS_CENTER_Y, -gz], rotY: Math.PI },
    { pos: [gz, GLASS_CENTER_Y, 0], rotY: Math.PI / 2 },
    { pos: [-gz, GLASS_CENTER_Y, 0], rotY: -Math.PI / 2 },
  ];
  glints.forEach(({ pos, rotY }, index) => {
    const material = index === 0 ? glintMaterial : glintMaterial.clone();
    material.opacity = index === 0 ? 0.55 : 0.48;
    const glint = new THREE.Mesh(new THREE.PlaneGeometry(glintW, glintH), material);
    glint.position.set(...pos);
    glint.rotation.y = rotY;
    glint.renderOrder = 3;
    glint.name = '玻璃流光';
    group.add(glint);
  });

  return { glintMaterial };
}

function buildVitrineTrim(group, materials) {
  const trim = new GeometryBatcher();

  // Crown: a narrow bronze fillet sits over the cut-glass top, capped by a
  // rounded brass rail. Corner bosses hide the butt joints and carry a low dome.
  const crownOuter = 2.254;
  const crownRail = 0.034;
  const crownCenter = crownOuter - crownRail / 2;
  const crownH = 0.018;
  const crownY = GLASS_TOP + 0.016;
  const filletOuter = 2.248;
  const filletWidth = 0.04;
  const filletCenter = filletOuter - filletWidth / 2;
  const filletY = GLASS_TOP + 0.005;
  for (const s of [-1, 1]) {
    trim.add(box(2 * filletOuter, 0.012, filletWidth), materials.brassDark, { position: [0, filletY, s * filletCenter] });
    trim.add(box(filletWidth, 0.012, 2 * filletOuter - 2 * filletWidth), materials.brassDark, {
      position: [s * filletCenter, filletY, 0],
    });
    trim.add(rounded(2 * crownOuter, crownH, crownRail, 0.012), materials.brass, {
      position: [0, crownY, s * crownCenter],
    });
    trim.add(rounded(crownRail, crownH, 2 * crownOuter - 2 * crownRail, 0.012), materials.brass, {
      position: [s * crownCenter, crownY, 0],
    });
  }
  const bossInset = crownOuter - 0.03;
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      trim.add(rounded(0.064, 0.026, 0.064, 0.011), materials.brassDark, {
        position: [sx * bossInset, crownY + 0.001, sz * bossInset],
      });
      trim.add(rivet, materials.brass, {
        position: [sx * bossInset, crownY + 0.015, sz * bossInset],
        scale: [0.01, 0.004, 0.01],
      });
    }
  }

  // Sill: a low brass glazing channel seats the glass hood on the walnut lip
  // and covers the raw lower cut edge. Bronze corner shoes wrap the four
  // corners and are pinned on both faces, echoing the base hardware.
  const sillInner = GLASS_INNER + 0.002;
  const sillOuter = 2.264;
  const sillRail = sillOuter - sillInner;
  const sillCenter = (sillOuter + sillInner) / 2;
  const sillH = 0.036;
  const sillY = BASE_TOP + sillH / 2;
  for (const s of [-1, 1]) {
    trim.add(rounded(2 * sillOuter, sillH, sillRail, 0.012), materials.brass, {
      position: [0, sillY, s * sillCenter],
    });
    trim.add(rounded(sillRail, sillH, 2 * sillOuter - 2 * sillRail, 0.012), materials.brass, {
      position: [s * sillCenter, sillY, 0],
    });
  }
  const shoeInset = 2.224;
  const shoeY = BASE_TOP + 0.02;
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      trim.add(rounded(0.086, 0.044, 0.086, 0.014), materials.brassDark, {
        position: [sx * shoeInset, shoeY, sz * shoeInset],
      });
      trim.add(rivet, materials.brass, {
        position: [sx * shoeInset, shoeY, sz * (shoeInset + 0.043)],
        scale: [0.012, 0.012, 0.006],
      });
      trim.add(rivet, materials.brass, {
        position: [sx * (shoeInset + 0.043), shoeY, sz * shoeInset],
        scale: [0.006, 0.012, 0.012],
      });
    }
  }

  trim.build(group, { castShadow: true, receiveShadow: true });
}

function buildStudioTable(group, textures) {
  const tableMap = textures.table;
  tableMap.wrapS = THREE.RepeatWrapping;
  tableMap.wrapT = THREE.RepeatWrapping;
  tableMap.repeat.set(13, 13);
  tableMap.needsUpdate = true;

  const table = new THREE.Mesh(
    new THREE.PlaneGeometry(64, 64),
    new THREE.MeshStandardMaterial({
      name: 'slate tabletop',
      map: tableMap,
      roughness: 0.82,
      metalness: 0.1,
      envMapIntensity: 0.42,
    }),
  );
  table.rotation.x = -Math.PI / 2;
  table.position.y = 0;
  table.receiveShadow = true;
  table.name = '深色石质桌面';
  group.add(table);

  const contactShadow = new THREE.Mesh(
    new THREE.PlaneGeometry(7.8, 7.8),
    new THREE.MeshBasicMaterial({
      map: textures.softShadow,
      transparent: true,
      opacity: 0.86,
      depthWrite: false,
      toneMapped: false,
    }),
  );
  contactShadow.rotation.x = -Math.PI / 2;
  contactShadow.position.y = 0.005;
  contactShadow.renderOrder = 0;
  contactShadow.name = '展台接触阴影';
  group.add(contactShadow);
  return { table, contactShadow };
}

export function createCabinet(materials, textures) {
  const group = new THREE.Group();
  group.name = 'walnut-vitrine';

  const base = buildWoodenBase(group, materials, textures);
  const glass = buildGlass(group, materials);
  buildVitrineTrim(group, materials);
  const studio = buildStudioTable(group, textures);

  return {
    group,
    glintMaterial: glass.glintMaterial,
    table: studio.table,
    contactShadow: studio.contactShadow,
    rng: base.rng,
  };
}
