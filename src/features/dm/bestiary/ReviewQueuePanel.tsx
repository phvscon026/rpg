import { useState } from 'react';
import { motion } from 'framer-motion';
import {
  Check,
  CheckCheck,
  ImagePlus,
  Loader2,
  Trash2,
  AlertTriangle,
} from 'lucide-react';
import { Badge, Button, Card, getStaggerDelay, MOTION_EASE } from '../../../components/ui';
import { db } from '../../../db/database';
import {
  approveReviewQueueApi,
  discardReviewQueueItemApi,
  updateReviewQueueItemApi,
  uploadTokenImageApi,
  type ReviewQueueItemDto,
} from '../../../lib/aiApi';
import { mapReviewItemToMonster } from '../../../lib/monsterMapper';

interface ReviewQueuePanelProps {
  campaignId: string;
  items: ReviewQueueItemDto[];
  onRefresh: () => Promise<void>;
  onApprovedMonsters: (monsterIds: string[]) => void;
}

export function ReviewQueuePanel({
  campaignId,
  items,
  onRefresh,
  onApprovedMonsters,
}: ReviewQueuePanelProps) {
  const [busyId, setBusyId] = useState<string | null>(null);
  const [approvingAll, setApprovingAll] = useState(false);

  async function handleTokenUpload(item: ReviewQueueItemDto, file: File) {
    setBusyId(item.id);
    try {
      const tokenUrl = await uploadTokenImageApi(file, campaignId);
      await updateReviewQueueItemApi(item.id, { tokenUrl });
      await onRefresh();
    } catch (err) {
      alert(err instanceof Error ? err.message : 'Erro ao enviar imagem do token.');
    } finally {
      setBusyId(null);
    }
  }

  async function handleInlineFieldUpdate(
    item: ReviewQueueItemDto,
    patch: Partial<ReviewQueueItemDto>,
  ) {
    await updateReviewQueueItemApi(item.id, patch);
    await onRefresh();
  }

  async function handleApprove(ids: string[]) {
    if (ids.length === 0) return;
    if (ids.length > 1) setApprovingAll(true);
    else setBusyId(ids[0]);

    try {
      const res = await approveReviewQueueApi(ids);
      if (res.ok && res.approved.length > 0) {
        const addedIds: string[] = [];
        for (const item of res.approved) {
          const monster = await mapReviewItemToMonster(item, campaignId);
          await db.monsters.put(monster);
          addedIds.push(monster.id);
        }
        onApprovedMonsters(addedIds);
      }
      await onRefresh();
    } finally {
      setBusyId(null);
      setApprovingAll(false);
    }
  }

  async function handleDiscard(id: string) {
    setBusyId(id);
    try {
      await discardReviewQueueItemApi(id);
      await onRefresh();
    } finally {
      setBusyId(null);
    }
  }

  if (items.length === 0) {
    return (
      <Card className="p-8 text-center text-ink-secondary space-y-2 border-dashed border-strong">
        <p className="text-sm font-semibold text-ink">Fila de Revisão vazia</p>
        <p className="text-xs text-ink-muted">
          Monstros extraídos de PDFs ou gerados pela IA local aparecerão aqui para você revisar,
          anexar token e aprovar antes de entrarem no Bestiário.
        </p>
      </Card>
    );
  }

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs text-ink-secondary">
          Revise os campos, anexe uma imagem de token opcional e aprove para mover ao Bestiário.
        </span>
        <Button
          variant="primary"
          size="sm"
          disabled={approvingAll}
          icon={
            approvingAll ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <CheckCheck className="w-3.5 h-3.5" />
            )
          }
          onClick={() => handleApprove(items.map((i) => i.id))}
        >
          Aprovar Todos ({items.length})
        </Button>
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-2 gap-3">
        {items.map((item, idx) => {
          const isBusy = busyId === item.id;
          return (
            <motion.div
              key={item.id}
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.16, ease: MOTION_EASE, delay: getStaggerDelay(idx) }}
            >
              <Card className="p-4 space-y-3 border-strong border-l-[3px] border-l-copper">
                <div className="flex items-start justify-between gap-3">
                  <label
                    title="Enviar foto/token do dispositivo"
                    className="relative w-12 h-12 rounded-md bg-inset border border-strong hover:border-brass overflow-hidden flex items-center justify-center shrink-0 cursor-pointer group"
                  >
                    {item.tokenUrl ? (
                      <img
                        src={item.tokenUrl}
                        alt={item.name}
                        className="w-full h-full object-cover"
                      />
                    ) : (
                      <ImagePlus className="w-5 h-5 text-ink-muted group-hover:text-brass" />
                    )}
                    <input
                      type="file"
                      accept="image/*"
                      className="hidden"
                      onChange={(e) => {
                        const file = e.target.files?.[0];
                        if (file) void handleTokenUpload(item, file);
                        e.target.value = '';
                      }}
                    />
                  </label>

                  <div className="flex-1 min-w-0 space-y-1">
                    <input
                      type="text"
                      defaultValue={item.name}
                      onBlur={(e) => {
                        const val = e.target.value.trim();
                        if (val && val !== item.name) {
                          void handleInlineFieldUpdate(item, { name: val });
                        }
                      }}
                      className="w-full bg-transparent text-sm font-bold font-editorial text-ink border-b border-transparent focus:border-brass focus:outline-none"
                    />
                    <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-ink-secondary">
                      <span>{item.type}</span>
                      {item.sourcePage > 0 && (
                        <Badge variant="neutral" className="tabular-stat">
                          p. {item.sourcePage}
                        </Badge>
                      )}
                      {item.isTruncated && (
                        <Badge variant="danger">
                          <AlertTriangle className="w-3 h-3" /> Truncado
                        </Badge>
                      )}
                    </div>
                  </div>
                </div>

                <div className="grid grid-cols-3 gap-2 text-xs">
                  <label className="p-2 rounded-md bg-inset border border-subtle flex flex-col gap-0.5">
                    <span className="text-[10px] text-ink-secondary">CA</span>
                    <input
                      type="number"
                      defaultValue={item.armorClass.value}
                      onBlur={(e) => {
                        const val = parseInt(e.target.value, 10) || item.armorClass.value;
                        if (val !== item.armorClass.value) {
                          void handleInlineFieldUpdate(item, {
                            armorClass: { ...item.armorClass, value: val },
                          });
                        }
                      }}
                      className="bg-transparent font-bold text-ink tabular-stat focus:outline-none"
                    />
                  </label>
                  <label className="p-2 rounded-md bg-inset border border-subtle flex flex-col gap-0.5">
                    <span className="text-[10px] text-ink-secondary">PV Médio</span>
                    <input
                      type="number"
                      defaultValue={item.hitPoints.average}
                      onBlur={(e) => {
                        const val = parseInt(e.target.value, 10) || item.hitPoints.average;
                        if (val !== item.hitPoints.average) {
                          void handleInlineFieldUpdate(item, {
                            hitPoints: { ...item.hitPoints, average: val },
                          });
                        }
                      }}
                      className="bg-transparent font-bold text-ink tabular-stat focus:outline-none"
                    />
                  </label>
                  <label className="p-2 rounded-md bg-inset border border-subtle flex flex-col gap-0.5">
                    <span className="text-[10px] text-ink-secondary">ND</span>
                    <input
                      type="text"
                      defaultValue={item.challengeRating.cr}
                      onBlur={(e) => {
                        const val = e.target.value.trim() || item.challengeRating.cr;
                        if (val !== item.challengeRating.cr) {
                          void handleInlineFieldUpdate(item, {
                            challengeRating: { ...item.challengeRating, cr: val },
                          });
                        }
                      }}
                      className="bg-transparent font-bold text-ink tabular-stat focus:outline-none"
                    />
                  </label>
                </div>

                {item.actions.length > 0 && (
                  <div className="text-xs text-ink-secondary space-y-1 max-h-24 overflow-y-auto">
                    {item.actions.slice(0, 3).map((a, aIdx) => (
                      <p key={aIdx} className="truncate">
                        <strong className="text-ink">{a.name}:</strong> {a.description}
                      </p>
                    ))}
                  </div>
                )}

                <div className="flex items-center justify-end gap-2 pt-2 border-t border-subtle">
                  <Button
                    variant="ghost"
                    size="sm"
                    disabled={isBusy}
                    icon={<Trash2 className="w-3.5 h-3.5 text-[#E88A87]" />}
                    onClick={() => handleDiscard(item.id)}
                  >
                    Descartar
                  </Button>
                  <Button
                    variant="success"
                    size="sm"
                    disabled={isBusy}
                    icon={
                      isBusy ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Check className="w-3.5 h-3.5" />
                      )
                    }
                    onClick={() => handleApprove([item.id])}
                  >
                    Aprovar
                  </Button>
                </div>
              </Card>
            </motion.div>
          );
        })}
      </div>
    </div>
  );
}
