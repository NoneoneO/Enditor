import { create } from "zustand";
import { tauriApi, isTauriRuntime } from "@/services/tauriApi";
import type { AppSettings } from "@/types";

const DEFAULT_SETTINGS: AppSettings = {
  theme: "light",
  fontSize: 14,
  fontFamily: "ui",
  tabSize: 2,
  wordWrap: true,
  largeFileThresholdMB: 10,
  minimizeToTray: true,
  recentFilesEnabled: true,
  recentFilesLimit: 30,
  showToolbar: true,
  reminderToastEnabled: true,
  explorerExtensions: ".md,.txt,.yaml,.yml,.json,.toml,.ini,.conf,.log,.xml,.csv,.rs,.ts,.tsx,.js,.py,.pdf,.png,.jpg,.jpeg,.webp,.gif,.svg",
  weatherBgMode: "auto",
  weatherCity: "",
};

interface SettingsState {
  settings: AppSettings;
  loaded: boolean;
  loadSettings: () => Promise<void>;
  updateSettings: (patch: Partial<AppSettings>) => Promise<void>;
  toggleTheme: () => Promise<void>;
}

export const useSettingsStore = create<SettingsState>((set, get) => ({
  settings: DEFAULT_SETTINGS,
  loaded: false,

  loadSettings: async () => {
    if (!isTauriRuntime()) {
      document.documentElement.setAttribute("data-theme", DEFAULT_SETTINGS.theme);
      set({ loaded: true });
      return;
    }
    try {
      const settings = await tauriApi.getSettings();
      document.documentElement.setAttribute("data-theme", settings.theme);
      set({ settings, loaded: true });
    } catch {
      set({ loaded: true });
    }
  },

  updateSettings: async (patch) => {
    const next: AppSettings = { ...get().settings, ...patch };
    document.documentElement.setAttribute("data-theme", next.theme);
    set({ settings: next });
    if (isTauriRuntime()) {
      await tauriApi.saveSettings(next).catch(() => {});
    }
  },

  toggleTheme: async () => {
    const cur = get().settings.theme;
    await get().updateSettings({ theme: cur === "light" ? "dark" : "light" });
  },
}));
