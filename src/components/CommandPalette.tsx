import { useEffect, useState } from "react";
import { getKeyForCommand } from "@/commands/keybindings";
import { executeCommand, listCommands } from "@/commands/registry";
import { useWorkspaceStore } from "@/stores/workspaceStore";

export function CommandPalette() {
  const { commandPaletteOpen, setCommandPaletteOpen } = useWorkspaceStore();
  const [query, setQuery] = useState("");
  const [selectedIdx, setSelectedIdx] = useState(0);

  const commands = listCommands().filter((c) => {
    const q = query.trim().toLowerCase();
    if (!q) return true;
    return (
      c.label.toLowerCase().includes(q) ||
      c.category.toLowerCase().includes(q) ||
      c.id.toLowerCase().includes(q)
    );
  });

  useEffect(() => {
    if (commandPaletteOpen) {
      setQuery("");
      setSelectedIdx(0);
    }
  }, [commandPaletteOpen]);

  if (!commandPaletteOpen) return null;

  const runSelected = (idx: number) => {
    const cmd = commands[idx];
    setCommandPaletteOpen(false);
    if (cmd) void executeCommand(cmd.id);
  };

  return (
    <div className="modal-backdrop" onClick={() => setCommandPaletteOpen(false)}>
      <div className="palette-box" onClick={(e) => e.stopPropagation()}>
        <input
          autoFocus
          className="palette-input"
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setSelectedIdx(0);
          }}
          onKeyDown={(e) => {
            if (e.key === "Escape") setCommandPaletteOpen(false);
            else if (e.key === "ArrowDown") {
              e.preventDefault();
              setSelectedIdx((i) => Math.min(i + 1, Math.max(0, commands.length - 1)));
            } else if (e.key === "ArrowUp") {
              e.preventDefault();
              setSelectedIdx((i) => Math.max(0, i - 1));
            } else if (e.key === "Enter") {
              e.preventDefault();
              runSelected(selectedIdx);
            }
          }}
          placeholder="> 输入命令名称..."
        />
        <div className="palette-list">
          {commands.map((cmd, idx) => (
            <div
              key={cmd.id}
              className={`palette-row ${idx === selectedIdx ? "selected" : ""}`}
              onClick={() => runSelected(idx)}
            >
              <span>
                [{cmd.category}] {cmd.label}
              </span>
              <span className="palette-key">{getKeyForCommand(cmd.id) || ""}</span>
            </div>
          ))}
          {commands.length === 0 && <div className="empty-hint">无匹配命令</div>}
        </div>
      </div>
    </div>
  );
}
