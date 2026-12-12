# Line Follower PID

[![CI](https://github.com/Ambrouz/line-follower-pid/actions/workflows/ci.yml/badge.svg)](https://github.com/Ambrouz/line-follower-pid/actions/workflows/ci.yml)

**Live:** https://line-follower-pid.ambrouz.workers.dev

A browser simulation of a two-wheel line-following robot. You tune its PID controller live. Pick a built-in track or upload any image with a dark line, even a photo. Then click to place the robot, drag to aim it, and watch the tracking error as you move the K<sub>p</sub>, K<sub>i</sub>, K<sub>d</sub> and speed sliders.

![Robot following the tight-curves track, with PID sliders and the error graph](docs/screenshot.png)

## Using it

- **Tracks:** Oval, Figure eight and Tight curves are built in. **Upload image…** takes any picture where the line is darker than the background. Tick **Show detected line** to see what the threshold picked up.
- **Place the robot:** click anywhere, then drag in the direction it should drive. Either way around the loop works. If you drop it away from the line, it spirals outward until it finds the line.
- **Tune:** the sliders take effect on the next control tick. Things to try: raise K<sub>p</sub> with K<sub>d</sub> = 0 until the robot wobbles, then add K<sub>d</sub> to damp it.
- **Evolve:** let the robot find its own gains. Place it on the line, set the speed, press **Evolve**, then **Apply best** to put the winning gains into the sliders (see below).
- **Keys:** <kbd>Space</kbd> pauses, <kbd>R</kbd> resets to the last placement and clears the PID state, trail and graph.

## How it works

1. **Track from an image.** The image is composited over white, converted to grey and lightly blurred. Then [Otsu's method](https://en.wikipedia.org/wiki/Otsu%27s_method) picks the threshold automatically. Pixels darker than the threshold are the line, so uneven lighting in photos is handled without a fixed cutoff. For uploads, the line width is measured first and the image is rescaled so the line is ~14 px wide (600–4000 px on the longest side), the width the sensor row is built for. Detail in large photos is kept, and nearby parts of the line don't merge under the sensors.
2. **Sensors.** A row of 7 analog sensors sits in front of the axle. Each one reads the fraction of line under a small disc (bilinear sampled, so readings change smoothly). The **error** is the weighted centroid of the readings relative to the centre of the row, from −1 (line far left) to +1 (far right). If no sensor sees enough line, the robot is **lost**.
3. **Lost-line search.** While lost, the PID is paused and the robot turns toward the side where it last saw the line. It makes one tight loop (r = 25 px), which catches a simple overshoot on a curve. Then it opens into an Archimedean spiral with loops 100 px apart. Its radius is `R = √(R0² + spacing·s/π)` for arc length `s`. A fixed turning circle can orbit forever without touching the line; the spiral keeps sweeping new ground until it crosses the line. The PID restarts cleanly once the line is found.
4. **PID.** `u = Kp·e + Ki·∫e dt + Kd·de/dt`, with integral clamping (anti-windup), a low-pass-filtered derivative and no derivative kick after a reset. The output steers: the wheel commands are `base·(1 + u)` and `base·(1 − u)`, so a given error gives the same path curvature at any speed.
5. **Motors and kinematics.** Each wheel follows its command with a first-order lag (τ = 0.2 s). That lag is why too much P oscillates, just like on a real robot. The pose is then advanced with exact differential-drive arc integration: `v = (vL + vR)/2`, `ω = (vL − vR)/L`.
6. **Loop.** Physics and control both run at a fixed 240 Hz, decoupled from the display frame rate.

### Evolving the gains

**Evolve** runs a genetic algorithm on the current track, from the current start pose and at the current speed:

- **Generation 1:** 20 robots with random K<sub>p</sub>, K<sub>i</sub>, K<sub>d</sub> (within the slider ranges) each drive 20 simulated seconds. This runs headless in a Web Worker, so the page stays responsive.
- **Score:** distance driven while on the line, minus an average-error penalty: `score = onLineDistance − meanAbsError · speed · 20 s`. A mean error of 0.1 costs 10 % of a perfect score. A robot that stays lost for more than 1 s is **out for good**: its run ends and it can never be a parent.
- **Next generation:** the best 20 % (of the survivors) carry over unchanged. Every other robot is a child of two random parents from that group: each gain is a random blend of the parents' values plus a little Gaussian noise. This repeats for 30 generations.
- **Display:** each generation is replayed as see-through ghost robots racing from the start (best in orange, eliminated ones in red as they fade out), at 1×, 4×, 10× or skipped. A chart shows the best score per generation (hover for that generation's gains), with a table view. **Apply best** copies the best gains found into the sliders.

The simulation core in [`src/core`](src/core) is pure TypeScript with no DOM or canvas code:

| Module | Responsibility |
| --- | --- |
| `kinematics.ts` | differential-drive arc integration, motor lag |
| `pid.ts` | PID step (pure: state in, state out) |
| `sensors.ts` | sensor geometry, readings, centroid error, lost detection |
| `search.ts` | spiral search radius and the wheel speeds for an arc |
| `track.ts` | greyscale, blur, Otsu threshold, binary mask, line-width estimate and auto-scale |
| `evolve.ts` | genetic search: headless scoring runs, selection, breeding, seeded RNG |
| `sim.ts` | one tick: sensors → PID (or search when lost) → motors → kinematics |

Browser code lives in [`src/ui`](src/ui) (rendering, error graph, controls, image loading, the evolution worker, panel and chart) and [`src/main.ts`](src/main.ts).

## Development

```sh
npm install
npm run dev         # local dev server
npm test            # Vitest: kinematics, PID, sensors (on fake masks), search, track, sim, evolve
npm run typecheck
npm run build       # → dist/
npm run gen:tracks  # regenerate public/tracks/*.png from scripts/gen-tracks.mjs
```

CI ([`.github/workflows/ci.yml`](.github/workflows/ci.yml)) runs the typecheck, tests and build on every push and pull request.

## Deploying

The site is served by Cloudflare Workers as static assets only ([`wrangler.jsonc`](wrangler.jsonc)); there is no Worker script.

```sh
npx wrangler login   # once
npm run deploy       # vite build && wrangler deploy
```
