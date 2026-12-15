# Block Breaker Tank

A browser sandbox: one tank, a village made of blocks, and nothing that has to stay standing.
Everything can be shot, rammed or blown up, and what loses its support falls down.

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

The start screen lets you type a seed (the same seed always builds the same world) and choose
between aiming with the mouse and playing on the keyboard alone.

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
| R                   | Put the tank back on its tracks                 |
| T                   | Switch between mouse aim and keyboard aim       |
| Esc or P            | Pause: resume, settings, new world              |

With keyboard aim, the arrow keys turn the turret and raise the gun, and C centres the turret.

The count of destroyed blocks, the best count so far and your settings are kept in the browser.

## Debug tools

Hidden in normal play. They show a frame rate meter, a panel with every tuning value in
[src/config.ts](src/config.ts), and extra actions. Three ways in:

- press F3 at any time;
- tick "Debug tools" in the settings menu, which is remembered;
- add `?debug` to the address (http://localhost:4173/?debug). This also skips the start screen
  and builds a tower, a wall and a bridge in front of the tank to try things out on.

With the debug tools open, F switches to a free-flying camera.

## Development

| Command          | What it does                                                  |
| ---------------- | ------------------------------------------------------------- |
| `npm run dev`    | Development server with live reload, at http://localhost:5173 |
| `npm test`       | Unit tests                                                    |
| `npm run build`  | Type check and production build into `dist/`                  |
| `npm run lint`   | ESLint                                                        |
| `npm run format` | Prettier                                                      |
