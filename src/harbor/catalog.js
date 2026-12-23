// Single source of truth for everything that can be inspected on its own.
// IDs are shared by the scene builders, the merged geometry scopes and the
// atelier UI. Order here is the order shown in the manager.
export const INSPECT_CATEGORIES = [
  { id: 'houses', label: '屋舍', caption: '九栋木屋与仓库', mark: '01' },
  { id: 'landmark', label: '地标', caption: '灯塔与灯室', mark: '02' },
  { id: 'harbor', label: '码头', caption: '栈桥、平台与日常陈设', mark: '03' },
  { id: 'boats', label: '渔船', caption: '两艘红白小渔船', mark: '04' },
  { id: 'terrain', label: '地貌', caption: '岛屿、土层与水面', mark: '05' },
  { id: 'rocks', label: '礁石', caption: '六组不同位置的石头', mark: '06' },
  { id: 'plants', label: '植被', caption: '松树、草丛与石楠', mark: '07' },
];

export const INSPECTABLES = [
  // ── 屋舍 ────────────────────────────────────────────────────────────────
  { id: 'house-ochre', name: '赭黄商宅', category: 'houses', note: '双层主屋，上层台地的赭黄色商人住宅。' },
  { id: 'house-warehouse', name: '红墙仓库', category: 'houses', note: '贴着赭黄商宅与主栈道西端的港口仓库。' },
  { id: 'house-west-cabin', name: '岸边小屋 · 西', category: 'houses', note: '主栈道旁两栋小红屋中的西侧一栋。' },
  { id: 'house-east-cabin', name: '岸边小屋 · 东', category: 'houses', note: '主栈道旁两栋小红屋中的东侧一栋。' },
  { id: 'house-yellow-lane', name: '巷内黄屋', category: 'houses', note: '夹在两排红屋之间的黄色小楼。' },
  { id: 'house-red-lane', name: '巷内红屋', category: 'houses', note: '暖红立面、横向屋脊的巷内小屋。' },
  { id: 'house-ivory', name: '象牙白小屋', category: 'houses', note: '东侧台地的象牙白小屋，纵向屋脊。' },
  { id: 'house-hero-gable', name: '红山墙主屋', category: 'houses', note: '东台地最醒目的红色人字山墙屋。' },
  { id: 'house-boathouse', name: '海湾船屋', category: 'houses', note: '深红色的海湾船屋，立在海湾登岸平台上。' },

  // ── 地标 ────────────────────────────────────────────────────────────────
  { id: 'lighthouse', name: '红白灯塔', category: 'landmark', note: '包含六层红白条纹、铁艺回廊、灯室玻璃、暖光与光晕。' },

  // ── 码头 ────────────────────────────────────────────────────────────────
  { id: 'dock-main', name: '主栈道', category: 'harbor', note: '从仓库一路通向海湾平台的木板长栈道，含桥桩与斜撑。' },
  { id: 'dock-finger', name: '中央突堤', category: 'harbor', note: '从主栈道伸向内湾的窄木栈桥。' },
  { id: 'dock-west', name: '西侧系船台', category: 'harbor', note: '主栈道旁较短的木栈桥，位于中央突堤西面。' },
  { id: 'dock-cove', name: '海湾靠岸平台', category: 'harbor', note: '船屋前的方形木平台，保留纵横梁与四排水桩。' },
  { id: 'dock-cargo', name: '栈桥货物', category: 'harbor', note: '散放在主栈道与船屋平台上的木箱和小木桶。' },
  { id: 'dock-bollards', name: '系缆桩', category: 'harbor', note: '沿栈道分布的 11 根系船桩，其中几根系着缆绳。' },
  { id: 'dock-lamp-west', name: '码头灯 · 西', category: 'harbor', note: '主栈道西侧的铁艺灯杆，带独立暖光与光晕。' },
  { id: 'dock-lamp-east', name: '码头灯 · 东', category: 'harbor', note: '海湾靠岸平台旁的第二盏铁艺码头灯。' },
  { id: 'dock-rope', name: '缆绳盘', category: 'harbor', note: '放在主栈道中段的一卷粗缆绳。' },
  { id: 'dock-stone-steps', name: '登岸石阶', category: 'harbor', note: '通往海湾船屋的三块扁平踏步石。' },

  // ── 渔船 ────────────────────────────────────────────────────────────────
  { id: 'boat-left', name: '渔船 · 左湾', category: 'boats', note: '停在西侧湾面的红白小渔船，含船体、舱室、桅杆等件与尾流。' },
  { id: 'boat-inner', name: '渔船 · 内湾', category: 'boats', note: '停在中央突堤附近的第二艘红白小渔船，含尾流。' },

  // ── 地貌 ────────────────────────────────────────────────────────────────
  { id: 'terrain', name: '岩石岛屿地表', category: 'terrain', note: '起伏的岛屿、三层灯塔台地、草地与建筑地基的着色网格。' },
  { id: 'earth-core', name: '岛屿实心土芯', category: 'terrain', note: '地表下方连续的封闭土层，包含拟合地表的顶面、侧壁与底面。' },
  { id: 'water-bottom', name: '水底暗面', category: 'terrain', note: '海面下方的一整块深青色海床底板。' },
  { id: 'water-fragments', name: '水下碎岩', category: 'terrain', note: '浅滩里零散分布的小型棱角碎石，共 26 块实例。' },
  { id: 'water-surface', name: '港湾海水', category: 'terrain', note: '会随主场景波形轻微起伏的半透明海面。' },
  { id: 'water-reflections', name: '水面碎光倒影', category: 'terrain', note: '水面上随波光闪烁的 11 道暖色与青色灯影。' },

  // ── 礁石 ────────────────────────────────────────────────────────────────
  { id: 'rocks-shore', name: '岸线礁石', category: 'rocks', note: '沿潮线稀疏排布的 26 块岸边碎石。' },
  { id: 'rocks-terrace-crown', name: '台顶岩层', category: 'rocks', note: '灯塔台地顶缘的浅色露岩，门前的石阶保持通畅。' },
  { id: 'rocks-terrace-mid', name: '中层岩层', category: 'rocks', note: '中层台地边缘的岩石环带。' },
  { id: 'rocks-terrace-low', name: '下层岩层', category: 'rocks', note: '下层台地边缘的岩石环带，衔接到山脚草坡。' },
  { id: 'rocks-foreground', name: '前景漂石', category: 'rocks', note: '东南草坡上的 22 块浅色石块，穿插在石楠花丛之间。' },
  { id: 'rocks-wet-chips', name: '潮线碎石', category: 'rocks', note: '紧贴湿沙与水面交界处的小石屑。' },

  // ── 植被 ────────────────────────────────────────────────────────────────
  { id: 'pine-01', name: '后坡松 · 01', category: 'plants', note: '后坡西侧的松树，高约 0.74。' },
  { id: 'pine-02', name: '后坡松 · 02', category: 'plants', note: '后坡较高的松树，高约 0.96。' },
  { id: 'pine-03', name: '山脊松 · 03', category: 'plants', note: '后山坡脊偏左的松树，高约 0.76。' },
  { id: 'pine-04', name: '山脊松 · 04', category: 'plants', note: '后山坡脊偏右的松树，高约 0.62。' },
  { id: 'pine-05', name: '灯塔后松 · 05', category: 'plants', note: '灯塔后侧半坡的松树，高约 0.52。' },
  { id: 'pine-06', name: '东北角松 · 06', category: 'plants', note: '东北角较高的松树，高约 0.78。' },
  { id: 'pine-07', name: '东北角松 · 07', category: 'plants', note: '东北角靠前的小松，高约 0.62。' },
  { id: 'pine-08', name: '东崖松 · 08', category: 'plants', note: '东侧崖坡上的松树，高约 0.80。' },
  { id: 'pine-09', name: '白屋旁松 · 09', category: 'plants', note: '象牙白小屋旁的松树，高约 0.78。' },
  { id: 'pine-10', name: '白屋后松 · 10', category: 'plants', note: '象牙白小屋后侧的矮松，高约 0.55。' },
  { id: 'sapling-01', name: '后坡幼松 · 01', category: 'plants', note: '后坡松林里的第一株幼松，高约 0.42。' },
  { id: 'sapling-02', name: '山脊幼松 · 02', category: 'plants', note: '山脊后侧的幼松，高约 0.48。' },
  { id: 'sapling-03', name: '东崖幼松 · 03', category: 'plants', note: '东崖松树旁的幼松，高约 0.44。' },
  { id: 'sapling-04', name: '台地幼松 · 04', category: 'plants', note: '西侧台地上的幼松，高约 0.38。' },
  { id: 'moss-cushions', name: '苔藓垫', category: 'plants', note: '贴伏在石块与缓坡上的 38 处深浅苔垫。' },
  { id: 'grass-tufts', name: '草丛', category: 'plants', note: '湿地缝隙里的 68 簇细草，由多片短叶组成。' },
  { id: 'heather-drifts', name: '石楠花丛', category: 'plants', note: '东南崖坡上的 20 处粉色石楠与细小配花。' },
];

const byId = new Map(INSPECTABLES.map((item) => [item.id, item]));
const categoryById = new Map(INSPECT_CATEGORIES.map((category) => [category.id, category]));

if (byId.size !== INSPECTABLES.length) throw new Error('Inspectable ids must be unique.');

export function getInspectable(id) {
  return byId.get(id);
}

export function inspectLabel(id) {
  return byId.get(id)?.name ?? id;
}

export function getInspectCategory(id) {
  return categoryById.get(id);
}
