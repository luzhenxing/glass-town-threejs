import './styles.css';
import { createHarbor } from './harbor.js';

const app = document.getElementById('app');
const stage = document.getElementById('stage');
const loader = document.getElementById('loader');
const loaderText = document.getElementById('loader-text');
const errorBox = document.getElementById('webgl-error');
const errorCopy = errorBox?.querySelector('.webgl-error-copy');
const hint = document.getElementById('gesture-hint');
const dock = document.querySelector('.control-dock');
const presetButtons = Array.from(document.querySelectorAll('.preset'));
const zoomInButton = document.getElementById('zoom-in');
const zoomOutButton = document.getElementById('zoom-out');
const autoRotateButton = document.getElementById('auto-rotate');
const resetButton = document.getElementById('reset-view');

const VIEW_ORDER = ['overview', 'lighthouse', 'harbor', 'houses'];
const prefersReducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
let world = null;
let resizeFrame = 0;
let sizeTimer = 0;

const waitFrame = () => new Promise((resolve) => requestAnimationFrame(resolve));
const waitFrames = async (count = 2) => {
  for (let i = 0; i < count; i += 1) await waitFrame();
};
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function setLoader(text) {
  if (loaderText) loaderText.textContent = text;
}

function showError(message) {
  if (loader) {
    loader.classList.add('is-done');
    loader.hidden = true;
  }
  if (dock) dock.hidden = true;
  if (hint) hint.hidden = true;
  if (errorCopy && message) errorCopy.textContent = message;
  if (errorBox) errorBox.hidden = false;
  app?.classList.add('has-error');
}

function hideLoader() {
  if (!loader || loader.classList.contains('is-done')) return;
  loader.classList.add('is-done');
  window.setTimeout(() => {
    loader.hidden = true;
  }, 950);
}

function webgl2Available() {
  try {
    const probe = document.createElement('canvas');
    const context = probe.getContext('webgl2');
    if (!context) return false;
    context.getExtension('WEBGL_lose_context')?.loseContext();
    return true;
  } catch {
    return false;
  }
}

function syncPresetButtons(activeView) {
  presetButtons.forEach((button) => {
    const active = button.dataset.view === activeView;
    button.classList.toggle('is-active', active);
    button.setAttribute('aria-pressed', String(active));
  });
}

function syncAutoRotateUI(enabled) {
  if (!autoRotateButton) return;
  autoRotateButton.setAttribute('aria-pressed', String(enabled));
  autoRotateButton.setAttribute('aria-label', enabled ? '停止自动旋转' : '自动旋转');
  autoRotateButton.title = enabled ? '停止自动旋转（A）' : '自动旋转（A）';
}

function dismissHint() {
  hint?.classList.add('is-dismissed');
}

function clearActivePreset() {
  syncPresetButtons(null);
}

function toggleAutoRotate() {
  if (!world) return;
  world.setAutoRotate(!world.state.autoRotate);
}

function chooseView(viewId) {
  if (!world) return;
  if (world.state.autoRotate) world.setAutoRotate(false);
  world.setView(viewId, {
    instant: prefersReducedMotion.matches,
    duration: 1.0,
  });
}

function resetView() {
  if (!world) return;
  if (prefersReducedMotion.matches) {
    world.reset();
  } else {
    world.setAutoRotate(false);
    world.setView('overview', { duration: 1.05 });
  }
  dismissHint();
}

function bindEvents() {
  presetButtons.forEach((button) => {
    button.addEventListener('click', () => {
      chooseView(button.dataset.view);
      dismissHint();
    });
  });

  zoomInButton?.addEventListener('click', () => {
    world?.zoomBy(0.84);
    dismissHint();
  });
  zoomOutButton?.addEventListener('click', () => {
    world?.zoomBy(1.18);
    dismissHint();
  });
  autoRotateButton?.addEventListener('click', () => {
    toggleAutoRotate();
    dismissHint();
  });
  resetButton?.addEventListener('click', resetView);

  window.addEventListener('keydown', (event) => {
    if (!world || event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey) return;
    const target = event.target;
    if (target instanceof HTMLElement && (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName))) return;
    const key = event.key;
    if (key === '+' || key === '=') {
      event.preventDefault();
      world.zoomBy(0.84);
      dismissHint();
    } else if (key === '-' || key === '_') {
      event.preventDefault();
      world.zoomBy(1.18);
      dismissHint();
    } else if (key === 'a' || key === 'A') {
      event.preventDefault();
      toggleAutoRotate();
      dismissHint();
    } else if (key === '0') {
      event.preventDefault();
      resetView();
    } else if (/^[1-4]$/.test(key)) {
      event.preventDefault();
      chooseView(VIEW_ORDER[Number(key) - 1]);
      dismissHint();
    }
  });

  const handleResize = () => {
    cancelAnimationFrame(resizeFrame);
    resizeFrame = requestAnimationFrame(() => {
      world?.resize();
    });
  };
  window.addEventListener('resize', handleResize);
  window.addEventListener('orientationchange', () => {
    window.setTimeout(handleResize, 120);
    window.setTimeout(handleResize, 420);
  });
  if ('ResizeObserver' in window) {
    const observer = new ResizeObserver(() => {
      window.clearTimeout(sizeTimer);
      sizeTimer = window.setTimeout(handleResize, 60);
    });
    observer.observe(stage);
  }
  window.addEventListener('pagehide', () => world?.dispose(), { once: true });
}

async function boot() {
  if (!webgl2Available()) {
    showError('当前浏览器未能启用 WebGL 2。请开启硬件加速，或换用最新版 Chrome、Edge、Firefox 后重试。');
    return;
  }

  const canvas = document.createElement('canvas');
  canvas.id = 'harbor-canvas';
  canvas.setAttribute('role', 'img');
  canvas.setAttribute(
    'aria-label',
    '一座罩在玻璃中、置于胡桃木展台上的微缩北欧港口：灯塔立在岩石小山上，红白木屋和黄色房屋错落其间，木栈桥边停着两艘红白渔船，周围是清澈的港湾、松树和粉色花丛。',
  );
  stage.appendChild(canvas);

  setLoader('铺设海港与街巷…');
  await waitFrames(2);

  try {
    world = createHarbor(canvas, {
      onViewChange: (viewId) => syncPresetButtons(viewId),
      onAutoRotateChange: (enabled) => syncAutoRotateUI(enabled),
      onInteraction: () => {
        clearActivePreset();
        dismissHint();
      },
      onContextLost: () => {
        showError('图形上下文暂时丢失，三维展柜已暂停。请刷新页面重新进入玻璃小镇。');
      },
      onContextRestored: () => {
        window.location.reload();
      },
    });
  } catch (error) {
    console.error('无法初始化三维展柜：', error);
    canvas.remove();
    showError('三维展柜初始化失败。请刷新页面重试；若仍无法显示，请开启浏览器硬件加速或换用最新版浏览器。');
    return;
  }

  if (import.meta.env.DEV) {
    window.__harbor = world;
  }

  setLoader('擦亮玻璃罩，点亮灯塔…');
  await waitFrame();
  world.start();

  // Wait until at least two real frames have been drawn before lifting the
  // curtain, so the first thing seen is the completely assembled miniature.
  await waitFrames(3);
  await wait(220);
  stage.classList.add('is-ready');
  app.classList.add('is-ready');
  hideLoader();
  bindEvents();
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', boot, { once: true });
} else {
  boot();
}
