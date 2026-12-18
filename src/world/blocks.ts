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
  // The harbour's blocks. New ones go on the end, so the ids above stay what they were.
  Asphalt: 12,
  Marking: 13,
  Sheet: 14,
  ContainerRed: 15,
  ContainerBlue: 16,
  ContainerTeal: 17,
  ContainerWhite: 18,
  Hull: 19,
  // The village's.
  Gravel: 20,
  Cobble: 21,
  Masonry: 22,
  Plaster: 23,
  Tile: 24,
  Slate: 25,
  Hay: 26,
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
  // Paving: as soft as the earth it lies on, so a shell leaves the same crater in a quay as in a field.
  {
    name: 'asphalt',
    color: '#5b6068',
    debrisColor: '#4a4e55',
    hardness: 0.5,
    opaque: true,
    obstructs: true,
    ground: true,
  },
  {
    name: 'marking',
    color: '#f0c234',
    debrisColor: '#8f7d3c',
    hardness: 0.5,
    opaque: true,
    obstructs: true,
    ground: true,
  },
  // The thin cladding of a hangar: weaker than brick, so a tank at speed goes straight through.
  {
    name: 'sheet',
    color: '#a8bccb',
    debrisColor: '#a8bccb',
    hardness: 0.8,
    opaque: true,
    obstructs: true,
    ground: false,
  },
  // Shipping containers. As strong as brick: cover that a shell opens up and a fast tank can burst.
  {
    name: 'red container',
    color: '#cf4630',
    debrisColor: '#cf4630',
    hardness: 1,
    opaque: true,
    obstructs: true,
    ground: false,
  },
  {
    name: 'blue container',
    color: '#2f6db4',
    debrisColor: '#2f6db4',
    hardness: 1,
    opaque: true,
    obstructs: true,
    ground: false,
  },
  {
    name: 'teal container',
    color: '#2c9a8b',
    debrisColor: '#2c9a8b',
    hardness: 1,
    opaque: true,
    obstructs: true,
    ground: false,
  },
  {
    name: 'white container',
    color: '#e6e1d2',
    debrisColor: '#e6e1d2',
    hardness: 1,
    opaque: true,
    obstructs: true,
    ground: false,
  },
  {
    name: 'hull',
    color: '#3a4250',
    debrisColor: '#3a4250',
    hardness: 2.5,
    opaque: true,
    obstructs: true,
    ground: false,
  },
  // The surface of a road and of a square: ground like the earth under them.
  {
    name: 'gravel',
    color: '#bcae90',
    debrisColor: '#9c9078',
    hardness: 0.5,
    opaque: true,
    obstructs: true,
    ground: true,
  },
  {
    name: 'cobble',
    color: '#96918a',
    debrisColor: '#7d7972',
    hardness: 0.6,
    opaque: true,
    obstructs: true,
    ground: true,
  },
  // Dressed stone, for a church and the walls round a yard. A tank does not ram through it: cover that takes a shell to open.
  {
    name: 'masonry',
    color: '#a9a294',
    debrisColor: '#8d877b',
    hardness: 1.5,
    opaque: true,
    obstructs: true,
    ground: false,
  },
  // The walls and roofs of houses, all of them weak enough to drive through at speed.
  {
    name: 'plaster',
    color: '#ebe0c5',
    debrisColor: '#cfc5ad',
    hardness: 0.9,
    opaque: true,
    obstructs: true,
    ground: false,
  },
  {
    name: 'tile',
    color: '#d0703c',
    debrisColor: '#b05c30',
    hardness: 0.6,
    opaque: true,
    obstructs: true,
    ground: false,
  },
  {
    name: 'slate',
    color: '#4d5864',
    debrisColor: '#434c57',
    hardness: 0.8,
    opaque: true,
    obstructs: true,
    ground: false,
  },
  // Bales, and thatch on a roof. Hardly any cover from a shell, but it hides a tank.
  {
    name: 'hay',
    color: '#dcb84c',
    debrisColor: '#c2a040',
    hardness: 0.3,
    opaque: true,
    obstructs: true,
    ground: false,
  },
];

export const BLOCK_COUNT = blocks.length;
