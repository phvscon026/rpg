import { useEffect, useRef, useState } from 'react';
import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { BookOpen, FileUp, Loader2 } from 'lucide-react';
import { PdfReaderCore } from '../../components/pdf/PdfReaderCore';
import { getSocket } from '../../lib/socket';

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

export interface SharedPdfItem {
  id: string;
  code: string;
  campaignId: string;
  title: string;
  fileName: string;
  pdfUrl: string;
  uploadedBy: string;
  addedAt: number;
}

interface SessionPdfLibraryProps {
  roomCode: string;
  campaignId: string;
  uploaderName: string;
  onNotify?: (msg: string) => void;
}

export function SessionPdfLibrary({
  roomCode,
  campaignId,
  uploaderName,
  onNotify,
}: SessionPdfLibraryProps) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [pdfs, setPdfs] = useState<SharedPdfItem[]>([]);
  const [selectedPdfId, setSelectedPdfId] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [loadingList, setLoadingList] = useState(true);
  const [pdfDoc, setPdfDoc] = useState<pdfjsLib.PDFDocumentProxy | null>(null);
  const [loadingDoc, setLoadingDoc] = useState(false);
  const [currentPage, setCurrentPage] = useState(1);

  const activePdf = pdfs.find((p) => p.id === selectedPdfId) ?? pdfs[0] ?? null;

  useEffect(() => {
    let mounted = true;
    setLoadingList(true);
    fetch(
      `/api/sessions/${encodeURIComponent(roomCode)}/pdfs?campaignId=${encodeURIComponent(campaignId)}`,
    )
      .then((r) => (r.ok ? r.json() : null))
      .then((data: { ok?: boolean; pdfs?: SharedPdfItem[] } | null) => {
        if (!mounted) return;
        const list = data?.pdfs ?? [];
        setPdfs(list);
        if (list.length > 0 && !selectedPdfId) setSelectedPdfId(list[0].id);
      })
      .catch(() => {})
      .finally(() => {
        if (mounted) setLoadingList(false);
      });

    const socket = getSocket();
    function handlePdfsUpdated(payload?: { code?: string; campaignId?: string; pdf?: SharedPdfItem }) {
      if (!payload?.pdf) return;
      if (payload.code && payload.code !== roomCode && payload.campaignId !== campaignId) return;
      setPdfs((prev) => {
        if (prev.some((x) => x.id === payload.pdf!.id)) return prev;
        return [payload.pdf!, ...prev];
      });
      setSelectedPdfId((cur) => cur ?? payload.pdf!.id);
      onNotify?.(`Novo livro disponível: "${payload.pdf.title}"`);
    }

    socket.on('session:pdfs-updated', handlePdfsUpdated);
    return () => {
      mounted = false;
      socket.off('session:pdfs-updated', handlePdfsUpdated);
    };
  }, [roomCode, campaignId]);

  useEffect(() => {
    if (!activePdf?.pdfUrl) {
      setPdfDoc(null);
      return;
    }

    let cancelled = false;
    let task: pdfjsLib.PDFDocumentLoadingTask | null = null;
    setLoadingDoc(true);
    setCurrentPage(1);

    (async () => {
      try {
        const res = await fetch(activePdf.pdfUrl);
        if (!res.ok) throw new Error('Falha ao baixar PDF.');
        const buf = await res.arrayBuffer();
        if (cancelled) return;
        task = pdfjsLib.getDocument({ data: new Uint8Array(buf) });
        const loaded = await task.promise;
        if (cancelled) {
          await task.destroy();
          return;
        }
        setPdfDoc(loaded);
      } catch {
        if (!cancelled) setPdfDoc(null);
      } finally {
        if (!cancelled) setLoadingDoc(false);
      }
    })();

    return () => {
      cancelled = true;
      if (task) void task.destroy();
    };
  }, [activePdf?.pdfUrl]);

  async function handleUploadPdf(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file || uploading) return;
    setUploading(true);
    try {
      const fd = new FormData();
      fd.append('file', file, file.name);
      fd.append('campaignId', campaignId);
      fd.append('uploadedBy', uploaderName);

      const res = await fetch(`/api/sessions/${encodeURIComponent(roomCode)}/pdfs`, {
        method: 'POST',
        body: fd,
      });
      const data = (await res.json().catch(() => null)) as {
        ok?: boolean;
        pdf?: SharedPdfItem;
        error?: string;
      } | null;

      if (!res.ok || !data?.ok || !data.pdf) {
        throw new Error(data?.error || 'Erro ao enviar livro PDF.');
      }

      setPdfs((prev) => (prev.some((x) => x.id === data.pdf!.id) ? prev : [data.pdf!, ...prev]));
      setSelectedPdfId(data.pdf.id);
      onNotify?.(`Livro "${data.pdf.title}" enviado para a mesa.`);
    } catch (err) {
      onNotify?.(err instanceof Error ? err.message : 'Erro ao enviar arquivo PDF.');
    } finally {
      setUploading(false);
      e.target.value = '';
    }
  }

  return (
    <div className="space-y-3">
      {/* Barra superior de Livros da Sessão */}
      <div className="p-3 rounded-lg bg-[#FFFFFF] border border-[#EAEAEA] flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2 min-w-0">
          <span className="inline-flex items-center gap-1.5 text-xs font-extrabold uppercase tracking-wider text-[#9B0059]">
            <BookOpen className="w-4 h-4" /> Livros da Sessão ({pdfs.length})
          </span>

          {pdfs.length > 0 && (
            <div className="flex flex-wrap gap-1.5">
              {pdfs.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => setSelectedPdfId(p.id)}
                  className={`px-2.5 py-1 rounded-md text-xs font-semibold border cursor-pointer transition-colors ${
                    activePdf?.id === p.id
                      ? 'bg-[#FDF5F9] border-[#E0007A] text-[#9B0059]'
                      : 'bg-[#FAFAFA] border-[#EAEAEA] text-[#333333] hover:border-[#C4C4C4]'
                  }`}
                >
                  {p.title}
                </button>
              ))}
            </div>
          )}
        </div>

        <button
          type="button"
          disabled={uploading}
          onClick={() => fileInputRef.current?.click()}
          className="h-9 px-3.5 rounded-md bg-[#E0007A] hover:bg-[#C4006B] text-[#FFFFFF] text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
        >
          {uploading ? <Loader2 className="w-4 h-4 animate-spin" /> : <FileUp className="w-4 h-4" />}
          <span>{uploading ? 'Enviando...' : 'Subir Livro PDF'}</span>
        </button>
        <input
          ref={fileInputRef}
          type="file"
          accept="application/pdf,.pdf"
          className="hidden"
          onChange={handleUploadPdf}
        />
      </div>

      {/* Leitor de PDF completo */}
      {loadingList ? (
        <div className="py-16 text-center text-sm text-[#767676]">Carregando livros da sessão...</div>
      ) : !activePdf ? (
        <div className="py-14 px-6 rounded-lg bg-[#FFFFFF] border border-dashed border-[#D8D8D8] text-center space-y-3">
          <BookOpen className="w-8 h-8 text-[#E0007A] mx-auto" />
          <div className="space-y-1">
            <h3 className="text-base font-bold text-[#111111]">Nenhum livro PDF nesta sessão</h3>
            <p className="text-xs text-[#767676]">
              Clique em <strong>Subir Livro PDF</strong> acima para compartilhar um livro de regras
              ou aventura com toda a mesa.
            </p>
          </div>
        </div>
      ) : loadingDoc || !pdfDoc ? (
        <div className="py-16 rounded-lg bg-[#1A1815] text-[#A69D8F] flex items-center justify-center gap-2 text-sm">
          <Loader2 className="w-4 h-4 animate-spin" /> Abrindo "{activePdf.title}"...
        </div>
      ) : (
        <div className="h-[calc(100vh-210px)] min-h-[540px] rounded-lg overflow-hidden border border-[#2D2924] bg-[#141210] text-[#F1ECE1]">
          <PdfReaderCore
            pdfDoc={pdfDoc}
            page={currentPage}
            onPageChange={setCurrentPage}
            storageKey="mesaviva:pdf-prefs:player"
          />
        </div>
      )}
    </div>
  );
}
