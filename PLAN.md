# Block Breaker Tank — Build Plan for Claude Code

Dec 5, 2026

## The game and how to use this plan

**Block Breaker Tank** is a browser sandbox: you drive a chunky tank through an open world built entirely of blocks and blow it apart. No missions, no fail state. The fun comes from satisfying destruction: craters, crumbling buildings, flying debris and towers that topple when you shoot out their base.

**Core loop:** drive → aim → fire → watch things collapse → find something bigger to destroy.

**Design pillars**

- **Feel first.** Every shot needs a muzzle flash, recoil, camera shake, sound and visible debris. Juice matters more than features.
- **Everything is destructible.** Terrain, buildings, trees and bridges are all blocks. Only the bedrock layer is indestructible.
- **Physics that reads well.** Disconnected structures fall as chunks and shatter on impact. Believable beats realistic.
- **Instant play.** Opens in a browser tab with no install, no login and no backend. One click to start.

**How to hand this to Claude Code**

1. Create an empty folder, start Claude Code in it, and save this doc as `PLAN.md` (export it as Markdown).
2. Paste the kickoff prompt from the last section.
3. Let it build one phase at a time. After each phase, run `npm run dev`, play it, and give feedback before saying "next phase".
4. Tuning numbers in this plan are starting points; ask Claude Code to expose them in a debug panel so you can tweak live.

## Tech stack and architecture

A static TypeScript app on Three.js, with voxels stored in chunks and Rapier for debris physics. It builds to plain files that any static host can serve.

| Concern | Choice | Why |
| --- | --- | --- |
| Language / build | TypeScript + Vite | Fast dev server, hot reload, static build |
| Rendering | Three.js (WebGL2) | Mature, well documented, easy to debug |
| Debris physics | Rapier (`@dimforge/rapier3d-compat`) | Fast WASM rigid bodies for falling chunks and debris |
| Tank movement | Custom arcade controller against voxel data | More predictable and fun than a full vehicle sim |
| Terrain noise | `simplex-noise` + seeded RNG | Reproducible worlds from a seed |
| Audio | Web Audio API, synthesized sounds | No asset pipeline needed; samples can come later |
| Debug UI | `lil-gui` + `stats.js` | Live tuning and FPS readout |
| Tests | Vitest | Unit tests for voxel logic |

**Key architecture decisions**

- **World = chunks of 32³ blocks**, each a `Uint8Array` of block IDs. A `World` class maps world coordinates to chunks. Start with a world 16×16 chunks wide and 2 chunks tall (512×512×64 blocks).
- **Meshing:** per chunk, emit only faces next to air (face culling), using vertex colours per block type with slight per-block colour noise. Add greedy meshing later only if needed. Meshing runs in a Web Worker so explosions never stall a frame.
- **Dirty-chunk queue:** editing a block marks its chunk (and neighbours, when on an edge) dirty. A bounded number of chunks re-mesh each frame.
- **Static world is not in the physics engine.** Projectiles and the tank query the voxel grid directly (DDA raycast and box checks). Only loose debris and falling chunks are Rapier bodies; they collide with the world through a few box colliders generated around them on demand.
- **Fixed timestep** of 60 Hz for game logic and physics, with rendering interpolated.
- **Single game loop** owning systems in order: input → tank → projectiles → explosions → structural check → physics → effects → camera → render.

**Folder layout**

```
src/
  main.ts            // boot, loop
  config.ts          // all tuning numbers in one place
  world/
    blocks.ts        // block types: colour, hardness, debris colour
    chunk.ts         // storage
    world.ts         // get/set block, chunk lookup, dirty queue
    generator.ts     // terrain + structures
    mesher.worker.ts // face-culled mesh building
    raycast.ts       // voxel DDA
    structure.ts     // flood-fill connectivity, detach clusters
  tank/
    tank.ts          // model, state
    controller.ts    // movement, terrain following
    weapons.ts       // weapon definitions + firing
  fx/
    particles.ts  debris.ts  shake.ts  audio.ts
  physics/rapier.ts
  ui/hud.ts  ui/menu.ts
  input/input.ts
tests/
```

## Build phases

Seven phases, each ending in something playable. Phases 0–3 make the minimum fun game; 4–6 make it great. Do not start a phase until the previous one passes its checks.

### Phase 0 — Scaffold

- Vite + TypeScript project, Three.js scene with sky colour, sun light, hemisphere light, fog.
- Fixed-timestep game loop, `stats.js` FPS counter, `lil-gui` panel wired to `config.ts`.
- Vitest set up; ESLint + Prettier.

**Done when:** `npm run dev` shows a lit scene with FPS readout; `npm test` and `npm run build` pass.

### Phase 1 — Voxel world

- Block types: air, grass, dirt, stone, sand, brick, concrete, wood, leaves, glass, metal, bedrock. Each has colour and `hardness` (glass 0.3, brick 1, concrete 2, metal 4, bedrock ∞).
- Chunk storage, `World.getBlock/setBlock`, face-culled mesher in a worker, dirty-chunk queue.
- Generator from a seed: rolling hills (simplex noise), a flat village area, then scattered structures: brick houses with windows, concrete towers 20–40 blocks tall, a long wall, a bridge over a valley, trees, a metal water tower, block pyramids.
- Free-fly debug camera to inspect the world.

**Done when:** the whole world renders at 60 FPS; `setBlock` in the console visibly updates within one frame; same seed gives the same world (unit test).

### Phase 2 — Drivable tank

- Blocky tank model from boxes: hull, two treads, turret, barrel. Low-poly, bright colours.
- Arcade controller: W/S throttle with acceleration, A/D rotate hull. Sample ground height under 4 corners to set height and pitch/roll, smoothed. Can climb 1-block steps; taller walls block it.
- Turret yaws toward the mouse aim point; barrel elevation from mouse within limits.
- Third-person chase camera, mouse orbit, scroll to zoom, smooth follow. Pointer lock on click.
- Track marks or dust puffs while moving.

**Done when:** you can drive across hills and through the village, climb gentle slopes, get blocked by walls, and aiming feels responsive.

### Phase 3 — Shooting and destruction (first fun milestone)

- Main cannon: shell with gravity, voxel DDA collision each step, 1 s reload.
- Explosion: remove blocks in a sphere (radius 3.5). A block survives if `hardness` exceeds remaining power, which falls off with distance. Glass shatters at a larger radius.
- Spawn debris: up to \~40 small cubes per explosion, block-coloured, as Rapier bodies with random outward impulse; fade and despawn after 4–6 s. Global cap of 400 debris.
- Effects: muzzle flash, recoil kick on barrel and hull, explosion flash + smoke puffs, screen shake scaled by distance, synthesized boom.

**Done when:** shooting a house punches satisfying holes, debris flies and settles, and 10 rapid shots stay above 50 FPS.

### Phase 4 — Structural collapse

- After each explosion, flood-fill from affected blocks within a bounded region (e.g. 64³). Any connected cluster that no longer reaches ground or bedrock is detached.
- Detached cluster → removed from the grid and turned into one rigid body (merged mesh + compound box colliders). Small clusters (< 8 blocks) become plain debris.
- On a hard impact, the falling body breaks: it splits into debris and may punch blocks out of whatever it lands on.
- Cap: one cluster of up to \~4,000 blocks; larger ones break into sub-clusters by region.

**Done when:** shooting out a tower's base topples it, the bridge drops when its middle is cut, and nothing floats.

### Phase 5 — Weapons, juice and audio

- Weapon wheel (keys 1–5): cannon, machine gun (fast, small 1-block bites), mortar (high arc, big crater), rocket barrage (6 small rockets), mega bomb (radius 10, long cooldown).
- Ramming: driving into blocks above a speed threshold knocks them loose.
- Particles: dust clouds when structures land, sparks on metal, glass shards, lingering smoke.
- Audio: per-weapon fire sounds, explosions with low-pass by distance, engine hum pitched by speed, rubble crunch on landing.
- Slow-motion toggle (key T) for watching collapses.

**Done when:** each weapon feels distinct and toppling a tower with the mega bomb is the highlight of the session.

### Phase 6 — Game shell and polish

- Start screen with seed input and "Play"; pause menu (Esc) with resume, regenerate world, settings (volume, mouse sensitivity, graphics quality).
- HUD: crosshair, reload ring, selected weapon, "blocks destroyed" counter, best-ever count in `localStorage`.
- Fun stats toasts: "Tower toppled!", "1,000 blocks destroyed".
- Performance pass: profile, add greedy meshing if needed, instanced meshes for debris, low/medium/high quality presets.
- Production build tested in Chrome, Firefox and Safari.

**Done when:** a friend can open the deployed URL and play without instructions.

## Controls, tuning and quality bar

**Controls**

| Input | Action |
| --- | --- |
| W / S | Forward / reverse |
| A / D | Rotate hull |
| Mouse move | Aim turret and barrel |
| Left click | Fire |
| Right click (hold) | Zoom aim |
| 1–5 or scroll | Switch weapon |
| Space | Handbrake / boost (pick one in Phase 2 playtest) |
| T | Slow motion |
| R | Respawn tank on a safe spot |
| Esc | Pause menu |
| F3 | Debug panel |

**Starting tuning values** (all live in `config.ts`, editable in the debug panel)

| Setting | Value |
| --- | --- |
| Block size | 1 world unit |
| Tank size | 4 × 2 × 6 blocks |
| Tank top speed / reverse | 12 / 5 units per second |
| Hull turn rate | 90° per second |
| Turret turn rate | 120° per second |
| Cannon shell speed | 80 units per second, gravity 20 |
| Cannon reload | 1.0 s |
| Cannon explosion radius / power | 3.5 blocks / 3 |
| Mega bomb radius / cooldown | 10 blocks / 8 s |
| Debris lifetime / global cap | 5 s / 400 bodies |
| Camera shake max | 0.6 units, decays in 0.4 s |

**Performance budget** (mid-range laptop, integrated GPU)

- 60 FPS while driving; no frame over 33 ms during a mega-bomb collapse.
- Explosion handling (block edits + structure check) under 4 ms on the main thread; re-meshing happens in the worker.
- Under 300 draw calls; debris drawn with `InstancedMesh`.
- Initial load under 3 s, world generation included.

**Testing**

- Unit tests (Vitest): chunk get/set at boundaries, seeded generation is deterministic, DDA raycast hits the right block, explosion removes the expected set, flood-fill detaches a floating cluster and keeps a grounded one.
- Manual playtest checklist per phase (the "Done when" lines above).
- A `?debug` URL flag that spawns a test scene: a tower, a bridge and a wall next to the tank.

**Rules for Claude Code**

- Keep all tuning numbers in `config.ts`; no magic numbers in systems.
- No external art assets; everything is generated from code.
- Commit at the end of each phase with a short summary.
- If a phase reveals a design problem, stop and explain it rather than silently changing the plan.

## Stretch ideas and kickoff prompt

**Stretch ideas** (only after Phase 6)

- Explosive barrels and gas stations that chain-react.
- TNT and "fuel" block types; wooden blocks that burn and spread fire.
- Destructible-target challenges: "flatten the castle in 60 seconds".
- Infinite world with chunk streaming around the tank.
- Day/night cycle with headlights and glowing explosions.
- Photo mode with free camera and slow motion.
- Local co-op split screen or a second tank on a gamepad.
- Build mode: place blocks, save and share worlds as a URL-encoded seed plus edits.

**Kickoff prompt to paste into Claude Code**

```
Read PLAN.md in this folder. It describes a browser game called Block Breaker Tank:
a tank in a destructible voxel world, built with TypeScript, Vite, Three.js and Rapier.

Work through the plan one phase at a time, starting with Phase 0.
For each phase:
1. Briefly list what you will build.
2. Implement it, following the architecture and folder layout in the plan.
3. Run npm test and npm run build and fix any failures.
4. Check the phase's "Done when" criteria and tell me how to verify them by playing.
5. Commit, then stop and wait for my feedback before the next phase.

Keep all tuning values in src/config.ts and expose them in the lil-gui debug panel.
If something in the plan seems wrong or won't perform, tell me before changing it.
```
