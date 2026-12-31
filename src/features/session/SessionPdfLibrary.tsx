import { useCallback, useEffect, useRef, useState } from 'react';
import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import type { RealtimeChannel } from '@supabase/supabase-js';
import { BookOpen, FileUp, Loader2, Trash2 } from 'lucide-react';
import { PdfReaderCore } from '../../components/pdf/PdfReaderCore';
import { Button, Modal } from '../../components/ui';
import { isSupabaseConfigured, supabase } from '../../services/supabase/client';
import { broadcastToTable } from '../../services/supabase/realtime';
import {
  deleteSessionRulebook,
  listSessionRulebooks,
  uploadSessionRulebook,
  type SharedRulebookItem,
} from '../../services/supabase/sessions';
import { useSessionStore } from '../../stores/useSessionStore';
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
  const channelRef = useRef<RealtimeChannel | null>(null);
  const activePdfIdRef = useRef<string | null>(null);
  const pdfDocRef = useRef<pdfjsLib.PDFDocumentProxy | null>(null);
  const recentlyDeletedIdsRef = useRef<Set<string>>(new Set());

  const [pdfs, setPdfs] = useState<SharedPdfItem[]>([]);
  const [selectedPdfId, setSelectedPdfId] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [loadingList, setLoadingList] = useState(true);
  const [pdfDoc, setPdfDoc] = useState<pdfjsLib.PDFDocumentProxy | null>(null);
  const [loadingDoc, setLoadingDoc] = useState(false);
  const [currentPage, setCurrentPage] = useState(1);

  // Estado de confirmação de remoção de PDF
  const [deleteTarget, setDeleteTarget] = useState<SharedPdfItem | null>(null);
  const [deleting, setDeleting] = useState(false);

  const activePdf = pdfs.find((p) => p.id === selectedPdfId) ?? pdfs[0] ?? null;

  useEffect(() => {
    activePdfIdRef.current = activePdf?.id ?? null;
  }, [activePdf?.id]);

  useEffect(() => {
    pdfDocRef.current = pdfDoc;
  }, [pdfDoc]);

  const applyRemoteDeletion = useCallback(
    (deletedId: string, silentIfLocal = false) => {
      if (!deletedId) return;
      const wasLocal = recentlyDeletedIdsRef.current.has(deletedId);
      if (wasLocal) {
        recentlyDeletedIdsRef.current.delete(deletedId);
        if (silentIfLocal) return;
      }

      const wasViewing = activePdfIdRef.current === deletedId;
      if (wasViewing && pdfDocRef.current) {
        const docToCleanup = pdfDocRef.current;
        pdfDocRef.current = null;
        setPdfDoc(null);
        void docToCleanup.cleanup().catch(() => {});
      }

      let removedAny = false;
      setPdfs((prev) => {
        if (!prev.some((p) => p.id === deletedId)) return prev;
        removedAny = true;
        const remaining = prev.filter((p) => p.id !== deletedId);
        if (wasViewing || selectedPdfId === deletedId) {
          setSelectedPdfId(remaining[0]?.id ?? null);
        }
        return remaining;
      });

      setDeleteTarget((cur) => (cur?.id === deletedId ? null : cur));

      if (removedAny && !wasLocal) {
        onNotify?.('O PDF foi removido da sessão.');
      }
    },
    [onNotify, selectedPdfId],
  );

  useEffect(() => {
    let mounted = true;
    setLoadingList(true);

    void listSessionRulebooks(campaignId)
      .then((list) => {
        if (!mounted) return;
        setPdfs(list);
        if (list.length > 0) {
          setSelectedPdfId((cur) => cur ?? list[0].id);
        } else {
          setSelectedPdfId(null);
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
      .on(
        'postgres_changes',
        {
          event: 'DELETE',
          schema: 'public',
          table: 'rulebooks',
          filter: `campaign_id=eq.${campaignId}`,
        },
        (change) => {
          const oldRow = change.old as { id?: string };
          if (oldRow?.id) {
            applyRemoteDeletion(oldRow.id, true);
          }
        },
      )
      .on('broadcast', { event: 'rulebook:deleted' }, ({ payload }) => {
        const evt = payload as { rulebookId?: string; campaignId?: string } | undefined;
        if (evt?.rulebookId && (!evt.campaignId || evt.campaignId === campaignId)) {
          applyRemoteDeletion(evt.rulebookId, true);
        }
      })
      .subscribe();

    channelRef.current = channel;

    return () => {
      mounted = false;
      channelRef.current = null;
      void supabase?.removeChannel(channel);
    };
  }, [roomCode, campaignId, applyRemoteDeletion]);

  useEffect(() => {
    if (!activePdf?.pdfUrl) {
      if (pdfDocRef.current) {
        const oldDoc = pdfDocRef.current;
        pdfDocRef.current = null;
        void oldDoc.cleanup().catch(() => {});
      }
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

  async function handleConfirmDeletePdf() {
    if (!deleteTarget || deleting) return;
    setDeleting(true);
    const target = deleteTarget;
    try {
      const { gmToken } = useSessionStore.getState();
      await deleteSessionRulebook({
        campaignId,
        rulebookId: target.id,
        gmToken,
        sessionCode: roomCode,
      });

      // Marca como remoção local para evitar toast duplicado ao receber o evento de volta
      recentlyDeletedIdsRef.current.add(target.id);

      // Libera memória do pdfjs-dist imediatamente se este livro estiver aberto
      if (activePdf?.id === target.id && pdfDocRef.current) {
        const docToCleanup = pdfDocRef.current;
        pdfDocRef.current = null;
        setPdfDoc(null);
        void docToCleanup.cleanup().catch(() => {});
      }

      const remaining = pdfs.filter((p) => p.id !== target.id);
      setPdfs(remaining);
      if (selectedPdfId === target.id || activePdf?.id === target.id) {
        setSelectedPdfId(remaining[0]?.id ?? null);
      }
      setDeleteTarget(null);

      // Broadcast em tempo real para todos na sala (mesa:${campaignId}, código e canal rulebooks:${campaignId})
      const payload = { rulebookId: target.id, campaignId };
      void broadcastToTable(campaignId, 'rulebook:deleted', payload);
      if (roomCode) {
        void broadcastToTable(roomCode, 'rulebook:deleted', payload);
      }
      if (channelRef.current) {
        void channelRef.current.send({
          type: 'broadcast',
          event: 'rulebook:deleted',
          payload,
        });
      }

      onNotify?.(`Livro "${target.title}" removido da sessão.`);
    } catch (err) {
      onNotify?.(err instanceof Error ? err.message : 'Erro ao remover arquivo PDF.');
    } finally {
      setDeleting(false);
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
              {pdfs.map((p) => {
                const isSelected = activePdf?.id === p.id;
                return (
                  <div
                    key={p.id}
                    className={`inline-flex items-center rounded-md border transition-colors ${
                      isSelected
                        ? 'bg-accent-soft border-accent text-accent-text'
                        : 'bg-canvas border-subtle text-ink-secondary hover:border-strong'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => setSelectedPdfId(p.id)}
                      className="px-2.5 py-1.5 text-xs font-semibold cursor-pointer max-w-[180px] truncate"
                    >
                      {p.title}
                    </button>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        setDeleteTarget(p);
                      }}
                      title={`Remover "${p.title}"`}
                      aria-label={`Remover livro ${p.title}`}
                      className="pr-2 pl-1 py-1.5 text-ink-muted hover:text-[var(--danger-text)] cursor-pointer flex items-center justify-center"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {activePdf && (
            <button
              type="button"
              disabled={deleting}
              onClick={() => setDeleteTarget(activePdf)}
              title={`Remover "${activePdf.title}" da sessão`}
              className="h-9 px-3 rounded-md bg-crimson-soft border border-crimson text-[var(--danger-text)] hover:bg-crimson hover:text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer transition-colors disabled:opacity-60"
            >
              <Trash2 className="w-4 h-4" />
              <span>Remover PDF</span>
            </button>
          )}

          <button
            type="button"
            disabled={uploading}
            onClick={() => fileInputRef.current?.click()}
            className="h-9 px-3.5 rounded-md bg-accent hover:bg-accent-hover text-accent-contrast text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
          >
            {uploading ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <FileUp className="w-4 h-4" />
            )}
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
      </div>

      {/* Leitor de PDF completo */}
      {loadingList ? (
        <div className="py-16 text-center text-sm text-ink-muted">
          Carregando livros da sessão...
        </div>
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
        <div className="h-[calc(100dvh-210px)] min-h-[540px] rounded-lg overflow-hidden border border-[#2D2924] bg-[#141210] text-[#F1ECE1]">
          <PdfReaderCore
            pdfDoc={pdfDoc}
            page={currentPage}
            onPageChange={setCurrentPage}
            storageKey="mesaviva:pdf-prefs:player"
          />
        </div>
      )}

      {/* Modal de Confirmação de Remoção de Livro PDF */}
      <Modal
        open={Boolean(deleteTarget)}
        onClose={() => {
          if (!deleting) setDeleteTarget(null);
        }}
        title="Remover Livro PDF"
        subtitle="Confirme a remoção deste arquivo da sessão."
        size="sm"
      >
        <div className="space-y-4">
          <div className="p-3 rounded-md bg-inset border border-subtle space-y-1">
            <div className="text-sm font-bold text-ink break-words">{deleteTarget?.title}</div>
            {deleteTarget?.fileName && deleteTarget.fileName !== deleteTarget.title && (
              <div className="text-xs text-ink-muted break-all">{deleteTarget.fileName}</div>
            )}
          </div>

          <p className="text-xs text-ink-secondary leading-relaxed">
            Este arquivo PDF será removido da sessão para{' '}
            <strong className="text-ink">todos os participantes conectados</strong> (Mestre e
            Jogadores) e apagado do armazenamento se não for usado em outra mesa.
          </p>

          <div className="flex justify-end gap-2 pt-1">
            <Button
              variant="secondary"
              size="sm"
              disabled={deleting}
              onClick={() => setDeleteTarget(null)}
            >
              Cancelar
            </Button>
            <Button
              variant="danger"
              size="sm"
              disabled={deleting}
              icon={
                deleting ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Trash2 className="w-3.5 h-3.5" />
                )
              }
              onClick={() => void handleConfirmDeletePdf()}
            >
              {deleting ? 'Removendo...' : 'Remover PDF'}
            </Button>
          </div>
        </div>
      </Modal>
    </div>
  );
}
