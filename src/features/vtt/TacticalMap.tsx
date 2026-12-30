import { InteractiveTacticalMap } from './InteractiveTacticalMap';

interface TacticalMapProps {
  campaignId: string;
}

export function TacticalMap({ campaignId }: TacticalMapProps) {
  return <InteractiveTacticalMap campaignId={campaignId} />;
}
