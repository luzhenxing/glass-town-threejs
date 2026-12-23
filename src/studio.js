import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import {
  INSPECTABLES,
  INSPECT_CATEGORIES,
  getInspectCategory,
  getInspectable,
} from './harbor/catalog.js';
import { createHarborExhibit } from './harbor/exhibit.js';

const BACKGROUNDS = {
  paper: { label: '暖沙', color: '#ece7de', tone: 'light' },
  mist: { label: '海雾', color: '#d5dcd8', tone: 'light' },
  ink: { label: '夜港', color: '#1e2b2c', tone: 'dark' },
};

const CATEGORY_VIEWS = {
  houses: [0.72, 0.46, 0.86],
  landmark: [0.58, 0.3, 0.95],
  harbor: [0.62, 0.54, 0.82],
  boats: [0.62, 0.36, 0.9],
  terrain: [0.5, 0.64, 0.84],
  rocks: [0.6, 0.48, 0.9],
  plants: [0.6, 0.38, 0.9],
};

const ITEM_VIEWS = {
  'earth-core': [0.52, 0.54, 0.88],
  'water-bottom': [0.42, 0.72, 0.75],
  'water-fragments': [0.36, 0.76, 0.72],
  'water-surface': [0.42, 0.7, 0.76],
  'water-reflections': [0.28, 0.84, 0.62],
};

// Additive glints are deliberately faint over the harbor water. Against a
// clean inspection backdrop they need a viewer-only exposure lift, applied
// after the scene update (which resets these opacities every frame).
const VIEWING_EXPOSURE = {
  'water-reflections': 4.2,
};

const PADDING = 1.16;
const MOTION_QUERY = window.matchMedia('(prefers-reduced-motion: reduce)');
const numberFormat = new Intl.NumberFormat('zh-CN');
const pad2 = (value) => String(value).padStart(2, '0');

const $ = (id) => document.getElementById(id);

// ── DOM references ─────────────────────────────────────────────────────────
const atelier = $('atelier');
const viewer = document.querySelector('.viewer');
const viewport = $('viewport');
const canvas = $('scene-canvas');
const searchInput = $('search-input');
const searchClear = $('search-clear');
const searchLabel = searchInput.closest('.search');
const chipsRoot = $('category-chips');
const itemScroll = $('item-scroll');
const itemList = $('item-list');
const emptyState = $('empty-state');
const emptyReset = $('empty-reset');
const resultCount = $('result-count');
const specimenCard = document.querySelector('.specimen-card');
const specimenCategory = $('specimen-category');
const specimenName = $('specimen-name');
const specimenNote = $('specimen-note');
const specimenStats = $('specimen-stats');
const specimenId = $('specimen-id');
const specimenScope = $('specimen-scope');
const glowHint = $('glow-hint');
const glowHintAction = $('glow-hint-action');
const dockIndex = $('dock-index');
const dockTotal = $('dock-total');
const dockPosition = $('dock-position');
const prevButton = $('prev-item');
const nextButton = $('next-item');
const autoRotateButton = $('auto-rotate');
const resetButton = $('reset-view');
const backgroundButtons = Array.from(document.querySelectorAll('.swatch-button'));
const backgroundName = $('bg-name');
const skipCanvas = $('skip-canvas');
const loadingOverlay = $('loading-overlay');
const errorPanel = $('viewport-error');
const errorDetail = $('viewport-error-detail');
const themeMeta = document.querySelector('meta[name="theme-color"]');

const state = {
  category: 'all',
  query: '',
  selectedId: null,
  visibleIds: [],
  background: 'paper',
  userPickedBackground: false,
  autoRotate: false,
  filterApplied: false,
};

// Filled by createUi().
const rowById = new Map();
const rows = [];
const groupElements = [];
const chipButtons = new Map();
let activeRow = null;

// Filled by initScene().
let scene;
let camera;
let renderer;
let controls;
let exhibit;
let parking;
let active;
let keyLight;
let fillLight;
let rimLight;
let keyTarget;
let fillTarget;
let rimTarget;
let currentItem = null;
let viewTween = null;
let addressReady = false;

function boot() {
  try {
    initScene();
    buildUi();
    bindEvents();
    resizeViewport();
    applyLocationState({ initial: true });
    addressReady = true;
    updateAddress('replace');
    renderer.setAnimationLoop(renderFrame);

    // Let the browser paint the first rendered frame before lifting the veil.
    requestAnimationFrame(() => {
      atelier.dataset.ready = 'true';
      scrollRowIntoView(activeRow, 'auto');
    });
  } catch (error) {
    showFatal(error);
  }
}

// ── Scene: one shared exhibit, viewed through an isolated stage ────────────

function initScene() {
  renderer = new THREE.WebGLRenderer({
    canvas,
    antialias: true,
    powerPreference: 'high-performance',
  });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.04;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;

  scene = new THREE.Scene();
  scene.background = new THREE.Color(BACKGROUNDS.paper.color);
  camera = new THREE.PerspectiveCamera(35, 1, 0.01, 120);
  camera.position.set(2.2, 2.1, 3.4);

  const pmrem = new THREE.PMREMGenerator(renderer);
  const room = new RoomEnvironment();
  const environmentTarget = pmrem.fromScene(room, 0.035);
  scene.environment = environmentTarget.texture;
  scene.environmentIntensity = 0.76;
  pmrem.dispose();

  // A small three-point rig follows the selected object and is scaled to its
  // bounding sphere, so a moss cushion and the whole island get the same
  // quality of light and shadow detail.
  scene.add(new THREE.HemisphereLight(0xfff7ea, 0x5d615a, 0.5));
  keyLight = new THREE.DirectionalLight(0xfff0dc, 2.15);
  keyLight.castShadow = true;
  keyLight.shadow.mapSize.set(2048, 2048);
  keyLight.shadow.bias = -0.00025;
  fillLight = new THREE.DirectionalLight(0xd8e7ff, 0.55);
  rimLight = new THREE.DirectionalLight(0xc2dcd5, 1.2);
  keyTarget = new THREE.Object3D();
  fillTarget = new THREE.Object3D();
  rimTarget = new THREE.Object3D();
  scene.add(keyLight, fillLight, rimLight, keyTarget, fillTarget, rimTarget);
  keyLight.target = keyTarget;
  fillLight.target = fillTarget;
  rimLight.target = rimTarget;

  controls = new OrbitControls(camera, canvas);
  controls.enableDamping = true;
  controls.dampingFactor = 0.075;
  controls.enablePan = false;
  controls.rotateSpeed = 0.72;
  controls.zoomSpeed = 0.9;
  controls.autoRotateSpeed = 1.15;
  controls.minPolarAngle = 0.035;
  controls.maxPolarAngle = Math.PI - 0.035;
  controls.target.set(0, 0.55, 0);
  controls.addEventListener('start', () => {
    // A new drag or wheel gesture always wins over an in-flight reframing.
    viewTween = null;
  });

  // One factory call gives us the exact geometry and materials used on the
  // harbour page. There are no copies or baked export files in this page.
  exhibit = createHarborExhibit({
    includeCabinet: false,
    anisotropy: renderer.capabilities.getMaxAnisotropy(),
  });
  exhibit.root.updateWorldMatrix(true, true);

  parking = new THREE.Group();
  parking.name = 'atelier-parking';
  parking.visible = false;
  active = new THREE.Group();
  active.name = 'atelier-active-specimen';
  scene.add(parking, active);

  // Every catalogue entry is re-parented (not cloned) into the unrendered
  // parking group. Matrices are preserved by attach(), so pulling an object out
  // is just another re-parent: lights, sprites, wakes and shader uniforms move
  // with the original live nodes.
  for (const item of exhibit.items) parkObject(item.object);
  setBackground('paper');
}

function parkObject(object) {
  if (object.parent === parking) return;
  parking.attach(object);
}

function setBackground(key, { manual = false } = {}) {
  const chosen = BACKGROUNDS[key];
  if (!chosen) return;
  state.background = key;
  if (manual) state.userPickedBackground = true;

  viewer.dataset.bg = key;
  viewport.dataset.bg = key;
  viewport.dataset.tone = chosen.tone;
  scene.background.set(chosen.color);
  backgroundName.textContent = chosen.label;
  backgroundButtons.forEach((button) => {
    button.setAttribute('aria-pressed', String(button.dataset.bg === key));
  });
  if (themeMeta) themeMeta.setAttribute('content', chosen.color);
  updateSpecimenHints();
}

function chooseAutomaticBackground(itemId) {
  if (state.userPickedBackground) return;
  // Additive light streaks are invisible on pale paper; give that one specimen
  // a dark, equally clean backdrop unless the visitor has chosen a colour.
  setBackground(itemId === 'water-reflections' ? 'ink' : 'paper');
}

function positionLightRig(center, radius) {
  keyTarget.position.copy(center);
  fillTarget.position.copy(center);
  rimTarget.position.copy(center);
  keyTarget.updateMatrixWorld();
  fillTarget.updateMatrixWorld();
  rimTarget.updateMatrixWorld();
  keyLight.position.copy(center).addScaledVector(new THREE.Vector3(2.5, 3.7, 2.8), radius);
  fillLight.position.copy(center).addScaledVector(new THREE.Vector3(-3.3, 1.15, 1.9), radius);
  rimLight.position.copy(center).addScaledVector(new THREE.Vector3(-1.45, 2.65, -3.6), radius);
  const shadow = keyLight.shadow;
  const extent = radius * 1.8;
  shadow.camera.left = -extent;
  shadow.camera.right = extent;
  shadow.camera.top = extent;
  shadow.camera.bottom = -extent;
  shadow.camera.near = Math.max(0.02, radius * 0.45);
  shadow.camera.far = radius * 15;
  shadow.camera.updateProjectionMatrix();
  shadow.normalBias = Math.max(0.001, radius * 0.005);
  shadow.bias = -0.00025;
  shadow.needsUpdate = true;
}

function getViewDirection(item) {
  return new THREE.Vector3(...(ITEM_VIEWS[item.id] || CATEGORY_VIEWS[item.category] || CATEGORY_VIEWS.houses));
}

function fitItem(item, { animate = true, direction = null } = {}) {
  const object = item.object;
  object.updateWorldMatrix(true, true);
  const bounds = new THREE.Box3().setFromObject(object);
  if (bounds.isEmpty()) throw new Error(`物件「${item.name}」没有可显示的几何体。`);

  const center = bounds.getCenter(new THREE.Vector3());
  const size = bounds.getSize(new THREE.Vector3());
  const radius = Math.max(size.length() * 0.5, 0.06);
  const vfov = THREE.MathUtils.degToRad(camera.fov);
  const hfov = 2 * Math.atan(Math.tan(vfov / 2) * camera.aspect);
  const limitingFov = Math.min(vfov, hfov);
  const distance = Math.max((radius / Math.sin(limitingFov / 2)) * PADDING, radius * 2.3);
  const viewDirection = (direction || getViewDirection(item)).clone().normalize();
  const destination = center.clone().addScaledVector(viewDirection, distance);

  camera.near = Math.max(0.004, radius * 0.045);
  camera.far = Math.max(60, distance + radius * 18);
  camera.updateProjectionMatrix();

  controls.minDistance = Math.max(radius * 0.28, 0.035);
  controls.maxDistance = Math.max(radius * 7.5, distance * 2.4, 2);

  positionLightRig(center, radius);

  if (animate && !MOTION_QUERY.matches) {
    const now = performance.now();
    viewTween = {
      startedAt: now,
      duration: 680,
      fromPosition: camera.position.clone(),
      toPosition: destination,
      fromTarget: controls.target.clone(),
      toTarget: center.clone(),
    };
  } else {
    viewTween = null;
    camera.position.copy(destination);
    controls.target.copy(center);
    controls.update();
  }
}

function updateTween(now) {
  if (!viewTween) return;
  const elapsed = (now - viewTween.startedAt) / viewTween.duration;
  const progress = Math.min(Math.max(elapsed, 0), 1);
  const eased = progress < 0.5
    ? 4 * progress * progress * progress
    : 1 - Math.pow(-2 * progress + 2, 3) / 2;
  camera.position.lerpVectors(viewTween.fromPosition, viewTween.toPosition, eased);
  controls.target.lerpVectors(viewTween.fromTarget, viewTween.toTarget, eased);
  if (progress >= 1) viewTween = null;
}

function renderFrame(now) {
  exhibit.update(now / 1000);
  const exposure = currentItem ? VIEWING_EXPOSURE[currentItem.id] : null;
  if (exposure) {
    currentItem.object.traverse((child) => {
      if (child.isMesh && child.material?.transparent) {
        child.material.opacity = Math.min(1, child.material.opacity * exposure);
      }
    });
  }
  updateTween(now);
  controls.update();
  renderer.render(scene, camera);
}

function resizeViewport() {
  const width = viewport.clientWidth;
  const height = viewport.clientHeight;
  if (!width || !height) return;
  const oldWidth = canvas.__cssWidth || 0;
  const oldHeight = canvas.__cssHeight || 0;
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.setSize(width, height, false);
  camera.aspect = width / height;
  camera.updateProjectionMatrix();

  // Re-fit on orientation or panel resize, preserving the visitor's own orbit
  // angle if they have already rotated the current specimen. Pixel-only changes
  // (for example the address bar appearing on a phone) leave the camera alone.
  const dimensionsChanged = oldWidth !== width || oldHeight !== height;
  if (currentItem && oldWidth && oldHeight && dimensionsChanged) {
    const direction = camera.position.clone().sub(controls.target);
    if (direction.lengthSq() > 1e-8) {
      fitItem(currentItem, { animate: false, direction: direction.normalize() });
    }
  }
  canvas.__cssWidth = width;
  canvas.__cssHeight = height;
}

// ── Selecting and reframing one specimen ──────────────────────────────────

function measure(object) {
  let meshes = 0;
  let triangles = 0;
  object.traverse((child) => {
    if (!child.isMesh || !child.geometry) return;
    meshes += 1;
    const geometry = child.geometry;
    const indexCount = geometry.index ? geometry.index.count : (geometry.attributes.position?.count || 0);
    triangles += Math.floor(indexCount / 3) * (child.isInstancedMesh ? child.count : 1);
  });
  return { meshes, triangles };
}

function selectItem(id, { animate = true, scroll = true, address = 'push', direction = null } = {}) {
  const item = exhibit.itemsById.get(id);
  if (!item) return;

  if (currentItem !== item) {
    if (currentItem) parkObject(currentItem.object);
    active.attach(item.object);
    active.updateMatrixWorld(true);
    currentItem = item;
    state.selectedId = id;
    chooseAutomaticBackground(id);

    const category = getInspectCategory(item.category);
    specimenCategory.textContent = category.label;
    specimenName.textContent = item.name;
    specimenNote.textContent = item.note;
    specimenId.textContent = item.id;

    const stats = measure(item.object);
    specimenStats.textContent = `${numberFormat.format(stats.meshes)} 个网格 · ${numberFormat.format(stats.triangles)} 个三角面`;
    document.title = `${item.name} · 玻璃小镇工坊`;

    activeRow = rowById.get(id) || null;
    for (const row of rows) {
      const selected = row.meta.id === id;
      row.button.setAttribute('aria-current', String(selected));
      row.button.tabIndex = selected ? 0 : -1;
    }
    if (scroll) scrollRowIntoView(activeRow, 'smooth');
    updateSpecimenHints();
    if (address && address !== false) updateAddress(address === true ? 'replace' : address);
  }

  fitItem(item, { animate, direction });
  updateNavigation();
}

function resetView() {
  if (!currentItem) return;
  fitItem(currentItem, { animate: true });
}

function stepItem(delta, { focus = false } = {}) {
  const list = state.visibleIds;
  if (list.length < 2) return;
  const currentIndex = list.indexOf(state.selectedId);
  const nextIndex = currentIndex < 0
    ? 0
    : (currentIndex + delta + list.length) % list.length;
  selectItem(list[nextIndex], { animate: true, scroll: true });
  if (focus) focusItem(state.selectedId);
}

function focusItem(id) {
  const row = rowById.get(id);
  if (!row || row.el.hidden) return;
  for (const entry of rows) entry.button.tabIndex = entry === row ? 0 : -1;
  activeRow = row;
  row.button.focus({ preventScroll: true });
}

function updateNavigation() {
  const list = state.visibleIds;
  const index = list.indexOf(state.selectedId);
  const canStep = list.length > 1 && index !== -1;
  prevButton.disabled = !canStep;
  nextButton.disabled = !canStep;

  if (index === -1) {
    dockIndex.textContent = '—';
    dockTotal.textContent = '';
    dockPosition.setAttribute('aria-label', '当前物件不在筛选结果中');
  } else {
    dockIndex.textContent = pad2(index + 1);
    dockTotal.textContent = `/ ${pad2(list.length)}`;
    dockPosition.setAttribute('aria-label', `当前结果第 ${index + 1} 件，共 ${list.length} 件`);
  }

  if (!canStep) {
    prevButton.title = '上一个物件（← / ↑）';
    nextButton.title = '下一个物件（→ / ↓）';
    return;
  }
  const prev = list[(index - 1 + list.length) % list.length];
  const next = list[(index + 1) % list.length];
  prevButton.title = `上一个：${getInspectable(prev)?.name || ''}（← / ↑）`;
  nextButton.title = `下一个：${getInspectable(next)?.name || ''}（→ / ↓）`;
}

function readAddressState() {
  const params = new URLSearchParams(window.location.search);
  const bg = params.get('bg');
  const category = params.get('category');
  return {
    itemId: params.get('item'),
    query: params.get('q') || '',
    category: category && chipButtons.has(category) ? category : 'all',
    background: bg && BACKGROUNDS[bg] ? bg : null,
  };
}

function updateAddress(mode = 'replace') {
  if (!addressReady) return;
  const params = new URLSearchParams();
  if (state.selectedId && state.selectedId !== INSPECTABLES[0].id) params.set('item', state.selectedId);
  const query = state.query.trim();
  if (query) params.set('q', query);
  if (state.category !== 'all') params.set('category', state.category);
  if (state.userPickedBackground) params.set('bg', state.background);

  const search = params.toString();
  const next = `${window.location.pathname}${search ? `?${search}` : ''}${window.location.hash}`;
  const current = `${window.location.pathname}${window.location.search}${window.location.hash}`;
  if (next === current) return;
  if (mode === 'push') window.history.pushState({ atelier: true }, '', next);
  else window.history.replaceState({ atelier: true }, '', next);
}

function applyLocationState({ initial = false } = {}) {
  const locationState = readAddressState();
  state.query = locationState.query;
  searchInput.value = locationState.query;
  syncSearchValue();

  state.category = locationState.category;
  chipButtons.forEach((button, id) => {
    button.setAttribute('aria-pressed', String(id === locationState.category));
  });

  if (locationState.background) {
    setBackground(locationState.background, { manual: true });
  } else {
    state.userPickedBackground = false;
    chooseAutomaticBackground(locationState.itemId || INSPECTABLES[0].id);
  }

  const wantedId = locationState.itemId && exhibit.itemsById.has(locationState.itemId)
    ? locationState.itemId
    : (initial ? INSPECTABLES[0].id : (state.selectedId || INSPECTABLES[0].id));
  selectItem(wantedId, { animate: false, scroll: false, address: false });
  applyFilter({ initial: true, address: false });
}

function updateSpecimenHints() {
  const noResults = state.filterApplied && state.visibleIds.length === 0;
  specimenScope.hidden = !noResults;
  if (noResults) specimenScope.textContent = '当前筛选无匹配，展台仍保留刚才查看的物件。';

  const faintGlow = currentItem?.id === 'water-reflections' && state.background !== 'ink';
  glowHint.hidden = !faintGlow;
}

function setAutoRotate(enabled) {
  state.autoRotate = Boolean(enabled);
  controls.autoRotate = state.autoRotate;
  autoRotateButton.setAttribute('aria-pressed', String(state.autoRotate));
}

function toggleAutoRotate() {
  setAutoRotate(!state.autoRotate);
}

// ── Archive UI: category chips, searchable list, keyboard navigation ──────

function buildUi() {
  const allCount = INSPECTABLES.length;
  const categoryDefs = [{ id: 'all', label: '全部', mark: '00' }, ...INSPECT_CATEGORIES];

  for (const category of categoryDefs) {
    const count = category.id === 'all'
      ? allCount
      : INSPECTABLES.filter((item) => item.category === category.id).length;
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'chip';
    button.dataset.category = category.id;
    button.setAttribute('aria-pressed', String(category.id === state.category));
    button.append(document.createTextNode(category.label));
    const number = document.createElement('small');
    number.textContent = String(count);
    button.append(number);
    button.addEventListener('click', () => setCategory(category.id));
    chipsRoot.append(button);
    chipButtons.set(category.id, button);
  }

  for (const category of INSPECT_CATEGORIES) {
    const items = INSPECTABLES
      .map((item, index) => ({ item, index }))
      .filter(({ item }) => item.category === category.id);

    const heading = document.createElement('li');
    heading.className = 'list-group';
    heading.dataset.category = category.id;
    heading.title = category.caption;
    const label = document.createElement('span');
    label.textContent = category.label;
    const rule = document.createElement('span');
    rule.className = 'list-group-rule';
    const count = document.createElement('span');
    count.className = 'list-group-count';
    count.textContent = String(items.length).padStart(2, '0');
    heading.append(label, rule, count);
    itemList.append(heading);
    groupElements.push(heading);

    for (const { item, index } of items) {
      const row = document.createElement('li');
      row.className = 'item-row';
      row.dataset.category = category.id;

      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'item-button';
      button.dataset.id = item.id;
      button.setAttribute('aria-current', 'false');
      button.tabIndex = -1;
      button.setAttribute('aria-label', `${item.name}，${category.label}`);

      const number = document.createElement('span');
      number.className = 'item-no';
      number.textContent = pad2(index + 1);
      const name = document.createElement('span');
      name.className = 'item-name';
      name.textContent = item.name;
      const tag = document.createElement('span');
      tag.className = 'item-tag';
      tag.textContent = category.label;
      button.append(number, name, tag);
      button.addEventListener('click', () => {
        selectItem(item.id, { animate: true, scroll: false });
      });

      row.append(button);
      itemList.append(row);
      const entry = {
        el: row,
        button,
        numberEl: number,
        meta: item,
        category: category.id,
        searchText: `${item.name} ${item.note} ${category.label} ${item.id}`.toLowerCase(),
      };
      rows.push(entry);
      rowById.set(item.id, entry);
    }
  }

  emptyReset.addEventListener('click', () => {
    clearFilters();
    focusItem(state.selectedId);
  });
  searchClear.addEventListener('click', () => {
    searchInput.value = '';
    state.query = '';
    syncSearchValue();
    applyFilter();
    searchInput.focus();
  });
}

function bindEvents() {
  searchInput.addEventListener('input', () => {
    state.query = searchInput.value;
    syncSearchValue();
    applyFilter();
  });
  searchInput.addEventListener('search', () => {
    state.query = searchInput.value;
    syncSearchValue();
    applyFilter();
  });
  searchInput.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && searchInput.value) {
      event.preventDefault();
      event.stopPropagation();
      searchInput.value = '';
      state.query = '';
      syncSearchValue();
      applyFilter();
    }
  });

  prevButton.addEventListener('click', () => stepItem(-1));
  nextButton.addEventListener('click', () => stepItem(1));
  resetButton.addEventListener('click', resetView);
  autoRotateButton.addEventListener('click', toggleAutoRotate);
  backgroundButtons.forEach((button) => {
    button.addEventListener('click', () => {
      setBackground(button.dataset.bg, { manual: true });
      updateAddress('replace');
    });
  });
  glowHintAction.addEventListener('click', () => {
    setBackground('ink', { manual: true });
    updateAddress('replace');
    backgroundButtons.find((button) => button.dataset.bg === 'ink')?.focus({ preventScroll: true });
  });
  skipCanvas.addEventListener('click', (event) => {
    event.preventDefault();
    canvas.focus();
  });
  window.addEventListener('popstate', () => applyLocationState());

  document.addEventListener('keydown', (event) => {
    if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey) return;
    const focused = document.activeElement;
    const tag = focused?.tagName;
    const isTyping = tag === 'INPUT' || tag === 'TEXTAREA' || Boolean(focused?.isContentEditable);
    if (isTyping) return;
    const focusInList = Boolean(focused && itemList.contains(focused));

    if (event.key === '/') {
      event.preventDefault();
      searchInput.focus();
      searchInput.select();
      return;
    }
    const onInteractive = tag === 'BUTTON' || tag === 'A';
    switch (event.key) {
      case 'ArrowLeft':
      case 'ArrowUp':
        event.preventDefault();
        stepItem(-1, { focus: focusInList });
        break;
      case 'ArrowRight':
      case 'ArrowDown':
        event.preventDefault();
        stepItem(1, { focus: focusInList });
        break;
      case 'r':
      case 'R':
        resetView();
        break;
      case ' ':
      case 'Spacebar':
        if (!onInteractive && !focusInList) {
          event.preventDefault();
          toggleAutoRotate();
        }
        break;
      default:
        break;
    }
  });

  if (typeof ResizeObserver !== 'undefined') {
    new ResizeObserver(() => resizeViewport()).observe(viewport);
  } else {
    window.addEventListener('resize', resizeViewport);
  }
  window.addEventListener('orientationchange', () => {
    requestAnimationFrame(() => {
      resizeViewport();
      if (currentItem) fitItem(currentItem, { animate: false });
    });
  });
}

function syncSearchValue() {
  const hasValue = searchInput.value.length > 0;
  searchLabel.classList.toggle('has-value', hasValue);
  searchClear.hidden = !hasValue;
}

function setCategory(categoryId) {
  if (!chipButtons.has(categoryId)) return;
  state.category = categoryId;
  chipButtons.forEach((button, id) => {
    button.setAttribute('aria-pressed', String(id === categoryId));
  });
  applyFilter({ address: 'push' });
  itemScroll.scrollTo({ left: 0, top: 0 });
}

function clearFilters() {
  state.category = 'all';
  state.query = '';
  searchInput.value = '';
  chipButtons.forEach((button, id) => button.setAttribute('aria-pressed', String(id === 'all')));
  syncSearchValue();
  applyFilter({ address: 'replace' });
}

function applyFilter({ initial = false, address = 'replace' } = {}) {
  const query = state.query.trim().toLowerCase();
  const category = state.category;
  const shownByCategory = new Map();
  const visibleIds = [];
  let visibleNumber = 0;

  for (const row of rows) {
    const visible = (category === 'all' || row.category === category)
      && (!query || row.searchText.includes(query));
    row.el.hidden = !visible;
    if (visible) {
      visibleNumber += 1;
      row.numberEl.textContent = pad2(visibleNumber);
      visibleIds.push(row.meta.id);
      shownByCategory.set(row.category, (shownByCategory.get(row.category) || 0) + 1);
    }
  }
  for (const heading of groupElements) {
    heading.hidden = !shownByCategory.has(heading.dataset.category);
  }
  state.visibleIds = visibleIds;
  state.filterApplied = true;

  const filtered = Boolean(query) || category !== 'all';
  const hasResults = visibleIds.length > 0;
  itemList.hidden = !hasResults;
  emptyState.hidden = hasResults;
  resultCount.textContent = hasResults
    ? (filtered ? `找到 ${visibleIds.length} 件` : `共 ${visibleIds.length} 件`)
    : '没有匹配的物件';

  if (hasResults && !visibleIds.includes(state.selectedId)) {
    // While filtering, bring the first match straight onto the clean stage.
    selectItem(visibleIds[0], { animate: false, scroll: false, address: false });
  }
  updateNavigation();
  updateSpecimenHints();
  if (address && address !== false) updateAddress(address === true ? 'replace' : address);

  if (!initial && hasResults && state.selectedId && activeRow) {
    // Let the list change layout before centering the active row.
    requestAnimationFrame(() => scrollRowIntoView(activeRow, 'auto'));
  }
}

function scrollRowIntoView(row, behavior = 'smooth') {
  const element = row?.el || row;
  if (!element || typeof element.getBoundingClientRect !== 'function') return;
  if (window.matchMedia('(max-width: 960px)').matches) return;
  const actualBehavior = MOTION_QUERY.matches ? 'auto' : behavior;
  const viewRect = itemScroll.getBoundingClientRect();
  const rowRect = element.getBoundingClientRect();
  const delta = rowRect.top - viewRect.top - (itemScroll.clientHeight - rowRect.height) / 2;
  itemScroll.scrollBy({ top: delta, behavior: actualBehavior });
}

function showFatal(error) {
  console.error(error);
  if (loadingOverlay) loadingOverlay.style.display = 'none';
  if (errorPanel) errorPanel.hidden = false;
  if (errorDetail) {
    const reason = error && error.message ? `（${String(error.message).slice(0, 140)}）` : '';
    errorDetail.textContent = `请确认浏览器已启用 WebGL 与硬件加速后刷新页面。${reason}`;
  }
}

// A small inspection hook for local development and QA. It exposes the live
// scene graph only on this page and is not used by the UI code.
window.__atelier = {
  get scene() { return scene; },
  get camera() { return camera; },
  get renderer() { return renderer; },
  get controls() { return controls; },
  get exhibit() { return exhibit; },
  get state() { return state; },
  get current() { return currentItem; },
  get parking() { return parking; },
  items: () => exhibit?.items || [],
  select: (id) => selectItem(id, { animate: false }),
  setBackground: (key) => {
    setBackground(key, { manual: true });
    updateAddress('replace');
  },
  resetView,
  measure,
  projectedBounds: () => {
    if (!currentItem) return null;
    const box = new THREE.Box3().setFromObject(currentItem.object);
    const min = { x: Infinity, y: Infinity };
    const max = { x: -Infinity, y: -Infinity };
    const corner = new THREE.Vector3();
    for (const x of [box.min.x, box.max.x]) {
      for (const y of [box.min.y, box.max.y]) {
        for (const z of [box.min.z, box.max.z]) {
          corner.set(x, y, z).project(camera);
          min.x = Math.min(min.x, corner.x);
          max.x = Math.max(max.x, corner.x);
          min.y = Math.min(min.y, corner.y);
          max.y = Math.max(max.y, corner.y);
        }
      }
    }
    return { min: box.min.toArray(), max: box.max.toArray(), ndc: { minX: min.x, maxX: max.x, minY: min.y, maxY: max.y } };
  },
};

boot();
