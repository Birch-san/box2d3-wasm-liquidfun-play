# Mizuha's Teacup Cosmos ☆ A Tiny Planet Survey

**水羽の宙の箱庭**

A little side-on planetoid platformer sandbox that shows off the particle system (LiquidFun for
Box2D v3) in [box2d3-wasm](https://github.com/Birch-san/box2d3-wasm): a magical girl hops between a
tomato, an orange and a few hand-made planetoids, each with its own gravity, and plays with water,
honey, sand, jelly characters and an analytic-buoyancy sea.

![the beach](docs/screenshots/beach-wide.jpg)

![Kazehiko blowing the rain sideways](docs/screenshots/kazehiko-blowing-rain-slant.jpg)

![lava, obsidian and steam on the ember planet](docs/screenshots/lava-water-obsidian-steam.jpg)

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
- **The ember planet** (springboard from the orange): a **lava** lake (`b2_viscousParticle |
  b2_tensileParticle`: thick, cohesive, slow) topped up by a vent on a cone beside it, and a spring
  whose stream runs into the lava. Where water touches lava (read from the particle contacts after
  each step) the water boils off in a puff of steam and the lava turns into **obsidian**: its flags
  become `b2_powderParticle`, its colour dark glass, and it gets a lifetime, so the crust crumbles
  away after a while and the vent refills the lake. Water landing on fresh obsidian steams away too.
  A **meteor shower** falls on it all the time: a fixed pool of 12 meteor bodies (never allocated at
  runtime) run a seeded state machine in typed arrays — falling (spawned above the atmosphere with
  inward and sideways speed, so some skim round before landing; white-hot head, long additive trail,
  and a streak across the starfield seen from the other planets) → impact (flash, sparks, a shove for
  particles, bodies and Mizuha, a crater puff) → smouldering (flame yellow → orange → deep red → out
  while the smoke takes over, a glow on the ground) → smoke only, shrinking (the collision circle too)
  → gone → respawn after a short seeded delay. A meteor that lands in lava sinks in a splash of
  sparks and respawns. Mizuha cannot get hurt: lava bounces her out with a singe puff.
- **The seasons planet** (springboard from the orange): spring on one side, autumn on the other
  (ground colours, flowers vs. mushrooms and fallen leaves, two half-atmospheres), and **rain** all
  round from drifting clouds: tensile drops with lifetimes (bounded, steady count) that fall as
  streaks, splash on whatever they hit and pool in the hollows until they drain away. Two tree
  characters (original designs):
  - **Kazehiko** (風彦, "wind lad"), a young plum tree in blossom with leafy brows and a puffy-cheeked
    face that lives in his canopy. He breathes in (cheeks puff, the canopy shakes), **blows** a gust
    one way for a few seconds, rests, **turns round** (his face slides across the canopy) and blows
    the other way. His wind is a cone in front of his mouth that follows the planet's curvature: the
    rain slants and is swept round on that side, leaves and petals blow away, fallen fruit rolls,
    Mizuha leans into it, walks slower against it and is carried if she jumps in it.
  - **Grandpa Momiji** (紅葉爺), an old maple with bushy white brows and a moss moustache, does the
    opposite: he **breathes in** like a vacuum (a sink with a swirl that drags leaves, rain and
    Mizuha towards him; what it catches circles in front of his mouth instead of piling up), holds it
    with bulging cheeks and **sneezes** (a short, strong cone): the leaf piles scatter and his
    chestnuts fly. Between sneezes he snores (Zzz) and amber sap drips from a knot in his trunk into a
    sticky pool (`b2_viscousParticle`) she wades slowly through.
  - **Fruit**: apples on Kazehiko, bouncier chestnuts on Momiji — fixed pools of dynamic bodies that
    hang kinematic and weightless until knocked down (jump up into the canopy, ground-pound near the
    trunk, the tree's own wind or sneeze, or magic), roll downhill, float in puddles, are pushed by
    the wind (`b2Shape_ApplyWindFrom`) and regrow after a while.
  - **Leaves and petals**: a pool of light simulated sprites (local gravity, wind, flutter) that are
    shaken loose, blow round the planet, settle in drifts and are kicked up when she runs through.
- **The boat** on the beach planet can be freed: stand by the mooring post and press `E` (or the ✋
  button) to untie it, or part the rope by force — a sustained magic pull on the boat, a ground pound
  on its seaward end, or sailing off hard while it is still moored. The rope's joint forces are read
  every step (`b2Joint_GetConstraintForceInto`, no garbage) and averaged over ~0.2 s, so a wave or
  Mizuha jumping aboard never snaps it but deliberate effort does; the joint that breaks is destroyed
  and both halves dangle. Aboard, `A`/`D` sail it (an enchanted sail, a modest thrust) along the sea,
  under the sea arch to the far shore of the island and back; it heels gently, rights itself, leaves
  a wake of ripples and beaches softly. *Re-moor boat* in the top bar puts it back.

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
| `E` | use what is in reach (a prompt shows it): dam lever, untie the boat at its mooring post · `R` refill the dam |
| `A`/`D` aboard the boat | sail (jump to get off) |
| wheel | zoom |
| `H` | stats (fps, physics ms, particle count, GPU pass timings, JS heap growth) |
| `G` | debug overlay: collision outlines and gravity "up" arrows |

Touch devices get on-screen buttons (walk, jump, ground pound, magic, and a ✋ "use" button that
appears when something is in reach). The top bar has warps to every area, dam controls, *Re-moor
boat* and settings (frame-rate cap, physics rate, particle quality, worker
threads, build flavour, camera turn speed, character skin).

URL parameters: `fps` (cap, 0 = display rate), `hz` (physics rate), `quality`
(`low|medium|high|ultra`), `threads` (worker threads, 0 = single threaded), `flavour`
(`auto|deluxe|compat`), `maxSteps`, `dpr` (device pixel ratio cap), `camTurn` (camera rotation speed
multiplier), `skin` (`magical|witch` — the original witch design is kept as an alternate skin),
`stats=1`, `debug=1`, `coi=0` (do not register the isolation service worker), `nopause=1` (never
pause the particle systems of regions out of view, for measurements).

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

## Fields

Every particle and dynamic body is pushed by fields evaluated in JS before each step (world gravity
is zero):

| field | where | what |
|---|---|---|
| planet gravity | every planet | a circle (optionally smooth-unioned with a capsule) with full strength in a shell, then a smoothstep fade; several planets combine by dominance |
| swirl | waterfall planet | a tangential component (non-conservative): drives the perpetual waterfall |
| analytic ocean | beach planet | neutral buoyancy for particle water at the sea surface, floating jellies, `b2Shape_ApplyBuoyancyWithGravity` for bodies |
| surf | beach planet | a periodic push towards the beach inside a sector |
| wind cone | Kazehiko, Momiji's sneeze | a cone in front of the mouth (falls off with distance and angle) whose velocity follows the planet's curvature; particles take on its velocity, bodies get `b2Shape_ApplyWindFrom`, Mizuha drifts / leans / is carried |
| sink with swirl | Momiji breathing in | flow towards the mouth plus a swirl, calm right at the mouth |
| magic attractor | the cursor | attract / repel water, sand, jellies, light bodies, hanging fruit, the boat |
| galactic pull | far out | a gentle pull back towards the middle of the cosmos |

With `G` (or `?debug=1`) the overlay also draws the wind cones and the sink while they are active.

## Mizuha's controller

A capsule held up by a Box2D pogo joint rebuilt every step from a ground ray, driven along the local
tangent (see `src/physics/character.ts`). Swimming, wading and walking follow one rule: the **ground
probe wins over wetness** — when the pogo can reach *walkable* ground and her chest is out of the
water she wades (the ground controller, slowed), whatever the wetness says; otherwise she swims once
wet enough (hysteresis on both). While swimming, strokes follow the slope of the sea floor she
touches, push her up along a wall or steep flank in front of her, and at the surface she clambers out
over it (or hops with jump). Jump always works when she stands on any ground (from a steep flank it
also kicks her off it) or swims at the surface. Ground too steep to stand on lets her slide off it.
As a last resort, if she has input but has not moved for a second in a state where the controller
could lack authority, she is nudged along the surface normal (counted; the regression sweeps expect
it to stay at zero or near it).

## Regions and pausing

Each region has its own particle system (the orange and the tomato share the hub's): hub, waterfall,
beach, dam, ember, seasons. Particles of one system only interact with each other (and with every
body). A system whose region is far outside the camera's view for half a second is paused
(`b2ParticleSystem_SetPaused`), and its field pass, contact hooks, uploads and draws are skipped; it
resumes as soon as the region comes near the view. Lifetimes keep ageing while a system is paused, so
the regions with lifetimes cope on resume: the paint faucets and the vent simply refill, and the rain
refills its whole column at once (`onResume`). Mizuha's own region never pauses.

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
- the wasm heap is pre-grown at startup (a 96 MB malloc/free) and every particle system is created
  with its final `maxCount`, so nothing grows the heap during play (the stats show the growth count);
- the new planets keep their state in typed arrays (meteor state machine and trails, tree moods, fruit,
  leaves, streaks, snores) and draw from fixed pools; the wind field is evaluated inline in the
  particle pass; per-step chance draws use an integer generator (a double result of a call that is
  not inlined would be boxed).

Measured with Chromium's sampling heap profiler (including objects already collected), 30 s of
steady state after a 40–60 s warm-up: **~0.75–0.8 KB of JS garbage per frame** from the game (compat
at the hub: 745 B, compat on the seasons planet: 789 B; deluxe at the hub: 781 B), up from
~0.4–0.5 KB before this round's planets (the meteor events, the rain's `Math.random()` jitter and the
fruit's wind calls account for most of the difference). What is left is the game's own code in V8's
baseline tiers (impact puffs, jelly events, `Math.random()` results, the effects).

On top of that, the threaded build's `b2World_Step` produces garbage of its own while the main thread
waits for the workers: Emscripten's wait reads `performance.now()` through JS, a boxed number per
read. It depends on which particle systems run: at the hub (hub, waterfall and beach systems) it
measured ~0.2 KB per frame; with the seasons system also running, ~21 KB; on the seasons planet
(hub, beach, dam, seasons) 12–20 KB, ~0.3 KB with the beach system paused, but still ~11 KB with the
seasons system paused instead. The compat build has none of it. (See the report
of this round for a minimal repro.)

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
`high`, 60 Hz physics, 60 fps cap, 15 s per area after a 7 s warm-up. "Running" counts the particles
of the systems not paused (the region the camera is at and the ones in view of it):

| area | running particles | deluxe, 4 workers: `b2World_Step` (p95) | compat: `b2World_Step` (p95) |
|---|---|---|---|
| orange (hub) | 14.7k | 4.4 ms (4.9) | 8.5 ms (8.9) |
| waterfall | 12.3k | 3.4 ms (4.2) | 7.0 ms (7.2) |
| beach | 6.0k | 3.9 ms (4.5) | 5.8 ms (6.2) |
| dam | 8.6k | 5.7 ms (6.7) | 11.1 ms (12.2) |
| ember planet | 16.0k | 3.7 ms (4.5) | 8.9 ms (9.7) |
| seasons planet | 10.2k | 4.9 ms (5.3) | 7.3 ms (7.7) |
| everything running (`?nopause=1`) | 22.0k | 6.5 ms (6.7) | 14.1 ms (15.1) |

Every row ran at 60 fps (59.1 fps for compat with everything running). The gravity/field pass
(JS, all running systems) took 0.5–1.4 ms per step, the render CPU 0.15–0.25 ms per frame, the GPU timer
queries 4–7 ms per frame for all passes (headless, timer queries), and the wasm heap never grew after the startup reservation.

Older measurements of the original scene (one particle system, ~19.3k particles):

| build / workers | `b2World_Step` | CPU (all browser processes) |
|---|---|---|
| deluxe, single-threaded world | 13.8 ms | ~99% |
| deluxe, 1 worker | 14.1 ms | ~101% |
| deluxe, 2 workers | 8.2 ms | ~115% |
| deluxe, 4 workers (default) | 5.1–5.4 ms | ~144% |
| deluxe, 8 workers | 4.6 ms | ~231% |
| compat (no SIMD, no threads) | 14.6 ms | – |

Beyond 4 workers the step barely gets faster while the workers' spin-waiting during the step costs a
lot more CPU, hence the default. With the loop paused (or the tab hidden) the whole browser sits at
0.2–0.4% CPU: the workers sleep between steps.

- GPU, by eliminating passes (render + `readPixels` sync, at the waterfall): whole frame ~1.5 ms at
  1272×716 and ~2.8 ms at 2544×1432; the fluid pipeline (splat + blur + composite) is ~0.3 ms and
  ~1.1 ms of that respectively (composite ~0.6 ms, blur ~0.4 ms at the larger size).
- JS garbage: see *No GC* above.
- The perpetual waterfall keeps exactly 11000 particles in its loop over 3+ simulated minutes,
  flowing at ~2.1 m/s and turning the wheel at ~2 rad/s.

## Known limitations

- Crossing the tomato's stalk tip at a run can pop the character off the tip (it is the launch
  point to the orange); walk slowly to go over it and down the other side. Getting from the tomato's
  body onto the stalk needs a hop over a sepal.
- Swimming against the waterfall in its plunge pool is not possible (the current wins); swim with
  it or hop out. Swimming upstream along the river is slow; hopping is faster.
- The sea is not a ring: the beach island stands above it, so the boat's voyage is from the mooring
  round the far side, under the sea arch, to the beach and back. The far-side hill became that sea
  arch (its rock is a separate chain high above the water, its legs are scenery) so the boat, with
  Mizuha aboard, can pass under it.
- The see-saw on the tomato: walking into its raised end from below wedges her under the plank
  (going back or jumping from further away works).
- Particles of different regions do not interact (one system per region); water conjured with `F`
  goes into the system of the region under the cursor.
- `b2_moverJoint` is not used (see `src/physics/character.ts`): it clamps its force per world axis,
  which cannot drive "along the tangent, normal free" under rotating gravity; the tangential drive is
  an equivalent force-limited impulse. The pogo joint is Box2D's.
- Buoyancy uses `b2Shape_ApplyBuoyancyWithGravity` with the local field (the world gravity stays
  zero; `b2Shape_ApplyBuoyancy` would use the world gravity).

## box2d3-wasm features used

Particles (LiquidFun for v3): water, tensile, viscous, powder, colour mixing and elastic particles,
solid particle groups, lifetimes with destroy-by-age, several systems in one world,
`b2ParticleSystem_SetPaused`, `b2ParticleSystem_GetBufferOffsets` (positions, velocities, colours,
weights, and after the step the particle contacts and particle–body contacts), `SetParticleFlags`,
`SetParticleLifetime`, `DestroyParticle`, `CreateParticleFrom`, group state and impulses
(`b2ParticleGroup_GetStateInto`, `ApplyLinearImpulseFrom`). Bodies and joints: the pogo joint
(`b2CreatePogoJointFrom`, `b2PogoJoint_GetStateInto`), revolute joints (rope, lanterns, wheel,
see-saw), `b2Joint_GetConstraintForceInto` (the mooring rope's tension), `b2DestroyJoint`,
`b2Body_SetType` (fruit hang kinematic until knocked down), `b2Body_Enable/Disable` (the meteor pool),
`b2Shape_SetCircle` (shrinking meteors), `b2Shape_ApplyBuoyancyWithGravityFrom`,
`b2Shape_ApplyWindFrom`, `b2World_CastRayClosestFrom`, `BodyStateBuffer`, `b2World_EnableProfiling`,
the threaded `TaskSystem`.

## Tools

- `tools/checks/` runs scripted checks in a real browser (headless Chromium-family browser via the
  DevTools protocol; `BROWSER` picks the executable, default Microsoft Edge on macOS). The game's frame
  loop is stopped and fixed steps are run from the script, so the checks are deterministic:
  - `node tools/checks/run.mjs http://localhost:5173/ traps` — on every planet, from every 0.12 rad,
    hold left and right; where she moves less than 1 m, try a jump, the other way and a pound; a
    *trap* is a spot where nothing moves her (add `?planets=ocean` to the URL for the beach planet
    alone: its shoreline, the sea surface, mid water and just above the sea floor, at varied wave
    phases, alternating the two skins). Result this round: 0 traps in 1006 tests, the last-resort
    unstick never fired; the committed version before the fix had 7 traps on the beach planet's hill.
  - `jumps` — standing, left and right jumps from every 0.2 rad of every planet; reports those that
    end on another planet (only the springboards and the tomato's stalk should do that). Result this
    round: none on the beach, dam, waterfall, ember and seasons planets; on the orange and the tomato
    only running jumps towards the tomato's stalk (the launch point) cross over. Mizuha's own gravity
    samples favour the planet she last stood on by 2.6 m (hysteresis), so a jump under the tomato's
    body no longer hands her over.
  - `pads` — every springboard route, both ways.
  - `boat` — mooring rope tension, snapping by each method, untying, a voyage, re-mooring.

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
src/volcano.ts         ember planet: meteor shower state machine, lava, steam, obsidian
src/weather.ts         seasons planet: tree characters, wind and sink fields, rain, fruit, leaves
src/boat.ts            mooring rope tension and snapping, untie, sailing, re-mooring
src/level/level.ts     the level as data
src/level/build.ts     builds bodies, particles, fields and meshes from it
src/level/buildWorlds.ts  the ember and seasons planets' terrain, trees, pools and emitters
src/physics/*          box2d loader, world/bodies, gravity fields, particles, character, wasm memory access
src/render/*           renderer passes, batches, shaders, art atlas, character animation, effects
tools/, scripts/       outline tracer, vendor copy
public/                planet images, isolation service worker
```

Assets: `public/assets/tomato.png` and `orange.png` are from
[lunar-survey](https://birchlabs.co.uk/lunar-survey/). Everything else is drawn in code.
