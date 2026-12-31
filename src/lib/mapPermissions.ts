import type { MapToken, TacticalMapData } from '../types';

export interface MapSessionContext {
  role: 'gm' | 'player' | null;
  characterId?: string | null;
  playerId?: string | null;
}

export function isGmMapSession(session: MapSessionContext): boolean {
  return session.role === 'gm';
}

/**
 * Helper central de permissão de tokens reutilizado em todos os componentes de mapa.
 * - Mestre (`role === 'gm'`): controla qualquer token.
 * - Jogador (`role === 'player'`): controla EXCLUSIVAMENTE tokens com `kind === 'player'`,
 *   `hidden !== true` e cujo dono (`ownerCharacterId`, `sourceId` ou `ownerPlayerId`) corresponde a ele.
 */
export function canControlToken(token: MapToken, session: MapSessionContext): boolean {
  if (session.role === 'gm') return true;
  if (session.role !== 'player') return false;
  if (token.kind !== 'player' || token.hidden) return false;

  const myCharId = session.characterId?.trim() || '';
  const myPlayerId = session.playerId?.trim() || '';

  const hasExplicitOwner = Boolean(
    token.ownerCharacterId?.trim() ||
      token.ownerPlayerId?.trim() ||
      token.sourceId?.trim(),
  );

  // Token de jogador sem dono bloqueado pode ser movido/editado pelo jogador na mesa
  if (!hasExplicitOwner) return true;

  const matchesChar =
    Boolean(myCharId) &&
    (token.ownerCharacterId === myCharId || token.sourceId === myCharId);
  const matchesPlayer =
    Boolean(myPlayerId) &&
    (token.ownerPlayerId === myPlayerId ||
      token.ownerCharacterId === myPlayerId ||
      token.sourceId === myPlayerId);

  return matchesChar || matchesPlayer;
}

/**
 * Remove tokens ocultos (`hidden: true`) e PV de monstros/NPCs antes de transmitir
 * ou exibir o mapa para jogadores e tela de projeção.
 */
export function sanitizeMapForPlayers(map: TacticalMapData): TacticalMapData {
  return {
    ...map,
    tokens: map.tokens
      .filter((t) => !t.hidden)
      .map((t) =>
        t.kind === 'player'
          ? t
          : {
              ...t,
              hpCurrent: undefined,
              hpMax: undefined,
            },
      ),
  };
}
