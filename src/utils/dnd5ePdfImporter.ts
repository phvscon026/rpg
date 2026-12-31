import { generateUUID } from './uuid';
import { PDFCheckBox, PDFDocument, PDFDropdown, PDFTextField } from 'pdf-lib';
import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import {
  DND5E_SKILLS,
  getAbilityModifier,
  getProficiencyBonus,
  getSkillBonus,
  normalizeInspiration,
} from '../lib/dnd5e';
import type { AbilityKey, Character, CharacterAttack, ProficiencyLevel } from '../types';

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

export interface PdfImportResult {
  patch: Partial<Character>;
  matchedCount: number;
  mode: 'acroform' | 'text-fallback' | 'empty';
  totalFormFields: number;
  suggestedName: string;
}

function normalizeKey(raw: string): string {
  return raw
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');
}

function cleanFileNameToCharacterName(fileName: string): string {
  const base = fileName
    .replace(/\.pdf$/i, '')
    .replace(/[_-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return base || 'Novo Personagem';
}

function parseIntSafe(raw?: string): number | undefined {
  if (!raw) return undefined;
  const cleaned = raw.replace(/\./g, '').replace(/,/g, '');
  const m = cleaned.match(/[+-]?\d+/);
  if (!m) return undefined;
  const n = parseInt(m[0], 10);
  return Number.isFinite(n) ? n : undefined;
}

function splitClassAndLevel(raw: string): { className: string; level?: number } {
  const trimmed = raw.trim();
  const lvlMatch = trimmed.match(/(?:nv\.?|nivel|nível|lvl\.?|level)?\s*(\d{1,2})\b/i);
  if (!lvlMatch) return { className: trimmed };
  const lvl = Math.max(1, Math.min(20, parseInt(lvlMatch[1], 10)));
  const stripped = trimmed
    .replace(lvlMatch[0], '')
    .replace(/[-•/|()]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return { className: stripped || trimmed, level: lvl };
}

const ABILITY_FIELD_PATTERNS: Record<AbilityKey, string[]> = {
  str: ['str', 'strength', 'for', 'forca'],
  dex: ['dex', 'dexterity', 'des', 'destreza'],
  con: ['con', 'constitution', 'constituicao'],
  int: ['int', 'intelligence', 'inteligencia'],
  wis: ['wis', 'wisdom', 'sab', 'sabedoria'],
  cha: ['cha', 'charisma', 'car', 'carisma'],
};

const SKILL_FIELD_PATTERNS: Record<string, string[]> = {
  acrobatics: ['acrobatics', 'acrobacia'],
  animal_handling: ['animalhandling', 'animal', 'lidarcomanimais', 'adestraranimais'],
  arcana: ['arcana', 'arcanismo'],
  athletics: ['athletics', 'atletismo'],
  deception: ['deception', 'enganacao'],
  history: ['history', 'historia'],
  insight: ['insight', 'intuicao'],
  intimidation: ['intimidation', 'intimidacao'],
  investigation: ['investigation', 'investigacao'],
  medicine: ['medicine', 'medicina'],
  nature: ['nature', 'natureza'],
  perception: ['perception', 'percepcao'],
  performance: ['performance', 'atuacao'],
  persuasion: ['persuasion', 'persuasao'],
  religion: ['religion', 'religiao'],
  sleight_of_hand: ['sleightofhand', 'sleight', 'prestidigitacao'],
  stealth: ['stealth', 'furtividade'],
  survival: ['survival', 'sobrevivencia'],
};

async function extractTextFallback(pdfBytes: ArrayBuffer): Promise<string> {
  // AppSec (SEC-14): pdf.js v6 removeu a execução de JS embutido em PDF
  // (sem eval/new Function no worker) — worker local via import ?url.
  const loadingTask = pdfjsLib.getDocument({ data: new Uint8Array(pdfBytes.slice(0)) });
  const doc = await loadingTask.promise;
  const maxPages = Math.min(doc.numPages, 3);
  const chunks: string[] = [];

  for (let p = 1; p <= maxPages; p++) {
    const page = await doc.getPage(p);
    const content = await page.getTextContent();
    const text = content.items
      .map((item) => ('str' in item ? item.str : ''))
      .join(' ')
      .replace(/\s+/g, ' ');
    chunks.push(text);
  }
  await loadingTask.destroy();
  return chunks.join('\n');
}

function parseFromPlainText(rawText: string): { patch: Partial<Character>; matchedCount: number } {
  const patch: Partial<Character> = {};
  let matchedCount = 0;

  const acMatch = rawText.match(/(?:classe\s+de\s+armadura|armor\s+class|\bCA\b|\bAC\b)\s*[:\-]?\s*(\d{1,2})/i);
  if (acMatch) {
    const ac = parseInt(acMatch[1], 10);
    if (ac >= 5 && ac <= 35) {
      patch.armorClass = ac;
      matchedCount++;
    }
  }

  const hpMatch = rawText.match(
    /(?:pontos\s+de\s+vida\s+m[aá]ximos|hit\s+point\s+maximum|pv\s*m[aá]x\.?|max\s*hp)\s*[:\-]?\s*(\d{1,3})/i,
  );
  if (hpMatch) {
    const hp = parseInt(hpMatch[1], 10);
    if (hp >= 1 && hp <= 999) {
      patch.hpMax = hp;
      patch.hpCurrent = hp;
      matchedCount++;
    }
  }

  const speedMatch = rawText.match(
    /(?:deslocamento|speed)\s*[:\-]?\s*(\d+(?:[.,]\d+)?\s*(?:m|metros|ft\.?|p[eé]s))/i,
  );
  if (speedMatch) {
    patch.speed = speedMatch[1].trim();
    matchedCount++;
  }

  const levelMatch = rawText.match(/(?:n[ií]vel|level|nv\.?)\s*[:\-]?\s*(\d{1,2})\b/i);
  if (levelMatch) {
    const lvl = parseInt(levelMatch[1], 10);
    if (lvl >= 1 && lvl <= 20) {
      patch.level = lvl;
      matchedCount++;
    }
  }

  const knownClasses = [
    'Bárbaro',
    'Bardo',
    'Bruxo',
    'Clérigo',
    'Druida',
    'Feiticeiro',
    'Guerreiro',
    'Ladino',
    'Mago',
    'Monge',
    'Paladino',
    'Patrulheiro',
    'Barbarian',
    'Bard',
    'Warlock',
    'Cleric',
    'Druid',
    'Sorcerer',
    'Fighter',
    'Rogue',
    'Wizard',
    'Monk',
    'Paladin',
    'Ranger',
  ];
  for (const cls of knownClasses) {
    if (new RegExp(`\\b${cls}\\b`, 'i').test(rawText)) {
      patch.className = cls;
      matchedCount++;
      break;
    }
  }

  const knownRaces = [
    'Humano',
    'Elfo',
    'Anão',
    'Halfling',
    'Draconato',
    'Gnomo',
    'Tiefling',
    'Meio-Elfo',
    'Meio-Orc',
    'Orc',
    'Golias',
    'Human',
    'Elf',
    'Dwarf',
    'Dragonborn',
    'Gnome',
    'Half-Elf',
    'Half-Orc',
  ];
  for (const race of knownRaces) {
    if (new RegExp(`\\b${race}\\b`, 'i').test(rawText)) {
      patch.race = race;
      matchedCount++;
      break;
    }
  }

  const abilities: Character['abilities'] = {
    str: 10,
    dex: 10,
    con: 10,
    int: 10,
    wis: 10,
    cha: 10,
  };
  let abilitiesFound = 0;
  const abRegexes: [AbilityKey, RegExp][] = [
    ['str', /\b(?:FOR|FORÇA|FORCA|STR|STRENGTH)\b[^\d]{0,12}(\d{1,2})\b/i],
    ['dex', /\b(?:DES|DESTREZA|DEX|DEXTERITY)\b[^\d]{0,12}(\d{1,2})\b/i],
    ['con', /\b(?:CON|CONSTITUIÇÃO|CONSTITUICAO|CONSTITUTION)\b[^\d]{0,12}(\d{1,2})\b/i],
    ['int', /\b(?:INT|INTELIGÊNCIA|INTELIGENCIA|INTELLIGENCE)\b[^\d]{0,12}(\d{1,2})\b/i],
    ['wis', /\b(?:SAB|SABEDORIA|WIS|WISDOM)\b[^\d]{0,12}(\d{1,2})\b/i],
    ['cha', /\b(?:CAR|CARISMA|CHA|CHARISMA)\b[^\d]{0,12}(\d{1,2})\b/i],
  ];
  for (const [key, rx] of abRegexes) {
    const m = rawText.match(rx);
    if (m) {
      const val = parseInt(m[1], 10);
      if (val >= 1 && val <= 30) {
        abilities[key] = val;
        abilitiesFound++;
      }
    }
  }
  if (abilitiesFound > 0) {
    patch.abilities = abilities;
    matchedCount += abilitiesFound;
  }

  return { patch, matchedCount };
}

/**
 * Importador completo 100% local de fichas D&D 5e em PDF:
 * 1. Tenta leitura AcroForm (pdf-lib) mapeando PT-BR e EN (2014/2024, Galápagos e modelos padrão).
 * 2. Se o PDF não possuir campos editáveis, usa fallback de extração de texto (pdfjs-dist).
 */
export async function importDnd5eCharacterFromPdf(
  file: File | Blob,
  fileName = 'Personagem.pdf',
): Promise<PdfImportResult> {
  const suggestedName = cleanFileNameToCharacterName(fileName);
  const bytes = await file.arrayBuffer();

  try {
    const pdfDoc = await PDFDocument.load(bytes, { ignoreEncryption: true });
    const form = pdfDoc.getForm();
    const fields = form.getFields();

    if (fields.length > 0) {
      const textEntries: Array<{ raw: string; norm: string; value: string }> = [];
      const checkEntries: Array<{ raw: string; norm: string; checked: boolean }> = [];

      for (const f of fields) {
        const raw = f.getName();
        const norm = normalizeKey(raw);
        if (f instanceof PDFTextField) {
          const val = (f.getText() ?? '').trim();
          if (val) textEntries.push({ raw, norm, value: val });
        } else if (f instanceof PDFDropdown) {
          const sel = f.getSelected();
          const val = (sel[0] ?? '').trim();
          if (val) textEntries.push({ raw, norm, value: val });
        } else if (f instanceof PDFCheckBox) {
          checkEntries.push({ raw, norm, checked: f.isChecked() });
        }
      }

      const findText = (
        exactPatterns: string[],
        excludeSubstrings: string[] = [],
      ): string | undefined => {
        for (const p of exactPatterns) {
          const exact = textEntries.find((e) => e.norm === p);
          if (exact) return exact.value;
        }
        for (const p of exactPatterns) {
          const partial = textEntries.find(
            (e) =>
              e.norm.includes(p) && !excludeSubstrings.some((ex) => e.norm.includes(ex)),
          );
          if (partial) return partial.value;
        }
        return undefined;
      };

      const findCheck = (patterns: string[]): boolean | undefined => {
        for (const p of patterns) {
          const exact = checkEntries.find((e) => e.norm === p);
          if (exact) return exact.checked;
        }
        for (const p of patterns) {
          const partial = checkEntries.find((e) => e.norm.includes(p));
          if (partial) return partial.checked;
        }
        return undefined;
      };

      const patch: Partial<Character> = {};
      let matchedCount = 0;

      // Identificação
      const name = findText(
        ['charactername', 'nomedopersonagem', 'charactername2', 'nomepersonagem'],
        ['player', 'jogador', 'org'],
      );
      if (name) {
        patch.name = name;
        matchedCount++;
      }

      const classLevelRaw = findText(['classlevel', 'classeenivel', 'classenivel', 'classe', 'class']);
      if (classLevelRaw) {
        const { className, level } = splitClassAndLevel(classLevelRaw);
        patch.className = className;
        if (level) patch.level = level;
        matchedCount++;
      }

      const explicitLevel = parseIntSafe(findText(['level', 'nivel', 'nv']));
      if (explicitLevel && explicitLevel >= 1 && explicitLevel <= 20) {
        patch.level = explicitLevel;
        matchedCount++;
      }

      const race = findText(['race', 'raca', 'species', 'especie']);
      if (race) {
        patch.race = race;
        matchedCount++;
      }

      const background = findText(['background', 'antecedente']);
      if (background) {
        patch.background = background;
        matchedCount++;
      }

      const playerName = findText(['playername', 'nomedojogador', 'jogador']);
      if (playerName) {
        patch.playerName = playerName;
        matchedCount++;
      }

      const alignment = findText(['alignment', 'alinhamento', 'tendencia']);
      if (alignment) {
        patch.alignment = alignment;
        matchedCount++;
      }

      const xp = parseIntSafe(findText(['xp', 'experiencepoints', 'pontosdeexperiencia', 'experiencia']));
      if (xp !== undefined && xp >= 0) {
        patch.experiencePoints = xp;
        matchedCount++;
      }

      // Atributos brutos (1-30), ignorando campos de modificador
      const abilities: Character['abilities'] = {
        str: 10,
        dex: 10,
        con: 10,
        int: 10,
        wis: 10,
        cha: 10,
      };
      let abCount = 0;
      for (const ab of ['str', 'dex', 'con', 'int', 'wis', 'cha'] as AbilityKey[]) {
        const rawVal = findText(ABILITY_FIELD_PATTERNS[ab], ['mod', 'save', 'st', 'bonus', 'check', 'tr']);
        const parsed = parseIntSafe(rawVal);
        if (parsed !== undefined && parsed >= 1 && parsed <= 30) {
          abilities[ab] = parsed;
          abCount++;
        }
      }
      if (abCount > 0) {
        patch.abilities = abilities;
        matchedCount += abCount;
      }

      // Combate
      const ac = parseIntSafe(findText(['ac', 'armorclass', 'ca', 'classedearmadura']));
      if (ac !== undefined && ac >= 1 && ac <= 40) {
        patch.armorClass = ac;
        matchedCount++;
      }

      const hpMax = parseIntSafe(
        findText(['hpmax', 'maxhp', 'pvmax', 'pontosdevidamaximos', 'hitpointmaximum']),
      );
      if (hpMax !== undefined && hpMax >= 1) {
        patch.hpMax = hpMax;
        patch.hpCurrent = hpMax;
        matchedCount++;
      }

      const hpCurrent = parseIntSafe(
        findText(['hpcurrent', 'currenthp', 'pvatual', 'pontosdevidaatuais']),
      );
      if (hpCurrent !== undefined && hpCurrent >= 0) {
        patch.hpCurrent = hpCurrent;
        matchedCount++;
      }

      const hpTemp = parseIntSafe(
        findText(['hptemp', 'temphp', 'pvtemp', 'pontosdevidatemporarios']),
      );
      if (hpTemp !== undefined && hpTemp >= 0) {
        patch.hpTemp = hpTemp;
        matchedCount++;
      }

      const initVal = parseIntSafe(findText(['initiative', 'iniciativa']));
      if (initVal !== undefined) {
        const dexMod = getAbilityModifier(abilities.dex);
        patch.initiativeBonus = initVal - dexMod;
        matchedCount++;
      }

      const speed = findText(['speed', 'deslocamento']);
      if (speed) {
        patch.speed = speed;
        matchedCount++;
      }

      const hitDice = findText(['hd', 'hitdice', 'dadodevida', 'dadosdevida'], ['total']);
      if (hitDice) {
        patch.hitDice = hitDice;
        matchedCount++;
      }

      const levelEff = patch.level ?? 1;
      const autoProf = getProficiencyBonus(levelEff);
      const profRaw = parseIntSafe(findText(['profbonus', 'proficiencybonus', 'bonusdeproficiencia', 'proficiencia']));
      if (profRaw !== undefined && profRaw !== autoProf) {
        patch.customProficiencyBonus = profRaw;
        matchedCount++;
      }
      const effectiveProf = profRaw ?? autoProf;

      const inspCheck = findCheck(['inspiration', 'inspiracao']);
      const inspText = findText(['inspiration', 'inspiracao']);
      if (inspText !== undefined) {
        patch.inspiration = normalizeInspiration(parseIntSafe(inspText) ?? (inspText ? 1 : 0));
        matchedCount++;
      } else if (inspCheck !== undefined) {
        patch.inspiration = inspCheck ? 1 : 0;
        matchedCount++;
      }

      // Salvaguardas
      const saveProfs: Record<AbilityKey, boolean> = {
        str: false,
        dex: false,
        con: false,
        int: false,
        wis: false,
        cha: false,
      };
      const saveOverrides: Partial<Record<AbilityKey, number>> = {};
      for (const ab of ['str', 'dex', 'con', 'int', 'wis', 'cha'] as AbilityKey[]) {
        const pList = ABILITY_FIELD_PATTERNS[ab];
        const checked = findCheck(pList.flatMap((p) => [`st${p}`, `save${p}`, `tr${p}`, `check${p}`]));
        if (checked) {
          saveProfs[ab] = true;
          matchedCount++;
        }
        const valRaw = findText(pList.flatMap((p) => [`st${p}`, `save${p}`, `tr${p}`]));
        const valNum = parseIntSafe(valRaw);
        if (valNum !== undefined) {
          const auto = getAbilityModifier(abilities[ab]) + (saveProfs[ab] ? effectiveProf : 0);
          if (valNum !== auto) saveOverrides[ab] = valNum;
          matchedCount++;
        }
      }
      patch.savingThrowProficiencies = saveProfs;
      if (Object.keys(saveOverrides).length > 0) patch.savingThrowOverrides = saveOverrides;

      // 18 Perícias
      const skills: Record<string, ProficiencyLevel> = {};
      const skillOverrides: Record<string, number> = {};
      for (const sk of DND5E_SKILLS) {
        const patterns = SKILL_FIELD_PATTERNS[sk.id] ?? [sk.id];
        const isProf = findCheck(patterns.flatMap((p) => [p, `check${p}`, `prof${p}`]));
        const lvl: ProficiencyLevel = isProf ? 'proficient' : 'none';
        if (isProf) {
          skills[sk.id] = lvl;
          matchedCount++;
        }
        const valRaw = findText(patterns, ['check', 'prof', 'passive', 'passiva']);
        const valNum = parseIntSafe(valRaw);
        if (valNum !== undefined) {
          const auto = getSkillBonus(abilities[sk.ability], effectiveProf, lvl);
          if (valNum !== auto) skillOverrides[sk.id] = valNum;
          matchedCount++;
        }
      }
      if (Object.keys(skills).length > 0) patch.skills = skills;
      if (Object.keys(skillOverrides).length > 0) patch.skillOverrides = skillOverrides;

      // Ataques (slots 1..3 comuns nas fichas oficiais)
      const attacks: CharacterAttack[] = [];
      for (const idx of ['1', '2', '3']) {
        const wName = findText([`wpnname${idx}`, `wpnname`, `ataquenome${idx}`, `arma${idx}`]);
        const wAtk = findText([`wpnatkbonus${idx}`, `ataquebonus${idx}`, `bonusataque${idx}`]);
        const wDmg = findText([`wpndamage${idx}`, `ataquedano${idx}`, `dano${idx}`]);
        if (wName && !attacks.some((a) => a.name === wName)) {
          const [dmg = '', ...rest] = (wDmg ?? '').split(' ');
          attacks.push({
            id: generateUUID(),
            name: wName,
            attackBonus: wAtk ?? '+0',
            damage: dmg,
            damageType: rest.join(' '),
          });
          matchedCount++;
        }
      }
      if (attacks.length > 0) patch.attacks = attacks;

      // Moedas
      const cp = parseIntSafe(findText(['cp', 'pc']));
      const sp = parseIntSafe(findText(['sp', 'pp']));
      const ep = parseIntSafe(findText(['ep', 'pe']));
      const gp = parseIntSafe(findText(['gp', 'po']));
      const pp = parseIntSafe(findText(['pp', 'pl']));
      if ([cp, sp, ep, gp, pp].some((v) => v !== undefined)) {
        patch.currency = {
          cp: cp ?? 0,
          sp: sp ?? 0,
          ep: ep ?? 0,
          gp: gp ?? 0,
          pp: pp ?? 0,
        };
        matchedCount++;
      }

      // Textos longos
      const equipment = findText(['equipment', 'equipamento', 'equipamentos']);
      if (equipment) {
        patch.equipmentNotes = equipment;
        matchedCount++;
      }
      const profLang = findText(['proflang', 'proficiencies', 'outrasproficiencias', 'idiomas']);
      if (profLang) {
        patch.proficienciesAndLanguages = profLang;
        matchedCount++;
      }
      const personality = findText(['personalitytraits', 'tracosdepersonalidade']);
      if (personality) {
        patch.personalityTraits = personality;
        matchedCount++;
      }
      const ideals = findText(['ideals', 'ideais']);
      if (ideals) {
        patch.ideals = ideals;
        matchedCount++;
      }
      const bonds = findText(['bonds', 'vinculos']);
      if (bonds) {
        patch.bonds = bonds;
        matchedCount++;
      }
      const flaws = findText(['flaws', 'fraquezas', 'defeitos']);
      if (flaws) {
        patch.flaws = flaws;
        matchedCount++;
      }
      const backstory = findText(['backstory', 'historia', 'characterbackstory']);
      if (backstory) {
        patch.backstory = backstory;
        matchedCount++;
      }
      const features = findText(['featurestraits', 'caracteristicasetalentos', 'features']);
      if (features) {
        patch.additionalTraits = features;
        matchedCount++;
      }
      const treasure = findText(['treasure', 'tesouros', 'tesouro']);
      if (treasure) {
        patch.treasure = treasure;
        matchedCount++;
      }

      if (matchedCount > 0) {
        return {
          patch,
          matchedCount,
          mode: 'acroform',
          totalFormFields: fields.length,
          suggestedName: patch.name || suggestedName,
        };
      }
    }
  } catch {
    // Segue para fallback de texto
  }

  // Fallback: extração de texto via pdfjs-dist
  try {
    const plainText = await extractTextFallback(bytes);
    if (plainText.trim().length > 0) {
      const { patch, matchedCount } = parseFromPlainText(plainText);
      return {
        patch,
        matchedCount,
        mode: matchedCount > 0 ? 'text-fallback' : 'empty',
        totalFormFields: 0,
        suggestedName: patch.name || suggestedName,
      };
    }
  } catch {
    // PDF apenas imagem / escaneado
  }

  return {
    patch: {},
    matchedCount: 0,
    mode: 'empty',
    totalFormFields: 0,
    suggestedName,
  };
}
