import { PDFCheckBox, PDFDocument, PDFTextField } from 'pdf-lib';
import type { Character } from '../types';

function normalizeKey(name: string): string {
  return name
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');
}

function parseIntSafe(raw: string): number | undefined {
  const m = raw.match(/-?\d+/);
  if (!m) return undefined;
  const n = parseInt(m[0], 10);
  return Number.isFinite(n) ? n : undefined;
}

/**
 * Tenta extrair campos AcroForm de um PDF D&D 5e (PT-BR ou EN) usando pdf-lib
 * para pré-preencher a ficha digital de forma segura (sem quebrar em PDFs sem formulário).
 */
export async function extractDnd5eFieldsFromPdf(
  pdfBlob: Blob,
): Promise<{ patch: Partial<Character>; matchedCount: number }> {
  try {
    const bytes = await pdfBlob.arrayBuffer();
    const pdfDoc = await PDFDocument.load(bytes, { ignoreEncryption: true });
    const form = pdfDoc.getForm();
    const fields = form.getFields();
    if (!fields.length) return { patch: {}, matchedCount: 0 };

    const textMap = new Map<string, string>();
    const checkMap = new Map<string, boolean>();

    for (const f of fields) {
      const key = normalizeKey(f.getName());
      if (f instanceof PDFTextField) {
        const val = (f.getText() ?? '').trim();
        if (val) textMap.set(key, val);
      } else if (f instanceof PDFCheckBox) {
        checkMap.set(key, f.isChecked());
      }
    }

    const findText = (patterns: string[]): string | undefined => {
      for (const p of patterns) {
        if (textMap.has(p)) return textMap.get(p);
      }
      for (const [k, v] of textMap.entries()) {
        if (patterns.some((p) => k.includes(p))) return v;
      }
      return undefined;
    };

    const patch: Partial<Character> = {};
    let matchedCount = 0;

    const name = findText(['charactername', 'nomedopersonagem', 'personagem', 'nome']);
    if (name) {
      patch.name = name;
      matchedCount++;
    }

    const classLevel = findText(['classlevel', 'classeenivel', 'classenivel', 'classe']);
    if (classLevel) {
      const lvlMatch = classLevel.match(/\b(\d{1,2})\b/);
      if (lvlMatch) {
        patch.level = Math.max(1, Math.min(20, parseInt(lvlMatch[1], 10)));
        patch.className = classLevel.replace(lvlMatch[0], '').replace(/[-•/]/g, '').trim() || classLevel;
      } else {
        patch.className = classLevel;
      }
      matchedCount++;
    }

    const race = findText(['race', 'raca', 'especie', 'species']);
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

    const xpRaw = findText(['xp', 'experience', 'experiencia', 'pontosdeexperiencia']);
    const xp = xpRaw ? parseIntSafe(xpRaw) : undefined;
    if (xp !== undefined && xp >= 0) {
      patch.experiencePoints = xp;
      matchedCount++;
    }

    const acRaw = findText(['ac', 'armorclass', 'ca', 'classedearmadura']);
    const ac = acRaw ? parseIntSafe(acRaw) : undefined;
    if (ac !== undefined && ac > 0 && ac < 40) {
      patch.armorClass = ac;
      matchedCount++;
    }

    const hpMaxRaw = findText(['hpmax', 'maxhp', 'pvmax', 'pontosdevidamaximos', 'vidamaxima']);
    const hpMax = hpMaxRaw ? parseIntSafe(hpMaxRaw) : undefined;
    if (hpMax !== undefined && hpMax > 0) {
      patch.hpMax = hpMax;
      patch.hpCurrent = hpMax;
      matchedCount++;
    }

    const hpCurRaw = findText(['hpcurrent', 'currenthp', 'pvatual', 'pontosdevidaatuais']);
    const hpCur = hpCurRaw ? parseIntSafe(hpCurRaw) : undefined;
    if (hpCur !== undefined && hpCur >= 0) {
      patch.hpCurrent = hpCur;
      matchedCount++;
    }

    const speed = findText(['speed', 'deslocamento']);
    if (speed) {
      patch.speed = speed;
      matchedCount++;
    }

    const abilities: Partial<Character['abilities']> = {};
    const str = parseIntSafe(findText(['str', 'forca', 'for']) ?? '');
    const dex = parseIntSafe(findText(['dex', 'destreza', 'des']) ?? '');
    const con = parseIntSafe(findText(['con', 'constituicao']) ?? '');
    const int = parseIntSafe(findText(['int', 'inteligencia']) ?? '');
    const wis = parseIntSafe(findText(['wis', 'sabedoria', 'sab']) ?? '');
    const cha = parseIntSafe(findText(['cha', 'carisma', 'car']) ?? '');
    if (str && str >= 1 && str <= 30) abilities.str = str;
    if (dex && dex >= 1 && dex <= 30) abilities.dex = dex;
    if (con && con >= 1 && con <= 30) abilities.con = con;
    if (int && int >= 1 && int <= 30) abilities.int = int;
    if (wis && wis >= 1 && wis <= 30) abilities.wis = wis;
    if (cha && cha >= 1 && cha <= 30) abilities.cha = cha;

    if (Object.keys(abilities).length > 0) {
      patch.abilities = {
        str: abilities.str ?? 10,
        dex: abilities.dex ?? 10,
        con: abilities.con ?? 10,
        int: abilities.int ?? 10,
        wis: abilities.wis ?? 10,
        cha: abilities.cha ?? 10,
      };
      matchedCount += Object.keys(abilities).length;
    }

    const traits = findText(['personalitytraits', 'tracosdepersonalidade']);
    if (traits) {
      patch.personalityTraits = traits;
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

    return { patch, matchedCount };
  } catch {
    return { patch: {}, matchedCount: 0 };
  }
}
