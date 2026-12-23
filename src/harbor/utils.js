import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { inspectLabel } from './catalog.js';

export const TAU = Math.PI * 2;

export function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

export function lerp(a, b, t) {
  return a + (b - a) * t;
}

export function smoothstep(edge0, edge1, value) {
  const t = clamp((value - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

export function mulberry32(seed) {
  let state = seed >>> 0;
  return () => {
    state += 0x6d2b79f5;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function makeRng(seed) {
  const rng = mulberry32(seed);
  rng.range = (min, max) => min + (max - min) * rng();
  rng.pick = (items) => items[Math.floor(rng() * items.length)];
  rng.sign = () => (rng() < 0.5 ? -1 : 1);
  return rng;
}

function hash2(ix, iy) {
  let h = Math.imul(ix | 0, 374761393) + Math.imul(iy | 0, 668265263);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967295;
}

export function valueNoise2(x, y) {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);
  const a = hash2(ix, iy);
  const b = hash2(ix + 1, iy);
  const c = hash2(ix, iy + 1);
  const d = hash2(ix + 1, iy + 1);
  return lerp(lerp(a, b, ux), lerp(c, d, ux), uy);
}

export function fbm2(x, y, octaves = 3) {
  let value = 0;
  let amplitude = 0.55;
  let frequency = 1;
  let total = 0;
  for (let i = 0; i < octaves; i += 1) {
    value += valueNoise2(x * frequency, y * frequency) * amplitude;
    total += amplitude;
    frequency *= 2.03;
    amplitude *= 0.5;
  }
  return value / total;
}

export function matrixFrom({ position = [0, 0, 0], rotation = [0, 0, 0], scale = 1 } = {}) {
  const p = Array.isArray(position) ? position : [position.x, position.y, position.z];
  const s = typeof scale === 'number' ? [scale, scale, scale] : scale;
  const euler = typeof rotation === 'number' ? new THREE.Euler(0, rotation, 0) : new THREE.Euler(...rotation);
  return new THREE.Matrix4().compose(
    new THREE.Vector3(...p),
    new THREE.Quaternion().setFromEuler(euler),
    new THREE.Vector3(...s),
  );
}

/**
 * Collects transformed geometry per material and merges it into a handful of
 * meshes. The town stays detailed without paying for hundreds of draw calls.
 */
export class GeometryBatcher {
  constructor() {
    this.buckets = new Map();
    this.scopes = new Map();
    this.activeScope = null;
    this.stack = [new THREE.Matrix4()];
  }

  get currentMatrix() {
    return this.stack[this.stack.length - 1];
  }

  withTransform(transform, fn) {
    const next = new THREE.Matrix4().multiplyMatrices(this.currentMatrix, matrixFrom(transform));
    this.stack.push(next);
    try {
      return fn();
    } finally {
      this.stack.pop();
    }
  }

  /**
   * Give everything added inside `fn` its own inspect group. Batches stay
   * merged by material for cheap rendering, while each object can still be
   * hidden, framed and measured on its own by the atelier.
   */
  withScope(id, fn) {
    const previous = this.activeScope;
    let scope = this.scopes.get(id);
    if (!scope) {
      scope = { id, buckets: new Map(), node: null };
      this.scopes.set(id, scope);
    }
    this.activeScope = scope;
    try {
      return fn();
    } finally {
      this.activeScope = previous;
    }
  }

  getScopeNode(id) {
    const scope = this.scopes.get(id);
    if (!scope?.node) throw new Error(`Geometry scope "${id}" has not been built.`);
    return scope.node;
  }

  add(geometry, material, transform = {}) {
    const world = new THREE.Matrix4().multiplyMatrices(this.currentMatrix, matrixFrom(transform));
    return this.addWithMatrix(geometry, material, world, true);
  }

  /** Add geometry using a matrix expressed relative to the current transform. */
  addWithMatrix(geometry, material, relativeMatrix, preMultiplied = false) {
    const piece = geometry.index ? geometry.toNonIndexed() : geometry.clone();
    const world = preMultiplied
      ? relativeMatrix.clone()
      : new THREE.Matrix4().multiplyMatrices(this.currentMatrix, relativeMatrix);
    piece.applyMatrix4(world);
    if (!piece.attributes.uv) {
      const count = piece.attributes.position.count;
      piece.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(count * 2), 2));
    }
    if (!piece.attributes.normal) {
      piece.computeVertexNormals();
    }

    const buckets = this.activeScope ? this.activeScope.buckets : this.buckets;
    let bucket = buckets.get(material);
    if (!bucket) {
      bucket = [];
      buckets.set(material, bucket);
    }
    bucket.push(piece);
    return this;
  }

  build(parent, { castShadow = true, receiveShadow = true } = {}) {
    this.#mergeInto(parent, this.buckets, { castShadow, receiveShadow });
    this.buckets.clear();

    for (const scope of this.scopes.values()) {
      const group = new THREE.Group();
      // Keep the machine id out of the scene's human-facing mesh names so
      // existing lookups (for example "岩石岛屿地表") stay unambiguous.
      group.name = `inspect:${scope.id}`;
      group.userData.inspectableId = scope.id;
      group.userData.inspectableLabel = inspectLabel(scope.id);
      this.#mergeInto(group, scope.buckets, { castShadow, receiveShadow });
      scope.buckets.clear();
      scope.node = group;
      parent.add(group);
    }
  }

  #mergeInto(parent, buckets, { castShadow, receiveShadow }) {
    for (const [material, pieces] of buckets) {
      if (!pieces.length) continue;
      const merged = mergeGeometries(pieces, false);
      pieces.forEach((piece) => piece.dispose());
      if (!merged) {
        console.warn('Unable to merge a geometry bucket for', material.name || material.type);
        continue;
      }
      const mesh = new THREE.Mesh(merged, material);
      const flags = material.userData;
      mesh.castShadow = flags.castShadow ?? (castShadow && !material.transparent);
      mesh.receiveShadow = flags.receiveShadow ?? receiveShadow;
      mesh.renderOrder = flags.renderOrder ?? 0;
      mesh.name = flags.label || material.name || 'batched';
      parent.add(mesh);
    }
  }
}

export function cylinderBetween(start, end, radius, radialSegments = 6) {
  const a = new THREE.Vector3(...start);
  const b = new THREE.Vector3(...end);
  const direction = new THREE.Vector3().subVectors(b, a);
  const length = direction.length();
  const geometry = new THREE.CylinderGeometry(radius, radius * 0.88, length, radialSegments, 1);
  const midpoint = new THREE.Vector3().addVectors(a, b).multiplyScalar(0.5);
  const quaternion = new THREE.Quaternion().setFromUnitVectors(
    new THREE.Vector3(0, 1, 0),
    direction.clone().normalize(),
  );
  const matrix = new THREE.Matrix4().compose(midpoint, quaternion, new THREE.Vector3(1, 1, 1));
  return { geometry, matrix };
}

export function drawSpacedText(ctx, text, centerX, y, spacing = 0) {
  const widths = [...text].map((char) => ctx.measureText(char).width);
  const total = widths.reduce((sum, width) => sum + width, 0) + spacing * Math.max(0, text.length - 1);
  let cursor = centerX - total / 2;
  ctx.textAlign = 'left';
  [...text].forEach((char, index) => {
    ctx.fillText(char, cursor, y);
    cursor += widths[index] + spacing;
  });
}
