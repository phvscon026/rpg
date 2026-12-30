import { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  FileText,
  FileUp,
  Loader2,
  Sparkles,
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
        className="w-full max-w-xl rounded-lg bg-[#FFFFFF] border border-[#EAEAEA] text-[#111111] shadow-xl overflow-hidden max-h-[92vh] flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Cabeçalho */}
        <div className="px-6 py-4 border-b border-[#EAEAEA] flex items-center justify-between gap-3">
          <div>
            <h2 className="text-lg font-extrabold text-[#111111]">
              Subir Ficha em PDF (D&amp;D 5e)
            </h2>
            <p className="text-xs text-[#767676]">
              Leitura 100% local de campos AcroForm e texto para gerar uma ficha editável completa.
            </p>
          </div>
          <button
            type="button"
            disabled={creating}
            onClick={onClose}
            aria-label="Fechar importação"
            className="p-1.5 rounded-md text-[#767676] hover:text-[#111111] hover:bg-[#F5F5F5] cursor-pointer"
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
                    ? 'border-[#E0007A] bg-[#FDF5F9]'
                    : 'border-[#C4C4C4] bg-[#FAFAFA] hover:border-[#E0007A] hover:bg-[#FDF5F9]/50'
                }`}
              >
                {parsing ? (
                  <>
                    <Loader2 className="w-8 h-8 text-[#E0007A] animate-spin" />
                    <div className="space-y-1">
                      <p className="text-sm font-bold text-[#111111]">
                        Analisando ficha PDF localmente...
                      </p>
                      <p className="text-xs text-[#767676]">
                        Extraindo campos AcroForm, atributos, combate e perícias.
                      </p>
                    </div>
                  </>
                ) : (
                  <>
                    <div className="w-12 h-12 rounded-lg bg-[#FDF5F9] border border-[#EEDCE6] text-[#E0007A] flex items-center justify-center">
                      <FileUp className="w-6 h-6" />
                    </div>
                    <div className="space-y-1">
                      <p className="text-sm font-bold text-[#111111]">
                        Clique para escolher ou arraste seu arquivo .pdf aqui
                      </p>
                      <p className="text-xs text-[#767676]">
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
                    : 'bg-[#FDF5F9] border-[#EEDCE6] text-[#7A0045]'
                }`}
              >
                <div className="flex items-start gap-2.5">
                  {importResult.mode === 'acroform' ? (
                    <CheckCircle2 className="w-4 h-4 mt-0.5 shrink-0 text-[#2E9E5B]" />
                  ) : (
                    <Sparkles className="w-4 h-4 mt-0.5 shrink-0 text-[#E0007A]" />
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

                <button
                  type="button"
                  onClick={() => {
                    setSelectedFile(null);
                    setImportResult(null);
                  }}
                  className="text-[11px] font-bold underline shrink-0 cursor-pointer"
                >
                  Trocar PDF
                </button>
              </div>

              {/* Revisão Rápida: Identificação */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <label className="space-y-1 sm:col-span-2">
                  <span className="text-[11px] font-bold uppercase tracking-wider text-[#767676]">
                    Nome do Personagem
                  </span>
                  <input
                    type="text"
                    required
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    className="w-full h-9 px-3 rounded-md border border-[#C4C4C4] text-sm font-bold text-[#111111] focus:outline-none focus:border-[#E0007A]"
                  />
                </label>

                <label className="space-y-1">
                  <span className="text-[11px] font-bold uppercase tracking-wider text-[#767676]">
                    Raça / Espécie
                  </span>
                  <input
                    type="text"
                    value={race}
                    onChange={(e) => setRace(e.target.value)}
                    className="w-full h-9 px-3 rounded-md border border-[#C4C4C4] text-sm text-[#111111] focus:outline-none focus:border-[#E0007A]"
                  />
                </label>

                <div className="grid grid-cols-[1fr_72px] gap-2">
                  <label className="space-y-1">
                    <span className="text-[11px] font-bold uppercase tracking-wider text-[#767676]">
                      Classe
                    </span>
                    <input
                      type="text"
                      value={className}
                      onChange={(e) => setClassName(e.target.value)}
                      className="w-full h-9 px-3 rounded-md border border-[#C4C4C4] text-sm text-[#111111] focus:outline-none focus:border-[#E0007A]"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="text-[11px] font-bold uppercase tracking-wider text-[#767676]">
                      Nível
                    </span>
                    <input
                      type="number"
                      min={1}
                      max={20}
                      value={level}
                      onChange={(e) => setLevel(Math.max(1, Math.min(20, parseInt(e.target.value, 10) || 1)))}
                      className="w-full h-9 px-2 rounded-md border border-[#C4C4C4] text-sm font-bold text-center tabular-stat focus:outline-none focus:border-[#E0007A]"
                    />
                  </label>
                </div>
              </div>

              {/* Combate Rápido */}
              <div className="grid grid-cols-3 gap-3">
                <label className="space-y-1">
                  <span className="text-[11px] font-bold uppercase tracking-wider text-[#767676]">
                    CA
                  </span>
                  <input
                    type="number"
                    min={1}
                    max={40}
                    value={armorClass}
                    onChange={(e) => setArmorClass(parseInt(e.target.value, 10) || 10)}
                    className="w-full h-9 px-3 rounded-md border border-[#C4C4C4] text-sm font-bold text-center tabular-stat focus:outline-none focus:border-[#E0007A]"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-[11px] font-bold uppercase tracking-wider text-[#767676]">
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
                    className="w-full h-9 px-3 rounded-md border border-[#C4C4C4] text-sm font-bold text-center tabular-stat focus:outline-none focus:border-[#E0007A]"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-[11px] font-bold uppercase tracking-wider text-[#767676]">
                    PV Atual
                  </span>
                  <input
                    type="number"
                    min={0}
                    value={hpCurrent}
                    onChange={(e) => setHpCurrent(Math.max(0, parseInt(e.target.value, 10) || 0))}
                    className="w-full h-9 px-3 rounded-md border border-[#C4C4C4] text-sm font-bold text-center tabular-stat focus:outline-none focus:border-[#E0007A]"
                  />
                </label>
              </div>

              {/* 6 Atributos */}
              <div className="space-y-1.5">
                <span className="text-[11px] font-bold uppercase tracking-wider text-[#767676] block">
                  Atributos
                </span>
                <div className="grid grid-cols-3 sm:grid-cols-6 gap-2">
                  {ABILITY_ORDER.map((ab) => (
                    <label
                      key={ab}
                      className="p-2 rounded-md bg-[#FAFAFA] border border-[#EAEAEA] flex flex-col items-center gap-1"
                    >
                      <span className="text-[10px] font-extrabold text-[#9B0059]">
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
                        className="w-12 h-7 rounded border border-[#C4C4C4] bg-[#FFFFFF] text-center text-xs font-bold tabular-stat focus:outline-none focus:border-[#E0007A]"
                      />
                      <span className="text-[11px] font-semibold text-[#767676] tabular-stat">
                        {formatModifier(getAbilityModifier(abilities[ab]))}
                      </span>
                    </label>
                  ))}
                </div>
              </div>

              {/* Checkbox manter PDF anexado */}
              <label className="flex items-center gap-2.5 p-3 rounded-md bg-[#FAFAFA] border border-[#EAEAEA] text-xs font-semibold text-[#333333] cursor-pointer">
                <input
                  type="checkbox"
                  checked={keepPdfAttached}
                  onChange={(e) => setKeepPdfAttached(e.target.checked)}
                  className="accent-[#E0007A] w-4 h-4 shrink-0"
                />
                <span>
                  Manter o arquivo PDF original anexado à ficha (disponível na aba PDF Anexado)
                </span>
              </label>
            </form>
          )}

          {error && (
            <div className="p-3 rounded-md bg-[#FDF2F2] border border-[#D93025] text-xs text-[#9B1C1C] flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}
        </div>

        {/* Rodapé */}
        <div className="px-6 py-3.5 border-t border-[#EAEAEA] bg-[#FAFAFA] flex items-center justify-end gap-2">
          <button
            type="button"
            disabled={creating}
            onClick={onClose}
            className="h-9 px-4 rounded-md border border-[#C4C4C4] bg-[#FFFFFF] hover:bg-[#F5F5F5] text-xs font-semibold text-[#333333] cursor-pointer"
          >
            Cancelar
          </button>

          {importResult && (
            <button
              type="submit"
              form="pdf-import-review-form"
              disabled={creating}
              className="h-9 px-4 rounded-md bg-[#E0007A] hover:bg-[#C4006B] text-[#FFFFFF] text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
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
