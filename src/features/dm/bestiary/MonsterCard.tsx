import { useState } from 'react';
import { Copy, Edit3, Heart, Shield, Swords, X } from 'lucide-react';
import { Badge, Button, Card } from '../../../components/ui';
import {
  ABILITY_LABELS,
  ABILITY_ORDER,
  formatModifier,
  getAbilityModifier,
} from '../../../lib/dnd5e';
import type { Monster } from '../../../types';

interface MonsterCardProps {
  monster: Monster;
  onClose: () => void;
  onEdit: (monster: Monster) => void;
  onDuplicate: (monster: Monster) => void;
  onSendToCombat: (monster: Monster, count: number) => void;
}

export function MonsterCard({
  monster,
  onClose,
  onEdit,
  onDuplicate,
  onSendToCombat,
}: MonsterCardProps) {
  const [spawnCount, setSpawnCount] = useState(1);

  return (
    <Card className="p-4 space-y-3 border-strong border-t-[3px] border-t-copper flex flex-col">
      {/* Cabeçalho Editorial */}
      <div className="flex items-start justify-between gap-2 border-b border-subtle pb-3">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <span
              className="w-3 h-3 rounded-sm shrink-0"
              style={{ backgroundColor: monster.tokenColor }}
            />
            <h4 className="text-base font-bold text-ink truncate font-editorial">{monster.name}</h4>
            <Badge variant="copper" className="tabular-stat">
              ND {monster.challengeRating}
            </Badge>
          </div>
          <p className="text-xs italic text-ink-secondary mt-0.5">
            {monster.size} • {monster.type}, {monster.alignment}
          </p>
        </div>

        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={() => onEdit(monster)}
            title="Editar monstro"
            className="p-1.5 rounded text-ink-secondary hover:text-brass hover:bg-elevated cursor-pointer"
          >
            <Edit3 className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={() => onDuplicate(monster)}
            title="Duplicar monstro"
            className="p-1.5 rounded text-ink-secondary hover:text-ink hover:bg-elevated cursor-pointer"
          >
            <Copy className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={onClose}
            title="Fechar ficha"
            className="p-1.5 rounded text-ink-secondary hover:text-[#E88A87] hover:bg-crimson-soft cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Estatísticas vitais */}
      <div className="grid grid-cols-3 gap-2 text-xs">
        <div className="p-2 rounded-md bg-inset border border-subtle">
          <span className="text-ink-secondary flex items-center gap-1">
            <Shield className="w-3 h-3 text-brass" /> CA
          </span>
          <div className="font-bold text-ink mt-0.5 tabular-stat">
            {monster.armorClass}{' '}
            {monster.armorDesc && (
              <span className="font-normal text-[11px] text-ink-secondary font-sans">
                ({monster.armorDesc})
              </span>
            )}
          </div>
        </div>
        <div className="p-2 rounded-md bg-inset border border-subtle">
          <span className="text-ink-secondary flex items-center gap-1">
            <Heart className="w-3 h-3 text-[#E88A87]" /> PV
          </span>
          <div className="font-bold text-ink mt-0.5 tabular-stat">
            {monster.hpMax}{' '}
            <span className="font-normal text-[11px] text-ink-secondary">({monster.hpFormula})</span>
          </div>
        </div>
        <div className="p-2 rounded-md bg-inset border border-subtle">
          <span className="text-ink-secondary">Desloc.</span>
          <div className="font-bold text-ink mt-0.5 truncate tabular-stat">{monster.speed}</div>
        </div>
      </div>

      {/* Atributos */}
      <div className="grid grid-cols-6 gap-1.5 text-center">
        {ABILITY_ORDER.map((key) => {
          const val = monster.abilities[key];
          const mod = getAbilityModifier(val);
          return (
            <div key={key} className="py-1.5 px-1 rounded-md bg-inset border border-subtle">
              <div className="text-[10px] font-bold text-brass">
                {ABILITY_LABELS[key].short}
              </div>
              <div className="text-xs font-bold text-ink tabular-stat">{val}</div>
              <div className="text-[10px] text-ink-secondary tabular-stat">
                {formatModifier(mod)}
              </div>
            </div>
          );
        })}
      </div>

      {/* Detalhes extras */}
      <div className="text-xs space-y-1 text-ink-secondary border-y border-subtle py-2.5">
        {monster.savingThrows && (
          <div>
            <strong className="text-ink">Testes de Resistência:</strong> {monster.savingThrows}
          </div>
        )}
        {monster.skills && (
          <div>
            <strong className="text-ink">Perícias:</strong> {monster.skills}
          </div>
        )}
        {monster.damageResistances && (
          <div>
            <strong className="text-ink">Resistências:</strong> {monster.damageResistances}
          </div>
        )}
        {monster.damageImmunities && (
          <div>
            <strong className="text-ink">Imunidades a Dano:</strong> {monster.damageImmunities}
          </div>
        )}
        {monster.conditionImmunities && (
          <div>
            <strong className="text-ink">Imunidades a Condições:</strong>{' '}
            {monster.conditionImmunities}
          </div>
        )}
        {monster.senses && (
          <div>
            <strong className="text-ink">Sentidos:</strong> {monster.senses}
          </div>
        )}
        {monster.languages && (
          <div>
            <strong className="text-ink">Idiomas:</strong> {monster.languages}
          </div>
        )}
      </div>

      {/* Traços e Ações */}
      <div className="space-y-3 text-xs overflow-y-auto max-h-72 pr-1">
        {monster.traits.length > 0 && (
          <div className="space-y-1.5">
            <h5 className="font-bold uppercase tracking-widest text-brass text-[10px]">
              Habilidades
            </h5>
            {monster.traits.map((t) => (
              <p key={t.id} className="text-ink-secondary leading-relaxed">
                <strong className="text-ink">{t.name}.</strong> {t.description}
              </p>
            ))}
          </div>
        )}

        {monster.actions.length > 0 && (
          <div className="space-y-1.5">
            <h5 className="font-bold uppercase tracking-widest text-[#E88A87] text-[10px]">
              Ações
            </h5>
            {monster.actions.map((a) => (
              <p key={a.id} className="text-ink-secondary leading-relaxed">
                <strong className="text-ink">{a.name}.</strong> {a.description}
              </p>
            ))}
          </div>
        )}

        {monster.bonusActions && monster.bonusActions.length > 0 && (
          <div className="space-y-1.5">
            <h5 className="font-bold uppercase tracking-widest text-[#E59E6E] text-[10px]">
              Ações Bônus
            </h5>
            {monster.bonusActions.map((b) => (
              <p key={b.id} className="text-ink-secondary leading-relaxed">
                <strong className="text-ink">{b.name}.</strong> {b.description}
              </p>
            ))}
          </div>
        )}

        {monster.reactions && monster.reactions.length > 0 && (
          <div className="space-y-1.5">
            <h5 className="font-bold uppercase tracking-widest text-[#8FB7D4] text-[10px]">
              Reações
            </h5>
            {monster.reactions.map((r) => (
              <p key={r.id} className="text-ink-secondary leading-relaxed">
                <strong className="text-ink">{r.name}.</strong> {r.description}
              </p>
            ))}
          </div>
        )}

        {monster.legendaryActions && monster.legendaryActions.length > 0 && (
          <div className="space-y-1.5">
            <h5 className="font-bold uppercase tracking-widest text-brass text-[10px]">
              Ações Lendárias
            </h5>
            {monster.legendaryActions.map((l) => (
              <p key={l.id} className="text-ink-secondary leading-relaxed">
                <strong className="text-ink">{l.name}.</strong> {l.description}
              </p>
            ))}
          </div>
        )}
      </div>

      {/* Enviar para Combate */}
      <div className="pt-2 border-t border-subtle flex items-center justify-between gap-2 mt-auto">
        <div className="flex items-center gap-1.5 text-xs text-ink-secondary">
          <span>Qtd:</span>
          <input
            type="number"
            min={1}
            max={12}
            value={spawnCount}
            onChange={(e) => setSpawnCount(Math.max(1, Math.min(12, Number(e.target.value) || 1)))}
            className="w-14 h-8 rounded-md bg-inset border border-strong text-center font-bold text-ink tabular-stat"
          />
        </div>
        <Button
          variant="primary"
          size="sm"
          icon={<Swords className="w-3.5 h-3.5" />}
          onClick={() => onSendToCombat(monster, spawnCount)}
        >
          Enviar p/ Iniciativa
        </Button>
      </div>
    </Card>
  );
}
