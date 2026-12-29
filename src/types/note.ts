export type NoteCategory = 'session' | 'npc' | 'quest' | 'general';

export interface Note {
  id: string;
  campaignId: string;
  ownerRole: 'player' | 'dm';
  characterId?: string;
  title: string;
  category: NoteCategory;
  content: string;
  updatedAt: number;
  createdAt: number;
}
