# Line Follower PID

[![CI](https://github.com/Ambrouz/line-follower-pid/actions/workflows/ci.yml/badge.svg)](https://github.com/Ambrouz/line-follower-pid/actions/workflows/ci.yml)

**Live:** https://line-follower-pid.ambrouz.workers.dev

A browser simulation of a two-wheel line-following robot. You tune its PID controller live. Pick a built-in track or upload any image with a dark line, even a photo. Then click to place the robot, drag to aim it, and watch the tracking error as you move the K<sub>p</sub>, K<sub>i</sub>, K<sub>d</sub> and speed sliders.

![Robot following the tight-curves track, with PID sliders and the error graph](docs/screenshot.png)

## Using it

- **Tracks:** Oval, Figure eight and Tight curves are built in. **Upload image…** takes any picture where the line is darker than the background. Tick **Show detected line** to see what the threshold picked up.
- **Place the robot:** click on the line, then drag in the direction it should drive. Either way around the loop works.
- **Tune:** the sliders take effect on the next control tick. Things to try: raise K<sub>p</sub> with K<sub>d</sub> = 0 until the robot wobbles, then add K<sub>d</sub> to damp it.
- **Keys:** <kbd>Space</kbd> pauses, <kbd>R</kbd> resets to the last placement and clears the PID state, trail and graph.

## How it works

1. **Track from an image.** The image is scaled so its longest side is 900 px, composited over white, converted to grey and lightly blurred. Then [Otsu's method](https://en.wikipedia.org/wiki/Otsu%27s_method) picks the threshold automatically. Pixels darker than the threshold are the line, so uneven lighting in photos is handled without a fixed cutoff.
2. **Sensors.** A row of 7 analog sensors sits in front of the axle. Each one reads the fraction of line under a small disc (bilinear sampled, so readings change smoothly). The **error** is the weighted centroid of the readings relative to the centre of the row, from −1 (line far left) to +1 (far right). If no sensor sees enough line, the robot is **lost**: the error is pinned to ±1 on the side where the line was last seen, so it keeps turning back toward it.
3. **PID.** `u = Kp·e + Ki·∫e dt + Kd·de/dt`, with integral clamping (anti-windup), a low-pass-filtered derivative and no derivative kick after a reset. The output steers: the wheel commands are `base·(1 + u)` and `base·(1 − u)`, so a given error gives the same path curvature at any speed.
4. **Motors and kinematics.** Each wheel follows its command with a first-order lag (τ = 0.2 s). That lag is why too much P oscillates, just like on a real robot. The pose is then advanced with exact differential-drive arc integration: `v = (vL + vR)/2`, `ω = (vL − vR)/L`.
5. **Loop.** Physics and control both run at a fixed 240 Hz, decoupled from the display frame rate.

The simulation core in [`src/core`](src/core) is pure TypeScript with no DOM or canvas code:

| Module | Responsibility |
| --- | --- |
| `kinematics.ts` | differential-drive arc integration, motor lag |
| `pid.ts` | PID step (pure: state in, state out) |
| `sensors.ts` | sensor geometry, readings, centroid error, lost-line logic |
| `track.ts` | greyscale, blur, Otsu threshold, binary mask |
| `sim.ts` | one tick: sensors → PID → motors → kinematics |

Browser code lives in [`src/ui`](src/ui) (rendering, error graph, controls, image loading) and [`src/main.ts`](src/main.ts).

## Development

```sh
npm install
npm run dev         # local dev server
npm test            # Vitest: kinematics, PID, sensors (on fake masks), track, sim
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
