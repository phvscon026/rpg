import { useEffect, useRef, useState } from 'react';
import {
  Check,
  ImagePlus,
  Loader2,
  Move,
  RotateCcw,
  X,
  ZoomIn,
} from 'lucide-react';
import { db, saveBlob } from '../../db/database';
import { postTableMessage } from '../../lib/broadcast';
import { broadcastToTable } from '../../services/supabase/realtime';
import { deleteAssets, uploadAsset } from '../../services/supabase/storage';
import { upsertCharacterRemote, upsertMapRemote } from '../../services/supabase/sync';
import { useSessionStore } from '../../stores/useSessionStore';
import { assetUrl } from '../../utils/api';
import type { Character, TokenSize } from '../../types';

interface TokenCreatorModalProps {
  open: boolean;
  onClose: () => void;
  character: Character | null;
  onSaved: (updated: Character) => void;
}

const BORDER_COLORS = [
  '#E0007A',
  '#B58900',
  '#C99A3E',
  '#2E9E5B',
  '#2563EB',
  '#B83E3A',
  '#111111',
  '#F1ECE1',
];

const TOKEN_SIZES: { id: TokenSize; label: string; grid: string }[] = [
  { id: 'tiny', label: 'Miúdo', grid: '1x1' },
  { id: 'small', label: 'Pequeno', grid: '1x1' },
  { id: 'medium', label: 'Médio', grid: '1x1' },
  { id: 'large', label: 'Grande', grid: '2x2' },
  { id: 'huge', label: 'Enorme', grid: '3x3' },
  { id: 'gargantuan', label: 'Imenso', grid: '4x4' },
];

export function TokenCreatorModal({
  open,
  onClose,
  character,
  onSaved,
}: TokenCreatorModalProps) {
  const previewCanvasRef = useRef<HTMLCanvasElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const imageObjRef = useRef<HTMLImageElement | null>(null);
  const dragRef = useRef<{ startX: number; startY: number; origX: number; origY: number } | null>(
    null,
  );

  const [imageLoaded, setImageLoaded] = useState(false);
  const [zoom, setZoom] = useState(1);
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  const [borderColor, setBorderColor] = useState('#E0007A');
  const [borderWidth, setBorderWidth] = useState(14);
  const [innerRing, setInnerRing] = useState(true);
  const [tokenSize, setTokenSize] = useState<TokenSize>('medium');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open || !character) return;
    setBorderColor(character.avatarColor || '#E0007A');
    setTokenSize(character.tokenSize ?? 'medium');
    setZoom(1);
    setOffset({ x: 0, y: 0 });
    setError(null);
    imageObjRef.current = null;
    setImageLoaded(false);

    // Carrega imagem existente do token/avatar se houver
    let revokeUrl: string | null = null;
    const blobId = character.tokenBlobId ?? character.avatarBlobId;
    if (blobId) {
      db.blobs.get(blobId).then((rec) => {
        if (!rec?.data) return;
        const url = URL.createObjectURL(rec.data);
        revokeUrl = url;
        const img = new Image();
        img.onload = () => {
          imageObjRef.current = img;
          setImageLoaded(true);
        };
        img.src = url;
      });
    } else if (character.tokenUrl || character.avatarUrl) {
      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.onload = () => {
        imageObjRef.current = img;
        setImageLoaded(true);
      };
      img.src = assetUrl(character.tokenUrl || character.avatarUrl);
    }

    return () => {
      if (revokeUrl) URL.revokeObjectURL(revokeUrl);
    };
  }, [open, character?.id]);

  function drawTokenToCanvas(canvas: HTMLCanvasElement, sizePx: number) {
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    canvas.width = sizePx;
    canvas.height = sizePx;
    ctx.clearRect(0, 0, sizePx, sizePx);

    const scaleRatio = sizePx / 280;
    const cx = sizePx / 2;
    const cy = sizePx / 2;
    const bw = Math.round(borderWidth * scaleRatio);
    const outerRadius = sizePx / 2 - 2;
    const clipRadius = Math.max(10, outerRadius - bw);

    // Fundo circular interno
    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, cy, clipRadius, 0, Math.PI * 2);
    ctx.closePath();
    ctx.fillStyle = '#1C1C1F';
    ctx.fill();
    ctx.clip();

    const img = imageObjRef.current;
    if (img && img.naturalWidth > 0 && img.naturalHeight > 0) {
      const baseScale = Math.max(
        (clipRadius * 2) / img.naturalWidth,
        (clipRadius * 2) / img.naturalHeight,
      );
      const drawW = img.naturalWidth * baseScale * zoom;
      const drawH = img.naturalHeight * baseScale * zoom;
      const dx = cx - drawW / 2 + offset.x * scaleRatio;
      const dy = cy - drawH / 2 + offset.y * scaleRatio;
      ctx.drawImage(img, dx, dy, drawW, drawH);
    } else if (character) {
      ctx.fillStyle = '#F1ECE1';
      ctx.font = `700 ${Math.round(sizePx * 0.28)}px "Plus Jakarta Sans", sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(character.name.slice(0, 2).toUpperCase(), cx, cy);
    }
    ctx.restore();

    // Borda sólida externa
    ctx.beginPath();
    ctx.arc(cx, cy, outerRadius - bw / 2, 0, Math.PI * 2);
    ctx.lineWidth = bw;
    ctx.strokeStyle = borderColor;
    ctx.stroke();

    // Anel interno discreto opcional
    if (innerRing) {
      ctx.beginPath();
      ctx.arc(cx, cy, clipRadius + Math.max(1, scaleRatio * 1.5), 0, Math.PI * 2);
      ctx.lineWidth = Math.max(1.5, scaleRatio * 2);
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.45)';
      ctx.stroke();
    }
  }

  useEffect(() => {
    if (!open || !previewCanvasRef.current) return;
    drawTokenToCanvas(previewCanvasRef.current, 280);
  }, [open, imageLoaded, zoom, offset, borderColor, borderWidth, innerRing, character?.name]);

  if (!open || !character) return null;

  function handleFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      imageObjRef.current = img;
      setZoom(1);
      setOffset({ x: 0, y: 0 });
      setImageLoaded((v) => !v);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      setError('Não foi possível carregar esta imagem.');
    };
    img.src = url;
    e.target.value = '';
  }

  async function handleSaveToken() {
    if (!character || saving) return;
    setSaving(true);
    setError(null);
    try {
      const exportCanvas = document.createElement('canvas');
      drawTokenToCanvas(exportCanvas, 512);

      const pngBlob = await new Promise<Blob | null>((resolve) =>
        exportCanvas.toBlob((b) => resolve(b), 'image/png'),
      );
      if (!pngBlob) throw new Error('Falha ao gerar imagem PNG do token.');

      // 1. Salva Blob físico no IndexedDB (funciona 100% offline)
      const tokenBlobId = `token-${character.id}`;
      await saveBlob(pngBlob, tokenBlobId);

      // 2. Envia PNG físico para Supabase Storage (`tokens/`, zero Base64 no banco)
      let tokenUrl = character.tokenUrl;
      let tokenPath: string | undefined;
      try {
        const uploaded = await uploadAsset('tokens', pngBlob, `token-${character.id}.png`);
        if (uploaded) {
          if (character.tokenUrl && character.tokenUrl !== uploaded.url) {
            await deleteAssets([character.tokenUrl]);
          }
          tokenUrl = uploaded.url;
          tokenPath = uploaded.path;
        }
      } catch {
        // Offline — segue normalmente com IndexedDB
      }

      const updated: Character = {
        ...character,
        tokenBlobId,
        tokenUrl,
        tokenSize,
        avatarColor: borderColor,
        updatedAt: Date.now(),
      };
      await db.characters.put(updated);
      await upsertCharacterRemote({
        campaignId: updated.campaignId,
        character: updated,
        storagePaths: tokenPath ? { tokenPath } : undefined,
      }).catch(() => {});

      // 3. Atualiza automaticamente tokens desse personagem já posicionados nos mapas da campanha
      const roomCode = useSessionStore.getState().roomCode;
      const campMaps = await db.maps.where('campaignId').equals(character.campaignId).toArray();
      for (const m of campMaps) {
        if (!m.tokens.some((t) => t.sourceId === character.id)) continue;
        const updatedMap = {
          ...m,
          tokens: m.tokens.map((t) =>
            t.sourceId === character.id
              ? {
                  ...t,
                  label: updated.name.split(' ')[0],
                  size: tokenSize,
                  borderColor,
                  avatarBlobId: tokenBlobId,
                  imageUrl: tokenUrl,
                }
              : t,
          ),
          updatedAt: Date.now(),
        };
        await db.maps.put(updatedMap);
        postTableMessage({ type: 'MAP_STATE', map: updatedMap });
        void upsertMapRemote(updatedMap);
        if (roomCode) {
          void broadcastToTable(roomCode, 'map:updated', {
            campaignId: character.campaignId,
            map: updatedMap,
          });
        }
      }

      onSaved(updated);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao salvar token.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4"
      onClick={saving ? undefined : onClose}
    >
      <div
        className="w-full max-w-2xl rounded-lg bg-[#FFFFFF] border border-[#EAEAEA] text-[#111111] shadow-xl overflow-hidden max-h-[90dvh] flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-6 py-4 border-b border-[#EAEAEA] flex items-center justify-between gap-3">
          <div>
            <h2 className="text-lg font-extrabold text-[#111111]">
              Token do Mapa — {character.name}
            </h2>
            <p className="text-xs text-[#767676]">
              Recorte circular, borda sólida e tamanho no grid D&amp;D 5e integrados ao Mapa Tático.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={saving}
            aria-label="Fechar criador de token"
            className="p-1.5 rounded-md text-[#767676] hover:text-[#111111] hover:bg-[#F5F5F5] cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Corpo */}
        <div className="p-6 overflow-y-auto grid grid-cols-1 md:grid-cols-[296px_1fr] gap-6 items-start">
          {/* Esquerda: Editor Canvas Interativo */}
          <div className="flex flex-col items-center gap-3">
            <div
              className="relative w-[280px] h-[280px] rounded-lg border border-[#D8D8D8] bg-[#181613] flex items-center justify-center overflow-hidden select-none touch-none cursor-grab active:cursor-grabbing"
              style={{
                backgroundImage:
                  'linear-gradient(to right, rgba(255,255,255,0.08) 1px, transparent 1px), linear-gradient(to bottom, rgba(255,255,255,0.08) 1px, transparent 1px)',
                backgroundSize: '40px 40px',
              }}
              onPointerDown={(e) => {
                e.currentTarget.setPointerCapture(e.pointerId);
                dragRef.current = {
                  startX: e.clientX,
                  startY: e.clientY,
                  origX: offset.x,
                  origY: offset.y,
                };
              }}
              onPointerMove={(e) => {
                if (!dragRef.current) return;
                setOffset({
                  x: dragRef.current.origX + (e.clientX - dragRef.current.startX),
                  y: dragRef.current.origY + (e.clientY - dragRef.current.startY),
                });
              }}
              onPointerUp={() => {
                dragRef.current = null;
              }}
            >
              <canvas ref={previewCanvasRef} className="w-[280px] h-[280px]" />
              <span className="absolute bottom-2 px-2 py-0.5 rounded bg-[#11100E] border border-[#423C34] text-[10px] font-bold text-[#F1ECE1] pointer-events-none">
                {character.name.split(' ')[0]}
              </span>
            </div>

            <div className="w-full flex items-center justify-between gap-2">
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="flex-1 h-9 px-3 rounded-md bg-[#E0007A] hover:bg-[#C4006B] text-[#FFFFFF] text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
              >
                <ImagePlus className="w-4 h-4" />
                Subir Imagem (PNG/JPG/WebP)
              </button>
              <button
                type="button"
                onClick={() => {
                  setZoom(1);
                  setOffset({ x: 0, y: 0 });
                }}
                title="Centralizar imagem"
                className="h-9 w-9 rounded-md border border-[#C4C4C4] bg-[#FFFFFF] hover:bg-[#F5F5F5] text-[#333333] flex items-center justify-center cursor-pointer"
              >
                <RotateCcw className="w-4 h-4" />
              </button>
            </div>
            <input
              ref={fileInputRef}
              type="file"
              accept="image/png,image/jpeg,image/webp"
              className="hidden"
              onChange={handleFileChange}
            />
            <p className="text-[11px] text-[#767676] inline-flex items-center gap-1">
              <Move className="w-3 h-3" /> Arraste a imagem no círculo para enquadrar
            </p>
          </div>

          {/* Direita: Controles de Zoom, Borda e Tamanho no Grid */}
          <div className="space-y-4">
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-xs font-bold text-[#333333]">
                <span className="inline-flex items-center gap-1">
                  <ZoomIn className="w-3.5 h-3.5 text-[#E0007A]" /> Zoom da Imagem
                </span>
                <span className="tabular-stat">{Math.round(zoom * 100)}%</span>
              </div>
              <input
                type="range"
                min={0.5}
                max={3}
                step={0.05}
                value={zoom}
                onChange={(e) => setZoom(Number(e.target.value))}
                className="w-full accent-[#E0007A]"
              />
            </div>

            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-xs font-bold text-[#333333]">
                <span>Cor da Borda</span>
                <input
                  type="color"
                  value={borderColor}
                  onChange={(e) => setBorderColor(e.target.value)}
                  aria-label="Escolher cor personalizada da borda"
                  className="w-6 h-6 rounded border border-[#C4C4C4] cursor-pointer"
                />
              </div>
              <div className="flex flex-wrap gap-2">
                {BORDER_COLORS.map((c) => (
                  <button
                    key={c}
                    type="button"
                    onClick={() => setBorderColor(c)}
                    className={`w-7 h-7 rounded-full border-2 cursor-pointer transition-transform ${
                      borderColor.toLowerCase() === c.toLowerCase()
                        ? 'scale-110 ring-2 ring-[#E0007A] border-[#FFFFFF]'
                        : 'border-[#D8D8D8]'
                    }`}
                    style={{ backgroundColor: c }}
                  />
                ))}
              </div>
            </div>

            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-xs font-bold text-[#333333]">
                <span>Espessura da Borda</span>
                <span className="tabular-stat">{borderWidth}px</span>
              </div>
              <input
                type="range"
                min={4}
                max={24}
                step={1}
                value={borderWidth}
                onChange={(e) => setBorderWidth(Number(e.target.value))}
                className="w-full accent-[#E0007A]"
              />
              <label className="flex items-center gap-2 text-xs text-[#333333] pt-1 cursor-pointer">
                <input
                  type="checkbox"
                  checked={innerRing}
                  onChange={(e) => setInnerRing(e.target.checked)}
                  className="accent-[#E0007A]"
                />
                <span>Exibir anel interno discreto</span>
              </label>
            </div>

            <div className="space-y-1.5 pt-2 border-t border-[#EAEAEA]">
              <span className="text-xs font-bold text-[#333333] block">
                Tamanho no Grid (D&amp;D 5e)
              </span>
              <div className="grid grid-cols-3 gap-1.5">
                {TOKEN_SIZES.map((sz) => (
                  <button
                    key={sz.id}
                    type="button"
                    onClick={() => setTokenSize(sz.id)}
                    className={`py-2 px-2 rounded-md border text-xs font-semibold cursor-pointer transition-colors ${
                      tokenSize === sz.id
                        ? 'bg-[#FDF5F9] border-[#E0007A] text-[#9B0059]'
                        : 'bg-[#FFFFFF] border-[#D8D8D8] text-[#333333] hover:border-[#9B0059]'
                    }`}
                  >
                    <div>{sz.label}</div>
                    <div className="text-[10px] text-[#767676] tabular-stat">{sz.grid}</div>
                  </button>
                ))}
              </div>
            </div>

            {error && (
              <div className="p-2.5 rounded-md bg-[#FDF2F2] border border-[#D93025] text-xs text-[#9B1C1C]">
                {error}
              </div>
            )}
          </div>
        </div>

        {/* Rodapé */}
        <div className="px-6 py-3.5 border-t border-[#EAEAEA] bg-[#FAFAFA] flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            disabled={saving}
            className="h-9 px-4 rounded-md border border-[#C4C4C4] bg-[#FFFFFF] hover:bg-[#F5F5F5] text-xs font-semibold text-[#333333] cursor-pointer"
          >
            Cancelar
          </button>
          <button
            type="button"
            disabled={saving}
            onClick={() => void handleSaveToken()}
            className="h-9 px-4 rounded-md bg-[#E0007A] hover:bg-[#C4006B] text-[#FFFFFF] text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
          >
            {saving ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <Check className="w-4 h-4" />
            )}
            <span>{saving ? 'Salvando Token...' : 'Salvar Token no Mapa'}</span>
          </button>
        </div>
      </div>
    </div>
  );
}

