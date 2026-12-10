import { create } from "zustand";
import { persist } from "zustand/middleware";
import type { Severity, SeverityOverrides } from "../../src/core/data";

export interface WaystoneProfile {
  id: string;
  name: string;
  /** Category to severity, only what the user changed. */
  overrides: Record<string, Severity>;
}

interface WaystoneStore {
  profiles: WaystoneProfile[];
  /** The profile the checker applies, absent means none. */
  active: string | undefined;
  pick: (id: string | undefined) => void;
  save: (name: string, overrides: Record<string, Severity>) => void;
  remove: (id: string) => void;
  /** What the checker passes to `scoreWaystone`. */
  overrides: () => SeverityOverrides;
}

/** The last checked mods are not here, they belong to the price check text, not a profile. */
export const useWaystones = create<WaystoneStore>()(
  persist(
    (set, get) => ({
      profiles: [],
      active: undefined,
      pick: (active) => set({ active }),
      save: (name, overrides) =>
        set((state) => ({
          profiles: [...state.profiles, { id: crypto.randomUUID(), name, overrides }],
        })),
      remove: (id) =>
        set((state) => ({
          profiles: state.profiles.filter((profile) => profile.id !== id),
          active: state.active === id ? undefined : state.active,
        })),
      overrides: () =>
        get().profiles.find((profile) => profile.id === get().active)?.overrides ?? {},
    }),
    { name: "exiletools.waystone" },
  ),
);
