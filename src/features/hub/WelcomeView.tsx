import { ChevronRight } from 'lucide-react';

interface WelcomeViewProps {
  onGoToGames: () => void;
  onGoToBuilder: () => void;
}

export function WelcomeView({ onGoToGames, onGoToBuilder }: WelcomeViewProps) {
  return (
    <section className="max-w-[1120px] mx-auto px-4 sm:px-8 py-10 sm:py-14 space-y-6">
      {/* Cabeçalho alinhado à esquerda — Referência Hero Page ProjetoRPG */}
      <div className="space-y-2.5">
        <h1 className="text-[32px] sm:text-[36px] font-extrabold tracking-[-0.02em] text-ink leading-tight">
          Bem-Vindo ao ProjetoRPG!
        </h1>
        <p className="text-[15px] text-ink-secondary">
          Vamos preparar tudo para você começar a jogar agora mesmo.
        </p>
        <div className="pt-2">
          <span className="block w-8 h-[3px] bg-strong" aria-hidden="true" />
        </div>
      </div>

      {/* Dois cards horizontais empilhados com superfície sutil de destaque automática (Claro: Vermelho | Escuro: Azul) */}
      <div className="space-y-4 pt-1">
        <button
          type="button"
          onClick={onGoToGames}
          className="w-full min-h-[112px] px-6 sm:px-8 py-6 rounded-lg bg-accent-soft hover:bg-elevated border border-accent-border flex items-center justify-between gap-4 text-left transition-colors duration-150 cursor-pointer group"
        >
          <div className="space-y-1.5 min-w-0">
            <h2 className="text-[20px] sm:text-[22px] font-bold text-ink leading-snug">
              Crie sua primeira campanha
            </h2>
            <p className="text-[14px] text-ink-secondary leading-relaxed">
              Organize suas mesas presenciais e online para{' '}
              <strong className="font-bold text-ink">D&amp;D 5e</strong>,{' '}
              <strong className="font-bold text-ink">Tormenta20</strong>,{' '}
              <strong className="font-bold text-ink">Ordem Paranormal</strong> e mais.
            </p>
          </div>
          <ChevronRight className="w-5 h-5 text-accent shrink-0 transition-transform duration-150 group-hover:translate-x-0.5" />
        </button>

        <button
          type="button"
          onClick={onGoToBuilder}
          className="w-full min-h-[112px] px-6 sm:px-8 py-6 rounded-lg bg-accent-soft hover:bg-elevated border border-accent-border flex items-center justify-between gap-4 text-left transition-colors duration-150 cursor-pointer group"
        >
          <div className="space-y-1.5 min-w-0">
            <h2 className="text-[20px] sm:text-[22px] font-bold text-ink leading-snug">
              Crie personagens gratuitos ilimitados
            </h2>
            <p className="text-[14px] text-ink-secondary leading-relaxed">
              Use nosso construtor de personagens e fichas editáveis para{' '}
              <strong className="font-bold text-ink">D&amp;D 5e</strong>,{' '}
              <strong className="font-bold text-ink">Ordem Paranormal</strong>,{' '}
              <strong className="font-bold text-ink">Tormenta20</strong>,{' '}
              <strong className="font-bold text-ink">Pathfinder</strong> e mais.
            </p>
          </div>
          <ChevronRight className="w-5 h-5 text-accent shrink-0 transition-transform duration-150 group-hover:translate-x-0.5" />
        </button>
      </div>
    </section>
  );
}
