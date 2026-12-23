import * as THREE from 'three';
import { TAU, drawSpacedText, makeRng } from './utils.js';

function canvasOf(width, height) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  return { canvas, ctx: canvas.getContext('2d') };
}

function finishTexture(canvas, { repeat = false, srgb = true } = {}) {
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  texture.anisotropy = 4;
  if (repeat) {
    texture.wrapS = THREE.RepeatWrapping;
    texture.wrapT = THREE.RepeatWrapping;
  }
  texture.needsUpdate = true;
  return texture;
}

function makeWalnutTexture() {
  const { canvas, ctx } = canvasOf(1024, 512);
  const rng = makeRng(771);

  const base = ctx.createLinearGradient(0, 0, 0, 512);
  base.addColorStop(0, '#643c22');
  base.addColorStop(0.22, '#754929');
  base.addColorStop(0.5, '#6c4024');
  base.addColorStop(0.78, '#81502d');
  base.addColorStop(1, '#5b351e');
  ctx.fillStyle = base;
  ctx.fillRect(0, 0, 1024, 512);

  // Long, slightly wandering grain lines.
  for (let i = 0; i < 180; i += 1) {
    const y = rng.range(-20, 532);
    const amplitude = rng.range(4, 19);
    const wavelength = rng.range(240, 760);
    const phase = rng.range(0, TAU);
    const dark = rng() < 0.58;
    ctx.beginPath();
    for (let x = -20; x <= 1044; x += 12) {
      const yy = y + Math.sin((x / wavelength) * TAU + phase) * amplitude + Math.sin(x * 0.018 + phase) * 2.5;
      if (x === -20) ctx.moveTo(x, yy);
      else ctx.lineTo(x, yy);
    }
    ctx.strokeStyle = dark ? `rgba(35, 18, 9, ${rng.range(0.08, 0.28)})` : `rgba(210, 149, 84, ${rng.range(0.06, 0.2)})`;
    ctx.lineWidth = rng.range(0.6, 3.4);
    ctx.stroke();
  }

  // A few knots give the timber its own character.
  const knots = [
    [165, 345, 1.0],
    [720, 225, 0.8],
    [865, 440, 0.62],
    [452, 120, 0.52],
  ];
  knots.forEach(([cx, cy, scale]) => {
    for (let ring = 0; ring < 7; ring += 1) {
      ctx.beginPath();
      ctx.ellipse(cx, cy, (12 + ring * 8) * scale, (4.5 + ring * 3.2) * scale, -0.06, 0, TAU);
      ctx.strokeStyle = ring % 2 ? `rgba(38, 20, 10, ${0.25 - ring * 0.022})` : `rgba(197, 134, 73, ${0.18 - ring * 0.016})`;
      ctx.lineWidth = 1.2 + ring * 0.15;
      ctx.stroke();
    }
    const knot = ctx.createRadialGradient(cx, cy, 1, cx, cy, 13 * scale);
    knot.addColorStop(0, 'rgba(36, 19, 10, .52)');
    knot.addColorStop(1, 'rgba(36, 19, 10, 0)');
    ctx.fillStyle = knot;
    ctx.beginPath();
    ctx.ellipse(cx, cy, 15 * scale, 7 * scale, -0.06, 0, TAU);
    ctx.fill();
  });

  // Fine pores.
  for (let i = 0; i < 650; i += 1) {
    ctx.fillStyle = `rgba(34, 18, 10, ${rng.range(0.04, 0.14)})`;
    ctx.fillRect(rng.range(0, 1024), rng.range(0, 512), rng.range(4, 26), rng.range(0.5, 1.3));
  }

  return finishTexture(canvas);
}

function makePlankTexture() {
  const { canvas, ctx } = canvasOf(512, 128);
  const rng = makeRng(440);
  const base = ctx.createLinearGradient(0, 0, 0, 128);
  base.addColorStop(0, '#a8784d');
  base.addColorStop(0.5, '#94663f');
  base.addColorStop(1, '#ad7b4f');
  ctx.fillStyle = base;
  ctx.fillRect(0, 0, 512, 128);

  for (let i = 0; i < 65; i += 1) {
    const y = rng.range(2, 126);
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.bezierCurveTo(160, y + rng.range(-7, 7), 350, y + rng.range(-8, 8), 512, y + rng.range(-4, 4));
    ctx.strokeStyle = rng() < 0.65 ? `rgba(55, 31, 15, ${rng.range(0.07, 0.24)})` : `rgba(238, 193, 136, ${rng.range(0.06, 0.17)})`;
    ctx.lineWidth = rng.range(0.6, 2.5);
    ctx.stroke();
  }
  for (let i = 0; i < 5; i += 1) {
    const x = 28 + i * 112 + rng.range(-12, 12);
    const y = rng() < 0.5 ? 18 : 108;
    ctx.fillStyle = 'rgba(41, 28, 20, .45)';
    ctx.beginPath();
    ctx.arc(x, y, 2.1, 0, TAU);
    ctx.fill();
  }
  return finishTexture(canvas);
}

function makeClapboardTexture() {
  const { canvas, ctx } = canvasOf(512, 512);
  const rng = makeRng(982);
  ctx.fillStyle = '#f8f7f2';
  ctx.fillRect(0, 0, 512, 512);

  const rows = 12;
  const boardH = 512 / rows;
  for (let row = 0; row < rows; row += 1) {
    const top = row * boardH;
    const shade = 248 - rng.range(0, 8);
    const board = ctx.createLinearGradient(0, top, 0, top + boardH);
    board.addColorStop(0, `rgb(${shade + 5}, ${shade + 5}, ${shade + 3})`);
    board.addColorStop(0.25, `rgb(${shade}, ${shade}, ${shade - 1})`);
    board.addColorStop(0.92, `rgb(${shade - 5}, ${shade - 5}, ${shade - 5})`);
    board.addColorStop(1, `rgb(${shade - 16}, ${shade - 16}, ${shade - 15})`);
    ctx.fillStyle = board;
    ctx.fillRect(0, top, 512, boardH);

    // Clapboard lip: a crisp light edge above a soft shadow.
    ctx.fillStyle = 'rgba(255, 255, 255, .72)';
    ctx.fillRect(0, top + 0.8, 512, 1.6);
    ctx.fillStyle = 'rgba(23, 28, 31, .27)';
    ctx.fillRect(0, top + boardH - 3.4, 512, 3.4);
    ctx.fillStyle = 'rgba(23, 28, 31, .16)';
    ctx.fillRect(0, top + boardH, 512, 1.1);

    for (let i = 0; i < 19; i += 1) {
      const y = top + rng.range(4, boardH - 5);
      ctx.fillStyle = rng() < 0.5 ? `rgba(30, 35, 39, ${rng.range(0.025, 0.08)})` : `rgba(255, 255, 255, ${rng.range(0.08, 0.22)})`;
      ctx.fillRect(rng.range(0, 470), y, rng.range(22, 150), rng.range(0.5, 1.3));
    }
  }
  return finishTexture(canvas);
}

function makeSlateTexture() {
  const { canvas, ctx } = canvasOf(512, 512);
  const rng = makeRng(312);
  ctx.fillStyle = '#4c5962';
  ctx.fillRect(0, 0, 512, 512);

  const rows = 8;
  const tileW = 64;
  const rowH = 512 / rows;
  for (let row = 0; row < rows; row += 1) {
    const top = row * rowH;
    const offset = row % 2 === 0 ? -tileW / 2 : 0;
    for (let col = -1; col < 9; col += 1) {
      const x = col * tileW + offset;
      const light = rng.range(-13, 14);
      const r = Math.round(75 + light);
      const g = Math.round(89 + light);
      const b = Math.round(98 + light);
      const tile = ctx.createLinearGradient(0, top, 0, top + rowH);
      tile.addColorStop(0, `rgb(${r + 10}, ${g + 10}, ${b + 10})`);
      tile.addColorStop(0.72, `rgb(${r}, ${g}, ${b})`);
      tile.addColorStop(1, `rgb(${r - 15}, ${g - 14}, ${b - 12})`);
      ctx.fillStyle = tile;
      ctx.fillRect(x + 1.2, top + 1, tileW - 2.4, rowH - 2.2);
      ctx.fillStyle = 'rgba(20, 28, 33, .42)';
      ctx.fillRect(x, top + rowH - 3, tileW, 3);
      ctx.fillStyle = 'rgba(20, 28, 33, .32)';
      ctx.fillRect(x, top, 1.7, rowH);
      ctx.fillStyle = 'rgba(208, 223, 228, .14)';
      ctx.fillRect(x + 2, top + 1, tileW - 4, 1.2);
      for (let i = 0; i < 3; i += 1) {
        ctx.fillStyle = `rgba(26, 34, 39, ${rng.range(0.04, 0.11)})`;
        ctx.fillRect(x + rng.range(5, 35), top + rng.range(6, rowH - 8), rng.range(10, 24), 1);
      }
    }
  }
  return finishTexture(canvas);
}

function makeStoneTexture() {
  const { canvas, ctx } = canvasOf(512, 512);
  const rng = makeRng(124);
  ctx.fillStyle = '#d6d5cf';
  ctx.fillRect(0, 0, 512, 512);

  for (let i = 0; i < 160; i += 1) {
    const x = rng.range(-20, 512);
    const y = rng.range(0, 512);
    const w = rng.range(22, 98);
    const h = rng.range(4, 18);
    ctx.fillStyle = rng() < 0.5 ? `rgba(54, 59, 60, ${rng.range(0.03, 0.1)})` : `rgba(255, 255, 250, ${rng.range(0.06, 0.2)})`;
    ctx.beginPath();
    ctx.ellipse(x, y, w, h, rng.range(-0.12, 0.12), 0, TAU);
    ctx.fill();
  }
  ctx.strokeStyle = 'rgba(46, 52, 55, .18)';
  ctx.lineWidth = 1.2;
  for (let i = 0; i < 12; i += 1) {
    ctx.beginPath();
    let x = rng.range(0, 512);
    let y = rng.range(0, 512);
    ctx.moveTo(x, y);
    for (let j = 0; j < 4; j += 1) {
      x += rng.range(-36, 46);
      y += rng.range(10, 42);
      ctx.lineTo(x, y);
    }
    ctx.stroke();
  }
  for (let i = 0; i < 700; i += 1) {
    ctx.fillStyle = `rgba(38, 43, 46, ${rng.range(0.03, 0.13)})`;
    ctx.fillRect(rng.range(0, 512), rng.range(0, 512), rng.range(0.6, 2), rng.range(0.6, 2));
  }
  return finishTexture(canvas, { repeat: true });
}

function makeSoilTexture() {
  const { canvas, ctx } = canvasOf(512, 512);
  const rng = makeRng(7291);
  // Damp loam: warm brown rather than black so the exposed bank reads as
  // packed earth in the same light as the pale rock cap above it.
  ctx.fillStyle = '#5b4b40';
  ctx.fillRect(0, 0, 512, 512);

  for (let i = 0; i < 150; i += 1) {
    const x = rng.range(-40, 552);
    const y = rng.range(-40, 552);
    const radius = rng.range(16, 64);
    const rgb = rng() < 0.52 ? '36, 29, 24' : '145, 125, 104';
    const patch = ctx.createRadialGradient(x, y, 0, x, y, radius);
    patch.addColorStop(0, `rgba(${rgb}, ${rng.range(0.08, 0.22)})`);
    patch.addColorStop(1, `rgba(${rgb}, 0)`);
    ctx.fillStyle = patch;
    ctx.beginPath();
    ctx.ellipse(x, y, radius, radius * rng.range(0.45, 0.85), rng.range(0, Math.PI), 0, TAU);
    ctx.fill();
  }

  // Compressed strata, broken into short wavy seams instead of straight rules.
  for (let i = 0; i < 22; i += 1) {
    const y0 = rng.range(0, 512);
    const drift = rng.range(0.012, 0.028);
    ctx.beginPath();
    for (let x = -8; x <= 520; x += 16) {
      const y = y0 + Math.sin(x * drift + i * 0.8) * rng.range(5, 10) + rng.range(-3, 3);
      if (x === -8) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.strokeStyle = rng() < 0.55
      ? `rgba(31, 25, 21, ${rng.range(0.10, 0.22)})`
      : `rgba(158, 136, 112, ${rng.range(0.07, 0.17)})`;
    ctx.lineWidth = rng.range(1.2, 4.5);
    ctx.stroke();
  }

  // Small clods and grit; irregular little chips keep it from looking pebbly.
  for (let i = 0; i < 780; i += 1) {
    const x = rng.range(0, 512);
    const y = rng.range(0, 512);
    const radius = rng.range(0.8, 4.6);
    const kind = rng();
    ctx.fillStyle = kind < 0.42
      ? `rgba(37, 30, 25, ${rng.range(0.20, 0.46)})`
      : kind < 0.78
        ? `rgba(132, 111, 90, ${rng.range(0.16, 0.38)})`
        : `rgba(188, 172, 148, ${rng.range(0.20, 0.44)})`;
    const sides = 5 + Math.floor(rng() * 3);
    ctx.beginPath();
    for (let j = 0; j < sides; j += 1) {
      const angle = (j / sides) * TAU;
      const r = radius * rng.range(0.62, 1.15);
      const px = x + Math.cos(angle) * r * 1.2;
      const py = y + Math.sin(angle) * r * 0.82;
      if (j === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.closePath();
    ctx.fill();
  }

  for (let i = 0; i < 2200; i += 1) {
    const light = rng() < 0.42;
    ctx.fillStyle = light
      ? `rgba(203, 184, 158, ${rng.range(0.08, 0.28)})`
      : `rgba(24, 19, 16, ${rng.range(0.1, 0.32)})`;
    const size = rng.range(0.6, 2.2);
    ctx.fillRect(rng.range(0, 512), rng.range(0, 512), size, size * rng.range(0.6, 1.4));
  }

  // Fine root hairs add a little organic character to the cut face.
  ctx.lineCap = 'round';
  for (let i = 0; i < 46; i += 1) {
    let x = rng.range(0, 512);
    let y = rng.range(0, 512);
    ctx.beginPath();
    ctx.moveTo(x, y);
    for (let j = 0; j < 3; j += 1) {
      x += rng.range(-16, 16);
      y += rng.range(8, 24);
      ctx.lineTo(x, y);
    }
    ctx.strokeStyle = `rgba(28, 21, 17, ${rng.range(0.14, 0.28)})`;
    ctx.lineWidth = rng.range(0.6, 1.3);
    ctx.stroke();
  }

  return finishTexture(canvas, { repeat: true });
}

function makeTableTexture() {
  const { canvas, ctx } = canvasOf(512, 512);
  const rng = makeRng(552);
  // Warm charcoal slate rather than blue steel: it lets the teal water and the
  // red cabins carry the colour while the vignette keeps the edges quiet.
  ctx.fillStyle = '#24221f';
  ctx.fillRect(0, 0, 512, 512);
  for (let i = 0; i < 700; i += 1) {
    const light = rng() < 0.5;
    ctx.fillStyle = light
      ? `rgba(228, 217, 200, ${rng.range(0.014, 0.048)})`
      : `rgba(6, 5, 4, ${rng.range(0.025, 0.075)})`;
    ctx.beginPath();
    ctx.ellipse(rng.range(0, 512), rng.range(0, 512), rng.range(2, 22), rng.range(1, 6), rng.range(0, Math.PI), 0, TAU);
    ctx.fill();
  }
  for (let i = 0; i < 2500; i += 1) {
    const light = rng() < 0.56;
    ctx.fillStyle = light
      ? `rgba(226, 214, 195, ${rng.range(0.016, 0.05)})`
      : `rgba(5, 4, 3, ${rng.range(0.025, 0.08)})`;
    ctx.fillRect(rng.range(0, 512), rng.range(0, 512), rng.range(0.5, 1.6), rng.range(0.5, 1.6));
  }
  return finishTexture(canvas, { repeat: true });
}

function makeSoftShadowTexture() {
  const { canvas, ctx } = canvasOf(256, 256);
  const gradient = ctx.createRadialGradient(128, 128, 12, 128, 128, 128);
  gradient.addColorStop(0, 'rgba(0, 0, 0, .72)');
  gradient.addColorStop(0.44, 'rgba(0, 0, 0, .46)');
  gradient.addColorStop(0.78, 'rgba(0, 0, 0, .14)');
  gradient.addColorStop(1, 'rgba(0, 0, 0, 0)');
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, 256, 256);
  const texture = finishTexture(canvas);
  texture.needsUpdate = true;
  return texture;
}

function makePlaqueTexture() {
  const { canvas, ctx } = canvasOf(1200, 320);
  const rng = makeRng(640);

  const brass = ctx.createLinearGradient(0, 0, 1200, 320);
  brass.addColorStop(0, '#b88d4e');
  brass.addColorStop(0.2, '#dfbc78');
  brass.addColorStop(0.47, '#c69d5a');
  brass.addColorStop(0.7, '#e7c783');
  brass.addColorStop(0.88, '#b98b4a');
  brass.addColorStop(1, '#d1a761');
  ctx.fillStyle = brass;
  ctx.fillRect(0, 0, 1200, 320);

  for (let i = 0; i < 150; i += 1) {
    const y = rng.range(0, 320);
    ctx.fillStyle = rng() < 0.5 ? `rgba(255, 240, 196, ${rng.range(0.02, 0.09)})` : `rgba(71, 45, 18, ${rng.range(0.02, 0.07)})`;
    ctx.fillRect(0, y, 1200, rng.range(0.4, 1.4));
  }

  ctx.strokeStyle = 'rgba(52, 35, 15, .62)';
  ctx.lineWidth = 5;
  ctx.strokeRect(22, 22, 1156, 276);
  ctx.strokeStyle = 'rgba(255, 234, 175, .42)';
  ctx.lineWidth = 1.5;
  ctx.strokeRect(32, 32, 1136, 256);

  ctx.textBaseline = 'middle';
  ctx.fillStyle = 'rgba(255, 236, 182, .34)';
  ctx.font = '700 100px "Palatino Linotype", "Book Antiqua", Georgia, serif';
  drawSpacedText(ctx, 'NORDIC HARBOR', 602, 130, 10);
  ctx.fillStyle = '#2d2215';
  ctx.fillText('', 0, 0);
  drawSpacedText(ctx, 'NORDIC HARBOR', 600, 127, 10);

  ctx.fillStyle = 'rgba(52, 35, 15, .48)';
  ctx.fillRect(490, 191, 220, 1.4);
  ctx.beginPath();
  ctx.moveTo(600, 182);
  ctx.lineTo(609, 191);
  ctx.lineTo(600, 200);
  ctx.lineTo(591, 191);
  ctx.closePath();
  ctx.fill();

  ctx.font = '600 33px "Trebuchet MS", "Microsoft YaHei", sans-serif';
  ctx.fillStyle = 'rgba(255, 236, 182, .28)';
  drawSpacedText(ctx, 'MINIATURE COLLECTION', 601, 246, 8);
  ctx.fillStyle = '#322617';
  drawSpacedText(ctx, 'MINIATURE COLLECTION', 600, 244, 8);

  return finishTexture(canvas);
}

function makeReflectionTexture() {
  const { canvas, ctx } = canvasOf(128, 512);
  const rng = makeRng(709);
  ctx.clearRect(0, 0, 128, 512);
  for (let i = 0; i < 24; i += 1) {
    const y = rng.range(8, 496);
    const falloff = Math.sin(Math.PI * (y / 512)) ** 0.7;
    const w = rng.range(14, 54) * falloff;
    const alpha = rng.range(0.1, 0.36) * falloff;
    const band = ctx.createLinearGradient(64 - w, 0, 64 + w, 0);
    band.addColorStop(0, 'rgba(255, 255, 255, 0)');
    band.addColorStop(0.4, `rgba(255, 255, 255, ${alpha})`);
    band.addColorStop(0.62, `rgba(255, 255, 255, ${alpha})`);
    band.addColorStop(1, 'rgba(255, 255, 255, 0)');
    ctx.fillStyle = band;
    const h = rng.range(3, 11);
    ctx.fillRect(64 - w, y, w * 2, h);
  }
  const glow = ctx.createRadialGradient(64, 256, 4, 64, 256, 220);
  glow.addColorStop(0, 'rgba(255, 255, 255, .22)');
  glow.addColorStop(1, 'rgba(255, 255, 255, 0)');
  ctx.globalCompositeOperation = 'source-atop';
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, 128, 512);
  ctx.globalCompositeOperation = 'source-over';
  return finishTexture(canvas);
}

export function createTextures() {
  return {
    walnut: makeWalnutTexture(),
    plank: makePlankTexture(),
    clapboard: makeClapboardTexture(),
    slate: makeSlateTexture(),
    stone: makeStoneTexture(),
    soil: makeSoilTexture(),
    table: makeTableTexture(),
    softShadow: makeSoftShadowTexture(),
    plaque: makePlaqueTexture(),
    reflection: makeReflectionTexture(),
  };
}
