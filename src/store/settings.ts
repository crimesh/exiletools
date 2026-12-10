import { create } from "zustand";
import { persist } from "zustand/middleware";
import type { TradeStatus } from "../../src/core/trade";
import { DEFAULT_HOTKEY } from "../lib/hotkey";

export type { TradeStatus };

/** Which mod lines a search filters on. */
export interface SearchDefaults {
  preselectBase: boolean;
  preselectExplicit: boolean;
  preselectImplicit: boolean;
  preselectCrafted: boolean;
  preselectEnchant: boolean;
  preselectRune: boolean;
}

const DEFAULT_SEARCH_DEFAULTS: SearchDefaults = {
  preselectBase: true,
  preselectExplicit: true,
  preselectImplicit: true,
  preselectCrafted: false,
  preselectEnchant: false,
  preselectRune: false,
};

interface SettingsStore {
  league: string | undefined;
  tradeStatus: TradeStatus;
  searchDefaults: SearchDefaults;
  /** One pseudo filter for the resistance or attribute lines. */
  pseudo: boolean;
  /** Metadata paths pinned to the top of the economy list. */
  favourites: string[];
  /** Rust listens on this accelerator. Its file is the source, this mirrors it for the ui. */
  hotkey: string;
  /** The rail's order. Empty means the default, see `railOrder`. */
  rail: string[];
  /** One volume for both alerts, they are the same noise and two sliders would be a lie. */
  alertVolume: number;
  /** How opaque the overlay's panel is, so the game reads through it. 1 is solid. */
  overlayOpacity: number;
  /** Play a sound when the client log reports a level up or a death. */
  levelUp: boolean;
  death: boolean;
  /** A data url of the user's own recording, undefined to use the one in `public/sounds`. */
  levelUpSound: string | undefined;
  deathSound: string | undefined;
  setLeague: (league: string | undefined) => void;
  setTradeStatus: (status: TradeStatus) => void;
  setPseudo: (pseudo: boolean) => void;
  setSearchDefault: (key: keyof SearchDefaults, value: boolean) => void;
  toggleFavourite: (path: string) => void;
  setHotkey: (hotkey: string) => void;
  setRail: (rail: string[]) => void;
  setAlertVolume: (volume: number) => void;
  setOverlayOpacity: (opacity: number) => void;
  setLevelUp: (on: boolean) => void;
  setDeath: (on: boolean) => void;
  /** An empty string clears the choice, so the built-in file is used again. */
  setLevelUpSound: (url: string) => void;
  setDeathSound: (url: string) => void;
}

/** Remembered per install, so a restart mid-league does not ask again. */
export const useSettings = create<SettingsStore>()(
  persist(
    (set) => ({
      league: undefined,
      tradeStatus: "online",
      searchDefaults: DEFAULT_SEARCH_DEFAULTS,
      pseudo: false,
      favourites: [],
      hotkey: DEFAULT_HOTKEY,
      rail: [],
      alertVolume: 0.5,
      overlayOpacity: 0.8,
      levelUp: true,
      death: true,
      levelUpSound: undefined,
      deathSound: undefined,
      // Undefined is the only unset, an empty string leaves the select on its first option.
      setLeague: (league) => set({ league: league === "" ? undefined : league }),
      setTradeStatus: (tradeStatus) => set({ tradeStatus }),
      setPseudo: (pseudo) => set({ pseudo }),
      setSearchDefault: (key, value) =>
        set((state) => ({ searchDefaults: { ...state.searchDefaults, [key]: value } })),
      toggleFavourite: (path) =>
        set((state) => ({
          favourites: state.favourites.includes(path)
            ? state.favourites.filter((pinned) => pinned !== path)
            : [...state.favourites, path],
        })),
      setHotkey: (hotkey) => set({ hotkey }),
      setRail: (rail) => set({ rail }),
      setAlertVolume: (alertVolume) => set({ alertVolume }),
      setOverlayOpacity: (overlayOpacity) => set({ overlayOpacity }),
      setLevelUp: (levelUp) => set({ levelUp }),
      setDeath: (death) => set({ death }),
      setLevelUpSound: (url) => set({ levelUpSound: url === "" ? undefined : url }),
      setDeathSound: (url) => set({ deathSound: url === "" ? undefined : url }),
    }),
    { name: "exiletools.settings" },
  ),
);
