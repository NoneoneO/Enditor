import { useEffect, useState } from "react";
import { RotateCw, ZoomIn, ZoomOut } from "lucide-react";
import { tauriApi } from "@/services/tauriApi";

interface MediaViewerProps {
  kind: "image" | "pdf";
  filePath: string;
  title: string;
}

function guessMime(filePath: string, kind: "image" | "pdf"): string {
  if (kind === "pdf") return "application/pdf";
  const lower = filePath.toLowerCase();
  if (lower.endsWith(".png")) return "image/png";
  if (lower.endsWith(".jpg") || lower.endsWith(".jpeg")) return "image/jpeg";
  if (lower.endsWith(".gif")) return "image/gif";
  if (lower.endsWith(".webp")) return "image/webp";
  if (lower.endsWith(".svg")) return "image/svg+xml";
  if (lower.endsWith(".bmp")) return "image/bmp";
  if (lower.endsWith(".ico")) return "image/x-icon";
  return "application/octet-stream";
}

export function MediaViewer({ kind, filePath, title }: MediaViewerProps) {
  const [blobUrl, setBlobUrl] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [zoom, setZoom] = useState(1);
  const [rotation, setRotation] = useState(0);

  useEffect(() => {
    let revoked = false;
    let url: string | null = null;
    setBlobUrl(null);
    setError(null);
    setZoom(1);
    setRotation(0);

    void (async () => {
      try {
        const buffer = await tauriApi.readBinaryFile(filePath);
        if (revoked) return;
        const blob = new Blob([buffer], { type: guessMime(filePath, kind) });
        url = URL.createObjectURL(blob);
        setBlobUrl(url);
      } catch (e) {
        if (!revoked) setError(String(e));
      }
    })();

    return () => {
      revoked = true;
      if (url) URL.revokeObjectURL(url);
    };
  }, [filePath, kind]);

  if (error) {
    return (
      <div className="empty-hint" style={{ padding: 24 }}>
        无法加载文件「{title}」: {error}
      </div>
    );
  }

  if (!blobUrl) {
    return (
      <div className="empty-hint" style={{ padding: 24 }}>
        正在加载 {title}...
      </div>
    );
  }

  if (kind === "pdf") {
    return (
      <div style={{ display: "flex", flexDirection: "column", flex: 1, minHeight: 0 }}>
        <iframe
          src={blobUrl}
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
        }}
      >
        <span>
          ■ IMAGE // {title} ({Math.round(zoom * 100)}%)
        </span>
        <div style={{ display: "flex", gap: 4 }}>
          <button
            className="ghost-btn"
            onClick={() => setZoom((z) => Math.max(0.2, +(z - 0.2).toFixed(2)))}
            title="缩小"
          >
            <ZoomOut size={12} />
          </button>
          <button className="ghost-btn" onClick={() => setZoom(1)} title="原始尺寸">
            100%
          </button>
          <button
            className="ghost-btn"
            onClick={() => setZoom((z) => Math.min(5, +(z + 0.2).toFixed(2)))}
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

      <div
        style={{
          flex: 1,
          overflow: "auto",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          padding: 24,
          background: "var(--bg-sidebar)",
        }}
        onWheel={(e) => {
          if (e.ctrlKey) {
            e.preventDefault();
            const delta = e.deltaY < 0 ? 0.15 : -0.15;
            setZoom((z) => Math.max(0.2, Math.min(5, +(z + delta).toFixed(2))));
          }
        }}
      >
        <img
          src={blobUrl}
          alt={title}
          style={{
            maxWidth: zoom === 1 ? "100%" : "none",
            maxHeight: zoom === 1 ? "100%" : "none",
            transform: `scale(${zoom}) rotate(${rotation}deg)`,
            transformOrigin: "center center",
            transition: "transform 0.1s ease",
            background: "#ffffff",
            border: "1px solid var(--border-subtle)",
          }}
        />
      </div>
    </div>
  );
}
