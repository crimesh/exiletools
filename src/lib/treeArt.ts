/**
 * `pnpm tree` copies PoB's tree atlases under `public/tree/`.
 * The atlas index loads first, so shapes draw while plates arrive. Undefined when unbuilt.
 */

interface SheetMeta {
  file: string;
  /** [x, y, width, height] per asset name. */
  rects: Record<string, [number, number, number, number]>;
}

/** A sprite inside a sheet, or a whole file. */
export interface Sprite {
  image: HTMLImageElement;
  sx: number;
  sy: number;
  sw: number;
  sh: number;
}

/** A connector strip or arc tile: one file, drawn as a quad. */
export interface ConnectorArt {
  image: HTMLImageElement;
  width: number;
  height: number;
}

export interface TreeArt {
  /** Node frame by overlay state name, e.g. `PSSkillFrameActive`. */
  frame(name: string): Sprite | undefined;
  /** Node icon by the asset path PoB records, e.g. `Art/2DArt/SkillIcons/.../x.png`. */
  icon(path: string): Sprite | undefined;
  /** Tree centre, class plate or ascendancy plate, by the name the tree data uses. */
  art(name: string): Sprite | undefined;
  /** Line connector or orbit arc art, by asset name, e.g. `CharacterOrbit3Normal`. */
  connector(name: string): ConnectorArt | undefined;
  /** Resolves once every file the atlas lists has finished loading. */
  ready: Promise<void>;
}

function loadImage(src: string): Promise<HTMLImageElement | undefined> {
  return new Promise((resolve) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => resolve(undefined);
    image.src = src;
  });
}

/** The tree tab unmounts on every switch away, so without this each return re-fetched the manifest
 *  and rebuilt ~116 images. One promise, one decode, shared for the session. */
let cached: Promise<TreeArt | undefined> | undefined;

export function loadTreeArt(base = "./tree/"): Promise<TreeArt | undefined> {
  cached ??= readTreeArt(base);
  return cached;
}

async function readTreeArt(base: string): Promise<TreeArt | undefined> {
  try {
    const res = await fetch(`${base}atlas.json`);
    if (!res.ok) return undefined;
    const atlas = (await res.json()) as {
      sheets: Record<string, SheetMeta>;
      art?: Record<string, { file: string }>;
      connectors?: Record<string, { file: string; width: number; height: number }>;
    };

    const frames = new Map<string, Sprite>();
    const icons = new Map<string, Sprite>();
    const standalone = new Map<string, Sprite>();
    const connectors = new Map<string, ConnectorArt>();
    const pending: Array<Promise<void>> = [];

    for (const [name, meta] of Object.entries(atlas.art ?? {})) {
      pending.push(
        loadImage(`${base}${meta.file}`).then((image) => {
          if (!image) return;
          standalone.set(name, {
            image,
            sx: 0,
            sy: 0,
            sw: image.naturalWidth,
            sh: image.naturalHeight,
          });
        }),
      );
    }

    for (const [name, meta] of Object.entries(atlas.connectors ?? {})) {
      pending.push(
        loadImage(`${base}${meta.file}`).then((image) => {
          // The declared size, not the image's: arcs are cut from tiles whose transparent margin
          // PoB's vertex maths already accounts for.
          if (image) connectors.set(name, { image, width: meta.width, height: meta.height });
        }),
      );
    }

    for (const [, meta] of Object.entries(atlas.sheets)) {
      pending.push(
        loadImage(`${base}${meta.file}`).then((image) => {
          if (!image) return;
          // `skills` holds node icons, the rest hold frames.
          const into = meta.file.startsWith("skills") ? icons : frames;
          for (const [asset, [x, y, w, h]] of Object.entries(meta.rects)) {
            into.set(asset, { image, sx: x, sy: y, sw: w, sh: h });
          }
        }),
      );
    }

    return {
      frame: (name) => frames.get(name),
      icon: (path) => icons.get(path),
      art: (name) => standalone.get(name),
      connector: (name) => connectors.get(name),
      ready: Promise.all(pending).then(() => undefined),
    };
  } catch {
    return undefined;
  }
}
