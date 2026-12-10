import { useEffect, useMemo, useState } from "react";
import type {
  EngineStats as Sheet,
  GearSlot,
  JewelSocket,
  TreeNode,
} from "../../../src/core/pob/types";
import { ConfirmButton } from "../../components/ConfirmButton";
import { Picker } from "../../components/Picker";
import { withAnoint } from "../../lib/anoint";
import { importText, shareBuild, sourceUrl } from "../../lib/buildsites";
import { engine } from "../../lib/ipc";
import { copyText, openExternal } from "../../lib/env";
import { saveLiveBuild, usePlannerItem, useSavedBuild } from "../../store/planner";
import { StatSheet } from "./StatSheet";

/** Import a PoB build, equip items, watch the engine's own numbers move. */
export function ItemsTab() {
  const [code, setCode] = useState("");
  // Shared with the hotkey, so no second copy.
  const itemText = usePlannerItem((s) => s.text);
  const setItemText = usePlannerItem((s) => s.setText);
  const [stats, setStats] = useState<Sheet | undefined>();
  const [meta, setMeta] = useState<{ level?: number; className?: string }>({});
  // The engine returns the whole grid after every change: nothing is merged by hand.
  const [slots, setSlots] = useState<GearSlot[]>([]);
  // Allocated tree sockets, kept apart, they have no fixed position.
  const [jewels, setJewels] = useState<JewelSocket[]>([]);
  const [picked, setPicked] = useState<string | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | undefined>();
  const [engineVersion, setEngineVersion] = useState<string | undefined>();
  // The slot open for editing, and its text.
  const [editing, setEditing] = useState<{ slot: string; text: string } | undefined>(undefined);
  // Loaded on demand, the tree is large and only the amulet needs this list.
  const [anoints, setAnoints] = useState<TreeNode[] | undefined>(undefined);
  const [anointPick, setAnointPick] = useState("");
  // WKWebView returns null from window.prompt, so a name is an input, not a prompt.
  const [loadoutName, setLoadoutName] = useState("");
  /** The build whose name is open for editing, and the draft. One at a time. */
  const [renaming, setRenaming] = useState<string | undefined>(undefined);
  const [draft, setDraft] = useState("");
  const builds = useSavedBuild((s) => s.builds);
  const activeId = useSavedBuild((s) => s.activeId);
  const selectBuild = useSavedBuild((s) => s.select);
  const removeBuild = useSavedBuild((s) => s.remove);
  const duplicateBuild = useSavedBuild((s) => s.duplicate);
  const renameBuild = useSavedBuild((s) => s.rename);
  const addBuild = useSavedBuild((s) => s.add);
  const saveLoadout = useSavedBuild((s) => s.saveLoadout);
  const useLoadout = useSavedBuild((s) => s.useLoadout);
  const removeLoadout = useSavedBuild((s) => s.removeLoadout);
  const activeBuild = useSavedBuild((s) => s.builds.find((build) => build.id === s.activeId));
  const stored = builds.find((build) => build.id === activeId);
  // Sorted, the only browseable order for a 16-entry datalist. Oils stay in the hint, so a pick
  // is an exact name.
  const anointOptions = useMemo(
    () =>
      (anoints ?? [])
        .map((node) => ({ path: node.name, name: node.name }))
        .sort((a, b) => a.name.localeCompare(b.name)),
    [anoints],
  );
  const anointOils = (name: string) =>
    (anoints ?? []).find((node) => node.name === name)?.recipe?.join(", ") ??
    "three oils are needed";

  // The engine boots lazily, so ask early and surface a missing PoB before the first import.
  useEffect(() => {
    let cancelled = false;
    void engine
      .ping()
      .then(async (pong) => {
        if (cancelled) return;
        setEngineVersion(pong.version);
        // The engine outlives this panel, a tab switch drops local state only.
        const data = await engine.items();
        if (cancelled) return;
        // Every launch starts on an empty build, so the last one is restored here. Stored code,
        // not the link: restoring must not need pobb.in.
        const restored = stored ? await engine.importBuild(stored.code) : undefined;
        if (cancelled) return;
        if (restored) {
          setStats(restored.stats);
          setMeta({ level: restored.level, className: restored.className });
          setSlots(restored.slots);
          setJewels(restored.jewels ?? []);
          setCode(stored?.link ?? stored?.code ?? "");
        } else {
          setSlots(data.slots);
          setJewels(data.jewels ?? []);
          setStats(data.stats);
        }
      })
      .catch((err: Error) => {
        if (!cancelled) setError(err.message);
      });
    return () => {
      cancelled = true;
    };
    // Mount only, a later save must not re-import over the live build.
  }, []);

  async function withBusy(action: () => Promise<void>) {
    setBusy(true);
    setError(undefined);
    try {
      await action();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  const importBuild = () =>
    withBusy(async () => {
      const paste = code.trim();
      // A link is the build it points at, so it arrives here as that build's own file.
      const result = await engine.importBuild(await importText(paste));
      setStats(result.stats);
      setMeta({ level: result.level, className: result.className });
      setSlots(result.slots);
      setJewels(result.jewels ?? []);
      setPicked(undefined);
      // Named after class and level, "imported build" twice is two indistinguishable rows.
      addBuild(
        await engine.buildCode(),
        `${result.className ?? "build"} ${result.level ?? ""}`.trim(),
        // The link stays the build's source, so an unedited reload asks the site again.
        sourceUrl(paste) === undefined ? undefined : paste,
      );
    });

  // With a slot picked the item goes there, without one the engine fills the first slot it fits,
  // so a second ring lands in Ring 2.
  const equipItem = () =>
    withBusy(async () => {
      const result = await engine.setItem(itemText, picked);
      setStats(result.stats);
      setSlots(result.slots);
      setJewels(result.jewels ?? []);
      setPicked(undefined);
      await saveLiveBuild();
    });

  // The engine owns the build, so the code comes back from it.
  const copyCode = () =>
    withBusy(async () => {
      const code = await engine.buildCode();
      await copyText(code);
    });

  // Uploads to pobb.in and opens the link, which is how a build gets shared without PoB.
  const share = () =>
    withBusy(async () => {
      await openExternal(await shareBuild(await engine.buildCode()));
    });

  // The game's own .build file. The engine names it after the build, so a second export
  // overwrites it, as PoB's does.
  const [exported, setExported] = useState<string | undefined>();
  const exportBuild = () =>
    withBusy(async () => {
      setExported((await engine.buildExport()).path);
    });

  // Item text goes back in, slot pinned so a changed base does not move the item.
  const applyEdit = () =>
    withBusy(async () => {
      if (!editing) return;
      const result = await engine.setItem(editing.text, editing.slot);
      setStats(result.stats);
      setSlots(result.slots);
      setJewels(result.jewels ?? []);
      setEditing(undefined);
      await saveLiveBuild();
    });

  // An anoint is an item mod, so write the line PoB reads.
  const anoint = (notable: string) =>
    withBusy(async () => {
      const amulet = slots.find((slot) => slot.slot === "Amulet");
      // Without an amulet there is nothing to anoint.
      const raw = amulet?.item?.raw;
      if (raw === undefined || raw === "") {
        setError("equip an amulet first, an anoint lives on the amulet");
        return;
      }
      const result = await engine.setItem(withAnoint(raw, notable), "Amulet");
      setStats(result.stats);
      setSlots(result.slots);
      setJewels(result.jewels ?? []);
      await saveLiveBuild();
    });

  const clearSlot = (slot: string) =>
    withBusy(async () => {
      const result = await engine.clearItem(slot);
      setStats(result.stats);
      setSlots(result.slots);
      setJewels(result.jewels ?? []);
      await saveLiveBuild();
    });

  return (
    <section className="planner">
      <section className="card">
        <div className="card-head">
          <h2>build</h2>
          <span className="hint">
            {engineVersion ? `PoB ${engineVersion}` : ""}
            {meta.className ? ` · ${meta.className}` : ""}
            {meta.level !== undefined ? ` · level ${meta.level}` : ""}
          </span>
        </div>
        {/* A textarea, an input drops the newlines and imports the build with no gear. */}
        <textarea
          className="code-input"
          rows={2}
          value={code}
          placeholder="PoB code, build XML, or a link from pobb.in / poe.ninja / maxroll / poe2db / pastebin / rentry"
          onChange={(e) => setCode(e.target.value)}
          spellCheck={false}
        />
        <div className="after field">
          <button
            className="primary"
            onClick={() => void importBuild()}
            disabled={busy || code.trim() === ""}
          >
            import build
          </button>
          <button
            onClick={() => void copyCode()}
            disabled={busy}
            title="copy this build back out as a PoB code"
          >
            copy code
          </button>
          <button
            onClick={() => void exportBuild()}
            disabled={busy || stats === undefined}
            title="save this build where the game's own Build Planner loads it"
          >
            export .build
          </button>
          <button
            onClick={() => void share()}
            disabled={busy || stats === undefined}
            title="upload this build to pobb.in and open the link"
          >
            share
          </button>
          {error && <span className="error">{error}</span>}
          {exported && (
            <span className="hint" title={exported}>
              saved {exported.split(/[/\\]/).pop()}
            </span>
          )}
        </div>

        {builds.length > 0 && (
          <div className="row builds after section">
            <span className="label">saved</span>
            {builds.map((build) => (
              <span
                key={build.id}
                className={build.id === activeId ? "build-chip active" : "build-chip"}
              >
                {renaming === build.id ? (
                  <input
                    autoFocus
                    value={draft}
                    // Grows with the text, so the chip does not jump to a fixed width.
                    size={Math.max(draft.length, 6)}
                    aria-label="build name"
                    onChange={(e) => setDraft(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        renameBuild(build.id, draft.trim() || build.name);
                        setRenaming(undefined);
                      }
                      if (e.key === "Escape") {
                        // Otherwise it reaches the window and closes a pane behind it.
                        e.stopPropagation();
                        setRenaming(undefined);
                      }
                    }}
                    // As enter: clicking away keeps what is typed, like the history does.
                    onBlur={() => {
                      if (renaming !== build.id) return;
                      renameBuild(build.id, draft.trim() || build.name);
                      setRenaming(undefined);
                    }}
                  />
                ) : (
                  <button
                    className="linklike"
                    disabled={busy}
                    title={build.link ?? "saved code"}
                    onClick={() =>
                      void withBusy(async () => {
                        // A build that still matches its link is fetched again: the link is
                        // the source, our copy only the offline fallback.
                        const result = await engine.importBuild(
                          build.link === undefined
                            ? build.code
                            : await importText(build.link).catch(() => build.code),
                        );
                        setStats(result.stats);
                        setMeta({ level: result.level, className: result.className });
                        setSlots(result.slots);
                        setJewels(result.jewels ?? []);
                        setCode(build.link ?? build.code);
                        selectBuild(build.id);
                      })
                    }
                  >
                    {build.name}
                  </button>
                )}
                {renaming !== build.id && (
                  // A glyph like duplicate and delete beside it: a word would read as part of
                  // the build's name.
                  <button
                    className="linklike"
                    title="rename"
                    aria-label="rename"
                    onClick={() => {
                      setRenaming(build.id);
                      setDraft(build.name);
                    }}
                  >
                    ✎
                  </button>
                )}
                {renaming === build.id && (
                  <>
                    <button
                      className="linklike"
                      title="save the name"
                      onClick={() => {
                        renameBuild(build.id, draft.trim() || build.name);
                        setRenaming(undefined);
                      }}
                    >
                      ✓
                    </button>
                    <button
                      className="linklike"
                      title="keep the old name"
                      onClick={() => setRenaming(undefined)}
                    >
                      ↩
                    </button>
                  </>
                )}
                {renaming !== build.id && (
                  <button
                    className="linklike"
                    title="duplicate"
                    onClick={() => duplicateBuild(build.id)}
                  >
                    ⧉
                  </button>
                )}
                {renaming !== build.id && (
                  <ConfirmButton
                    className="linklike danger"
                    title="delete"
                    question="delete?"
                    onConfirm={() => removeBuild(build.id)}
                  >
                    ×
                  </ConfirmButton>
                )}
              </span>
            ))}
          </div>
        )}

        {activeBuild && (
          <div className="row builds after">
            <span className="label">loadouts</span>
            {(activeBuild.loadouts ?? []).map((loadout) => (
              <span
                key={loadout.id}
                className={
                  loadout.id === activeBuild.activeLoadoutId ? "build-chip active" : "build-chip"
                }
              >
                <button
                  className="linklike"
                  disabled={busy}
                  onClick={() =>
                    void withBusy(async () => {
                      const result = await engine.importBuild(loadout.code);
                      setStats(result.stats);
                      setMeta({ level: result.level, className: result.className });
                      setSlots(result.slots);
                      setJewels(result.jewels ?? []);
                      useLoadout(loadout.id);
                    })
                  }
                >
                  {loadout.name}
                </button>
                <ConfirmButton
                  className="linklike danger"
                  title="delete loadout"
                  question="delete?"
                  onConfirm={() => removeLoadout(loadout.id)}
                >
                  ×
                </ConfirmButton>
              </span>
            ))}
            <input
              value={loadoutName}
              placeholder="loadout name, e.g. mapping"
              spellCheck={false}
              disabled={busy}
              onChange={(e) => setLoadoutName(e.target.value)}
            />
            <button
              disabled={busy || slots.length === 0 || loadoutName.trim() === ""}
              title="keep the current tree, gear and skills under this name"
              onClick={() =>
                void withBusy(async () => {
                  saveLoadout(loadoutName, await engine.buildCode());
                  setLoadoutName("");
                })
              }
            >
              + save
            </button>
          </div>
        )}
      </section>

      <section className="card">
        <div className="card-head">
          <h2>items</h2>
          <span className="hint">
            {picked ? "click a slot, or equip and let PoB pick" : "pick a slot to force it"}
          </span>
        </div>
        <textarea
          className="code-input"
          rows={2}
          value={itemText}
          placeholder="paste item text, or press the hotkey in game"
          onChange={(e) => setItemText(e.target.value)}
          spellCheck={false}
        />
        <div className="after field">
          <button
            className="primary"
            onClick={() => void equipItem()}
            disabled={busy || itemText.trim() === ""}
          >
            {picked ? `equip to ${picked}` : "equip"}
          </button>
          {picked && (
            <button className="linklike" onClick={() => setPicked(undefined)}>
              clear slot choice
            </button>
          )}
        </div>

        {slots.length > 0 && (
          <div className="gear-grid after section">
            {slots
              .filter((slot) => slot.shown)
              .map((slot) => (
                <div
                  key={slot.slot}
                  className={picked === slot.slot ? "gear-slot picked" : "gear-slot"}
                >
                  <button
                    className="linklike gear-name"
                    onClick={() => setPicked(picked === slot.slot ? undefined : slot.slot)}
                  >
                    {slot.label}
                  </button>
                  {slot.item ? (
                    <span
                      className="gear-item"
                      title={[slot.item.base, ...slot.item.mods.map((mod) => mod.text)].join("\n")}
                    >
                      {/* The base is in the tooltip, two rings are told apart by name. */}
                      <button
                        className="linklike gear-item-name"
                        disabled={busy || !slot.item.raw}
                        title="edit this item"
                        onClick={() =>
                          setEditing(
                            editing?.slot === slot.slot
                              ? undefined
                              : { slot: slot.slot, text: slot.item?.raw ?? "" },
                          )
                        }
                      >
                        {slot.item.name}
                      </button>
                      <button
                        className="linklike danger"
                        onClick={() => void clearSlot(slot.slot)}
                        disabled={busy}
                      >
                        ×
                      </button>
                    </span>
                  ) : (
                    <span className="dim">empty</span>
                  )}
                </div>
              ))}
          </div>
        )}

        {jewels.length > 0 && (
          <div className="gear-grid after">
            {jewels.map((jewel) => (
              <div
                key={jewel.slot}
                className={picked === jewel.slot ? "gear-slot picked" : "gear-slot"}
              >
                <button
                  className="linklike gear-name"
                  onClick={() => setPicked(picked === jewel.slot ? undefined : jewel.slot)}
                  title={`tree node ${jewel.nodeId}`}
                >
                  {jewel.label}
                </button>
                {jewel.item ? (
                  <span className="gear-item">
                    <button
                      className="linklike gear-item-name"
                      disabled={busy || !jewel.item.raw}
                      title="edit this jewel"
                      onClick={() =>
                        setEditing(
                          editing?.slot === jewel.slot
                            ? undefined
                            : { slot: jewel.slot, text: jewel.item?.raw ?? "" },
                        )
                      }
                    >
                      {jewel.item.name}
                    </button>
                    <button
                      className="linklike danger"
                      onClick={() => void clearSlot(jewel.slot)}
                      disabled={busy}
                    >
                      ×
                    </button>
                  </span>
                ) : (
                  <span className="dim">empty</span>
                )}
              </div>
            ))}
          </div>
        )}

        {slots.some((slot) => slot.slot === "Amulet") && (
          <div className="stack after section">
            <span className="label">anoint</span>
            {anoints === undefined ? (
              <button
                className="linklike"
                disabled={busy}
                onClick={() =>
                  void engine
                    .tree()
                    .then((data) => setAnoints(data.nodes.filter((node) => node.recipe !== null)))
                }
              >
                load anoint notables
              </button>
            ) : (
              <>
                <Picker
                  value={anointPick}
                  onChange={(name) => {
                    setAnointPick(name);
                    void anoint(name);
                  }}
                  options={anointOptions}
                  label="anoint notable"
                />
                <span className="hint">{anointOils(anointPick)}</span>
              </>
            )}
          </div>
        )}

        {editing && (
          <div className="stack after section">
            <span className="label">editing {editing.slot}</span>
            <textarea
              rows={10}
              value={editing.text}
              spellCheck={false}
              onChange={(e) => setEditing({ ...editing, text: e.target.value })}
            />
            <div className="row">
              <button className="primary" onClick={() => void applyEdit()} disabled={busy}>
                apply to {editing.slot}
              </button>
              <button className="linklike" onClick={() => setEditing(undefined)}>
                cancel
              </button>
            </div>
          </div>
        )}
      </section>

      {stats && <StatSheet stats={stats} />}
    </section>
  );
}
