import { useEffect, useImperativeHandle, useRef, forwardRef } from 'react';
import { db } from '../../db/database';

export type FogBrushMode = 'reveal' | 'hide';

export interface FogCanvasHandle {
  fillAll: () => void;
  clearAll: () => void;
  exportDataUrl: () => string | null;
}

interface FogCanvasProps {
  width: number;
  height: number;
  enabled: boolean;
  fogMaskBlobId?: string;
  fogDataUrlOverride?: string | null;
  interactive: boolean;
  brushMode: FogBrushMode;
  brushRadius: number;
  scale: number;
  isPlayerView?: boolean;
  onFogCommit?: (blob: Blob, dataUrl: string) => void;
}

export const FogCanvas = forwardRef<FogCanvasHandle, FogCanvasProps>(function FogCanvas(
  {
    width,
    height,
    enabled,
    fogMaskBlobId,
    fogDataUrlOverride,
    interactive,
    brushMode,
    brushRadius,
    scale,
    isPlayerView = false,
    onFogCommit,
  },
  ref,
) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const drawingRef = useRef(false);
  const lastPosRef = useRef<{ x: number; y: number } | null>(null);

  function fillSolid(ctx: CanvasRenderingContext2D) {
    ctx.globalCompositeOperation = 'source-over';
    ctx.fillStyle = '#07090d';
    ctx.fillRect(0, 0, width, height);
  }

  // Carrega máscara salva no IndexedDB ou recebida via BroadcastChannel
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !enabled) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let cancelled = false;

    async function loadMask() {
      if (!ctx) return;
      if (fogDataUrlOverride) {
        const img = new Image();
        img.onload = () => {
          if (cancelled) return;
          ctx.clearRect(0, 0, width, height);
          ctx.globalCompositeOperation = 'source-over';
          ctx.drawImage(img, 0, 0, width, height);
        };
        img.src = fogDataUrlOverride;
        return;
      }

      if (fogMaskBlobId) {
        const rec = await db.blobs.get(fogMaskBlobId);
        if (rec && !cancelled) {
          const url = URL.createObjectURL(rec.data);
          const img = new Image();
          img.onload = () => {
            if (!cancelled) {
              ctx.clearRect(0, 0, width, height);
              ctx.globalCompositeOperation = 'source-over';
              ctx.drawImage(img, 0, 0, width, height);
            }
            URL.revokeObjectURL(url);
          };
          img.src = url;
          return;
        }
      }

      if (!cancelled) {
        fillSolid(ctx);
      }
    }

    loadMask();

    return () => {
      cancelled = true;
    };
  }, [width, height, enabled, fogMaskBlobId, fogDataUrlOverride]);

  function commitCanvas() {
    const canvas = canvasRef.current;
    if (!canvas || !onFogCommit) return;
    const dataUrl = canvas.toDataURL('image/png');
    canvas.toBlob((blob) => {
      if (blob) onFogCommit(blob, dataUrl);
    }, 'image/png');
  }

  useImperativeHandle(ref, () => ({
    fillAll: () => {
      const ctx = canvasRef.current?.getContext('2d');
      if (!ctx) return;
      fillSolid(ctx);
      commitCanvas();
    },
    clearAll: () => {
      const ctx = canvasRef.current?.getContext('2d');
      if (!ctx) return;
      ctx.clearRect(0, 0, width, height);
      commitCanvas();
    },
    exportDataUrl: () => {
      return canvasRef.current ? canvasRef.current.toDataURL('image/png') : null;
    },
  }));

  function getPoint(e: React.PointerEvent<HTMLCanvasElement>) {
    const rect = e.currentTarget.getBoundingClientRect();
    return {
      x: (e.clientX - rect.left) / scale,
      y: (e.clientY - rect.top) / scale,
    };
  }

  function paintStroke(from: { x: number; y: number }, to: { x: number; y: number }) {
    const ctx = canvasRef.current?.getContext('2d');
    if (!ctx) return;
    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.lineWidth = brushRadius * 2;
    if (brushMode === 'reveal') {
      ctx.globalCompositeOperation = 'destination-out';
      ctx.strokeStyle = 'rgba(0,0,0,1)';
    } else {
      ctx.globalCompositeOperation = 'source-over';
      ctx.strokeStyle = '#07090d';
    }
    ctx.beginPath();
    ctx.moveTo(from.x, from.y);
    ctx.lineTo(to.x, to.y);
    ctx.stroke();
    ctx.restore();
  }

  if (!enabled) return null;

  return (
    <canvas
      ref={canvasRef}
      width={width}
      height={height}
      onPointerDown={(e) => {
        if (!interactive) return;
        e.stopPropagation();
        e.currentTarget.setPointerCapture(e.pointerId);
        drawingRef.current = true;
        const pt = getPoint(e);
        lastPosRef.current = pt;
        paintStroke(pt, { x: pt.x + 0.1, y: pt.y + 0.1 });
      }}
      onPointerMove={(e) => {
        if (!interactive || !drawingRef.current || !lastPosRef.current) return;
        e.stopPropagation();
        const pt = getPoint(e);
        paintStroke(lastPosRef.current, pt);
        lastPosRef.current = pt;
      }}
      onPointerUp={(e) => {
        if (!interactive || !drawingRef.current) return;
        e.stopPropagation();
        drawingRef.current = false;
        lastPosRef.current = null;
        commitCanvas();
      }}
      style={{
        opacity: isPlayerView ? 1 : 0.62,
        pointerEvents: interactive ? 'auto' : 'none',
        cursor: interactive ? 'crosshair' : 'default',
      }}
      className="absolute inset-0 w-full h-full z-20 touch-none"
    />
  );
});
