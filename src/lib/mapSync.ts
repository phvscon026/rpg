import type { MapToken, TacticalMapData } from '../types';
import { canControlToken } from './mapPermissions';

export interface MapUpdateSender {
  senderRole?: 'gm' | 'player' | null;
  senderPlayerId?: string | null;
  senderCharacterId?: string | null;
}

/**
 * Indica se um broadcast `map:updated` foi originado por um jogador.
 */
export function isPlayerOriginatedUpdate(sender?: MapUpdateSender | null): boolean {
  return sender?.senderRole === 'player';
}

/**
 * AppSec: eventos `map:updated` originados por jogador SÓ podem aplicar
 * alterações em tokens cujo dono coincide com o remetente
 * (mesma regra de `canControlToken` + RPC no servidor). Tokens de mestre,
 * monstros, NPCs e outros jogadores — bem como campos de mapa (grade, névoa,
 * imagem, nome) — permanecem exatamente como o receptor já conhece (o GM é a
 * fonte da verdade para o resto do mapa).
 *
 * Criações/edições do remetente são aplicadas; remoções se refletem pela
 * ausência do token no mapa recebido. Tokens forjados (ex.: um "player" com
 * id colidindo com token alheio) são descartados.
 */
export function mergePlayerMapUpdate(
  local: TacticalMapData,
  incoming: TacticalMapData,
  sender: MapUpdateSender,
): TacticalMapData {
  const ownedBySender = (t: MapToken) =>
    canControlToken(t, {
      role: 'player',
      characterId: sender.senderCharacterId,
      playerId: sender.senderPlayerId,
    });

  const localTokens = Array.isArray(local.tokens) ? local.tokens : [];
  const incomingTokens = Array.isArray(incoming.tokens) ? incoming.tokens : [];

  // Tokens que o remetente NÃO é dono permanecem como estão localmente.
  const kept = localTokens.filter((t) => !ownedBySender(t));
  const keptIds = new Set(kept.map((t) => t.id));

  // Alterações legítimas do dono (criar/editar) — nunca sobrescreve token alheio.
  const changed = incomingTokens.filter((t) => ownedBySender(t) && !keptIds.has(t.id));

  return {
    ...local,
    tokens: [...kept, ...changed],
    updatedAt: Math.max(local.updatedAt ?? 0, incoming.updatedAt ?? 0),
  };
}