import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ChevronLeft, ChevronRight, Maximize2, RotateCw, ZoomIn, ZoomOut } from "lucide-react";
import { isTauriRuntime, tauriApi } from "@/services/tauriApi";
import { useWorkspaceStore } from "@/stores/workspaceStore";
import type { SiblingImageItem } from "@/types";

interface MediaViewerProps {
  kind: "image" | "pdf";
  filePath: string;
  title: string;
}

const PRELOAD_CACHE = new Map<string, HTMLImageElement>();
const MAX_PRELOAD_CACHE = 16;

function preloadImageUrl(url: string) {
  if (PRELOAD_CACHE.has(url)) return;
  const img = new Image();
  img.decoding = "async";
  img.src = url;
  PRELOAD_CACHE.set(url, img);
  if (PRELOAD_CACHE.size > MAX_PRELOAD_CACHE) {
    const oldest = PRELOAD_CACHE.keys().next().value;
    if (oldest) PRELOAD_CACHE.delete(oldest);
  }
  if (typeof img.decode === "function") {
    img.decode().catch(() => {});
  }
}

function normPath(p: string) {
  return p.trim().replace(/^\\\\\?\\/, "").replace(/\//g, "\\").toLowerCase();
}

export function MediaViewer({ kind, filePath, title }: MediaViewerProps) {
  const replaceActiveImagePath = useWorkspaceStore((s) => s.replaceActiveImagePath);

  const [error, setError] = useState<string | null>(null);
  const [siblings, setSiblings] = useState<SiblingImageItem[]>([]);
  const [naturalSize, setNaturalSize] = useState<{ w: number; h: number } | null>(null);
  const [fitMode, setFitMode] = useState(true);
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [rotation, setRotation] = useState(0);
  const [dragging, setDragging] = useState(false);
  const [pdfPage, setPdfPage] = useState(1);

  const stageRef = useRef<HTMLDivElement | null>(null);
  const dragStartRef = useRef<{ x: number; y: number; panX: number; panY: number } | null>(null);

  const mediaUrl = useMemo(() => {
    if (!isTauriRuntime()) return filePath;
    return tauriApi.getMediaFileUrl(filePath);
  }, [filePath]);

  // Reset transform when switching file
  useEffect(() => {
    setError(null);
    setNaturalSize(null);
    setFitMode(true);
    setZoom(1);
    setPan({ x: 0, y: 0 });
    setRotation(0);
    setPdfPage(1);
  }, [filePath, kind]);

  // Load sibling image list when viewing an image
  useEffect(() => {
    if (kind !== "image" || !isTauriRuntime()) {
      setSiblings([]);
      return;
    }
    let cancelled = false;
    void tauriApi
      .listSiblingImages(filePath)
      .then((list) => {
        if (!cancelled) setSiblings(list);
      })
      .catch(() => {
        if (!cancelled) setSiblings([]);
      });
    return () => {
      cancelled = true;
    };
  }, [kind, filePath]);

  const currentIdx = useMemo(() => {
    if (siblings.length === 0) return -1;
    const key = normPath(filePath);
    return siblings.findIndex((item) => normPath(item.path) === key);
  }, [siblings, filePath]);

  // Pre-decode neighboring images (-2..+2) for zero-latency switching
  useEffect(() => {
    if (kind !== "image" || currentIdx < 0 || siblings.length <= 1 || !isTauriRuntime()) return;
    const offsets = [1, -1, 2, -2];
    for (const delta of offsets) {
      const idx = currentIdx + delta;
      if (idx >= 0 && idx < siblings.length) {
        preloadImageUrl(tauriApi.getMediaFileUrl(siblings[idx].path, siblings[idx].modifiedMs));
      }
    }
  }, [kind, currentIdx, siblings]);

  const navigateSibling = useCallback(
    (delta: number) => {
      if (currentIdx < 0 || siblings.length <= 1) return;
      const nextIdx = (currentIdx + delta + siblings.length) % siblings.length;
      const target = siblings[nextIdx];
      if (target) replaceActiveImagePath(target.path);
    },
    [currentIdx, siblings, replaceActiveImagePath]
  );

  // Keyboard navigation (Left / Right) for images
  useEffect(() => {
    if (kind !== "image" || siblings.length <= 1) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.isContentEditable)
      ) {
        return;
      }
      if (e.key === "ArrowLeft") {
        e.preventDefault();
        navigateSibling(-1);
      } else if (e.key === "ArrowRight") {
        e.preventDefault();
        navigateSibling(1);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [kind, siblings.length, navigateSibling]);

  // Listen for PDF page jump events from the left Outline panel
  useEffect(() => {
    if (kind !== "pdf") return;
    const onPdfJump = (e: Event) => {
      const detail = (e as CustomEvent<{ filePath?: string; page: number }>).detail;
      if (!detail || !detail.page) return;
      if (detail.filePath && normPath(detail.filePath) !== normPath(filePath)) return;
      setPdfPage(Math.max(1, detail.page));
    };
    window.addEventListener("enditor:pdf-jump", onPdfJump);
    return () => window.removeEventListener("enditor:pdf-jump", onPdfJump);
  }, [kind, filePath]);

  const computeFitZoom = useCallback(() => {
    const stage = stageRef.current;
    if (!stage || !naturalSize) return 1;
    const pad = 32;
    const availW = Math.max(100, stage.clientWidth - pad);
    const availH = Math.max(100, stage.clientHeight - pad);
    const swapped = rotation % 180 !== 0;
    const imgW = swapped ? naturalSize.h : naturalSize.w;
    const imgH = swapped ? naturalSize.w : naturalSize.h;
    return Math.min(1, availW / imgW, availH / imgH);
  }, [naturalSize, rotation]);

  const applyZoom = useCallback(
    (nextZoomRaw: number, anchorClientX?: number, anchorClientY?: number) => {
      const baseZoom = fitMode ? computeFitZoom() : zoom;
      const nextZoom = Math.max(0.1, Math.min(8, nextZoomRaw));
      if (anchorClientX !== undefined && anchorClientY !== undefined && stageRef.current) {
        const rect = stageRef.current.getBoundingClientRect();
        const cx = anchorClientX - (rect.left + rect.width / 2);
        const cy = anchorClientY - (rect.top + rect.height / 2);
        const ratio = nextZoom / Math.max(0.01, baseZoom);
        setPan((prev) => ({
          x: cx - (cx - prev.x) * ratio,
          y: cy - (cy - prev.y) * ratio,
        }));
      }
      setFitMode(false);
      setZoom(nextZoom);
    },
    [fitMode, zoom, computeFitZoom]
  );

  const handleWheel = (e: React.WheelEvent<HTMLDivElement>) => {
    e.preventDefault();
    const baseZoom = fitMode ? computeFitZoom() : zoom;
    const factor = e.deltaY < 0 ? 1.15 : 1 / 1.15;
    applyZoom(baseZoom * factor, e.clientX, e.clientY);
  };

  const handleMouseDown = (e: React.MouseEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    setDragging(true);
    dragStartRef.current = { x: e.clientX, y: e.clientY, panX: pan.x, panY: pan.y };
  };

  useEffect(() => {
    if (!dragging) return;
    const onMove = (e: MouseEvent) => {
      const start = dragStartRef.current;
      if (!start) return;
      setPan({
        x: start.panX + (e.clientX - start.x),
        y: start.panY + (e.clientY - start.y),
      });
    };
    const onUp = () => {
      setDragging(false);
      dragStartRef.current = null;
    };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
    return () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
    };
  }, [dragging]);

  const handleDoubleClick = () => {
    if (fitMode) {
      setFitMode(false);
      setZoom(1);
      setPan({ x: 0, y: 0 });
    } else {
      setFitMode(true);
      setZoom(1);
      setPan({ x: 0, y: 0 });
    }
  };

  if (kind === "pdf") {
    const pdfSrc = `${mediaUrl}#page=${pdfPage}`;
    return (
      <div style={{ display: "flex", flexDirection: "column", flex: 1, minHeight: 0 }}>
        <iframe
          key={`${filePath}#p${pdfPage}`}
          src={pdfSrc}
          title={title}
          style={{
            flex: 1,
            width: "100%",
            height: "100%",
            border: "none",
            background: "var(--bg-sidebar)",
          }}
        />
      </div>
    );
  }

  const displayZoom = fitMode ? computeFitZoom() : zoom;

  return (
    <div style={{ display: "flex", flexDirection: "column", flex: 1, minHeight: 0 }}>
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          padding: "4px 12px",
          background: "var(--bg-sidebar)",
          borderBottom: "1px solid var(--border-subtle)",
          fontFamily: "var(--font-mono)",
          fontSize: 11,
          gap: 8,
        }}
      >
        <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
          ■ IMAGE // {title}
          {siblings.length > 0 && currentIdx >= 0 ? ` (${currentIdx + 1}/${siblings.length})` : ""}
          {naturalSize ? ` · ${naturalSize.w}×${naturalSize.h}` : ""}
          {` · ${Math.round(displayZoom * 100)}%`}
        </span>
        <div style={{ display: "flex", gap: 4, flexShrink: 0 }}>
          {siblings.length > 1 && (
            <>
              <button
                className="ghost-btn"
                onClick={() => navigateSibling(-1)}
                title="上一张 (←)"
              >
                <ChevronLeft size={12} />
              </button>
              <button
                className="ghost-btn"
                onClick={() => navigateSibling(1)}
                title="下一张 (→)"
              >
                <ChevronRight size={12} />
              </button>
            </>
          )}
          <button
            className="ghost-btn"
            onClick={() => applyZoom(displayZoom / 1.2)}
            title="缩小"
          >
            <ZoomOut size={12} />
          </button>
          <button
            className={`ghost-btn ${fitMode ? "active" : ""}`}
            onClick={() => {
              setFitMode(true);
              setZoom(1);
              setPan({ x: 0, y: 0 });
            }}
            title="适应窗口 (双击切换)"
          >
            <Maximize2 size={11} />
          </button>
          <button
            className="ghost-btn"
            onClick={() => {
              setFitMode(false);
              setZoom(1);
              setPan({ x: 0, y: 0 });
            }}
            title="100% 原始尺寸"
          >
            100%
          </button>
          <button
            className="ghost-btn"
            onClick={() => applyZoom(displayZoom * 1.2)}
            title="放大"
          >
            <ZoomIn size={12} />
          </button>
          <button
            className="ghost-btn"
            onClick={() => setRotation((r) => (r + 90) % 360)}
            title="顺时针旋转 90°"
          >
            <RotateCw size={12} />
          </button>
        </div>
      </div>

      {error ? (
        <div className="empty-hint" style={{ padding: 24 }}>
          无法加载图片「{title}」: {error}
        </div>
      ) : (
        <div
          ref={stageRef}
          onWheel={handleWheel}
          onMouseDown={handleMouseDown}
          onDoubleClick={handleDoubleClick}
          style={{
            flex: 1,
            overflow: "hidden",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            background: "var(--bg-canvas)",
            cursor: dragging ? "grabbing" : "grab",
            userSelect: "none",
            position: "relative",
          }}
        >
          <img
            src={mediaUrl}
            alt={title}
            draggable={false}
            decoding="async"
            onLoad={(e) => {
              const img = e.currentTarget;
              setNaturalSize({ w: img.naturalWidth, h: img.naturalHeight });
            }}
            onError={() => setError("文件读取失败或格式不受支持")}
            style={{
              maxWidth: fitMode ? "calc(100% - 32px)" : "none",
              maxHeight: fitMode ? "calc(100% - 32px)" : "none",
              transform: `translate3d(${pan.x}px, ${pan.y}px, 0) scale(${fitMode ? 1 : zoom}) rotate(${rotation}deg)`,
              transformOrigin: "center center",
              willChange: "transform",
              boxShadow: "0 4px 20px rgba(0,0,0,0.12)",
              transition: dragging ? "none" : "transform 0.08s ease-out",
            }}
          />
        </div>
      )}
    </div>
  );
}
