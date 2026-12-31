import { generateUUID } from '../../utils/uuid';
import { assetUrl } from '../../utils/api';
import { downloadBlobSafely } from '../../utils/platform';
import { useEffect, useRef, useState } from 'react';
import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import {
  PDFCheckBox,
  PDFDocument,
  PDFDropdown,
  PDFRadioGroup,
  PDFTextField,
  rgb,
  StandardFonts,
} from 'pdf-lib';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  Eraser,
  FileUp,
  Loader2,
  MousePointer2,
  PaintBucket,
  RefreshCw,
  Save,
  Trash2,
  Type,
} from 'lucide-react';
import { PdfReaderCore } from '../../components/pdf/PdfReaderCore';
import type { RenderedPageContext } from '../../components/pdf/PdfPageCanvas';
import { Badge, Button, Card, Modal } from '../../components/ui';
import { db } from '../../db/database';
import { removeCharacterPdfSheet, saveCharacterPdfSheet } from '../../db/characters';
import type { Character } from '../../types';

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

interface PdfSheetEditorProps {
  character: Character;
  onCharacterUpdated?: (updated: Character) => void;
}

type EditorTool = 'select' | 'text' | 'whiteout' | 'eraser';

interface AcroFieldOverlay {
  id: string;
  fieldName: string;
  kind: 'text' | 'multiline' | 'checkbox';
  left: number;
  top: number;
  width: number;
  height: number;
  fontSize: number;
}

interface FreeAnnotation {
  id: string;
  page: number; // 1-indexed
  kind: 'text' | 'whiteout';
  xRatio: number;
  yRatio: number;
  wRatio: number;
  hRatio: number;
  text: string;
  fontSize: number;
  textColor: string;
  bgColor: string;
}

const TEXT_COLORS = [
  { label: 'Preto', value: '#11100E' },
  { label: 'Azul Caneta', value: '#1D4ED8' },
  { label: 'Carmesim', value: '#B83E3A' },
];

const WHITEOUT_COLORS = [
  { label: 'Branco', value: '#FFFFFF' },
  { label: 'Pergaminho', value: '#F5EFE0' },
];

function hexToRgbTuple(hex: string): [number, number, number] {
  const clean = hex.replace('#', '');
  const num = parseInt(clean.length === 3 ? clean.replace(/(.)/g, '$1$1') : clean, 16);
  const r = ((num >> 16) & 255) / 255;
  const g = ((num >> 8) & 255) / 255;
  const b = (num & 255) / 255;
  return [r, g, b];
}

function sanitizeWinAnsi(text: string): string {
  return text.replace(/[^\x20-\x7E\xA0-\xFF\n]/g, '');
}

interface PageEditOverlayProps {
  ctx: RenderedPageContext;
  tool: EditorTool;
  fontSize: number;
  textColor: string;
  whiteoutBg: string;
  formValues: Record<string, string | boolean>;
  pageAnnotations: FreeAnnotation[];
  onFormValueChange: (fieldName: string, value: string | boolean) => void;
  onAddAnnotation: (ann: FreeAnnotation) => void;
  onUpdateAnnotation: (id: string, patch: Partial<FreeAnnotation>) => void;
  onDeleteAnnotation: (id: string) => void;
}

function PageEditOverlay({
  ctx,
  tool,
  fontSize,
  textColor,
  whiteoutBg,
  formValues,
  pageAnnotations,
  onFormValueChange,
  onAddAnnotation,
  onUpdateAnnotation,
  onDeleteAnnotation,
}: PageEditOverlayProps) {
  const [acroFields, setAcroFields] = useState<AcroFieldOverlay[]>([]);
  const dragRef = useRef<{
    id: string;
    startX: number;
    startY: number;
    origXRatio: number;
    origYRatio: number;
  } | null>(null);

  useEffect(() => {
    let cancelled = false;
    ctx.pdfPage
      .getAnnotations()
      .then((annotations) => {
        if (cancelled) return;
        const list: AcroFieldOverlay[] = [];
        for (const rawAnnot of annotations) {
          const annot = rawAnnot as {
            id?: string;
            subtype?: string;
            fieldName?: string;
            fieldType?: string;
            checkBox?: boolean;
            multiLine?: boolean;
            rect?: [number, number, number, number];
          };
          if (annot.subtype !== 'Widget' || !annot.fieldName || !annot.rect) continue;
          const [x1, y1] = ctx.viewport.convertToViewportPoint(annot.rect[0], annot.rect[1]);
          const [x2, y2] = ctx.viewport.convertToViewportPoint(annot.rect[2], annot.rect[3]);
          const left = Math.min(x1, x2);
          const top = Math.min(y1, y2);
          const width = Math.abs(x2 - x1);
          const height = Math.abs(y2 - y1);
          if (width < 6 || height < 6) continue;

          const isCheck = annot.fieldType === 'Btn' && Boolean(annot.checkBox);
          const isMulti = annot.fieldType === 'Tx' && Boolean(annot.multiLine);
          if (annot.fieldType !== 'Tx' && !isCheck && annot.fieldType !== 'Ch') continue;

          list.push({
            id: annot.id || `${annot.fieldName}-${list.length}`,
            fieldName: annot.fieldName,
            kind: isCheck ? 'checkbox' : isMulti ? 'multiline' : 'text',
            left,
            top,
            width,
            height,
            fontSize: Math.max(9, Math.min(18, Math.round(height * 0.58))),
          });
        }
        setAcroFields(list);
      })
      .catch(() => {
        if (!cancelled) setAcroFields([]);
      });

    return () => {
      cancelled = true;
    };
  }, [ctx.pdfPage, ctx.viewport]);

  function handleCanvasClick(e: React.MouseEvent<HTMLDivElement>) {
    if (tool !== 'text' && tool !== 'whiteout') return;
    const rect = e.currentTarget.getBoundingClientRect();
    const xRatio = Math.max(0.01, Math.min(0.85, (e.clientX - rect.left) / rect.width));
    const yRatio = Math.max(0.01, Math.min(0.92, (e.clientY - rect.top) / rect.height));

    onAddAnnotation({
      id: `ann-${generateUUID().slice(0, 8)}`,
      page: ctx.pageNumber,
      kind: tool,
      xRatio,
      yRatio,
      wRatio: tool === 'whiteout' ? 0.16 : 0.18,
      hRatio: tool === 'whiteout' ? 0.036 : 0.034,
      text: '',
      fontSize,
      textColor,
      bgColor: whiteoutBg,
    });
  }

  return (
    <div
      onClick={handleCanvasClick}
      className={`absolute inset-0 ${
        tool === 'text' || tool === 'whiteout' ? 'cursor-crosshair' : ''
      }`}
    >
      {/* Campos AcroForm reais (sem texto duplicado: canvas renderizado com AnnotationMode.DISABLE) */}
      {tool === 'select' &&
        acroFields.map((field) => {
          const value = formValues[field.fieldName];
          if (field.kind === 'checkbox') {
            return (
              <input
                key={field.id}
                type="checkbox"
                checked={Boolean(value)}
                onChange={(e) => onFormValueChange(field.fieldName, e.target.checked)}
                style={{
                  left: field.left,
                  top: field.top,
                  width: field.width,
                  height: field.height,
                }}
                className="absolute z-10 cursor-pointer accent-[#11100E] hover:ring-1 hover:ring-brass"
              />
            );
          }

          if (field.kind === 'multiline') {
            return (
              <textarea
                key={field.id}
                value={typeof value === 'string' ? value : ''}
                onChange={(e) => onFormValueChange(field.fieldName, e.target.value)}
                style={{
                  left: field.left,
                  top: field.top,
                  width: field.width,
                  height: field.height,
                  fontSize: Math.max(9, Math.min(13, field.fontSize)),
                }}
                className="absolute z-10 bg-white/95 text-[#11100E] px-1 py-0.5 resize-none border border-transparent hover:border-brass focus:border-brass focus:bg-white focus:outline-none leading-tight"
              />
            );
          }

          return (
            <input
              key={field.id}
              type="text"
              value={typeof value === 'string' ? value : ''}
              onChange={(e) => onFormValueChange(field.fieldName, e.target.value)}
              style={{
                left: field.left,
                top: field.top,
                width: field.width,
                height: field.height,
                fontSize: field.fontSize,
              }}
              className="absolute z-10 bg-white/95 text-[#11100E] px-1 border border-transparent hover:border-brass focus:border-brass focus:bg-white focus:outline-none"
            />
          );
        })}

      {/* Textos Livres e Corretivos */}
      {pageAnnotations.map((ann) => {
        const left = ann.xRatio * ctx.width;
        const top = ann.yRatio * ctx.height;
        const width = ann.wRatio * ctx.width;
        const height = ann.hRatio * ctx.height;

        return (
          <div
            key={ann.id}
            onClick={(e) => {
              e.stopPropagation();
              if (tool === 'eraser') {
                onDeleteAnnotation(ann.id);
              }
            }}
            onPointerDown={(e) => {
              if (tool !== 'select') return;
              if ((e.target as HTMLElement).tagName === 'INPUT') return;
              e.stopPropagation();
              e.currentTarget.setPointerCapture(e.pointerId);
              dragRef.current = {
                id: ann.id,
                startX: e.clientX,
                startY: e.clientY,
                origXRatio: ann.xRatio,
                origYRatio: ann.yRatio,
              };
            }}
            onPointerMove={(e) => {
              if (!dragRef.current || dragRef.current.id !== ann.id) return;
              const dx = (e.clientX - dragRef.current.startX) / Math.max(1, ctx.width);
              const dy = (e.clientY - dragRef.current.startY) / Math.max(1, ctx.height);
              onUpdateAnnotation(ann.id, {
                xRatio: Math.max(0, Math.min(0.92, dragRef.current.origXRatio + dx)),
                yRatio: Math.max(0, Math.min(0.95, dragRef.current.origYRatio + dy)),
              });
            }}
            onPointerUp={() => {
              dragRef.current = null;
            }}
            style={{
              left,
              top,
              minWidth: width,
              minHeight: height,
              backgroundColor: ann.kind === 'whiteout' ? ann.bgColor : 'transparent',
            }}
            className={`absolute z-20 rounded-xs border flex items-center px-1 ${
              tool === 'eraser'
                ? 'border-crimson cursor-pointer hover:opacity-70'
                : 'border-brass cursor-move'
            }`}
          >
            <input
              type="text"
              value={ann.text}
              placeholder={ann.kind === 'whiteout' ? 'Novo valor...' : 'Digite...'}
              autoFocus={!ann.text}
              disabled={tool === 'eraser'}
              onChange={(e) => onUpdateAnnotation(ann.id, { text: e.target.value })}
              style={{
                fontSize: Math.max(9, Math.round(ann.fontSize * ctx.viewport.scale)),
                color: ann.textColor,
              }}
              className="w-full bg-transparent focus:outline-none font-medium"
            />
          </div>
        );
      })}
    </div>
  );
}

export function PdfSheetEditor({ character, onCharacterUpdated }: PdfSheetEditorProps) {
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [rawBytes, setRawBytes] = useState<Uint8Array | null>(null);
  const [pdfJsDoc, setPdfJsDoc] = useState<pdfjsLib.PDFDocumentProxy | null>(null);
  const [page, setPage] = useState(1);

  const [tool, setTool] = useState<EditorTool>('select');
  const [fontSize, setFontSize] = useState(12);
  const [textColor, setTextColor] = useState('#11100E');
  const [whiteoutBg, setWhiteoutBg] = useState('#FFFFFF');

  const [formValues, setFormValues] = useState<Record<string, string | boolean>>({});
  const [freeAnnotations, setFreeAnnotations] = useState<FreeAnnotation[]>([]);
  const [hasUnsavedChanges, setHasUnsavedChanges] = useState(false);

  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [removingPdf, setRemovingPdf] = useState(false);
  const [removeModalOpen, setRemoveModalOpen] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const [statusMsg, setStatusMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const hasLinkedPdf = Boolean(character.pdfSheetBlobId || character.pdfSheetUrl);

  // Carrega bytes do PDF (IndexedDB offline ou URL relativa online)
  useEffect(() => {
    let cancelled = false;
    setStatusMsg(null);
    setFreeAnnotations([]);
    setHasUnsavedChanges(false);
    setPage(1);

    if (!hasLinkedPdf) {
      setRawBytes(null);
      setPdfJsDoc(null);
      setFormValues({});
      return;
    }

    async function loadPdfBytes() {
      setLoading(true);
      try {
        let buffer: ArrayBuffer | null = null;
        if (character.pdfSheetBlobId) {
          const rec = await db.blobs.get(character.pdfSheetBlobId);
          if (rec) buffer = await rec.data.arrayBuffer();
        }
        if (!buffer && character.pdfSheetUrl) {
          const res = await fetch(assetUrl(character.pdfSheetUrl));
          if (res.ok) buffer = await res.arrayBuffer();
        }
        if (!buffer) {
          if (!cancelled) {
            setStatusMsg({
              ok: false,
              text: 'Arquivo PDF não encontrado localmente. Envie o PDF novamente.',
            });
          }
          return;
        }
        if (!cancelled) {
          setRawBytes(new Uint8Array(buffer));
        }
      } catch (err) {
        if (!cancelled) {
          setStatusMsg({
            ok: false,
            text: err instanceof Error ? err.message : 'Erro ao carregar PDF da ficha.',
          });
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }

    void loadPdfBytes();
    return () => {
      cancelled = true;
    };
  }, [character.id, character.pdfSheetBlobId, character.pdfSheetUrl, hasLinkedPdf]);

  // Inicializa pdfjs-dist + extrai valores iniciais dos campos AcroForm via pdf-lib
  useEffect(() => {
    if (!rawBytes) {
      setPdfJsDoc(null);
      return;
    }
    let cancelled = false;
    let loadingTask: pdfjsLib.PDFDocumentLoadingTask | null = null;

    async function initDocs() {
      if (!rawBytes) return;
      setLoading(true);
      try {
        const initialValues: Record<string, string | boolean> = {};
        try {
          const pdfLibDoc = await PDFDocument.load(rawBytes.slice(), { ignoreEncryption: true });
          const form = pdfLibDoc.getForm();
          for (const field of form.getFields()) {
            const name = field.getName();
            if (field instanceof PDFTextField) {
              initialValues[name] = field.getText() ?? '';
            } else if (field instanceof PDFCheckBox) {
              initialValues[name] = field.isChecked();
            } else if (field instanceof PDFDropdown) {
              initialValues[name] = field.getSelected()[0] ?? '';
            } else if (field instanceof PDFRadioGroup) {
              initialValues[name] = field.getSelected() ?? '';
            }
          }
        } catch {
          // PDF sem AcroForm
        }

        // AppSec (SEC-14): pdf.js v6 removeu a execução de JS embutido em PDF
        // (sem eval/new Function no worker) — worker local via import ?url.
        loadingTask = pdfjsLib.getDocument({ data: rawBytes.slice() });
        const doc = await loadingTask.promise;
        if (cancelled) {
          void loadingTask.destroy();
          return;
        }
        setFormValues(initialValues);
        setPdfJsDoc(doc);
        setPage((prev) => Math.max(1, Math.min(doc.numPages, prev)));
      } catch (err) {
        if (!cancelled) {
          setStatusMsg({
            ok: false,
            text: err instanceof Error ? err.message : 'Não foi possível abrir este PDF.',
          });
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }

    void initDocs();
    return () => {
      cancelled = true;
      if (loadingTask) void loadingTask.destroy();
    };
  }, [rawBytes]);

  async function handleFileSelected(file: File) {
    if (!file.name.toLowerCase().endsWith('.pdf') && file.type !== 'application/pdf') {
      setStatusMsg({ ok: false, text: 'Selecione um arquivo PDF (.pdf) válido.' });
      return;
    }
    setLoading(true);
    setStatusMsg(null);
    try {
      const updated = await saveCharacterPdfSheet(character, file, file.name);
      onCharacterUpdated?.(updated);
      const buf = await file.arrayBuffer();
      setRawBytes(new Uint8Array(buf));
      setFreeAnnotations([]);
      setHasUnsavedChanges(false);
      setStatusMsg({ ok: true, text: `PDF "${file.name}" vinculado à ficha.` });
    } catch (err) {
      setStatusMsg({
        ok: false,
        text: err instanceof Error ? err.message : 'Erro ao anexar PDF.',
      });
    } finally {
      setLoading(false);
    }
  }

  async function handleConfirmRemovePdf() {
    if (removingPdf) return;
    setRemovingPdf(true);
    try {
      if (pdfJsDoc) {
        const docToCleanup = pdfJsDoc;
        setPdfJsDoc(null);
        void docToCleanup.cleanup().catch(() => {});
      }
      const updated = await removeCharacterPdfSheet(character);
      onCharacterUpdated?.(updated);
      setRawBytes(null);
      setFreeAnnotations([]);
      setHasUnsavedChanges(false);
      setRemoveModalOpen(false);
      setStatusMsg({
        ok: true,
        text: 'Arquivo PDF removido. Todos os dados da sua ficha D&D 5e foram mantidos.',
      });
    } catch (err) {
      setStatusMsg({
        ok: false,
        text: err instanceof Error ? err.message : 'Erro ao remover PDF da ficha.',
      });
    } finally {
      setRemovingPdf(false);
    }
  }

  async function buildUpdatedPdfBytes(): Promise<Uint8Array> {
    if (!rawBytes) throw new Error('Nenhum PDF carregado.');
    const pdfDoc = await PDFDocument.load(rawBytes.slice(), { ignoreEncryption: true });

    try {
      const form = pdfDoc.getForm();
      for (const field of form.getFields()) {
        const name = field.getName();
        if (!(name in formValues)) continue;
        const val = formValues[name];
        if (field instanceof PDFTextField && typeof val === 'string') {
          field.setText(val);
        } else if (field instanceof PDFCheckBox && typeof val === 'boolean') {
          if (val) field.check();
          else field.uncheck();
        } else if (field instanceof PDFDropdown && typeof val === 'string' && val) {
          try {
            field.select(val);
          } catch {}
        } else if (field instanceof PDFRadioGroup && typeof val === 'string' && val) {
          try {
            field.select(val);
          } catch {}
        }
      }
      try {
        form.updateFieldAppearances();
      } catch {}
    } catch {}

    if (freeAnnotations.length > 0) {
      const helvetica = await pdfDoc.embedFont(StandardFonts.Helvetica);
      const pages = pdfDoc.getPages();

      for (const ann of freeAnnotations) {
        const targetPage = pages[ann.page - 1];
        if (!targetPage) continue;
        const { width: pdfW, height: pdfH } = targetPage.getSize();

        const boxX = ann.xRatio * pdfW;
        const boxW = ann.wRatio * pdfW;
        const boxH = ann.hRatio * pdfH;
        const boxYTop = ann.yRatio * pdfH;
        const boxYBottom = Math.max(0, pdfH - boxYTop - boxH);

        if (ann.kind === 'whiteout') {
          const [br, bg, bb] = hexToRgbTuple(ann.bgColor);
          targetPage.drawRectangle({
            x: boxX,
            y: boxYBottom,
            width: boxW,
            height: boxH,
            color: rgb(br, bg, bb),
          });
        }

        const safeText = sanitizeWinAnsi(ann.text).trim();
        if (safeText) {
          const [tr, tg, tb] = hexToRgbTuple(ann.textColor);
          const textY = Math.max(2, pdfH - boxYTop - ann.fontSize * 1.05);
          targetPage.drawText(safeText, {
            x: boxX + 3,
            y: textY,
            size: ann.fontSize,
            font: helvetica,
            color: rgb(tr, tg, tb),
            maxWidth: Math.max(40, boxW - 6),
          });
        }
      }
    }

    return pdfDoc.save();
  }

  async function handleSaveToPdf() {
    if (!rawBytes) return;
    setSaving(true);
    setStatusMsg(null);
    try {
      const updatedBytes = await buildUpdatedPdfBytes();
      const pdfBlob = new Blob([updatedBytes.buffer as ArrayBuffer], { type: 'application/pdf' });
      const fileName = character.pdfSheetFileName || `${character.name}.pdf`;
      const updatedChar = await saveCharacterPdfSheet(character, pdfBlob, fileName);
      onCharacterUpdated?.(updatedChar);
      setRawBytes(updatedBytes);
      setFreeAnnotations([]);
      setHasUnsavedChanges(false);
      setStatusMsg({ ok: true, text: 'Alterações salvas diretamente no PDF!' });
    } catch (err) {
      setStatusMsg({
        ok: false,
        text: err instanceof Error ? err.message : 'Erro ao gravar alterações no PDF.',
      });
    } finally {
      setSaving(false);
    }
  }

  async function handleDownloadPdf() {
    if (!rawBytes) return;
    try {
      const bytes = hasUnsavedChanges ? await buildUpdatedPdfBytes() : rawBytes;
      const blob = new Blob([bytes.buffer as ArrayBuffer], { type: 'application/pdf' });
      downloadBlobSafely(blob, character.pdfSheetFileName || `${character.name}.pdf`);
    } catch (err) {
      setStatusMsg({
        ok: false,
        text: err instanceof Error ? err.message : 'Erro ao baixar PDF.',
      });
    }
  }

  if (!hasLinkedPdf) {
    return (
      <Card className="p-6 sm:p-10 text-center space-y-4">
        <div
          onDragOver={(e) => {
            e.preventDefault();
            setDragOver(true);
          }}
          onDragLeave={() => setDragOver(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragOver(false);
            const file = e.dataTransfer.files?.[0];
            if (file) void handleFileSelected(file);
          }}
          className={`p-8 rounded-lg border-2 border-dashed transition-colors space-y-4 ${
            dragOver ? 'border-brass bg-brass-soft' : 'border-strong bg-inset'
          }`}
        >
          <div className="w-12 h-12 rounded-md bg-brass-soft border border-brass text-brass flex items-center justify-center mx-auto">
            <FileUp className="w-6 h-6" />
          </div>
          <div className="max-w-md mx-auto space-y-1.5">
            <h3 className="text-lg font-bold text-ink font-editorial">
              Anexar Ficha em PDF para {character.name}
            </h3>
            <p className="text-xs sm:text-sm text-ink-secondary">
              Envie qualquer ficha em PDF (editável AcroForm ou comum). Você poderá preencher campos
              direto na tela, usar texto livre ou corretivo e salvar tudo no próprio arquivo PDF.
            </p>
          </div>
          <div className="flex justify-center">
            <Button
              variant="primary"
              size="lg"
              icon={<FileUp className="w-4 h-4" />}
              onClick={() => fileInputRef.current?.click()}
            >
              Selecionar Arquivo PDF
            </Button>
          </div>
          <input
            ref={fileInputRef}
            type="file"
            accept="application/pdf,.pdf"
            className="hidden"
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) void handleFileSelected(file);
              e.target.value = '';
            }}
          />
        </div>
      </Card>
    );
  }

  const editorToolsBar = (
    <div className="flex flex-wrap items-center gap-1.5">
      <div className="flex items-center gap-1 bg-inset p-1 rounded-md border border-subtle">
        <button
          type="button"
          onClick={() => setTool('select')}
          title="Selecionar e editar campos do PDF"
          className={`px-2 py-1 rounded text-xs font-semibold inline-flex items-center gap-1 cursor-pointer ${
            tool === 'select' ? 'bg-brass text-canvas' : 'text-ink-secondary hover:text-ink'
          }`}
        >
          <MousePointer2 className="w-3.5 h-3.5" />
          <span className="hidden sm:inline">Campos</span>
        </button>
        <button
          type="button"
          onClick={() => setTool('text')}
          title="Adicionar texto livre em qualquer ponto"
          className={`px-2 py-1 rounded text-xs font-semibold inline-flex items-center gap-1 cursor-pointer ${
            tool === 'text' ? 'bg-brass text-canvas' : 'text-ink-secondary hover:text-ink'
          }`}
        >
          <Type className="w-3.5 h-3.5" />
          <span className="hidden sm:inline">Texto</span>
        </button>
        <button
          type="button"
          onClick={() => setTool('whiteout')}
          title="Cobrir texto antigo e reescrever por cima"
          className={`px-2 py-1 rounded text-xs font-semibold inline-flex items-center gap-1 cursor-pointer ${
            tool === 'whiteout' ? 'bg-copper text-ink' : 'text-ink-secondary hover:text-ink'
          }`}
        >
          <PaintBucket className="w-3.5 h-3.5" />
          <span className="hidden sm:inline">Corretivo</span>
        </button>
        <button
          type="button"
          onClick={() => setTool('eraser')}
          title="Remover texto livre ou corretivo"
          className={`px-2 py-1 rounded text-xs font-semibold inline-flex items-center gap-1 cursor-pointer ${
            tool === 'eraser' ? 'bg-crimson text-ink' : 'text-ink-secondary hover:text-ink'
          }`}
        >
          <Eraser className="w-3.5 h-3.5" />
        </button>
      </div>

      {(tool === 'text' || tool === 'whiteout') && (
        <div className="flex items-center gap-1.5">
          <select
            value={fontSize}
            onChange={(e) => setFontSize(Number(e.target.value))}
            aria-label="Tamanho da fonte"
            className="h-8 rounded-md bg-inset border border-strong px-1.5 text-xs text-ink tabular-stat"
          >
            {[9, 10, 12, 14, 16, 20, 24].map((sz) => (
              <option key={sz} value={sz}>
                {sz}pt
              </option>
            ))}
          </select>
          {TEXT_COLORS.map((c) => (
            <button
              key={c.value}
              type="button"
              title={`Cor: ${c.label}`}
              onClick={() => setTextColor(c.value)}
              className={`w-5 h-5 rounded-sm border cursor-pointer ${
                textColor === c.value ? 'ring-2 ring-brass border-ink' : 'border-strong'
              }`}
              style={{ backgroundColor: c.value }}
            />
          ))}
          {tool === 'whiteout' &&
            WHITEOUT_COLORS.map((bg) => (
              <button
                key={bg.value}
                type="button"
                onClick={() => setWhiteoutBg(bg.value)}
                className={`px-2 h-7 rounded border text-[11px] font-semibold cursor-pointer ${
                  whiteoutBg === bg.value
                    ? 'border-brass text-brass bg-brass-soft'
                    : 'border-strong text-ink-secondary bg-inset'
                }`}
              >
                {bg.label}
              </button>
            ))}
        </div>
      )}
    </div>
  );

  return (
    <div className="space-y-3">
      {/* Cabeçalho do Arquivo PDF + Salvar / Baixar / Trocar / Remover */}
      <Card className="p-3 space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <span className="text-xs font-bold text-ink truncate max-w-[180px] sm:max-w-xs">
              {character.pdfSheetFileName || 'Ficha.pdf'}
            </span>
            {hasUnsavedChanges && <Badge variant="copper">Alterações pendentes</Badge>}
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <Button
              variant="primary"
              size="sm"
              disabled={saving || !rawBytes}
              icon={
                saving ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Save className="w-3.5 h-3.5" />
                )
              }
              onClick={handleSaveToPdf}
            >
              {saving ? 'Salvando...' : 'Salvar no PDF'}
            </Button>
            <Button
              variant="secondary"
              size="sm"
              disabled={!rawBytes}
              icon={<Download className="w-3.5 h-3.5" />}
              onClick={handleDownloadPdf}
            >
              <span className="hidden sm:inline">Baixar PDF</span>
            </Button>
            <Button
              variant="secondary"
              size="sm"
              icon={<RefreshCw className="w-3.5 h-3.5" />}
              onClick={() => fileInputRef.current?.click()}
              title="Trocar arquivo PDF"
            >
              <span className="hidden md:inline">Trocar</span>
            </Button>
            <button
              type="button"
              onClick={() => setRemoveModalOpen(true)}
              disabled={removingPdf}
              title="Remover PDF anexado à ficha"
              aria-label="Remover PDF anexado à ficha"
              className="h-8 px-2.5 rounded-md bg-crimson-soft border border-crimson text-[#E88A87] hover:bg-crimson hover:text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer transition-colors disabled:opacity-60"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Remover PDF</span>
            </button>
            <input
              ref={fileInputRef}
              type="file"
              accept="application/pdf,.pdf"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) void handleFileSelected(file);
                e.target.value = '';
              }}
            />
          </div>
        </div>

        {(tool === 'text' || tool === 'whiteout') && (
          <div className="text-[11px] text-brass bg-brass-soft border border-brass px-2.5 py-1.5 rounded">
            Clique em qualquer ponto do PDF abaixo para inserir uma caixa de{' '}
            {tool === 'whiteout' ? 'corretivo + texto' : 'texto livre'}.
          </div>
        )}

        {statusMsg && (
          <div
            className={`px-3 py-2 rounded-md border text-xs flex items-center justify-between gap-2 ${
              statusMsg.ok
                ? 'bg-verdigris-soft border-verdigris text-[#82C9A0]'
                : 'bg-crimson-soft border-crimson text-[#E88A87]'
            }`}
          >
            <span className="inline-flex items-center gap-1.5">
              {statusMsg.ok ? (
                <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
              ) : (
                <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
              )}
              {statusMsg.text}
            </span>
            <button
              type="button"
              onClick={() => setStatusMsg(null)}
              className="underline cursor-pointer"
            >
              Fechar
            </button>
          </div>
        )}
      </Card>

      {/* Motor Compartilhado de Leitura + Overlay de Edição por Página */}
      <Card className="overflow-hidden h-[72dvh] min-h-[520px] flex flex-col">
        {loading || !pdfJsDoc ? (
          <div className="flex-1 flex items-center justify-center gap-2 text-sm text-ink-secondary bg-canvas">
            <Loader2 className="w-5 h-5 animate-spin text-brass" />
            <span>Carregando PDF da ficha...</span>
          </div>
        ) : (
          <PdfReaderCore
            pdfDoc={pdfJsDoc}
            storageKey="mesaviva:pdf-prefs:player"
            page={page}
            onPageChange={setPage}
            disableAnnotations={tool === 'select'}
            extraToolbar={editorToolsBar}
            renderPageOverlay={(ctx) => (
              <PageEditOverlay
                ctx={ctx}
                tool={tool}
                fontSize={fontSize}
                textColor={textColor}
                whiteoutBg={whiteoutBg}
                formValues={formValues}
                pageAnnotations={freeAnnotations.filter((a) => a.page === ctx.pageNumber)}
                onFormValueChange={(fieldName, value) => {
                  setFormValues((prev) => ({ ...prev, [fieldName]: value }));
                  setHasUnsavedChanges(true);
                }}
                onAddAnnotation={(ann) => {
                  setFreeAnnotations((prev) => [...prev, ann]);
                  setHasUnsavedChanges(true);
                  setTool('select');
                }}
                onUpdateAnnotation={(id, patch) => {
                  setFreeAnnotations((prev) =>
                    prev.map((item) => (item.id === id ? { ...item, ...patch } : item)),
                  );
                  setHasUnsavedChanges(true);
                }}
                onDeleteAnnotation={(id) => {
                  setFreeAnnotations((prev) => prev.filter((item) => item.id !== id));
                  setHasUnsavedChanges(true);
                }}
              />
            )}
          />
        )}
      </Card>

      {/* Modal de Confirmação para Remover PDF Anexado da Ficha */}
      <Modal
        open={removeModalOpen}
        onClose={() => {
          if (!removingPdf) setRemoveModalOpen(false);
        }}
        title="Remover PDF da Ficha"
        subtitle="Confirme a remoção do arquivo PDF anexado."
        size="sm"
      >
        <div className="space-y-4">
          <div className="p-3 rounded-md bg-inset border border-subtle space-y-1">
            <div className="text-sm font-bold text-ink break-words">
              {character.pdfSheetFileName || 'Ficha.pdf'}
            </div>
            <div className="text-xs text-ink-secondary">Personagem: {character.name}</div>
          </div>

          <p className="text-xs text-ink-secondary leading-relaxed">
            <strong className="text-ink">Apenas o arquivo PDF anexado será removido</strong>{' '}
            (do navegador e do armazenamento online). Todos os dados editáveis da ficha D&amp;D 5e
            (atributos, perícias, PV, magias e anotações) permanecerão intactos.
          </p>

          <div className="flex justify-end gap-2 pt-1">
            <Button
              variant="secondary"
              size="sm"
              disabled={removingPdf}
              onClick={() => setRemoveModalOpen(false)}
            >
              Cancelar
            </Button>
            <Button
              variant="danger"
              size="sm"
              disabled={removingPdf}
              icon={
                removingPdf ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Trash2 className="w-3.5 h-3.5" />
                )
              }
              onClick={() => void handleConfirmRemovePdf()}
            >
              {removingPdf ? 'Removendo...' : 'Remover PDF'}
            </Button>
          </div>
        </div>
      </Modal>
    </div>
  );
}
