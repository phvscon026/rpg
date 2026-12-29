import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import type { Server as SocketIOServer } from 'socket.io';
import * as pdfjsLib from 'pdfjs-dist/legacy/build/pdf.mjs';
import type { MonsterReviewItem } from '../../../shared/monsterExtractionTypes.ts';
import type { AiProvider } from './aiConfigStore.ts';
import { extractMonstersWithLocalLlm } from './localLlmClient.ts';
import { isLikelyMonsterPage } from './pdfMonsterPreFilter.ts';
import { appendReviewItems } from './reviewQueueStore.ts';

export type ScanMode = 'auto-detect' | 'range';

export interface StartBestiaryJobParams {
  pdfId: string;
  campaignId?: string;
  mode: ScanMode;
  startPage?: number;
  endPage?: number;
  provider: AiProvider;
  baseUrl?: string;
  model: string;
  io?: SocketIOServer;
}

export interface ExtractionJobSnapshot {
  jobId: string;
  pdfId: string;
  campaignId?: string;
  mode: ScanMode;
  status: 'running' | 'completed' | 'cancelled' | 'error';
  currentPage: number;
  totalPages: number;
  skippedPages: number;
  monstersFoundCount: number;
  error?: string;
  startedAt: number;
  finishedAt?: number;
}

interface ActiveJobRecord {
  snapshot: ExtractionJobSnapshot;
  controller: AbortController;
}

export const PDF_UPLOADS_DIR = path.resolve(process.cwd(), 'data', 'uploads', 'pdfs');

const activeJobs = new Map<string, ActiveJobRecord>();

export function normalizeMonsterName(name: string): string {
  return name
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

export function deduplicateMonstersByName(monsters: MonsterReviewItem[]): MonsterReviewItem[] {
  const seen = new Map<string, MonsterReviewItem>();
  for (const m of monsters) {
    const key = normalizeMonsterName(m.name);
    if (!key) continue;
    const prev = seen.get(key);
    // Preferir versão completa (não truncada) caso haja duplicata
    if (!prev || (prev.isTruncated && !m.isTruncated)) {
      seen.set(key, m);
    }
  }
  return Array.from(seen.values());
}

async function resolveSafePdfPath(pdfId: string): Promise<string> {
  const safeBase = path.basename(pdfId.trim());
  if (!safeBase || safeBase === '.' || safeBase === '..') {
    throw new Error('Identificador de PDF inválido.');
  }

  const directPath = path.join(PDF_UPLOADS_DIR, safeBase);
  try {
    await fs.access(directPath);
    return directPath;
  } catch {
    if (!safeBase.toLowerCase().endsWith('.pdf')) {
      const withExt = path.join(PDF_UPLOADS_DIR, `${safeBase}.pdf`);
      await fs.access(withExt);
      return withExt;
    }
    throw new Error(`PDF "${safeBase}" não encontrado em ./data/uploads/pdfs/.`);
  }
}

interface PositionedTextItem {
  str: string;
  x: number;
  y: number;
  width: number;
}

function formatColumnLines(items: PositionedTextItem[]): string {
  if (items.length === 0) return '';
  // Ordena por Y decrescente (topo -> base) e X crescente na mesma linha
  const sorted = [...items].sort((a, b) => {
    if (Math.abs(a.y - b.y) > 3.5) return b.y - a.y;
    return a.x - b.x;
  });

  const lines: string[] = [];
  let currentLine: string[] = [];
  let lastY: number | null = null;

  for (const item of sorted) {
    if (lastY !== null && Math.abs(item.y - lastY) > 3.5) {
      lines.push(currentLine.join(' ').replace(/\s+/g, ' ').trim());
      currentLine = [];
    }
    currentLine.push(item.str);
    lastY = item.y;
  }

  if (currentLine.length > 0) {
    lines.push(currentLine.join(' ').replace(/\s+/g, ' ').trim());
  }

  return lines.filter(Boolean).join('\n');
}

async function extractPageTextColumnAware(
  pdfDoc: pdfjsLib.PDFDocumentProxy,
  pageNumber: number,
): Promise<string> {
  const page = await pdfDoc.getPage(pageNumber);
  const viewport = page.getViewport({ scale: 1 });
  const textContent = await page.getTextContent();

  const items: PositionedTextItem[] = [];
  for (const raw of textContent.items) {
    if (!('str' in raw) || typeof raw.str !== 'string') continue;
    const text = raw.str.trim();
    if (!text) continue;
    const transform = raw.transform as number[];
    items.push({
      str: text,
      x: transform[4] ?? 0,
      y: transform[5] ?? 0,
      width: 'width' in raw && typeof raw.width === 'number' ? raw.width : 0,
    });
  }

  if (items.length === 0) return '';

  // Heurística de detecção de 2 colunas típica de livros D&D 5e
  const midX = viewport.width / 2;
  const gutterMin = midX - viewport.width * 0.04;
  const gutterMax = midX + viewport.width * 0.04;

  const leftItems: PositionedTextItem[] = [];
  const rightItems: PositionedTextItem[] = [];
  let crossingMidCount = 0;

  for (const item of items) {
    const startX = item.x;
    const endX = item.x + item.width;
    if (startX < gutterMin && endX > gutterMax) {
      crossingMidCount++;
    }
    if (startX < midX) {
      leftItems.push(item);
    } else {
      rightItems.push(item);
    }
  }

  const isTwoColumn =
    leftItems.length >= 12 &&
    rightItems.length >= 12 &&
    crossingMidCount / items.length < 0.12;

  if (!isTwoColumn) {
    return formatColumnLines(items);
  }

  const leftText = formatColumnLines(leftItems);
  const rightText = formatColumnLines(rightItems);
  return `${leftText}\n\n${rightText}`.trim();
}

export function getExtractionJob(jobId: string): ExtractionJobSnapshot | null {
  return activeJobs.get(jobId)?.snapshot ?? null;
}

export function cancelExtractionJob(jobId: string): boolean {
  const record = activeJobs.get(jobId);
  if (!record || record.snapshot.status !== 'running') {
    return false;
  }
  record.snapshot.status = 'cancelled';
  record.controller.abort();
  return true;
}

export function cancelExtractionJobsForCampaign(
  campaignId: string,
  pdfIds: string[] = [],
): number {
  const pdfSet = new Set(pdfIds.filter(Boolean));
  let cancelledCount = 0;
  for (const record of activeJobs.values()) {
    if (record.snapshot.status !== 'running') continue;
    const matchCampaign = record.snapshot.campaignId === campaignId;
    const matchPdf = pdfSet.has(record.snapshot.pdfId);
    if (matchCampaign || matchPdf) {
      record.snapshot.status = 'cancelled';
      record.controller.abort();
      cancelledCount++;
    }
  }
  return cancelledCount;
}

export async function startBestiaryExtractionJob(
  params: StartBestiaryJobParams,
): Promise<ExtractionJobSnapshot> {
  // Valida existência do PDF antes de retornar o jobId
  const pdfPath = await resolveSafePdfPath(params.pdfId);
  const fileBuffer = await fs.readFile(pdfPath);
  const loadingTask = pdfjsLib.getDocument({ data: new Uint8Array(fileBuffer) });
  const pdfDoc = await loadingTask.promise;

  const pdfTotalPages = pdfDoc.numPages;
  const startPage =
    params.mode === 'range'
      ? Math.max(1, Math.min(pdfTotalPages, params.startPage ?? 1))
      : 1;
  const endPage =
    params.mode === 'range'
      ? Math.max(startPage, Math.min(pdfTotalPages, params.endPage ?? pdfTotalPages))
      : pdfTotalPages;

  const jobId = `job-${crypto.randomUUID().slice(0, 8)}`;
  const controller = new AbortController();
  const snapshot: ExtractionJobSnapshot = {
    jobId,
    pdfId: params.pdfId,
    campaignId: params.campaignId,
    mode: params.mode,
    status: 'running',
    currentPage: startPage,
    totalPages: endPage - startPage + 1,
    skippedPages: 0,
    monstersFoundCount: 0,
    startedAt: Date.now(),
  };

  activeJobs.set(jobId, { snapshot, controller });

  // Executa fila sequencial em background sem bloquear a resposta HTTP
  void runExtractionLoop({
    jobId,
    pdfId: params.pdfId,
    pdfDoc,
    loadingTask,
    startPage,
    endPage,
    pdfTotalPages,
    mode: params.mode,
    provider: params.provider,
    baseUrl: params.baseUrl,
    model: params.model,
    io: params.io,
    snapshot,
    signal: controller.signal,
  });

  return snapshot;
}

async function runExtractionLoop(ctx: {
  jobId: string;
  pdfId: string;
  pdfDoc: pdfjsLib.PDFDocumentProxy;
  loadingTask: pdfjsLib.PDFDocumentLoadingTask;
  startPage: number;
  endPage: number;
  pdfTotalPages: number;
  mode: ScanMode;
  provider: AiProvider;
  baseUrl?: string;
  model: string;
  io?: SocketIOServer;
  snapshot: ExtractionJobSnapshot;
  signal: AbortSignal;
}) {
  const {
    jobId,
    pdfId,
    pdfDoc,
    loadingTask,
    startPage,
    endPage,
    pdfTotalPages,
    mode,
    provider,
    baseUrl,
    model,
    io,
    snapshot,
    signal,
  } = ctx;

  const processedPages = new Set<number>();
  const collectedNames = new Set<string>();
  const allExtracted: MonsterReviewItem[] = [];
  const pageTextCache = new Map<number, string>();

  async function getPageText(pageNum: number): Promise<string> {
    const cached = pageTextCache.get(pageNum);
    if (cached !== undefined) return cached;
    const text = await extractPageTextColumnAware(pdfDoc, pageNum);
    pageTextCache.set(pageNum, text);
    return text;
  }

  try {
    for (let page = startPage; page <= endPage; page++) {
      if (signal.aborted) {
        snapshot.status = 'cancelled';
        snapshot.finishedAt = Date.now();
        io?.emit('ai:extraction:error', {
          jobId,
          aborted: true,
          error: 'Extração cancelada pelo usuário.',
        });
        return;
      }

      if (processedPages.has(page)) {
        continue;
      }

      snapshot.currentPage = page;
      const pageText = await getPageText(page);

      if (mode === 'auto-detect') {
        const preFilter = isLikelyMonsterPage(pageText);
        if (!preFilter.isMatch) {
          snapshot.skippedPages += 1;
          processedPages.add(page);
          io?.emit('ai:extraction:progress', {
            jobId,
            currentPage: page,
            totalPages: snapshot.totalPages,
            skippedPages: snapshot.skippedPages,
            monstersFoundCount: snapshot.monstersFoundCount,
            latestMonsters: [],
          });
          continue;
        }
      }

      const firstPass = await extractMonstersWithLocalLlm({
        provider,
        baseUrl,
        model,
        pageText,
        pageNumber: page,
        sourcePdfId: pdfId,
        mergedWithNextPage: false,
        signal,
      });

      if (signal.aborted || firstPass.code === 'ABORTED') {
        snapshot.status = 'cancelled';
        snapshot.finishedAt = Date.now();
        io?.emit('ai:extraction:error', {
          jobId,
          aborted: true,
          error: 'Extração cancelada pelo usuário.',
        });
        return;
      }

      if (!firstPass.ok) {
        // Se o servidor local caiu/offline, interrompe o job com erro claro
        if (firstPass.code === 'OLLAMA_OFFLINE') {
          snapshot.status = 'error';
          snapshot.error = firstPass.error;
          snapshot.finishedAt = Date.now();
          io?.emit('ai:extraction:error', {
            jobId,
            aborted: false,
            error: firstPass.error ?? 'Servidor de IA local indisponível.',
          });
          return;
        }
        processedPages.add(page);
        io?.emit('ai:extraction:progress', {
          jobId,
          currentPage: page,
          totalPages: snapshot.totalPages,
          skippedPages: snapshot.skippedPages,
          monstersFoundCount: snapshot.monstersFoundCount,
          latestMonsters: [],
          warning: firstPass.error,
        });
        continue;
      }

      let pageMonsters = firstPass.monsters;
      processedPages.add(page);

      // Recuperação de 2 páginas se houver qualquer ficha truncada
      const hasTruncated = pageMonsters.some((m) => m.isTruncated);
      if (hasTruncated && page + 1 <= pdfTotalPages && !processedPages.has(page + 1)) {
        const nextText = await getPageText(page + 1);
        const combinedText = `${pageText}\n\n--- PAGE ${page + 1} ---\n\n${nextText}`;

        const mergedPass = await extractMonstersWithLocalLlm({
          provider,
          baseUrl,
          model,
          pageText: combinedText,
          pageNumber: page,
          sourcePdfId: pdfId,
          mergedWithNextPage: true,
          signal,
        });

        if (signal.aborted || mergedPass.code === 'ABORTED') {
          snapshot.status = 'cancelled';
          snapshot.finishedAt = Date.now();
          io?.emit('ai:extraction:error', {
            jobId,
            aborted: true,
            error: 'Extração cancelada pelo usuário.',
          });
          return;
        }

        if (mergedPass.ok && mergedPass.monsters.length > 0) {
          pageMonsters = deduplicateMonstersByName(mergedPass.monsters);
          processedPages.add(page + 1);
        }
      }

      // Deduplicação contra monstros já extraídos no job
      const uniqueNew = deduplicateMonstersByName(pageMonsters).filter((m) => {
        const key = normalizeMonsterName(m.name);
        if (!key || collectedNames.has(key)) return false;
        collectedNames.add(key);
        return true;
      });

      if (uniqueNew.length > 0) {
        await appendReviewItems(uniqueNew, snapshot.campaignId);
        allExtracted.push(...uniqueNew);
        snapshot.monstersFoundCount = allExtracted.length;
      }

      io?.emit('ai:extraction:progress', {
        jobId,
        currentPage: page,
        totalPages: snapshot.totalPages,
        skippedPages: snapshot.skippedPages,
        monstersFoundCount: snapshot.monstersFoundCount,
        latestMonsters: uniqueNew,
      });
    }

    snapshot.status = 'completed';
    snapshot.finishedAt = Date.now();
    io?.emit('ai:extraction:complete', {
      jobId,
      totalPages: snapshot.totalPages,
      skippedPages: snapshot.skippedPages,
      monstersFoundCount: snapshot.monstersFoundCount,
      monsters: allExtracted,
    });
  } catch (err) {
    snapshot.status = 'error';
    snapshot.error = err instanceof Error ? err.message : String(err);
    snapshot.finishedAt = Date.now();
    io?.emit('ai:extraction:error', {
      jobId,
      aborted: false,
      error: snapshot.error,
    });
  } finally {
    await loadingTask.destroy().catch(() => {});
  }
}
