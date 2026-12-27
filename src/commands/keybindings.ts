import { executeCommand } from "@/commands/registry";
import { isTauriRuntime, tauriApi } from "@/services/tauriApi";
import type { KeybindingItem } from "@/types";

const DEFAULT_BINDINGS: KeybindingItem[] = [
  { key: "Ctrl+N", command: "file.new" },
  { key: "Ctrl+O", command: "file.open" },
  { key: "Ctrl+S", command: "file.save" },
  { key: "Ctrl+Shift+S", command: "file.saveAs" },
  { key: "Ctrl+W", command: "tab.closeActive" },
  { key: "Ctrl+B", command: "view.toggleExplorer" },
  { key: "Ctrl+J", command: "view.toggleNotes" },
  { key: "Ctrl+Shift+P", command: "app.commandPalette" },
  { key: "Ctrl+Shift+M", command: "editor.toggleMarkdownMode" },
  { key: "Ctrl+Alt+N", command: "note.create" },
  { key: "Ctrl+Shift+D", command: "diff.withDisk" },
];

let activeBindings: KeybindingItem[] = [...DEFAULT_BINDINGS];

export function normalizeKeyCombo(e: KeyboardEvent): string {
  const parts: string[] = [];
  if (e.ctrlKey || e.metaKey) parts.push("Ctrl");
  if (e.altKey) parts.push("Alt");
  if (e.shiftKey) parts.push("Shift");
  const key = e.key.length === 1 ? e.key.toUpperCase() : e.key;
  if (!["Control", "Shift", "Alt", "Meta"].includes(e.key)) {
    parts.push(key);
  }
  return parts.join("+");
}

export async function loadKeybindings() {
  if (!isTauriRuntime()) return;
  try {
    const userBindings = await tauriApi.getKeybindings();
    if (userBindings.length > 0) {
      const merged = new Map<string, string>();
      for (const b of DEFAULT_BINDINGS) merged.set(b.command, b.key);
      for (const b of userBindings) merged.set(b.command, b.key);
      activeBindings = Array.from(merged.entries()).map(([command, key]) => ({
        command,
        key,
      }));
    }
  } catch {
    activeBindings = [...DEFAULT_BINDINGS];
  }
}

export function getKeyForCommand(commandId: string): string | undefined {
  return activeBindings.find((b) => b.command === commandId)?.key;
}

export function attachGlobalKeybindings(): () => void {
  const handler = (e: KeyboardEvent) => {
    const combo = normalizeKeyCombo(e);
    const match = activeBindings.find(
      (b) => b.key.toLowerCase() === combo.toLowerCase()
    );
    if (match) {
      e.preventDefault();
      e.stopPropagation();
      void executeCommand(match.command);
    }
  };
  window.addEventListener("keydown", handler, true);
  return () => window.removeEventListener("keydown", handler, true);
}
