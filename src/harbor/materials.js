import * as THREE from 'three';

function standard(options) {
  const material = new THREE.MeshStandardMaterial(options);
  return material;
}

function physical(options) {
  return new THREE.MeshPhysicalMaterial(options);
}

function flag(material, flags) {
  Object.assign(material.userData, flags);
  return material;
}

export function createMaterials(textures) {
  const { walnut, plank, clapboard, slate, stone } = textures;

  const walls = {
    red: flag(
      standard({
        name: 'falu-red clapboard',
        map: clapboard,
        bumpMap: clapboard,
        bumpScale: 0.018,
        color: 0xb73a2c,
        roughness: 0.78,
      }),
      { label: '红屋木墙' },
    ),
    redDeep: flag(
      standard({
        name: 'deep red clapboard',
        map: clapboard,
        bumpMap: clapboard,
        bumpScale: 0.018,
        color: 0x9f3026,
        roughness: 0.8,
      }),
      { label: '深红木墙' },
    ),
    redWarm: flag(
      standard({
        name: 'warm red clapboard',
        map: clapboard,
        bumpMap: clapboard,
        bumpScale: 0.018,
        color: 0xc84b35,
        roughness: 0.78,
      }),
      { label: '暖红木墙' },
    ),
    yellow: flag(
      standard({
        name: 'ochre clapboard',
        map: clapboard,
        bumpMap: clapboard,
        bumpScale: 0.018,
        color: 0xe2a434,
        roughness: 0.77,
      }),
      { label: '赭黄木墙' },
    ),
    white: flag(
      standard({
        name: 'warm white clapboard',
        map: clapboard,
        bumpMap: clapboard,
        bumpScale: 0.016,
        color: 0xece6d9,
        roughness: 0.78,
      }),
      { label: '米白木墙' },
    ),
  };

  const trim = flag(
    standard({
      name: 'ivory painted trim',
      color: 0xf1ebdd,
      roughness: 0.68,
    }),
    { label: '象牙白窗框' },
  );

  const trimShade = flag(
    standard({
      name: 'weathered ivory trim',
      color: 0xc9c1b2,
      roughness: 0.74,
    }),
    { label: '旧木压边' },
  );

  const roof = flag(
    standard({
      name: 'slate roof',
      map: slate,
      bumpMap: slate,
      bumpScale: 0.045,
      color: 0xf2f5f6,
      roughness: 0.73,
      metalness: 0.05,
    }),
    { label: '青灰石板屋顶' },
  );

  const roofRidge = flag(
    standard({
      name: 'ridge iron',
      color: 0x323b41,
      roughness: 0.56,
      metalness: 0.25,
    }),
    { label: '屋脊' },
  );

  const materials = {
    walls,
    trim,
    trimShade,
    roof,
    roofRidge,

    baseWood: flag(
      physical({
        name: 'oiled walnut base',
        map: walnut,
        color: 0xffffff,
        roughness: 0.43,
        metalness: 0.02,
        clearcoat: 0.34,
        clearcoatRoughness: 0.28,
        envMapIntensity: 0.85,
      }),
      { label: '胡桃木底座' },
    ),

    baseFoot: flag(
      standard({
        name: 'dark base foot',
        color: 0x2b1b12,
        roughness: 0.72,
      }),
      { label: '底座底脚' },
    ),

    brass: flag(
      standard({
        name: 'aged brass',
        color: 0xd6ad63,
        roughness: 0.27,
        metalness: 0.9,
        envMapIntensity: 1.25,
      }),
      { label: '黄铜包角与铭牌' },
    ),

    brassDark: flag(
      standard({
        name: 'aged brass shadow',
        color: 0x8b672f,
        roughness: 0.4,
        metalness: 0.82,
      }),
      { label: '黄铜阴影件' },
    ),

    iron: flag(
      standard({
        name: 'blackened iron',
        color: 0x20272c,
        roughness: 0.4,
        metalness: 0.72,
        envMapIntensity: 1.0,
      }),
      { label: '黑铁构件' },
    ),

    woodPlankA: flag(
      standard({
        name: 'dock plank warm',
        map: plank,
        color: 0xd9b489,
        roughness: 0.86,
      }),
      { label: '栈桥木板' },
    ),

    woodPlankB: flag(
      standard({
        name: 'dock plank honey',
        map: plank,
        color: 0xf0d2aa,
        roughness: 0.84,
      }),
      { label: '栈桥浅色木板' },
    ),

    woodPlankC: flag(
      standard({
        name: 'dock plank weathered',
        map: plank,
        color: 0xb08a68,
        roughness: 0.9,
      }),
      { label: '栈桥旧木板' },
    ),

    woodBeam: flag(
      standard({
        name: 'dock beam',
        map: plank,
        color: 0x86613f,
        roughness: 0.9,
      }),
      { label: '栈桥梁柱' },
    ),

    woodBeamDark: flag(
      standard({
        name: 'wet dock timber',
        map: plank,
        color: 0x4b3a2c,
        roughness: 0.94,
      }),
      { label: '深色木桩' },
    ),

    crate: flag(
      standard({
        name: 'crate wood',
        map: plank,
        color: 0xe7c596,
        roughness: 0.84,
      }),
      { label: '货箱' },
    ),

    crateBand: flag(
      standard({
        name: 'crate band',
        color: 0x7e5b3a,
        roughness: 0.83,
      }),
      { label: '货箱箍条' },
    ),

    stoneLight: flag(
      standard({
        name: 'light island stone',
        map: stone,
        color: 0xc2c1b7,
        roughness: 0.93,
      }),
      { label: '浅色岩石' },
    ),

    stoneMid: flag(
      standard({
        name: 'mid island stone',
        map: stone,
        color: 0x8b9494,
        roughness: 0.94,
      }),
      { label: '中灰岩石' },
    ),

    stoneDark: flag(
      standard({
        name: 'dark island stone',
        map: stone,
        color: 0x5d696b,
        roughness: 0.95,
      }),
      { label: '深色岩石' },
    ),

    foundation: flag(
      standard({
        name: 'stone foundation',
        map: stone,
        color: 0xa4a39a,
        roughness: 0.93,
      }),
      { label: '石砌房基' },
    ),

    chimney: flag(
      standard({
        name: 'chimney stone',
        map: stone,
        color: 0xaba297,
        roughness: 0.9,
      }),
      { label: '石烟囱' },
    ),

    doorWood: flag(
      standard({
        name: 'painted door',
        map: plank,
        color: 0x7e4c31,
        roughness: 0.75,
      }),
      { label: '木门' },
    ),

    windowGlass: flag(
      physical({
        name: 'window glass',
        color: 0x122733,
        roughness: 0.07,
        metalness: 0.18,
        clearcoat: 1,
        clearcoatRoughness: 0.06,
        envMapIntensity: 1.8,
      }),
      { label: '深色窗玻璃' },
    ),

    windowLit: flag(
      standard({
        name: 'lit window',
        color: 0xffd68e,
        emissive: 0xffa746,
        emissiveIntensity: 2.25,
        roughness: 0.45,
      }),
      { label: '暖光窗' },
    ),

    lighthouseWhite: flag(
      standard({
        name: 'lighthouse ivory',
        map: clapboard,
        bumpMap: clapboard,
        bumpScale: 0.014,
        color: 0xf1ecdf,
        roughness: 0.7,
      }),
      { label: '灯塔白漆' },
    ),

    lighthouseRed: flag(
      standard({
        name: 'lighthouse signal red',
        map: clapboard,
        bumpMap: clapboard,
        bumpScale: 0.014,
        color: 0xb93b2d,
        roughness: 0.68,
      }),
      { label: '灯塔红漆' },
    ),

    lighthouseGlass: flag(
      physical({
        name: 'lantern room glass',
        color: 0xd7f1f2,
        roughness: 0.03,
        metalness: 0,
        transparent: true,
        opacity: 0.24,
        clearcoat: 1,
        clearcoatRoughness: 0.03,
        envMapIntensity: 2.6,
        depthWrite: false,
      }),
      { label: '灯室玻璃', castShadow: false, receiveShadow: false, renderOrder: 2 },
    ),

    lanternGlow: flag(
      standard({
        name: 'lantern glow',
        color: 0xffd784,
        emissive: 0xffa133,
        emissiveIntensity: 4.8,
        roughness: 0.25,
      }),
      { label: '灯塔灯火', castShadow: false },
    ),

    dockLampGlow: flag(
      standard({
        name: 'dock lamp glow',
        color: 0xffd58a,
        emissive: 0xffa13b,
        emissiveIntensity: 3.4,
        roughness: 0.35,
      }),
      { label: '码头灯', castShadow: false },
    ),

    trunk: flag(
      standard({
        name: 'pine trunk',
        color: 0x5c4130,
        roughness: 0.94,
      }),
      { label: '松树树干' },
    ),

    pineDark: flag(
      standard({
        name: 'pine deep green',
        color: 0x244936,
        roughness: 0.92,
        flatShading: true,
      }),
      { label: '松针深绿' },
    ),

    pineMid: flag(
      standard({
        name: 'pine forest green',
        color: 0x315f43,
        roughness: 0.92,
        flatShading: true,
      }),
      { label: '松针森林绿' },
    ),

    pineLight: flag(
      standard({
        name: 'pine sunlit tips',
        color: 0x456f4e,
        roughness: 0.9,
        flatShading: true,
      }),
      { label: '松针浅绿' },
    ),

    mossLight: flag(
      standard({
        name: 'moss sunlit',
        color: 0x7b8549,
        roughness: 0.95,
        flatShading: true,
      }),
      { label: '苔藓嫩绿' },
    ),

    mossDark: flag(
      standard({
        name: 'moss shadow',
        color: 0x566b3d,
        roughness: 0.96,
        flatShading: true,
      }),
      { label: '苔藓深绿' },
    ),

    shrub: flag(
      standard({
        name: 'shore shrub',
        color: 0x687747,
        roughness: 0.95,
        flatShading: true,
      }),
      { label: '岸边灌木' },
    ),

    grass: flag(
      standard({
        name: 'sea grass',
        color: 0x7c8a4e,
        roughness: 0.95,
        flatShading: true,
      }),
      { label: '草叶' },
    ),

    flowerPink: flag(
      standard({
        name: 'heather pink',
        color: 0xe98eb7,
        roughness: 0.86,
        flatShading: true,
      }),
      { label: '粉色石楠' },
    ),

    flowerRose: flag(
      standard({
        name: 'heather rose',
        color: 0xc96393,
        roughness: 0.86,
        flatShading: true,
      }),
      { label: '玫粉花簇' },
    ),

    flowerPale: flag(
      standard({
        name: 'heather pale pink',
        color: 0xf2b7d2,
        roughness: 0.84,
        flatShading: true,
      }),
      { label: '浅粉花簇' },
    ),

    pebbleDark: flag(
      standard({
        name: 'submerged charcoal slate',
        color: 0x24383f,
        roughness: 0.52,
        metalness: 0.07,
        flatShading: true,
        envMapIntensity: 0.7,
      }),
      { label: '水下深色碎岩' },
    ),

    pebbleTeal: flag(
      standard({
        name: 'submerged teal slate',
        color: 0x315b5f,
        roughness: 0.5,
        metalness: 0.06,
        flatShading: true,
        envMapIntensity: 0.7,
      }),
      { label: '水下青灰碎岩' },
    ),

    pebbleGreen: flag(
      standard({
        name: 'submerged lichen slate',
        color: 0x4d6657,
        roughness: 0.56,
        flatShading: true,
        envMapIntensity: 0.65,
      }),
      { label: '水下苔灰碎岩' },
    ),

    pebbleSand: flag(
      standard({
        name: 'submerged pale grit',
        color: 0x6f7367,
        roughness: 0.58,
        flatShading: true,
        envMapIntensity: 0.65,
      }),
      { label: '水下浅灰碎屑' },
    ),

    boatRed: flag(
      physical({
        name: 'boat signal red',
        color: 0xb83b2f,
        roughness: 0.34,
        clearcoat: 0.65,
        clearcoatRoughness: 0.24,
        envMapIntensity: 1.1,
      }),
      { label: '渔船红船壳' },
    ),

    boatRedDark: flag(
      physical({
        name: 'boat keel red',
        color: 0x8b2b25,
        roughness: 0.42,
        clearcoat: 0.4,
        clearcoatRoughness: 0.3,
      }),
      { label: '渔船龙骨红' },
    ),

    boatWhite: flag(
      physical({
        name: 'boat ivory paint',
        color: 0xf0eadc,
        roughness: 0.38,
        clearcoat: 0.5,
        clearcoatRoughness: 0.28,
      }),
      { label: '渔船奶白漆' },
    ),

    boatDeck: flag(
      standard({
        name: 'boat deck wood',
        map: plank,
        color: 0xc7a67c,
        roughness: 0.75,
      }),
      { label: '渔船甲板' },
    ),

    lifebuoy: flag(
      standard({
        name: 'lifebuoy coral',
        color: 0xe5603b,
        roughness: 0.56,
      }),
      { label: '救生圈' },
    ),

    mast: flag(
      standard({
        name: 'mast wood',
        color: 0x775539,
        roughness: 0.75,
      }),
      { label: '桅杆' },
    ),

    rope: flag(
      standard({
        name: 'rigging rope',
        color: 0x35302a,
        roughness: 0.88,
      }),
      { label: '船索' },
    ),

    glassEdge: flag(
      physical({
        name: 'cut glass edge',
        color: 0xbfe9ec,
        roughness: 0.07,
        metalness: 0.15,
        transparent: true,
        opacity: 0.55,
        emissive: 0x3b939e,
        emissiveIntensity: 0.24,
        envMapIntensity: 2.0,
        clearcoat: 1,
        clearcoatRoughness: 0.04,
      }),
      { label: '玻璃切边', castShadow: false, receiveShadow: false, renderOrder: 4 },
    ),

    topGlass: flag(
      physical({
        name: 'glass top sheet',
        color: 0xd8f3f5,
        roughness: 0.04,
        metalness: 0.1,
        transparent: true,
        opacity: 0.075,
        envMapIntensity: 1.8,
        depthWrite: false,
      }),
      { label: '玻璃顶面', castShadow: false, receiveShadow: false, renderOrder: 3 },
    ),

    glassWall: flag(
      physical({
        name: 'vitrine glass',
        color: 0xe8fbff,
        roughness: 0.03,
        metalness: 0,
        transparent: true,
        opacity: 0.085,
        clearcoat: 1,
        clearcoatRoughness: 0.025,
        envMapIntensity: 2.6,
        depthWrite: false,
        side: THREE.FrontSide,
      }),
      { label: '玻璃罩', castShadow: false, receiveShadow: false, renderOrder: 2 },
    ),

    ripple: flag(
      new THREE.MeshBasicMaterial({
        name: 'boat wake',
        color: 0xd6f5f4,
        transparent: true,
        opacity: 0.24,
        depthWrite: false,
        side: THREE.DoubleSide,
      }),
      { label: '渔船水纹', castShadow: false, receiveShadow: false, renderOrder: 2 },
    ),
  };

  return materials;
}
