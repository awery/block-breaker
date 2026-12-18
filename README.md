# Block Breaker Tank

A browser sandbox: one tank, a village or a harbour made of blocks, and nothing that has to stay
standing. Everything can be shot, rammed or blown up, and what loses its support falls down.

There are two ways to play, chosen on the start screen: **free play**, the open world with
nothing to do but break it, and **arcade**, a timed fight against other tanks.

Built with TypeScript, Vite, Three.js and Rapier. The design is in [PLAN.md](PLAN.md).

## Play

You need [Node.js](https://nodejs.org) 22.13 or newer. Version 20.19 is enough to play and build,
but not for the tests.

```sh
npm install
npm start
```

`npm start` builds the game and opens it in your browser at http://localhost:4173.
Stop it with Ctrl+C in the terminal. The game runs on your machine only; nothing is uploaded.

The start screen lets you pick a map, type a seed (the same seed always builds the same world on
a map) and choose between aiming with the mouse and playing on the keyboard alone.

## Maps

- **Village**: a cobbled square with a church and a market hall, where the tank starts. Two
  gravel roads cross at it and run to the edges of the map, one of them down into the valley and
  up the far side, and a lane goes round the back of the houses. Along them stand houses with
  gardens, barns, workshops, an inn with a yard behind an archway, and farms inside a wall.
  Around the village: a stretch of old rampart with a gate over the road, towers, hedged fields
  with hay bales or an orchard, avenues along the roads, and woods with a few big trees among
  the usual ones.
- **Harbour**: a paved yard on the sea, between hills. Rows of shipping containers stacked up to
  three high, with aisles between them; hangars with a doorway in one or both ends, to drive into
  and wait in; storage tanks, an office tower, cranes on the quay, and piers with a freighter
  moored to one of them. Containers and the sheet walls of the hangars give way to a tank at
  speed, and containers are hollow.

In the village a tank can drive into the barns (a doorway in one end, or in both), the
workshops, the market hall between its pillars, the church through the foot of its tower, and
the yards of the inn and the farms, and wait there. Stone, which the church, the rampart and the
yard walls are made of, does not give way to a tank; the brick, plaster and timber of the houses
and barns do, at speed. A hedge does not stop a tank at all, but the bots cannot see through it.

The sea is too deep for a tank everywhere but the edge of the beach. A tank that drives off the
quay, or has a pier shot away under it, sits on the bottom: press R to be put back on dry land.
A crater dug below the water fills up.

The map is kept with the other settings. A new world on either map can be built from the pause
menu, and `?map=harbour` or `?map=village` in the address picks one for that visit.

## Controls

Keys are given for a QWERTY keyboard. They go by position, so on AZERTY the driving keys are
Z Q S D, and the game shows the names for your own layout.

| Key                 | Action                                          |
| ------------------- | ----------------------------------------------- |
| W A S D             | Drive and turn                                  |
| Shift               | Boost: ram through walls at speed               |
| Mouse               | Aim                                             |
| Left click or Space | Fire (hold to keep firing)                      |
| Right click         | Hold to zoom the aim                            |
| 1 2 3 4 5           | Cannon, machine gun, mortar, rockets, mega bomb |
| Mouse wheel         | Camera nearer or further                        |
| G                   | Slow motion                                     |
| R                   | Put the tank back on its tracks, on open ground |
| T                   | Switch between mouse aim and keyboard aim       |
| Esc or P            | Pause: resume, settings, new world              |

With keyboard aim, the left and right arrows turn the turret and C centres it. The gun helps
with the rest, so that you can keep driving:

- It sets its own height for whatever it points at. The up and down arrows raise it by hand, to
  reach the top of a tower for instance, until you press C.
- In an arcade round it follows the enemy nearest its line, shown by yellow corners that brighten
  when the gun is on it. It aims at where the enemy is, not where it will be, and it lets go of
  one that stays out of sight.
- A tap on the left or right arrow moves on to the next enemy that way. With none there, the
  arrow turns the turret as long as you hold it.
- C lets go of the enemy as well, and the gun picks up no other until it points straight ahead.
- L switches the help off and on. Off, the four arrows turn the turret and raise the gun and
  nothing moves by itself.

The weapons are shown along the bottom of the screen, each with its key. The one in use is
raised, a dark shutter draws back over a weapon as it reloads, and the gun on the tank's turret
changes with it: a long barrel for the cannon, twin barrels for the machine gun, a short fat tube
for the mortar, a pod of six for the rockets and a wide launcher for the mega bomb.

The count of destroyed blocks, the best count so far and your settings are kept in the browser.

## Arcade mode

A round lasts 2, 3 or 5 minutes against 3, 5 or 7 tanks driven by the computer, at one of three
levels of skill. Everyone fights everyone. When time runs out the tank with the most kills wins;
blocks destroyed settle a tie.

- The fight takes place inside a wide ring of light: the village, the hills around it and the
  near bank of the valley, or the middle of the harbour from the back of the yard to the ends
  of the piers. A tank that stays outside for more than a few seconds takes damage until it
  comes back. The only way out of the valley is the road: a tank down there that cannot get to
  it presses R.
- In the harbour the water is out of bounds as well: a tank in the sea takes damage after the
  same few seconds, until R puts it back on land. The bots keep out of it, and are put back
  themselves if they fall in.
- Every tank has the cannon and the machine gun. The mortar, the rockets and the mega bomb come
  in crates that float under a beam of light: drive onto one to take it. Each holds a few shots,
  and they are lost when the tank is destroyed.
- A destroyed tank comes back after a few seconds somewhere away from the others, and cannot be
  hurt for a moment (it flickers).
- A tank destroyed by another leaves a red heart floating where it stood. The first hurt tank to
  drive over it gets 40 health back; a tank at full health leaves it lying. It blinks and goes
  after 20 seconds. The bots go for one too when they are badly hurt.
- Blasts hurt every tank they reach, the one that fired included.
- When you are hit, the screen glows red on the side the shot came from, and a red arc round the
  middle of the screen points at the tank that fired. The arc stays for a moment and keeps
  pointing there as you turn. Your own blast makes the whole edge of the screen glow.
- On screen: the clock at the top, the scoreboard on the left, who destroyed whom on the right,
  and along the bottom your health, the weapons and your own place. Every other tank has its name
  and a health bar over it. The radar in the corner turns with your view: dots are tanks,
  diamonds are crates in the colour of the weapon inside, and hearts are hearts.
- R gets the tank out of a hole, the valley or the sea, onto open ground inside the ring, at most
  once every few seconds. Slow motion is switched off.

The numbers behind all this (health, damage, how well the bots aim, how many crates) are in the
`arcade` and `bots` sections of [src/config.ts](src/config.ts), and can be changed while playing
in the debug panel.

Every tank, the player's included, is driven through one small description of what its driver
wants ([src/tank/intent.ts](src/tank/intent.ts)). The bots fill it in from
[src/arcade/bot.ts](src/arcade/bot.ts); a player on another machine could fill it in the same way.

## Debug tools

Hidden in normal play. They show a frame rate meter, a panel with every tuning value in
[src/config.ts](src/config.ts), and extra actions. Three ways in:

- press F3 at any time;
- tick "Debug tools" in the settings menu, which is remembered;
- add `?debug` to the address (http://localhost:4173/?debug). This also skips the start screen
  and builds a tower, a wall and a bridge in front of the tank to try things out on. It goes with
  `?map=harbour&debug` too.

The panel's `world` section has the map, and the `village` and `harbour` sections every measure
of each: the width of the roads, how many barns and farms, how big the big trees are, and so on.
Change one and press "Regenerate world". The `render` section's `detail` is how strongly the
surface of the blocks shows (brick courses, planks, roof tiles): 0 is flat colour.

With the debug tools open, F switches to a free-flying camera.

## Development

| Command          | What it does                                                  |
| ---------------- | ------------------------------------------------------------- |
| `npm run dev`    | Development server with live reload, at http://localhost:5173 |
| `npm test`       | Unit tests                                                    |
| `npm run build`  | Type check and production build into `dist/`                  |
| `npm run lint`   | ESLint                                                        |
| `npm run format` | Prettier                                                      |

A map is a class that builds a world from the seed: [src/world/village.ts](src/world/village.ts)
and [src/world/harbour.ts](src/world/harbour.ts), on the tools they share in
[src/world/builder.ts](src/world/builder.ts). A new one is added to `mapNames` in
[src/config.ts](src/config.ts), to [src/world/generator.ts](src/world/generator.ts) and to the
names in [src/ui/menu.ts](src/ui/menu.ts). Water is not made of blocks: a world has a water level
([src/world/world.ts](src/world/world.ts)) and the sea is one sheet drawn at that height.

Everything drawn over the game, the menus included, is HTML styled by
[src/ui/style.css](src/ui/style.css); the pictures of the weapons and the other signs are SVG in
[src/ui/icons.ts](src/ui/icons.ts). The typeface for names and numbers is Russo One (SIL Open
Font License), which comes with `npm install` and is built into the game: nothing is fetched
from the network while playing.
