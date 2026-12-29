import { useEffect, useState } from 'react';
import {
  AlertTriangle,
  BookOpenCheck,
  CheckCircle2,
  Loader2,
  Sparkles,
  Square,
  Wand2,
} from 'lucide-react';
import { Badge, Button, Input, Modal } from '../../../components/ui';
import { db } from '../../../db/database';
import {
  cancelExtractionJobApi,
  startPdfBestiaryExtractionApi,
  summarizePdfPageApi,
  uploadPdfToServer,
} from '../../../lib/aiApi';
import { getSocket } from '../../../lib/socket';
import type { PdfBook } from '../../../types';

interface SummarizeModalProps {
  open: boolean;
  onClose: () => void;
  bookTitle: string;
  pageNumber: number;
  getPageText: () => Promise<string>;
}

export function PdfSummarizeModal({
  open,
  onClose,
  bookTitle,
  pageNumber,
  getPageText,
}: SummarizeModalProps) {
  const [question, setQuestion] = useState('');
  const [loading, setLoading] = useState(false);
  const [summary, setSummary] = useState('');
  const [error, setError] = useState<string | null>(null);

  async function runSummarize(customQuestion?: string) {
    setLoading(true);
    setError(null);
    try {
      const text = await getPageText();
      if (!text.trim()) {
        setError('Esta página não possui texto extraível (pode ser uma página escaneada como imagem).');
        return;
      }
      const res = await summarizePdfPageApi({
        pageText: text,
        question: customQuestion?.trim() || undefined,
      });
      if (!res.ok) {
        setError(res.error || 'Não foi possível resumir a página.');
        return;
      }
      setSummary(res.summary);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao consultar IA local.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    if (open) {
      setSummary('');
      setError(null);
      setQuestion('');
      void runSummarize();
    }
  }, [open, pageNumber]);

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={`Explicar / Resumir — p. ${pageNumber}`}
      subtitle={bookTitle}
      size="lg"
    >
      <div className="space-y-4">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void runSummarize(question);
          }}
          className="flex items-center gap-2"
        >
          <div className="flex-1">
            <Input
              placeholder="Pergunta específica sobre esta página (opcional)..."
              value={question}
              onChange={(e) => setQuestion(e.target.value)}
              disabled={loading}
            />
          </div>
          <Button
            type="submit"
            variant="primary"
            disabled={loading}
            icon={loading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Sparkles className="w-4 h-4" />}
          >
            Consultar
          </Button>
        </form>

        {loading && (
          <div className="p-6 rounded-md bg-inset border border-subtle flex items-center justify-center gap-2.5 text-sm text-ink-secondary">
            <Loader2 className="w-4 h-4 animate-spin text-brass" />
            <span>Lendo página {pageNumber} com o Ollama local...</span>
          </div>
        )}

        {error && (
          <div className="p-3.5 rounded-md bg-crimson-soft border border-crimson text-xs text-[#E88A87] flex items-start gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{error}</span>
          </div>
        )}

        {summary && !loading && (
          <div className="p-4 rounded-md bg-inset border border-subtle text-sm text-ink whitespace-pre-wrap leading-relaxed max-h-[55vh] overflow-y-auto">
            {summary}
          </div>
        )}
      </div>
    </Modal>
  );
}

interface BatchExtractModalProps {
  open: boolean;
  onClose: () => void;
  campaignId: string;
  book: PdfBook;
  currentPage: number;
  numPages: number;
}

export function PdfBatchExtractModal({
  open,
  onClose,
  campaignId,
  book,
  currentPage,
  numPages,
}: BatchExtractModalProps) {
  const [mode, setMode] = useState<'auto' | 'range'>('auto');
  const [startPage, setStartPage] = useState(currentPage);
  const [endPage, setEndPage] = useState(Math.min(numPages, currentPage + 10));

  const [running, setRunning] = useState(false);
  const [jobId, setJobId] = useState<string | null>(null);
  const [progress, setProgress] = useState<{
    currentPage: number;
    totalPages: number;
    skippedPages: number;
    monstersFoundCount: number;
  } | null>(null);
  const [doneMessage, setDoneMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (open && !running) {
      setStartPage(currentPage);
      setEndPage(Math.min(numPages, currentPage + 10));
      setDoneMessage(null);
      setError(null);
      setProgress(null);
    }
  }, [open, currentPage, numPages]);

  useEffect(() => {
    if (!jobId) return;
    const socket = getSocket();

    function onProgress(payload: {
      jobId: string;
      currentPage: number;
      totalPages: number;
      skippedPages: number;
      monstersFoundCount: number;
    }) {
      if (payload.jobId !== jobId) return;
      setProgress({
        currentPage: payload.currentPage,
        totalPages: payload.totalPages,
        skippedPages: payload.skippedPages,
        monstersFoundCount: payload.monstersFoundCount,
      });
    }

    function onComplete(payload: {
      jobId: string;
      monstersFoundCount: number;
      skippedPages: number;
    }) {
      if (payload.jobId !== jobId) return;
      setRunning(false);
      setDoneMessage(
        `Concluído! ${payload.monstersFoundCount} monstro(s) enviado(s) para a Fila de Revisão (${payload.skippedPages} páginas puladas pelo pré-filtro).`,
      );
    }

    function onError(payload: { jobId: string; error?: string; aborted?: boolean }) {
      if (payload.jobId !== jobId) return;
      setRunning(false);
      setError(
        payload.aborted
          ? 'Extração cancelada pelo Mestre.'
          : payload.error || 'Erro durante a extração do PDF.',
      );
    }

    socket.on('ai:extraction:progress', onProgress);
    socket.on('ai:extraction:complete', onComplete);
    socket.on('ai:extraction:error', onError);

    return () => {
      socket.off('ai:extraction:progress', onProgress);
      socket.off('ai:extraction:complete', onComplete);
      socket.off('ai:extraction:error', onError);
    };
  }, [jobId]);

  async function handleStart(e: React.FormEvent) {
    e.preventDefault();
    setRunning(true);
    setError(null);
    setDoneMessage(null);
    try {
      const record = await db.blobs.get(book.blobId);
      if (!record) {
        throw new Error('Arquivo PDF não encontrado no IndexedDB.');
      }
      const serverPdfId = await uploadPdfToServer(book.id, record.data, campaignId);
      const res = await startPdfBestiaryExtractionApi({
        pdfId: serverPdfId,
        campaignId,
        mode,
        startPage: mode === 'range' ? startPage : undefined,
        endPage: mode === 'range' ? endPage : undefined,
      });
      if (!res.ok || !res.jobId) {
        throw new Error(res.error || 'Não foi possível iniciar a extração.');
      }
      setJobId(res.jobId);
      setProgress({
        currentPage: mode === 'range' ? startPage : 1,
        totalPages: mode === 'range' ? Math.max(1, endPage - startPage + 1) : numPages,
        skippedPages: 0,
        monstersFoundCount: 0,
      });
    } catch (err) {
      setRunning(false);
      setError(err instanceof Error ? err.message : 'Erro ao iniciar extração em lote.');
    }
  }

  async function handleCancel() {
    if (!jobId) return;
    await cancelExtractionJobApi(jobId);
  }

  const pct = progress
    ? Math.min(
        100,
        Math.round(
          (((mode === 'range' ? progress.currentPage - startPage + 1 : progress.currentPage) /
            Math.max(1, progress.totalPages)) *
            100),
        ),
      )
    : 0;

  return (
    <Modal
      open={open}
      onClose={() => {
        if (!running) onClose();
      }}
      title="Extrair Bestiário do PDF (IA Local)"
      subtitle={`${book.title} • ${numPages} páginas`}
      size="md"
    >
      <form onSubmit={handleStart} className="space-y-4">
        {/* Modo de varredura */}
        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            disabled={running}
            onClick={() => setMode('auto')}
            className={`p-3 rounded-md border text-left transition-colors cursor-pointer ${
              mode === 'auto'
                ? 'bg-brass-soft border-brass text-brass'
                : 'bg-inset border-subtle text-ink'
            }`}
          >
            <div className="text-xs font-bold">Detecção Automática</div>
            <div className="text-[11px] text-ink-secondary mt-0.5">
              Pré-filtro pula capas, índices e lore automaticamente.
            </div>
          </button>
          <button
            type="button"
            disabled={running}
            onClick={() => setMode('range')}
            className={`p-3 rounded-md border text-left transition-colors cursor-pointer ${
              mode === 'range'
                ? 'bg-brass-soft border-brass text-brass'
                : 'bg-inset border-subtle text-ink'
            }`}
          >
            <div className="text-xs font-bold">Intervalo de Páginas</div>
            <div className="text-[11px] text-ink-secondary mt-0.5">
              Escolha exatamente de qual página até qual página ler.
            </div>
          </button>
        </div>

        {mode === 'range' && (
          <div className="grid grid-cols-2 gap-3">
            <Input
              label="Página Inicial"
              type="number"
              min={1}
              max={numPages}
              value={startPage}
              disabled={running}
              onChange={(e) => setStartPage(Math.max(1, Math.min(numPages, Number(e.target.value) || 1)))}
            />
            <Input
              label="Página Final"
              type="number"
              min={startPage}
              max={numPages}
              value={endPage}
              disabled={running}
              onChange={(e) =>
                setEndPage(Math.max(startPage, Math.min(numPages, Number(e.target.value) || startPage)))
              }
            />
          </div>
        )}

        {/* Progresso em tempo real */}
        {progress && (
          <div className="p-4 rounded-md bg-inset border border-subtle space-y-2.5">
            <div className="flex items-center justify-between text-xs">
              <span className="text-ink font-semibold inline-flex items-center gap-1.5 tabular-stat">
                {running && <Loader2 className="w-3.5 h-3.5 animate-spin text-brass" />}
                Página {progress.currentPage} ({pct}%)
              </span>
              <div className="flex items-center gap-2">
                <Badge variant="gold" className="tabular-stat">
                  {progress.monstersFoundCount} monstros
                </Badge>
                {progress.skippedPages > 0 && (
                  <Badge variant="neutral" className="tabular-stat">
                    {progress.skippedPages} puladas
                  </Badge>
                )}
              </div>
            </div>
            <div className="h-2 rounded-xs bg-surface overflow-hidden">
              <div
                className="h-full bg-brass transition-all duration-300"
                style={{ width: `${pct}%` }}
              />
            </div>
          </div>
        )}

        {doneMessage && (
          <div className="p-3 rounded-md bg-verdigris-soft border border-verdigris text-xs text-[#82C9A0] flex items-start gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{doneMessage}</span>
          </div>
        )}

        {error && (
          <div className="p-3 rounded-md bg-crimson-soft border border-crimson text-xs text-[#E88A87] flex items-start gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{error}</span>
          </div>
        )}

        <div className="flex items-center justify-between gap-2 pt-2">
          <p className="text-[11px] text-ink-muted flex items-center gap-1">
            <BookOpenCheck className="w-3.5 h-3.5" /> Vai para a Fila de Revisão do Bestiário
          </p>
          <div className="flex items-center gap-2">
            {running ? (
              <Button
                type="button"
                variant="danger"
                size="sm"
                icon={<Square className="w-3.5 h-3.5" />}
                onClick={handleCancel}
              >
                Cancelar
              </Button>
            ) : (
              <>
                <Button type="button" variant="ghost" onClick={onClose}>
                  Fechar
                </Button>
                <Button
                  type="submit"
                  variant="primary"
                  icon={<Wand2 className="w-4 h-4" />}
                >
                  Iniciar Extração
                </Button>
              </>
            )}
          </div>
        </div>
      </form>
    </Modal>
  );
}

