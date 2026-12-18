import type { GeneratedWorld, GeneratorConfig } from './builder';
import { HarbourBuilder } from './harbour';
import { VillageBuilder } from './village';

export type { GeneratedWorld, GeneratorConfig } from './builder';

/**
 * Build a world from a seed: the map `cfg.world.map` names, its terrain first
 * and then what stands on it. The same config always produces the same blocks,
 * in every browser.
 */
export function generateWorld(cfg: GeneratorConfig): GeneratedWorld {
  const builder = cfg.world.map === 'harbour' ? new HarbourBuilder(cfg) : new VillageBuilder(cfg);
  return builder.build();
}
