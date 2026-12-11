import { type Diagnostic, linter } from "@codemirror/lint";
import { isTauriRuntime, tauriApi } from "@/services/tauriApi";
import type { LspDiagnostic } from "@/types";

const diagnosticsByUri = new Map<string, LspDiagnostic[]>();
const versionByUri = new Map<string, number>();
const listeners = new Set<() => void>();

export function detectLspLanguage(filePath: string | null): string | null {
  if (!filePath) return null;
  const lower = filePath.toLowerCase();
  if (lower.endsWith(".yaml") || lower.endsWith(".yml")) return "yaml";
  return null;
}

export function pathToFileUri(filePath: string): string {
  const normalized = filePath.replace(/\\/g, "/");
  if (/^[A-Za-z]:\//.test(normalized)) {
    return `file:///${encodeURI(normalized)}`;
  }
  return `file://${encodeURI(normalized)}`;
}

export function publishDiagnostics(uri: string, diagnostics: LspDiagnostic[]) {
  diagnosticsByUri.set(uri, diagnostics);
  listeners.forEach((fn) => fn());
}

export function subscribeDiagnostics(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function getDiagnosticsCount(uri: string): { errors: number; warnings: number } {
  const list = diagnosticsByUri.get(uri) || [];
  let errors = 0;
  let warnings = 0;
  for (const d of list) {
    if (d.severity === 1) errors++;
    else warnings++;
  }
  return { errors, warnings };
}

export async function notifyLspOpen(filePath: string, text: string) {
  if (!isTauriRuntime()) return;
  const lang = detectLspLanguage(filePath);
  if (!lang) return;
  const uri = pathToFileUri(filePath);
  versionByUri.set(uri, 1);
  await tauriApi.lspOpenDocument(lang, uri, text, 1).catch(() => {});
}

export async function notifyLspChange(filePath: string, text: string) {
  if (!isTauriRuntime()) return;
  const lang = detectLspLanguage(filePath);
  if (!lang) return;
  const uri = pathToFileUri(filePath);
  const nextVer = (versionByUri.get(uri) || 1) + 1;
  versionByUri.set(uri, nextVer);
  await tauriApi.lspChangeDocument(lang, uri, text, nextVer).catch(() => {});
}

export async function notifyLspClose(filePath: string) {
  if (!isTauriRuntime()) return;
  const lang = detectLspLanguage(filePath);
  if (!lang) return;
  const uri = pathToFileUri(filePath);
  diagnosticsByUri.delete(uri);
  versionByUri.delete(uri);
  await tauriApi.lspCloseDocument(lang, uri).catch(() => {});
}

export function createLspLinter(filePath: string) {
  const uri = pathToFileUri(filePath);
  return linter((view) => {
    const raw = diagnosticsByUri.get(uri) || [];
    const doc = view.state.doc;
    const out: Diagnostic[] = [];

    for (const d of raw) {
      const startLineNum = Math.min(Math.max(1, d.range.start.line + 1), doc.lines);
      const endLineNum = Math.min(Math.max(1, d.range.end.line + 1), doc.lines);
      const startLine = doc.line(startLineNum);
      const endLine = doc.line(endLineNum);

      const from = Math.min(startLine.from + d.range.start.character, startLine.to);
      const to = Math.max(from, Math.min(endLine.from + d.range.end.character, endLine.to));

      out.push({
        from,
        to: to === from ? Math.min(from + 1, doc.length) : to,
        severity: d.severity === 1 ? "error" : d.severity === 2 ? "warning" : "info",
        message: d.message,
        source: d.source || "LSP",
      });
    }
    return out;
  });
}
