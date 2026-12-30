import { ChevronRight } from 'lucide-react';

interface WelcomeViewProps {
  onGoToGames: () => void;
  onGoToBuilder: () => void;
}

export function WelcomeView({ onGoToGames, onGoToBuilder }: WelcomeViewProps) {
  return (
    <section className="max-w-[1120px] mx-auto px-4 sm:px-8 py-10 sm:py-14 space-y-6">
      {/* Cabeçalho alinhado à esquerda — fiel à referência */}
      <div className="space-y-2.5">
        <h1 className="text-[32px] sm:text-[36px] font-extrabold tracking-[-0.02em] text-[#111111] leading-tight">
          Bem-Vindo à sua Mesa!
        </h1>
        <p className="text-[15px] text-[#333333]">
          Vamos preparar tudo para você começar a jogar agora mesmo.
        </p>
        <div className="pt-2">
          <span className="block w-8 h-[3px] bg-[#B8B8B8]" aria-hidden="true" />
        </div>
      </div>

      {/* Dois cards horizontais empilhados (#FDF5F9 + borda #EEDCE6 + seta magenta) */}
      <div className="space-y-4 pt-1">
        <button
          type="button"
          onClick={onGoToGames}
          className="w-full min-h-[112px] px-6 sm:px-8 py-6 rounded-lg bg-[#FDF5F9] hover:bg-[#FAECF3] border border-[#EEDCE6] flex items-center justify-between gap-4 text-left transition-colors duration-150 cursor-pointer group"
        >
          <div className="space-y-1.5 min-w-0">
            <h2 className="text-[20px] sm:text-[22px] font-bold text-[#111111] leading-snug">
              Crie sua primeira campanha
            </h2>
            <p className="text-[14px] text-[#333333] leading-relaxed">
              Organize suas mesas presenciais para{' '}
              <strong className="font-bold text-[#111111]">D&amp;D 5e</strong>,{' '}
              <strong className="font-bold text-[#111111]">Tormenta20</strong>,{' '}
              <strong className="font-bold text-[#111111]">Ordem Paranormal</strong> e mais.
            </p>
          </div>
          <ChevronRight className="w-5 h-5 text-[#E0007A] shrink-0 transition-transform duration-150 group-hover:translate-x-0.5" />
        </button>

        <button
          type="button"
          onClick={onGoToBuilder}
          className="w-full min-h-[112px] px-6 sm:px-8 py-6 rounded-lg bg-[#FDF5F9] hover:bg-[#FAECF3] border border-[#EEDCE6] flex items-center justify-between gap-4 text-left transition-colors duration-150 cursor-pointer group"
        >
          <div className="space-y-1.5 min-w-0">
            <h2 className="text-[20px] sm:text-[22px] font-bold text-[#111111] leading-snug">
              Crie personagens gratuitos ilimitados
            </h2>
            <p className="text-[14px] text-[#333333] leading-relaxed">
              Use nosso construtor de personagens para{' '}
              <strong className="font-bold text-[#111111]">D&amp;D 5e</strong>,{' '}
              <strong className="font-bold text-[#111111]">Ordem Paranormal</strong>,{' '}
              <strong className="font-bold text-[#111111]">Tormenta20</strong>,{' '}
              <strong className="font-bold text-[#111111]">Pathfinder</strong> e mais.
            </p>
          </div>
          <ChevronRight className="w-5 h-5 text-[#E0007A] shrink-0 transition-transform duration-150 group-hover:translate-x-0.5" />
        </button>
      </div>
    </section>
  );
}
