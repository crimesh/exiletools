import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { EngineStats as Sheet, TreeData, TreeNode } from "../../../src/core/pob/types";
import { engine } from "../../lib/ipc";
import { StatSheet } from "./StatSheet";
import { TreeCanvas } from "./TreeCanvas";
import { saveLiveBuild } from "../../store/planner";

/** Tree fetched once: allocation replies carry the stats, so a click never re-fetches the 1.7 MB
 *  payload. */
export function TreeTab() {
  const [tree, setTree] = useState<TreeData | undefined>(undefined);
  const [allocated, setAllocated] = useState<ReadonlySet<number>>(new Set());
  const [stats, setStats] = useState<Sheet | undefined>(undefined);
  const [hovered, setHovered] = useState<TreeNode | undefined>(undefined);
  const [query, setQuery] = useState("");
  const [focus, setFocus] = useState<number | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | undefined>(undefined);
  const [refused, setRefused] = useState(false);
  const refusedTimer = useRef<number | undefined>(undefined);

  useEffect(() => {
    let cancelled = false;
    void engine
      .tree()
      .then(async (data) => {
        if (cancelled) return;
        setTree(data);
        setAllocated(new Set(data.allocated));
        setStats((await engine.stats()).stats);
      })
      .catch((err: Error) => {
        if (!cancelled) setError(err.message);
      });
    return () => {
      cancelled = true;
      window.clearTimeout(refusedTimer.current);
    };
  }, []);

  const apply = useCallback(
    async (action: () => Promise<{ ok?: boolean; allocated: number[]; stats: Sheet }>) => {
      setBusy(true);
      setError(undefined);
      try {
        const result = await action();
        // A node with no path to the tree (ascendancy before one is picked) answers ok: false
        // and allocates nothing. Clicking it is not an error, so nothing is shown.
        if (result.ok === false) {
          setRefused(true);
          window.clearTimeout(refusedTimer.current);
          refusedTimer.current = window.setTimeout(() => setRefused(false), 2000);
          return;
        }
        setRefused(false);
        setAllocated(new Set(result.allocated));
        setStats(result.stats);
        // Part of the build, otherwise it dies with the process.
        await saveLiveBuild();
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
      } finally {
        setBusy(false);
      }
    },
    [],
  );

  const selectClass = (className: string) =>
    apply(async () => {
      const result = await engine.selectClass(className);
      // Switching class resets the tree.
      const fresh = await engine.tree();
      setTree(fresh);
      return { allocated: fresh.allocated, stats: result.stats };
    });

  const selectAscendancy = (ascendClassName: string) =>
    apply(async () => {
      const result = await engine.selectAscendancy(
        ascendClassName === "None" ? "" : ascendClassName,
      );
      // PoB allocates the ascendancy's start node itself.
      const fresh = await engine.tree();
      setTree(fresh);
      return { allocated: fresh.allocated, stats: result.stats };
    });

  const ascendancies = useMemo(
    () => tree?.classes.find((cls) => cls.name === tree.className)?.ascendancies ?? [],
    [tree],
  );

  if (error) return <p className="error">{error}</p>;
  if (!tree) return <p className="hint">loading passive tree…</p>;

  return (
    <section className="tree-panel">
      <div className="tree-toolbar">
        <label>
          class
          <select
            value={tree.className ?? ""}
            disabled={busy}
            onChange={(event) => void selectClass(event.target.value)}
          >
            {tree.classes.map((cls) => (
              <option key={cls.id} value={cls.name}>
                {cls.name}
              </option>
            ))}
          </select>
        </label>
        {ascendancies.length > 0 && (
          <label>
            ascendancy
            <select
              value={tree.ascendClassName ?? "None"}
              disabled={busy}
              onChange={(event) => void selectAscendancy(event.target.value)}
            >
              {ascendancies.map((ascendancy) => (
                <option key={ascendancy.name} value={ascendancy.name}>
                  {ascendancy.name}
                </option>
              ))}
            </select>
          </label>
        )}
        <label>
          find
          <input
            value={query}
            placeholder="node name"
            spellCheck={false}
            onChange={(event) => {
              const needle = event.target.value;
              setQuery(needle);
              const match =
                needle.trim() === ""
                  ? undefined
                  : tree.nodes.find((node) =>
                      node.name.toLowerCase().includes(needle.trim().toLowerCase()),
                    );
              setFocus(match?.id);
              setHovered(match);
            }}
          />
        </label>
        <span className="hint">
          {refused ? "not connected" : `${allocated.size} allocated · ${tree.treeVersion}`}
        </span>
      </div>

      <div className="tree-body">
        <TreeCanvas
          tree={tree}
          allocated={allocated}
          focus={focus}
          onHover={setHovered}
          onAllocate={(id) => void apply(() => engine.allocNode(id))}
          onDeallocate={(id) => void apply(() => engine.deallocNode(id))}
        >
          {/* Inside the canvas box, so a hover never reflows the tree. */}
          <div className="tree-hud">
            {hovered && (
              <div className="tree-tip">
                <strong>{hovered.name}</strong>
                {hovered.stats?.length ? (
                  <span className="sub">{hovered.stats.join(" · ")}</span>
                ) : null}
              </div>
            )}
          </div>
        </TreeCanvas>
        {stats && (
          <aside className="tree-stats">
            <StatSheet stats={stats} />
          </aside>
        )}
      </div>
    </section>
  );
}
