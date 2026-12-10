import { create } from "zustand";
import { persist } from "zustand/middleware";
import { engine } from "../lib/ipc";

/** The hotkey writes here too, so the planner can equip without copying again. */
interface PlannerItemStore {
  text: string;
  setText: (text: string) => void;
}

export const usePlannerItem = create<PlannerItemStore>((set) => ({
  text: "",
  setText: (text) => set({ text }),
}));

/** Whole PoB codes, never diffs, so a restored build is what PoB itself would load. */
export interface SavedBuild {
  id: string;
  name: string;
  code: string;
  /** The pobb.in link this came from, when it came from one. */
  link: string | undefined;
  savedAt: string;
  /** Named snapshots: a weapon swap, a mapping setup. */
  loadouts?: Loadout[];
  /** Which loadout the live state came from. Cleared by any edit. */
  activeLoadoutId?: string | undefined;
}

export interface Loadout {
  id: string;
  name: string;
  code: string;
  savedAt: string;
}

interface BuildStore {
  builds: SavedBuild[];
  activeId: string | undefined;
  /** Edits go here, not imports. */
  saveActive: (code: string) => void;
  /** Register an import as a new entry and make it active. */
  add: (code: string, name: string, link?: string) => void;
  select: (id: string) => void;
  rename: (id: string, name: string) => void;
  duplicate: (id: string) => void;
  /** The live code, stored under a name inside the active build. */
  saveLoadout: (name: string, code: string) => void;
  /** Also becomes the active code, the engine holds it now. */
  useLoadout: (loadoutId: string) => void;
  removeLoadout: (loadoutId: string) => void;
  remove: (id: string) => void;
}

const newId = () => Math.random().toString(36).slice(2, 10);

export const useSavedBuild = create<BuildStore>()(
  persist(
    (set, get) => ({
      builds: [],
      activeId: undefined,
      saveActive: (code) =>
        set((state) => {
          const active = state.builds.find((build) => build.id === state.activeId);
          // Nothing imported yet, so there is no build to save into.
          if (!active || active.code === code) return {};
          const savedAt = new Date().toISOString();
          // An edit no longer matches the loadout it came from.
          return {
            builds: state.builds.map((build) =>
              build.id === active.id
                ? // Edited, so it is no longer what the link serves.
                  { ...build, code, savedAt, activeLoadoutId: undefined, link: undefined }
                : build,
            ),
          };
        }),
      add: (code, name, link) =>
        set((state) => {
          const build: SavedBuild = {
            id: newId(),
            name: name || "imported build",
            code,
            savedAt: new Date().toISOString(),
            link,
          };
          return { builds: [...state.builds, build], activeId: build.id };
        }),
      select: (activeId) => set({ activeId }),
      rename: (id, name) =>
        set((state) => ({
          builds: state.builds.map((build) => (build.id === id ? { ...build, name } : build)),
        })),
      duplicate: (id) => {
        const source = get().builds.find((build) => build.id === id);
        if (!source) return;
        const copy: SavedBuild = {
          ...source,
          id: newId(),
          name: `${source.name} copy`,
          savedAt: new Date().toISOString(),
        };
        // The copy is not loaded. activeId keeps pointing at what the engine holds.
        set((state) => ({ builds: [...state.builds, copy] }));
      },
      saveLoadout: (name, code) =>
        set((state) => {
          const active = state.builds.find((build) => build.id === state.activeId);
          if (!active || name.trim() === "") return {};
          const loadout: Loadout = {
            id: newId(),
            name: name.trim(),
            code,
            savedAt: new Date().toISOString(),
          };
          return {
            builds: state.builds.map((build) =>
              build.id === active.id
                ? {
                    ...build,
                    loadouts: [...(build.loadouts ?? []), loadout],
                    activeLoadoutId: loadout.id,
                  }
                : build,
            ),
          };
        }),
      useLoadout: (loadoutId) =>
        set((state) => ({
          builds: state.builds.map((build) => {
            if (build.id !== state.activeId) return build;
            const loadout = build.loadouts?.find((entry) => entry.id === loadoutId);
            return loadout === undefined
              ? build
              : {
                  ...build,
                  code: loadout.code,
                  savedAt: loadout.savedAt,
                  activeLoadoutId: loadoutId,
                };
          }),
        })),
      removeLoadout: (loadoutId) =>
        set((state) => ({
          builds: state.builds.map((build) =>
            build.id === state.activeId
              ? {
                  ...build,
                  loadouts: (build.loadouts ?? []).filter((loadout) => loadout.id !== loadoutId),
                  activeLoadoutId:
                    build.activeLoadoutId === loadoutId ? undefined : build.activeLoadoutId,
                }
              : build,
          ),
        })),
      remove: (id) =>
        set((state) => {
          const builds = state.builds.filter((build) => build.id !== id);
          return { builds, activeId: state.activeId === id ? builds[0]?.id : state.activeId };
        }),
    }),
    { name: "exiletools.builds" },
  ),
);

/** Every panel that changes the build calls this. The engine only holds it in memory. */
export async function saveLiveBuild(): Promise<void> {
  useSavedBuild.getState().saveActive(await engine.buildCode());
}

/** The build the engine is holding, by name, for the price check's diff label. */
export function useBuildName(): string | undefined {
  return useSavedBuild((s) => s.builds.find((build) => build.id === s.activeId)?.name);
}
