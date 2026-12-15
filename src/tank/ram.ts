import { config } from '../config';
import { Block, blocks } from '../world/blocks';
import type { RemovedBlock } from '../world/explosion';
import type { World } from '../world/world';
import { probeGrid, settle, type HullPlane, type TankState } from './controller';

/** Keeps blocks that only touch the hull's underside or top from counting as in its way. */
const EPSILON = 1e-4;

/** How the hull will lie on the ground it is driving onto; reused between calls. */
const rest: HullPlane = { y: 0, slopeX: 0, slopeZ: 0 };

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

  const { height, maxStep } = config.tank;
  const { halfWidth, halfLength, countX, countZ } = probeGrid();
  const sin = Math.sin(state.yaw);
  const cos = Math.cos(state.yaw);
  const direction = Math.sign(state.speed);
  let cost = 0;
  /** Break what is in the way of a hull lying like this, `ahead` blocks on from where it is now. */
  const smash = (plane: Readonly<HullPlane>, ahead: number): void => {
    const x = state.x + sin * direction * ahead;
    const z = state.z + cos * direction * ahead;
    for (let iz = 0; iz < countZ; iz++) {
      const localZ = -halfLength + (2 * halfLength * iz) / (countZ - 1);
      for (let ix = 0; ix < countX; ix++) {
        const localX = -halfWidth + (2 * halfWidth * ix) / (countX - 1);
        const blockX = Math.floor(x + localX * cos + localZ * sin);
        const blockZ = Math.floor(z - localX * sin + localZ * cos);
        const underside = plane.y + plane.slopeX * localX + plane.slopeZ * localZ;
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
  };
  const step = speed * stepSeconds;
  smash(state, step + r.reach);
  // Rising ground lifts the hull as it goes: break what that brings it up against as well.
  const x = state.x + sin * direction * step;
  const z = state.z + cos * direction * step;
  settle(world, x, z, state.yaw, state, rest);
  if (rest.y >= state.y - maxStep) smash(rest, step);
  state.speed -= direction * Math.min(speed, cost * r.speedLoss);
  return removed;
}
