import { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  FileText,
  FileUp,
  Loader2,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { ABILITY_LABELS, ABILITY_ORDER, formatModifier, getAbilityModifier } from '../../lib/dnd5e';
import {
  importDnd5eCharacterFromPdf,
  type PdfImportResult,
} from '../../utils/dnd5ePdfImporter';
import type { AbilityKey, Character } from '../../types';

export interface PdfCharacterCreationPayload {
  file: File;
  keepPdfAttached: boolean;
  patch: Partial<Character>;
}

interface ImportPdfCharacterModalProps {
  open: boolean;
  onClose: () => void;
  onConfirmCreate: (payload: PdfCharacterCreationPayload) => Promise<void>;
}

export function ImportPdfCharacterModal({
  open,
  onClose,
  onConfirmCreate,
}: ImportPdfCharacterModalProps) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);
  const [parsing, setParsing] = useState(false);
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [importResult, setImportResult] = useState<PdfImportResult | null>(null);
  const [keepPdfAttached, setKeepPdfAttached] = useState(true);

  // Campos revisáveis antes de criar a ficha
  const [name, setName] = useState('');
  const [race, setRace] = useState('Humano');
  const [className, setClassName] = useState('Guerreiro');
  const [level, setLevel] = useState(1);
  const [armorClass, setArmorClass] = useState(12);
  const [hpMax, setHpMax] = useState(10);
  const [hpCurrent, setHpCurrent] = useState(10);
  const [abilities, setAbilities] = useState<Record<AbilityKey, number>>({
    str: 10,
    dex: 10,
    con: 10,
    int: 10,
    wis: 10,
    cha: 10,
  });

  useEffect(() => {
    if (!open) {
      setSelectedFile(null);
      setImportResult(null);
      setKeepPdfAttached(true);
      setError(null);
      setParsing(false);
      setCreating(false);
      setDragging(false);
    }
  }, [open]);

  if (!open) return null;

  async function processFile(file: File) {
    if (!file.name.toLowerCase().endsWith('.pdf') && file.type !== 'application/pdf') {
      setError('Selecione um arquivo PDF válido (.pdf).');
      return;
    }
    setError(null);
    setParsing(true);
    setSelectedFile(file);

    try {
      const res = await importDnd5eCharacterFromPdf(file, file.name);
      setImportResult(res);
      setName(res.patch.name || res.suggestedName);
      setRace(res.patch.race || 'Humano');
      setClassName(res.patch.className || 'Guerreiro');
      setLevel(res.patch.level ?? 1);
      setArmorClass(res.patch.armorClass ?? 12);
      const maxHp = res.patch.hpMax ?? 10;
      setHpMax(maxHp);
      setHpCurrent(res.patch.hpCurrent ?? maxHp);
      setAbilities({
        str: res.patch.abilities?.str ?? 10,
        dex: res.patch.abilities?.dex ?? 10,
        con: res.patch.abilities?.con ?? 10,
        int: res.patch.abilities?.int ?? 10,
        wis: res.patch.abilities?.wis ?? 10,
        cha: res.patch.abilities?.cha ?? 10,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Não foi possível ler este arquivo PDF.');
      setSelectedFile(null);
      setImportResult(null);
    } finally {
      setParsing(false);
    }
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedFile || !importResult || creating) return;
    setCreating(true);
    setError(null);
    try {
      const finalPatch: Partial<Character> = {
        ...importResult.patch,
        name: name.trim() || importResult.suggestedName,
        race: race.trim() || 'Humano',
        className: className.trim() || 'Guerreiro',
        level: Math.max(1, Math.min(20, level)),
        armorClass: Math.max(1, armorClass),
        hpMax: Math.max(1, hpMax),
        hpCurrent: Math.max(0, Math.min(Math.max(1, hpMax), hpCurrent)),
        abilities,
      };
      await onConfirmCreate({
        file: selectedFile,
        keepPdfAttached,
        patch: finalPatch,
      });
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao criar ficha editável.');
    } finally {
      setCreating(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4"
      onClick={creating ? undefined : onClose}
    >
      <div
        className="w-full max-w-xl rounded-lg bg-surface border border-subtle text-ink shadow-xl overflow-hidden max-h-[92vh] flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Cabeçalho */}
        <div className="px-6 py-4 border-b border-subtle flex items-center justify-between gap-3">
          <div>
            <h2 className="text-lg font-extrabold text-ink">
              Subir Ficha em PDF (D&amp;D 5e)
            </h2>
            <p className="text-xs text-ink-muted">
              Leitura 100% local de campos AcroForm e texto para gerar uma ficha editável completa.
            </p>
          </div>
          <button
            type="button"
            disabled={creating}
            onClick={onClose}
            aria-label="Fechar importação"
            className="p-1.5 rounded-md text-ink-muted hover:text-ink hover:bg-inset cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Corpo */}
        <div className="p-6 overflow-y-auto space-y-5">
          {!importResult ? (
            <div className="space-y-3">
              <div
                onDragOver={(e) => {
                  e.preventDefault();
                  setDragging(true);
                }}
                onDragLeave={() => setDragging(false)}
                onDrop={(e) => {
                  e.preventDefault();
                  setDragging(false);
                  const file = e.dataTransfer.files?.[0];
                  if (file) void processFile(file);
                }}
                onClick={() => !parsing && fileInputRef.current?.click()}
                role="button"
                tabIndex={0}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') fileInputRef.current?.click();
                }}
                className={`p-10 rounded-lg border-2 border-dashed text-center flex flex-col items-center justify-center gap-3 cursor-pointer transition-colors ${
                  dragging
                    ? 'border-accent bg-accent-soft'
                    : 'border-strong bg-canvas hover:border-accent hover:bg-accent-soft/50'
                }`}
              >
                {parsing ? (
                  <>
                    <Loader2 className="w-8 h-8 text-accent animate-spin" />
                    <div className="space-y-1">
                      <p className="text-sm font-bold text-ink">
                        Analisando ficha PDF localmente...
                      </p>
                      <p className="text-xs text-ink-muted">
                        Extraindo campos AcroForm, atributos, combate e perícias.
                      </p>
                    </div>
                  </>
                ) : (
                  <>
                    <div className="w-12 h-12 rounded-lg bg-accent-soft border border-accent-border text-accent flex items-center justify-center">
                      <FileUp className="w-6 h-6" />
                    </div>
                    <div className="space-y-1">
                      <p className="text-sm font-bold text-ink">
                        Clique para escolher ou arraste seu arquivo .pdf aqui
                      </p>
                      <p className="text-xs text-ink-muted">
                        Suporta fichas editáveis (AcroForm PT-BR/EN) e PDFs comuns com extração de
                        texto.
                      </p>
                    </div>
                  </>
                )}
              </div>

              <input
                ref={fileInputRef}
                type="file"
                accept="application/pdf,.pdf"
                className="hidden"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) void processFile(file);
                  e.target.value = '';
                }}
              />
            </div>
          ) : (
            <form id="pdf-import-review-form" onSubmit={handleSubmit} className="space-y-4">
              {/* Banner de diagnóstico da leitura */}
              <div
                className={`p-3.5 rounded-md border flex items-start justify-between gap-3 ${
                  importResult.mode === 'acroform'
                    ? 'bg-[#EEF8F2] border-[#2E9E5B]/50 text-[#1B5E38]'
                    : 'bg-accent-soft border-accent-border text-[#7A0045]'
                }`}
              >
                <div className="flex items-start gap-2.5">
                  {importResult.mode === 'acroform' ? (
                    <CheckCircle2 className="w-4 h-4 mt-0.5 shrink-0 text-[#2E9E5B]" />
                  ) : (
                    <Sparkles className="w-4 h-4 mt-0.5 shrink-0 text-accent" />
                  )}
                  <div className="space-y-0.5 text-xs">
                    <div className="font-bold">
                      {importResult.matchedCount > 0
                        ? `${importResult.matchedCount} ${
                            importResult.matchedCount === 1
                              ? 'campo preenchido automaticamente'
                              : 'campos preenchidos automaticamente'
                          }`
                        : 'Nenhum campo preenchível detectado neste PDF'}
                    </div>
                    <p className="opacity-90 leading-relaxed">
                      {importResult.mode === 'acroform'
                        ? `Arquivo "${selectedFile?.name}" lido via campos AcroForm. Revise os dados abaixo antes de criar.`
                        : `O arquivo "${selectedFile?.name}" não possui campos de formulário AcroForm. Aplicamos leitura de texto — revise os campos abaixo antes de confirmar.`}
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="text-[11px] font-bold underline cursor-pointer"
                  >
                    Trocar PDF
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedFile(null);
                      setImportResult(null);
                    }}
                    title="Remover arquivo PDF selecionado"
                    className="h-7 px-2 rounded border border-crimson bg-crimson-soft text-[var(--danger-text)] hover:bg-crimson hover:text-white text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer transition-colors"
                  >
                    <Trash2 className="w-3 h-3" />
                    <span>Remover PDF</span>
                  </button>
                </div>
              </div>

              {/* Revisão Rápida: Identificação */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <label className="space-y-1 sm:col-span-2">
                  <span className="text-[11px] font-bold uppercase tracking-wider text-ink-muted">
                    Nome do Personagem
                  </span>
                  <input
                    type="text"
                    required
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    className="w-full h-9 px-3 rounded-md border border-strong text-sm font-bold text-ink focus:outline-none focus:border-accent"
                  />
                </label>

                <label className="space-y-1">
                  <span className="text-[11px] font-bold uppercase tracking-wider text-ink-muted">
                    Raça / Espécie
                  </span>
                  <input
                    type="text"
                    value={race}
                    onChange={(e) => setRace(e.target.value)}
                    className="w-full h-9 px-3 rounded-md border border-strong text-sm text-ink focus:outline-none focus:border-accent"
                  />
                </label>

                <div className="grid grid-cols-[1fr_72px] gap-2">
                  <label className="space-y-1">
                    <span className="text-[11px] font-bold uppercase tracking-wider text-ink-muted">
                      Classe
                    </span>
                    <input
                      type="text"
                      value={className}
                      onChange={(e) => setClassName(e.target.value)}
                      className="w-full h-9 px-3 rounded-md border border-strong text-sm text-ink focus:outline-none focus:border-accent"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="text-[11px] font-bold uppercase tracking-wider text-ink-muted">
                      Nível
                    </span>
                    <input
                      type="number"
                      min={1}
                      max={20}
                      value={level}
                      onChange={(e) => setLevel(Math.max(1, Math.min(20, parseInt(e.target.value, 10) || 1)))}
                      className="w-full h-9 px-2 rounded-md border border-strong text-sm font-bold text-center tabular-stat focus:outline-none focus:border-accent"
                    />
                  </label>
                </div>
              </div>

              {/* Combate Rápido */}
              <div className="grid grid-cols-3 gap-3">
                <label className="space-y-1">
                  <span className="text-[11px] font-bold uppercase tracking-wider text-ink-muted">
                    CA
                  </span>
                  <input
                    type="number"
                    min={1}
                    max={40}
                    value={armorClass}
                    onChange={(e) => setArmorClass(parseInt(e.target.value, 10) || 10)}
                    className="w-full h-9 px-3 rounded-md border border-strong text-sm font-bold text-center tabular-stat focus:outline-none focus:border-accent"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-[11px] font-bold uppercase tracking-wider text-ink-muted">
                    PV Máximo
                  </span>
                  <input
                    type="number"
                    min={1}
                    value={hpMax}
                    onChange={(e) => {
                      const next = Math.max(1, parseInt(e.target.value, 10) || 1);
                      setHpMax(next);
                      if (hpCurrent > next) setHpCurrent(next);
                    }}
                    className="w-full h-9 px-3 rounded-md border border-strong text-sm font-bold text-center tabular-stat focus:outline-none focus:border-accent"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-[11px] font-bold uppercase tracking-wider text-ink-muted">
                    PV Atual
                  </span>
                  <input
                    type="number"
                    min={0}
                    value={hpCurrent}
                    onChange={(e) => setHpCurrent(Math.max(0, parseInt(e.target.value, 10) || 0))}
                    className="w-full h-9 px-3 rounded-md border border-strong text-sm font-bold text-center tabular-stat focus:outline-none focus:border-accent"
                  />
                </label>
              </div>

              {/* 6 Atributos */}
              <div className="space-y-1.5">
                <span className="text-[11px] font-bold uppercase tracking-wider text-ink-muted block">
                  Atributos
                </span>
                <div className="grid grid-cols-3 sm:grid-cols-6 gap-2">
                  {ABILITY_ORDER.map((ab) => (
                    <label
                      key={ab}
                      className="p-2 rounded-md bg-canvas border border-subtle flex flex-col items-center gap-1"
                    >
                      <span className="text-[10px] font-extrabold text-accent-text">
                        {ABILITY_LABELS[ab].short}
                      </span>
                      <input
                        type="number"
                        min={1}
                        max={30}
                        value={abilities[ab]}
                        onChange={(e) =>
                          setAbilities((prev) => ({
                            ...prev,
                            [ab]: Math.max(1, Math.min(30, parseInt(e.target.value, 10) || 10)),
                          }))
                        }
                        className="w-12 h-7 rounded border border-strong bg-surface text-center text-xs font-bold tabular-stat focus:outline-none focus:border-accent"
                      />
                      <span className="text-[11px] font-semibold text-ink-muted tabular-stat">
                        {formatModifier(getAbilityModifier(abilities[ab]))}
                      </span>
                    </label>
                  ))}
                </div>
              </div>

              {/* Checkbox manter PDF anexado */}
              <label className="flex items-center gap-2.5 p-3 rounded-md bg-canvas border border-subtle text-xs font-semibold text-ink-secondary cursor-pointer">
                <input
                  type="checkbox"
                  checked={keepPdfAttached}
                  onChange={(e) => setKeepPdfAttached(e.target.checked)}
                  className="accent-accent w-4 h-4 shrink-0"
                />
                <span>
                  Manter o arquivo PDF original anexado à ficha (disponível na aba PDF Anexado)
                </span>
              </label>
            </form>
          )}

          {error && (
            <div className="p-3 rounded-md bg-crimson-soft border border-crimson text-xs text-[var(--danger-text)] flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}
        </div>

        {/* Rodapé */}
        <div className="px-6 py-3.5 border-t border-subtle bg-canvas flex items-center justify-end gap-2">
          <button
            type="button"
            disabled={creating}
            onClick={onClose}
            className="h-9 px-4 rounded-md border border-strong bg-surface hover:bg-inset text-xs font-semibold text-ink-secondary cursor-pointer"
          >
            Cancelar
          </button>

          {importResult && (
            <button
              type="submit"
              form="pdf-import-review-form"
              disabled={creating}
              className="h-9 px-4 rounded-md bg-accent hover:bg-accent-hover text-accent-contrast text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
            >
              {creating ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <FileText className="w-4 h-4" />
              )}
              <span>{creating ? 'Criando Ficha...' : 'Criar Ficha Editável 5e'}</span>
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
