import { lazy, Suspense, useEffect, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import { attachGlobalKeybindings, loadKeybindings } from "@/commands/keybindings";
import type { AppSettings, DotSkyWeatherKind } from "@/types";
import { registerCommand } from "@/commands/registry";
import { CodeEditor } from "@/components/CodeEditor";
import { ExplorerPanel } from "@/components/ExplorerPanel";
import { NoteReminderBar } from "@/components/NoteReminderBar";
import { NotesPanel } from "@/components/NotesPanel";
import { StatusBar } from "@/components/StatusBar";
import { TitleBar } from "@/components/TitleBar";
import { Toolbar } from "@/components/Toolbar";
import { editorActions } from "@/editor/editorActions";
import { publishDiagnostics } from "@/editor/lspBridge";
import { isTauriRuntime, tauriApi } from "@/services/tauriApi";
import { useExplorerStore } from "@/stores/explorerStore";
import { useNotesStore } from "@/stores/notesStore";
import { useSettingsStore } from "@/stores/settingsStore";
import { useWorkspaceStore } from "@/stores/workspaceStore";
import type { LspDiagnostic } from "@/types";

const CommandPalette = lazy(() =>
  import("@/components/CommandPalette").then((m) => ({ default: m.CommandPalette }))
);
const DiffEditor = lazy(() =>
  import("@/components/DiffEditor").then((m) => ({ default: m.DiffEditor }))
);
const MediaViewer = lazy(() =>
  import("@/components/MediaViewer").then((m) => ({ default: m.MediaViewer }))
);
const WeatherDotCanvas = lazy(() =>
  import("@/components/WeatherDotCanvas").then((m) => ({ default: m.WeatherDotCanvas }))
);

export function App() {
  const {
    tabs,
    activeTabId,
    leftPanelOpen,
    rightPanelOpen,
    leftWidth,
    rightWidth,
    initSession,
    createUntitledTab,
    openFilePath,
    openNoteTab,
    openDiffTab,
    toggleDiffUnified,
    updateDiffSide,
    saveDiffSide,
    updateTabContent,
    saveTabById,
    saveActiveTab,
    saveActiveTabAs,
    requestCloseTab,
    cancelCloseTab,
    closeTab,
    pendingCloseTabId,
    toggleActiveViewMode,
    resolveExternalConflict,
    toggleLeftPanel,
    toggleRightPanel,
    setLeftWidth,
    setRightWidth,
    setCursorInfo,
    setCommandPaletteOpen,
  } = useWorkspaceStore();

  const { settings, loadSettings, updateSettings, toggleTheme } = useSettingsStore();
  const { initExplorer, openWorkspaceFolder, refreshDir, refreshRecentFiles, rootDir } =
    useExplorerStore();
  const { loadNotes, createNote, updateNoteContent, markRemindersTriggered } = useNotesStore();

  const [isPortable, setIsPortable] = useState(false);
  const [afterFirstPaint, setAfterFirstPaint] = useState(false);
  const [resolvedWeather, setResolvedWeather] = useState<{
    kind: DotSkyWeatherKind;
    tempC?: number;
    cityLabel?: string;
  } | null>(null);

  // Register unified command palette + shortcut commands
  useEffect(() => {
    registerCommand({
      id: "file.new",
      category: "文件",
      label: "新建空白标签",
      run: () => createUntitledTab(),
    });
    registerCommand({
      id: "file.open",
      category: "文件",
      label: "打开本地文件...",
      run: async () => {
        const files = await tauriApi.pickOpenFiles();
        for (const f of files) {
          await openFilePath(f);
        }
        await refreshRecentFiles();
      },
    });
    registerCommand({
      id: "file.openFolder",
      category: "文件",
      label: "打开工作区文件夹...",
      run: () => openWorkspaceFolder(),
    });
    registerCommand({
      id: "file.save",
      category: "文件",
      label: "保存当前文件",
      run: () => saveActiveTab(),
    });
    registerCommand({
      id: "file.saveAs",
      category: "文件",
      label: "另存为...",
      run: () => saveActiveTabAs(),
    });
    registerCommand({
      id: "tab.closeActive",
      category: "标签",
      label: "关闭当前标签",
      run: () => {
        const cur = useWorkspaceStore.getState().activeTabId;
        if (cur) requestCloseTab(cur);
      },
    });
    registerCommand({
      id: "view.toggleExplorer",
      category: "视图",
      label: "显示/收起左侧文件夹面板",
      run: () => toggleLeftPanel(),
    });
    registerCommand({
      id: "view.toggleNotes",
      category: "视图",
      label: "显示/收起右侧便签面板",
      run: () => toggleRightPanel(),
    });
    registerCommand({
      id: "view.toggleToolbar",
      category: "视图",
      label: "显示/隐藏顶部工具栏",
      run: () =>
        updateSettings({ showToolbar: !useSettingsStore.getState().settings.showToolbar }),
    });
    registerCommand({
      id: "view.toggleTheme",
      category: "视图",
      label: "切换亮色/暗色主题",
      run: () => toggleTheme(),
    });
    registerCommand({
      id: "explorer.toggleRecent",
      category: "文件夹",
      label: "开启/关闭历史文件功能",
      run: () =>
        updateSettings({
          recentFilesEnabled: !useSettingsStore.getState().settings.recentFilesEnabled,
        }),
    });
    registerCommand({
      id: "app.commandPalette",
      category: "系统",
      label: "打开命令面板",
      run: () => setCommandPaletteOpen(true),
    });
    registerCommand({
      id: "editor.toggleMarkdownMode",
      category: "编辑",
      label: "切换 Markdown 所见即所得 / 源码模式",
      run: () => toggleActiveViewMode(),
    });
    registerCommand({
      id: "editor.search",
      category: "编辑",
      label: "查找与替换",
      run: () => editorActions.openSearch(),
    });
    registerCommand({
      id: "note.create",
      category: "便签",
      label: "新建便签并在主面板编辑",
      run: async () => {
        const doc = await createNote();
        if (doc) openNoteTab(doc.id, doc.title, doc.content);
      },
    });
    registerCommand({
      id: "diff.pickFile",
      category: "对比",
      label: "选择文件进行对比 (Diff)...",
      run: async () => {
        const state = useWorkspaceStore.getState();
        const active = state.tabs.find((t) => t.id === state.activeTabId);
        if (!active || active.kind === "image" || active.kind === "pdf") return;
        const picked = await tauriApi.pickSingleFile(active.filePath || undefined);
        if (!picked) return;
        const other = await tauriApi.openFile(picked);
        openDiffTab(`DIFF // ${active.title} vs ${other.title}`, {
          leftTitle: other.title,
          rightTitle: active.title,
          leftContent: other.content,
          rightContent: active.content,
          leftPath: other.path,
          rightPath: active.filePath,
          leftEncoding: other.encoding,
          rightEncoding: active.encoding,
          leftLineEnding: other.lineEnding,
          rightLineEnding: active.lineEnding,
          unified: false,
        });
      },
    });
    registerCommand({
      id: "diff.withDisk",
      category: "对比",
      label: "当前内容与磁盘原文件对比 (Diff)",
      run: async () => {
        const state = useWorkspaceStore.getState();
        const active = state.tabs.find((t) => t.id === state.activeTabId);
        if (!active?.filePath || active.kind !== "file") return;
        const disk = await tauriApi.openFile(active.filePath, active.encoding);
        openDiffTab(`DIFF // ${active.title}`, {
          leftTitle: `${active.title} (磁盘原文件)`,
          rightTitle: `${active.title} (当前缓冲)`,
          leftContent: disk.content,
          rightContent: active.content,
          leftPath: active.filePath,
          rightPath: active.filePath,
          leftEncoding: disk.encoding,
          rightEncoding: active.encoding,
          leftLineEnding: disk.lineEnding,
          rightLineEnding: active.lineEnding,
          unified: false,
        });
      },
    });
    registerCommand({
      id: "diff.withClipboard",
      category: "对比",
      label: "当前内容与剪贴板对比 (Diff)",
      run: async () => {
        const state = useWorkspaceStore.getState();
        const active = state.tabs.find((t) => t.id === state.activeTabId);
        if (!active) return;
        const clip = await navigator.clipboard.readText().catch(() => "");
        openDiffTab(`DIFF // ${active.title} vs 剪贴板`, {
          leftTitle: active.title,
          rightTitle: "剪贴板",
          leftContent: active.content,
          rightContent: clip,
          unified: false,
        });
      },
    });
    registerCommand({
      id: "lsp.restartYaml",
      category: "LSP",
      label: "重启 YAML 语言服务器",
      run: () => tauriApi.lspRestart("yaml"),
    });
    registerCommand({
      id: "settings.toggleMinimizeToTray",
      category: "设置",
      label: "切换：关闭窗口时最小化到系统托盘",
      run: async () => {
        const cur = useSettingsStore.getState().settings.minimizeToTray;
        await useSettingsStore.getState().updateSettings({ minimizeToTray: !cur });
      },
    });
  }, []);

  // Boot sequence + Tauri event listeners
  useEffect(() => {
    let cleanupKeys: (() => void) | undefined;
    const unlisteners: Array<() => void> = [];

    void (async () => {
      const appBootEpochMs = Date.now();
      let settingsMs = 0;
      let keybindingsMs = 0;
      let sessionMs = 0;

      const tSettings0 = performance.now();
      const settingsTask = loadSettings().finally(() => {
        settingsMs = performance.now() - tSettings0;
      });

      const tKeys0 = performance.now();
      const keysTask = loadKeybindings().then(() => {
        cleanupKeys = attachGlobalKeybindings();
        keybindingsMs = performance.now() - tKeys0;
      });

      const tSession0 = performance.now();
      const sessionTask = initSession().finally(() => {
        sessionMs = performance.now() - tSession0;
      });

      const [, , wsState] = await Promise.all([settingsTask, keysTask, sessionTask]);

      const waitFirstPaint = () =>
        new Promise<number>((resolve) => {
          requestAnimationFrame(() => {
            requestAnimationFrame(() => {
              resolve(Date.now());
            });
          });
        });

      const firstPaintEpochMs = await waitFirstPaint();
      setAfterFirstPaint(true);

      let explorerMs = 0;
      let notesMs = 0;
      const tExplorer0 = performance.now();
      const explorerTask = initExplorer(wsState).finally(() => {
        explorerMs = performance.now() - tExplorer0;
      });
      const tNotes0 = performance.now();
      const notesTask = loadNotes().finally(() => {
        notesMs = performance.now() - tNotes0;
      });

      if (isTauriRuntime()) {
        const [info, timings] = await Promise.all([
          tauriApi.getAppInfo().catch(() => null),
          tauriApi.getStartupTimings().catch(() => null),
          explorerTask,
          notesTask,
        ]);
        if (info) setIsPortable(info.isPortable);

        if (timings?.profileEnabled) {
          const htmlStartEpochMs =
            (window as unknown as { __ENDITOR_HTML_START__?: number }).__ENDITOR_HTML_START__ ??
            appBootEpochMs;
          const round = (n: number) => Math.round(n * 100) / 100;
          const report = {
            timestamp: new Date().toISOString(),
            tabCount: useWorkspaceStore.getState().tabs.length,
            noteCount: useNotesStore.getState().notes.length,
            rustPathsMs: round(timings.pathsMs),
            rustDbInitMs: round(timings.dbInitMs),
            rustSettingsMs: round(timings.settingsLoadMs),
            rustNotesSyncMs: round(timings.notesSyncMs),
            rustSetupDoneMs: round(timings.rustSetupDoneMs),
            webviewBootMs: Math.max(0, htmlStartEpochMs - timings.bootEpochMs),
            jsParseMountMs: Math.max(0, appBootEpochMs - htmlStartEpochMs),
            feSettingsMs: round(settingsMs),
            feKeybindingsMs: round(keybindingsMs),
            feSessionMs: round(sessionMs),
            feExplorerMs: round(explorerMs),
            feNotesMs: round(notesMs),
            totalToFirstPaintMs: Math.max(0, firstPaintEpochMs - timings.bootEpochMs),
          };
          console.info("[Enditor Startup Profile]", report);
          void tauriApi.reportStartupProfile(report).catch(() => {});
        }

        unlisteners.push(
          await listen<string[]>("app://open-files", async (event) => {
            for (const p of event.payload) {
              await openFilePath(p);
            }
            await refreshRecentFiles();
          })
        );

        unlisteners.push(
          await listen<AppSettings>("settings://updated", (event) => {
            useSettingsStore.setState({ settings: event.payload, loaded: true });
          })
        );

        unlisteners.push(
          await listen<string[]>("notes://reminder-triggered", (event) => {
            markRemindersTriggered(event.payload);
          })
        );

        unlisteners.push(
          await listen<boolean>("notes://updated", async () => {
            await loadNotes();
            const latestNotes = useNotesStore.getState().notes;
            const latestMap = new Map(latestNotes.map((n) => [n.id, n]));
            const ws = useWorkspaceStore.getState();
            for (const t of ws.tabs) {
              if (t.kind === "note" && t.filePath) {
                const n = latestMap.get(t.filePath);
                if (!n) {
                  ws.closeTab(t.id);
                } else if (n.content !== t.content || n.title !== t.title) {
                  ws.syncNoteTabContent(n.id, n.title, n.content);
                }
              }
            }
          })
        );

        unlisteners.push(
          await listen<{ language: string; params: { uri: string; diagnostics: LspDiagnostic[] } }>(
            "lsp://diagnostics",
            (event) => {
              if (event.payload?.params?.uri) {
                publishDiagnostics(
                  event.payload.params.uri,
                  event.payload.params.diagnostics || []
                );
              }
            }
          )
        );

        unlisteners.push(
          await listen<string[]>("fs://workspace-changed", () => {
            const curRoot = useExplorerStore.getState().rootDir;
            if (curRoot) void refreshDir(curRoot);
          })
        );

        let fileChangeTimer: number | undefined;
        const pendingChangedPaths = new Set<string>();
        unlisteners.push(
          await listen<string[]>("fs://files-changed", (event) => {
            for (const p of event.payload || []) {
              pendingChangedPaths.add(p);
            }
            if (fileChangeTimer) window.clearTimeout(fileChangeTimer);
            fileChangeTimer = window.setTimeout(() => {
              const batch = Array.from(pendingChangedPaths);
              pendingChangedPaths.clear();
              void useWorkspaceStore.getState().checkExternalChanges(batch);
            }, 200);
          })
        );
      }
    })();

    const onWindowFocus = () => {
      void useWorkspaceStore.getState().checkExternalChanges();
    };
    const onVisibilityChange = () => {
      if (document.visibilityState === "visible") {
        void useWorkspaceStore.getState().checkExternalChanges();
      }
    };
    window.addEventListener("focus", onWindowFocus);
    document.addEventListener("visibilitychange", onVisibilityChange);

    return () => {
      window.removeEventListener("focus", onWindowFocus);
      document.removeEventListener("visibilitychange", onVisibilityChange);
      cleanupKeys?.();
      unlisteners.forEach((fn) => fn());
    };
  }, []);

  // Keep backend open-file parent-directory watcher in sync with open file tabs
  const watchedFilePathsKey = tabs
    .filter((t) => t.kind === "file" && Boolean(t.filePath))
    .map((t) => t.filePath as string)
    .sort()
    .join("|");

  useEffect(() => {
    if (!isTauriRuntime()) return;
    const paths = watchedFilePathsKey ? watchedFilePathsKey.split("|") : [];
    void tauriApi.watchOpenFiles(paths).catch(() => {});
  }, [watchedFilePathsKey]);

  const activeTab = tabs.find((t) => t.id === activeTabId) ?? null;

  const startResize = (side: "left" | "right", startX: number) => {
    const startW = side === "left" ? leftWidth : rightWidth;
    const onMove = (e: MouseEvent) => {
      const delta = e.clientX - startX;
      if (side === "left") setLeftWidth(startW + delta);
      else setRightWidth(startW - delta);
    };
    const onUp = () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
    };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  };

  return (
    <div className="app-shell">
      <TitleBar />
      {settings.showToolbar && <Toolbar />}

      <div className="main-body">
        {leftPanelOpen && (
          <>
            <ExplorerPanel width={leftWidth} />
            <div
              className="resizer"
              onMouseDown={(e) => startResize("left", e.clientX)}
            />
          </>
        )}

        <main className="editor-center">
          {afterFirstPaint && (
            <Suspense fallback={null}>
              <WeatherDotCanvas
                mode={settings.weatherBgMode || "auto"}
                city={settings.weatherCity || ""}
                theme={settings.theme}
                paused={Boolean(activeTab?.isLargeFile)}
                onResolvedWeather={setResolvedWeather}
              />
            </Suspense>
          )}
          {activeTab?.externalChanged && (
            <div className="banner-bar">
              <span>
                {activeTab.isDirty
                  ? "▲ 检测到磁盘原文件已被外部程序修改，当前展示的是未保存草稿"
                  : "▲ 检测到磁盘文件已被外部程序修改"}
              </span>
              <div className="banner-actions">
                <button
                  className="ghost-btn"
                  onClick={() => void resolveExternalConflict(activeTab.id, "diff")}
                >
                  查看差异 (Diff)
                </button>
                <button
                  className="ghost-btn"
                  onClick={() => void resolveExternalConflict(activeTab.id, "reload")}
                >
                  重载磁盘文件
                </button>
                <button
                  className="solid-btn"
                  onClick={() => void resolveExternalConflict(activeTab.id, "keep")}
                >
                  {activeTab.isDirty ? "保留当前草稿" : "忽略"}
                </button>
              </div>
            </div>
          )}

          {activeTab?.isLargeFile && (
            <div className="banner-bar">
              <span>■ 大文件高速模式：已自动关闭所见即所得渲染、自动换行与 LSP 诊断</span>
            </div>
          )}

          {activeTab?.kind === "note" && activeTab.filePath && (
            <NoteReminderBar noteId={activeTab.filePath} />
          )}

          {activeTab && activeTab.kind === "diff" && activeTab.diff ? (
            <Suspense fallback={null}>
              <DiffEditor
                tabId={activeTab.id}
                diff={activeTab.diff}
                onToggleUnified={() => toggleDiffUnified(activeTab.id)}
                onChangeLeft={(c) => updateDiffSide(activeTab.id, "left", c)}
                onChangeRight={(c) => updateDiffSide(activeTab.id, "right", c)}
                onSaveSide={(side) => void saveDiffSide(activeTab.id, side)}
              />
            </Suspense>
          ) : activeTab &&
            (activeTab.kind === "image" || activeTab.kind === "pdf") &&
            activeTab.filePath ? (
            <Suspense fallback={null}>
              <MediaViewer
                kind={activeTab.kind}
                filePath={activeTab.filePath}
                title={activeTab.title}
              />
            </Suspense>
          ) : activeTab ? (
            <CodeEditor
              tab={activeTab}
              fontSize={settings.fontSize}
              fontFamily={settings.fontFamily}
              tabSize={settings.tabSize}
              wordWrap={settings.wordWrap}
              onZoomStep={(delta) => {
                const nextSize = Math.max(10, Math.min(32, settings.fontSize + delta));
                if (nextSize !== settings.fontSize) {
                  void useSettingsStore.getState().updateSettings({ fontSize: nextSize });
                }
              }}
              onChange={(content) => {
                updateTabContent(activeTab.id, content);
                if (activeTab.kind === "note" && activeTab.filePath) {
                  void updateNoteContent(activeTab.filePath, content);
                }
              }}
              onCursorChange={setCursorInfo}
            />
          ) : null}
        </main>

        {rightPanelOpen && (
          <>
            <div
              className="resizer"
              onMouseDown={(e) => startResize("right", e.clientX)}
            />
            <NotesPanel width={rightWidth} />
          </>
        )}
      </div>

      <StatusBar isPortable={isPortable} resolvedWeather={resolvedWeather} />
      {afterFirstPaint && (
        <Suspense fallback={null}>
          <CommandPalette />
        </Suspense>
      )}

      {pendingCloseTabId && (() => {
        const target = tabs.find((t) => t.id === pendingCloseTabId);
        if (!target) return null;
        return (
          <div className="modal-backdrop" onClick={cancelCloseTab}>
            <div
              className="palette-box"
              style={{ width: 400, padding: 16, gap: 12 }}
              onClick={(e) => e.stopPropagation()}
            >
              <div style={{ fontWeight: 700, fontSize: 14 }}>
                ■ 是否保存对「{target.title}」的修改？
              </div>
              <div style={{ color: "var(--text-secondary)", fontSize: 12 }}>
                如果不保存，当前标签页中未落盘的更改将被丢弃。
              </div>
              <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, marginTop: 4 }}>
                <button className="ghost-btn" onClick={cancelCloseTab}>
                  取消
                </button>
                <button className="ghost-btn" onClick={() => closeTab(target.id)}>
                  不保存
                </button>
                <button
                  className="solid-btn"
                  onClick={async () => {
                    const ok = await saveTabById(target.id);
                    if (ok) closeTab(target.id);
                  }}
                >
                  保存并关闭
                </button>
              </div>
            </div>
          </div>
        );
      })()}
    </div>
  );
}
