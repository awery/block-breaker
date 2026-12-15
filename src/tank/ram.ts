import { config } from '../config';
import { Block, blocks } from '../world/blocks';
import type { RemovedBlock } from '../world/explosion';
import type { World } from '../world/world';
import { probeGrid, type TankState } from './controller';

/** Keeps blocks that only touch the hull's underside or top from counting as in its way. */
const EPSILON = 1e-4;

/**
 * Ramming: a tank moving fast enough smashes the weaker blocks in its path
 * instead of stopping against them. Call before the tank moves. The blocks
 * where the hull will be at the end of this step are removed from the world
 * and appended to `removed`, and each costs the tank some speed, so a thick
 * wall can still stop it. The ground itself and anything harder than
 * `config.ram.power` are left alone and stop the tank as usual.
 */
export function ramBlocks(
  world: World,
  state: TankState,
  stepSeconds: number,
  removed: RemovedBlock[] = [],
): RemovedBlock[] {
  const r = config.ram;
  const speed = Math.abs(state.speed);
  if (!state.grounded || speed < r.minSpeed) return removed;

  const { height } = config.tank;
  const { halfWidth, halfLength, countX, countZ } = probeGrid();
  const sin = Math.sin(state.yaw);
  const cos = Math.cos(state.yaw);
  const ahead = Math.sign(state.speed) * (speed * stepSeconds + r.reach);
  const x = state.x + sin * ahead;
  const z = state.z + cos * ahead;
  let cost = 0;
  for (let iz = 0; iz < countZ; iz++) {
    const localZ = -halfLength + (2 * halfLength * iz) / (countZ - 1);
    for (let ix = 0; ix < countX; ix++) {
      const localX = -halfWidth + (2 * halfWidth * ix) / (countX - 1);
      const blockX = Math.floor(x + localX * cos + localZ * sin);
      const blockZ = Math.floor(z - localX * sin + localZ * cos);
      const underside = state.y + state.slopeX * localX + state.slopeZ * localZ;
      const top = Math.floor(underside + height - EPSILON);
      for (let blockY = Math.floor(underside + EPSILON); blockY <= top; blockY++) {
        const id = world.getBlock(blockX, blockY, blockZ);
        const block = blocks[id];
        if (!block.obstructs || block.ground || block.hardness > r.power) continue;
        world.setBlock(blockX, blockY, blockZ, Block.Air);
        removed.push({ x: blockX, y: blockY, z: blockZ, block: id });
        cost += block.hardness;
      }
    }
  }
  state.speed -= Math.sign(state.speed) * Math.min(speed, cost * r.speedLoss);
  return removed;
}
