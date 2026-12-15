import { Block, blocks } from './blocks';

export interface Blast {
  /** Reach in blocks, measured to the centre of each block. */
  radius: number;
  /** Strength at the centre. It falls away evenly to nothing at `radius`. */
  power: number;
  /** Glass breaks out to this multiple of `radius`. */
  glassRadiusScale: number;
}

export interface RemovedBlock {
  x: number;
  y: number;
  z: number;
  block: number;
}

interface BlastWorld {
  getBlock(x: number, y: number, z: number): number;
  setBlock(x: number, y: number, z: number, block: number): void;
}

/**
 * Blow a hole in the world. A block breaks when its hardness is no more than
 * the strength the blast has left at that distance, so soft ground craters
 * widely, concrete only near the centre, and bedrock never. Glass is judged
 * against a larger radius, so windows shatter well beyond the crater.
 *
 * Returns the blocks that were removed, appended to `removed`.
 */
export function explode(
  world: BlastWorld,
  centreX: number,
  centreY: number,
  centreZ: number,
  blast: Blast,
  removed: RemovedBlock[] = [],
): RemovedBlock[] {
  const glassRadius = blast.radius * Math.max(1, blast.glassRadiusScale);
  const minX = Math.floor(centreX - glassRadius);
  const maxX = Math.floor(centreX + glassRadius);
  // Below zero is bedrock.
  const minY = Math.max(0, Math.floor(centreY - glassRadius));
  const maxY = Math.floor(centreY + glassRadius);
  const minZ = Math.floor(centreZ - glassRadius);
  const maxZ = Math.floor(centreZ + glassRadius);

  for (let y = minY; y <= maxY; y++) {
    const dy = y + 0.5 - centreY;
    for (let z = minZ; z <= maxZ; z++) {
      const dz = z + 0.5 - centreZ;
      for (let x = minX; x <= maxX; x++) {
        const dx = x + 0.5 - centreX;
        const distanceSquared = dx * dx + dy * dy + dz * dz;
        if (distanceSquared > glassRadius * glassRadius) continue;
        const block = world.getBlock(x, y, z);
        if (block === Block.Air) continue;
        const reach = block === Block.Glass ? glassRadius : blast.radius;
        const distance = Math.sqrt(distanceSquared);
        if (distance > reach) continue;
        const strength = blast.power * (1 - distance / reach);
        if (blocks[block].hardness > strength) continue;
        world.setBlock(x, y, z, Block.Air);
        removed.push({ x, y, z, block });
      }
    }
  }
  return removed;
}
