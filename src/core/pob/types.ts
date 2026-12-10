/** Wire contract with `engine.lua`: types only, no Node builtins. Rust and the parity harness
 * both read this file. */

/** Keys the engine sends back. Must stay in sync with OUTPUT_KEYS in lua/engine.lua. */
export interface EngineStats {
  readonly [key: string]: number | undefined;
}

/** One item mod, typed by PoB so the UI never infers a type from text. */
export interface ItemMod {
  type: "implicit" | "explicit" | "enchant" | "rune" | "crafted" | "fractured" | "desecrated";
  text: string;
}

/** One passive-tree node, as the canvas needs it. */
export interface TreeNode {
  id: number;
  name: string;
  type: string;
  x: number;
  y: number;
  group: number | null;
  orbit: number | null;
  orbitIndex: number | null;
  stats: string[] | null;
  icon: string | null;
  /** Art behind the node (a mastery's). PoB calls it `activeEffectImage`. */
  effectImage: string | null;
  ascendancy: string | null;
  notable: boolean;
  mastery: boolean;
  /** The three oils to anoint this notable, null if it cannot be anointed. */
  recipe: string[] | null;
  /** Frame sprites when the node overrides them (ascendancy nodes). */
  overlay: { normal: string; path: string; alloc: string } | null;
}

export interface TreeGroup {
  id: number;
  x: number;
  y: number;
  nodes: number[];
  ascendancy: string | null;
}

export interface TreeClass {
  name: string;
  id: number;
  start: number;
  /** Class painting and where it sits in tree space. */
  plate: Plate | null;
  ascendancies: TreeAscendancy[];
}

export interface TreeAscendancy {
  name: string;
  plate: Plate | null;
  /** Set when picking this ascendancy hides another, e.g. Abyssal Lich hides Lich. */
  replace: string | null;
  replaceBy: string | null;
}

/** Background art painted at a fixed spot in tree space. */
export interface Plate {
  /** Asset name in `atlas.json`, e.g. `ClassesRanger`. */
  image: string;
  x: number;
  y: number;
  width: number;
  height: number;
  /** Tree-centre size while the class marker shows, and when it is painted out. */
  active: { width: number; height: number } | null;
  bg: { width: number; height: number } | null;
}

export interface TreeData {
  treeVersion: string;
  nodes: TreeNode[];
  /** [fromId, toId, orbit], fromId < toId so each link is sent once. orbit 0 is straight,
   * else an arc around the group, its sign picking the side. */
  links: Array<[number, number, number]>;
  groups: TreeGroup[];
  classes: TreeClass[];
  constants: { orbitRadii: number[]; skillsPerOrbit: number[] };
  allocated: number[];
  className: string | null;
  ascendClassName: string | null;
}

export interface EquipResult {
  name: string;
  base: string;
  slot: string;
  rarity: string;
  /** Already typed by PoB, in item order: implicits first. */
  mods: ItemMod[];
  stats: EngineStats;
  /** The whole gear grid after the change. */
  slots: GearSlot[];
  jewels: JewelSocket[];
}

/** What `import` answers: stats plus the build's level, class and gear. */
export interface ImportResult {
  stats: EngineStats;
  level: number;
  className: string;
  slots: GearSlot[];
  jewels: JewelSocket[];
}

/** What is in a slot. `raw` is PoB's item text, editable and re-parseable. */
export interface SlotItem {
  name: string;
  base: string;
  rarity: string;
  mods: ItemMod[];
  raw?: string;
}

/** One equippable slot, `item` is null when empty. */
export interface GearSlot {
  slot: string;
  label: string;
  /** PoB's own visibility rule ("Ring 3" needs a flag, swap slots need weapon set 2). */
  shown: boolean;
  item: SlotItem | null;
}

/** An allocated tree socket and the jewel in it. Keyed by tree node, not a grid slot. */
export interface JewelSocket {
  /** "Jewel 12345", accepted by setItem/clearItem like a gear slot name. */
  slot: string;
  nodeId: number;
  label: string;
  item: SlotItem | null;
}

export interface ItemsData {
  slots: GearSlot[];
  jewels: JewelSocket[];
  stats: EngineStats;
}

/** One PoB config option. `value` is null when unset, which means PoB's default applies. */
export interface ConfigVar {
  var: string;
  label: string;
  type: "check" | "count" | "countAllowZero" | "integer" | "float" | "list" | "text";
  value: string | number | boolean | null;
  default: string | number | boolean;
  /** Only applies while its condition or skill is live. PoB greys these too. */
  conditional: boolean;
  choices?: Array<{ val: string | number; label: string }>;
}

export interface ConfigSection {
  name: string;
  vars: ConfigVar[];
}

export interface TreeAllocResult {
  ok: boolean;
  id: number;
  allocated: number[];
  stats: EngineStats;
}

export interface GemInstance {
  name: string;
  gemId: string;
  level: number;
  quality: number;
  enabled: boolean;
  support: boolean;
  color: string | null;
}

export interface SkillGroup {
  index: number;
  label: string;
  enabled: boolean;
  /** True for the group the calcs tab reads, whose DPS the stats show. */
  main: boolean;
  gems: GemInstance[];
}

export interface SkillsData {
  groups: SkillGroup[];
  main: number;
  stats: EngineStats;
}

/** One rollable mod tier of a base, weighted for that base. */
export interface CraftTier {
  id: string;
  type: "Prefix" | "Suffix";
  /** Tiers of one group cannot appear together on an item. */
  group: string;
  /** The stat line as PoB states it, e.g. `+(10-19) to maximum Life`. */
  text: string;
  /** Item level that unlocks this tier. */
  level: number;
  /** Relative chance in its prefix/suffix pool: the game's weight when `weighed`. */
  weight: number;
  /** True when `weight` is the game's spawn weight, not PoB's flat 1. */
  weighed?: boolean;
  /** The mod's tags, e.g. `['attack']`: what catalyst quality enhances. */
  tags: string[];
}

export interface CraftPool {
  base: string;
  ilvl: number;
  /** Number of eligible prefix tiers, then suffix tiers. */
  prefixes: number;
  suffixes: number;
  tiers: CraftTier[];
}

export interface CraftBase {
  name: string;
  /** Helmet, Ring, …: the item slot this base occupies. */
  type: string;
  /** Base tags, the same vocabulary the mods' `weightKey` uses. */
  tags: Record<string, boolean>;
  socketLimit: number;
}

export interface GemInfo {
  name: string;
  id: string;
  skillId: string;
  /** Highest level this gem reaches naturally. The UI's level cap. */
  level: number;
  support: boolean;
  reqStr: number;
  reqDex: number;
  reqInt: number;
}
