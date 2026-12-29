import fs from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod';

export const ServerCampaignRecordSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  system: z.string().default('D&D 5e'),
  description: z.string().optional(),
  /** Caminhos relativos dentro de ./data/uploads/ (ex: "pdfs/mm.pdf", "maps/taverna.png") */
  uploadedFiles: z.array(z.string()).optional().default([]),
  pdfIds: z.array(z.string()).optional().default([]),
  createdAt: z.number().optional(),
  updatedAt: z.number().optional(),
});

export type ServerCampaignRecord = z.infer<typeof ServerCampaignRecordSchema>;

const DATA_DIR = path.resolve(process.cwd(), 'data');
const UPLOADS_DIR = path.join(DATA_DIR, 'uploads');
const CAMPAIGNS_PATH = path.join(DATA_DIR, 'campaigns.json');

async function writeJsonAtomic<T>(filePath: string, data: T): Promise<void> {
  await fs.mkdir(DATA_DIR, { recursive: true });
  const tempPath = `${filePath}.${Date.now()}.${Math.random().toString(36).slice(2, 6)}.tmp`;
  await fs.writeFile(tempPath, JSON.stringify(data, null, 2), 'utf-8');
  await fs.rename(tempPath, filePath);
}

export async function listServerCampaigns(): Promise<ServerCampaignRecord[]> {
  try {
    const raw = await fs.readFile(CAMPAIGNS_PATH, 'utf-8');
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const valid: ServerCampaignRecord[] = [];
    for (const item of parsed) {
      const res = ServerCampaignRecordSchema.safeParse(item);
      if (res.success) valid.push(res.data);
    }
    return valid;
  } catch {
    return [];
  }
}

export async function upsertServerCampaign(
  input: ServerCampaignRecord,
): Promise<ServerCampaignRecord> {
  const validated = ServerCampaignRecordSchema.parse(input);
  const current = await listServerCampaigns();
  const idx = current.findIndex((c) => c.id === validated.id);
  const nextRecord: ServerCampaignRecord = {
    ...validated,
    updatedAt: Date.now(),
    createdAt: validated.createdAt ?? (idx >= 0 ? current[idx].createdAt : Date.now()),
  };

  if (idx >= 0) {
    current[idx] = nextRecord;
  } else {
    current.push(nextRecord);
  }

  await writeJsonAtomic(CAMPAIGNS_PATH, current);
  return nextRecord;
}

export async function registerCampaignUploadedFile(
  campaignId: string,
  relativePath: string,
  pdfId?: string,
): Promise<void> {
  if (!campaignId) return;
  const current = await listServerCampaigns();
  const idx = current.findIndex((c) => c.id === campaignId);
  if (idx < 0) return;

  const camp = current[idx];
  const uploadedFiles = new Set(camp.uploadedFiles ?? []);
  if (relativePath) uploadedFiles.add(relativePath);
  const pdfIds = new Set(camp.pdfIds ?? []);
  if (pdfId) pdfIds.add(pdfId);

  current[idx] = {
    ...camp,
    uploadedFiles: Array.from(uploadedFiles),
    pdfIds: Array.from(pdfIds),
    updatedAt: Date.now(),
  };
  await writeJsonAtomic(CAMPAIGNS_PATH, current);
}

function normalizeRelativeUploadPath(fileRef: string): string | null {
  const cleaned = fileRef
    .trim()
    .replace(/\\/g, '/')
    .replace(/^\/?(?:data\/)?uploads\//i, '')
    .replace(/^\/+/, '');
  if (!cleaned || cleaned.includes('..')) return null;
  const resolved = path.resolve(UPLOADS_DIR, cleaned);
  if (!resolved.startsWith(UPLOADS_DIR + path.sep)) return null;
  return resolved;
}

export async function deleteServerCampaign(id: string): Promise<{
  found: boolean;
  deletedCampaign?: ServerCampaignRecord;
  remainingCampaigns: ServerCampaignRecord[];
  deletedFiles: string[];
}> {
  const current = await listServerCampaigns();
  const target = current.find((c) => c.id === id);
  if (!target) {
    return { found: false, remainingCampaigns: current, deletedFiles: [] };
  }

  const remainingCampaigns = current.filter((c) => c.id !== id);
  await writeJsonAtomic(CAMPAIGNS_PATH, remainingCampaigns);

  // Coleta todos os arquivos referenciados por OUTRAS campanhas restantes
  const stillReferenced = new Set<string>();
  for (const camp of remainingCampaigns) {
    for (const ref of camp.uploadedFiles ?? []) {
      const resolved = normalizeRelativeUploadPath(ref);
      if (resolved) stillReferenced.add(resolved);
    }
    for (const pdfId of camp.pdfIds ?? []) {
      const resolved = normalizeRelativeUploadPath(`pdfs/${path.basename(pdfId)}`);
      if (resolved) stillReferenced.add(resolved);
    }
  }

  // Candidatos a exclusão vinculados à campanha removida
  const candidates = new Set<string>();
  for (const ref of target.uploadedFiles ?? []) {
    const resolved = normalizeRelativeUploadPath(ref);
    if (resolved) candidates.add(resolved);
  }
  for (const pdfId of target.pdfIds ?? []) {
    const base = path.basename(pdfId);
    const resolved = normalizeRelativeUploadPath(`pdfs/${base}`);
    if (resolved) candidates.add(resolved);
    if (!base.toLowerCase().endsWith('.pdf')) {
      const withExt = normalizeRelativeUploadPath(`pdfs/${base}.pdf`);
      if (withExt) candidates.add(withExt);
    }
  }

  const deletedFiles: string[] = [];
  for (const absPath of candidates) {
    if (stillReferenced.has(absPath)) continue;
    try {
      await fs.unlink(absPath);
      deletedFiles.push(path.relative(UPLOADS_DIR, absPath));
    } catch {
      // Arquivo já inexistente no disco — ignora silenciosamente
    }
  }

  return {
    found: true,
    deletedCampaign: target,
    remainingCampaigns,
    deletedFiles,
  };
}
