import { generateUUID } from '../../utils/uuid';
import { assetUrl } from '../../utils/api';
import { computeNormalizedWheelZoomFactor } from '../../utils/platform';
import { canControlToken, sanitizeMapForPlayers, type MapSessionContext } from '../../lib/mapPermissions';
import { broadcastToTable } from '../../services/supabase/realtime';
import { isSupabaseConfigured } from '../../services/supabase/client';
import { deleteAssets, uploadAsset } from '../../services/supabase/storage';
import {
  deleteCampaignMapRemote,
  deletePlayerTokenRemote,
  fetchCampaignMapsRemote,
  fetchMapByIdRemote,
  moveOwnTokenRemote,
  setActiveCampaignMapRemote,
  upsertMapRemote,
  upsertPlayerTokenRemote,
  type PlayerTokenPayload,
} from '../../services/supabase/sync';
import { useSessionStore } from '../../stores/useSessionStore';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import {
  Circle,
  CloudFog,
  Eraser,
  Eye,
  EyeOff,
  Grid,
  Hand,
  Heart,
  ImagePlus,
  Loader2,
  Magnet,
  Map as MapIcon,
  Maximize2,
  Minimize2,
  Minus,
  Monitor,
  MousePointer2,
  Paintbrush,
  PanelRightClose,
  PanelRightOpen,
  PenTool,
  Plus,
  Ruler,
  Slash,
  Trash2,
  Upload,
  Users,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { Badge, Button, Input, Modal } from '../../components/ui';
import { db, saveBlob } from '../../db/database';
import { createTableChannel, postTableMessage } from '../../lib/broadcast';
import { ALL_CONDITIONS } from '../../lib/dnd5e';
import { useBlobUrl } from '../../lib/useBlobUrl';
import { useCombatStore } from '../../stores/useCombatStore';
import type {
  ConditionName,
  MapDrawingStroke,
  MapToken,
  TacticalMapData,
  TokenSize,
} from '../../types';
import { FogCanvas, type FogBrushMode, type FogCanvasHandle } from './FogCanvas';
import { PlayerTokenPanel, type PlayerTokenDraft } from './PlayerTokenPanel';
import { TokenLayer } from './TokenLayer';

export interface InteractiveTacticalMapProps {
  campaignId: string;
  initialExpanded?: boolean;
  /** Sobrescreve detecção automática de papel (quando não informado, lê do useSessionStore) */
  viewerRole?: 'gm' | 'player';
}

type ToolMode = 'select' | 'pan' | 'ruler' | 'fog-reveal' | 'fog-hide' | 'draw';
type DrawShape = 'freehand' | 'circle' | 'line';

const TOKEN_COLORS = ['#C99A3E', '#E0007A', '#4C738F', '#4B8A65', '#B83E3A', '#BD6D38', '#A69D8F'];
const DRAW_COLORS = ['#E0007A', '#C99A3E', '#B83E3A', '#4B8A65', '#4C738F', '#F1ECE1'];

const MIN_SCALE = 0.25;
const MAX_SCALE = 4.0;

function isEditableElement(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable;
}

export function InteractiveTacticalMap({
  campaignId,
  initialExpanded = false,
  viewerRole,
}: InteractiveTacticalMapProps) {
  const {
    role: storeRole,
    roomCode,
    activeCharacterId: storedActiveCharacterId,
    sessionCharacterId,
    playerId,
  } = useSessionStore();
  const activeCharacterId = sessionCharacterId ?? storedActiveCharacterId;
  const effectiveRole: 'gm' | 'player' = (viewerRole ?? storeRole) === 'gm' ? 'gm' : 'player';
  const isGm = effectiveRole === 'gm';

  const mapSession = useMemo<MapSessionContext>(
    () => ({
      role: effectiveRole,
      characterId: activeCharacterId,
      playerId,
    }),
    [effectiveRole, activeCharacterId, playerId],
  );

  const campaign = useLiveQuery(() => db.campaigns.get(campaignId), [campaignId]);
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

  // Ficha ativa do jogador na sessão — reage imediatamente a "Trocar Ficha"
  const activeCharacter = useMemo(
    () => (characters ?? []).find((c) => c.id === activeCharacterId) ?? null,
    [characters, activeCharacterId],
  );

  const [activeMapId, setActiveMapId] = useState<string | null>(null);

  // Auto-recuperação de mapa para jogadores: se activeMapId ainda não existe no IndexedDB
  // (ou se a lista local está vazia), busca imediatamente no Supabase sem precisar dar F5.
  useEffect(() => {
    if (isGm || !isSupabaseConfigured || !campaignId) return;
    const targetId = campaign?.activeMapId ?? null;
    const missingTarget = Boolean(targetId && maps && !maps.some((m) => m.id === targetId));
    const emptyMaps = maps !== undefined && maps.length === 0;
    if (!missingTarget && !emptyMaps) return;

    let cancelled = false;
    void (async () => {
      if (targetId && missingTarget) {
        const fetched = await fetchMapByIdRemote(campaignId, targetId).catch(() => null);
        if (!cancelled && fetched) {
          await db.maps.put(sanitizeMapForPlayers(fetched));
          return;
        }
      }
      const remoteList = await fetchCampaignMapsRemote(campaignId).catch(() => []);
      if (cancelled || remoteList.length === 0) return;
      for (const rm of remoteList) {
        const existing = await db.maps.get(rm.id);
        await db.maps.put({
          ...sanitizeMapForPlayers(rm),
          imageBlobId: existing?.imageBlobId,
          fogMaskBlobId: existing?.fogMaskBlobId,
        });
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [isGm, campaignId, campaign?.activeMapId, maps]);

  // Todos na mesa acompanham automaticamente o mapa ativo da campanha (ou o mais recente)
  const activeMap = useMemo(() => {
    if (!maps || maps.length === 0) return null;
    if (!isGm) {
      if (campaign?.activeMapId) {
        return maps.find((m) => m.id === campaign.activeMapId) ?? maps[0] ?? null;
      }
      return maps[0] ?? null;
    }
    const preferredId = activeMapId ?? campaign?.activeMapId ?? null;
    return (preferredId ? maps.find((m) => m.id === preferredId) : null) ?? maps[0] ?? null;
  }, [maps, isGm, campaign?.activeMapId, activeMapId]);

  const blobImageUrl = useBlobUrl(activeMap?.imageBlobId);
  const mapImageUrl = blobImageUrl || assetUrl(activeMap?.imageUrl) || null;

  // Modo Expandido (fullscreen modal) + Painéis recolhíveis (fechados por padrão no mobile para maximizar o mapa)
  const [expanded, setExpanded] = useState(initialExpanded);
  const [sidePanelOpen, setSidePanelOpen] = useState(
    () => isGm && (typeof window === 'undefined' || window.innerWidth >= 768),
  );
  const [sideTab, setSideTab] = useState<'inspector' | 'tokens' | 'grid'>('tokens');
  const [showInitiativeOnTv, setShowInitiativeOnTv] = useState(true);

  // Modais e feedback de Apagar Mapa / Sincronização
  const [deleteModalOpen, setDeleteModalOpen] = useState(false);
  const [deletingMap, setDeletingMap] = useState(false);
  const [mapNotice, setMapNotice] = useState<string | null>(null);

  function showMapNotice(msg: string) {
    setMapNotice(msg);
    window.setTimeout(() => setMapNotice((prev) => (prev === msg ? null : prev)), 3200);
  }

  // Garante que jogadores nunca fiquem com ferramenta exclusiva do Mestre selecionada
  useEffect(() => {
    if (!isGm) {
      setSidePanelOpen(false);
      setTool((cur) =>
        cur === 'fog-reveal' || cur === 'fog-hide' || cur === 'draw' ? 'select' : cur,
      );
    }
  }, [isGm]);

  // Ferramentas e Navegação
  const [tool, setTool] = useState<ToolMode>('select');
  const [drawShape, setDrawShape] = useState<DrawShape>('freehand');
  const [drawColor, setDrawColor] = useState('#E0007A');
  const [scale, setScale] = useState(0.75);
  const [pan, setPan] = useState({ x: 40, y: 30 });
  const [spacePressed, setSpacePressed] = useState(false);
  const [brushRadius, setBrushRadius] = useState(55);
  const [selectedTokenId, setSelectedTokenId] = useState<string | null>(null);

  // Token genérico rápido
  const [customTokenLabel, setCustomTokenLabel] = useState('');
  const [customTokenColor, setCustomTokenColor] = useState('#4C738F');
  const [customTokenSize, setCustomTokenSize] = useState<TokenSize>('medium');

  // Painel e preferências do JOGADOR (Snap local + painel Meus Tokens/Inspetor)
  const [playerPanelOpen, setPlayerPanelOpen] = useState(false);
  const [playerPanelTab, setPlayerPanelTab] = useState<'meus' | 'inspector'>('meus');
  const [playerSnapOverride, setPlayerSnapOverride] = useState<boolean | null>(null);
  const [playerTokensBusy, setPlayerTokensBusy] = useState(false);

  // Snap do jogador é uma preferência LOCAL (não grava na grade do mapa,
  // que é exclusiva do Mestre). Ao trocar de mapa, volta a seguir o mapa.
  useEffect(() => {
    setPlayerSnapOverride(null);
  }, [activeMap?.id]);

  // Régua e desenho tático em andamento
  const [ruler, setRuler] = useState<{
    start: { x: number; y: number };
    end: { x: number; y: number };
  } | null>(null);
  const [activeStroke, setActiveStroke] = useState<MapDrawingStroke | null>(null);

  // Refs para zoom focado no ponteiro, pan, pinch-to-zoom e debounce de servidor
  const viewportRef = useRef<HTMLDivElement>(null);
  const viewportSizeRef = useRef({ width: 1000, height: 600 });
  const panDragRef = useRef<{
    startClientX: number;
    startClientY: number;
    origX: number;
    origY: number;
  } | null>(null);
  const pointersRef = useRef<Map<number, { x: number; y: number }>>(new Map());
  const pinchRef = useRef<{
    initialDist: number;
    initialScale: number;
    worldCenterX: number;
    worldCenterY: number;
  } | null>(null);
  const fogRef = useRef<FogCanvasHandle>(null);
  const mapUploadRef = useRef<HTMLInputElement>(null);
  const tokenImageUploadRef = useRef<HTMLInputElement>(null);
  const serverSyncTimerRef = useRef<number | null>(null);

  const scaleRef = useRef(scale);
  const panRef = useRef(pan);
  useEffect(() => {
    scaleRef.current = scale;
    panRef.current = pan;
  }, [scale, pan]);

  useEffect(() => {
    if (!activeMapId && maps && maps.length > 0) {
      setActiveMapId(maps[0].id);
    }
  }, [maps, activeMapId]);

  // Bloqueia scroll da página de fundo enquanto o Mapa Expandido estiver aberto
  useEffect(() => {
    if (!expanded) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prevOverflow;
    };
  }, [expanded]);

  const fitMapToViewport = useCallback(
    (targetMap?: TacticalMapData | null) => {
      const m = targetMap ?? activeMap;
      const el = viewportRef.current;
      if (!m || !el) return;
      const rect = el.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;
      const padding = 32;
      const sx = (rect.width - padding * 2) / m.width;
      const sy = (rect.height - padding * 2) / m.height;
      const nextScale = Math.max(MIN_SCALE, Math.min(MAX_SCALE, Number(Math.min(sx, sy).toFixed(3))));
      const nextX = Math.round((rect.width - m.width * nextScale) / 2);
      const nextY = Math.round((rect.height - m.height * nextScale) / 2);
      setScale(nextScale);
      setPan({ x: nextX, y: nextY });
    },
    [activeMap],
  );

  // ResizeObserver no container do mapa para manter proporções ao expandir/reduzir
  useEffect(() => {
    const el = viewportRef.current;
    if (!el) return;
    const observer = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const { width, height } = entry.contentRect;
        if (width > 0 && height > 0) {
          viewportSizeRef.current = { width, height };
        }
      }
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [expanded]);

  // Ajusta automaticamente ao alternar para modo expandido
  useEffect(() => {
    const timer = window.setTimeout(() => {
      fitMapToViewport();
    }, 30);
    return () => window.clearTimeout(timer);
  }, [expanded, activeMap?.id]);

  // Persistência no Supabase (Postgres via RPC validada + Realtime Broadcast automático para o mapa ativo)
  const syncMapToServer = useCallback(
    (map: TacticalMapData, immediate = false) => {
      if (!isGm) return;
      if (serverSyncTimerRef.current) {
        window.clearTimeout(serverSyncTimerRef.current);
        serverSyncTimerRef.current = null;
      }

      const doSync = () => {
        const { gmToken: currentGmToken, roomCode: activeRoomCode } = useSessionStore.getState();
        void upsertMapRemote(map, undefined, currentGmToken);

        const isActiveNow = !campaign?.activeMapId || campaign.activeMapId === map.id;
        if (!isActiveNow) return;

        const sanitized = sanitizeMapForPlayers({
          ...map,
          imageBlobId: undefined,
          fogMaskBlobId: undefined,
        });
        const payload = {
          campaignId: map.campaignId,
          map: sanitized,
          showInitiativeBar: showInitiativeOnTv,
        };

        void broadcastToTable(map.campaignId, 'map:updated', payload);
        if (activeRoomCode) {
          void broadcastToTable(activeRoomCode, 'map:updated', payload);
        }
      };

      if (immediate) doSync();
      else serverSyncTimerRef.current = window.setTimeout(doSync, 250);
    },
    [isGm, campaign?.activeMapId, showInitiativeOnTv],
  );

  useEffect(() => {
    return () => {
      if (serverSyncTimerRef.current) window.clearTimeout(serverSyncTimerRef.current);
    };
  }, []);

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
      syncMapToServer(activeMap, true);
    }
  }, [showInitiativeOnTv]);

  const patchMap = useCallback(
    async (
      patch: Partial<TacticalMapData>,
      options?: { fogDataUrl?: string | null; immediateServerSync?: boolean },
    ) => {
      if (!activeMap) return;
      const updated: TacticalMapData = {
        ...activeMap,
        ...patch,
        updatedAt: Date.now(),
      };
      await db.maps.put(updated);
      broadcastMap(updated, options?.fogDataUrl);
      syncMapToServer(updated, Boolean(options?.immediateServerSync));
    },
    [activeMap, broadcastMap, syncMapToServer],
  );

  // Zoom nativo focado no ponteiro do mouse (wheel com { passive: false })
  useEffect(() => {
    const el = viewportRef.current;
    if (!el) return;

    function onWheel(e: WheelEvent) {
      e.preventDefault();
      if (!el) return;
      const rect = el.getBoundingClientRect();
      const pointerX = e.clientX - rect.left;
      const pointerY = e.clientY - rect.top;

      const curScale = scaleRef.current;
      const curPan = panRef.current;
      const zoomFactor = computeNormalizedWheelZoomFactor(e);
      const nextScale = Math.max(
        MIN_SCALE,
        Math.min(MAX_SCALE, Number((curScale * zoomFactor).toFixed(3))),
      );

      // Mantém o ponto exato sob o cursor fixo na tela
      const worldX = (pointerX - curPan.x) / curScale;
      const worldY = (pointerY - curPan.y) / curScale;
      const nextPanX = pointerX - worldX * nextScale;
      const nextPanY = pointerY - worldY * nextScale;

      setScale(nextScale);
      setPan({ x: nextPanX, y: nextPanY });
    }

    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [expanded]);

  // Atalhos de teclado seguros (V, H, R, F, D, G, Space, ESC) — ignorados em inputs/textareas
  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if (isEditableElement(e.target)) return;

      if (e.code === 'Space') {
        if (!spacePressed) {
          e.preventDefault();
          setSpacePressed(true);
        }
        return;
      }

      if (e.key === 'Escape') {
        if (selectedTokenId) {
          setSelectedTokenId(null);
        } else if (expanded) {
          setExpanded(false);
        }
        return;
      }

      const key = e.key.toLowerCase();
      if (key === 'v') setTool('select');
      else if (key === 'h') setTool('pan');
      else if (key === 'r') setTool('ruler');
      // Névoa, desenho e grade são exclusivos do Mestre — o jogador nunca
      // os ativa por atalho (e estes atalhos nunca disparam com foco em
      // INPUT/TEXTAREA/SELECT/contentEditable, guarda isEditableElement).
      else if (key === 'f' && isGm) {
        if (activeMap && !activeMap.fogEnabled) void patchMap({ fogEnabled: true }, { immediateServerSync: true });
        setTool((prev) => (prev === 'fog-reveal' ? 'fog-hide' : 'fog-reveal'));
      } else if (key === 'd' && isGm) setTool('draw');
      else if (key === 'g' && isGm) {
        setSidePanelOpen(true);
        setSideTab('grid');
      }
    }

    function onKeyUp(e: KeyboardEvent) {
      if (e.code === 'Space') setSpacePressed(false);
    }

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
    };
  }, [expanded, selectedTokenId, spacePressed, activeMap, patchMap, isGm]);

  function getMapCoordsFromClient(clientX: number, clientY: number) {
    const rect = viewportRef.current?.getBoundingClientRect();
    if (!rect) return { x: 0, y: 0 };
    return {
      x: (clientX - rect.left - panRef.current.x) / scaleRef.current,
      y: (clientY - rect.top - panRef.current.y) / scaleRef.current,
    };
  }

  function getVisibleMapCenter() {
    const { width, height } = viewportSizeRef.current;
    const x = Math.round((width / 2 - panRef.current.x) / scaleRef.current);
    const y = Math.round((height / 2 - panRef.current.y) / scaleRef.current);
    if (!activeMap) return { x, y };
    return {
      x: Math.max(32, Math.min(activeMap.width - 32, x)),
      y: Math.max(32, Math.min(activeMap.height - 32, y)),
    };
  }

  async function handleUploadMap(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    const newId = `map-${generateUUID().slice(0, 8)}`;
    const blobId = await saveBlob(file, `map-img-${newId}`);
    const objUrl = URL.createObjectURL(file);
    const dims = await new Promise<{ w: number; h: number }>((resolve) => {
      const img = new Image();
      img.onload = () => resolve({ w: img.naturalWidth || 1600, h: img.naturalHeight || 1000 });
      img.onerror = () => resolve({ w: 1600, h: 1000 });
      img.src = objUrl;
    });
    URL.revokeObjectURL(objUrl);

    let imageUrl: string | undefined;
    try {
      const uploaded = await uploadAsset('maps', file, `map-${newId}-${file.name}`);
      if (uploaded) imageUrl = uploaded.url;
    } catch {
      // Offline — segue com IndexedDB
    }

    const newMap: TacticalMapData = {
      id: newId,
      campaignId,
      name: file.name.replace(/\.[^.]+$/, ''),
      imageBlobId: blobId,
      imageUrl,
      width: dims.w,
      height: dims.h,
      gridEnabled: true,
      gridSize: 64,
      gridOffsetX: 0,
      gridOffsetY: 0,
      gridOpacity: 0.3,
      gridColor: '#A69D8F',
      snapToGrid: true,
      fogEnabled: false,
      tokens: [],
      drawings: [],
      updatedAt: Date.now(),
    };
    await db.maps.add(newMap);
    await activateCampaignMap(newMap, { isNew: true });
    showMapNotice(`Mapa "${newMap.name}" adicionado e sincronizado com a mesa.`);
    window.setTimeout(() => fitMapToViewport(newMap), 40);
    e.target.value = '';
  }

  async function handleUploadSelectedTokenImage(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file || !activeMap || !selectedTokenId) return;
    const blobId = await saveBlob(file, `tok-img-${selectedTokenId}`);
    let imageUrl: string | undefined;
    try {
      const uploaded = await uploadAsset('tokens', file, `tok-${selectedTokenId}-${file.name}`);
      if (uploaded) imageUrl = uploaded.url;
    } catch {
      // Offline
    }
    updateSelectedToken({ avatarBlobId: blobId, imageUrl });
    e.target.value = '';
  }

  function handleMoveToken(id: string, x: number, y: number, commit = false) {
    if (!activeMap) return;
    const targetToken = activeMap.tokens.find((t) => t.id === id);
    if (!targetToken || !canControlToken(targetToken, mapSession)) return;

    const nextTokens = activeMap.tokens.map((t) => (t.id === id ? { ...t, x, y } : t));

    if (isGm) {
      void patchMap({ tokens: nextTokens }, { immediateServerSync: commit });
      return;
    }

    // Jogador movendo EXCLUSIVAMENTE seu próprio token (otimista local + Broadcast + RPC move_own_token)
    const updatedMap: TacticalMapData = {
      ...activeMap,
      tokens: nextTokens,
      updatedAt: Date.now(),
    };
    void db.maps.put(updatedMap);

    const moveEvent = {
      campaignId: activeMap.campaignId,
      mapId: activeMap.id,
      tokenId: id,
      x,
      y,
      senderRole: 'player' as const,
      senderCharacterId: activeCharacterId,
      senderPlayerId: playerId,
    };
    void broadcastToTable(activeMap.campaignId, 'map:token-moving', moveEvent);
    if (roomCode) {
      void broadcastToTable(roomCode, 'map:token-moving', moveEvent);
    }

    if (commit && roomCode) {
      void moveOwnTokenRemote({
        sessionCode: roomCode,
        mapId: activeMap.id,
        tokenId: id,
        characterId: activeCharacterId,
        playerId,
        x,
        y,
      }).then((res) => {
        if (!res.ok && res.error) {
          showMapNotice(res.error);
        }
      });
    }
  }

  // -------------------------------------------------------------------------
  // Fluxo de tokens do JOGADOR — criar/editar/remover APENAS tokens próprios.
  // Padrão: atualização otimista local (IndexedDB) + Broadcast com a identidade
  // do remetente (receptores validam a propriedade via mergePlayerMapUpdate) +
  // RPC SECURITY DEFINER no Supabase. Rejeição do servidor => rollback local +
  // broadcast de reversão + toast de erro. Zero Base64: imagens vão para o
  // bucket mesaviva-files via uploadAsset (magic bytes, SVG bloqueado).
  // -------------------------------------------------------------------------

  type PlayerTokenCreateDraft = PlayerTokenDraft & {
    avatarBlobId?: string;
    imageUrl?: string;
    imagePath?: string | null;
  };

  function playerTokenPayload(token: MapToken): PlayerTokenPayload {
    return {
      id: token.id,
      label: token.label,
      x: Math.round(token.x),
      y: Math.round(token.y),
      size: token.size,
      borderColor: token.borderColor,
      imageUrl: token.imageUrl ?? '',
      imagePath: token.imagePath ?? '',
      conditions: [...token.conditions],
    };
  }

  const broadcastPlayerMapUpdate = useCallback(
    (map: TacticalMapData) => {
      const sanitized = sanitizeMapForPlayers({
        ...map,
        imageBlobId: undefined,
        fogMaskBlobId: undefined,
      });
      const payload = {
        campaignId: map.campaignId,
        map: sanitized,
        showInitiativeBar: showInitiativeOnTv,
        senderRole: 'player' as const,
        senderPlayerId: playerId,
        senderCharacterId: activeCharacterId,
      };
      void broadcastToTable(map.campaignId, 'map:updated', payload);
      if (roomCode) {
        void broadcastToTable(roomCode, 'map:updated', payload);
      }
    },
    [showInitiativeOnTv, playerId, activeCharacterId, roomCode],
  );

  async function persistPlayerTokenChange(
    previousMap: TacticalMapData,
    nextMap: TacticalMapData,
    rpcCall: () => Promise<unknown>,
    failureMessage: string,
  ): Promise<boolean> {
    setPlayerTokensBusy(true);
    try {
      // 1. Otimista: reflete imediatamente no dispositivo local.
      await db.maps.put(nextMap);
      // 2. Instantâneo: Broadcast para Mestre, outros jogadores e Projeção.
      broadcastPlayerMapUpdate(nextMap);
      // 3. Persistência: RPC validada por sessão ativa + propriedade do token.
      if (!isSupabaseConfigured || !roomCode) {
        // Modo local/offline — mantém apenas no dispositivo (mesma política
        // silenciosa de moveOwnTokenRemote quando o servidor não está disponível).
        console.debug('[ProjetoRPG] Token salvo localmente (servidor indisponível).');
        return true;
      }
      await rpcCall();
      return true;
    } catch (err) {
      // Rollback completo quando o servidor rejeita (permissão, limite, payload).
      await db.maps.put(previousMap);
      broadcastPlayerMapUpdate(previousMap);
      showMapNotice(err instanceof Error ? err.message : failureMessage);
      return false;
    } finally {
      setPlayerTokensBusy(false);
    }
  }

  async function createPlayerToken(draft: PlayerTokenCreateDraft) {
    if (isGm || !activeMap) return;
    const center = getVisibleMapCenter();
    const created: MapToken = {
      id: `tok-${generateUUID().slice(0, 8)}`,
      label: draft.label.trim().slice(0, 60) || 'Token',
      kind: 'player',
      ownerPlayerId: playerId,
      ownerCharacterId: activeCharacterId,
      sourceId: activeCharacterId ?? undefined,
      x: center.x,
      y: center.y,
      size: draft.size,
      borderColor: draft.borderColor,
      avatarBlobId: draft.avatarBlobId,
      imageUrl: draft.imageUrl,
      imagePath: draft.imagePath ?? null,
      conditions: [],
      hidden: false,
    };
    const previousMap = activeMap;
    const nextMap: TacticalMapData = {
      ...activeMap,
      tokens: [...activeMap.tokens, created],
      updatedAt: Date.now(),
    };
    const ok = await persistPlayerTokenChange(
      previousMap,
      nextMap,
      () =>
        upsertPlayerTokenRemote({
          campaignId: activeMap.campaignId,
          sessionCode: roomCode ?? '',
          mapId: activeMap.id,
          playerId,
          characterId: activeCharacterId,
          token: playerTokenPayload(created),
        }),
      'Não foi possível criar o token.',
    );
    if (ok) {
      setSelectedTokenId(created.id);
      setPlayerPanelTab('inspector');
      showMapNotice(`Token "${created.label}" adicionado ao mapa.`);
    }
  }

  async function updatePlayerToken(tokenId: string, patch: Partial<MapToken>) {
    if (isGm || !activeMap) return;
    const target = activeMap.tokens.find((t) => t.id === tokenId);
    if (!target || !canControlToken(target, mapSession)) return;
    const nextToken: MapToken = { ...target, ...patch };
    const previousMap = activeMap;
    const nextMap: TacticalMapData = {
      ...activeMap,
      tokens: activeMap.tokens.map((t) => (t.id === tokenId ? nextToken : t)),
      updatedAt: Date.now(),
    };
    await persistPlayerTokenChange(
      previousMap,
      nextMap,
      () =>
        upsertPlayerTokenRemote({
          campaignId: activeMap.campaignId,
          sessionCode: roomCode ?? '',
          mapId: activeMap.id,
          playerId,
          characterId: activeCharacterId,
          token: playerTokenPayload(nextToken),
        }),
      'Não foi possível salvar as alterações do token.',
    );
  }

  async function removePlayerToken(tokenId: string) {
    if (isGm || !activeMap) return;
    const target = activeMap.tokens.find((t) => t.id === tokenId);
    if (!target || !canControlToken(target, mapSession)) return;
    const previousMap = activeMap;
    const nextMap: TacticalMapData = {
      ...activeMap,
      tokens: activeMap.tokens.filter((t) => t.id !== tokenId),
      updatedAt: Date.now(),
    };
    if (selectedTokenId === tokenId) setSelectedTokenId(null);
    const ok = await persistPlayerTokenChange(
      previousMap,
      nextMap,
      async () => {
        const result = await deletePlayerTokenRemote({
          campaignId: activeMap.campaignId,
          sessionCode: roomCode ?? '',
          mapId: activeMap.id,
          tokenId,
          playerId,
          characterId: activeCharacterId,
        });
        // Limpa a imagem órfã no Storage somente se nenhum outro token da
        // campanha a referenciar (can_delete_storage vem do banco).
        if (result.can_delete_storage && result.image_path) {
          try {
            await deleteAssets([result.image_path]);
          } catch {
            // Storage falhou — o token já foi removido do mapa
          }
        }
      },
      'Não foi possível remover o token.',
    );
    if (ok) showMapNotice(`Token "${target.label}" removido do mapa.`);
  }

  function centerOnToken(token: MapToken) {
    const el = viewportRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    setPan({
      x: rect.width / 2 - token.x * scaleRef.current,
      y: rect.height / 2 - token.y * scaleRef.current,
    });
  }

  /** Atalho da ficha ativa: coloca o token no mapa ou centraliza/seleciona o existente. */
  async function placeCharacterToken() {
    if (isGm || !activeMap || !activeCharacterId) return;
    const existing = activeMap.tokens.find(
      (t) =>
        t.kind === 'player' &&
        !t.hidden &&
        (t.ownerCharacterId === activeCharacterId || t.sourceId === activeCharacterId),
    );
    if (existing) {
      setSelectedTokenId(existing.id);
      setPlayerPanelTab('inspector');
      centerOnToken(existing);
      return;
    }
    await createPlayerToken({
      label: activeCharacter ? activeCharacter.name.split(' ')[0] : 'Meu Personagem',
      size: activeCharacter?.tokenSize ?? 'medium',
      borderColor: activeCharacter?.avatarColor ?? '#C99A3E',
      avatarBlobId: activeCharacter?.tokenBlobId ?? activeCharacter?.avatarBlobId,
      imageUrl: activeCharacter?.tokenUrl ?? activeCharacter?.avatarUrl,
    });
  }

  /** Upload real da imagem do token do jogador (Supabase Storage, zero Base64). */
  async function handleUploadPlayerTokenImage(tokenId: string, file: File) {
    if (isGm || !activeMap) return;
    const target = activeMap.tokens.find((t) => t.id === tokenId);
    if (!target || !canControlToken(target, mapSession)) return;
    setPlayerTokensBusy(true);
    try {
      const blobId = await saveBlob(file, `tok-img-${tokenId}`);
      let imageUrl: string | undefined;
      let imagePath: string | null = null;
      try {
        const uploaded = await uploadAsset('tokens', file, `tok-${tokenId}-${file.name}`);
        if (uploaded) {
          imageUrl = uploaded.url;
          imagePath = uploaded.path;
        }
      } catch {
        // Offline — mantém apenas o blob local (IndexedDB)
      }
      await updatePlayerToken(tokenId, { avatarBlobId: blobId, imageUrl, imagePath });
    } finally {
      setPlayerTokensBusy(false);
    }
  }

  function updateSelectedToken(patch: Partial<MapToken>) {
    if (!isGm || !activeMap || !selectedTokenId) return;
    const nextTokens = activeMap.tokens.map((t) =>
      t.id === selectedTokenId ? { ...t, ...patch } : t,
    );
    void patchMap({ tokens: nextTokens }, { immediateServerSync: true });
  }

  function removeSelectedToken() {
    if (!isGm || !activeMap || !selectedTokenId) return;
    const nextTokens = activeMap.tokens.filter((t) => t.id !== selectedTokenId);
    setSelectedTokenId(null);
    void patchMap({ tokens: nextTokens }, { immediateServerSync: true });
  }

  async function addTokenAtVisibleCenter(token: Omit<MapToken, 'id' | 'x' | 'y'>) {
    if (!isGm || !activeMap) return;
    const center = getVisibleMapCenter();
    const created: MapToken = {
      ...token,
      id: `tok-${generateUUID().slice(0, 8)}`,
      x: center.x,
      y: center.y,
    };
    await patchMap({ tokens: [...activeMap.tokens, created] }, { immediateServerSync: true });
    setSelectedTokenId(created.id);
    setSideTab('inspector');
  }

  const activateCampaignMap = useCallback(
    async (targetMap: TacticalMapData, options?: { isNew?: boolean }) => {
      if (!isGm) return;
      setActiveMapId(targetMap.id);
      setSelectedTokenId(null);

      const currentCamp = await db.campaigns.get(campaignId);
      if (currentCamp) {
        await db.campaigns.put({
          ...currentCamp,
          activeMapId: targetMap.id,
          updatedAt: Date.now(),
        });
      }

      const { gmToken: currentGmToken, roomCode: activeRoomCode } = useSessionStore.getState();

      if (options?.isNew) {
        const saved = await upsertMapRemote(targetMap, undefined, currentGmToken);
        if (!saved.ok && saved.error) {
          showMapNotice(`Aviso ao salvar mapa online: ${saved.error}`);
        }
      }

      try {
        await setActiveCampaignMapRemote({
          campaignId,
          mapId: targetMap.id,
          gmToken: currentGmToken,
        });
      } catch (err) {
        console.warn('[ProjetoRPG] Falha ao sincronizar mapa ativo no servidor:', err);
      }

      const sanitized = sanitizeMapForPlayers({
        ...targetMap,
        imageBlobId: undefined,
        fogMaskBlobId: undefined,
      });

      const activePayload = {
        campaignId,
        activeMapId: targetMap.id,
        map: sanitized,
      };
      void broadcastToTable(campaignId, 'map:active-changed', activePayload);
      if (activeRoomCode) {
        void broadcastToTable(activeRoomCode, 'map:active-changed', activePayload);
      }

      const mapPayload = {
        campaignId,
        map: sanitized,
        showInitiativeBar: showInitiativeOnTv,
      };
      void broadcastToTable(campaignId, 'map:updated', mapPayload);
      if (activeRoomCode) {
        void broadcastToTable(activeRoomCode, 'map:updated', mapPayload);
      }
      broadcastMap(sanitized, null);
    },
    [isGm, campaignId, showInitiativeOnTv, broadcastMap],
  );

  async function handleConfirmDeleteMap() {
    if (!isGm || !activeMap || deletingMap) return;
    setDeletingMap(true);
    try {
      const targetId = activeMap.id;
      const targetName = activeMap.name;
      const { gmToken: currentGmToken, roomCode: activeRoomCode } = useSessionStore.getState();

      const result = await deleteCampaignMapRemote({
        campaignId,
        mapId: targetId,
        gmToken: currentGmToken,
      });

      await db.maps.delete(targetId);

      const remaining = (maps ?? []).filter((m) => m.id !== targetId);
      const nextActiveMapId = result.nextActiveMapId ?? remaining[0]?.id ?? null;

      const currentCamp = await db.campaigns.get(campaignId);
      if (currentCamp) {
        await db.campaigns.put({
          ...currentCamp,
          activeMapId: nextActiveMapId,
          updatedAt: Date.now(),
        });
      }

      setActiveMapId(nextActiveMapId);
      setSelectedTokenId(null);
      setDeleteModalOpen(false);

      const deletedPayload = {
        campaignId,
        deletedMapId: targetId,
        nextActiveMapId,
      };
      await broadcastToTable(campaignId, 'map:deleted', deletedPayload);
      if (activeRoomCode) {
        await broadcastToTable(activeRoomCode, 'map:deleted', deletedPayload);
      }

      if (nextActiveMapId) {
        const nextMap = remaining.find((m) => m.id === nextActiveMapId) ?? remaining[0];
        if (nextMap) {
          const sanitized = sanitizeMapForPlayers({
            ...nextMap,
            imageBlobId: undefined,
            fogMaskBlobId: undefined,
          });
          broadcastMap(sanitized, null);
        }
      } else {
        postTableMessage({ type: 'CAMPAIGN_DELETED', campaignId });
      }

      showMapNotice(`Mapa "${targetName}" apagado permanentemente.`);
    } catch (err) {
      showMapNotice(err instanceof Error ? err.message : 'Erro ao apagar mapa.');
    } finally {
      setDeletingMap(false);
    }
  }

  async function handleFogCommit(blob: Blob, dataUrl: string) {
    if (!activeMap) return;
    const blobId = activeMap.fogMaskBlobId ?? `fog-${activeMap.id}`;
    await saveBlob(blob, blobId);
    await patchMap({ fogMaskBlobId: blobId }, { fogDataUrl: dataUrl, immediateServerSync: true });
  }

  function handleViewportPointerDown(e: React.PointerEvent<HTMLDivElement>) {
    pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });

    // Pinch-to-zoom com 2 dedos (mobile / tablet)
    if (pointersRef.current.size === 2) {
      const pts = Array.from(pointersRef.current.values());
      const dist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
      const midClientX = (pts[0].x + pts[1].x) / 2;
      const midClientY = (pts[0].y + pts[1].y) / 2;
      const worldCenter = getMapCoordsFromClient(midClientX, midClientY);
      pinchRef.current = {
        initialDist: Math.max(10, dist),
        initialScale: scaleRef.current,
        worldCenterX: worldCenter.x,
        worldCenterY: worldCenter.y,
      };
      panDragRef.current = null;
      return;
    }

    // Pan com botão do meio, Espaço+arrastar ou ferramenta Pan (H)
    const shouldPan = e.button === 1 || spacePressed || tool === 'pan';
    if (shouldPan) {
      e.preventDefault();
      e.currentTarget.setPointerCapture(e.pointerId);
      panDragRef.current = {
        startClientX: e.clientX,
        startClientY: e.clientY,
        origX: panRef.current.x,
        origY: panRef.current.y,
      };
      return;
    }

    if (tool === 'ruler') {
      e.currentTarget.setPointerCapture(e.pointerId);
      const pt = getMapCoordsFromClient(e.clientX, e.clientY);
      setRuler({ start: pt, end: pt });
      return;
    }

    if (tool === 'draw') {
      e.currentTarget.setPointerCapture(e.pointerId);
      const pt = getMapCoordsFromClient(e.clientX, e.clientY);
      setActiveStroke({
        id: `drw-${generateUUID().slice(0, 8)}`,
        kind: drawShape,
        color: drawColor,
        strokeWidth: 4,
        points: [pt, pt],
      });
      return;
    }

    if (tool === 'select') {
      setSelectedTokenId(null);
      e.currentTarget.setPointerCapture(e.pointerId);
      panDragRef.current = {
        startClientX: e.clientX,
        startClientY: e.clientY,
        origX: panRef.current.x,
        origY: panRef.current.y,
      };
    }
  }

  function handleViewportPointerMove(e: React.PointerEvent<HTMLDivElement>) {
    if (pointersRef.current.has(e.pointerId)) {
      pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    }

    if (pointersRef.current.size === 2 && pinchRef.current) {
      const pts = Array.from(pointersRef.current.values());
      const dist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
      const ratio = dist / pinchRef.current.initialDist;
      const nextScale = Math.max(
        MIN_SCALE,
        Math.min(MAX_SCALE, Number((pinchRef.current.initialScale * ratio).toFixed(3))),
      );
      const rect = viewportRef.current?.getBoundingClientRect();
      if (rect) {
        const midX = (pts[0].x + pts[1].x) / 2 - rect.left;
        const midY = (pts[0].y + pts[1].y) / 2 - rect.top;
        setScale(nextScale);
        setPan({
          x: midX - pinchRef.current.worldCenterX * nextScale,
          y: midY - pinchRef.current.worldCenterY * nextScale,
        });
      }
      return;
    }

    if (tool === 'ruler' && ruler) {
      const pt = getMapCoordsFromClient(e.clientX, e.clientY);
      setRuler((prev) => (prev ? { ...prev, end: pt } : null));
      return;
    }

    if (tool === 'draw' && activeStroke) {
      const pt = getMapCoordsFromClient(e.clientX, e.clientY);
      setActiveStroke((prev) => {
        if (!prev) return null;
        if (prev.kind === 'freehand') {
          return { ...prev, points: [...prev.points, pt] };
        }
        return { ...prev, points: [prev.points[0], pt] };
      });
      return;
    }

    if (panDragRef.current) {
      setPan({
        x: panDragRef.current.origX + (e.clientX - panDragRef.current.startClientX),
        y: panDragRef.current.origY + (e.clientY - panDragRef.current.startClientY),
      });
    }
  }

  function handleViewportPointerUp(e: React.PointerEvent<HTMLDivElement>) {
    const wasPinching = pinchRef.current !== null;
    pointersRef.current.delete(e.pointerId);
    if (pointersRef.current.size < 2) {
      pinchRef.current = null;
    }

    // Transição limpa de pinça (2 dedos) -> pan (1 dedo) sem teletransportar o mapa
    if (wasPinching && pointersRef.current.size === 1 && (tool === 'pan' || tool === 'select')) {
      const remaining = Array.from(pointersRef.current.values())[0];
      panDragRef.current = {
        startClientX: remaining.x,
        startClientY: remaining.y,
        origX: panRef.current.x,
        origY: panRef.current.y,
      };
      return;
    }

    panDragRef.current = null;

    if (tool === 'ruler') {
      setRuler(null);
    }

    if (tool === 'draw' && activeStroke && activeMap) {
      const committed = activeStroke;
      setActiveStroke(null);
      void patchMap(
        { drawings: [...(activeMap.drawings ?? []), committed] },
        { immediateServerSync: true },
      );
    }
  }

  const selectedToken = activeMap?.tokens.find((t) => t.id === selectedTokenId) ?? null;

  // ── Rascunho do rótulo do GM (inspetor) ──────────────────────────────────
  // O input não dispara RPC por tecla: o texto vive num rascunho local com
  // auto-commit após 450ms de inatividade e flush imediato no onBlur/Enter.
  // Ecos Realtime/Broadcast nunca sobrescrevem o rascunho enquanto o GM digita.
  const [gmLabelDraft, setGmLabelDraft] = useState<string | null>(null);
  const gmLabelDraftRef = useRef<string | null>(null);
  const gmLabelFocusedRef = useRef(false);
  const gmLabelTimerRef = useRef<number | null>(null);

  // Espelha o rascunho num ref para o timer debounce ler o valor mais recente
  useEffect(() => {
    gmLabelDraftRef.current = gmLabelDraft;
  }, [gmLabelDraft]);

  // Troca de token: o rascunho sempre recomeça do rótulo real
  useEffect(() => {
    if (gmLabelTimerRef.current !== null) {
      window.clearTimeout(gmLabelTimerRef.current);
      gmLabelTimerRef.current = null;
    }
    gmLabelDraftRef.current = null;
    setGmLabelDraft(null);
  }, [selectedTokenId]);

  // Eco de rótulo via Realtime/Broadcast: nunca sobrescreve o rascunho
  // enquanto o GM está digitando (proteção contra self-reflection)
  useEffect(() => {
    if (gmLabelFocusedRef.current) return;
    gmLabelDraftRef.current = null;
    setGmLabelDraft(null);
  }, [selectedToken?.id, selectedToken?.label]);

  // Limpeza do timer pendente ao desmontar
  useEffect(
    () => () => {
      if (gmLabelTimerRef.current !== null) window.clearTimeout(gmLabelTimerRef.current);
    },
    [],
  );

  function clearGmLabelTimer() {
    if (gmLabelTimerRef.current !== null) {
      window.clearTimeout(gmLabelTimerRef.current);
      gmLabelTimerRef.current = null;
    }
  }

  function commitGmLabel() {
    clearGmLabelTimer();
    if (!selectedToken) return;
    const raw = gmLabelDraftRef.current;
    if (raw === null) return; // Nada digitado — nada a commitar
    const trimmed = raw.trim();
    if (!trimmed || trimmed === selectedToken.label) {
      // Vazio ou sem alteração: descarta o rascunho (volta ao rótulo real)
      gmLabelDraftRef.current = null;
      setGmLabelDraft(null);
      return;
    }
    // Mantém o rascunho para o input não piscar até a atualização otimista
    // chegar; o efeito de eco descarta o rascunho quando o rótulo sincroniza.
    updateSelectedToken({ label: trimmed.slice(0, 60) });
  }

  function handleGmLabelChange(value: string) {
    gmLabelDraftRef.current = value;
    setGmLabelDraft(value);
    clearGmLabelTimer();
    gmLabelTimerRef.current = window.setTimeout(commitGmLabel, 450);
  }

  // Snap efetivo: preferência local do jogador tem prioridade; senão segue o mapa
  const effectiveSnap = playerSnapOverride ?? (activeMap?.snapToGrid ?? true);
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
  const allDrawings = [...(activeMap?.drawings ?? []), ...(activeStroke ? [activeStroke] : [])];

  return (
    <div
      className={
        expanded
          ? 'fixed inset-0 z-50 h-dvh w-screen bg-[#0D0C0B] text-ink flex flex-col safe-inset-padding gap-2.5 overscroll-none'
          : 'flex flex-col gap-2.5 h-[calc(100dvh-140px)] min-h-[520px] text-ink'
      }
    >
      {/* Barra Superior Compacta e Completa (rolagem horizontal limpa no mobile) */}
      <div className="p-1.5 sm:p-2 rounded-lg bg-surface border border-strong flex flex-nowrap md:flex-wrap items-center justify-between gap-2 shrink-0 overflow-x-auto no-scrollbar">
        {/* Esquerda: Seletor de Mapa + Novo Mapa + Apagar Mapa (Mestre) OU Nome do Mapa Ao Vivo (Jogador) */}
        <div className="flex items-center gap-1.5 min-w-0">
          {isGm ? (
            <>
              <select
                value={activeMap?.id ?? ''}
                onChange={(e) => {
                  const chosen = (maps ?? []).find((m) => m.id === e.target.value);
                  if (chosen) {
                    void activateCampaignMap(chosen);
                  } else {
                    setActiveMapId(e.target.value || null);
                    setSelectedTokenId(null);
                  }
                }}
                aria-label="Selecionar mapa da campanha"
                className="h-8 rounded-md bg-inset border border-strong px-2.5 text-xs font-semibold text-ink max-w-[190px]"
              >
                {(maps ?? []).length === 0 ? (
                  <option value="">Sem mapas</option>
                ) : (
                  (maps ?? []).map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.name}
                    </option>
                  ))
                )}
              </select>

              <Button
                variant="secondary"
                size="sm"
                icon={<ImagePlus className="w-3.5 h-3.5" />}
                onClick={() => mapUploadRef.current?.click()}
                title="Subir nova imagem de mapa"
              >
                <span className="hidden sm:inline">Novo Mapa</span>
              </Button>

              <button
                type="button"
                disabled={!activeMap}
                onClick={() => setDeleteModalOpen(true)}
                title="Apagar mapa selecionado"
                aria-label="Apagar mapa selecionado"
                className="h-8 w-8 rounded-md border border-strong bg-inset text-ink-secondary hover:text-[#E88A87] hover:bg-crimson-soft hover:border-crimson disabled:opacity-40 flex items-center justify-center cursor-pointer transition-colors"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>

              <input
                ref={mapUploadRef}
                type="file"
                accept="image/png,image/jpeg,image/webp,image/*"
                className="hidden"
                onChange={handleUploadMap}
              />
            </>
          ) : (
            <div className="flex items-center gap-2 px-2">
              <MapIcon className="w-3.5 h-3.5 text-brass shrink-0" />
              <span className="text-xs font-bold text-ink truncate max-w-[200px]">
                {activeMap ? activeMap.name : 'Sem mapa na mesa'}
              </span>
            </div>
          )}
        </div>

        {/* Ferramentas de Modo (Jogador: apenas Selecionar, Mover e Régua) */}
        <div className="flex flex-wrap items-center gap-1 bg-inset p-1 rounded-md border border-subtle">
          {(
            [
              { id: 'select', label: 'Selecionar', shortcut: 'V', gmOnly: false, icon: <MousePointer2 className="w-3.5 h-3.5" /> },
              { id: 'pan', label: 'Mover', shortcut: 'H', gmOnly: false, icon: <Hand className="w-3.5 h-3.5" /> },
              { id: 'ruler', label: 'Régua', shortcut: 'R', gmOnly: false, icon: <Ruler className="w-3.5 h-3.5" /> },
              { id: 'fog-reveal', label: 'Revelar', shortcut: 'F', gmOnly: true, icon: <Eraser className="w-3.5 h-3.5" /> },
              { id: 'fog-hide', label: 'Ocultar', shortcut: '', gmOnly: true, icon: <Paintbrush className="w-3.5 h-3.5" /> },
              { id: 'draw', label: 'Desenho', shortcut: 'D', gmOnly: true, icon: <PenTool className="w-3.5 h-3.5" /> },
            ] as { id: ToolMode; label: string; shortcut: string; gmOnly: boolean; icon: React.ReactNode }[]
          )
            .filter((item) => isGm || !item.gmOnly)
            .map((item) => {
              const active = tool === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    if ((item.id === 'fog-reveal' || item.id === 'fog-hide') && activeMap && !activeMap.fogEnabled) {
                      void patchMap({ fogEnabled: true }, { immediateServerSync: true });
                    }
                    setTool(item.id);
                  }}
                  title={`${item.label}${item.shortcut ? ` (${item.shortcut})` : ''}`}
                  className={`h-7 px-2 rounded text-xs font-semibold inline-flex items-center gap-1 cursor-pointer transition-colors ${
                    active ? 'bg-brass text-canvas' : 'text-ink-secondary hover:text-ink'
                  }`}
                >
                  {item.icon}
                  <span className="hidden md:inline">{item.label}</span>
                </button>
              );
            })}
        </div>

        {/* Grade, Snap, Painel Lateral, Projetar e Expandir/Fechar */}
        <div className="flex flex-wrap items-center gap-1.5">
          {isGm && activeMap && (
            <>
              <button
                type="button"
                onClick={() =>
                  void patchMap(
                    { snapToGrid: !(activeMap.snapToGrid ?? true) },
                    { immediateServerSync: true },
                  )
                }
                title="Alinhar tokens à grade (Snap to Grid — segure Shift para mover livre)"
                className={`h-8 px-2 rounded-md border text-xs font-semibold inline-flex items-center gap-1 cursor-pointer ${
                  (activeMap.snapToGrid ?? true)
                    ? 'bg-brass-soft border-brass text-brass'
                    : 'bg-inset border-subtle text-ink-secondary'
                }`}
              >
                <Magnet className="w-3.5 h-3.5" />
                <span className="hidden xl:inline">Snap</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setSidePanelOpen(true);
                  setSideTab('grid');
                }}
                title="Configurações da Grade (G)"
                className={`h-8 px-2 rounded-md border text-xs font-semibold inline-flex items-center gap-1 cursor-pointer ${
                  sidePanelOpen && sideTab === 'grid'
                    ? 'bg-brass-soft border-brass text-brass'
                    : 'bg-inset border-subtle text-ink-secondary hover:text-ink'
                }`}
              >
                <Grid className="w-3.5 h-3.5" />
              </button>
            </>
          )}

          {isGm && (
            <>
              <button
                type="button"
                onClick={() => setSidePanelOpen((v) => !v)}
                title={sidePanelOpen ? 'Recolher painel lateral' : 'Expandir painel lateral'}
                className="h-8 px-2 rounded-md border border-strong bg-inset text-ink-secondary hover:text-ink inline-flex items-center gap-1 text-xs font-semibold cursor-pointer"
              >
                {sidePanelOpen ? (
                  <PanelRightClose className="w-3.5 h-3.5" />
                ) : (
                  <PanelRightOpen className="w-3.5 h-3.5" />
                )}
                <span className="hidden lg:inline">Painel</span>
              </button>

              <Button
                variant="secondary"
                size="sm"
                icon={<Monitor className="w-3.5 h-3.5 text-brass" />}
                onClick={() =>
                  window.open(
                    `/sala/${encodeURIComponent(campaignId)}/projecao`,
                    `mesaviva-projecao-${campaignId}`,
                    'noopener,noreferrer',
                  )
                }
                title="Abrir projeção limpa da mesa"
              >
                <span className="hidden lg:inline">Projeção</span>
              </Button>
            </>
          )}

          {/* Jogador: Snap (preferência local) + Painel de Meus Tokens/Inspetor */}
          {!isGm && activeMap && (
            <>
              <button
                type="button"
                onClick={() =>
                  setPlayerSnapOverride((prev) => !(prev ?? (activeMap.snapToGrid ?? true)))
                }
                title="Alinhar seus tokens à grade (Snap — segure Shift para mover livre)"
                className={`h-8 px-2 rounded-md border text-xs font-semibold inline-flex items-center gap-1 cursor-pointer ${
                  effectiveSnap
                    ? 'bg-brass-soft border-brass text-brass'
                    : 'bg-inset border-subtle text-ink-secondary'
                }`}
              >
                <Magnet className="w-3.5 h-3.5" />
                <span className="hidden xl:inline">Snap</span>
              </button>

              <button
                type="button"
                onClick={() => setPlayerPanelOpen((v) => !v)}
                title={playerPanelOpen ? 'Recolher painel de tokens' : 'Meus Tokens / Inspetor'}
                className={`h-8 px-2 rounded-md border text-xs font-semibold inline-flex items-center gap-1 cursor-pointer ${
                  playerPanelOpen
                    ? 'bg-brass-soft border-brass text-brass'
                    : 'border-strong bg-inset text-ink-secondary hover:text-ink'
                }`}
              >
                {playerPanelOpen ? (
                  <PanelRightClose className="w-3.5 h-3.5" />
                ) : (
                  <PanelRightOpen className="w-3.5 h-3.5" />
                )}
                <span className="hidden lg:inline">Painel</span>
              </button>
            </>
          )}

          <Button
            variant={expanded ? 'danger' : 'primary'}
            size="sm"
            icon={expanded ? <Minimize2 className="w-3.5 h-3.5" /> : <Maximize2 className="w-3.5 h-3.5" />}
            onClick={() => setExpanded((v) => !v)}
            title={expanded ? 'Reduzir Mapa (ESC)' : 'Expandir Mapa em Tela Cheia'}
          >
            <span>{expanded ? 'Fechar' : 'Expandir'}</span>
          </Button>
        </div>
      </div>

      {/* Sub-barra contextual de Névoa ou Desenho (exclusivo do Mestre) */}
      {isGm && activeMap && (isFogTool || tool === 'draw') && (
        <div className="px-3 py-2 rounded-md bg-surface border border-subtle flex flex-wrap items-center justify-between gap-3 text-xs text-ink-secondary shrink-0">
          {isFogTool ? (
            <div className="flex flex-wrap items-center gap-3">
              <span className="inline-flex items-center gap-1 font-bold text-ink">
                <CloudFog className="w-3.5 h-3.5 text-brass" /> Névoa de Guerra
              </span>
              <label className="flex items-center gap-2">
                <span>Pincel:</span>
                <input
                  type="range"
                  min={20}
                  max={180}
                  value={brushRadius}
                  onChange={(e) => setBrushRadius(Number(e.target.value))}
                  className="w-24 accent-brass"
                />
                <span className="tabular-stat text-ink">{brushRadius}px</span>
              </label>
              <Button variant="ghost" size="sm" onClick={() => fogRef.current?.fillAll()}>
                Cobrir Tudo
              </Button>
              <Button variant="ghost" size="sm" onClick={() => fogRef.current?.clearAll()}>
                Revelar Tudo
              </Button>
              <Button
                variant="ghost"
                size="sm"
                onClick={() =>
                  void patchMap({ fogEnabled: !activeMap.fogEnabled }, { immediateServerSync: true })
                }
              >
                {activeMap.fogEnabled ? 'Desativar Névoa' : 'Ativar Névoa'}
              </Button>
            </div>
          ) : (
            <div className="flex flex-wrap items-center gap-3">
              <span className="font-bold text-ink">Marcação Tática:</span>
              <div className="flex items-center gap-1 bg-inset p-0.5 rounded border border-subtle">
                {(
                  [
                    { id: 'freehand', label: 'Pincel', icon: <PenTool className="w-3 h-3" /> },
                    { id: 'circle', label: 'Área', icon: <Circle className="w-3 h-3" /> },
                    { id: 'line', label: 'Linha', icon: <Slash className="w-3 h-3" /> },
                  ] as { id: DrawShape; label: string; icon: React.ReactNode }[]
                ).map((sh) => (
                  <button
                    key={sh.id}
                    type="button"
                    onClick={() => setDrawShape(sh.id)}
                    className={`px-2 py-1 rounded text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer ${
                      drawShape === sh.id ? 'bg-brass text-canvas' : 'text-ink-secondary hover:text-ink'
                    }`}
                  >
                    {sh.icon}
                    {sh.label}
                  </button>
                ))}
              </div>

              <div className="flex items-center gap-1.5">
                {DRAW_COLORS.map((c) => (
                  <button
                    key={c}
                    type="button"
                    onClick={() => setDrawColor(c)}
                    className={`w-5 h-5 rounded-full cursor-pointer ${
                      drawColor === c ? 'ring-2 ring-ink scale-110' : ''
                    }`}
                    style={{ backgroundColor: c }}
                  />
                ))}
              </div>

              {(activeMap.drawings?.length ?? 0) > 0 && (
                <Button
                  variant="ghost"
                  size="sm"
                  icon={<Trash2 className="w-3.5 h-3.5" />}
                  onClick={() => void patchMap({ drawings: [] }, { immediateServerSync: true })}
                >
                  Limpar marcações ({activeMap.drawings?.length})
                </Button>
              )}
            </div>
          )}
        </div>
      )}

      {/* Área Principal: Viewport do Mapa + Drawer Lateral Recolhível */}
      <div className="flex-1 flex gap-2.5 min-h-0 relative">
        <div
          ref={viewportRef}
          onPointerDown={handleViewportPointerDown}
          onPointerMove={handleViewportPointerMove}
          onPointerUp={handleViewportPointerUp}
          onPointerCancel={handleViewportPointerUp}
          className={`relative flex-1 rounded-lg overflow-hidden bg-[#11100E] border border-strong tactical-surface ${
            spacePressed || tool === 'pan'
              ? 'cursor-grab active:cursor-grabbing'
              : tool === 'ruler' || tool === 'draw'
                ? 'cursor-crosshair'
                : 'cursor-default'
          }`}
        >
          {!activeMap && (
            <div className="absolute inset-0 flex flex-col items-center justify-center p-6 text-center space-y-3">
              <MapIcon className="w-8 h-8 text-brass" />
              <div className="space-y-1 max-w-sm">
                <p className="text-sm font-bold text-ink">
                  {isGm
                    ? 'Nenhum mapa criado nesta campanha'
                    : 'Nenhum mapa adicionado pelo Mestre nesta mesa ainda.'}
                </p>
                <p className="text-xs text-ink-secondary leading-relaxed">
                  {isGm
                    ? 'Clique em "Novo Mapa" acima para subir uma imagem de cenário. Ele será exibido automaticamente para todos os jogadores.'
                    : 'Assim que o Mestre adicionar um mapa à campanha, ele aparecerá aqui automaticamente em tempo real.'}
                </p>
              </div>
              {isGm && (
                <Button
                  variant="primary"
                  size="sm"
                  icon={<ImagePlus className="w-3.5 h-3.5" />}
                  onClick={() => mapUploadRef.current?.click()}
                >
                  Novo Mapa
                </Button>
              )}
            </div>
          )}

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
              {/* Fundo do Mapa */}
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

              {/* Grade Vetorial SVG com Offset Fino X/Y */}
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
                      x={activeMap.gridOffsetX ?? 0}
                      y={activeMap.gridOffsetY ?? 0}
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

              {/* Camada de Marcações Táticas (Desenho / Área de Magia / Linhas) */}
              {allDrawings.length > 0 && (
                <svg className="absolute inset-0 w-full h-full z-15 pointer-events-none">
                  {allDrawings.map((st) => {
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

              {/* Camada de Tokens com Permissões Estritas */}
              <TokenLayer
                tokens={activeMap.tokens}
                gridSize={activeMap.gridSize}
                gridOffsetX={activeMap.gridOffsetX ?? 0}
                gridOffsetY={activeMap.gridOffsetY ?? 0}
                snapToGrid={effectiveSnap}
                scale={scale}
                selectedTokenId={selectedTokenId}
                activeTurnSourceId={activeTurnCombatant?.sourceId ?? null}
                activeTurnName={activeTurnCombatant?.name ?? null}
                interactive={tool === 'select' && !spacePressed}
                isPlayerView={!isGm}
                canControlTokenFn={(tok) => canControlToken(tok, mapSession)}
                onSelectToken={(id) => {
                  setSelectedTokenId(id);
                  if (id) {
                    const isDesktop = typeof window === 'undefined' || window.innerWidth >= 768;
                    if (isDesktop) {
                      if (isGm) {
                        setSidePanelOpen(true);
                        setSideTab('inspector');
                      } else {
                        setPlayerPanelOpen(true);
                        setPlayerPanelTab('inspector');
                      }
                    }
                  }
                }}
                onMoveToken={handleMoveToken}
              />

              {/* Camada de Névoa de Guerra (interativa apenas para o Mestre) */}
              <FogCanvas
                ref={fogRef}
                width={activeMap.width}
                height={activeMap.height}
                enabled={activeMap.fogEnabled}
                fogMaskBlobId={activeMap.fogMaskBlobId}
                interactive={isGm && isFogTool}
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

          {/* Medição da Régua */}
          {rulerStats && (
            <div className="absolute top-3 left-1/2 -translate-x-1/2 z-40 px-4 py-2 rounded-md bg-canvas border border-brass text-xs font-bold text-brass tabular-stat pointer-events-none">
              {rulerStats.meters} m • {rulerStats.feet} pés ({rulerStats.squares} quad.)
            </div>
          )}

          {/* Mini barra flutuante no mobile quando um token é selecionado com 1 toque */}
          {selectedToken && (isGm || canControlToken(selectedToken, mapSession)) && (
            <div
              className="md:hidden absolute bottom-14 left-1/2 -translate-x-1/2 z-30 flex items-center gap-2 px-3 py-1.5 rounded-lg bg-surface border border-brass text-xs shadow-xl max-w-[calc(100%-1.5rem)]"
              onPointerDown={(e) => e.stopPropagation()}
            >
              <span
                className="w-2.5 h-2.5 rounded-full shrink-0"
                style={{ backgroundColor: selectedToken.borderColor }}
              />
              <span className="font-bold text-ink truncate max-w-[130px]">
                {selectedToken.label}
              </span>
              <button
                type="button"
                onClick={() => {
                  if (isGm) {
                    setSidePanelOpen(true);
                    setSideTab('inspector');
                  } else {
                    setPlayerPanelOpen(true);
                    setPlayerPanelTab('inspector');
                  }
                }}
                className="h-7 px-2.5 rounded bg-brass text-canvas font-bold shrink-0 cursor-pointer"
              >
                Inspecionar
              </button>
              <button
                type="button"
                onClick={() => setSelectedTokenId(null)}
                aria-label="Desselecionar token"
                className="w-7 h-7 rounded bg-inset text-ink-secondary flex items-center justify-center shrink-0 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          {/* Controles Rápidos de Zoom no canto inferior esquerdo */}
          <div
            className="absolute bottom-3 left-3 z-30 flex items-center gap-1 p-1 rounded-md bg-surface border border-strong text-xs"
            onPointerDown={(e) => e.stopPropagation()}
          >
            <button
              type="button"
              onClick={() => setScale((s) => Math.max(MIN_SCALE, Number((s - 0.15).toFixed(2))))}
              title="Diminuir zoom"
              className="w-7 h-7 rounded bg-inset hover:bg-elevated flex items-center justify-center text-ink cursor-pointer"
            >
              <ZoomOut className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => setScale(1)}
              title="Resetar para 100%"
              className="px-2 h-7 rounded hover:bg-elevated font-bold text-ink tabular-stat cursor-pointer"
            >
              {Math.round(scale * 100)}%
            </button>
            <button
              type="button"
              onClick={() => setScale((s) => Math.min(MAX_SCALE, Number((s + 0.15).toFixed(2))))}
              title="Aumentar zoom"
              className="w-7 h-7 rounded bg-inset hover:bg-elevated flex items-center justify-center text-ink cursor-pointer"
            >
              <ZoomIn className="w-3.5 h-3.5" />
            </button>
            <span className="h-4 w-px bg-subtle mx-0.5" />
            <button
              type="button"
              onClick={() => fitMapToViewport()}
              title="Ajustar mapa à tela"
              className="px-2 h-7 rounded bg-inset hover:bg-elevated font-semibold text-brass cursor-pointer"
            >
              Fit
            </button>
          </div>
        </div>

        {/* Drawer Lateral Recolhível (Desktop: sidebar | Mobile: Bottom Sheet) */}
        {isGm && sidePanelOpen && activeMap && (
          <aside className="fixed inset-x-0 bottom-0 z-40 max-h-[75dvh] rounded-t-xl border-t border-strong bg-surface flex flex-col overflow-hidden safe-pb shadow-2xl md:static md:inset-auto md:z-auto md:w-[280px] md:max-h-none md:shrink-0 md:rounded-lg md:border md:shadow-none">
            {/* Cabeçalho mobile do Bottom Sheet */}
            <div className="md:hidden flex items-center justify-between px-3.5 py-2 border-b border-subtle bg-inset shrink-0">
              <span className="text-xs font-extrabold uppercase tracking-wider text-ink-secondary">
                Controles do Mapa
              </span>
              <button
                type="button"
                onClick={() => setSidePanelOpen(false)}
                aria-label="Fechar painel do mapa"
                className="w-8 h-8 rounded-md bg-surface border border-strong text-ink-secondary flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Abas do Drawer */}
            <div className="grid grid-cols-3 border-b border-subtle bg-inset text-[11px] font-bold">
              {(
                [
                  { id: 'tokens', label: 'Tokens' },
                  { id: 'inspector', label: 'Inspetor' },
                  { id: 'grid', label: 'Grade' },
                ] as const
              ).map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setSideTab(t.id)}
                  className={`py-2.5 text-center border-b-2 cursor-pointer transition-colors ${
                    sideTab === t.id
                      ? 'border-brass text-brass bg-surface'
                      : 'border-transparent text-ink-secondary hover:text-ink'
                  }`}
                >
                  {t.label}
                </button>
              ))}
            </div>

            <div className="flex-1 overflow-y-auto p-3.5 space-y-4">
              {/* ABA TOKENS: Adicionar Jogadores, Monstros ou Marcador Genérico no centro visível */}
              {sideTab === 'tokens' && (
                <>
                  <div className="space-y-2">
                    <span className="text-[11px] font-bold uppercase tracking-wider text-brass flex items-center gap-1.5">
                      <Users className="w-3.5 h-3.5" /> Jogadores ({characters?.length ?? 0})
                    </span>
                    {(characters ?? []).length === 0 ? (
                      <p className="text-xs text-ink-muted">Nenhum jogador nesta campanha.</p>
                    ) : (
                      <div className="space-y-1.5">
                        {(characters ?? []).map((ch) => (
                          <button
                            key={ch.id}
                            type="button"
                            onClick={() =>
                              void addTokenAtVisibleCenter({
                                label: ch.name.split(' ')[0],
                                kind: 'player',
                                sourceId: ch.id,
                                ownerCharacterId: ch.id,
                                size: ch.tokenSize ?? 'medium',
                                borderColor: ch.avatarColor,
                                avatarBlobId: ch.tokenBlobId ?? ch.avatarBlobId,
                                imageUrl: ch.tokenUrl ?? ch.avatarUrl,
                                conditions: ch.conditions,
                                hidden: false,
                              })
                            }
                            className="w-full px-2.5 py-2 rounded-md bg-inset hover:bg-elevated border border-subtle hover:border-brass flex items-center justify-between gap-2 text-xs text-left cursor-pointer"
                          >
                            <span className="font-semibold text-ink truncate">{ch.name}</span>
                            <Plus className="w-3.5 h-3.5 text-brass shrink-0" />
                          </button>
                        ))}
                      </div>
                    )}
                  </div>

                  <div className="space-y-2 pt-3 border-t border-subtle">
                    <span className="text-[11px] font-bold uppercase tracking-wider text-[#E88A87] block">
                      Bestiário ({monsters?.length ?? 0})
                    </span>
                    <div className="space-y-1.5 max-h-40 overflow-y-auto pr-0.5">
                      {(monsters ?? []).map((m) => {
                        const mapSize: TokenSize =
                          m.size === 'Miúdo'
                            ? 'tiny'
                            : m.size === 'Pequeno'
                              ? 'small'
                              : m.size === 'Grande'
                                ? 'large'
                                : m.size === 'Enorme'
                                  ? 'huge'
                                  : m.size === 'Imenso'
                                    ? 'gargantuan'
                                    : 'medium';
                        return (
                          <button
                            key={m.id}
                            type="button"
                            onClick={() =>
                              void addTokenAtVisibleCenter({
                                label: m.name,
                                kind: 'monster',
                                sourceId: m.id,
                                size: mapSize,
                                borderColor: m.tokenColor,
                                avatarBlobId: m.avatarBlobId,
                                hpCurrent: m.hpMax,
                                hpMax: m.hpMax,
                                conditions: [],
                                hidden: false,
                              })
                            }
                            className="w-full px-2.5 py-2 rounded-md bg-inset hover:bg-elevated border border-subtle hover:border-crimson flex items-center justify-between gap-2 text-xs text-left cursor-pointer"
                          >
                            <span className="font-semibold text-ink truncate">{m.name}</span>
                            <Plus className="w-3.5 h-3.5 text-[#E88A87] shrink-0" />
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {/* Marcador / NPC Genérico */}
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      if (!customTokenLabel.trim()) return;
                      void addTokenAtVisibleCenter({
                        label: customTokenLabel.trim(),
                        kind: 'npc',
                        size: customTokenSize,
                        borderColor: customTokenColor,
                        hpCurrent: 10,
                        hpMax: 10,
                        conditions: [],
                        hidden: false,
                      });
                      setCustomTokenLabel('');
                    }}
                    className="space-y-2.5 pt-3 border-t border-subtle"
                  >
                    <span className="text-[11px] font-bold uppercase tracking-wider text-ink-secondary block">
                      Novo Marcador / NPC
                    </span>
                    <Input
                      placeholder="Ex: Guarda, Baú, Armadilha..."
                      value={customTokenLabel}
                      onChange={(e) => setCustomTokenLabel(e.target.value)}
                      required
                    />
                    <select
                      value={customTokenSize}
                      onChange={(e) => setCustomTokenSize(e.target.value as TokenSize)}
                      className="w-full h-9 rounded-md bg-inset border border-strong px-2.5 text-xs text-ink"
                    >
                      <option value="tiny">Miúdo (1x1)</option>
                      <option value="small">Pequeno (1x1)</option>
                      <option value="medium">Médio (1x1)</option>
                      <option value="large">Grande (2x2)</option>
                      <option value="huge">Enorme (3x3)</option>
                      <option value="gargantuan">Colossal (4x4)</option>
                    </select>
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex gap-1.5">
                        {TOKEN_COLORS.slice(0, 5).map((c) => (
                          <button
                            key={c}
                            type="button"
                            onClick={() => setCustomTokenColor(c)}
                            className={`w-5 h-5 rounded cursor-pointer ${
                              customTokenColor === c ? 'ring-2 ring-ink' : ''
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
                </>
              )}

              {/* ABA INSPETOR DO TOKEN SELECIONADO */}
              {sideTab === 'inspector' && (
                <>
                  {selectedToken ? (
                    <div className="space-y-3">
                      <div className="flex items-center justify-between">
                        <Badge variant="gold">{selectedToken.kind.toUpperCase()}</Badge>
                        <button
                          type="button"
                          onClick={() => setSelectedTokenId(null)}
                          className="p-1 text-ink-muted hover:text-ink cursor-pointer"
                        >
                          <X className="w-4 h-4" />
                        </button>
                      </div>

                      <Input
                        label="Rótulo / Nome"
                        value={gmLabelDraft ?? selectedToken.label}
                        onFocus={() => {
                          gmLabelFocusedRef.current = true;
                        }}
                        onChange={(e) => handleGmLabelChange(e.target.value)}
                        onBlur={() => {
                          gmLabelFocusedRef.current = false;
                          commitGmLabel(); // flush imediato
                        }}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            e.currentTarget.blur(); // commitGmLabel roda via onBlur
                          }
                        }}
                        maxLength={60}
                        className="max-md:text-base"
                      />

                      {/* Dono do Token (para tokens de Jogador) */}
                      {selectedToken.kind === 'player' && (
                        <label className="block space-y-1">
                          <span className="text-xs font-semibold text-ink-secondary">
                            Personagem Dono (controle do jogador)
                          </span>
                          <select
                            value={selectedToken.ownerCharacterId ?? selectedToken.sourceId ?? ''}
                            onChange={(e) =>
                              updateSelectedToken({
                                ownerCharacterId: e.target.value || null,
                                sourceId: e.target.value || undefined,
                              })
                            }
                            className="w-full h-9 rounded-md bg-inset border border-strong px-2.5 text-xs text-ink"
                          >
                            <option value="">Somente Mestre</option>
                            {(characters ?? []).map((ch) => (
                              <option key={ch.id} value={ch.id}>
                                {ch.name} ({ch.className} Nv. {ch.level})
                              </option>
                            ))}
                          </select>
                        </label>
                      )}

                      {/* PV Rápido (Mestre — nunca exibido em /mesa) */}
                      {selectedToken.kind !== 'player' && (
                        <div className="p-2.5 rounded-md bg-inset border border-subtle space-y-2">
                          <div className="flex items-center justify-between text-xs">
                            <span className="inline-flex items-center gap-1 font-bold text-[#E88A87]">
                              <Heart className="w-3.5 h-3.5" /> PV (Só Mestre)
                            </span>
                            <span className="font-bold tabular-stat text-ink">
                              {selectedToken.hpCurrent ?? 10}/{selectedToken.hpMax ?? 10}
                            </span>
                          </div>
                          <div className="grid grid-cols-4 gap-1">
                            {[-5, -1, 1, 5].map((delta) => (
                              <button
                                key={delta}
                                type="button"
                                onClick={() => {
                                  const max = selectedToken.hpMax ?? 10;
                                  const cur = selectedToken.hpCurrent ?? max;
                                  updateSelectedToken({
                                    hpCurrent: Math.max(0, Math.min(max, cur + delta)),
                                    hpMax: max,
                                  });
                                }}
                                className={`h-7 rounded text-xs font-bold tabular-stat cursor-pointer ${
                                  delta < 0
                                    ? 'bg-crimson text-ink'
                                    : 'bg-verdigris text-ink'
                                }`}
                              >
                                {delta > 0 ? `+${delta}` : delta}
                              </button>
                            ))}
                          </div>
                        </div>
                      )}

                      {/* Tamanho na Grade */}
                      <div className="space-y-1">
                        <span className="text-xs font-semibold text-ink-secondary">
                          Tamanho na Grade
                        </span>
                        <div className="grid grid-cols-2 gap-1.5">
                          {(
                            [
                              { id: 'tiny', label: 'Miúdo 1x1' },
                              { id: 'small', label: 'Pequeno 1x1' },
                              { id: 'medium', label: 'Médio 1x1' },
                              { id: 'large', label: 'Grande 2x2' },
                              { id: 'huge', label: 'Enorme 3x3' },
                              { id: 'gargantuan', label: 'Colossal 4x4' },
                            ] as { id: TokenSize; label: string }[]
                          ).map((sz) => (
                            <button
                              key={sz.id}
                              type="button"
                              onClick={() => updateSelectedToken({ size: sz.id })}
                              className={`py-1.5 rounded text-[11px] font-semibold border cursor-pointer ${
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

                      {/* Cor da borda */}
                      <div className="space-y-1">
                        <span className="text-xs font-semibold text-ink-secondary">Cor da Borda</span>
                        <div className="flex flex-wrap gap-1.5">
                          {TOKEN_COLORS.map((c) => (
                            <button
                              key={c}
                              type="button"
                              onClick={() => updateSelectedToken({ borderColor: c })}
                              className={`w-6 h-6 rounded cursor-pointer ${
                                selectedToken.borderColor === c ? 'ring-2 ring-ink scale-110' : ''
                              }`}
                              style={{ backgroundColor: c }}
                            />
                          ))}
                        </div>
                      </div>

                      {/* Trocar imagem do token (upload real) */}
                      <div className="flex items-center justify-between gap-2 pt-1">
                        <Button
                          variant="secondary"
                          size="sm"
                          fullWidth
                          icon={<Upload className="w-3.5 h-3.5" />}
                          onClick={() => tokenImageUploadRef.current?.click()}
                        >
                          Trocar Imagem
                        </Button>
                        <input
                          ref={tokenImageUploadRef}
                          type="file"
                          accept="image/*"
                          className="hidden"
                          onChange={handleUploadSelectedTokenImage}
                        />
                      </div>

                      {/* Visibilidade /mesa */}
                      <div className="flex items-center justify-between pt-1">
                        <span className="text-xs text-ink-secondary">Na Tela /mesa</span>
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

                      {/* Condições */}
                      <div className="space-y-1.5 pt-2 border-t border-subtle">
                        <span className="text-xs font-semibold text-ink-secondary">Condições</span>
                        <div className="flex flex-wrap gap-1">
                          {ALL_CONDITIONS.slice(0, 12).map((cond: ConditionName) => {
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
                        Remover do Mapa
                      </Button>
                    </div>
                  ) : (
                    <div className="space-y-2">
                      <p className="text-xs text-ink-muted">
                        Clique em um token no mapa ou selecione abaixo para editar:
                      </p>
                      {(activeMap?.tokens ?? []).map((t) => (
                        <button
                          key={t.id}
                          type="button"
                          onClick={() => setSelectedTokenId(t.id)}
                          className="w-full flex items-center justify-between px-2.5 py-2 rounded-md bg-inset border border-subtle hover:border-brass text-xs text-left cursor-pointer"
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
                    </div>
                  )}
                </>
              )}

              {/* ABA CONFIGURAÇÕES DA GRADE (G) */}
              {sideTab === 'grid' && activeMap && (
                <div className="space-y-4 text-xs">
                  <label className="flex items-center justify-between cursor-pointer">
                    <span className="font-semibold text-ink">Exibir Grade</span>
                    <input
                      type="checkbox"
                      checked={activeMap.gridEnabled}
                      onChange={(e) =>
                        void patchMap({ gridEnabled: e.target.checked }, { immediateServerSync: true })
                      }
                      className="accent-brass"
                    />
                  </label>

                  <label className="flex items-center justify-between cursor-pointer">
                    <span className="font-semibold text-ink">Alinhar à Grade (Snap)</span>
                    <input
                      type="checkbox"
                      checked={activeMap.snapToGrid ?? true}
                      onChange={(e) =>
                        void patchMap({ snapToGrid: e.target.checked }, { immediateServerSync: true })
                      }
                      className="accent-brass"
                    />
                  </label>

                  <div className="space-y-1">
                    <div className="flex justify-between text-ink-secondary">
                      <span>Tamanho da Célula</span>
                      <span className="tabular-stat text-ink font-bold">{activeMap.gridSize}px</span>
                    </div>
                    <input
                      type="range"
                      min={24}
                      max={160}
                      value={activeMap.gridSize}
                      onChange={(e) => void patchMap({ gridSize: Number(e.target.value) })}
                      className="w-full accent-brass"
                    />
                  </div>

                  <div className="space-y-1">
                    <div className="flex justify-between text-ink-secondary">
                      <span>Opacidade</span>
                      <span className="tabular-stat text-ink font-bold">
                        {Math.round(activeMap.gridOpacity * 100)}%
                      </span>
                    </div>
                    <input
                      type="range"
                      min={0.05}
                      max={0.9}
                      step={0.05}
                      value={activeMap.gridOpacity}
                      onChange={(e) => void patchMap({ gridOpacity: Number(e.target.value) })}
                      className="w-full accent-brass"
                    />
                  </div>

                  {/* Ajuste fino Offset X / Y */}
                  <div className="grid grid-cols-2 gap-2 pt-2 border-t border-subtle">
                    <label className="space-y-1">
                      <span className="text-ink-secondary block">Offset X (px)</span>
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() =>
                            void patchMap({ gridOffsetX: (activeMap.gridOffsetX ?? 0) - 2 })
                          }
                          className="w-7 h-7 rounded bg-inset border border-strong flex items-center justify-center cursor-pointer"
                        >
                          <Minus className="w-3 h-3" />
                        </button>
                        <span className="flex-1 text-center font-bold tabular-stat">
                          {activeMap.gridOffsetX ?? 0}
                        </span>
                        <button
                          type="button"
                          onClick={() =>
                            void patchMap({ gridOffsetX: (activeMap.gridOffsetX ?? 0) + 2 })
                          }
                          className="w-7 h-7 rounded bg-inset border border-strong flex items-center justify-center cursor-pointer"
                        >
                          <Plus className="w-3 h-3" />
                        </button>
                      </div>
                    </label>

                    <label className="space-y-1">
                      <span className="text-ink-secondary block">Offset Y (px)</span>
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() =>
                            void patchMap({ gridOffsetY: (activeMap.gridOffsetY ?? 0) - 2 })
                          }
                          className="w-7 h-7 rounded bg-inset border border-strong flex items-center justify-center cursor-pointer"
                        >
                          <Minus className="w-3 h-3" />
                        </button>
                        <span className="flex-1 text-center font-bold tabular-stat">
                          {activeMap.gridOffsetY ?? 0}
                        </span>
                        <button
                          type="button"
                          onClick={() =>
                            void patchMap({ gridOffsetY: (activeMap.gridOffsetY ?? 0) + 2 })
                          }
                          className="w-7 h-7 rounded bg-inset border border-strong flex items-center justify-center cursor-pointer"
                        >
                          <Plus className="w-3 h-3" />
                        </button>
                      </div>
                    </label>
                  </div>

                  <div className="space-y-1.5 pt-2 border-t border-subtle">
                    <span className="text-ink-secondary block">Cor da Grade</span>
                    <div className="flex flex-wrap gap-1.5">
                      {['#A69D8F', '#FFFFFF', '#C99A3E', '#4C738F', '#11100E'].map((c) => (
                        <button
                          key={c}
                          type="button"
                          onClick={() =>
                            void patchMap({ gridColor: c }, { immediateServerSync: true })
                          }
                          className={`w-6 h-6 rounded border border-strong cursor-pointer ${
                            activeMap.gridColor === c ? 'ring-2 ring-brass' : ''
                          }`}
                          style={{ backgroundColor: c }}
                        />
                      ))}
                    </div>
                  </div>

                  <label className="flex items-center justify-between pt-2 border-t border-subtle cursor-pointer">
                    <span className="text-ink">Iniciativa na TV (/mesa)</span>
                    <input
                      type="checkbox"
                      checked={showInitiativeOnTv}
                      onChange={(e) => setShowInitiativeOnTv(e.target.checked)}
                      className="accent-brass"
                    />
                  </label>
                </div>
              )}
            </div>
          </aside>
        )}

        {/* Painel lateral do JOGADOR — somente Meus Tokens e Inspetor.
            O token selecionado só é passado quando pertence ao jogador
            (canControlToken); caso contrário o Inspetor mostra o estado neutro. */}
        {!isGm && playerPanelOpen && activeMap && (
          <PlayerTokenPanel
            map={activeMap}
            session={mapSession}
            activeCharacter={activeCharacter}
            selectedToken={
              selectedToken && canControlToken(selectedToken, mapSession) ? selectedToken : null
            }
            tab={playerPanelTab}
            onTabChange={setPlayerPanelTab}
            busy={playerTokensBusy}
            onPlaceCharacterToken={() => void placeCharacterToken()}
            onCenterToken={centerOnToken}
            onSelectToken={(id) => {
              setSelectedTokenId(id);
              if (id) setPlayerPanelTab('inspector');
            }}
            onCreateToken={(draft) => void createPlayerToken(draft)}
            onUpdateToken={(tokenId, patch) => void updatePlayerToken(tokenId, patch)}
            onRemoveToken={(tokenId) => void removePlayerToken(tokenId)}
            onUploadImage={(tokenId, file) => void handleUploadPlayerTokenImage(tokenId, file)}
          />
        )}
      </div>

      {/* Feedback visual rápido de transmissão/exclusão */}
      {mapNotice && (
        <div className="fixed bottom-5 right-5 z-50 px-4 py-2.5 rounded-lg bg-surface border border-brass text-xs font-semibold text-ink shadow-lg">
          {mapNotice}
        </div>
      )}

      {/* Modal de Confirmação de Exclusão de Mapa (Exclusivo do Mestre) */}
      {isGm && (
        <Modal
          open={deleteModalOpen}
          onClose={() => {
            if (!deletingMap) setDeleteModalOpen(false);
          }}
          title="Apagar Mapa"
          subtitle="Esta ação remove o mapa e sua imagem permanentemente."
          size="sm"
        >
          <div className="space-y-4">
            <div className="p-3 rounded-md bg-inset border border-subtle space-y-1.5">
              <div className="text-sm font-bold text-ink">{activeMap?.name}</div>
              <p className="text-xs text-ink-secondary">
                Tokens, grade, névoa de guerra e marcações deste mapa serão apagados. A mesa mudará
                automaticamente para o próximo mapa disponível.
              </p>
            </div>

            <div className="flex justify-end gap-2 pt-1">
              <Button
                variant="secondary"
                size="sm"
                disabled={deletingMap}
                onClick={() => setDeleteModalOpen(false)}
              >
                Cancelar
              </Button>
              <Button
                variant="danger"
                size="sm"
                disabled={deletingMap}
                icon={
                  deletingMap ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Trash2 className="w-3.5 h-3.5" />
                  )
                }
                onClick={() => void handleConfirmDeleteMap()}
              >
                {deletingMap ? 'Apagando...' : 'Apagar Mapa'}
              </Button>
            </div>
          </div>
        </Modal>
      )}
    </div>
  );
}
