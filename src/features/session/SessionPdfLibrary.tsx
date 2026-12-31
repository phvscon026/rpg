import { useEffect, useRef, useState } from 'react';
import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { BookOpen, FileUp, Loader2 } from 'lucide-react';
import { PdfReaderCore } from '../../components/pdf/PdfReaderCore';
import { isSupabaseConfigured, supabase } from '../../services/supabase/client';
import { broadcastToTable } from '../../services/supabase/realtime';
import {
  listSessionRulebooks,
  uploadSessionRulebook,
  type SharedRulebookItem,
} from '../../services/supabase/sessions';
import { assetUrl } from '../../utils/api';

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

export type SharedPdfItem = SharedRulebookItem;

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

    void listSessionRulebooks(campaignId)
      .then((list) => {
        if (!mounted) return;
        setPdfs(list);
        if (list.length > 0) {
          setSelectedPdfId((cur) => cur ?? list[0].id);
        }
      })
      .finally(() => {
        if (mounted) setLoadingList(false);
      });

    if (!isSupabaseConfigured || !supabase) {
      return () => {
        mounted = false;
      };
    }

    const channel = supabase
      .channel(`rulebooks:${campaignId}`)
      .on(
        'postgres_changes',
        {
          event: 'INSERT',
          schema: 'public',
          table: 'rulebooks',
          filter: `campaign_id=eq.${campaignId}`,
        },
        (change) => {
          const row = change.new as {
            id?: string;
            campaign_id?: string;
            session_code?: string;
            title?: string;
            file_name?: string;
            file_url?: string;
            file_path?: string;
            uploaded_by?: string;
            created_at?: string;
          };
          if (!row?.id || !row.file_url) return;
          const item: SharedPdfItem = {
            id: row.id,
            code: row.session_code || roomCode,
            campaignId: row.campaign_id || campaignId,
            title: row.title || row.file_name || 'Livro PDF',
            fileName: row.file_name || 'livro.pdf',
            pdfUrl: row.file_url,
            filePath: row.file_path || '',
            uploadedBy: row.uploaded_by || 'Mesa',
            addedAt: row.created_at ? new Date(row.created_at).getTime() : Date.now(),
          };
          setPdfs((prev) => (prev.some((x) => x.id === item.id) ? prev : [item, ...prev]));
          setSelectedPdfId((cur) => cur ?? item.id);
          onNotify?.(`Novo livro disponível: "${item.title}"`);
        },
      )
      .subscribe();

    return () => {
      mounted = false;
      void supabase?.removeChannel(channel);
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
        const res = await fetch(assetUrl(activePdf.pdfUrl));
        if (!res.ok) throw new Error('Falha ao baixar PDF.');
        const buf = await res.arrayBuffer();
        if (cancelled) return;
        // AppSec (SEC-14): pdf.js v6 removeu a execução de JS embutido em PDF
        // (sem eval/new Function no worker) — worker local via import ?url.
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
      const uploaded = await uploadSessionRulebook({
        campaignId,
        roomCode,
        file,
        uploadedBy: uploaderName,
      });

      setPdfs((prev) => (prev.some((x) => x.id === uploaded.id) ? prev : [uploaded, ...prev]));
      setSelectedPdfId(uploaded.id);
      await broadcastToTable(roomCode, 'session:pdfs-updated', {
        code: roomCode,
        campaignId,
        pdf: uploaded,
      });
      onNotify?.(`Livro "${uploaded.title}" enviado para a mesa.`);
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
      <div className="p-3 rounded-lg bg-surface border border-subtle flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2 min-w-0">
          <span className="inline-flex items-center gap-1.5 text-xs font-extrabold uppercase tracking-wider text-accent-text">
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
                      ? 'bg-accent-soft border-accent text-accent-text'
                      : 'bg-canvas border-subtle text-ink-secondary hover:border-strong'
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
          className="h-9 px-3.5 rounded-md bg-accent hover:bg-accent-hover text-accent-contrast text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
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
        <div className="py-16 text-center text-sm text-ink-muted">Carregando livros da sessão...</div>
      ) : !activePdf ? (
        <div className="py-14 px-6 rounded-lg bg-surface border border-dashed border-strong text-center space-y-3">
          <BookOpen className="w-8 h-8 text-accent mx-auto" />
          <div className="space-y-1">
            <h3 className="text-base font-bold text-ink">Nenhum livro PDF nesta sessão</h3>
            <p className="text-xs text-ink-muted">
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
