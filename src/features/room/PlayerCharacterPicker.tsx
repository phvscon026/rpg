import { useEffect, useState } from 'react';
import { Check, Heart, Loader2, LogOut, Plus, Shield, UserPlus, Users } from 'lucide-react';
import { db } from '../../db/database';
import { fetchAllProfileCharactersRemote } from '../../services/supabase/sync';
import type { Character } from '../../types';
import { CharacterAvatarBadge } from './CharacterAvatarBadge';

interface PlayerCharacterPickerProps {
  campaignName: string;
  currentCharacterId?: string | null;
  isSwitching?: boolean;
  onConfirmSelect: (character: Character) => Promise<void>;
  onCreateNewCharacter: () => void;
  onLeaveRoom: () => void;
  onCancelSwitch?: () => void;
}

export function PlayerCharacterPicker({
  campaignName,
  currentCharacterId,
  isSwitching = false,
  onConfirmSelect,
  onCreateNewCharacter,
  onLeaveRoom,
  onCancelSwitch,
}: PlayerCharacterPickerProps) {
  const [characters, setCharacters] = useState<Character[]>([]);
  const [loading, setLoading] = useState(true);
  const [selectedId, setSelectedId] = useState<string | null>(currentCharacterId ?? null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);

    void (async () => {
      try {
        const [localChars, remoteChars] = await Promise.all([
          db.characters.toArray().catch(() => [] as Character[]),
          fetchAllProfileCharactersRemote().catch(() => [] as Character[]),
        ]);
        if (cancelled) return;

        // Deduplica por UUID priorizando a versão mais recente por updatedAt
        const mergedMap = new Map<string, Character>();
        for (const ch of localChars) {
          mergedMap.set(ch.id, ch);
        }
        for (const remote of remoteChars) {
          const existing = mergedMap.get(remote.id);
          if (!existing) {
            mergedMap.set(remote.id, remote);
          } else if ((remote.updatedAt || 0) > (existing.updatedAt || 0)) {
            mergedMap.set(remote.id, {
              ...existing,
              ...remote,
              avatarBlobId: existing.avatarBlobId,
              tokenBlobId: existing.tokenBlobId,
              pdfSheetBlobId: existing.pdfSheetBlobId,
            });
          }
        }

        const list = Array.from(mergedMap.values()).sort(
          (a, b) => (b.updatedAt || 0) - (a.updatedAt || 0),
        );
        setCharacters(list);
        if (list.length > 0) {
          setSelectedId((cur) =>
            cur && list.some((c) => c.id === cur) ? cur : list[0].id,
          );
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, []);

  async function handleConfirm() {
    const chosen = characters.find((c) => c.id === selectedId);
    if (!chosen || submitting) return;
    setSubmitting(true);
    setError(null);
    try {
      await onConfirmSelect(chosen);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao vincular ficha à mesa.');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="min-h-dvh bg-canvas text-ink flex items-center justify-center p-4 safe-inset-padding">
      <div className="w-full max-w-2xl rounded-lg bg-surface border border-subtle overflow-hidden">
        {/* Cabeçalho */}
        <div className="px-6 py-5 border-b border-subtle bg-inset flex items-start justify-between gap-3">
          <div className="space-y-1">
            <span className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-accent">
              <Users className="w-3.5 h-3.5" />
              Mesa: {campaignName}
            </span>
            <h1 className="text-xl sm:text-2xl font-extrabold tracking-tight text-ink">
              {isSwitching ? 'Trocar Ficha na Sessão' : 'Escolha sua Ficha para esta Mesa'}
            </h1>
            <p className="text-xs sm:text-sm text-ink-secondary">
              Selecione qual personagem salvo no seu perfil você vai controlar nesta sessão.
            </p>
          </div>
          {isSwitching && onCancelSwitch && (
            <button
              type="button"
              onClick={onCancelSwitch}
              className="h-8 px-3 rounded-md border border-strong bg-surface text-xs font-bold text-ink-secondary hover:text-ink cursor-pointer"
            >
              Cancelar
            </button>
          )}
        </div>

        {/* Corpo */}
        <div className="p-6 space-y-5">
          {loading ? (
            <div className="py-12 flex items-center justify-center gap-2 text-sm text-ink-secondary">
              <Loader2 className="w-4 h-4 animate-spin text-accent" />
              <span>Carregando suas fichas salvas...</span>
            </div>
          ) : characters.length === 0 ? (
            <div className="py-8 px-4 rounded-lg border border-dashed border-strong bg-inset text-center space-y-4">
              <div className="w-12 h-12 rounded-full bg-accent-soft border border-accent-border text-accent mx-auto flex items-center justify-center">
                <UserPlus className="w-6 h-6" />
              </div>
              <div className="space-y-1.5 max-w-md mx-auto">
                <h2 className="text-base font-extrabold text-ink">
                  Você ainda não possui nenhuma ficha salva no seu perfil.
                </h2>
                <p className="text-xs sm:text-sm text-ink-secondary leading-relaxed">
                  Crie uma nova ficha digital de D&amp;D 5e ou importe um PDF na seção Personagens
                  antes de selecionar um personagem para jogar nesta mesa.
                </p>
              </div>
              <div className="flex flex-wrap items-center justify-center gap-2.5 pt-1">
                <button
                  type="button"
                  onClick={onCreateNewCharacter}
                  className="h-10 px-4 rounded-md bg-accent hover:bg-accent-hover text-accent-contrast text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer transition-colors"
                >
                  <Plus className="w-4 h-4" />
                  <span>Criar Nova Ficha</span>
                </button>
                <button
                  type="button"
                  onClick={onLeaveRoom}
                  className="h-10 px-4 rounded-md border border-strong bg-surface hover:bg-elevated text-ink text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer transition-colors"
                >
                  <LogOut className="w-4 h-4" />
                  <span>Sair da Mesa</span>
                </button>
              </div>
            </div>
          ) : (
            <>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 max-h-[52dvh] overflow-y-auto overscroll-contain pr-0.5">
                {characters.map((ch) => {
                  const selected = ch.id === selectedId;
                  return (
                    <button
                      key={ch.id}
                      type="button"
                      onClick={() => setSelectedId(ch.id)}
                      className={`p-3.5 rounded-lg border text-left flex items-center gap-3 cursor-pointer transition-colors ${
                        selected
                          ? 'bg-accent-soft border-accent ring-1 ring-accent'
                          : 'bg-surface border-subtle hover:border-strong hover:bg-elevated'
                      }`}
                    >
                      <CharacterAvatarBadge
                        name={ch.name}
                        avatarUrl={ch.avatarUrl || ch.tokenUrl}
                        avatarBlobId={ch.avatarBlobId || ch.tokenBlobId}
                        size="md"
                      />

                      <div className="min-w-0 flex-1 space-y-0.5">
                        <div className="flex items-center justify-between gap-1.5">
                          <span className="text-sm font-extrabold text-ink truncate">
                            {ch.name || 'Personagem'}
                          </span>
                          {selected && <Check className="w-4 h-4 text-accent shrink-0" />}
                        </div>
                        <div className="text-xs text-ink-secondary truncate">
                          {ch.className || 'Aventureiro'} • Nv. {ch.level || 1}
                        </div>
                        <div className="flex items-center gap-3 pt-0.5 text-[11px] font-bold tabular-stat">
                          <span className="inline-flex items-center gap-1 text-[var(--danger-text)]">
                            <Heart className="w-3 h-3" />
                            {ch.hpCurrent}/{ch.hpMax}
                            {ch.hpTemp > 0 && ` (+${ch.hpTemp})`}
                          </span>
                          <span className="inline-flex items-center gap-1 text-ink-secondary">
                            <Shield className="w-3 h-3" />
                            CA {ch.armorClass}
                          </span>
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>

              {error && (
                <div className="p-3 rounded-md bg-crimson-soft border border-crimson text-xs text-[var(--danger-text)] font-semibold">
                  {error}
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-subtle">
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={submitting}
                    onClick={onCreateNewCharacter}
                    className="h-9 px-3 rounded-md border border-strong bg-surface hover:bg-elevated text-xs font-bold text-ink inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Criar Nova Ficha</span>
                  </button>
                  {!isSwitching && (
                    <button
                      type="button"
                      disabled={submitting}
                      onClick={onLeaveRoom}
                      className="h-9 px-3 rounded-md border border-subtle text-xs font-semibold text-ink-secondary hover:text-[var(--danger-text)] hover:border-crimson cursor-pointer"
                    >
                      Sair da Mesa
                    </button>
                  )}
                </div>

                <button
                  type="button"
                  disabled={!selectedId || submitting}
                  onClick={() => void handleConfirm()}
                  className="h-10 px-5 rounded-md bg-accent hover:bg-accent-hover text-accent-contrast text-xs font-bold inline-flex items-center gap-2 cursor-pointer disabled:opacity-60 transition-colors"
                >
                  {submitting ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <Check className="w-4 h-4" />
                  )}
                  <span>
                    {submitting ? 'Sincronizando Ficha...' : 'Entrar com esta Ficha'}
                  </span>
                </button>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
