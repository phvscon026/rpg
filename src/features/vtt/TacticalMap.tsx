import { useCallback, useEffect, useRef, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import {
  CloudFog,
  Eraser,
  Eye,
  EyeOff,
  Grid,
  Hand,
  ImagePlus,
  Monitor,
  Paintbrush,
  Plus,
  Ruler,
  Trash2,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { Badge, Button, Card, Input, Modal } from '../../components/ui';
import { db, saveBlob } from '../../db/database';
import { createTableChannel, postTableMessage } from '../../lib/broadcast';
import { ALL_CONDITIONS } from '../../lib/dnd5e';
import { useBlobUrl } from '../../lib/useBlobUrl';
import { useCombatStore } from '../../stores/useCombatStore';
import type { ConditionName, MapToken, TacticalMapData, TokenSize } from '../../types';
import { FogCanvas, type FogBrushMode, type FogCanvasHandle } from './FogCanvas';
import { TokenLayer } from './TokenLayer';

interface TacticalMapProps {
  campaignId: string;
}

type ToolMode = 'select' | 'ruler' | 'fog-reveal' | 'fog-hide';

const TOKEN_COLORS = ['#C99A3E', '#4C738F', '#4B8A65', '#B83E3A', '#BD6D38', '#8C6D8A', '#A69D8F'];

export function TacticalMap({ campaignId }: TacticalMapProps) {
  const maps = useLiveQuery(
    () => db.maps.where('campaignId').equals(campaignId).reverse().sortBy('updatedAt'),
    [campaignId],
  );
  const characters = useLiveQuery(
    () => db.characters.where('campaignId').equals(campaignId).toArray(),
    [campaignId],
  );
  const monsters = useLiveQuery(
    () => db.monsters.where('campaignId').equals(campaignId).sortBy('name'),
    [campaignId],
  );
  const combatSession = useCombatStore((s) => s.session);

  const [activeMapId, setActiveMapId] = useState<string | null>(null);
  const activeMap = maps?.find((m) => m.id === activeMapId) ?? maps?.[0] ?? null;

  const mapImageUrl = useBlobUrl(activeMap?.imageBlobId);

  const [tool, setTool] = useState<ToolMode>('select');
  const [scale, setScale] = useState(0.75);
  const [pan, setPan] = useState({ x: 40, y: 30 });
  const [brushRadius, setBrushRadius] = useState(55);
  const [selectedTokenId, setSelectedTokenId] = useState<string | null>(null);
  const [showInitiativeOnTv, setShowInitiativeOnTv] = useState(true);
  const [addTokenOpen, setAddTokenOpen] = useState(false);
  const [customTokenLabel, setCustomTokenLabel] = useState('');
  const [customTokenColor, setCustomTokenColor] = useState('#4C738F');
  const [customTokenSize, setCustomTokenSize] = useState<TokenSize>('medium');

  const [ruler, setRuler] = useState<{
    start: { x: number; y: number };
    end: { x: number; y: number };
  } | null>(null);

  const panDragRef = useRef<{
    startClientX: number;
    startClientY: number;
    origX: number;
    origY: number;
  } | null>(null);
  const fogRef = useRef<FogCanvasHandle>(null);
  const mapUploadRef = useRef<HTMLInputElement>(null);
  const viewportRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!activeMapId && maps && maps.length > 0) {
      setActiveMapId(maps[0].id);
    }
  }, [maps, activeMapId]);

  const broadcastMap = useCallback(
    (map: TacticalMapData, fogDataUrl?: string | null) => {
      postTableMessage({
        type: 'MAP_STATE',
        map,
        fogDataUrl: fogDataUrl ?? (map.fogEnabled ? fogRef.current?.exportDataUrl() : null),
        showInitiativeBar: showInitiativeOnTv,
      });
    },
    [showInitiativeOnTv],
  );

  useEffect(() => {
    const ch = createTableChannel();
    if (!ch) return;
    ch.onmessage = (event) => {
      if (event.data?.type === 'REQUEST_SYNC') {
        if (activeMap) broadcastMap(activeMap);
        if (combatSession) {
          postTableMessage({ type: 'COMBAT_STATE', combat: combatSession });
        }
      }
    };
    return () => ch.close();
  }, [activeMap, broadcastMap, combatSession]);

  useEffect(() => {
    if (activeMap) {
      broadcastMap(activeMap);
    }
  }, [showInitiativeOnTv]);

  async function patchMap(patch: Partial<TacticalMapData>, fogDataUrl?: string | null) {
    if (!activeMap) return;
    const updated: TacticalMapData = {
      ...activeMap,
      ...patch,
      updatedAt: Date.now(),
    };
    await db.maps.put(updated);
    broadcastMap(updated, fogDataUrl);
  }

  async function handleUploadMap(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    const blobId = await saveBlob(file);
    const url = URL.createObjectURL(file);
    const dims = await new Promise<{ w: number; h: number }>((resolve) => {
      const img = new Image();
      img.onload = () => resolve({ w: img.naturalWidth || 1600, h: img.naturalHeight || 1000 });
      img.onerror = () => resolve({ w: 1600, h: 1000 });
      img.src = url;
    });
    URL.revokeObjectURL(url);

    const newMap: TacticalMapData = {
      id: `map-${crypto.randomUUID().slice(0, 8)}`,
      campaignId,
      name: file.name.replace(/\.[^.]+$/, ''),
      imageBlobId: blobId,
      width: dims.w,
      height: dims.h,
      gridEnabled: true,
      gridSize: 64,
      gridOpacity: 0.3,
      gridColor: '#A69D8F',
      fogEnabled: false,
      tokens: [],
      updatedAt: Date.now(),
    };
    await db.maps.add(newMap);
    setActiveMapId(newMap.id);
    setScale(0.65);
    setPan({ x: 30, y: 20 });
    broadcastMap(newMap, null);
    e.target.value = '';
  }

  function handleMoveToken(id: string, x: number, y: number) {
    if (!activeMap) return;
    const nextTokens = activeMap.tokens.map((t) => (t.id === id ? { ...t, x, y } : t));
    void patchMap({ tokens: nextTokens });
  }

  function updateSelectedToken(patch: Partial<MapToken>) {
    if (!activeMap || !selectedTokenId) return;
    const nextTokens = activeMap.tokens.map((t) =>
      t.id === selectedTokenId ? { ...t, ...patch } : t,
    );
    void patchMap({ tokens: nextTokens });
  }

  function removeSelectedToken() {
    if (!activeMap || !selectedTokenId) return;
    const nextTokens = activeMap.tokens.filter((t) => t.id !== selectedTokenId);
    setSelectedTokenId(null);
    void patchMap({ tokens: nextTokens });
  }

  async function addToken(token: Omit<MapToken, 'id' | 'x' | 'y'>) {
    if (!activeMap) return;
    const created: MapToken = {
      ...token,
      id: `tok-${crypto.randomUUID().slice(0, 8)}`,
      x: Math.round(activeMap.width / 2),
      y: Math.round(activeMap.height / 2),
    };
    await patchMap({ tokens: [...activeMap.tokens, created] });
    setSelectedTokenId(created.id);
    setAddTokenOpen(false);
  }

  async function handleFogCommit(blob: Blob, dataUrl: string) {
    if (!activeMap) return;
    const blobId = activeMap.fogMaskBlobId ?? `fog-${activeMap.id}`;
    await saveBlob(blob, blobId);
    await patchMap({ fogMaskBlobId: blobId }, dataUrl);
  }

  function getMapCoordsFromPointer(e: React.PointerEvent<HTMLDivElement>) {
    const rect = viewportRef.current?.getBoundingClientRect();
    if (!rect) return { x: 0, y: 0 };
    return {
      x: (e.clientX - rect.left - pan.x) / scale,
      y: (e.clientY - rect.top - pan.y) / scale,
    };
  }

  function handleViewportPointerDown(e: React.PointerEvent<HTMLDivElement>) {
    if (tool === 'ruler') {
      e.currentTarget.setPointerCapture(e.pointerId);
      const pt = getMapCoordsFromPointer(e);
      setRuler({ start: pt, end: pt });
      return;
    }
    if (tool === 'select') {
      setSelectedTokenId(null);
      e.currentTarget.setPointerCapture(e.pointerId);
      panDragRef.current = {
        startClientX: e.clientX,
        startClientY: e.clientY,
        origX: pan.x,
        origY: pan.y,
      };
    }
  }

  function handleViewportPointerMove(e: React.PointerEvent<HTMLDivElement>) {
    if (tool === 'ruler' && ruler) {
      const pt = getMapCoordsFromPointer(e);
      setRuler((prev) => (prev ? { ...prev, end: pt } : null));
      return;
    }
    if (panDragRef.current) {
      setPan({
        x: panDragRef.current.origX + (e.clientX - panDragRef.current.startClientX),
        y: panDragRef.current.origY + (e.clientY - panDragRef.current.startClientY),
      });
    }
  }

  function handleViewportPointerUp() {
    panDragRef.current = null;
    if (tool === 'ruler') {
      setRuler(null);
    }
  }

  function handleWheel(e: React.WheelEvent<HTMLDivElement>) {
    e.preventDefault();
    const factor = e.deltaY < 0 ? 1.1 : 0.9;
    setScale((prev) => Math.max(0.25, Math.min(2.5, Number((prev * factor).toFixed(2)))));
  }

  const selectedToken = activeMap?.tokens.find((t) => t.id === selectedTokenId) ?? null;
  const activeTurnCombatant = combatSession?.active
    ? combatSession.combatants[combatSession.turnIndex] ?? null
    : null;

  const rulerStats =
    ruler && activeMap
      ? (() => {
          const dx = ruler.end.x - ruler.start.x;
          const dy = ruler.end.y - ruler.start.y;
          const px = Math.hypot(dx, dy);
          const squares = px / Math.max(10, activeMap.gridSize);
          return {
            squares: squares.toFixed(1),
            meters: (squares * 1.5).toFixed(1),
            feet: Math.round(squares * 5),
          };
        })()
      : null;

  const fogBrushMode: FogBrushMode = tool === 'fog-hide' ? 'hide' : 'reveal';
  const isFogTool = tool === 'fog-reveal' || tool === 'fog-hide';

  return (
    <div className="flex flex-col gap-3 h-[calc(100vh-132px)] min-h-[560px]">
      {/* Toolbar Superior */}
      <Card className="p-2.5 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <select
            value={activeMap?.id ?? ''}
            onChange={(e) => {
              setActiveMapId(e.target.value);
              const next = maps?.find((m) => m.id === e.target.value);
              if (next) broadcastMap(next);
            }}
            className="h-9 rounded-md bg-inset border border-strong px-2.5 text-xs font-semibold text-ink max-w-[200px]"
          >
            {(maps ?? []).map((m) => (
              <option key={m.id} value={m.id}>
                {m.name}
              </option>
            ))}
          </select>

          <Button
            variant="secondary"
            size="sm"
            icon={<ImagePlus className="w-3.5 h-3.5" />}
            onClick={() => mapUploadRef.current?.click()}
          >
            Novo Mapa
          </Button>
          <input
            ref={mapUploadRef}
            type="file"
            accept="image/*"
            className="hidden"
            onChange={handleUploadMap}
          />
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <div className="flex items-center gap-1 bg-inset p-1 rounded-md border border-subtle">
            <button
              type="button"
              onClick={() => setTool('select')}
              title="Mover mapa e arrastar tokens"
              className={`px-2.5 py-1.5 rounded text-xs font-semibold flex items-center gap-1 cursor-pointer transition-colors ${
                tool === 'select' ? 'bg-brass text-canvas' : 'text-ink-secondary hover:text-ink'
              }`}
            >
              <Hand className="w-3.5 h-3.5" /> Mover
            </button>
            <button
              type="button"
              onClick={() => setTool('ruler')}
              title="Medir distância no mapa"
              className={`px-2.5 py-1.5 rounded text-xs font-semibold flex items-center gap-1 cursor-pointer transition-colors ${
                tool === 'ruler' ? 'bg-brass text-canvas' : 'text-ink-secondary hover:text-ink'
              }`}
            >
              <Ruler className="w-3.5 h-3.5" /> Régua
            </button>
            <button
              type="button"
              onClick={() => {
                if (activeMap && !activeMap.fogEnabled) void patchMap({ fogEnabled: true });
                setTool('fog-reveal');
              }}
              title="Pincel para revelar névoa de guerra"
              className={`px-2.5 py-1.5 rounded text-xs font-semibold flex items-center gap-1 cursor-pointer transition-colors ${
                tool === 'fog-reveal'
                  ? 'bg-verdigris text-ink'
                  : 'text-ink-secondary hover:text-ink'
              }`}
            >
              <Eraser className="w-3.5 h-3.5" /> Revelar
            </button>
            <button
              type="button"
              onClick={() => {
                if (activeMap && !activeMap.fogEnabled) void patchMap({ fogEnabled: true });
                setTool('fog-hide');
              }}
              title="Pincel para ocultar com névoa de guerra"
              className={`px-2.5 py-1.5 rounded text-xs font-semibold flex items-center gap-1 cursor-pointer transition-colors ${
                tool === 'fog-hide' ? 'bg-ink text-canvas' : 'text-ink-secondary hover:text-ink'
              }`}
            >
              <Paintbrush className="w-3.5 h-3.5" /> Ocultar
            </button>
          </div>

          <Button
            variant="primary"
            size="sm"
            icon={<Plus className="w-3.5 h-3.5" />}
            onClick={() => setAddTokenOpen(true)}
          >
            Token
          </Button>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs">
          {activeMap && (
            <>
              <button
                type="button"
                onClick={() => patchMap({ gridEnabled: !activeMap.gridEnabled })}
                className={`h-8 px-2.5 rounded-md border flex items-center gap-1 font-semibold cursor-pointer transition-colors ${
                  activeMap.gridEnabled
                    ? 'bg-brass-soft border-brass text-brass'
                    : 'bg-inset border-subtle text-ink-secondary'
                }`}
              >
                <Grid className="w-3.5 h-3.5" /> Grade
              </button>

              <button
                type="button"
                onClick={() => patchMap({ fogEnabled: !activeMap.fogEnabled })}
                className={`h-8 px-2.5 rounded-md border flex items-center gap-1 font-semibold cursor-pointer transition-colors ${
                  activeMap.fogEnabled
                    ? 'bg-mineral-soft border-mineral text-[#8FB7D4]'
                    : 'bg-inset border-subtle text-ink-secondary'
                }`}
              >
                <CloudFog className="w-3.5 h-3.5" /> Névoa
              </button>
            </>
          )}

          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => setScale((s) => Math.max(0.25, Number((s - 0.1).toFixed(2))))}
              className="w-8 h-8 rounded-md bg-elevated hover:bg-[#2C2823] border border-strong flex items-center justify-center text-ink cursor-pointer"
            >
              <ZoomOut className="w-3.5 h-3.5" />
            </button>
            <span className="w-11 text-center font-bold text-ink-secondary tabular-stat">
              {Math.round(scale * 100)}%
            </span>
            <button
              type="button"
              onClick={() => setScale((s) => Math.min(2.5, Number((s + 0.1).toFixed(2))))}
              className="w-8 h-8 rounded-md bg-elevated hover:bg-[#2C2823] border border-strong flex items-center justify-center text-ink cursor-pointer"
            >
              <ZoomIn className="w-3.5 h-3.5" />
            </button>
          </div>

          <Button
            variant="secondary"
            size="sm"
            icon={<Monitor className="w-3.5 h-3.5 text-brass" />}
            onClick={() => window.open('/mesa', 'mesaviva-tela-da-mesa', 'noopener,noreferrer')}
          >
            Projetar /mesa
          </Button>
        </div>
      </Card>

      {/* Sub-barra contextual */}
      {activeMap && (
        <div className="flex flex-wrap items-center justify-between gap-3 px-3 py-2 rounded-md bg-surface border border-subtle text-xs text-ink-secondary">
          <div className="flex flex-wrap items-center gap-4">
            {activeMap.gridEnabled && (
              <>
                <label className="flex items-center gap-2">
                  <span>Grade:</span>
                  <input
                    type="range"
                    min={28}
                    max={140}
                    value={activeMap.gridSize}
                    onChange={(e) => patchMap({ gridSize: Number(e.target.value) })}
                    className="w-20 accent-brass"
                  />
                  <span className="tabular-stat w-10 text-ink">{activeMap.gridSize}px</span>
                </label>
                <label className="flex items-center gap-2">
                  <span>Opacidade:</span>
                  <input
                    type="range"
                    min={0.05}
                    max={0.85}
                    step={0.05}
                    value={activeMap.gridOpacity}
                    onChange={(e) => patchMap({ gridOpacity: Number(e.target.value) })}
                    className="w-20 accent-brass"
                  />
                </label>
              </>
            )}

            {activeMap.fogEnabled && (
              <>
                <label className="flex items-center gap-2">
                  <span>Pincel Névoa:</span>
                  <input
                    type="range"
                    min={20}
                    max={180}
                    value={brushRadius}
                    onChange={(e) => setBrushRadius(Number(e.target.value))}
                    className="w-24 accent-mineral"
                  />
                </label>
                <Button variant="ghost" size="sm" onClick={() => fogRef.current?.fillAll()}>
                  Cobrir Tudo
                </Button>
                <Button variant="ghost" size="sm" onClick={() => fogRef.current?.clearAll()}>
                  Revelar Tudo
                </Button>
              </>
            )}
          </div>

          <label className="flex items-center gap-2 cursor-pointer text-ink">
            <input
              type="checkbox"
              checked={showInitiativeOnTv}
              onChange={(e) => setShowInitiativeOnTv(e.target.checked)}
              className="accent-brass"
            />
            <span>Mostrar Iniciativa na TV (/mesa)</span>
          </label>
        </div>
      )}

      {/* Área Principal do Mapa + Inspetor de Token */}
      <div className="flex-1 grid grid-cols-1 xl:grid-cols-[1fr_270px] gap-3 min-h-0">
        <div
          ref={viewportRef}
          onWheel={handleWheel}
          onPointerDown={handleViewportPointerDown}
          onPointerMove={handleViewportPointerMove}
          onPointerUp={handleViewportPointerUp}
          className={`relative flex-1 rounded-lg overflow-hidden bg-canvas border border-strong select-none touch-none ${
            tool === 'ruler' ? 'cursor-crosshair' : 'cursor-grab active:cursor-grabbing'
          }`}
        >
          {activeMap && (
            <div
              style={{
                width: activeMap.width,
                height: activeMap.height,
                transform: `translate(${pan.x}px, ${pan.y}px) scale(${scale})`,
                transformOrigin: '0 0',
              }}
              className="relative bg-inset border border-strong"
            >
              {/* Imagem do Mapa ou Fundo Tático Sólido (zero gradientes) */}
              {mapImageUrl ? (
                <img
                  src={mapImageUrl}
                  alt={activeMap.name}
                  draggable={false}
                  className="absolute inset-0 w-full h-full object-cover pointer-events-none"
                />
              ) : (
                <div className="absolute inset-0 pointer-events-none bg-[#181613]" />
              )}

              {/* Sobreposição de Grade Vetorial SVG */}
              {activeMap.gridEnabled && (
                <svg
                  className="absolute inset-0 w-full h-full pointer-events-none"
                  style={{ opacity: activeMap.gridOpacity }}
                >
                  <defs>
                    <pattern
                      id={`vtt-grid-${activeMap.id}`}
                      width={activeMap.gridSize}
                      height={activeMap.gridSize}
                      patternUnits="userSpaceOnUse"
                    >
                      <path
                        d={`M ${activeMap.gridSize} 0 L 0 0 0 ${activeMap.gridSize}`}
                        fill="none"
                        stroke={activeMap.gridColor || '#A69D8F'}
                        strokeWidth="1"
                      />
                    </pattern>
                  </defs>
                  <rect width="100%" height="100%" fill={`url(#vtt-grid-${activeMap.id})`} />
                </svg>
              )}

              {/* Camada de Tokens */}
              <TokenLayer
                tokens={activeMap.tokens}
                gridSize={activeMap.gridSize}
                scale={scale}
                selectedTokenId={selectedTokenId}
                activeTurnSourceId={activeTurnCombatant?.sourceId ?? null}
                activeTurnName={activeTurnCombatant?.name ?? null}
                interactive={tool === 'select'}
                onSelectToken={setSelectedTokenId}
                onMoveToken={handleMoveToken}
              />

              {/* Camada de Névoa de Guerra */}
              <FogCanvas
                ref={fogRef}
                width={activeMap.width}
                height={activeMap.height}
                enabled={activeMap.fogEnabled}
                fogMaskBlobId={activeMap.fogMaskBlobId}
                interactive={isFogTool}
                brushMode={fogBrushMode}
                brushRadius={brushRadius}
                scale={scale}
                onFogCommit={handleFogCommit}
              />

              {/* Régua de Distância */}
              {ruler && rulerStats && (
                <svg className="absolute inset-0 w-full h-full z-30 pointer-events-none">
                  <line
                    x1={ruler.start.x}
                    y1={ruler.start.y}
                    x2={ruler.end.x}
                    y2={ruler.end.y}
                    stroke="#C99A3E"
                    strokeWidth={3 / scale}
                    strokeDasharray={`${8 / scale} ${6 / scale}`}
                  />
                  <circle cx={ruler.start.x} cy={ruler.start.y} r={5 / scale} fill="#C99A3E" />
                  <circle cx={ruler.end.x} cy={ruler.end.y} r={5 / scale} fill="#C99A3E" />
                </svg>
              )}
            </div>
          )}

          {rulerStats && (
            <div className="absolute top-3 left-1/2 -translate-x-1/2 z-40 px-4 py-2 rounded-md bg-canvas border border-brass text-xs font-bold text-brass tabular-stat pointer-events-none">
              {rulerStats.meters} m • {rulerStats.feet} pés ({rulerStats.squares} quad.)
            </div>
          )}
        </div>

        {/* Painel de Token Selecionado */}
        <Card className="p-3.5 flex flex-col gap-3 overflow-y-auto">
          <div className="flex items-center justify-between border-b border-subtle pb-2">
            <span className="text-[11px] font-bold uppercase tracking-widest text-ink-secondary">
              {selectedToken ? 'Token Selecionado' : 'Tokens no Mapa'}
            </span>
            <Badge variant="neutral" className="tabular-stat">
              {activeMap?.tokens.length ?? 0}
            </Badge>
          </div>

          {selectedToken ? (
            <div className="space-y-3">
              <Input
                label="Rótulo"
                value={selectedToken.label}
                onChange={(e) => updateSelectedToken({ label: e.target.value })}
              />

              <div className="space-y-1.5">
                <label className="text-xs font-semibold text-ink-secondary">Tamanho</label>
                <div className="grid grid-cols-2 gap-1.5">
                  {(
                    [
                      { id: 'small', label: 'Pequeno' },
                      { id: 'medium', label: 'Médio' },
                      { id: 'large', label: 'Grande' },
                      { id: 'huge', label: 'Enorme' },
                      { id: 'gargantuan', label: 'Imenso' },
                    ] as { id: TokenSize; label: string }[]
                  ).map((sz) => (
                    <button
                      key={sz.id}
                      type="button"
                      onClick={() => updateSelectedToken({ size: sz.id })}
                      className={`py-1.5 rounded-md text-xs font-semibold border cursor-pointer transition-colors ${
                        selectedToken.size === sz.id
                          ? 'bg-brass-soft border-brass text-brass'
                          : 'bg-inset border-subtle text-ink-secondary hover:text-ink'
                      }`}
                    >
                      {sz.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="space-y-1.5">
                <span className="text-xs font-semibold text-ink-secondary">Cor da Borda</span>
                <div className="flex flex-wrap gap-2">
                  {TOKEN_COLORS.map((c) => (
                    <button
                      key={c}
                      type="button"
                      onClick={() => updateSelectedToken({ borderColor: c })}
                      className={`w-6 h-6 rounded-md cursor-pointer ${
                        selectedToken.borderColor === c ? 'ring-2 ring-ink scale-110' : ''
                      }`}
                      style={{ backgroundColor: c }}
                    />
                  ))}
                </div>
              </div>

              <div className="flex items-center justify-between pt-1">
                <span className="text-xs text-ink-secondary">Visibilidade na TV</span>
                <Button
                  variant="secondary"
                  size="sm"
                  icon={
                    selectedToken.hidden ? (
                      <EyeOff className="w-3.5 h-3.5 text-brass" />
                    ) : (
                      <Eye className="w-3.5 h-3.5 text-[#82C9A0]" />
                    )
                  }
                  onClick={() => updateSelectedToken({ hidden: !selectedToken.hidden })}
                >
                  {selectedToken.hidden ? 'Oculto' : 'Visível'}
                </Button>
              </div>

              <div className="space-y-1.5 pt-2 border-t border-subtle">
                <span className="text-xs font-semibold text-ink-secondary">Condições</span>
                <div className="flex flex-wrap gap-1">
                  {ALL_CONDITIONS.slice(0, 10).map((cond: ConditionName) => {
                    const active = selectedToken.conditions.includes(cond);
                    return (
                      <button
                        key={cond}
                        type="button"
                        onClick={() =>
                          updateSelectedToken({
                            conditions: active
                              ? selectedToken.conditions.filter((x) => x !== cond)
                              : [...selectedToken.conditions, cond],
                          })
                        }
                        className={`px-2 py-0.5 rounded text-[10px] font-semibold border cursor-pointer ${
                          active
                            ? 'bg-mineral-soft border-mineral text-[#8FB7D4]'
                            : 'bg-inset border-subtle text-ink-secondary'
                        }`}
                      >
                        {cond}
                      </button>
                    );
                  })}
                </div>
              </div>

              <Button
                variant="danger"
                size="sm"
                fullWidth
                icon={<Trash2 className="w-3.5 h-3.5" />}
                onClick={removeSelectedToken}
              >
                Remover Token
              </Button>
            </div>
          ) : (
            <div className="space-y-1.5">
              {(activeMap?.tokens ?? []).map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setSelectedTokenId(t.id)}
                  className="w-full flex items-center justify-between px-2.5 py-2 rounded-md bg-inset border border-subtle hover:border-brass text-xs text-left cursor-pointer transition-colors"
                >
                  <span className="flex items-center gap-2 truncate">
                    <span
                      className="w-2.5 h-2.5 rounded-xs shrink-0"
                      style={{ backgroundColor: t.borderColor }}
                    />
                    <span className="font-semibold text-ink truncate">{t.label}</span>
                  </span>
                  {t.hidden && <EyeOff className="w-3.5 h-3.5 text-brass shrink-0" />}
                </button>
              ))}
              {(!activeMap || activeMap.tokens.length === 0) && (
                <p className="text-xs text-ink-muted text-center py-6">
                  Clique em "+ Token" para adicionar jogadores ou monstros ao mapa.
                </p>
              )}
            </div>
          )}
        </Card>
      </div>

      {/* Modal Adicionar Token */}
      <Modal
        open={addTokenOpen}
        onClose={() => setAddTokenOpen(false)}
        title="Adicionar Token ao Mapa"
        size="md"
      >
        <div className="space-y-4">
          {characters && characters.length > 0 && (
            <div className="space-y-2">
              <h4 className="text-[11px] font-bold uppercase tracking-widest text-brass">
                Personagens dos Jogadores
              </h4>
              <div className="flex flex-wrap gap-2">
                {characters.map((ch) => (
                  <Button
                    key={ch.id}
                    variant="secondary"
                    size="sm"
                    onClick={() =>
                      addToken({
                        label: ch.name.split(' ')[0],
                        kind: 'player',
                        sourceId: ch.id,
                        size: 'medium',
                        borderColor: ch.avatarColor,
                        avatarBlobId: ch.avatarBlobId,
                        conditions: ch.conditions,
                        hidden: false,
                      })
                    }
                  >
                    + {ch.name}
                  </Button>
                ))}
              </div>
            </div>
          )}

          {monsters && monsters.length > 0 && (
            <div className="space-y-2 pt-2 border-t border-subtle">
              <h4 className="text-[11px] font-bold uppercase tracking-widest text-[#E88A87]">
                Monstros do Bestiário
              </h4>
              <div className="flex flex-wrap gap-2">
                {monsters.map((m) => {
                  const mapSize: TokenSize =
                    m.size === 'Pequeno' || m.size === 'Miúdo'
                      ? 'small'
                      : m.size === 'Grande'
                        ? 'large'
                        : m.size === 'Enorme'
                          ? 'huge'
                          : m.size === 'Imenso'
                            ? 'gargantuan'
                            : 'medium';
                  return (
                    <Button
                      key={m.id}
                      variant="secondary"
                      size="sm"
                      onClick={() =>
                        addToken({
                          label: m.name,
                          kind: 'monster',
                          sourceId: m.id,
                          size: mapSize,
                          borderColor: m.tokenColor,
                          avatarBlobId: m.avatarBlobId,
                          conditions: [],
                          hidden: false,
                        })
                      }
                    >
                      + {m.name}
                    </Button>
                  );
                })}
              </div>
            </div>
          )}

          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (!customTokenLabel.trim()) return;
              void addToken({
                label: customTokenLabel.trim(),
                kind: 'npc',
                size: customTokenSize,
                borderColor: customTokenColor,
                conditions: [],
                hidden: false,
              });
              setCustomTokenLabel('');
            }}
            className="space-y-3 pt-3 border-t border-subtle"
          >
            <h4 className="text-[11px] font-bold uppercase tracking-widest text-ink-secondary">
              Token Personalizado (NPC / Marcador)
            </h4>
            <div className="grid grid-cols-2 gap-3">
              <Input
                label="Rótulo"
                placeholder="Ex: Guarda, Baú..."
                value={customTokenLabel}
                onChange={(e) => setCustomTokenLabel(e.target.value)}
                required
              />
              <div className="flex flex-col gap-1.5">
                <label className="text-xs font-semibold text-ink-secondary">Tamanho</label>
                <select
                  value={customTokenSize}
                  onChange={(e) => setCustomTokenSize(e.target.value as TokenSize)}
                  className="h-10 rounded-md bg-inset border border-strong px-3 text-sm text-ink"
                >
                  <option value="small">Pequeno (1x1)</option>
                  <option value="medium">Médio (1x1)</option>
                  <option value="large">Grande (2x2)</option>
                  <option value="huge">Enorme (3x3)</option>
                  <option value="gargantuan">Imenso (4x4)</option>
                </select>
              </div>
            </div>
            <div className="flex items-center justify-between">
              <div className="flex gap-2">
                {TOKEN_COLORS.map((c) => (
                  <button
                    key={c}
                    type="button"
                    onClick={() => setCustomTokenColor(c)}
                    className={`w-6 h-6 rounded-md cursor-pointer ${
                      customTokenColor === c ? 'ring-2 ring-ink scale-110' : ''
                    }`}
                    style={{ backgroundColor: c }}
                  />
                ))}
              </div>
              <Button type="submit" variant="primary" size="sm">
                Adicionar
              </Button>
            </div>
          </form>
        </div>
      </Modal>
    </div>
  );
}
