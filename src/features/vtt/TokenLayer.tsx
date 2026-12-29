import { useRef } from 'react';
import { motion } from 'framer-motion';
import { EyeOff } from 'lucide-react';
import { useBlobUrl } from '../../lib/useBlobUrl';
import type { MapToken, TokenSize } from '../../types';

const SIZE_MULTIPLIER: Record<TokenSize, number> = {
  small: 0.78,
  medium: 0.94,
  large: 1.9,
  huge: 2.85,
  gargantuan: 3.85,
};

interface SingleTokenProps {
  token: MapToken;
  gridSize: number;
  scale: number;
  selected: boolean;
  isActiveTurn: boolean;
  interactive: boolean;
  isPlayerView: boolean;
  onSelect: (id: string) => void;
  onMove: (id: string, x: number, y: number) => void;
}

function SingleToken({
  token,
  gridSize,
  scale,
  selected,
  isActiveTurn,
  interactive,
  isPlayerView,
  onSelect,
  onMove,
}: SingleTokenProps) {
  const avatarUrl = useBlobUrl(token.avatarBlobId);
  const dragRef = useRef<{
    startClientX: number;
    startClientY: number;
    origX: number;
    origY: number;
  } | null>(null);

  if (isPlayerView && token.hidden) return null;

  const diameter = Math.max(28, Math.round(gridSize * SIZE_MULTIPLIER[token.size]));

  return (
    <div
      onPointerDown={(e) => {
        if (!interactive) return;
        e.stopPropagation();
        e.currentTarget.setPointerCapture(e.pointerId);
        onSelect(token.id);
        dragRef.current = {
          startClientX: e.clientX,
          startClientY: e.clientY,
          origX: token.x,
          origY: token.y,
        };
      }}
      onPointerMove={(e) => {
        if (!interactive || !dragRef.current) return;
        e.stopPropagation();
        const dx = (e.clientX - dragRef.current.startClientX) / scale;
        const dy = (e.clientY - dragRef.current.startClientY) / scale;
        onMove(
          token.id,
          Math.round(dragRef.current.origX + dx),
          Math.round(dragRef.current.origY + dy),
        );
      }}
      onPointerUp={(e) => {
        if (!dragRef.current) return;
        e.stopPropagation();
        dragRef.current = null;
      }}
      style={{
        left: token.x,
        top: token.y,
        width: diameter,
        height: diameter,
        transform: 'translate(-50%, -50%)',
        borderColor: token.borderColor,
      }}
      className={`absolute z-10 rounded-full border-[3px] select-none touch-none flex items-center justify-center transition-transform duration-100 ${
        interactive ? 'cursor-grab active:cursor-grabbing active:scale-105' : 'pointer-events-none'
      } ${selected && !isPlayerView ? 'ring-3 ring-brass' : ''} ${
        token.hidden ? 'opacity-50 border-dashed' : ''
      }`}
    >
      {/* Anel sólido animado para o token do turno ativo */}
      {isActiveTurn && (
        <motion.span
          aria-hidden="true"
          animate={{ scale: [1, 1.14, 1], opacity: [0.95, 0.45, 0.95] }}
          transition={{ duration: 1.5, repeat: Infinity, ease: 'easeInOut' }}
          className="absolute -inset-2 rounded-full border-2 border-brass pointer-events-none"
        />
      )}

      {/* Miolo do Token */}
      <div className="w-full h-full rounded-full overflow-hidden bg-inset flex items-center justify-center">
        {avatarUrl ? (
          <img
            src={avatarUrl}
            alt={token.label}
            draggable={false}
            className="w-full h-full object-cover pointer-events-none"
          />
        ) : (
          <span
            className="font-bold text-ink leading-none pointer-events-none font-mono"
            style={{ fontSize: Math.max(11, Math.round(diameter * 0.34)) }}
          >
            {token.label.slice(0, 2).toUpperCase()}
          </span>
        )}
      </div>

      {/* Ícone de oculto (apenas visão do mestre) */}
      {token.hidden && !isPlayerView && (
        <span className="absolute -top-1.5 -right-1.5 w-5 h-5 rounded-full bg-canvas border border-brass text-brass flex items-center justify-center">
          <EyeOff className="w-3 h-3" />
        </span>
      )}

      {/* Indicador de condições */}
      {token.conditions.length > 0 && (
        <span
          title={token.conditions.join(', ')}
          className="absolute -top-1.5 -left-1.5 px-1.5 py-0.5 rounded bg-crimson text-[9px] font-bold text-ink tabular-stat"
        >
          {token.conditions.length}
        </span>
      )}

      {/* Rótulo abaixo do token */}
      <div className="absolute top-full mt-1 px-2 py-0.5 rounded bg-canvas border border-strong text-[11px] font-semibold text-ink whitespace-nowrap pointer-events-none">
        {token.label}
      </div>
    </div>
  );
}

interface TokenLayerProps {
  tokens: MapToken[];
  gridSize: number;
  scale: number;
  selectedTokenId: string | null;
  activeTurnSourceId?: string | null;
  activeTurnName?: string | null;
  interactive: boolean;
  isPlayerView?: boolean;
  onSelectToken: (id: string | null) => void;
  onMoveToken: (id: string, x: number, y: number) => void;
}

export function TokenLayer({
  tokens,
  gridSize,
  scale,
  selectedTokenId,
  activeTurnSourceId,
  activeTurnName,
  interactive,
  isPlayerView = false,
  onSelectToken,
  onMoveToken,
}: TokenLayerProps) {
  function isTokenActiveTurn(token: MapToken): boolean {
    if (!activeTurnSourceId && !activeTurnName) return false;
    if (activeTurnName && token.label.toLowerCase() === activeTurnName.toLowerCase()) return true;
    if (
      activeTurnName &&
      activeTurnName.toLowerCase().startsWith(token.label.toLowerCase() + ' ')
    ) {
      return true;
    }
    if (token.kind === 'player' && activeTurnSourceId && token.sourceId === activeTurnSourceId) {
      return true;
    }
    return false;
  }

  return (
    <div className="absolute inset-0 pointer-events-none z-10">
      {tokens.map((token) => (
        <div key={token.id} className="pointer-events-auto">
          <SingleToken
            token={token}
            gridSize={gridSize}
            scale={scale}
            selected={token.id === selectedTokenId}
            isActiveTurn={isTokenActiveTurn(token)}
            interactive={interactive}
            isPlayerView={isPlayerView}
            onSelect={(id) => onSelectToken(id)}
            onMove={onMoveToken}
          />
        </div>
      ))}
    </div>
  );
}
