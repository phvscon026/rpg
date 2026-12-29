/**
 * JSON Schema estrito e plano compatível com Structured Outputs (gramática GBNF) do Ollama.
 * Regras:
 * - Wrapper raiz obrigatório `{ monsters: [...] }`
 * - `additionalProperties: false` em todos os objetos
 * - Sem `oneOf`, `anyOf`, `$ref` ou `null` (valores ausentes devem ser `""`, `[]` ou `0`)
 */
export const MONSTER_EXTRACTION_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['monsters'],
  properties: {
    monsters: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: [
          'name',
          'size',
          'type',
          'alignment',
          'armorClass',
          'hitPoints',
          'speed',
          'abilities',
          'savingThrows',
          'skills',
          'damageVulnerabilities',
          'damageResistances',
          'damageImmunities',
          'conditionImmunities',
          'senses',
          'languages',
          'challengeRating',
          'traits',
          'actions',
          'bonusActions',
          'reactions',
          'legendaryActions',
          'isTruncated',
        ],
        properties: {
          name: { type: 'string' },
          size: {
            type: 'string',
            enum: ['tiny', 'small', 'medium', 'large', 'huge', 'gargantuan'],
          },
          type: { type: 'string' },
          alignment: { type: 'string' },
          armorClass: {
            type: 'object',
            additionalProperties: false,
            required: ['value', 'note'],
            properties: {
              value: { type: 'integer' },
              note: { type: 'string' },
            },
          },
          hitPoints: {
            type: 'object',
            additionalProperties: false,
            required: ['average', 'formula'],
            properties: {
              average: { type: 'integer' },
              formula: { type: 'string' },
            },
          },
          speed: {
            type: 'object',
            additionalProperties: false,
            required: ['walk', 'fly', 'swim', 'climb', 'burrow', 'hover'],
            properties: {
              walk: { type: 'string' },
              fly: { type: 'string' },
              swim: { type: 'string' },
              climb: { type: 'string' },
              burrow: { type: 'string' },
              hover: { type: 'boolean' },
            },
          },
          abilities: {
            type: 'object',
            additionalProperties: false,
            required: ['str', 'dex', 'con', 'int', 'wis', 'cha'],
            properties: {
              str: { type: 'integer' },
              dex: { type: 'integer' },
              con: { type: 'integer' },
              int: { type: 'integer' },
              wis: { type: 'integer' },
              cha: { type: 'integer' },
            },
          },
          savingThrows: {
            type: 'array',
            items: {
              type: 'object',
              additionalProperties: false,
              required: ['ability', 'bonus'],
              properties: {
                ability: {
                  type: 'string',
                  enum: ['str', 'dex', 'con', 'int', 'wis', 'cha'],
                },
                bonus: { type: 'integer' },
              },
            },
          },
          skills: {
            type: 'array',
            items: {
              type: 'object',
              additionalProperties: false,
              required: ['name', 'bonus'],
              properties: {
                name: { type: 'string' },
                bonus: { type: 'integer' },
              },
            },
          },
          damageVulnerabilities: {
            type: 'array',
            items: { type: 'string' },
          },
          damageResistances: {
            type: 'array',
            items: { type: 'string' },
          },
          damageImmunities: {
            type: 'array',
            items: { type: 'string' },
          },
          conditionImmunities: {
            type: 'array',
            items: { type: 'string' },
          },
          senses: {
            type: 'array',
            items: { type: 'string' },
          },
          languages: {
            type: 'array',
            items: { type: 'string' },
          },
          challengeRating: {
            type: 'object',
            additionalProperties: false,
            required: ['cr', 'xp'],
            properties: {
              cr: { type: 'string' },
              xp: { type: 'integer' },
            },
          },
          traits: {
            type: 'array',
            items: {
              type: 'object',
              additionalProperties: false,
              required: ['name', 'description'],
              properties: {
                name: { type: 'string' },
                description: { type: 'string' },
              },
            },
          },
          actions: {
            type: 'array',
            items: {
              type: 'object',
              additionalProperties: false,
              required: [
                'name',
                'description',
                'attackType',
                'toHit',
                'damageDice',
                'damageType',
              ],
              properties: {
                name: { type: 'string' },
                description: { type: 'string' },
                attackType: {
                  type: 'string',
                  enum: [
                    'none',
                    'melee_weapon',
                    'ranged_weapon',
                    'melee_or_ranged',
                    'melee_spell',
                    'ranged_spell',
                  ],
                },
                toHit: { type: 'integer' },
                damageDice: { type: 'string' },
                damageType: { type: 'string' },
              },
            },
          },
          bonusActions: {
            type: 'array',
            items: {
              type: 'object',
              additionalProperties: false,
              required: ['name', 'description'],
              properties: {
                name: { type: 'string' },
                description: { type: 'string' },
              },
            },
          },
          reactions: {
            type: 'array',
            items: {
              type: 'object',
              additionalProperties: false,
              required: ['name', 'description'],
              properties: {
                name: { type: 'string' },
                description: { type: 'string' },
              },
            },
          },
          legendaryActions: {
            type: 'object',
            additionalProperties: false,
            required: ['intro', 'items'],
            properties: {
              intro: { type: 'string' },
              items: {
                type: 'array',
                items: {
                  type: 'object',
                  additionalProperties: false,
                  required: ['name', 'description'],
                  properties: {
                    name: { type: 'string' },
                    description: { type: 'string' },
                  },
                },
              },
            },
          },
          isTruncated: { type: 'boolean' },
        },
      },
    },
  },
} as const;
