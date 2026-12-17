import type { TankColors } from '../tank/model';

/** How one of the computer's tanks is told from the others: a name and its paint. */
export interface BotLook {
  name: string;
  colors: Required<Pick<TankColors, 'hullColor' | 'turretColor' | 'trimColor'>>;
}

/**
 * The computer's tanks, in the order they join a round. Colours are spread
 * round the wheel and kept away from the player's yellow and orange.
 */
export const botLooks: readonly BotLook[] = [
  { name: 'Rex', colors: { hullColor: '#e5484d', turretColor: '#b3282e', trimColor: '#2a2e35' } },
  { name: 'Bolt', colors: { hullColor: '#4c8dff', turretColor: '#2a5fd0', trimColor: '#2a2e35' } },
  { name: 'Moss', colors: { hullColor: '#56b85a', turretColor: '#2f8537', trimColor: '#2a2e35' } },
  {
    name: 'Violet',
    colors: { hullColor: '#a06bea', turretColor: '#7240c2', trimColor: '#2a2e35' },
  },
  { name: 'Frost', colors: { hullColor: '#e9eff5', turretColor: '#b3c0cd', trimColor: '#2a2e35' } },
  { name: 'Rosa', colors: { hullColor: '#f266b8', turretColor: '#c43d90', trimColor: '#2a2e35' } },
  { name: 'Tide', colors: { hullColor: '#22c3b0', turretColor: '#108a7c', trimColor: '#2a2e35' } },
];
