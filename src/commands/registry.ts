export interface AppCommand {
  id: string;
  label: string;
  category: string;
  run: () => void | Promise<void>;
}

const commandMap = new Map<string, AppCommand>();

export function registerCommand(cmd: AppCommand) {
  commandMap.set(cmd.id, cmd);
}

export function executeCommand(id: string) {
  const cmd = commandMap.get(id);
  if (cmd) {
    return cmd.run();
  }
}

export function listCommands(): AppCommand[] {
  return Array.from(commandMap.values());
}
