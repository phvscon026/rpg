import { useNavigate } from 'react-router-dom';
import { ArrowLeft, Construction } from 'lucide-react';
import { Badge, Button, Card } from '../components/ui';

interface PhasePlaceholderProps {
  title: string;
  phaseLabel: string;
  description: string;
}

export function PhasePlaceholder({ title, phaseLabel, description }: PhasePlaceholderProps) {
  const navigate = useNavigate();

  return (
    <div className="min-h-screen bg-canvas text-ink flex items-center justify-center p-4">
      <Card className="max-w-md w-full p-6 text-center space-y-4">
        <div className="w-12 h-12 rounded-md bg-brass-soft border border-brass text-brass flex items-center justify-center mx-auto">
          <Construction className="w-6 h-6" />
        </div>
        <Badge variant="gold">{phaseLabel}</Badge>
        <h1 className="text-xl font-bold text-ink font-editorial">{title}</h1>
        <p className="text-sm text-ink-secondary">{description}</p>
        <Button
          variant="secondary"
          fullWidth
          icon={<ArrowLeft className="w-4 h-4" />}
          onClick={() => navigate('/')}
        >
          Voltar para a Tela Inicial
        </Button>
      </Card>
    </div>
  );
}
