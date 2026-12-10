# Mizuha's Teacup Cosmos ☆ A Tiny Planet Survey

**水羽の宙の箱庭**

A little side-on planetoid platformer sandbox that shows off the particle system (LiquidFun for
Box2D v3) in [box2d3-wasm](https://github.com/Birch-san/box2d3-wasm): a magical girl hops between a
tomato, an orange and a few hand-made planetoids, each with its own gravity, and plays with water,
honey, sand, jelly characters and an analytic-buoyancy sea.

![the beach](docs/screenshots/beach-wide.jpg)

- **The orange** (hub): stairs up to a lantern arch (pogo-joint stair climbing, hanging lanterns on
  revolute-joint chains), a paint basin where a red and a blue faucet meet and mix
  (`b2_colorMixingParticle`, finite lifetimes), a honey pot (`b2_viscousParticle | b2_tensileParticle`)
  and three springboards to the other planets.
- **The tomato** hangs upside down above the orange. Its gravity is a circle smooth-unioned with a
  capsule along the stalk, so you can walk up the stalk, over its tip and down the other side. The
  stalk tip is a launch point: a normal jump from there (or from the orange right below it) crosses
  into the other planet's field. A see-saw sits on top.
- **The waterfall planet** (centrepiece): one turn of a spiral ramp ending in a cliff, with a
  gravity field that has a radial *and a tangential* (swirl) component. The swirl pushes 11k water
  particles up the gentle ramp all the way round; at the cliff they fall back to the start — forever,
  with no pump and no teleporting — and turn a water wheel (dynamic body on a revolute joint).
- **The beach planet**: an analytic sea (`b2Shape_ApplyBuoyancy`, shader-rendered) around a rocky
  core, with a boat moored to a post by a rope (capsule links on revolute joints), floating crates,
  a beach chair and parasol, a sand dune (`b2_powderParticle`), particle-water surf that washes up
  the beach, and **jelly characters** (elastic, solid particle groups) with faces, outfits and a
  hopping brain; one of them sips a piña colada in the deck chair until disturbed.
- **The dam moon**: a reservoir held back by a kinematic sluice gate. Open it (lever, `E`) and the
  water pours out and wraps around the moon. `R` refills it.

The splashy water, paint, honey, sand and jellies are particles; the sea around the beach planet is
analytic buoyancy. The HUD says so too.

## Controls

| | |
|---|---|
| `A`/`D` or `←`/`→` | walk (swim when in water) |
| `Space` / `W` / `↑` | jump; in water: hop out at the surface, stroke up when under |
| jump on a springboard | launch to another planet; hold jump to fly for a few seconds |
| `S` / `↓` | ground pound in the air (also pulls you back from orbit); dive when swimming |
| hold left mouse | magic: attract water, sand, jellies and light objects to the cursor |
| right mouse / shift + left | repel |
| `F` | conjure a splash of water at the cursor (finite lifetime) |
| `E` | dam lever (when next to it) · `R` refill the dam |
| wheel | zoom |
| `H` | stats (fps, physics ms, particle count, GPU pass timings, JS heap growth) |
| `G` | debug overlay: collision outlines and gravity "up" arrows |

Touch devices get on-screen buttons (walk, jump, ground pound, magic). The top bar has warps to
every area, dam controls and settings (frame-rate cap, physics rate, particle quality, worker
threads, build flavour, camera turn speed, character skin).

URL parameters: `fps` (cap, 0 = display rate), `hz` (physics rate), `quality`
(`low|medium|high|ultra`), `threads` (worker threads, 0 = single threaded), `flavour`
(`auto|deluxe|compat`), `maxSteps`, `dpr` (device pixel ratio cap), `camTurn` (camera rotation speed
multiplier), `skin` (`magical|witch` — the original witch design is kept as an alternate skin),
`stats=1`, `debug=1`, `coi=0` (do not register the isolation service worker).

## Build and run

Requirements: Node.js and a built `box2d3-wasm` checkout next to this repository
(`../box2d3-wasm/box2d3-wasm/build/dist` must contain the `deluxe` and `compat` flavours; see that
repository's README, *Build*). The package is not yet published to npm with particle support, so it
is consumed as a local `file:` dependency:

```json
"dependencies": { "box2d3-wasm": "file:../box2d3-wasm/box2d3-wasm" }
```

```bash
npm install
npm run dev        # http://localhost:5173 (sends COOP/COEP headers: threaded build)
npm run build      # tsc --noEmit (strict) + vite build -> dist/
npm run preview    # serve dist/ with COOP/COEP headers
npm run trace      # re-trace the planet outlines (tools/trace-outline.mjs)
```

`npm run dev` and `npm run build` first run `npm run vendor` (`scripts/copy-box2d.mjs`), which copies
the box2d3-wasm runtime files (`entry-deluxe.mjs`, `entry-compat.mjs`, `deluxe/*`, `compat/*`) from
the package into `public/vendor/box2d3-wasm/` (git-ignored). The game imports them at runtime
(`src/physics/box2d.ts`) instead of letting Vite bundle them: the threaded build starts its pthread
workers with `new Worker(new URL('Box2D.deluxe.mjs', import.meta.url))`, i.e. the module spawns
itself, and serving the files verbatim keeps that self-reference, the `.wasm` sibling and the worker
URL intact in dev and in the static build at any sub-path. TypeScript types still come from the
package (`import type { Box2DModule } from 'box2d3-wasm'`).

### Deploying

`dist/` is fully static with relative paths (`base: './'`), so it can live in any sub-directory.
Serve `.wasm` as `application/wasm` and `.mjs` as `text/javascript`.

Threads (the `deluxe` flavour: WASM SIMD + pthreads) need `SharedArrayBuffer`, which needs the page
to be **cross-origin isolated**:

1. **Preferred: real headers.** Configure the host to send, for the game's pages and files:
   ```
   Cross-Origin-Opener-Policy: same-origin
   Cross-Origin-Embedder-Policy: require-corp
   ```
   (`vite.config.ts` does this for `npm run dev` and `npm run preview`.)
2. **Hosts without header control** (e.g. GitHub Pages): `public/coi-serviceworker.js` is a small
   service worker (the "coi-serviceworker" technique, written for this project). If the page is not
   isolated, `src/main.ts` registers it, waits for it to activate and reloads once; the worker
   re-serves every same-origin response with the two headers (plus
   `Cross-Origin-Resource-Policy: same-origin`), so the page and its pthread workers become isolated.
   It needs a secure context (HTTPS or localhost). If service workers are unavailable or the reload
   still is not isolated, the game falls back to the single-threaded `compat` build (the reason is
   shown in Settings). `?coi=0` disables the worker.

## Performance techniques

**Fixed timestep loop** (`src/loop.ts`): physics advances in fixed steps (default 60 Hz) from an
accumulator of `requestAnimationFrame` timestamps; the render cap (default 60 fps) schedules by
target time, so a 120 Hz display renders every other callback without drift. Accumulated time
within 12% of a whole number of steps is snapped (no 0-step/2-step jitter); catch-up is clamped to
`maxSteps` per frame and the rest is dropped; hidden tabs pause. Particles are not interpolated
(their indices are re-sorted every step); the latest state is rendered. Gravity and all forces are
applied before every step. Simulated with synthetic timestamps: 60 Hz display → 1 step every frame;
120 Hz with a 60 cap → 60 renders/s, 1 step each; 144 Hz with a 60 cap → 60 renders/s alternating
0/1/2 steps (choose a cap that divides the display rate); a 0.5 s hitch → one 3-step frame, the rest
dropped.

**Variable gravity** (`src/physics/gravity.ts`): world gravity is zero. Sources are a flat
`Float64Array`; each is a circle (optionally smooth-unioned with a capsule) with full strength in a
shell above the surface, then a smoothstep fade. Multiple sources combine by dominance
(`w = falloff · exp(-height / 0.6 m)`), so the nearest planet wins and launch points are where two
planets come within a jump of each other. One tight loop per step over the zero-copy
positions / mutable velocities / colours buffers (in place in wasm memory) applies `v += g(p) dt` to every particle, plus the
analytic ocean for particle water and jellies, the surf, drag, the mouse magic, the swimming probe
and the per-jelly moments. About 0.45 ms per step for ~19k particles (single threaded JS, measured
in Chromium on an M3 Pro). Bodies get `F = m g(centre)` per awake dynamic body per step.

**Camera** (`src/camera.ts`): critically damped springs (exact for any dt) for position, zoom and an
*unwrapped* angle: the target up-angle comes from the gravity direction at the character, the
shortest signed difference drives the spring, with a maximum angular speed, so laps never unwind and
weak/ambiguous gravity holds the angle.

**No GC in the frame loop.** Steady-state code allocates nothing of its own:
- no closures, arrays, objects, iterators, destructuring or template strings in the step/render path;
  HUD text is rebuilt at most 4×/s;
- V8 boxes doubles passed as arguments to functions it does not inline, and doubles returned from
  them, so hot APIs take their double arguments from typed-array "registers" (`SpriteBatch.q`,
  `GravityField.at`, `clock`, `Sparkles.a`, …), springs store their state in a `Float64Array`, and
  WebGL uniforms use the `…fv` forms with scratch arrays;
- box2d3-wasm's zero-garbage helpers (its README, *Zero-garbage hot paths*) replace every embind call
  that would allocate (`src/physics/wasmMemory.ts` keeps long-lived `Float64Array`/`Float32Array`/
  `Uint8Array` views over the wasm heap, rebuilt only if `b2Heap_GetPageCount()` changes):
  - forces, impulses, velocities, transforms, the ground ray cast, the ground point velocity, buoyancy,
    jelly hops and particle emission use the `…From` variants: their numbers are written into an
    argument block in wasm memory (`Physics.r`) and the call passes only ids, integers and booleans.
    A double passed as an argument would be a new heap number in code V8 has not optimized, which per
    step code often is not (the `…XY` forms are only garbage free in optimized, inlined code);
  - results come back through the module's scratch block (`…Into`): the ray hit, the point velocity,
    the pogo joint's state and the new pogo joint id (copied into one reused id object with `| 0`);
  - the pogo joint is rebuilt every step with `b2CreatePogoJointFrom` (frames, normal, spring and warm
    starting values from memory; the definition only holds the bodies);
  - body transforms, velocities and awake flags come from a `BodyStateBuffer` holding every non-static
    body: one `UpdateMoved(worldId)` per step (only the bodies in the step's move events), plus
    `UpdateSlot` after moving, enabling or disabling a body by hand;
  - particle buffers are read in place: `b2ParticleSystem_GetBufferOffsets` once after the step and
    after creating particles gives the byte offsets, the gravity pass indexes the heap views with them
    and the renderer uploads with `bufferSubData(target, 0, heapView, offset, length)`;
  - Box2D's profile timers are off (`b2World_EnableProfiling`) while the stats are hidden; the
    physics time is measured with one `performance.now()` around `b2World_Step`. With the stats shown
    the HUD also prints `b2World_GetProfile`;
- the wasm heap is pre-grown at startup (a 96 MB malloc/free) and the particle system is created with
  its final `maxCount`, so nothing grows the heap during play (the stats show the growth count).

Measured with Chromium's sampling heap profiler (including objects already collected) in steady
state: **~0.4–0.5 KB of JS garbage per frame** (four 20–40 s samples after the 14 s warm-up: 418,
419, 516 and, in a run whose code had not settled yet, 1062 B/frame), down from ~3.5–4.1 KB before
the helpers. What is left is mostly the game's own code in V8's baseline tiers (character rendering
and camera updates, jelly events, `Math.random()` results, the effects), plus ~40–85 B/frame of
`performance.now()` numbers that Emscripten's main thread wait reads while it waits for the workers
in the threaded build (not Box2D's profile).

**Threads**: the `deluxe` build runs Box2D (and the particle solver) on a `TaskSystem`; the default
worker count is `min(4, hardwareConcurrency / 2)` (see *Measurements*), switchable in Settings or with
`?threads=`.

**Rendering** (`src/render`): WebGL2. A scene pass (starfield + nebula with parallax that respects
the camera rotation, atmospheres, planet sprites, terrain meshes with procedural texture, bodies,
crisp sand grains with per-grain colour jitter stored in the colour buffer, jelly faces, the analytic
ocean with Gerstner-ish waves, depth tint, foam line and boat ripples) into a texture; particles are
instanced quads uploaded with one `bufferSubData` per attribute straight from the (shared) views and
splatted at reduced resolution into RGBA16F thickness/colour and foam targets; an edge-aware
separable blur; then a composite: surface threshold, normals from the thickness gradient, refraction
of the scene with slight dispersion, Beer–Lambert absorption from the particle colour, caustics,
Fresnel rim and a sun glint fixed in the world, foam/spray from speed and particle weight, jellies
with subsurface glow and a thick rim, vignette; then additive mist and sparkles. Character art is
vector-drawn with Canvas2D into an atlas at load time. DPR is capped (default 2).

## Measurements

Chromium (headless Microsoft Edge, ANGLE/Metal) on an Apple M3 Pro, 1272×716 canvas, quality
`high` (~19.3k particles: 11k in the waterfall loop), 60 Hz physics, 60 fps cap:

| build / workers | `b2World_Step` | CPU (all browser processes) |
|---|---|---|
| deluxe, single-threaded world | 13.8 ms | ~99% |
| deluxe, 1 worker | 14.1 ms | ~101% |
| deluxe, 2 workers | 8.2 ms | ~115% |
| deluxe, 4 workers (default) | 5.1–5.4 ms | ~144% |
| deluxe, 8 workers | 4.6 ms | ~231% |
| compat (no SIMD, no threads) | 14.6 ms | – |

All run at 60 fps. Beyond 4 workers the step barely gets faster while the workers' spin-waiting
during the step costs a lot more CPU, hence the default. With the loop paused (or the tab hidden)
the whole browser sits at 0.2–0.4% CPU: the workers sleep between steps.

- Gravity / particle pass (JS, one loop over all particles): ~0.9–1.1 ms per step.
- GPU, by eliminating passes (render + `readPixels` sync, at the waterfall): whole frame ~1.5 ms at
  1272×716 and ~2.8 ms at 2544×1432; the fluid pipeline (splat + blur + composite) is ~0.3 ms and
  ~1.1 ms of that respectively (composite ~0.6 ms, blur ~0.4 ms at the larger size).
- JS garbage: ~0.4–0.5 KB per frame (heap sampling profiler; ~3.5–4.1 KB before box2d3-wasm's
  zero-garbage helpers), see *No GC* above for the breakdown.
- The perpetual waterfall keeps exactly 11000 particles in its loop over 3+ simulated minutes,
  flowing at ~2.1 m/s and turning the wheel at ~2 rad/s.

## Known limitations

- Crossing the tomato's stalk tip at a run can pop the character off the tip (it is the launch
  point to the orange); walk slowly to go over it and down the other side. Getting from the tomato's
  body onto the stalk needs a hop over a sepal.
- Swimming against the waterfall in its plunge pool is not possible (the current wins); swim with
  it or hop out.
- `b2_moverJoint` is not used (see `src/physics/character.ts`): it clamps its force per world axis,
  which cannot drive "along the tangent, normal free" under rotating gravity; the tangential drive is
  an equivalent force-limited impulse. The pogo joint is Box2D's.
- Buoyancy uses `b2Shape_ApplyBuoyancyWithGravity` with the local field (the world gravity stays
  zero; `b2Shape_ApplyBuoyancy` would use the world gravity).

## Tools

- `tools/trace-outline.mjs` traces each planet image's alpha outline (PNG decode on `node:zlib`,
  marching squares with a transparent pad, Douglas–Peucker at ≤1% of the radius, a circle fit for
  the idealised gravity shape). For the tomato a morphological closing fills the pockets between the
  sepals and the stalk (and a small opening drops hair-thin leaf tips) for the collision outline
  only; the tool checks that the result stays within 1.2 px of the raw alpha edge on the round body.
- `G` / `?debug=1` overlays collision outlines and gravity arrows (screenshots:
  `docs/screenshots/debug-overlay-*.jpg`).
- `Renderer.skip` (bit mask, see `renderer.ts`) disables passes for profiling; `globalThis.game` and
  `globalThis.clock` are exposed for console experiments.

## Layout

```
src/main.ts            boot: isolation, flavour, assets, game
src/game.ts            step/render orchestration, springboards, dam, effects
src/loop.ts            fixed timestep loop
src/camera.ts          camera springs
src/input.ts, hud.ts   input and DOM HUD
src/jellies.ts         jelly characters
src/level/level.ts     the level as data
src/level/build.ts     builds bodies, particles, fields and meshes from it
src/physics/*          box2d loader, world/bodies, gravity fields, particles, character, wasm memory access
src/render/*           renderer passes, batches, shaders, art atlas, character animation, effects
tools/, scripts/       outline tracer, vendor copy
public/                planet images, isolation service worker
```

Assets: `public/assets/tomato.png` and `orange.png` are from
[lunar-survey](https://birchlabs.co.uk/lunar-survey/). Everything else is drawn in code.
