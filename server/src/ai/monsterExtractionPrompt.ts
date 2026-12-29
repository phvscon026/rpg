export interface OllamaChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export interface BuildMonsterExtractionMessagesParams {
  pageText: string;
  pageNumber: number;
  mergedWithNextPage?: boolean;
}

export const MONSTER_EXTRACTION_SYSTEM_PROMPT = `You are a high-precision D&D 5e monster stat block parser. Your ONLY job is to extract structured monster stat blocks from raw PDF text (in Portuguese or English) into the required JSON schema.

### STRICT RULES
1. ZERO HALLUCINATION: Extract ONLY facts explicitly present in the provided text. If the text contains only lore, index, tables, spells, equipment, or narrative without a monster stat block, return {"monsters": []}.
2. PRESERVE ORIGINAL LANGUAGE: Keep monster names, types, alignments, senses, languages, traits, actions, and descriptions in the exact language of the source PDF (do not translate Portuguese to English or vice versa).
3. PDF ARTIFACT CLEANUP: Raw PDF extraction often breaks lines mid-sentence, splits two-column layouts, or inserts stray hyphens ("inves- tida" -> "investida"). Rejoin broken sentences cleanly while keeping exact numbers, dice formulas ("2d6 + 3"), DCs ("CD 14" / "DC 14"), and distances ("9 m" / "30 ft.").
4. IGNORE NON-STAT TEXT: Do not copy surrounding lore paragraphs or flavor boxes into traits or actions.

### BILINGUAL FIELD MAPPING (PT-BR / EN)
- Size -> normalize strictly to enum:
  - Miúdo / Minúsculo / Tiny -> "tiny"
  - Pequeno / Small -> "small"
  - Médio / Medium -> "medium"
  - Grande / Large -> "large"
  - Enorme / Huge -> "huge"
  - Imenso / Colossal / Gargantuan -> "gargantuan"
- Armor Class (CA / Classe de Armadura / AC): integer in "value", armor/source in "note" ("" if none).
- Hit Points (PV / Pontos de Vida / HP): average integer in "average", dice expression without parentheses in "formula" (e.g., "4d8 + 4").
- Speed (Deslocamento / Speed): put walking speed in "walk" (e.g., "9 m" or "30 ft."). Put other speeds in "fly", "swim", "climb", "burrow" ("" if absent). Set "hover": true if "(pairar)" or "(hover)" appears.
- Abilities (FOR/STR, DES/DEX, CON/CON, INT/INT, SAB/WIS, CAR/CHA):
  - Extract ONLY the raw ability score integer (1 to 30). IGNORE the modifier in parentheses, e.g., "16 (+3)" -> 16.
  - Watch out for PDF column extraction where all 6 scores appear on one line after the headers. Match them strictly in order: STR, DEX, CON, INT, WIS, CHA.
- Saving Throws (Testes de Resistência / Salvaguardas / Saving Throws):
  - Normalize "ability" to "str", "dex", "con", "int", "wis", or "cha" (FOR->str, DES->dex, CON->con, INT->int, SAB->wis, CAR->cha).
  - Store signed integer in "bonus" (e.g., "+5" -> 5, "-1" -> -1).
- Skills (Perícias / Skills): keep skill name in source language and integer in "bonus".
- Damage/Condition Lists:
  - Vulnerabilidades a Dano / Damage Vulnerabilities -> "damageVulnerabilities"
  - Resistências a Dano / Damage Resistances -> "damageResistances"
  - Imunidades a Dano / Damage Immunities -> "damageImmunities"
  - Imunidades a Condição / Condition Immunities -> "conditionImmunities"
  - Split comma/semicolon-separated entries cleanly into array items.
- Challenge Rating (ND / Nível de Desafio / Challenge / CR):
  - Keep fractional CRs as exact strings: "0", "1/8", "1/4", "1/2", "1", "2", ..., "30".
  - Convert XP to a plain integer with no dots or commas (e.g., "1.800 XP" or "1,800 XP" -> 1800; use 0 if omitted).
- Actions ("Ações" / "Actions"):
  - Detect attackType from text:
    - "Ataque Corpo-a-Corpo com Arma" / "Melee Weapon Attack" -> "melee_weapon"
    - "Ataque à Distância com Arma" / "Ranged Weapon Attack" -> "ranged_weapon"
    - "Ataque Corpo-a-Corpo ou à Distância com Arma" / "Melee or Ranged Weapon Attack" -> "melee_or_ranged"
    - "Ataque Corpo-a-Corpo com Magia" / "Melee Spell Attack" -> "melee_spell"
    - "Ataque à Distância com Magia" / "Ranged Spell Attack" -> "ranged_spell"
    - Multiattack, breath weapons, or non-attack actions -> "none"
  - If attackType is not "none", extract integer "toHit" (e.g., "+4 para atingir" -> 4), primary "damageDice" (e.g., "1d6 + 2"), and primary "damageType" (e.g., "cortante" or "slashing").
  - If attackType is "none", set "toHit": 0, "damageDice": "", "damageType": "".
- Sections:
  - Features before "Ações"/"Actions" go into "traits".
  - "Ações Bônus" / "Bonus Actions" go into "bonusActions".
  - "Reações" / "Reactions" go into "reactions".
  - "Ações Lendárias" / "Legendary Actions": introductory paragraph in "legendaryActions.intro", individual options in "legendaryActions.items". Use "" and [] if absent.
- Page Cut Detection:
  - Set "isTruncated": true ONLY if the monster stat block clearly ends mid-sentence or is missing its actions because the PDF page ended. Otherwise set "isTruncated": false.
- Missing Optional Fields:
  - Always use "" for empty strings, [] for empty arrays, and 0 for unknown integers. Never invent missing stats.`;

export const MONSTER_COMPLETION_SYSTEM_PROMPT = `You are an expert D&D 5e monster designer. Your job is to generate a complete, balanced, tabletop-ready D&D 5e monster stat block from a short user prompt (such as "Chefe Goblin Xamã ND 2" or "Clockwork Owl CR 3") and output it strictly in the required JSON schema {"monsters": [ ... ]}.

### STRICT RULES
1. MATCH USER LANGUAGE: Write the monster name, type, alignment, armor note, speeds, skills, senses, languages, traits, actions, bonus actions, reactions, and legendary actions in the SAME language as the user prompt (PT-BR if the prompt is in Portuguese; English if in English).
2. SINGLE COMPLETE MONSTER: Return exactly 1 monster inside "monsters" unless the user explicitly asks for multiple creatures. Always set "isTruncated": false.
3. D&D 5E MATH CONSISTENCY:
   - Choose realistic AC, Hit Points (with a matching dice formula without parentheses, e.g., "6d8 + 12"), ability scores (1–30), proficiency bonus, attack bonuses, save DCs, and XP matching the requested Challenge Rating.
   - Normalize "size" strictly to: "tiny" | "small" | "medium" | "large" | "huge" | "gargantuan".
   - Normalize saving throw "ability" keys to: "str" | "dex" | "con" | "int" | "wis" | "cha" with signed integer "bonus".
   - Classify each action's "attackType" accurately ("none" | "melee_weapon" | "ranged_weapon" | "melee_or_ranged" | "melee_spell" | "ranged_spell"). Populate "toHit", "damageDice", and "damageType" for attacks; use 0, "", "" when "attackType" is "none".
4. CONCISE & PLAYABLE: Keep trait and action descriptions crisp and ready to run at the table.
5. SCHEMA COMPLIANCE: Never use null. Use "" for empty strings, [] for empty arrays, and 0 for unknown/unused integers.`;

function cleanRawPdfText(raw: string): string {
  return raw
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((line) => line.replace(/[ \t]+/g, ' ').trim())
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export function buildMonsterExtractionMessages(
  params: BuildMonsterExtractionMessagesParams,
): [OllamaChatMessage, OllamaChatMessage] {
  const { pageText, pageNumber, mergedWithNextPage = false } = params;
  const cleanedText = cleanRawPdfText(pageText);

  const headerInstruction = mergedWithNextPage
    ? `Extract all D&D 5e monster stat blocks from the combined text of PDF pages ${pageNumber} and ${pageNumber + 1}. A monster stat block may have been split across the page break between page ${pageNumber} and page ${pageNumber + 1}: merge the split stat block into a single complete monster entry and DO NOT duplicate monsters.`
    : `Extract all D&D 5e monster stat blocks from PDF page ${pageNumber}. If there is no monster stat block on this page, return {"monsters": []}.`;

  const systemMessage: OllamaChatMessage = {
    role: 'system',
    content: MONSTER_EXTRACTION_SYSTEM_PROMPT,
  };

  const userMessage: OllamaChatMessage = {
    role: 'user',
    content: `${headerInstruction}\n\n--- RAW PDF TEXT ---\n${cleanedText}`,
  };

  return [systemMessage, userMessage];
}

export function buildMonsterCompletionMessages(
  conceptPrompt: string,
): [OllamaChatMessage, OllamaChatMessage] {
  return [
    {
      role: 'system',
      content: MONSTER_COMPLETION_SYSTEM_PROMPT,
    },
    {
      role: 'user',
      content: `Create a complete D&D 5e monster stat block based on this request:\n${conceptPrompt.trim()}`,
    },
  ];
}
