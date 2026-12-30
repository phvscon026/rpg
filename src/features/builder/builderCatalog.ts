import type { AbilityKey } from '../../types';

export interface BuilderClassOption {
  id: string;
  name: string;
  badge?: 'Personalizado' | '2024';
  hitDie: string;
  hpBase: number;
  acBase: number;
  primaryAbility: AbilityKey;
  saveProficiencies: AbilityKey[];
  description: string;
  accentColor: string;
}

export interface BuilderSpeciesOption {
  id: string;
  name: string;
  badge?: 'Personalizado' | '2024';
  speed: string;
  languages: string[];
  description: string;
}

export interface BuilderBackgroundOption {
  id: string;
  name: string;
  badge?: 'Personalizado' | '2024';
  skills: string[];
  description: string;
}

export const BUILDER_CLASSES: BuilderClassOption[] = [
  {
    id: 'custom',
    name: 'Classe Personalizada',
    badge: 'Personalizado',
    hitDie: '1d8',
    hpBase: 10,
    acBase: 12,
    primaryAbility: 'str',
    saveProficiencies: ['str', 'con'],
    description: 'Defina sua própria vocação, dado de vida e características personalizadas.',
    accentColor: '#8C7242',
  },
  {
    id: 'barbaro',
    name: 'Bárbaro',
    badge: '2024',
    hitDie: '1d12',
    hpBase: 14,
    acBase: 14,
    primaryAbility: 'str',
    saveProficiencies: ['str', 'con'],
    description: 'Guerreiro feroz movido por fúria primordial e resistência física incomparável.',
    accentColor: '#B83E3A',
  },
  {
    id: 'bardo',
    name: 'Bardo',
    badge: '2024',
    hitDie: '1d8',
    hpBase: 10,
    acBase: 13,
    primaryAbility: 'cha',
    saveProficiencies: ['dex', 'cha'],
    description: 'Mestre inspirador da música, da magia arcana e da versatilidade em perícias.',
    accentColor: '#9B0059',
  },
  {
    id: 'bruxo',
    name: 'Bruxo',
    badge: '2024',
    hitDie: '1d8',
    hpBase: 10,
    acBase: 12,
    primaryAbility: 'cha',
    saveProficiencies: ['wis', 'cha'],
    description: 'Conjurador vinculado a um patrono extraplanar por meio de pactos arcanos.',
    accentColor: '#6E2426',
  },
  {
    id: 'clerigo',
    name: 'Clérigo',
    badge: '2024',
    hitDie: '1d8',
    hpBase: 10,
    acBase: 16,
    primaryAbility: 'wis',
    saveProficiencies: ['wis', 'cha'],
    description: 'Campeão divino que canaliza milagres de cura, proteção e ira sagrada.',
    accentColor: '#C99A3E',
  },
  {
    id: 'druida',
    name: 'Druida',
    badge: '2024',
    hitDie: '1d8',
    hpBase: 10,
    acBase: 14,
    primaryAbility: 'wis',
    saveProficiencies: ['int', 'wis'],
    description: 'Guardião da natureza capaz de assumir formas selvagens e conjurar elementos.',
    accentColor: '#4B8A65',
  },
  {
    id: 'feiticeiro',
    name: 'Feiticeiro',
    badge: '2024',
    hitDie: '1d6',
    hpBase: 8,
    acBase: 12,
    primaryAbility: 'cha',
    saveProficiencies: ['con', 'cha'],
    description: 'Conjurador nato cuja magia flui de sua linhagem e pode ser moldada com metamagia.',
    accentColor: '#BD6D38',
  },
  {
    id: 'guerreiro',
    name: 'Guerreiro',
    badge: '2024',
    hitDie: '1d10',
    hpBase: 12,
    acBase: 16,
    primaryAbility: 'str',
    saveProficiencies: ['str', 'con'],
    description: 'Especialista tático em armas, armaduras e manobras marciais decisivas.',
    accentColor: '#4C738F',
  },
  {
    id: 'ladino',
    name: 'Ladino',
    badge: '2024',
    hitDie: '1d8',
    hpBase: 10,
    acBase: 14,
    primaryAbility: 'dex',
    saveProficiencies: ['dex', 'int'],
    description: 'Mestre da furtividade, precisão letal com Ataque Furtivo e perícias críticas.',
    accentColor: '#52525B',
  },
  {
    id: 'mago',
    name: 'Mago',
    badge: '2024',
    hitDie: '1d6',
    hpBase: 8,
    acBase: 12,
    primaryAbility: 'int',
    saveProficiencies: ['int', 'wis'],
    description: 'Estudioso das artes arcanas com o grimório mais amplo e versátil de magias.',
    accentColor: '#3B6E8C',
  },
  {
    id: 'monge',
    name: 'Monge',
    badge: '2024',
    hitDie: '1d8',
    hpBase: 10,
    acBase: 15,
    primaryAbility: 'dex',
    saveProficiencies: ['str', 'dex'],
    description: 'Artista marcial disciplinado que canaliza energia interior em golpes velozes.',
    accentColor: '#8C7242',
  },
  {
    id: 'paladino',
    name: 'Paladino',
    badge: '2024',
    hitDie: '1d10',
    hpBase: 12,
    acBase: 16,
    primaryAbility: 'str',
    saveProficiencies: ['wis', 'cha'],
    description: 'Cavaleiro juramentado que une combate pesado, auras protetoras e Destruição Divina.',
    accentColor: '#C99A3E',
  },
  {
    id: 'patrulheiro',
    name: 'Patrulheiro',
    badge: '2024',
    hitDie: '1d10',
    hpBase: 12,
    acBase: 15,
    primaryAbility: 'dex',
    saveProficiencies: ['str', 'dex'],
    description: 'Rastreador e caçador das fronteiras selvagens, letal com arco ou duas armas.',
    accentColor: '#4B8A65',
  },
];

export const BUILDER_SPECIES: BuilderSpeciesOption[] = [
  {
    id: 'custom',
    name: 'Espécie Personalizada',
    badge: 'Personalizado',
    speed: '9 m (30 pés)',
    languages: ['Comum'],
    description: 'Crie uma espécie própria com deslocamento, idiomas e traços culturais exclusivos.',
  },
  {
    id: 'humano',
    name: 'Humano',
    badge: '2024',
    speed: '9 m (30 pés)',
    languages: ['Comum'],
    description: 'Versáteis e ambiciosos, presentes em todos os cantos dos reinos conhecidos.',
  },
  {
    id: 'elfo',
    name: 'Elfo',
    badge: '2024',
    speed: '9 m (30 pés)',
    languages: ['Comum', 'Élfico'],
    description: 'Seres longevos de sentidos aguçados, afinidade feérica e graça ancestral.',
  },
  {
    id: 'anao',
    name: 'Anão',
    badge: '2024',
    speed: '9 m (30 pés)',
    languages: ['Comum', 'Anão'],
    description: 'Resilientes forjadores das montanhas, famosos por sua resistência e lealdade.',
  },
  {
    id: 'halfling',
    name: 'Halfling',
    badge: '2024',
    speed: '9 m (30 pés)',
    languages: ['Comum', 'Halfling'],
    description: 'Ágeis, corajosos e abençoados com uma sorte extraordinária em momentos críticos.',
  },
  {
    id: 'draconato',
    name: 'Draconato',
    badge: '2024',
    speed: '9 m (30 pés)',
    languages: ['Comum', 'Dracônico'],
    description: 'Descendentes de linhagens dracônicas, portadores de sopro elemental e honra férrea.',
  },
  {
    id: 'gnomo',
    name: 'Gnomo',
    badge: '2024',
    speed: '9 m (30 pés)',
    languages: ['Comum', 'Gnômico'],
    description: 'Inventivos e curiosos, dotados de astúcia mental contra efeitos mágicos.',
  },
  {
    id: 'tiefling',
    name: 'Tiefling',
    badge: '2024',
    speed: '9 m (30 pés)',
    languages: ['Comum', 'Infernal'],
    description: 'Marcados por herança planar, combinam presença magnética e magia inata.',
  },
  {
    id: 'orc',
    name: 'Orc',
    badge: '2024',
    speed: '9 m (30 pés)',
    languages: ['Comum', 'Orc'],
    description: 'Impetuosos e tenazes, capazes de avançar mesmo diante de ferimentos severos.',
  },
  {
    id: 'golias',
    name: 'Golias',
    badge: '2024',
    speed: '10,5 m (35 pés)',
    languages: ['Comum', 'Gigante'],
    description: 'Descendentes de gigantes com estatura imponente e vigor adaptado a grandes altitudes.',
  },
];

export const BUILDER_BACKGROUNDS: BuilderBackgroundOption[] = [
  {
    id: 'custom',
    name: 'Antecedente Personalizado',
    badge: 'Personalizado',
    skills: [],
    description: 'Crie um passado sob medida com as perícias e conexões narrativas da sua campanha.',
  },
  {
    id: 'acolito',
    name: 'Acólito',
    badge: '2024',
    skills: ['insight', 'religion'],
    description: 'Criado em templos e ordens sagradas, conhecedor de ritos, doutrinas e línguas antigas.',
  },
  {
    id: 'artesao',
    name: 'Artesão',
    badge: '2024',
    skills: ['investigation', 'persuasion'],
    description: 'Mestre de ofício ligado a guildas, oficinas e redes comerciais das cidades.',
  },
  {
    id: 'charlatao',
    name: 'Charlatão',
    badge: '2024',
    skills: ['deception', 'sleight_of_hand'],
    description: 'Especialista em disfarces, blefes elaborados e leitura rápida das intenções alheias.',
  },
  {
    id: 'criminoso',
    name: 'Criminoso',
    badge: '2024',
    skills: ['sleight_of_hand', 'stealth'],
    description: 'Veterano do submundo acostumado a becos escuros, contatos secretos e invasões.',
  },
  {
    id: 'eremita',
    name: 'Eremita',
    badge: '2024',
    skills: ['medicine', 'religion'],
    description: 'Viveu anos em reclusão contemplativa, descobrindo verdades esquecidas pelo mundo.',
  },
  {
    id: 'forasteiro',
    name: 'Forasteiro',
    badge: '2024',
    skills: ['athletics', 'survival'],
    description: 'Cresceu nas terras ermas longe das muralhas, guiando-se pelas estrelas e trilhas.',
  },
  {
    id: 'nobre',
    name: 'Nobre',
    badge: '2024',
    skills: ['history', 'persuasion'],
    description: 'Educado na etiqueta das cortes, política dinástica e liderança de casas influentes.',
  },
  {
    id: 'sabio',
    name: 'Sábio',
    badge: '2024',
    skills: ['arcana', 'history'],
    description: 'Pesquisador de bibliotecas arcanas, manuscritos raros e mistérios históricos.',
  },
  {
    id: 'soldado',
    name: 'Soldado',
    badge: '2024',
    skills: ['athletics', 'intimidation'],
    description: 'Treinado em campanhas militares, disciplina tática e sobrevivência no campo de batalha.',
  },
];

export const STANDARD_LANGUAGES = [
  'Comum',
  'Élfico',
  'Anão',
  'Dracônico',
  'Gigante',
  'Gnômico',
  'Goblin',
  'Halfling',
  'Infernal',
  'Orc',
  'Silvestre',
  'Subcomum',
];
