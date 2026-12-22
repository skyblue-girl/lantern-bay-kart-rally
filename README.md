# lantern-bay-kart-rally

[![make.fun · best-kart-racer-game-20261222-1600](https://make.fun/badge/best-kart-racer-game-20261222-1600.svg)](https://make.fun/bounty/best-kart-racer-game-20261222-1600?utm_source=github&utm_medium=readme&utm_campaign=best-kart-racer-game-20261222-1600)
[![rank](https://make.fun/badge/best-kart-racer-game-20261222-1600/skyblue-girl/lantern-bay-kart-rally/rank.svg)](https://make.fun/bounty/best-kart-racer-game-20261222-1600/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=best-kart-racer-game-20261222-1600)
[![reward](https://make.fun/badge/best-kart-racer-game-20261222-1600/skyblue-girl/lantern-bay-kart-rally/reward.svg)](https://make.fun/bounty/best-kart-racer-game-20261222-1600?utm_source=github&utm_medium=readme&utm_campaign=best-kart-racer-game-20261222-1600)

![Lantern Bay Kart Rally cover: the title card beside eight karts on the start grid under the Lantern Bay gantry, item crates glowing up the road, palm trees and lanterns around the island circuit](screenshots/1-cover.jpg)

**Lantern Bay Kart Rally** is a complete kart racer on a lantern-lit
island circuit at sunset. Eight karts line up on a painted grid under
the gantry — you start 4th — and race **3 laps** past palm bends,
beach umbrellas, harbour houses and glowing lantern posts, with seven
named rivals (Mika, Juno, Paco, Wren, Sol, Ivy, Bram) who pick their
own lines, brake for bends, dodge ink, spend items and bump you if
you give them the chance. Cross the chequered finish first and the
results table, confetti and fanfare are yours.

Everything is procedural: the island, circuit, karts and scenery are
painted in code on a canvas, and every sound — the engine hum that
follows your speed, countdown beeps, item jingles, the boost whoosh,
the finish fanfare — is synthesised with WebAudio. No image, font or
audio assets, no network requests; `game/index.html` plays offline in
a desktop browser.

## The race

- **Start grid & countdown.** Two staggered columns, numbered slots,
  3-2-1-GO under the lantern gantry. Jump the start and you only
  embarrass yourself — the karts hold until GO.
- **Item crates.** Glowing purple crates sit in rows across the road.
  Drive through one to draw an item (racers further back draw
  stronger comebacks), shown in the item slot at bottom right:
  - 🚀 **Comet Boost** — a burst of flame-tailed speed.
  - 🫧 **Tide Shield** — a bubble that soaks up one ink hit.
  - 🦑 **Ink Slick** — dropped behind you; whoever touches it spins.
- **Laps & position.** A big position readout, `LAP n / 3`, race clock,
  best/last lap times, live standings with gaps, and a minimap with
  every kart and crate — plus name tags over each rival.
- **Driving feel.** Steering that bites with speed, Shift-drifting
  with sparks, grass and sand that bog you down, kart-to-kart bumps,
  camera lookahead and speed zoom, screen shake on contact.
- **Finish.** Lap banners, a final-lap call, confetti, and a full
  8-racer results table with times and gaps. Race again in one click.

## Controls

- **W A S D** / **← ↑ ↓ →** — drive and steer
- **Shift** — drift
- **Space** / **E** / **click** — use your item (or click the item slot)
- **P** / **Esc** — pause · **R** — restart · **M** — mute
- **Enter** — start / race again · mouse buttons for start, pause,
  mute, resume and restart

## Run it

Open `game/index.html` in a desktop browser, or serve the folder:

```sh
node serve.ts            # http://localhost:8080
```

Hand-in (Node 22): `node main.ts` copies `game/` and `screenshots/`
to `/output` (or `$MAKEFUN_OUTPUT_DIR`) and writes `dossier.json`
with the vendored make.fun library in `vendor/makefun-game.ts`.

## Layout

- `game/index.html` — the stage: HUD, standings, minimap, overlays
- `game/game.js` — circuit, physics, rival AI, items, painting, HUD
- `game/audio.js` — synthesised WebAudio engine and effects
- `game/style.css` — HUD panels, title and results cards
- `screenshots/` — 1-cover, 2-race, 3-items, 4-finish (real renders)
- `main.ts`, `vendor/makefun-game.ts`, `serve.ts`, `shots.json`

MIT licensed. An original game: its own island, racers, art and sounds.
