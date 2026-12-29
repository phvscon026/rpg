import { db } from './database';
import type { Campaign, Character, CombatSession, Monster, Note, TacticalMapData } from '../types';

export const DEFAULT_CAMPAIGN_ID = 'camp-crônicas-valen';
export const DEFAULT_CHARACTER_ID = 'char-kaelen-thorne';
export const DEFAULT_MAP_ID = 'map-grid-padrao';
const SEED_INITIALIZED_KEY = 'mesaviva:initialized';

export async function ensureSeedData(): Promise<Campaign | null> {
  const existing = await db.campaigns.toArray();
  if (existing.length > 0) {
    localStorage.setItem(SEED_INITIALIZED_KEY, '1');
    return existing[0];
  }

  // Se o usuário já inicializou antes e apagou todas as campanhas deliberadamente, não recriar o seed
  if (localStorage.getItem(SEED_INITIALIZED_KEY) === '1') {
    return null;
  }

  const now = Date.now();

  const campaign: Campaign = {
    id: DEFAULT_CAMPAIGN_ID,
    name: 'Crônicas de Valen',
    system: 'D&D 5e',
    description: 'Campanha inicial pronta para testar a ficha, o bestiário e o mapa tático.',
    activeMapId: DEFAULT_MAP_ID,
    createdAt: now,
    updatedAt: now,
  };

  const sampleCharacter: Character = {
    id: DEFAULT_CHARACTER_ID,
    campaignId: DEFAULT_CAMPAIGN_ID,
    name: 'Kaelen Thorne',
    race: 'Meio-Elfo',
    className: 'Paladino',
    subclass: 'Juramento da Devoção',
    level: 5,
    background: 'Soldado',
    avatarColor: '#d99b26',
    inspiration: true,
    abilities: {
      str: 16,
      dex: 10,
      con: 14,
      int: 10,
      wis: 12,
      cha: 16,
    },
    savingThrowProficiencies: {
      str: false,
      dex: false,
      con: false,
      int: false,
      wis: true,
      cha: true,
    },
    skills: {
      athletics: 'proficient',
      insight: 'proficient',
      intimidation: 'proficient',
      persuasion: 'proficient',
      perception: 'proficient',
      religion: 'proficient',
    },
    hpCurrent: 44,
    hpMax: 44,
    hpTemp: 5,
    armorClass: 18,
    initiativeBonus: 0,
    speed: '9 m (30 pés)',
    hitDice: '5d10',
    hitDiceRemaining: 5,
    deathSaves: { successes: 0, failures: 0 },
    conditions: [],
    attacks: [
      {
        id: 'atk-1',
        name: 'Espada Longa',
        attackBonus: '+6',
        damage: '1d8 + 3',
        damageType: 'Cortante',
        range: '1,5 m',
        notes: 'Versátil (1d10 + 3). Pode usar Destruição Divina (+2d8 radiante).',
      },
      {
        id: 'atk-2',
        name: 'Azagaia',
        attackBonus: '+6',
        damage: '1d6 + 3',
        damageType: 'Perfurante',
        range: '9/36 m',
        notes: 'Arremesso (3 unidades no inventário).',
      },
    ],
    spellcastingAbility: 'cha',
    spellSlots: [
      { level: 1, max: 4, used: 1 },
      { level: 2, max: 2, used: 0 },
    ],
    spells: [
      {
        id: 'sp-1',
        name: 'Bênção',
        level: 1,
        school: 'Encantamento',
        castingTime: '1 ação',
        range: '9 m',
        duration: 'Conc., até 1 min',
        concentration: true,
        prepared: true,
        description: 'Até 3 criaturas adicionam 1d4 às jogadas de ataque e testes de resistência.',
      },
      {
        id: 'sp-2',
        name: 'Curar Ferimentos',
        level: 1,
        school: 'Evocação',
        castingTime: '1 ação',
        range: 'Toque',
        duration: 'Instantânea',
        prepared: true,
        description: 'Uma criatura tocada recupera 1d8 + modificador de Carisma (+3) pontos de vida.',
      },
      {
        id: 'sp-3',
        name: 'Escudo da Fé',
        level: 1,
        school: 'Abjuração',
        castingTime: '1 ação bônus',
        range: '18 m',
        duration: 'Conc., até 10 min',
        concentration: true,
        prepared: true,
        description: 'Um campo cintilante envolve uma criatura, concedendo +2 na CA.',
      },
      {
        id: 'sp-4',
        name: 'Restauração Menor',
        level: 2,
        school: 'Abjuração',
        castingTime: '1 ação',
        range: 'Toque',
        duration: 'Instantânea',
        prepared: true,
        description: 'Encerra uma doença ou condição (cego, surdo, paralisado ou envenenado).',
      },
    ],
    currency: { cp: 25, sp: 40, ep: 0, gp: 87, pp: 2 },
    inventory: [
      { id: 'inv-1', name: 'Cota de Malha', quantity: 1, weight: 27, equipped: true },
      { id: 'inv-2', name: 'Escudo com Símbolo Sagrado', quantity: 1, weight: 3, equipped: true },
      { id: 'inv-3', name: 'Espada Longa', quantity: 1, weight: 1.5, equipped: true },
      { id: 'inv-4', name: 'Azagaia', quantity: 3, weight: 1, equipped: true },
      { id: 'inv-5', name: 'Poção de Cura', quantity: 2, weight: 0.25, notes: 'Recupera 2d4+2 PV' },
      { id: 'inv-6', name: 'Pacote de Explorador', quantity: 1, weight: 10 },
    ],
    traits: [
      {
        id: 'tr-1',
        name: 'Cura pelas Mãos',
        source: 'Classe (Paladino)',
        description: 'Reserva de cura igual a 5 × nível (25 PV). Pode gastar 5 PV para curar doença ou veneno.',
        usesMax: 25,
        usesRemaining: 25,
      },
      {
        id: 'tr-2',
        name: 'Ataque Extra',
        source: 'Classe (Paladino Nv. 5)',
        description: 'Pode atacar duas vezes sempre que usar a ação Atacar no seu turno.',
      },
      {
        id: 'tr-3',
        name: 'Sentido Divino',
        source: 'Classe (Paladino)',
        description: 'Detecta celestiais, corruptores e mortos-vivos num raio de 18 metros até o fim do próximo turno.',
        usesMax: 4,
        usesRemaining: 4,
      },
      {
        id: 'tr-4',
        name: 'Ancestralidade Feérica',
        source: 'Raça (Meio-Elfo)',
        description: 'Vantagem contra ser enfeitiçado e magia não pode colocá-lo para dormir.',
      },
    ],
    proficienciesAndLanguages:
      'Todas as armaduras, escudos, armas simples e marciais. Idiomas: Comum, Élfico, Celestial.',
    updatedAt: now,
  };

  const sampleMonsters: Monster[] = [
    {
      id: 'mon-goblin',
      campaignId: DEFAULT_CAMPAIGN_ID,
      name: 'Goblin Batedor',
      size: 'Pequeno',
      type: 'Humanoide (goblinóide)',
      alignment: 'Neutro e Mau',
      armorClass: 15,
      armorDesc: 'armadura de couro, escudo',
      hpMax: 7,
      hpFormula: '2d6',
      speed: '9 m',
      abilities: { str: 8, dex: 14, con: 10, int: 10, wis: 8, cha: 8 },
      skills: 'Furtividade +6',
      senses: 'Visão no Escuro 18 m, Percepção Passiva 9',
      languages: 'Comum, Goblin',
      challengeRating: '1/4',
      xp: 50,
      traits: [
        {
          id: 'mt-1',
          name: 'Escapada Ágil',
          description: 'O goblin pode realizar a ação Desengajar ou Esconder-se como ação bônus em cada um de seus turnos.',
        },
      ],
      actions: [
        {
          id: 'ma-1',
          name: 'Cimitarra',
          description: 'Ataque Corpo-a-Corpo com Arma: +4 para atingir, alcance 1,5 m, um alvo. Dano: 5 (1d6 + 2) cortante.',
        },
        {
          id: 'ma-2',
          name: 'Arco Curto',
          description: 'Ataque à Distância com Arma: +4 para atingir, distância 24/96 m, um alvo. Dano: 5 (1d6 + 2) perfurante.',
        },
      ],
      tokenColor: '#22c55e',
      updatedAt: now,
    },
    {
      id: 'mon-urso-coruja',
      campaignId: DEFAULT_CAMPAIGN_ID,
      name: 'Urso-Coruja',
      size: 'Grande',
      type: 'Monstruosidade',
      alignment: 'Imparcial',
      armorClass: 13,
      armorDesc: 'armadura natural',
      hpMax: 59,
      hpFormula: '7d10 + 21',
      speed: '12 m',
      abilities: { str: 20, dex: 12, con: 17, int: 3, wis: 12, cha: 7 },
      skills: 'Percepção +3',
      senses: 'Visão no Escuro 18 m, Percepção Passiva 13',
      languages: '—',
      challengeRating: '3',
      xp: 700,
      traits: [
        {
          id: 'mt-2',
          name: 'Visão e Faro Aguçados',
          description: 'O urso-coruja tem vantagem em testes de Sabedoria (Percepção) relacionados à visão ou olfato.',
        },
      ],
      actions: [
        {
          id: 'ma-3',
          name: 'Ataques Múltiplos',
          description: 'O urso-coruja realiza dois ataques: um com o bico e um com as garras.',
        },
        {
          id: 'ma-4',
          name: 'Bico',
          description: 'Ataque Corpo-a-Corpo com Arma: +7 para atingir, alcance 1,5 m, um alvo. Dano: 10 (1d10 + 5) perfurante.',
        },
        {
          id: 'ma-5',
          name: 'Garras',
          description: 'Ataque Corpo-a-Corpo com Arma: +7 para atingir, alcance 1,5 m, um alvo. Dano: 14 (2d8 + 5) cortante.',
        },
      ],
      tokenColor: '#ea580c',
      updatedAt: now,
    },
  ];

  const sampleNotes: Note[] = [
    {
      id: 'note-1',
      campaignId: DEFAULT_CAMPAIGN_ID,
      ownerRole: 'player',
      characterId: DEFAULT_CHARACTER_ID,
      title: 'Sessão 1 — A Taverna do Javali Dourado',
      category: 'session',
      content:
        'O estalajadeiro Bram mencionou caravanas desaparecendo na Estrada Velha do Norte. Encontramos marcas de garras enormes próximas à ponte quebrada.',
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'note-2',
      campaignId: DEFAULT_CAMPAIGN_ID,
      ownerRole: 'player',
      characterId: DEFAULT_CHARACTER_ID,
      title: 'Bram, o Estalajadeiro',
      category: 'npc',
      content:
        'Anão aposentado da guarda de Valen. Sabe sobre túneis antigos sob o moinho abandonado e ofereceu 50 PO por provas do que ataca as caravanas.',
      createdAt: now,
      updatedAt: now,
    },
  ];

  const sampleMap: TacticalMapData = {
    id: DEFAULT_MAP_ID,
    campaignId: DEFAULT_CAMPAIGN_ID,
    name: 'Grade Tática Padrão (Clareira)',
    width: 1600,
    height: 1000,
    gridEnabled: true,
    gridSize: 64,
    gridOpacity: 0.32,
    gridColor: '#cbd5e1',
    fogEnabled: false,
    tokens: [
      {
        id: 'tok-kaelen',
        label: 'Kaelen',
        kind: 'player',
        sourceId: DEFAULT_CHARACTER_ID,
        x: 320,
        y: 448,
        size: 'medium',
        borderColor: '#f59e0b',
        conditions: [],
        hidden: false,
      },
      {
        id: 'tok-goblin-1',
        label: 'Goblin #1',
        kind: 'monster',
        sourceId: 'mon-goblin',
        x: 768,
        y: 384,
        size: 'small',
        borderColor: '#22c55e',
        conditions: [],
        hidden: false,
      },
      {
        id: 'tok-urso',
        label: 'Urso-Coruja',
        kind: 'monster',
        sourceId: 'mon-urso-coruja',
        x: 960,
        y: 512,
        size: 'large',
        borderColor: '#ea580c',
        conditions: [],
        hidden: true,
      },
    ],
    updatedAt: now,
  };

  const sampleCombat: CombatSession = {
    id: 'combat-default',
    campaignId: DEFAULT_CAMPAIGN_ID,
    active: false,
    round: 1,
    turnIndex: 0,
    combatants: [],
    updatedAt: now,
  };

  await db.transaction(
    'rw',
    [db.campaigns, db.characters, db.monsters, db.notes, db.maps, db.combats],
    async () => {
      await db.campaigns.add(campaign);
      await db.characters.add(sampleCharacter);
      await db.monsters.bulkAdd(sampleMonsters);
      await db.notes.bulkAdd(sampleNotes);
      await db.maps.add(sampleMap);
      await db.combats.add(sampleCombat);
    },
  );

  localStorage.setItem(SEED_INITIALIZED_KEY, '1');
  return campaign;
}
