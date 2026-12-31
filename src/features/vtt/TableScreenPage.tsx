import { useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import { AlertTriangle, Maximize2, Swords } from 'lucide-react';
import { db } from '../../db/database';
import { createTableChannel, postTableMessage, type TableSyncMessage } from '../../lib/broadcast';
import { canControlToken, sanitizeMapForPlayers } from '../../lib/mapPermissions';
import { isPlayerOriginatedUpdate, mergePlayerMapUpdate } from '../../lib/mapSync';
import { useBlobUrl } from '../../lib/useBlobUrl';
import { subscribeTableChannel } from '../../services/supabase/realtime';
import { fetchCampaignMapsRemote, fetchCampaignRemote } from '../../services/supabase/sync';
import { useSessionStore } from '../../stores/useSessionStore';
import { assetUrl } from '../../utils/api';
import { toggleNativeFullscreenSafely } from '../../utils/platform';
import type { CombatSession, TacticalMapData } from '../../types';
import { FogCanvas } from './FogCanvas';
import { TokenLayer } from './TokenLayer';

export function TableScreenPage() {
  const { campaignId: routeCampaignId } = useParams<{ campaignId?: string }>();
  const [map, setMap] = useState<TacticalMapData | null>(null);
  const [fogDataUrl, setFogDataUrl] = useState<string | null>(null);
  const [combat, setCombat] = useState<CombatSession | null>(null);
  const [showInitiative, setShowInitiative] = useState(true);
  const [scale, setScale] = useState(1);
  const [campaignDeletedNotice, setCampaignDeletedNotice] = useState(false);

  const blobImageUrl = useBlobUrl(map?.imageBlobId);
  const mapImageUrl = blobImageUrl || assetUrl(map?.imageUrl) || null;

  useEffect(() => {
    let mounted = true;
    setMap(null);
    setCombat(null);
    setFogDataUrl(null);
    setCampaignDeletedNotice(false);

    void (async () => {
      if (routeCampaignId) {
        const remoteCamp = await fetchCampaignRemote(routeCampaignId).catch(() => null);
        const localCamp = await db.campaigns.get(routeCampaignId);
        const campInfo = remoteCamp ?? localCamp ?? null;

        const targetMapId = campInfo?.activeMapId ?? null;
        const localMaps = await db.maps
          .where('campaignId')
          .equals(routeCampaignId)
          .reverse()
          .sortBy('updatedAt');
        let activeProjectionMap = targetMapId
          ? localMaps.find((m) => m.id === targetMapId) ?? null
          : localMaps[localMaps.length - 1] ?? null;

        if (!activeProjectionMap) {
          const remoteMaps = await fetchCampaignMapsRemote(routeCampaignId).catch(() => []);
          activeProjectionMap = targetMapId
            ? remoteMaps.find((m) => m.id === targetMapId) ?? remoteMaps[0] ?? null
            : remoteMaps[0] ?? null;
        }
        if (!mounted) return;
        if (activeProjectionMap) {
          setMap(sanitizeMapForPlayers(activeProjectionMap));
        } else {
          setMap(null);
        }
        const campCombat = await db.combats
          .where('campaignId')
          .equals(routeCampaignId)
          .first();
        if (mounted && campCombat) setCombat(campCombat);
      } else {
        const latestMap = await db.maps.orderBy('updatedAt').reverse().first();
        if (!mounted) return;
        if (latestMap) {
          setMap(sanitizeMapForPlayers(latestMap));
          const campCombat = await db.combats
            .where('campaignId')
            .equals(latestMap.campaignId)
            .first();
          if (mounted && campCombat) setCombat(campCombat);
        }
      }
    })();

    const ch = createTableChannel();
    if (ch) {
      ch.onmessage = (event: MessageEvent<TableSyncMessage>) => {
        const msg = event.data;
        if (msg.type === 'MAP_STATE') {
          if (routeCampaignId && msg.map.campaignId !== routeCampaignId) return;
          setCampaignDeletedNotice(false);
          setMap(msg.map);
          if (msg.fogDataUrl !== undefined) setFogDataUrl(msg.fogDataUrl);
          if (msg.showInitiativeBar !== undefined) setShowInitiative(msg.showInitiativeBar);
        } else if (msg.type === 'COMBAT_STATE') {
          if (routeCampaignId && msg.combat.campaignId !== routeCampaignId) return;
          setMap((currentMap) => {
            if (!currentMap || currentMap.campaignId === msg.combat.campaignId) {
              setCombat(msg.combat);
            }
            return currentMap;
          });
        } else if (msg.type === 'CAMPAIGN_DELETED') {
          if (routeCampaignId && msg.campaignId !== routeCampaignId) return;
          setMap((prev) => {
            if (!prev || prev.campaignId === msg.campaignId) {
              setFogDataUrl(null);
              setCampaignDeletedNotice(true);
              return null;
            }
            return prev;
          });
          setCombat((prev) => (prev && prev.campaignId === msg.campaignId ? null : prev));
        }
      };
      postTableMessage({ type: 'REQUEST_SYNC' });
    }

    const activeRoomCode =
      useSessionStore.getState().roomCode || localStorage.getItem('mesaviva:dmRoomCode');

    const realtimeController =
      routeCampaignId || activeRoomCode
        ? subscribeTableChannel({
            roomCode: activeRoomCode || routeCampaignId || '',
            campaignId: routeCampaignId ?? useSessionStore.getState().activeCampaignId,
            channelNameOverride: routeCampaignId ? `mesa:${routeCampaignId}` : undefined,
            presenceKey: `projecao-${Date.now()}`,
            handlers: {
              onCampaignDeleted: (payload) => {
                if (!payload?.campaignId) return;
                if (routeCampaignId && payload.campaignId !== routeCampaignId) return;
                const deletedId = payload.campaignId;
                setMap((prev) => {
                  if (!prev || prev.campaignId === deletedId) {
                    setFogDataUrl(null);
                    setCampaignDeletedNotice(true);
                    return null;
                  }
                  return prev;
                });
                setCombat((prev) => (prev && prev.campaignId === deletedId ? null : prev));
              },
              onCharacterRemoved: (payload) => {
                const charId = payload?.characterId;
                if (!charId) return;
                if (routeCampaignId && payload?.campaignId && payload.campaignId !== routeCampaignId) return;
                setMap((prev) => {
                  if (!prev) return prev;
                  if (payload?.campaignId && prev.campaignId !== payload.campaignId) return prev;
                  if (!prev.tokens.some((t) => t.sourceId === charId)) return prev;
                  return {
                    ...prev,
                    tokens: prev.tokens.filter((t) => t.sourceId !== charId),
                  };
                });
                setCombat((prev) => {
                  if (!prev) return prev;
                  if (payload?.campaignId && prev.campaignId !== payload.campaignId) return prev;
                  const nextCombatants = prev.combatants.filter((c) => c.sourceId !== charId);
                  if (nextCombatants.length === prev.combatants.length) return prev;
                  return {
                    ...prev,
                    combatants: nextCombatants,
                    turnIndex:
                      nextCombatants.length === 0
                        ? 0
                        : Math.min(prev.turnIndex, nextCombatants.length - 1),
                  };
                });
              },
              onMapUpdated: (payload) => {
                if (!payload?.map) return;
                if (routeCampaignId && payload.map.campaignId !== routeCampaignId) return;
                setCampaignDeletedNotice(false);
                const sanitized = sanitizeMapForPlayers(payload.map);
                setMap((prev) => {
                  // AppSec: broadcast originado por jogador só aplica alterações
                  // nos tokens cujo dono coincide com o remetente.
                  if (prev && prev.id === sanitized.id && isPlayerOriginatedUpdate(payload)) {
                    return mergePlayerMapUpdate(prev, sanitized, payload);
                  }
                  return {
                    ...(prev ?? sanitized),
                    ...sanitized,
                    imageBlobId:
                      prev?.id === sanitized.id ? prev.imageBlobId : sanitized.imageBlobId,
                    fogMaskBlobId:
                      prev?.id === sanitized.id ? prev.fogMaskBlobId : sanitized.fogMaskBlobId,
                  };
                });
              },
              onMapActiveChanged: async (payload) => {
                if (!payload) return;
                if (routeCampaignId && payload.campaignId !== routeCampaignId) return;
                if (!payload.activeMapId) {
                  setMap(null);
                  setFogDataUrl(null);
                  return;
                }
                const localMap = await db.maps.get(payload.activeMapId);
                if (localMap) {
                  setMap(sanitizeMapForPlayers(localMap));
                  return;
                }
                const remoteMaps = await fetchCampaignMapsRemote(payload.campaignId).catch(() => []);
                const nextRemote = remoteMaps.find((m) => m.id === payload.activeMapId);
                if (nextRemote) {
                  setMap(sanitizeMapForPlayers(nextRemote));
                }
              },
              onMapDeleted: async (payload) => {
                if (!payload) return;
                if (routeCampaignId && payload.campaignId !== routeCampaignId) return;
                if (!payload.nextActiveMapId) {
                  setMap((prev) => (prev && prev.id === payload.deletedMapId ? null : prev));
                  return;
                }
                const nextLocal = await db.maps.get(payload.nextActiveMapId);
                if (nextLocal) {
                  setMap(sanitizeMapForPlayers(nextLocal));
                  return;
                }
                const remoteMaps = await fetchCampaignMapsRemote(payload.campaignId).catch(() => []);
                const nextRemote = remoteMaps.find((m) => m.id === payload.nextActiveMapId);
                setMap(nextRemote ? sanitizeMapForPlayers(nextRemote) : null);
              },
              onMapTokenMoving: (payload) => {
                if (!payload) return;
                if (routeCampaignId && payload.campaignId !== routeCampaignId) return;
                setMap((prev) => {
                  if (!prev || prev.id !== payload.mapId) return prev;
                  const target = prev.tokens.find((t) => t.id === payload.tokenId);
                  if (!target) return prev;
                  if (payload.senderRole !== 'gm') {
                    const allowed = canControlToken(target, {
                      role: 'player',
                      characterId: payload.senderCharacterId,
                      playerId: payload.senderPlayerId,
                    });
                    if (!allowed) return prev;
                  }
                  return {
                    ...prev,
                    tokens: prev.tokens.map((t) =>
                      t.id === payload.tokenId ? { ...t, x: payload.x, y: payload.y } : t,
                    ),
                  };
                });
              },
            },
          })
        : null;

    return () => {
      mounted = false;
      ch?.close();
      if (realtimeController) {
        void realtimeController.unsubscribe();
      }
    };
  }, [routeCampaignId]);

  useEffect(() => {
    if (!map) return;
    function recomputeScale() {
      if (!map) return;
      const sx = window.innerWidth / map.width;
      const sy = window.innerHeight / map.height;
      setScale(Math.min(sx, sy));
    }
    recomputeScale();
    window.addEventListener('resize', recomputeScale);
    return () => window.removeEventListener('resize', recomputeScale);
  }, [map?.width, map?.height]);

  function toggleFullscreen() {
    void toggleNativeFullscreenSafely(document.documentElement);
  }

  const visibleCombatants = (combat?.combatants ?? []).filter((c) => !c.hidden);
  const activeCombatant = combat?.active ? combat.combatants[combat.turnIndex] ?? null : null;

  return (
    <div className="fixed inset-0 bg-[#0B0A09] overflow-hidden flex items-center justify-center select-none">
      {/* Barra de Iniciativa Sólida (sem PV dos monstros e sem ocultos) */}
      {showInitiative && combat?.active && visibleCombatants.length > 0 && (
        <div className="fixed top-4 left-1/2 -translate-x-1/2 z-40 flex items-center gap-2 px-4 py-2 rounded-lg bg-surface border border-brass max-w-[92vw] overflow-x-auto">
          <div className="flex items-center gap-1.5 pr-2.5 border-r border-subtle text-brass text-xs font-bold shrink-0 tabular-stat">
            <Swords className="w-4 h-4" />
            <span>R{combat.round}</span>
          </div>
          {visibleCombatants.map((c) => {
            const isCurrent = activeCombatant?.id === c.id;
            return (
              <div
                key={c.id}
                className={`px-3 py-1 rounded-md text-xs font-bold whitespace-nowrap flex items-center gap-1.5 transition-colors ${
                  isCurrent
                    ? 'bg-brass text-canvas'
                    : 'bg-inset text-ink border border-subtle'
                }`}
              >
                <span
                  className="w-2.5 h-2.5 rounded-xs shrink-0"
                  style={{ backgroundColor: isCurrent ? '#11100E' : c.color }}
                />
                <span>{c.name}</span>
              </div>
            );
          })}
        </div>
      )}

      {/* Botão discreto de Tela Cheia */}
      <button
        type="button"
        onClick={toggleFullscreen}
        title="Alternar tela cheia"
        className="fixed bottom-4 right-4 z-40 p-2.5 rounded-md bg-surface hover:bg-elevated border border-strong text-ink-secondary hover:text-brass transition-colors cursor-pointer"
      >
        <Maximize2 className="w-4 h-4" />
      </button>

      {/* Mapa Tático */}
      {campaignDeletedNotice ? (
        <div className="p-8 rounded-lg bg-surface border border-brass text-center max-w-md space-y-3">
          <AlertTriangle className="w-9 h-9 text-brass mx-auto" />
          <h2 className="text-lg font-bold text-ink font-editorial">
            Campanha encerrada pelo Mestre
          </h2>
          <p className="text-sm text-ink-secondary">
            A campanha projetada nesta tela foi removida. Selecione ou crie outra campanha no
            Escudo do Mestre para projetar um novo mapa.
          </p>
        </div>
      ) : !map ? (
        <div className="text-ink-secondary text-sm">Aguardando mapa do Mestre...</div>
      ) : (
        <div
          style={{
            width: map.width,
            height: map.height,
            transform: `scale(${scale})`,
            transformOrigin: 'center center',
          }}
          className="relative shrink-0 bg-[#181613] border border-subtle"
        >
          {mapImageUrl ? (
            <img
              src={mapImageUrl}
              alt={map.name}
              draggable={false}
              className="absolute inset-0 w-full h-full object-cover"
            />
          ) : (
            <div className="absolute inset-0 bg-[#181613]" />
          )}

          {map.gridEnabled && (
            <svg
              className="absolute inset-0 w-full h-full pointer-events-none"
              style={{ opacity: map.gridOpacity }}
            >
              <defs>
                <pattern
                  id={`tv-grid-${map.id}`}
                  width={map.gridSize}
                  height={map.gridSize}
                  x={map.gridOffsetX ?? 0}
                  y={map.gridOffsetY ?? 0}
                  patternUnits="userSpaceOnUse"
                >
                  <path
                    d={`M ${map.gridSize} 0 L 0 0 0 ${map.gridSize}`}
                    fill="none"
                    stroke={map.gridColor || '#A69D8F'}
                    strokeWidth="1"
                  />
                </pattern>
              </defs>
              <rect width="100%" height="100%" fill={`url(#tv-grid-${map.id})`} />
            </svg>
          )}

          {/* Marcações Táticas (Desenho / Área de Magia / Linhas) */}
          {(map.drawings?.length ?? 0) > 0 && (
            <svg className="absolute inset-0 w-full h-full z-15 pointer-events-none">
              {(map.drawings ?? []).map((st) => {
                if (st.kind === 'freehand' && st.points.length > 1) {
                  const d = st.points
                    .map((pt, i) => `${i === 0 ? 'M' : 'L'} ${pt.x} ${pt.y}`)
                    .join(' ');
                  return (
                    <path
                      key={st.id}
                      d={d}
                      fill="none"
                      stroke={st.color}
                      strokeWidth={st.strokeWidth}
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                  );
                }
                if (st.kind === 'line' && st.points.length >= 2) {
                  return (
                    <line
                      key={st.id}
                      x1={st.points[0].x}
                      y1={st.points[0].y}
                      x2={st.points[1].x}
                      y2={st.points[1].y}
                      stroke={st.color}
                      strokeWidth={st.strokeWidth}
                      strokeLinecap="round"
                    />
                  );
                }
                if (st.kind === 'circle' && st.points.length >= 2) {
                  const r = Math.hypot(
                    st.points[1].x - st.points[0].x,
                    st.points[1].y - st.points[0].y,
                  );
                  return (
                    <circle
                      key={st.id}
                      cx={st.points[0].x}
                      cy={st.points[0].y}
                      r={r}
                      fill={st.color}
                      fillOpacity={0.18}
                      stroke={st.color}
                      strokeWidth={st.strokeWidth}
                    />
                  );
                }
                return null;
              })}
            </svg>
          )}

          <TokenLayer
            tokens={map.tokens}
            gridSize={map.gridSize}
            scale={scale}
            selectedTokenId={null}
            activeTurnSourceId={activeCombatant?.sourceId ?? null}
            activeTurnName={activeCombatant?.name ?? null}
            interactive={false}
            isPlayerView
            onSelectToken={() => {}}
            onMoveToken={() => {}}
          />

          <FogCanvas
            width={map.width}
            height={map.height}
            enabled={map.fogEnabled}
            fogMaskBlobId={map.fogMaskBlobId}
            fogDataUrlOverride={fogDataUrl}
            interactive={false}
            brushMode="reveal"
            brushRadius={50}
            scale={scale}
            isPlayerView
          />
        </div>
      )}
    </div>
  );
}
