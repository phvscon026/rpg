export interface PreFilterResult {
  isMatch: boolean;
  score: number;
  matchedSignals: string[];
}

const ARMOR_CLASS_RE =
  /(?:classe\s+de\s+armadura|armor\s+class|\b(?:ca|ac)\b\s*[:\-]?\s*\d{1,2})/i;

const HIT_POINTS_RE =
  /(?:pontos\s+de\s+vida|hit\s+points|\b(?:pv|hp)\b\s*[:\-]?\s*\d{1,4})/i;

const CHALLENGE_RATING_RE =
  /(?:n[ií]vel\s+de\s+desafio|\bchallenge\b\s*[:\-]?\s*(?:0|1\/8|1\/4|1\/2|\d{1,2})|\b(?:nd|cr)\b\s*[:\-]?\s*(?:0|1\/8|1\/4|1\/2|\d{1,2}))/i;

const ABILITY_SEQUENCE_RE =
  /\b(?:for|str)\b[\s\S]{0,45}\b(?:des|dex)\b[\s\S]{0,45}\bcon\b/i;

const SPEED_RE = /(?:deslocamento|\bspeed\b)\s*[:\-]?\s*\d+/i;
const ACTIONS_RE = /(?:^|\n|\s)(?:a[çc][õo]es|actions)(?:\s|$|:)/i;

/**
 * Pré-filtro rápido bilíngue (PT-BR / EN) para evitar enviar capas, índices,
 * lore ou páginas só de arte para o modelo local.
 * Marca `isMatch: true` apenas quando atingir pelo menos 2 sinais fortes.
 */
export function isLikelyMonsterPage(pageText: string): PreFilterResult {
  const normalized = pageText.trim();
  if (normalized.length < 40) {
    return { isMatch: false, score: 0, matchedSignals: [] };
  }

  const matchedSignals: string[] = [];

  if (ARMOR_CLASS_RE.test(normalized)) {
    matchedSignals.push('armor_class');
  }
  if (HIT_POINTS_RE.test(normalized)) {
    matchedSignals.push('hit_points');
  }
  if (CHALLENGE_RATING_RE.test(normalized)) {
    matchedSignals.push('challenge_rating');
  }
  if (ABILITY_SEQUENCE_RE.test(normalized)) {
    matchedSignals.push('ability_scores');
  }
  if (SPEED_RE.test(normalized) && ACTIONS_RE.test(normalized)) {
    matchedSignals.push('speed_and_actions');
  }

  const score = matchedSignals.length;
  return {
    isMatch: score >= 2,
    score,
    matchedSignals,
  };
}
