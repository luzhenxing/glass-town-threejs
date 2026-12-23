import * as THREE from 'three';
import { createTextures } from './textures.js';
import { createMaterials } from './materials.js';
import { BASE_TOP, createCabinet } from './cabinet.js';
import { createLandscape } from './landscape.js';
import { createTown } from './town.js';
import { INSPECTABLES } from './catalog.js';

/**
 * The one place where the miniature is assembled. The main harbour scene and
 * the atelier both call this factory, so editing a mesh or a material here
 * changes both views at once. There is no copied or exported object mesh.
 */
export function createHarborExhibit({ includeCabinet = true, anisotropy = 1 } = {}) {
  const root = new THREE.Group();
  root.name = 'harbor-exhibit';

  const textures = createTextures();
  const materials = createMaterials(textures);

  let cabinet = null;
  if (includeCabinet) {
    cabinet = createCabinet(materials, textures);
    root.add(cabinet.group);
  }

  // Everything inside the vitrine shares this shifted origin: the miniature
  // rests on top of the walnut base. The atelier keeps this same parent so its
  // isolated items have exactly the main scene's transforms.
  const miniature = new THREE.Group();
  miniature.name = 'harbor-miniature';
  miniature.position.y = BASE_TOP;
  root.add(miniature);

  const landscape = createLandscape(materials, textures);
  miniature.add(landscape.group);
  const town = createTown(materials, textures);
  miniature.add(town.group);

  // Heavy floor textures benefit most from anisotropic filtering. Requesting a
  // sensible default keeps the studio crisp without knowing the renderer.
  const filtering = Math.min(anisotropy > 0 ? anisotropy : 8, 8);
  [textures.table, textures.walnut, textures.stone, textures.slate].forEach((texture) => {
    texture.anisotropy = filtering;
    texture.needsUpdate = true;
  });

  // Bind catalogue entries to the live nodes produced by the builders. This
  // strict check catches both a missing object and an uncatalogued scope.
  const nodes = new Map();
  root.traverse((object) => {
    const id = object.userData.inspectableId;
    if (!id) return;
    if (nodes.has(id)) throw new Error(`Duplicate inspectable "${id}" in the assembled exhibit.`);
    nodes.set(id, object);
  });
  const items = INSPECTABLES.map((meta) => {
    const object = nodes.get(meta.id);
    if (!object) throw new Error(`The exhibit is missing inspectable "${meta.id}".`);
    return Object.freeze({ ...meta, object });
  });
  for (const id of nodes.keys()) {
    if (!INSPECTABLES.some((item) => item.id === id)) {
      throw new Error(`Scene node "${id}" is not listed in the inspectable catalogue.`);
    }
  }

  function update(time) {
    landscape.update(time);
    town.update(time);
    if (cabinet) cabinet.glintMaterial.opacity = 0.55 + 0.045 * Math.sin(time * 0.55);
  }

  return {
    root,
    miniature,
    textures,
    materials,
    cabinet,
    landscape,
    town,
    items,
    itemsById: new Map(items.map((item) => [item.id, item])),
    update,
  };
}
