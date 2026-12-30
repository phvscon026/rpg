import fs from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod';
import { listServerCampaigns } from '../campaigns/campaignStore.ts';

const InspirationSchema = z.preprocess((val) => {
  if (val === true) return 1;
  if (val === false || val === null || val === undefined) return 0;
  const num = typeof val === 'number' ? val : Number(val);
  if (!Number.isFinite(num)) return 0;
  return Math.max(0, Math.min(99, Math.floor(num)));
}, z.number().int().min(0).max(99));

export const ServerCharacterRecordSchema = z.object({
  id: z.string().min(1),
  campaignId: z.string().default(''),
  name: z.string().min(1),
  race: z.string().optional(),
  className: z.string().optional(),
  subclass: z.string().optional(),
  level: z.number().int().min(1).max(20).optional(),
  background: z.string().optional(),
  avatarColor: z.string().optional(),
  avatarUrl: z.string().optional().default(''),
  tokenUrl: z.string().optional().default(''),
  tokenSize: z.enum(['tiny', 'small', 'medium', 'large', 'huge', 'gargantuan']).optional(),
  pdfSheetUrl: z.string().optional().default(''),
  pdfSheetFileName: z.string().optional().default(''),
  playerName: z.string().optional(),
  alignment: z.string().optional(),
  experiencePoints: z.number().int().min(0).optional(),
  attacksNotes: z.string().optional(),
  equipmentNotes: z.string().optional(),
  personalityTraits: z.string().optional(),
  ideals: z.string().optional(),
  bonds: z.string().optional(),
  flaws: z.string().optional(),
  age: z.string().optional(),
  height: z.string().optional(),
  weight: z.string().optional(),
  eyes: z.string().optional(),
  skin: z.string().optional(),
  hair: z.string().optional(),
  portraitUrl: z.string().optional().default(''),
  appearanceDescription: z.string().optional(),
  alliesAndOrganizations: z.string().optional(),
  organizationName: z.string().optional(),
  organizationSymbolUrl: z.string().optional().default(''),
  backstory: z.string().optional(),
  additionalTraits: z.string().optional(),
  treasure: z.string().optional(),
  spellcastingClass: z.string().optional(),
  customSpellSaveDc: z.number().int().min(0).max(99).nullable().optional(),
  customSpellAttackBonus: z.number().int().min(-99).max(99).nullable().optional(),
  inspiration: InspirationSchema.optional(),
  abilities: z.record(z.string(), z.number().int().min(1).max(30)).optional(),
  customProficiencyBonus: z.number().int().min(-99).max(99).nullable().optional(),
  savingThrowProficiencies: z.record(z.string(), z.boolean()).optional(),
  savingThrowOverrides: z.record(z.string(), z.number().int().min(-99).max(99)).optional(),
  skills: z.record(z.string(), z.enum(['none', 'proficient', 'expertise'])).optional(),
  skillOverrides: z.record(z.string(), z.number().int().min(-99).max(99)).optional(),
  hpCurrent: z.number().int().optional(),
  hpMax: z.number().int().optional(),
  hpTemp: z.number().int().optional(),
  armorClass: z.number().int().optional(),
  initiativeBonus: z.number().int().optional(),
  speed: z.string().optional(),
  hitDice: z.string().optional(),
  hitDiceRemaining: z.number().int().optional(),
  deathSaves: z
    .object({
      successes: z.number().int().min(0).max(3),
      failures: z.number().int().min(0).max(3),
    })
    .optional(),
  conditions: z.array(z.string()).optional(),
  attacks: z.array(z.unknown()).optional(),
  spellcastingAbility: z.string().optional(),
  spellSlots: z.array(z.unknown()).optional(),
  spells: z.array(z.unknown()).optional(),
  currency: z.record(z.string(), z.number()).optional(),
  inventory: z.array(z.unknown()).optional(),
  traits: z.array(z.unknown()).optional(),
  proficienciesAndLanguages: z.string().optional(),
  notes: z.array(z.unknown()).optional(),
  updatedAt: z.number().optional(),
  updatedAtIso: z.string().optional(),
});

export type ServerCharacterRecord = z.infer<typeof ServerCharacterRecordSchema>;

const DATA_DIR = path.resolve(process.cwd(), 'data');
const UPLOADS_DIR = path.join(DATA_DIR, 'uploads');
export const SHEETS_UPLOADS_DIR = path.join(UPLOADS_DIR, 'sheets');
export const AVATARS_UPLOADS_DIR = path.join(UPLOADS_DIR, 'avatars');
export const TOKENS_UPLOADS_DIR = path.join(UPLOADS_DIR, 'tokens');
export const PORTRAITS_UPLOADS_DIR = path.join(UPLOADS_DIR, 'portraits');
export const SYMBOLS_UPLOADS_DIR = path.join(UPLOADS_DIR, 'symbols');
const CHARACTERS_PATH = path.join(DATA_DIR, 'characters.json');

async function writeJsonAtomic<T>(filePath: string, data: T): Promise<void> {
  await fs.mkdir(DATA_DIR, { recursive: true });
  const tempPath = `${filePath}.${Date.now()}.${Math.random().toString(36).slice(2, 6)}.tmp`;
  await fs.writeFile(tempPath, JSON.stringify(data, null, 2), 'utf-8');
  await fs.rename(tempPath, filePath);
}

function sanitizeRelativeUrl(url?: string): string {
  if (!url) return '';
  if (url.trim().toLowerCase().startsWith('data:')) return '';
  return url.trim();
}

function resolveUploadAbsPath(urlOrRel?: string): string | null {
  if (!urlOrRel) return null;
  const cleaned = urlOrRel
    .trim()
    .replace(/\\/g, '/')
    .replace(/^\/?(?:data\/)?uploads\//i, '')
    .replace(/^\/+/, '');
  if (!cleaned || cleaned.includes('..')) return null;
  const abs = path.resolve(UPLOADS_DIR, cleaned);
  if (!abs.startsWith(UPLOADS_DIR + path.sep)) return null;
  return abs;
}

export async function listServerCharacters(): Promise<ServerCharacterRecord[]> {
  try {
    const raw = await fs.readFile(CHARACTERS_PATH, 'utf-8');
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const out: ServerCharacterRecord[] = [];
    for (const item of parsed) {
      const res = ServerCharacterRecordSchema.safeParse(item);
      if (res.success) out.push(res.data);
    }
    return out;
  } catch {
    return [];
  }
}

export async function getServerCharacter(id: string): Promise<ServerCharacterRecord | null> {
  const all = await listServerCharacters();
  return all.find((c) => c.id === id) ?? null;
}

export async function listServerCharactersByCampaign(
  campaignId: string,
): Promise<ServerCharacterRecord[]> {
  const all = await listServerCharacters();
  return all.filter((c) => c.campaignId === campaignId);
}

export async function upsertServerCharacter(
  input: Partial<ServerCharacterRecord> & { id: string },
): Promise<ServerCharacterRecord> {
  const current = await listServerCharacters();
  const idx = current.findIndex((c) => c.id === input.id);
  const existing = idx >= 0 ? current[idx] : null;

  const merged = ServerCharacterRecordSchema.parse({
    ...(existing ?? {}),
    ...input,
    id: input.id,
    campaignId: input.campaignId ?? existing?.campaignId ?? '',
    name: input.name ?? existing?.name ?? 'Personagem',
    avatarUrl: sanitizeRelativeUrl(input.avatarUrl ?? existing?.avatarUrl),
    tokenUrl: sanitizeRelativeUrl(input.tokenUrl ?? existing?.tokenUrl),
    portraitUrl: sanitizeRelativeUrl(input.portraitUrl ?? existing?.portraitUrl),
    organizationSymbolUrl: sanitizeRelativeUrl(
      input.organizationSymbolUrl ?? existing?.organizationSymbolUrl,
    ),
    pdfSheetUrl: sanitizeRelativeUrl(input.pdfSheetUrl ?? existing?.pdfSheetUrl),
    pdfSheetFileName: input.pdfSheetFileName ?? existing?.pdfSheetFileName ?? '',
    inspiration: input.inspiration !== undefined ? input.inspiration : existing?.inspiration,
    customProficiencyBonus:
      input.customProficiencyBonus !== undefined
        ? input.customProficiencyBonus
        : existing?.customProficiencyBonus,
    savingThrowProficiencies:
      input.savingThrowProficiencies ?? existing?.savingThrowProficiencies,
    savingThrowOverrides: input.savingThrowOverrides ?? existing?.savingThrowOverrides,
    skills: input.skills ?? existing?.skills,
    skillOverrides: input.skillOverrides ?? existing?.skillOverrides,
    notes: input.notes ?? existing?.notes,
    updatedAt: typeof input.updatedAt === 'number' && Number.isFinite(input.updatedAt) ? input.updatedAt : Date.now(),
    updatedAtIso:
      input.updatedAtIso ??
      new Date(
        typeof input.updatedAt === 'number' && Number.isFinite(input.updatedAt)
          ? input.updatedAt
          : Date.now(),
      ).toISOString(),
  });

  if (idx >= 0) {
    current[idx] = merged;
  } else {
    current.push(merged);
  }
  await writeJsonAtomic(CHARACTERS_PATH, current);
  return merged;
}

async function isFileReferencedElsewhere(
  absPath: string,
  ignoreCharacterId?: string,
): Promise<boolean> {
  const [characters, campaigns] = await Promise.all([
    listServerCharacters(),
    listServerCampaigns(),
  ]);

  for (const ch of characters) {
    if (ignoreCharacterId && ch.id === ignoreCharacterId) continue;
    if (resolveUploadAbsPath(ch.avatarUrl) === absPath) return true;
    if (resolveUploadAbsPath(ch.tokenUrl) === absPath) return true;
    if (resolveUploadAbsPath(ch.portraitUrl) === absPath) return true;
    if (resolveUploadAbsPath(ch.organizationSymbolUrl) === absPath) return true;
    if (resolveUploadAbsPath(ch.pdfSheetUrl) === absPath) return true;
  }

  for (const camp of campaigns) {
    for (const ref of camp.uploadedFiles ?? []) {
      if (resolveUploadAbsPath(ref) === absPath) return true;
    }
  }

  return false;
}

export async function removeCharacterPdfFile(characterId: string): Promise<boolean> {
  const current = await listServerCharacters();
  const idx = current.findIndex((c) => c.id === characterId);
  if (idx < 0) return false;

  const target = current[idx];
  const pdfAbs = resolveUploadAbsPath(target.pdfSheetUrl);
  current[idx] = {
    ...target,
    pdfSheetUrl: '',
    pdfSheetFileName: '',
    updatedAt: Date.now(),
  };
  await writeJsonAtomic(CHARACTERS_PATH, current);

  if (pdfAbs && !(await isFileReferencedElsewhere(pdfAbs, characterId))) {
    await fs.unlink(pdfAbs).catch(() => {});
  }
  return true;
}

export async function deleteServerCharacter(characterId: string): Promise<{
  found: boolean;
  campaignId?: string;
  deletedFiles: string[];
}> {
  const current = await listServerCharacters();
  const target = current.find((c) => c.id === characterId);
  if (!target) {
    return { found: false, deletedFiles: [] };
  }

  const remaining = current.filter((c) => c.id !== characterId);
  await writeJsonAtomic(CHARACTERS_PATH, remaining);

  const candidates = [
    resolveUploadAbsPath(target.avatarUrl),
    resolveUploadAbsPath(target.tokenUrl),
    resolveUploadAbsPath(target.portraitUrl),
    resolveUploadAbsPath(target.organizationSymbolUrl),
    resolveUploadAbsPath(target.pdfSheetUrl),
  ].filter((p): p is string => Boolean(p));

  const deletedFiles: string[] = [];
  for (const absPath of candidates) {
    if (await isFileReferencedElsewhere(absPath, characterId)) continue;
    try {
      await fs.unlink(absPath);
      deletedFiles.push(path.relative(UPLOADS_DIR, absPath));
    } catch {
      // já removido
    }
  }

  return {
    found: true,
    campaignId: target.campaignId,
    deletedFiles,
  };
}
