import { linter, type Diagnostic } from "@codemirror/lint";

let jsYamlPromise: Promise<typeof import("js-yaml")> | null = null;
function loadJsYaml() {
  if (!jsYamlPromise) {
    jsYamlPromise = import("js-yaml");
  }
  return jsYamlPromise;
}

const yamlErrorCountByKey = new Map<string, number>();
const listeners = new Set<() => void>();

export function isYamlFileName(nameOrPath: string | null | undefined): boolean {
  if (!nameOrPath) return false;
  const lower = nameOrPath.toLowerCase();
  return lower.endsWith(".yaml") || lower.endsWith(".yml");
}

export function subscribeYamlDiagnostics(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function getYamlErrorCount(key: string): number {
  return yamlErrorCountByKey.get(key) ?? 0;
}

export function clearYamlDiagnostics(key: string) {
  if (yamlErrorCountByKey.delete(key)) {
    listeners.forEach((fn) => fn());
  }
}

function setYamlErrorCount(key: string, count: number) {
  const prev = yamlErrorCountByKey.get(key);
  if (prev !== count) {
    yamlErrorCountByKey.set(key, count);
    listeners.forEach((fn) => fn());
  }
}

export function createYamlLinter(fileKey: string) {
  return linter(
    async (view): Promise<Diagnostic[]> => {
      const text = view.state.doc.toString();
      if (!text.trim()) {
        setYamlErrorCount(fileKey, 0);
        return [];
      }

      const { loadAll, YAMLException } = await loadJsYaml();
      try {
        loadAll(text);
        setYamlErrorCount(fileKey, 0);
        return [];
      } catch (err) {
        const doc = view.state.doc;
        let from = 0;
        let to = Math.min(1, doc.length);
        let message = "YAML 语法错误";

        if (err instanceof YAMLException) {
          message = err.reason || err.message || message;
          if (err.mark) {
            const lineNum = Math.min(Math.max(1, (err.mark.line ?? 0) + 1), doc.lines);
            const lineObj = doc.line(lineNum);
            const col = Math.max(0, err.mark.column ?? 0);
            from = Math.min(lineObj.from + col, lineObj.to);
            to = Math.min(doc.length, Math.max(from + 1, lineObj.to));
            if (from === doc.length && from > 0) {
              from = from - 1;
              to = doc.length;
            }
          }
        } else if (err instanceof Error) {
          message = err.message;
        }

        setYamlErrorCount(fileKey, 1);
        return [
          {
            from,
            to,
            severity: "error",
            source: "YAML",
            message,
          },
        ];
      }
    },
    { delay: 250 }
  );
}
