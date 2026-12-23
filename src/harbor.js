import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { createTextures } from './harbor/textures.js';
import { createMaterials } from './harbor/materials.js';
import { createLandscape, PEAK } from './harbor/landscape.js';
import { createTown } from './harbor/town.js';
import { BASE_TOP, createCabinet } from './harbor/cabinet.js';

export const VIEW_DEFINITIONS = {
  overview: {
    label: '全景',
    // Aim a little below the exhibit's midpoint so the near corner of the
    // wooden base clears the bottom control dock at every aspect ratio.
    target: [0, 1.32, 0],
    az: 0.62,
    polar: 1.12,
    radius: 12.8,
    // Half-width (in world units) that must stay in frame. At 3.8 the full
    // square base clears both side panes on a 390px portrait screen.
    fitWidth: 3.8,
  },
  lighthouse: {
    label: '灯塔',
    target: [PEAK.x - 0.12, 2.08, PEAK.z + 0.06],
    az: 0.82,
    polar: 1.125,
    radius: 5.9,
    fitWidth: 2.1,
  },
  harbor: {
    label: '码头',
    target: [0.12, 1.22, 0.42],
    az: 0.43,
    polar: 1.16,
    radius: 7.8,
    fitWidth: 2.65,
  },
  houses: {
    label: '屋群',
    target: [0.48, 2.04, -0.25],
    az: 0.78,
    polar: 1.02,
    radius: 8.0,
    fitWidth: 2.8,
  },
};

function easeInOutCubic(t) {
  return t < 0.5 ? 4 * t * t * t : 1 - ((-2 * t + 2) ** 3) / 2;
}

export function createHarbor(canvas, hooks = {}) {
  const renderer = new THREE.WebGLRenderer({
    canvas,
    antialias: true,
    alpha: false,
    powerPreference: 'high-performance',
    stencil: false,
  });
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.02;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.setClearColor(0x0b0c0f, 1);

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x0b0c0f);
  scene.fog = new THREE.Fog(0x0b0d10, 15, 37);

  const camera = new THREE.PerspectiveCamera(30, 1, 0.1, 100);
  camera.position.set(7.2, 6.4, 8.6);

  // Studio environment for believable brass, glass and varnished wood.
  const pmrem = new THREE.PMREMGenerator(renderer);
  const room = new RoomEnvironment();
  const environmentTarget = pmrem.fromScene(room, 0.035);
  scene.environment = environmentTarget.texture;
  scene.environmentIntensity = 0.64;
  pmrem.dispose();
  room.traverse((child) => {
    if (child.isMesh) {
      child.geometry?.dispose();
      if (Array.isArray(child.material)) child.material.forEach((m) => m.dispose());
      else child.material?.dispose();
    }
  });

  const hemi = new THREE.HemisphereLight(0xc2d2dd, 0x3a281e, 0.46);
  scene.add(hemi);

  const keyLight = new THREE.DirectionalLight(0xffebd3, 2.9);
  keyLight.position.set(5.8, 10.8, 7.0);
  keyLight.target.position.set(0.15, 1.0, -0.1);
  keyLight.castShadow = true;
  keyLight.shadow.mapSize.set(2048, 2048);
  keyLight.shadow.camera.left = -4.6;
  keyLight.shadow.camera.right = 4.6;
  keyLight.shadow.camera.top = 5.6;
  keyLight.shadow.camera.bottom = -4.5;
  keyLight.shadow.camera.near = 1;
  keyLight.shadow.camera.far = 28;
  keyLight.shadow.bias = -0.00045;
  keyLight.shadow.normalBias = 0.024;
  keyLight.shadow.radius = 3.2;
  keyLight.name = '主光·暖白';
  scene.add(keyLight);
  scene.add(keyLight.target);

  const fillLight = new THREE.DirectionalLight(0x9ab7d8, 0.48);
  fillLight.position.set(-6.5, 4.2, -4.8);
  fillLight.name = '轮廓补光·冷蓝';
  scene.add(fillLight);

  const frontFill = new THREE.DirectionalLight(0xffd4ae, 0.22);
  frontFill.position.set(-4.8, 2.7, 8.0);
  frontFill.name = '正面柔和补光';
  scene.add(frontFill);

  const textures = createTextures();
  const materials = createMaterials(textures);
  const cabinet = createCabinet(materials, textures);
  scene.add(cabinet.group);

  // The miniature root sits on top of the walnut base. Everything inside the
  // vitrine (water at y=0.23 local) shares this shifted origin.
  const miniature = new THREE.Group();
  miniature.name = 'harbor-miniature';
  miniature.position.y = BASE_TOP;
  scene.add(miniature);
  const landscape = createLandscape(materials, textures);
  miniature.add(landscape.group);
  const town = createTown(materials, textures);
  miniature.add(town.group);

  // Give the larger floor textures crisper grazing-angle detail.
  const anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
  [textures.table, textures.walnut, textures.stone, textures.slate].forEach((texture) => {
    texture.anisotropy = anisotropy;
    texture.needsUpdate = true;
  });

  const controls = new OrbitControls(camera, canvas);
  controls.enableDamping = true;
  controls.dampingFactor = 0.062;
  controls.enablePan = false;
  controls.rotateSpeed = 0.64;
  controls.zoomSpeed = 0.85;
  controls.autoRotateSpeed = 1.05;
  controls.minDistance = 4.3;
  controls.maxDistance = 23;
  controls.minPolarAngle = 0.16;
  controls.maxPolarAngle = 1.49;
  controls.target.set(0, 1.66, 0);
  controls.touches = {
    ONE: THREE.TOUCH.ROTATE,
    TWO: THREE.TOUCH.DOLLY_ROTATE,
  };
  controls.update();

  const state = {
    activeView: 'overview',
    autoRotate: false,
    userInteracted: false,
    disposed: false,
    transitioning: null,
  };

  function isShortLandscape() {
    return height > 0 && height < 520 && camera.aspect > 1.45;
  }

  function fitRadius(view) {
    const halfFov = THREE.MathUtils.degToRad(camera.fov / 2);
    const horizontalHalf = Math.tan(halfFov) * Math.max(camera.aspect, 0.42);
    const neededForWidth = view.fitWidth / horizontalHalf;
    let radius = Math.max(view.radius, neededForWidth);
    // On a phone held sideways the viewport is too short for the default
    // overview: step back a little so the base clears the bottom dock.
    if (isShortLandscape() && view === VIEW_DEFINITIONS.overview) {
      radius = Math.max(radius, 16.5);
    }
    return radius;
  }

  function targetAndPosition(view) {
    const radius = fitRadius(view);
    const sp = Math.sin(view.polar);
    const cp = Math.cos(view.polar);
    const lift = isShortLandscape() && view === VIEW_DEFINITIONS.overview ? 0.48 : 0;
    return {
      radius,
      target: new THREE.Vector3(view.target[0], view.target[1] - lift, view.target[2]),
      position: new THREE.Vector3(
        view.target[0] + radius * sp * Math.sin(view.az),
        view.target[1] - lift + radius * cp,
        view.target[2] + radius * sp * Math.cos(view.az),
      ),
    };
  }

  function refreshDistanceLimits(radius) {
    controls.maxDistance = Math.max(22.5, radius * 1.35);
    controls.minDistance = Math.min(4.3, radius * 0.55);
  }

  function updateFovForAspect() {
    let fov = 30;
    if (camera.aspect < 0.78) fov = 36;
    else if (camera.aspect < 1.08) fov = 33;
    if (camera.fov !== fov) {
      camera.fov = fov;
      camera.updateProjectionMatrix();
    } else {
      camera.updateProjectionMatrix();
    }
  }

  function setView(viewId, options = {}) {
    const view = VIEW_DEFINITIONS[viewId];
    if (!view) return false;
    const { instant = false, duration = 1.0 } = options;
    const destination = targetAndPosition(view);
    state.activeView = viewId;
    refreshDistanceLimits(destination.radius);

    if (instant) {
      state.transitioning = null;
      state.userInteracted = false;
      applyCamera(destination.position, destination.target);
      if (hooks.onViewChange) hooks.onViewChange(viewId);
      return true;
    }

    state.transitioning = {
      elapsed: 0,
      duration,
      fromPosition: camera.position.clone(),
      fromTarget: controls.target.clone(),
      toPosition: destination.position,
      toTarget: destination.target,
    };
    if (hooks.onViewChange) hooks.onViewChange(viewId);
    return true;
  }

  // Place the camera exactly on a target pose and drain any orbit inertia left
  // over from a previous drag, so a preset or reset never drifts afterwards.
  function applyCamera(position, target) {
    camera.position.copy(position);
    controls.target.copy(target);
    camera.lookAt(target);
    const damping = controls.enableDamping;
    controls.enableDamping = false;
    controls.update();
    controls.enableDamping = damping;
    camera.position.copy(position);
    controls.target.copy(target);
    camera.lookAt(target);
    controls.update();
  }

  function cancelMotion() {
    state.transitioning = null;
  }

  function setAutoRotate(enabled) {
    const next = Boolean(enabled);
    state.autoRotate = next;
    controls.autoRotate = next;
    if (next) {
      state.transitioning = null;
      state.userInteracted = true;
    }
    if (hooks.onAutoRotateChange) hooks.onAutoRotateChange(next);
  }

  function zoomBy(factor) {
    const view = VIEW_DEFINITIONS[state.activeView] ?? VIEW_DEFINITIONS.overview;
    let currentTarget;
    let currentPosition;
    if (state.transitioning) {
      currentTarget = state.transitioning.toTarget.clone();
      currentPosition = state.transitioning.toPosition.clone();
    } else {
      currentTarget = controls.target.clone();
      currentPosition = camera.position.clone();
    }
    const offset = currentPosition.sub(currentTarget);
    const distance = THREE.MathUtils.clamp(
      offset.length() * factor,
      controls.minDistance,
      Math.max(22.5, fitRadius(view) * 1.35),
    );
    offset.setLength(distance);
    const nextPosition = currentTarget.clone().add(offset);
    state.transitioning = {
      elapsed: 0,
      duration: 0.34,
      fromPosition: camera.position.clone(),
      fromTarget: controls.target.clone(),
      toPosition: nextPosition,
      toTarget: currentTarget,
    };
    state.userInteracted = true;
  }

  function reset() {
    setAutoRotate(false);
    setView('overview');
  }

  controls.addEventListener('start', () => {
    state.transitioning = null;
    state.userInteracted = true;
    if (state.autoRotate) {
      setAutoRotate(false);
    }
    if (hooks.onInteraction) hooks.onInteraction();
  });

  let width = 0;
  let height = 0;
  function resize() {
    const rect = canvas.getBoundingClientRect();
    const nextWidth = Math.max(1, Math.round(rect.width || canvas.clientWidth || window.innerWidth));
    const nextHeight = Math.max(1, Math.round(rect.height || canvas.clientHeight || window.innerHeight));
    if (nextWidth === width && nextHeight === height) return;
    width = nextWidth;
    height = nextHeight;
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, nextWidth < 720 ? 1.75 : 2));
    renderer.setSize(width, height, false);
    camera.aspect = width / height;
    updateFovForAspect();

    const view = VIEW_DEFINITIONS[state.activeView] ?? VIEW_DEFINITIONS.overview;
    const fitted = targetAndPosition(view);
    refreshDistanceLimits(fitted.radius);
    if (!state.userInteracted && !state.transitioning) {
      camera.position.copy(fitted.position);
      controls.target.copy(fitted.target);
      camera.lookAt(fitted.target);
      controls.update();
    } else if (state.transitioning) {
      const end = targetAndPosition(view);
      state.transitioning.toPosition.copy(end.position);
      state.transitioning.toTarget.copy(end.target);
    }
  }

  const clock = new THREE.Clock();
  let elapsed = 0;
  let frameId = 0;
  let running = false;

  function frame() {
    if (!running || state.disposed) return;
    frameId = requestAnimationFrame(frame);
    const delta = Math.min(clock.getDelta(), 0.05);
    elapsed += delta;
    const time = elapsed;

    landscape.update(time);
    town.update(time);
    cabinet.glintMaterial.opacity = 0.55 + 0.045 * Math.sin(time * 0.55);

    if (state.transitioning) {
      const tr = state.transitioning;
      tr.elapsed += delta;
      const t = Math.min(1, tr.elapsed / tr.duration);
      const eased = easeInOutCubic(t);
      camera.position.lerpVectors(tr.fromPosition, tr.toPosition, eased);
      controls.target.lerpVectors(tr.fromTarget, tr.toTarget, eased);
      camera.lookAt(controls.target);
      if (t >= 1) {
        state.transitioning = null;
        applyCamera(tr.toPosition, tr.toTarget);
        if (!state.autoRotate) state.userInteracted = false;
      }
    } else {
      controls.update();
    }
    // Keep the camera above the tabletop even during a fast transition.
    if (camera.position.y < 0.42) camera.position.y = 0.42;
    renderer.render(scene, camera);
  }

  function start() {
    if (running || state.disposed) return;
    running = true;
    clock.start();
    frameId = requestAnimationFrame(frame);
  }

  function stop() {
    running = false;
    cancelAnimationFrame(frameId);
  }

  function dispose() {
    state.disposed = true;
    stop();
    controls.dispose();
    environmentTarget.dispose();
    renderer.dispose();
  }

  // A context loss can happen on laptops after sleep; let the page show its
  // recovery notice instead of leaving a silent blank canvas.
  const onContextLost = (event) => {
    event.preventDefault();
    stop();
    if (hooks.onContextLost) hooks.onContextLost();
  };
  const onContextRestored = () => {
    if (hooks.onContextRestored) hooks.onContextRestored();
  };
  canvas.addEventListener('webglcontextlost', onContextLost, false);
  canvas.addEventListener('webglcontextrestored', onContextRestored, false);

  resize();
  setView('overview', { instant: true });

  return {
    renderer,
    scene,
    camera,
    controls,
    state,
    views: VIEW_DEFINITIONS,
    lighthousePosition: new THREE.Vector3(PEAK.x, BASE_TOP + 2.5, PEAK.z),
    resize,
    setView,
    zoomBy,
    reset,
    setAutoRotate,
    start,
    stop,
    dispose,
    cancelMotion,
    getDistance: () => camera.position.distanceTo(controls.target),
  };
}
