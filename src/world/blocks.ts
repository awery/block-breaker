/** Block IDs as stored in chunk data. The order is the index into `blocks`. */
export const Block = {
  Air: 0,
  Grass: 1,
  Dirt: 2,
  Stone: 3,
  Sand: 4,
  Brick: 5,
  Concrete: 6,
  Wood: 7,
  Leaves: 8,
  Glass: 9,
  Metal: 10,
  Bedrock: 11,
} as const;

export type BlockId = (typeof Block)[keyof typeof Block];

export interface BlockDef {
  name: string;
  /** Hex colour of the block's faces. */
  color: string;
  /** Hex colour of the debris it breaks into. */
  debrisColor: string;
  /** Explosion power needed to break it. Infinity means indestructible. */
  hardness: number;
  /** Opaque blocks hide the faces of whatever touches them. */
  opaque: boolean;
  /** Whether the block stops the tank and the camera. Foliage does not; shells hit everything. */
  obstructs: boolean;
  /** Part of the land itself. The tank cannot ram its way through these. */
  ground: boolean;
}

/**
 * Block properties, indexed by block ID. Editable in the debug panel like the
 * values in config.ts.
 */
export const blocks: BlockDef[] = [
  {
    name: 'air',
    color: '#000000',
    debrisColor: '#000000',
    hardness: 0,
    opaque: false,
    obstructs: false,
    ground: false,
  },
  {
    name: 'grass',
    color: '#5fa043',
    debrisColor: '#7d5a3a',
    hardness: 0.5,
    opaque: true,
    obstructs: true,
    ground: true,
  },
  {
    name: 'dirt',
    color: '#8a623f',
    debrisColor: '#8a623f',
    hardness: 0.5,
    opaque: true,
    obstructs: true,
    ground: true,
  },
  {
    name: 'stone',
    color: '#8b8e94',
    debrisColor: '#8b8e94',
    hardness: 1.5,
    opaque: true,
    obstructs: true,
    ground: true,
  },
  {
    name: 'sand',
    color: '#dccb8c',
    debrisColor: '#dccb8c',
    hardness: 0.4,
    opaque: true,
    obstructs: true,
    ground: true,
  },
  {
    name: 'brick',
    color: '#b5523c',
    debrisColor: '#b5523c',
    hardness: 1,
    opaque: true,
    obstructs: true,
    ground: false,
  },
  {
    name: 'concrete',
    color: '#bdbdb7',
    debrisColor: '#bdbdb7',
    hardness: 2,
    opaque: true,
    obstructs: true,
    ground: false,
  },
  {
    name: 'wood',
    color: '#a9784b',
    debrisColor: '#a9784b',
    hardness: 0.7,
    opaque: true,
    obstructs: true,
    ground: false,
  },
  {
    name: 'leaves',
    color: '#3f8f3a',
    debrisColor: '#3f8f3a',
    hardness: 0.2,
    opaque: true,
    obstructs: false,
    ground: false,
  },
  {
    name: 'glass',
    color: '#a9dcee',
    debrisColor: '#d6f1fa',
    hardness: 0.3,
    opaque: false,
    obstructs: true,
    ground: false,
  },
  {
    name: 'metal',
    color: '#75869a',
    debrisColor: '#75869a',
    hardness: 4,
    opaque: true,
    obstructs: true,
    ground: false,
  },
  {
    name: 'bedrock',
    color: '#33333a',
    debrisColor: '#33333a',
    hardness: Infinity,
    opaque: true,
    obstructs: true,
    ground: true,
  },
];

export const BLOCK_COUNT = blocks.length;
