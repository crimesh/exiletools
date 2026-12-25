import { existsSync, readFileSync, readdirSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vite-plus/test";
import { decodePobCode, EngineSupervisor, type EngineStats } from "../..";

/**
 * Parity: each corpus file is a real build carrying the `<PlayerStat>` block PoB wrote when it was
 * saved. Recomputing it here must reproduce that. The expected numbers come from PoB itself, on a
 * build nobody here wrote, so they cannot be bent to match a bug.
 *
 * One engine serves the file: `import` shuts the previous build down, and a boot costs ~1.5 s of
 * Lua parsing.
 */

const CORPUS = join(import.meta.dirname, "builds");

/**
 * Keys the Calcs tab shows but the vendored PoB never computes. Delete an entry if it starts
 * appearing.
 */
const ABSENT_IN_VENDORED = new Set(["MainHandAccuracy", "OffHandAccuracy"]);

/**
 * Material: bigger than a hundredth and bigger than 1% of the value, so absolute for near-zero
 * numbers and relative for the rest.
 */
const MATERIAL_ABS = 0.01;
const MATERIAL_REL = 0.01;

/**
 * What we achieve per corpus build. `exact: true` means every recorded number is reproduced to a
 * millionth. The drift is in the files, not the engine: none were re-recorded after PoB changed its
 * maths, which `agrees with PoB's own re-save` below proves. Between bumps of the vendored PoB these
 * numbers may only go down: a change that makes one worse is a regression, investigate before
 * touching it. A version bump is the one exception, and the re-save check is what keeps it honest.
 */
const EXPECTED: Record<
  string,
  { exact: true } | { exact: false; material: number; worst: number }
> = {
  // One row per id in ids.txt, named as `scripts/parity.js` writes it (id plus .xml). All were
  // written by an older PoB than the vendored 0.25.0, so the file's own numbers drift. Each still
  // agrees with PoB's own re-save (asserted below), so the drift is PoB's maths moving: 0.25.0 is
  // the 1.0 release, and it rebalanced enough that 2c994's hit damage now computes as 0 while its
  // poison remains. Record how many keys may drift and the worst relative drift, and lower those
  // again once the corpus is re-recorded on 1.0.
  "2c992": { exact: false, material: 2, worst: 4.3e10 },
  "2c993": { exact: false, material: 8, worst: 2.5e10 },
  "2c994": { exact: false, material: 13, worst: 2.5e10 },
  "2c995": { exact: false, material: 19, worst: 3e10 },
};

interface Corpus {
  name: string;
  xml: string;
  expected: Map<string, number>;
}

/**
 * `<PlayerStat stat="…" value="…"/>` pairs out of any build XML. Attribute order differs
 * between PoB exports, so read them out of the tag rather than assuming one.
 */
function playerStats(xml: string): Map<string, number> {
  return new Map(
    [...xml.matchAll(/<PlayerStat\b([^>]*)\/?>/g)].flatMap((match) => {
      const attrs = Object.fromEntries(
        [...match[1]!.matchAll(/(\w+)="([^"]*)"/g)].map((attr) => [attr[1]!, attr[2]!]),
      ) as Record<string, string | undefined>;
      const stat = attrs.stat ?? "";
      const value = Number(attrs.value);
      return stat !== "" && !ABSENT_IN_VENDORED.has(stat) && Number.isFinite(value)
        ? [[stat, value] as const]
        : [];
    }),
  );
}

function loadCorpus(): Corpus[] {
  // Builds are not committed (other people's work), so an empty corpus is the normal state of a
  // fresh clone, not a broken suite.
  if (!existsSync(CORPUS)) return [];
  return readdirSync(CORPUS)
    .filter((file) => file.endsWith(".xml"))
    .sort()
    .map((file) => {
      const xml = readFileSync(join(CORPUS, file), "utf8");
      return { name: file.replace(/\.xml$/, ""), xml, expected: playerStats(xml) };
    })
    .filter((corpus) => corpus.expected.size > 0);
}

function hasLuajit(): boolean {
  try {
    execFileSync("luajit", ["-v"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
}

export interface Drift {
  compared: number;
  missing: string[];
  material: Array<{ key: string; want: number; got: number; rel: number }>;
  worst: number;
}

/** Numbers `want` is missing, or that moved past the material threshold. */
export function compare(want: Map<string, number>, got: EngineStats): Drift {
  const missing: string[] = [];
  const material: Drift["material"] = [];
  let compared = 0;
  let worst = 0;
  for (const [key, expected] of want) {
    const actual = got[key];
    if (typeof actual !== "number") {
      missing.push(key);
      continue;
    }
    compared += 1;
    const delta = Math.abs(actual - expected);
    const rel = delta / Math.max(Math.abs(expected), 1e-9);
    if (delta > MATERIAL_ABS && rel > MATERIAL_REL)
      material.push({ key, want: expected, got: actual, rel });
    if (delta > 1e-6) worst = Math.max(worst, rel);
  }
  return { compared, missing, material, worst };
}

const corpus = loadCorpus();
const available = hasLuajit() && corpus.length > 0;

describe.skipIf(!available)("parity with Path of Building on real builds", () => {
  let engine: EngineSupervisor;
  /** Per build: the engine's numbers, and the keys where PoB's own re-save disagrees. */
  const live = new Map<string, EngineStats>();
  const resave = new Map<string, Array<[string, number]>>();

  beforeAll(async () => {
    engine = new EngineSupervisor({ onLog: () => {} });
    await engine.start();
    // `import` shuts the previous build down, so one boot covers the corpus. Re-saving through
    // PoB's own writer here is the stricter check. The budgets below read what it collects.
    for (const build of corpus) {
      await engine.importBuild(build.xml);
      const resaved = playerStats(await decodePobCode(await engine.buildCode()));
      expect(resaved.size, `PoB wrote no PlayerStat block for ${build.name}`).toBeGreaterThan(90);
      const stats = await engine.statsFor([
        ...new Set([...resaved.keys(), ...build.expected.keys()]),
      ]);
      live.set(build.name, stats);
      resave.set(
        build.name,
        [...resaved].filter(
          ([key, want]) =>
            typeof stats[key] === "number" &&
            Math.abs(stats[key] - want) > Math.max(Math.abs(want) * 1e-6, 1e-4),
        ),
      );
    }
  }, 600_000);

  afterAll(async () => {
    await engine?.stop();
  });

  it("has a corpus to compare against", () => {
    // A silently empty corpus would make a green suite meaningless, so pin the count to ids.txt:
    // a build that failed to download shows up here.
    const ids = readFileSync(join(import.meta.dirname, "ids.txt"), "utf8")
      .split("\n")
      .filter((line) => line.trim() !== "" && !line.startsWith("#"));
    expect(corpus.length).toBe(ids.length);
  });

  it("expects every corpus build to have a recorded budget", () => {
    expect(corpus.map((build) => build.name).sort()).toEqual(Object.keys(EXPECTED).sort());
  });

  /**
   * The budgets compare against a file that may be stale. Here PoB recomputed the build and wrote
   * its own `<PlayerStat>` block, so PoB judges the engine.
   */
  for (const build of corpus) {
    it(`agrees with PoB's own re-save of ${build.name}`, () => {
      expect(resave.get(build.name)).toEqual([]);
    });
  }

  for (const build of corpus) {
    const budget = EXPECTED[build.name];
    it(`reproduces ${build.name}`, () => {
      expect(budget, `${build.name} has no entry in EXPECTED`).toBeDefined();
      const drift = compare(build.expected, live.get(build.name)!);

      // A key must not vanish: that is a plumbing break, not drift.
      expect(drift.missing, `keys with no value: ${drift.missing.join(", ")}`).toEqual([]);
      expect(drift.compared).toBeGreaterThan(90);

      if (budget?.exact === true) {
        expect(drift.material, `keys that differ: ${JSON.stringify(drift.material)}`).toEqual([]);
        expect(drift.worst).toBeLessThan(MATERIAL_REL);
      } else if (budget) {
        const detail = drift.material.map(
          (m) => `${m.key}: ${m.want} → ${m.got} (${(m.rel * 100).toFixed(1)}%)`,
        );
        expect(
          drift.material.length,
          `more keys drifted than recorded:\n${detail.join("\n")}`,
        ).toBeLessThanOrEqual(budget.material);
        expect(drift.worst, `worst-case drift grew:\n${detail.join("\n")}`).toBeLessThanOrEqual(
          budget.worst,
        );
      }
    });
  }
});
