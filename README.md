# Mizuha's Teacup Cosmos ☆ A Tiny Planet Survey

**水羽の宙の箱庭**

[Play Mizuha's Teacup Cosmos](https://birchlabs.co.uk/mizuha-cosmos/)

A little side-on planetoid platformer sandbox that shows off the particle system (LiquidFun for
Box2D v3) in [box2d3-wasm](https://github.com/Birch-san/box2d3-wasm): a magical girl hops between a
tomato, an orange and a few hand-made planetoids, each with its own gravity, and plays with water,
honey, sand, foam, mud, bubble gum, jelly characters and an analytic-buoyancy sea, to a procedural, musical
soundtrack synthesised in an AudioWorklet.

![the beach](docs/screenshots/beach-wide.jpg)

![Kazehiko blowing the rain sideways](docs/screenshots/kazehiko-blowing-rain-slant.jpg)

![lava, obsidian and steam on the ember planet](docs/screenshots/lava-water-obsidian-steam.jpg)

![bouncing off the trampoline on the bubble-bath planet](docs/screenshots/trampoline-bounce-high.jpg)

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
- **The bubble-bath planet** (springboard from the tomato's crown, which faces away from the orange,
  and back): a tiled planetoid with a sunken **tub** of bath water under a thick layer of **foam**,
  rubber ducks bobbing in it, soap bubbles drifting up and popping (touch them, or pull them with the
  magic), and a golden tap that tops the tub up. The water and the foam are one light particle system
  (`density` 0.5: light to push, the ducks float); the foam is viscous + tensile (cohesive, slow) and
  gets its lightness and its floating from the field pass (a fraction of the gravity, buoyant under the
  bath's still-water line). What is splashed out of the tub is given a lifetime (it pops or soaks
  away, `SetParticleLifetime`) and the tap refills the tub to its starting counts. Beside it, an
  in-ground **trampoline**: a bed of kinematic segments over a pit, driven by a spring-damper model of
  its dip (see *Trampoline* below). Land on it and it gives; hold jump (or press it as you sink) to
  pump each bounce higher, up to ~9 m; steer into the tub to dive into the foam and swim through it.
- **Mud** on the seasons planet: a wallow on the autumn side, past the leaf piles. Heavy, viscous, a
  little cohesive and sticky (`b2_viscousParticle | b2_tensileParticle | b2_adhesiveParticle`, heavier
  gravity and drag in the field pass; the seasons system's `adhesionStrength` is a moderate 45 m/s² per
  touching particle, so it clings to her boots and splats onto the trees' trunks and the fruit but peels
  off again rather than gluing), brown with grit and a wet sheen; it slows Mizuha (walk and jump),
  splats when she lands or pounds into it, can be pushed around and pulled with the magic, and the
  rain that pools on it turns muddy.
- **The gum planet** (springboard from the tomato's east side, and back): a peppermint-swirl candy
  planetoid with two bubble-gum puddles, gum blobs that cling under a wafer ledge on a candy-cane post,
  and a gumball machine. Gum is `b2_gumParticle | b2_adhesiveParticle`: touching gum bonds with plastic
  springs that stretch, thin and snap, and re-form wherever gum touches gum (dripped blobs fuse into the
  puddles and with each other), and it sticks to the shapes it touches with a bounded force (the gum
  system's `adhesionStrength`, 230). Walking through a puddle the gum sticks to her boots and pulls
  strings out of it and slows her (her walk and jump always out-pull the adhesion: the traps sweep
  stays at 0). Blobs are thrown up at the ledge's underside (a blob only sticks when it arrives), hang,
  grow as more is fed into them, and drip off in strings. The wand grabs a handful of gum (a stiff
  spring to its tip, not the usual attractor, which would gather the whole puddle into a ball) and
  stretches it until it snaps. The machine shoots jawbreakers (bouncy dynamic balls) that bounce off
  the candy and stick in the gum. The bonds are drawn as thin strands over the fluid pass (the
  `gumBonds` slot of `b2ParticleSystem_GetBufferOffsets`, read in place), and they creak (a PWM tone
  bending up with the stretch) and pop when they snap. Stray gum (dripped, carried off on her boots or
  a jawbreaker) gets a lifetime and wears off; the ledge is refilled.
- **The boat** on the beach planet can be freed: stand by the mooring post and press `E` (or the ✋
  button) to untie it, or part the rope by force — a sustained magic pull on the boat, a ground pound
  on its seaward end, or sailing off hard while it is still moored. The rope's joint forces are read
  every step (`b2Joint_GetConstraintForceInto`, no garbage) and averaged over ~0.2 s, so a wave or
  Mizuha jumping aboard never snaps it but deliberate effort does; the joint that breaks is destroyed
  and both halves dangle. Aboard, `A`/`D` sail it (an enchanted sail, a modest thrust) along the sea,
  under the sea arch to the far shore of the island and back; it heels gently, rights itself, leaves
  a wake of ripples and beaches softly. *Re-moor boat* in the top bar puts it back.
- **The materials showcase**: three planets in the far west (springboard from the seasons planet's west
  side), ten more materials, each its own particle recipe (see *Materials showcase* below):
  - **The alchemist's lab** ⚗️: a tub full of gold nuggets under a frosted glass dome, a crucible of
    **liquid gold** upright on a burner beside it, and a cold tap. Tip the crucible (E, or *Tip crucible*)
    and it pours a ladleful into the tub and rights itself: hot gold melts the top of the heap it lands on into a
    molten pool that sets, as it cools, into a solid lump of cast gold (and melts again under the next pour). Turn the tap on (E at it, or *Tap*) and the tub fills with water;
    gold poured then freezes into nuggets where it meets the water, which flashes into **steam** that
    rises into the dome,
    condenses and drips back (a water cycle); a bog bubbles **methane** that a torch (lit with the wand)
    or the burner sets alight, the fire running through the cloud; a dish of **mercury** that beads,
    merges and splits, with steel bolts floating on it, and a density column of mercury, water and
    **oil**.
  - **The toy atelier** 🎨: three vats of thick **paint** on stands (red, yellow, blue: they mix where they
    meet; E at a vat picks its colour and the wand's water spell sprays it here), a splat canvas, a pen of
    **rubber** balls and blocks she bounces off, and a **spring** hammock beside an elastic bridge.
  - **The frost peak** 🏔️: a **gravel** scree on a mountain's flank that holds until shoved and then
    avalanches (a rockfall tops it up), and **snow** that falls from clouds, gusts in the mountain wind,
    takes her footprints, slows her a little and packs into snowballs under the pull spell.
- **The eastern geography** (x 65..122; see *The eastern geography* below): directional and
  variable gravity. **The tunnel planet** (🚇) has a shaft right through it and a ball of water
  floating at its core: inside it gravity grows linearly from the centre, a gravity train. **The
  well planet** (🪣) is an L-shaped block with flat faces, uniform gravity on each, and a flooded tube
  bent through 90 degrees inside it: dive 11 m down the well, swim into the corridor and float up and
  out of the far end, in `b2_staticPressureParticle` water beside a plain column that compresses. A
  long **rope bridge** joins the two, with its own "down" across it; it sways, gives under her and
  snaps under a few pounds (*Re-tie bridge*). **Soft play** (🧸): a pit of foam cubes under an 8 m
  climbing frame, in a column of gravity that does not fade and bends jumps off the top into the pit.
  **Rainbows**: a 42 degree bow opposite the sun wherever there is rain or spray.

The splashy water, paint, honey, sand, foam, mud, gum, jellies and the showcase's ten materials are
particles; the sea around the beach planet is analytic buoyancy. The HUD says so too.

![liquid gold poured into the quench basin under the cold dome](docs/screenshots/lab-gold-pour.jpg)

![the density column: mercury, water and oil](docs/screenshots/lab-density-column.jpg)

![methane from the bog catching fire at the torch](docs/screenshots/lab-methane-ignites.jpg)

![thick paint mixing on the splat canvas](docs/screenshots/atelier-paint-mixing.jpg)

![snow on the frost peak, with her footprints](docs/screenshots/peak-snow-footprints.jpg)

![swimming in the foam with the rubber ducks](docs/screenshots/swimming-in-foam-ducks.jpg)

![the mud wallow](docs/screenshots/mud-splat.jpg)

![stretching gum with the wand](docs/screenshots/gum-wand-stretch.jpg)

![gum blobs under the wafer ledge](docs/screenshots/gum-blobs-dripping.jpg)

## Controls

| | |
|---|---|
| `A`/`D` or `←`/`→` | walk (swim when in water) |
| `Space` / `W` / `↑` | jump; in water: hop out at the surface, stroke up when under |
| jump on a springboard | launch to another planet; hold jump to fly for a few seconds |
| `S` / `↓` | ground pound in the air (also pulls you back from orbit); dive when swimming (hold it in the deep well) |
| hold left mouse | magic: attract water, sand, jellies and light objects to the cursor |
| right mouse / shift + left | repel |
| `F` | conjure a splash of water at the cursor (finite lifetime); hold it for a stream |
| `E` | use what is in reach (a prompt shows it): dam lever, untie the boat at its mooring post, tip the lab's crucible, turn its tap on or off, light or put out its torch, pick an atelier vat's paint colour, re-tie the broken rope bridge at either post · `R` refill the dam |
| cast at the lab's torch | lights it (the water spell puts it out) |
| water spell on the atelier | sprays the picked paint colour instead of water (a smaller spray) |
| hold pull on the snow | gathers it; once enough is packed under the cursor it becomes a snowball (pull carries it, push throws it) |
| in the tunnel planet's water ball | jump: a stroke along the way you are moving (pump it like a swing to get out of either end) |
| `A`/`D` aboard the boat | sail (jump to get off) |
| wheel | zoom |
| `H` | stats (fps, what limits it, input latency, CPU per frame, GPU busy, render scale, audio latency, physics ms, particle count, GPU pass timings, JS heap growth); also the *Stats* button, and *Show stats* in the threads dialog |
| `G` | debug overlay: collision outlines and gravity "up" arrows |
| `M` | sound on / off (also the 🔊 button in the top bar) |
| on the trampoline | land on it, hold jump (or press it as you sink in) to bounce higher each time |

Touch devices get on-screen buttons: walk (◀ ▶) bottom left, jump (⤒) in the bottom right corner with
ground pound (⤓) beside it, a ✋ "use" button above jump that appears when something is in reach, and
the **wand selector** above the walk buttons, one segmented control that sets what dragging a finger
on the canvas does: **pull** (🧲, attract water, sand, jellies and light objects to the finger) and
**push** (💨, repel them) are the two halves of one pill, being opposites, and **water** (💧) is a
segment of its own: a splash at the finger, then a stream while the finger is held, 140 particles a
second into the region under it, stopping while that region's conjured water (an estimate that decays
with its 10–16 s lifetime) is over 1100 particles, so it cannot flood a system or crowd out its own
emitters. The selected mode is lit. (Desktop keeps the mouse buttons; `F` held streams water at the
pointer the same way.) The "E / ✋ …" prompt that appears near the lever or the mooring post can also
be clicked or tapped.

**Size.** The buttons have fixed sizes in CSS pixels: mobile browsers make a CSS pixel about 1/160
inch (an Android dp, an iOS point), so a fixed size is about the same physical size on every phone
(CSS `mm` would not be: it is a 96 dpi reference unit). Walk and jump are 96 px (~15 mm, a thumb pad),
use and the spell segments 78 px; *Settings → Touch button size* (saved, also `?touchsize=`) picks small
(80 / 64 px) or large (112 / 90 px). **Ground pound** is drawn as a smaller circle than jump (it is the
secondary action), but its hit area is as big as jump's and centred on the same line. In **portrait**
four buttons share the bottom row (walk ◀ ▶, ground pound, jump), so there the sizes are capped to fit
the screen width (about 67 px on a 375 px wide phone, 81 px at 430 px); landscape gets the full size.
The spell selector has a "spell:" label above it. The key-binding help text is hidden on touch-only
devices (no keyboard).

**Edges.** The buttons keep clear of the screen edges on purpose: **iOS holds back a touch that starts
near an edge** for a few hundred milliseconds while it decides whether a system gesture is starting
(the home indicator's swipe along the bottom edge, in landscape especially, and Safari's back / forward
swipe from the left and right edges). A web page cannot opt out (native apps can, with
`preferredScreenEdgesDeferringSystemGestures`), so a button hugging the bottom corner feels ~0.5 s
late. They sit at least 40 px from the bottom (48 px in landscape on phones) and 30 px from the sides
(44 px in landscape). (`env(safe-area-inset-*)` is 0 here, because the viewport is not
`viewport-fit=cover`, so the margins do not rely on it.) The buttons act on `pointerdown`, and a jump
is taken by the very next physics step. The stats overlay (the *Stats* button in the top bar, or
*Show stats* at the bottom of the dialog the **threads** button opens) shows touch latency on its own
line (`touch→frame`), so a tester on a phone can report it.

The top bar has a speaker button (sound on / off), the **threads** button, **🧭 Quick travel** (a
dialog of big buttons, one per planet, with an emoji each; the nearest planet is outlined), the
context buttons (*Open/close dam* and *Refill dam* only while the dam planet is the nearest planet,
*Re-moor boat* only while the beach planet is, *Re-tie bridge* while the tunnel or the well planet is; *Tip crucible*, *Tap: on/off* and *Reset lab* on the lab, *🎨 Paint: red/yellow/blue* (the
colour the water spell sprays) and *Reset toys & paint* on the atelier, *Reset snow & scree* on the frost
peak), *Reset all*, *Stats* and settings (frame-rate cap, physics rate, particle quality, worker
threads, build flavour, camera turn speed, character skin, resolution (adaptive or fixed), the GPU
frame-queue guard, volume; the sound's state, key and tuning
are shown there too).

URL parameters: `fps` (cap, 0 = display rate), `hz` (physics rate), `quality`
(`low|medium|high|ultra`), `threads` (worker threads, 0 = single threaded), `flavour`
(`auto|deluxe|compat`), `maxSteps`, `dpr` (a number fixes the device pixel ratio cap and turns the
adaptive render scale off; `auto` turns it on), `gpuguard` (`1` one frame in flight, the default; `2`
strict; `0` off), `touchsize` (`small|medium|large`), `camTurn` (camera rotation speed
multiplier), `skin` (`magical|witch` — the original witch design is kept as an alternate skin),
`stats=1`, `debug=1`, `coi=0` (no cross-origin isolation: single threaded), `coi=1` (threads even on iPhone/iPad), `nopause=1` (never
pause the particle systems of regions out of view, for measurements), `mute=1`, `volume` (0..1).
Debug only: `gpuload=N` (draw the composite pass N more times, blended so a tile-based GPU cannot
skip them: an artificially slow GPU), `gpusync=fence` (the guard's GPU marker as a fence instead of a
reusable occlusion query).

## Build and run

Requirements: Node.js. Box2D comes from npm as
[liquidfun3-wasm](https://www.npmjs.com/package/liquidfun3-wasm) (box2d3-wasm plus the particle
system), so no Emscripten toolchain or other checkout is needed:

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
package (`import type { Box2DModule } from 'liquidfun3-wasm'`).

### Developing against a local box2d3-wasm build

To try unreleased Box2D or particle changes, build the `liquidfun` branch of
[box2d3-wasm](https://github.com/Birch-san/box2d3-wasm) (its README, *Build*) in a sibling checkout
(`../box2d3-wasm`), then either:

- **runtime only** (quickest; types still come from the npm package):
  ```bash
  npm run vendor:local                         # copies ../box2d3-wasm/box2d3-wasm/build/dist
  BOX2D_PACKAGE_DIR=/path/to/box2d3-wasm/box2d3-wasm npm run vendor   # any other location
  npx vite                                     # not `npm run dev`: its predev step re-vendors from npm
  ```
- **runtime and types** (when the API changed): install the local package over the npm one without
  touching `package.json` or the lock file, then use the scripts as usual:
  ```bash
  npm install --no-save ../box2d3-wasm/box2d3-wasm   # node_modules/liquidfun3-wasm -> local build
  npm run dev
  npm ci                                             # back to the published package
  ```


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
3. **Apache**: `public/.htaccess` (copied into `dist/`) sends the headers, except to iPhone/iPad and
   to `?coi=0`. It removes them for those even if a parent folder's `.htaccess` sets them.

**iPhone and iPad run single threaded by default.** There, Safari has been seen to get stuck after the
threaded build ran: every page of the site (even static ones) loaded blank, in normal and private
tabs, until Safari was force-quit. So on iOS the game picks the `compat` build, registers no service
worker (and removes one left by an earlier visit), and `.htaccess` sends no isolation headers.
`?coi=1` opts back in at the player's own risk: the server (also for requests whose Referer carries
`?coi=1`, so the worker scripts are isolated too), the service worker and the game all honour it.
The **threads** button in the top bar shows whether threading is on and opens a dialog explaining
why, with a link to try threads (or to turn them off again).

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
| galactic pull | far out | a gentle pull back towards the middle of the cosmos (beyond 135 m) |
| boxes | well planet | a source made of two rounded boxes, smooth-unioned: flat faces with uniform gravity, turning round the corners |
| zones | eastern geography | local fields that override the planets' blend inside a region, with a soft edge (`src/physics/zones.ts`): a **strip** across the rope bridge (down relative to the bridge), the **linear** inside of the tunnel planet (a gravity train), a **bend** in the well planet's tube (the gradient of a smooth max of two axes: both arms rise from the elbow), a **column** over soft play (no fade up to 22 m, a lens towards the pit above the tower) |

| foam | bubble-bath planet | a fraction of the gravity and air drag (light, fluffy); under the tub's still-water line it rises instead, so it floats on the bath water |
| mud | seasons planet | a little more than the gravity, and drag (heavy, sluggish); the wind barely moves it |
| gum | gum planet | 1.7 times the gravity (what hangs sags and drips against its bonds); the wand grabs it with a stiff spring within 0.5 m of its tip |
| material tables | the showcase planets | per material (`MAT_GRAVITY`, `MAT_DRAG`, `MAT_REST` in `materials.ts`): a gravity scale (an effective density inside one system: oil 0.55, water 1, liquid gold 1.7, mercury 2, steam -0.25, methane -0.1, flames -0.9), air drag, and a rest speed under which settled grains (weight > 0.4) are held by a strong drag: static friction, so a scree keeps its slope and snow keeps its footprints until shoved |
| mountain wind | frost peak | a fifth wind cone, from just east of the summit down the west flank, gusting for a few seconds every 7–12 s: loose and falling snow drifts into the hollow at the foot; she leans into it |
| galactic pull | far out | now fades out under any planet's field (`1 - falloff`): the showcase planets lie 80–100 m from the middle, inside the pull's start |

With `G` (or `?debug=1`) the overlay also draws the wind cones and the sink while they are active, the
trampoline's rest line and its current dip, the tub's still-water line and the mud wallow's brim.

## Materials showcase

Three planets in the far west (x < -65, beyond the older planets' field fade distances): **the
alchemist's lab** at (-80, -45), **the toy atelier** at (-85, 0) and **the frost peak** at (-80, 45),
reached by springboard: seasons ↔ lab ↔ atelier ↔ frost peak (all six routes land; quick travel too).
Three planets rather than one or two: the ten materials need room (each apparatus needs 6–10 m of
surface to read, and a planet's circumference is ~60 m less its springboards), the per-system
strengths pull in different directions (gold wants a strong viscosity, mercury a surface tension that
would make everything else bead, rubber and springs their own elastic and spring strengths, gravel and
snow larger grains), and a region pauses as a whole, so a planet in view only runs its own few thousand
particles. The themes group what interacts: heat, water and gases in the lab (gold boils water to
steam, fire lights methane), toys in the atelier, cold and grit on the mountain.

The library has one density and one set of strengths per particle system; the flags are per particle.
So each material is a set of flags, a system chosen for its strengths, a gravity scale and drag in the
field pass (`MAT_GRAVITY`, `MAT_DRAG`, `MAT_REST`), a material code in the colour's alpha byte (how it is
drawn), and a little behaviour code (`src/lab.ts`, `src/atelier.ts`, `src/peak.ts`):

| material | flags | system (strengths) | field pass | behaviour, look |
|---|---|---|---|---|
| **gravel** | powder | `peak`: radius 0.075 (larger grains than the 0.06 elsewhere), powder 0.5 | 1.3× gravity; held at rest below 0.75 m/s | a scree that holds its slope until her feet, a pound or the wand shove it, then avalanches (crunching, the sound follows the sliding grains); off-scree gravel wears away (a lifetime) and a rockfall at the top tops the scree up. Drawn as crisp angular stones (facets from each grain's colour jitter, a dark edge) |
| **snow** | powder | `peak` | settled 0.6×, flakes 0.3× gravity with drag; held at rest below 0.45 m/s | falls from clouds (lifetimes), flakes join the snow when they land; her boots press it down and aside every step (footprints), it slows her (`Witch.snow`) and covers her boots (she sinks in); the mountain wind drifts it. Settled snow is opaque matter in the fluid pass, shaded matte white with blue shade and twinkling glints; flakes are crisp puffs |
| snowballs | elastic, solid group | `peak` | (jelly code: the wand's pull is capped as for jellies) | the pull gathers snow under the cursor; 42+ grains for ~0.5 s become a snowball (the grains are destroyed, an elastic solid group created in their place), carried by the pull, thrown by the push; a hard stop bursts it back into flakes |
| **mercury** | tensile | `mercury` (its own system): surface tension 0.6, density 3 | 2× gravity | beads, splits into mirror blobs when pulled and released, merges again; sinks through water; the steel bolts float on it (lighter than the system's density). Drawn in the jelly target and shaded as a mirror: the scene behind as its reflection, a sky-and-floor gradient from the surface normal, hard highlights |
| **liquid gold** | viscous, tensile | `lab`: viscosity 0.9, surface tension 0.3 | 1.7× gravity, a little drag | poured from the crucible when she tips it (E or the HUD button: the pot is a shapeless kinematic body that swings over, pours ~90 particles and rights itself); where it touches water (the step's particle contacts, the lava → obsidian pattern) it freezes into a **nugget** (powder) and the water flashes into steam; elsewhere it cools in the air (its heat kept in the colour's blue byte) and sets into **cast gold**: `b2_gumParticle`, bonded to the set gold it touches (the lab system's gum is stiff and elastic: strength 0.5, no plasticity, breaks at 1.8× stretch), so a pour sets as one solid lump, kept in the lava range with a lower red byte so the composite shades it as polished cold metal; the hottest gold melts the nuggets or cast gold it lands on (the heat shared). The tub starts full of nuggets and keeps them; gold outside it gets a lifetime; a pour is paid for from the bottom of the tub (while more than the fill is kept, the lowest grains go, from a height histogram, so a lump on top stays); while there is less than the fill, nuggets drop back in from a spout under the dome. Drawn in the lava range: emissive, its colour turns the composite's lava into flowing molten gold; nuggets are crisp metallic grains with glints. Molten gold bounces her out like lava |
| **oil** | viscous | `mercury` (the density column) | 0.55× gravity, drag | floats on the water as a layer (the pressure that holds water up lifts the lighter oil through it); opaque matter, shaded nearly black and glossy with a thin-film rainbow sheen from its thickness, slope and a slow noise |
| **methane** | none (water) | `lab` | -0.1× gravity, drag, a lifetime | bubbles from the bog's floor (bubble sprites under the water), rises through it, bloops at the surface, then drifts in a slow divergence-free swirl (velocities written in place), mostly invisible: a faint breathing shimmer. Within reach of a flame (the burner, the lit torch, molten gold) it becomes flame (a 1 s lifetime, rising fast) and the fire spreads to methane near the flames: a whoosh. (The library's `b2_repulsiveParticle` only pushes apart particles of *different groups*, so it does nothing for loose gas particles: the spreading is the swirl.) |
| **paint** | viscous, colour mixing, adhesive | `atelier`: viscosity 0.5, adhesion 25, colour mixing 0.12 | — | three vats on stands (she walks under them), spouts top them up; the water spell sprays the picked colour here (`Particles.burstStyle`, at 0.4× the size), it sticks to the canvas, the pen and her boots and creeps off; colours mix where they meet. Paint out of the vats gets a lifetime (found from the expiration-time buffer, so it is only set once). Opaque matter, shaded as wet glossy paint |
| **rubber** | elastic, solid group | `atelier`: elastic 0.7 | — | balls and blocks squash and spring back and push each other apart; she bounces off them (rubber particles under her feet while she comes down: back up at 0.75 of her speed, so the bounces die down; jump works on a toy), they boing when they stop short. Jelly target, shaded opaque and glossy, bigger splats for a smooth surface |
| **steam** | water | `lab` | -0.25× gravity, strong drag, a lifetime | from water quenched by gold; rises into the cold glass dome over the basin, where it condenses (back to water | tensile, no lifetime) and drips into the basin: a water cycle; a cold tap keeps the basin's level. Drawn as soft mist puffs |
| **springs** | spring (pairs), ends wall | `atelier`: spring 0.5 | — | a hammock whose spring pairs only join neighbours closer than a diameter (a square lattice without diagonals): it shears, sags and swings like a net; beside it an elastic bridge (triads) of the same span stays straight. The pairs are drawn as copper wires (the `pairs` buffer, read in place), brighter where stretched; a plucked hammock twangs |

Not every material needs its own system: the lab's gold, steam, bog water and methane share one, so gold
can boil the basin's water and the burner can light the bog's gas; mercury has its own because its
surface tension would make every other liquid bead. Oil and water are in the mercury system so the column
shows all three layers (particles of different systems do not interact). The showcase planets' look
comes from region uniforms in the composite (`u_lab`, `u_atelier`, `u_peak`): the same opaque matter is
oil in the lab, paint in the atelier and snow on the peak; the same soft bodies are mercury, rubber or
snowballs. Snowballs reuse the last, unused jelly material code.

![mercury split into beads by the wand; the steel bolts float on it](docs/screenshots/lab-mercury-beads.jpg)

![rubber toys: she bounces off them](docs/screenshots/atelier-rubber-bounce.jpg)

![the spring hammock and the elastic bridge](docs/screenshots/atelier-spring-and-elastic.jpg)

![a snowball packed with the pull spell](docs/screenshots/peak-snowball.jpg)

![a ground pound sets the scree sliding](docs/screenshots/peak-scree-avalanche.jpg)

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


**Turning round** works like a classic platformer's skid. Pressing against her motion on the ground
while she moves faster than 3.2 m/s puts her in a skid: she keeps facing the old way, leans back
against her motion with her front foot planted ahead and her arms thrown back, her hair, skirt, ribbon
and cape swing forward, puffs of dust (coloured by the ground; spray in water) kick up from her feet
and a short scrape plays (its colour from the ground too). The skid brakes at 70 m/s² (walking and
running use 60), and when her speed the old way drops below 0.6 m/s her facing snaps round in one
frame and she walks on; slower than 3.2 m/s she turns at once. In the air she turns at once as well:
air control is weak, so her facing shows where the input steers rather than where she drifts, and a
skid in the air would read as a delay. The old turn (the sprite squashed through zero width over
~0.2 s, Paper Mario style) is gone. Measured (`node tools/checks/run.mjs <url> turn`, flat ground,
from full speed, 6.5 m/s): the skid pose shows for 100 ms (6 frames), her facing turns at 117 ms, she
reaches walking speed (3 m/s) the new way at 150 ms (167 ms before) and 90% of full speed at 200 ms
(217 ms before); from a slow walk (1.5 m/s) she turns in the first step and walks at 67 ms. Both skins
share the rig, so both have the pose.
## Trampoline

The bed is a row of 12 kinematic segments over a pit (the pit is in the collision outline; the
planet's "walkable" surface used for warps and the checks has the bed over it). A one-dimensional
spring-damper model gives its dip `d` under the point where Mizuha stands; the bed's shape is a soft V
between the two ends with its tip under her, and every step each segment gets the velocity (linear and
angular) that brings it onto that shape by the end of the step, so she stands on it with the ordinary
ground ray and pogo joint, walks along it, and the ground velocity under her (and so her jump) is
right. Landing hands her downward speed (from the step before the pogo caught her) to the bed; loaded,
it is a stiff, lightly damped oscillator with her weight on it; on the way back up, past its rest
point, she is launched straight up with the bed's speed (an absolute launch speed, `Witch.launchUp`).
Holding jump, or pressing it while the bed is loaded, pumps the bounce: +3.6 m/s each time, capped at
15.5 m/s so the highest bounce (~9.6 m) stays inside the planet's full-strength gravity shell (11 m);
unpumped, the bounces die down and she ends up standing on it. A jump off a calm bed is a normal jump
(and kicks the bed a little). Unloaded, the bed is stiffer and well damped: a short wobble back flat.
The segments push the foam, the water and the ducks like any body.

![the bed dips under her](docs/screenshots/trampoline-bed-dip.jpg)

A particle membrane (spring particles anchored by wall particles) was considered and is the better
showcase in principle, but the ground ray cast and the pogo joint only see shapes, and a fall at
10–15 m/s moves 0.2 m per step, more than a membrane a few particles thick: she would sink through it
or never "stand" on it. The kinematic bed is reliable and repeatable.

## The eastern geography: directional and variable gravity

East of the waterfall and the gum planet (x 65..122) four places show gravity that is not just "towards
the middle of a ball". Their data is `src/level/east.ts`, their construction `src/level/buildEast.ts`,
their behaviour `src/east.ts` (bridge, gravity train, well, soft play, rainbows) and the fields
`src/physics/zones.ts`.

![walking the rope bridge between the tunnel planet and the well planet](docs/screenshots/east-bridge-walk.jpg)

![the bridge snapped under a ground pound](docs/screenshots/east-bridge-snapped.jpg)

![falling down the tunnel planet's shaft towards the water ball at its core](docs/screenshots/east-gravity-train-fall.jpg)

![through the core: spray and a rainbow](docs/screenshots/east-gravity-train-core.jpg)

![diving the well, with the depth and density readout](docs/screenshots/east-well-dive.jpg)

![out of the corridor's end face: gravity has turned through 90 degrees](docs/screenshots/east-well-corridor-out.jpg)

![walking up the well planet's 17 m wall](docs/screenshots/east-well-wall-walk.jpg)

![off the soft-play tower into the pit of foam cubes](docs/screenshots/east-softplay-jump.jpg)

![in the pit](docs/screenshots/east-softplay-pit.jpg)

![a rainbow in the rain on the seasons planet](docs/screenshots/rainbow-seasons-rain.jpg)

- **The rope bridge** between the tunnel planet and the well planet: 28 planks on revolute joints,
  17 m from post to post, with rope handrails (drawn through points above the planks, so they sway with
  the deck, and suspender cords to every other plank). The bridge has its own field: a strip along the
  chord in which gravity is uniform and perpendicular to it ("down" relative to the bridge, like the
  tomato stalk's line field, but one-sided), fading into each planet's field over the last 2.6 m at
  both ends and at the strip's edges. The planks sag in it (a catenary), sway, give under her weight
  (the pogo joint pushes on the plank she stands on) and bounce when she ground pounds. Every step the
  joints' constraint forces are read without garbage (`b2Joint_GetConstraintForceInto`, as the boat's
  mooring rope) and averaged over 0.12 s; what exceeds the working load (320 N: standing 120–220,
  walking 200–250, jumping 290–330, a pound 380–560) accumulates as fatigue, which recovers slowly. A
  few pounds in quick succession (two to four in the checks) snap it under her: both halves dangle from their posts and she drops
  into the valley, where the two planets' fields take her. **Re-tie bridge** in the top bar (while the
  tunnel or the well planet is the nearest) or E at either post puts it back.
- **The tunnel planet** (🚇, a springboard from the gum planet, and from soft play): a uniform planet
  with a shaft right through it and a chamber at the core. Inside the idealised ball gravity points at
  the centre and grows linearly with the radius (`g = -g0 (p - c) / R`, continuous with the surface
  field), so anything in the shaft oscillates through the core like a mass on a spring: a gravity
  train, 2 pi sqrt(R / g) = 5.2 s round trip for her (5.8 s for the water), the same from any depth. The shaft's water has
  collected at the core as a floating ball (gravity points at it from every side), and she falls into
  it, through it and out of the far side. Without losses a fall from rest at one rim would just reach
  the other rim, so: **jump in** (or dive off the rim) and she comes out of the far side ~2.5 m above
  the rim and steers aside to land; **step in** and the water takes enough of her speed (its splash, and
  a light vertical water drag on her in the core) that she falls short and settles in the ball after a
  few passes. In the ball, **jump** strokes along the way she is moving (from rest: towards the side she
  came from), like pumping a swing: a few strokes take her out of either end (the escape sweep: out in
  3–13 s from anywhere in the shaft). The core's water is light (density 0.08: she plows through it
  rather than stopping dead), water splashed out onto the surface soaks away (a lifetime) and the core
  refills to its starting count. Rushing through the core makes a whoosh, and its spray a rainbow.
- **The well planet** (🪣, over the bridge): an L-shaped block, its field the smooth union of two
  rounded boxes (`GravityField` source kind "boxes"): every face is flat with uniform gravity
  (directional gravity), it rotates round the rounded corners and across the inside corner's fillet, so
  she walks all the way round it (up a 17 m wall, along the underside). Inside, a tube 1.7 m wide runs
  from the top of the tall arm down 13 m, round an elbow and along the long arm to its end face. The
  tube's field is the gradient of `phi = smax(d1, d2)`, the smooth maximum of the distances up each arm
  from the corner: down the well gravity points along the well, in the corridor it points back along
  the corridor, so **both arms rise from the elbow**: dive down the well, swim sideways into the
  corridor (the camera turns through 90 degrees) and float up and out of the end face. Because the
  field is a gradient the water in the bent tube is at rest at one level in both arms (a closed U-tube):
  measured 11.4–11.6 m up the well and 11.5–11.8 m up the corridor (the highest particle of each). The tube's water has
  `b2_staticPressureParticle` (static pressure strength 1.0 in this system): beside the well, a narrow
  plain column (no flag, too narrow for her) was filled to the same height and settles 5–6 m lower;
  the mean particle weight (LiquidFun's density) near the bottom is 1.8–1.9 in the tube against
  2.7–3.0 in the plain column. Near the well the HUD shows both levels and densities and her depth.
  Swimming at depth: the controller's swim mode; holding down keeps the dive going (it is renewed while
  held), deep in the narrow tube she is kept buoyant and jump strokes her up (her swimming probe sees the
  walls there and would read "near the surface"), at the surface she clambers out by holding a direction.
  The water is light (density 0.35) so a dive is not pushed back by the deep column. No air meter.
- **The soft-play planet** (🧸, a springboard from the ember planet, and from the tunnel planet): a pit
  of 64 foam cubes (light dynamic boxes) under a padded climbing frame of four platforms 2, 4, 6 and
  8.2 m up, with a diving board over the pit and a padded backstop at the pit's far side. Her ground
  probe passes through the cubes (their own collision category), so she sinks into the heap to the
  pit's floor, pushing them aside; falling in, the cubes and a little extra drag take her speed. Cubes
  thud when they land, scatter from a ground pound, and a tidy-up charm draws strays back along the
  ground into the pit. **The high-jump problem**: 8 m up an ordinary planet's field is fading, and a
  jump from there would drift off. The tower and the pit stand in a **column** of gravity (a zone: a
  sector of the planet, here 2.1 rad wide) that keeps full strength up to 22 m above the ground, and
  above the board's height it also leans towards the column's axis over the pit (a lens, 1.8 m/s^2 per
  metre off the axis): a jump off the top comes down in the pit; running off the end of the board
  carries her about a radian round this small planet and the backstop catches her. A veil of slowly
  falling motes shows the column. There is no launch point on the tower.
- **Rainbows** (`src/render/rainbow.ts`): a physically motivated bow, a soft additive band over the
  composite. The view is a camera looking at the world plane from the distance a 55 degree field of view
  gives; the sun is fixed in the world (the water glint's direction) and stands behind the viewer, 32
  degrees off the view axis. Each pixel's view ray is compared with the antisolar direction: the
  primary bow is violet at 40.6 degrees to red at 42.4 (red outside, its outer edge sharpest), the
  secondary red at 50.4 to violet at 53.6 (reversed, 40% as bright), the sky inside the primary is a
  little brighter and the band between them is not (Alexander's dark band). The bow is a cone of
  directions, so it moves with the viewer. It shows only where there are drops: spray volumes set
  every frame, with intensities from the rain or spray density: the rain round the seasons planet (the
  rain particles counted every 0.4 s; only on its sunlit side: the planet's shadow is tested along the
  sun's direction), the waterfall's mist, the gravity train's spray (fast water out of the core ball),
  and her last splash.

**Checks** (`tools/checks/`): `traps` also tests the insides (the shaft at 27 spots and the chamber's
edge, the well and the corridor at six depths, the elbow, the pit across its width, the board): the
usual input-but-no-movement test, and an escape with the moves the place is designed for (pump,
stroke and clamber, walk or jump out) within 25 s. `jumps` also jumps from the diving board (steered
all the way, and running jumps that let go at take-off) and from along the bridge. `pads` includes the
new routes. `shot.mjs` takes the screenshots.

## Regions and pausing

Each region has its own particle system (the orange and the tomato share the hub's): hub, waterfall,
beach, dam, ember, seasons, bubble bath, gum, lab (two systems: `lab` and `mercury`), atelier, frost peak, tunnel planet, well planet, soft play (only conjured water). Particles of one system only interact with each other (and with every
body). A system whose region is far outside the camera's view for half a second is paused
(`b2ParticleSystem_SetPaused`), and its field pass, contact hooks, uploads and draws are skipped; it
resumes as soon as the region comes near the view. Lifetimes keep ageing while a system is paused, so
the regions with lifetimes cope on resume: the paint faucets, the vent and the bath's tap simply
refill, and the rain refills its whole column at once (`onResume`). The sound follows the same rule:
a region's beds are silent while its system is paused. Mizuha's own region never pauses.

## Sound

Everything is synthesised while it plays, in an AudioWorklet (`src/audio/worklet.ts`); there are no
samples or downloaded assets. The main thread decides what to play (`src/audio/director.ts`) and sends
note and parameter events to the worklet.

**Starting.** The `AudioContext` is created and resumed inside the first user gesture (pointer, touch
or key, also during loading), with the usual silent one-sample buffer for iOS; until then the game is
silent and the settings say "tap or press a key to start the sound". The context is suspended while
the sound is muted (`M`, the 🔊 button) or the tab is hidden, so the audio thread does no work at all;
on resuming, a panic event clears stale voices. Volume and mute are saved with the other settings.
Output: worklet → master gain → a gentle compressor → speakers (plus a soft clip in the worklet).

**Instruments** (fixed polyphony with voice stealing, everything preallocated):
- *PWM* (8 voices): two band-limited pulse oscillators per voice, each the difference of two PolyBLEP
  saws offset by the pulse width, the width swept by an LFO, the second detuned a few cents (chorus),
  an exponential pitch glide, a two-pole lowpass that tracks the pitch, attack / hold / release. Used
  for Mizuha and the magic: jumps, springboards, trampoline boings, jelly hops, bubble pops, wand
  sparkles, the trees' little voices, the dam gate's groan.
- *Karplus-Strong*, extended (10 voices): a hammer-like burst of lowpassed noise (shorter, brighter and
  louder with velocity; a soft note's darker burst is boosted so it stays audible) excites a delay
  loop with a one-pole loop filter whose brightness follows velocity, a chain of three first-order
  allpasses for dispersion (piano-like stiffness: partials stretched sharp), a first-order allpass for
  the fractional part of the delay (its coefficient is solved for the exact phase delay at the
  fundamental; measured with a fine DFT peak search: within 0.25 cents from 110 to 2400 Hz) and a loop gain chosen so the
  fundamental decays by 60 dB in the requested time whatever the loop filter takes (decay
  stretching). Used for raindrops and drips (sparse soft plucks), fruit thunks, the rope's twang when
  it snaps, the untie, landings that resolve to the tonic, and low stiff clusters for ground pounds and
  meteor impacts.
- *Noise* (12 voices): white, crackle (sparse impulses) or brown noise through a state-variable filter
  whose cutoff sweeps exponentially, with an optional sine "thump" whose pitch drops. Footsteps (fruit
  flesh, sand, rock, wood, grass, leaves, tile, mud, foam, shallow water, the trampoline, metal; the
  surface comes from a per-shape tag set while building the level, else from the planet and the
  angle), landings, splashes, swim strokes, steam, the sneeze, snores, whooshes, booms, crackle.
- *Beds* (continuous, faded by how much of their region is in view and silent while its particle
  system is paused): waterfall, sea, rain (by the rain particles in view), wind (the trees' blowing,
  breathing in and sneezing), lava (rumble and bubbles), the dam's torrent (by the water's speed),
  foam fizz (louder when she wades through it), boat wake (by the boat's speed), the magic hum at the
  cursor, stretching gum (a narrow pulse with a jittered width, its pitch bending up with the stretch
  of the strands in view; snapping strands pop: a PWM note on a chord tone springing down a ninth and
  a click), and a soft ambient pad. Jawbreakers clack (a bright, stiff Karplus-Strong tick).
- *The materials showcase* (`src/audio/materialSounds.ts`, from the same three families, no new beds):
  footsteps that crunch on gravel (crackle in a mid band over a dull knock), squeak on snow (a narrow
  rising band with fine crackle), tick on the lab's glass tiles and thud on rubber; the mountain wind's
  gusts (a long noise band sweeping up and back), sliding scree (grit, a rumble under a big slide), a
  snowball packed (a squeaky crunch and a chime on the third and fifth) or bursting (a dull pumf); gold
  hissing into water (high noise with a sizzle), drips under the cold dome (pentatonic plucks), bog
  bloops (a round pulse gliding up), methane whooshing alight (a sweep up from a thump), the torch;
  mercury's metallic plinks (bright, stiff Karplus-Strong pairs on high chord tones); rubber boings (a
  pulse that drops and wobbles, higher for a harder bounce), paint splats and a chime per picked colour,
  the spring hammock's twang (a low string), and a rising arpeggio for a refill.

Positional: gain falls off with the distance from the middle of the view, the pan follows the
position across the rotated view; falling meteors' whooshes follow their meteor (voice tags). Rate
limits per sound kind keep busy moments (rain, splashes, the waterfall's plunge pool) from spamming.

**Music.** Every planet has a key: the hub C major (ionian), the waterfall D dorian, the beach G
mixolydian, the dam A aeolian, the ember planet E phrygian, the seasons F lydian, the bubble bath
B♭ major, the gum planet D major, the lab E dorian, the atelier F major, the frost peak A lydian, the tunnel planet A mixolydian, the well planet B minor, soft play E major. Event sounds take their pitches from it: successive jumps and pumped trampoline bounces climb
the tonic arpeggio (1, 3, 5, 8, ...), a landing after a run of hops resolves to the tonic, raindrops
and drips are soft plucks on the pentatonic degrees (no semitone clashes), the springboard glides up
an octave and a fifth (3:1), the rope snaps on the dominant, the untie falls a fifth to the tonic, a
ground pound strikes the low tonic and fifth, a meteor impact a low tonic / second / fifth cluster
(in phrygian the second is a semitone: ominous), the magic hum is the tonic and fifth with a shimmer
of the tonic's harmonics 3–8 (the overtone series, natural seventh included), its sparkles are
harmonics 4, 5, 6 and 8, and the pad is the tonic triad. Levels are low and melodic events are rate
limited: there is no melody, only answers to what happens.

**Temperament.** Notes that sound together or sustain are in 5-limit just intonation relative to the
current tonic (thirds 5:4 or 6:5, fifths 3:2), so the pad and the chords are beatless. Just
intonation has no fixed pitch set, so a key change has to choose where the new tonic lies. The new
key is found by *pivoting on a common tone*: of the pitch classes the two scales share, one keeps its
exact frequency, and the new tonic is that frequency divided by the tone's ratio in the new key. The
pad crossfades between the two triads over 2.5 s, and a tone common to both (C → G keeps G, for
example) does not move at all, so there is no audible jump. Pivoting can shift the lattice by a
syntonic comma (81:80, 21.5 cents) per move, which a tour through many keys would accumulate (the
comma pump), so of the possible pivots the director takes the one that keeps the new tonic closest to
its equal-tempered position (a small preference for pivoting on a tonic or a fifth). That bounds the
drift: over 2000 random planet-to-planet moves it never exceeded one comma (21.5 cents), and if no
pivot keeps the tonic within 30 cents of 12-TET (a long walk that has drifted, or keys with nothing in
common) the tonic falls back to its equal-tempered frequency. Within a key nothing is retuned, so
sequences (arpeggios, the pad) stay pure; only the key's anchor moves, and only when she arrives on
another planet. The orange and the tomato share a key, so walking between them retunes nothing. The
settings panel shows the key, the tonic's frequency, the pivot used and the drift in cents.

**Zero garbage.** Events are fixed records of 20 float32s. When the page is cross-origin isolated
(the deluxe build) they go through a SharedArrayBuffer ring of 256 records with `Atomics` head and
tail: a send is one typed-array copy and two atomic operations. Otherwise they are batched into one
of four preallocated ArrayBuffers that is transferred to the worklet at most every 40 ms and handed
back after reading (the message events are the only garbage, a few per second). The director keeps
its state in typed arrays and numbers, takes positions through registers and writes notes straight
into the engine's record; the simulation raises its events (a rope snap, a meteor impact, a jelly hop)
by pushing into a typed-array queue (`src/audio/events.ts`) that the director drains once per frame.
Bed parameters are only sent when they change. In the worklet, every voice, filter state and delay line
is created in the constructor; `process()` allocates nothing.

Screenshots: `docs/screenshots/bubble-planet-wide.jpg`, `trampoline-into-foam.jpg`,
`magic-foam-ball.jpg` (the magic pulls a ball of foam, and a duck, out of the tub), `mud-wallow.jpg`,
`settings-sound.jpg` (the sound line in the settings: channel, key, tonic, pivot, drift).

**Not verified** (no device to test on): the unlock on iOS Safari (it follows the documented pattern:
create and resume in a touch handler, play a silent buffer, keep listening until the context really
runs), the iPhone's silent switch (Web Audio is muted by it unless the page sets an audio session; not
done), and how the mix sounds on phone speakers. The levels were balanced numerically (each event
rendered through the worklet in an `OfflineAudioContext` and its peak measured), not by ear.

## Performance techniques

**Fixed timestep loop** (`src/loop.ts`): physics advances in fixed steps (default 60 Hz) from an
accumulator of `requestAnimationFrame` timestamps; the render cap (default 60 fps) schedules by
target time, so a 120 Hz display renders every other callback without drift. Accumulated time
within 12% of a whole number of steps is snapped (no 0-step/2-step jitter); catch-up is clamped to
`maxSteps` per frame, and also stops once a frame's steps have taken two frame budgets, and the rest is
dropped; hidden tabs pause. When the display runs at (or below) the cap, every callback renders (the
schedule used to drop a frame now and then on a display slightly faster than 60 Hz). Particles are not interpolated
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
  - Box2D's profile timers are off (`b2World_EnableProfiling`) while the stats are hidden (with the
    current library they cost 12 clock reads per step, ~0.45 KB of garbage per frame in deluxe); the
    physics time is measured with one `performance.now()` around `b2World_Step`. They are switched on
    only while the stats are shown (`H`), when the HUD also prints `b2World_GetProfile`;
- the wasm heap is pre-grown at startup (a 96 MB malloc/free) and every particle system is created
  with its final `maxCount`, so nothing grows the heap during play (the stats show the growth count);
- the new planets keep their state in typed arrays (meteor state machine and trails, tree moods, fruit,
  leaves, streaks, snores) and draw from fixed pools; the wind field is evaluated inline in the
  particle pass; per-step chance draws use an integer generator (a double result of a call that is
  not inlined would be boxed).

Measured with Chromium's sampling heap profiler (including objects already collected), 25 s of
steady state after a 40 s warm-up, the sound running (`node tools/checks/measure.mjs <url> <areas>
--garbage`), bytes per frame:

| area | deluxe: game / everything | compat: game / everything |
|---|---|---|
| orange (hub) | 564 / 735 | 571 / 742 |
| seasons planet | 517 / 673 | 534 / 717 |
| bubble-bath planet | 259 / 434 | 257 / 434 |
| gum planet | 496 / 687 | 484 / 666 |
| lab (materials round) | 350–578 / 735–975 | – |
| atelier (materials round) | 237–350 / 423–557 | – |
| frost peak (materials round) | 240–264 / 451–477 | – |

Materials round (deluxe, the same tool, with another agent's checks loading the machine): the original
code and this round's measured back to back in one session, game / everything per frame: orange
521 / 763 before, 530 / 763 after; seasons planet 383 / 801 before, 390 / 806 after; gum planet
446 / 721 before, 452 / 711 after. The showcase planets' ranges above span several runs: what varies is
their neighbours in view (the lab sees the seasons planet's rain, whose emitters' `Math.random` is
~170 B) and the meteor shower's random impacts. Two regressions were found and fixed on the way: the
frost peak stored a small integer into her snow factor every step while paused, which made V8 box her
controller's doubles (~150 B per frame on every other planet), and three more planets made the HUD's
nearest-planet scan (`Math.hypot` per planet) allocate more; the lab's flames passed doubles to a
helper (now a register) and its bubbles drew from the seeded generator (now `Math.random`).

"Game" is what the sampled stacks attribute to the game's bundle; "everything" adds the box2d3-wasm
glue (65–75 B: embind handles) and the browser's own. So **~0.45–0.75 KB per frame in all**, sound
included (down from ~0.75–0.8 KB for the game alone last round; the committed version measured
656 / 817 at the hub and 449 / 599 on the seasons planet in compat this session). The library's
threaded step no longer allocates while the main thread waits for the workers: on the seasons planet
in deluxe that was 12–20 KB per frame last round and is now 64 B (all of the glue's share). What is
left of the game's is its code in V8's baseline tiers: the rain emitters' `Math.random()` (~0.2 KB on
the seasons planet), meteor impact puffs, the jawbreakers' loop on the gum planet (~0.13 KB while
balls are out), the effects. Two things found this round: functions that run only now and then never
leave the baseline tiers, where every double is a heap number (the sound's bed update ran 10 times a
second and cost ~0.13 KB per frame; run every frame it is optimised and costs nothing), and a field
first stored as a small integer and later as a fraction changes its representation, which
deoptimises the code using it (Mizuha's mud / foam / gum fields made her controller cost ~0.6 KB per
frame on the gum planet until they were initialised as fractions).

**The eastern geography** (this round, deluxe, game / everything in bytes per frame, same method):
orange 499 / 718 and seasons planet 352 / 766 (before the round, in the same session: 497 / 742 and
366 / 760), tunnel planet 309 / 496, well planet 451 / 661, soft play 264 / 457. Two things found:
the well's and the core's particle scans first ran every 0.25–0.5 s over every particle and stayed
in V8's baseline tiers (~0.2 KB/frame at the well); they now scan a slice every step (a whole pass
every 8–15 steps). And `Hud.nearestPlanet` (every frame) destructured and used `Math.hypot`, so its
garbage grew with the number of planets (48 → 67 B/frame with twelve); rewritten, it is gone from the
profile. Double fields of the new classes start as fractions (see above), the box-union source reads
its position from the field's register, and the handrails and the cube loop pass their doubles in
registers.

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
vector-drawn with Canvas2D into an atlas at load time. DPR is capped (default 2), and lowered while
the GPU cannot keep up (*Input latency and frame pacing*).

Foam, mud and gum are "opaque matter": the splat flags them into the foam target's spare blue channel, and
where they make up enough of a pixel's particles the composite shades them opaque instead of as
water. Which of the two it is comes from the brightness of the mean particle colour (white foam, brown
mud), so foam over bath water and mud under rain blend naturally. Foam: a puffy edge, soft shading,
a world-anchored froth of small bubbles (two cell layers) with thin-film rims and glints. Mud: grit,
darker where thick, a wet specular sheen. Gum (told apart by its saturated colour): glossy candy with
a soft inner glow. Soap bubbles are sprites with a thin-film rim, gum strands thin quads over the
fluid pass. No extra render targets or passes.

## Input latency and frame pacing

A playtester reported about 0.5 s of delay on every press. What can add delay, and what the game does
about each:

- **Touch buttons near the screen edges (iOS).** iOS defers touches that start near an edge while it
  checks for a system gesture; the buttons now keep clear of those zones (see *Controls*). This is the
  most likely cause of a delay "when pressing" on an iPhone at a normal frame rate. Not verified on a
  device.
- **The browser queueing frames for a slow GPU.** When the GPU cannot keep up, Chromium lets the page
  run several frames ahead of it, and every queued frame adds a whole slow frame to the latency. With
  the composite pass made artificially heavy (`?gpuload=400`, 2544×1432, Apple M3 Pro / Metal) the game
  ran at 17.3 fps and an input took **314 ms** to reach a finished frame on the GPU (Event Timing,
  the browser's own input-to-next-paint: 258 ms). The **GPU frame-queue guard** (`src/render/gpuGate.ts`)
  puts a GPU progress marker after each frame (a reusable occlusion query around the last passes; a
  fence, `?gpusync=fence`, works the same but is a new object every frame, ~17 B of garbage); at the
  next animation frame it polls the
  markers (WebGL cannot block on them, and their status only changes between tasks) and, if the GPU is
  still more than one frame behind, skips rendering for that callback while the physics steps and input
  still run. Same load, same 17.2 fps: **145 ms** (Event Timing 28 ms). The strict variant
  (`?gpuguard=2`, nothing in flight) gets 101 ms but only 14.8 fps, because the CPU and the GPU no longer
  overlap, so one frame in flight is the default. Skipped renders do not advance the fps cap's schedule
  (the next callback renders), a marker that never completes is given up after 1 s, and a hidden tab
  simply finds its markers done. While the main thread is the bottleneck the guard stands aside: its
  markers' status updates arrive late then (they need a gap between tasks), and waiting for them only
  dropped frames (8.1 → 6.3 fps in one CPU-bound test before this was added). Chromium also reports
  markers late for a few frames around **touch events** (finger taps made 24–28% of the checks see more
  than one frame in flight at a steady 60 fps on a fast GPU, with fences and with queries alike; mouse
  clicks and keys did not), which made the guard skip frames and, with it off, the adaptive scale step
  down to 0.6× for nothing; so for 200 ms after any touch event the guard neither waits nor counts
  (the browser's default queueing for that moment). After that fix taps showed 0% skipped at 60 fps.
- **Too many pixels.** The **adaptive render scale** (`src/perf.ts`, on by default; Settings →
  *Resolution*, `?dpr=<n>` to fix it, `?dpr=auto`) steps the device pixel ratio down a ladder
  (3, 2.5, 2, 1.5, 1.25, 1, 0.75, 0.6, 0.5) while the frame rate is GPU-bound, and back up after a stretch
  with headroom; a toast says when it changes. Every 0.5 s a window of the loop's counters is
  diagnosed: *GPU-bound* when the guard skipped more than 15% of the due frames or more than one frame
  was in flight that often; *CPU-bound* when the physics steps fill more than 70% of the main thread's
  time (or the loop's work more than 85%): then the resolution is left alone; *slow (cause unclear)*
  when frames are fewer than the display's refresh with neither (a browser throttling animation frames,
  e.g. iOS Low Power Mode, which no setting fixes). Steps down need a smoothed GPU-bound score over
  ~2 s (two rungs at once below half the frame rate) and 2.5 s since the last change; a step up needs
  5 s of headroom (no skips, rarely a frame unfinished by the next callback), and a step up that is
  undone within 15 s doubles that wait (up to 2 min), so it does not oscillate. With the same heavy load
  it went 2 → 1.25 → 1 within ~5 s and then held 59–60 fps with input to GPU done at **35 ms**. With
  the load removed it stepped back up one rung every 10 s (the wait had doubled after one failed step
  up) to 2×, and down again when the load came back.
- **A CPU too slow for real time.** Catch-up steps are clamped to `maxSteps` and now also stop once a
  frame's steps have taken two frames of the cap (or of 60 Hz): such a device gets more, shorter frames.
  Compat build, 4× CPU throttle, the dam: 12.6 → 19.5 fps and Event Timing 124 → 80 ms (max 304 →
  104 ms), but the simulation runs at 0.47× real time instead of 0.63× (`FrameLoop.catchUpFrames`
  trades the two). The accumulator never carries a backlog: it was already dropped, so the simulation
  does not fall behind real time in a way that would delay input.
- **The fps cap.** On a display at (or a little faster than) the cap, the target-time schedule could
  drop a frame now and then (a 60.5 Hz display lost one every ~28 frames); now every callback renders
  when the display runs at or below the cap.
- **Input consumed late.** Key and button presses set flags that the very next fixed step consumes
  (a jump is applied in that step if she is on the ground; a press in the air is dropped, there is no
  jump buffer). The magic's cursor position was computed after the steps, so the attractor lagged a
  frame behind the pointer; it is now updated before every step.
- **Sound.** The context uses `latencyHint: 'interactive'`. Without cross-origin isolation (iPhone,
  iPad, `?coi=0`) events go to the worklet in batches at most every 40 ms; that limit used to be a
  delay (a lone jump sound waited for 40 ms of frames, and went out a frame after it was made, up to
  ~0.1 s at low frame rates); now a batch goes out at the end of the frame that made it unless one went
  less than 40 ms ago. The stats show `AudioContext.baseLatency` and `outputLatency` (Bluetooth
  headphones add 100–300 ms that no page can remove).
- `pageZoom.ts` (unchanged): its `touchend` handler cancels a second `touchend` within 400 ms of the
  previous one, to stop Safari's double-tap zoom. That delays nothing, and the game's buttons and the
  canvas act on `pointerdown`/`pointerup`, which come before it and are not affected; but it cancels
  the synthesized `click` of a top-bar button tapped within 400 ms of any earlier touch ending (e.g.
  right after letting go of a walk button), so such a tap is dropped (not delayed).

**Stats** (`H`, the *Stats* button, or *Show stats* in the threads dialog on a phone): fps and the
diagnosis; latency as rolling mean and max of the last 64 inputs: input → the first rendered frame that
includes it (submitted), touch → frame (finger presses only), input → that frame's GPU work seen done
(observed at the next poll, so it includes up to one frame of polling delay); CPU per frame (physics
per loop tick, render submission per frame, main-thread busy fractions); GPU not ready / more than one
frame behind / skipped percentages, the guard mode and marker, the render scale (auto or fixed) and the
canvas size; the audio latencies; and, as before, the build flavour and threads.

Measured with `node tools/checks/latency.mjs <url> [--area=] [--cpu=N] [--gpu=swiftshader] [--scale=2]`
(headless Edge, Apple M3 Pro; key presses through the DevTools protocol; the game's numbers plus the
Event Timing API as a cross-check):

| case | fps | steps/s | input → frame | input → GPU done | Event Timing |
|---|---|---|---|---|---|
| normal, 2× DPR, guard off | 60 | 60 | 16 ms | 25 ms | 26 ms |
| normal, 2× DPR, defaults | 60 | 60 | 16 ms | 25 ms | 19 ms |
| original code, same | 60 | 60 | – | – | 23 ms |
| slow GPU (`gpuload=400`), guard off, fixed 2× | 17.3 | 51 | 48 ms | **314 ms** | 258 ms |
| slow GPU, guard 1 in flight, fixed 2× | 17.2 | 60 | 41 ms | 145 ms | 28 ms¹ |
| slow GPU, guard strict, fixed 2× | 14.8 | 60 | 41 ms | 101 ms | 18 ms¹ |
| slow GPU, defaults (guard + adaptive → 1×) | 59.0 | 60 | 20 ms | **35 ms** | 18 ms |
| slow CPU (compat, 4× throttle, dam), original code | 12.6 | 38 | – | – | 124 ms |
| slow CPU, guard off, fixed 2× (new loop) | 18.3 | 29 | 91 ms | 82 ms² | 80 ms |
| slow CPU, defaults | 18.9 | 31 | 87 ms | 77 ms² | 77 ms |
| finger taps on the canvas, defaults | 60 | 60 | 34 ms (touch) | 84 ms | 31 ms |

(Final code, occlusion-query markers; the fence gave the same numbers within a few ms.) With the
guard off the slow-GPU case also loses simulated time (51 steps/s: the browser throttles the
animation frames and `maxSteps` caps the catch-up); with the guard the callbacks keep coming at 60 Hz
and the simulation stays at real time. Synthetic touch events reach the page later than keys in
headless Chromium (34 ms against 16 ms to the frame), before the game sees them.
¹ Event Timing measures to the next frame presented after the handler; a frame the guard skipped
presents nothing new, so with the guard on it under-reports. ² "GPU done" is when the marker was seen
complete at a later animation frame; on a saturated main thread that observation itself is late. Under SwiftShader (`--gpu=swiftshader`, 2× at
1600×1000, ~1.7 fps) with the guard off the queue grew past the 8 markers tracked and input → GPU done
reached ~3 s. The diagnosis was *GPU-bound* in every slow-GPU row and *CPU-bound (physics)* in the
slow-CPU rows (the render scale stayed at 2×); on the fast machine it was *ok*, the guard skipped no
frames and the scale stayed put.

**Garbage.** Nothing new allocates per frame: the loop, the guard and the monitor keep their state in
typed arrays and take no extra clock reads (every `performance.now()` is a new heap number in
Chromium's sampling heap profiler, ~16 B: the loop's and the monitor's timings reuse the ones the step
and render already took, and the guard and the monitor use the animation frame's timestamp). The
first version of this round read the clock four more times per frame and showed up at ~70 B/frame;
a fence per frame was another 17 B/frame, hence the query marker. Measured as in *No GC* (deluxe,
game's own bytes per frame): orange 476 (the original code in the same session 368, the difference is
the meteor shower's random impacts and puffs: 174 against 76 B/frame), seasons planet 332 (288),
bubble-bath planet 237 (259 in the table above); no allocation site from the new code appears.

**Not verified**: real phones and Safari. WebKit implements WebGL 2 fences and occlusion queries, but
when it reports them complete, and how deep it lets frames queue, may differ from Chromium; the guard
then helps less (if markers never report complete, the guard renders after 1 s and turns itself off
after three such timeouts in a row; the stats then say "guard off (markers never completed)"). The iOS edge-gesture deferral is documented behaviour
but the new margins were checked only in an emulated phone viewport.

## Measurements

Chromium (headless Microsoft Edge, ANGLE/Metal) on an Apple M3 Pro, 1272×716 canvas, quality
`high`, 60 Hz physics, 60 fps cap, 15 s per area after a 7 s warm-up, the sound running
(`node tools/checks/measure.mjs`, this round with the library's gum and adhesion build). "Running"
counts the particles of the systems not paused (the region the camera is at and the ones in view of
it; at the dam the wide view now keeps the waterfall's system running too):

| area | running particles | deluxe, 4 workers: `b2World_Step` (p95) | compat: `b2World_Step` (p95) |
|---|---|---|---|
| orange (hub) | 14.7k | 4.4 ms (4.7) | 8.5 ms (8.9) |
| waterfall | 12.8k | 4.1 ms (4.4) | 7.5 ms (8.1) |
| beach | 6.4k | 4.0 ms (4.7) | 5.6 ms (6.2) |
| dam | 20.1k | 5.9 ms (6.7) | 12.6 ms (13.4) |
| ember planet | 16.0k | 3.8 ms (4.3) | 8.6 ms (9.0) |
| seasons planet (mud included) | 10.6k | 4.7 ms (5.1) | 7.2 ms (7.5) |
| bubble-bath planet | 1.5k | 2.0 ms (2.2) | 2.0 ms (2.2) |
| gum planet (~2k particles, ~1–2k bonds) | 2.0k | 2.9 ms (3.6) | 2.9 ms (3.6) |
| everything running (`?nopause=1`) | 24.4k | 8.0 ms (8.5) | 15.6 ms (16.8) |
| lab (lab + mercury, the seasons planet's rain in view) | 4.2k | 3.2 ms (3.5) | 4.6 ms (4.8) |
| atelier | 4.3k | 2.7 ms (2.8) | 4.6 ms (5.3) |
| frost peak | 1.3k | 0.8 ms (0.9) | 0.9 ms (1.0) |

Materials round (the three showcase rows above, measured with another agent's checks running on the
same machine, load average 4–8): every area at 60 fps in both builds; field pass 0.32 / 0.42 / 0.11 ms
on the lab / atelier / peak. The field pass's material tables (three lookups per particle and the
galactic fade) cost a little everywhere: in the same session the original code measured 1.02 ms at
the orange and 0.75 ms on the seasons planet, this round 1.26 and 0.87 ms (the step itself within the
noise: 4.0 / 4.8 ms before, 4.8 / 4.2 ms after). The wasm heap never grew.
| tunnel planet (its core ball, and the well planet's water in view) | 7.0k | 1.8 ms (2.0) | 4.8 ms (5.0) |
| well planet (~4.9k in the tube, ~0.9k in the plain column) | 5.7k | 1.5 ms (1.7) | 4.6 ms (5.6) |
| soft play (64 cubes; the tunnel planet's ball in view) | 1.3k | 0.4 ms (0.4) | 0.4 ms (0.5) |

Every row ran at 60 fps except compat with everything running (24.4k particles, 2.4k more than last
round): its step plus the field pass no longer fit in a 60 Hz frame and it fell to 19 fps
(`maxSteps` catch-up); with the systems paused as usual (any real view) compat stays at 60 fps. On
the two new planets the step is small and threads do not help: the gum's bond stages and the
adhesion apply are serial (and the systems are small), and the bubble bath is ~1.5k particles. The
gravity/field pass (JS, all running systems) took 0.3–1.4 ms per step (1.7–1.8 ms with everything
running), the render CPU 0.13–0.38 ms per frame (most on the bubble planet: the soap bubbles), and
the wasm heap never grew after the startup reservation.

The eastern rows were measured in a later round (same machine and settings, with another workload
running on it: back to back, the round before them measured the orange at 4.1 ms (4.5) and the
seasons planet at 4.4 ms (4.7), and with them 3.8–4.8 ms and 4.4–5.2 ms, i.e. within the noise). Their
field pass is 0.5–0.6 ms per step; on the other planets the zones cost nothing measurable (a bounding
box test inline: the orange's field pass 1.0 ms before and after).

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
- The materials showcase: her ground ray and pogo joint see shapes, not particles, so the rubber
  bounce, the footprints in the snow and the slowdown in it are scripted from the particles around her
  feet (the toys still push her physically). The mercury system has one density for all its particles,
  so the steel bolts would float on its water and oil too (they sit in the dish, which holds only
  mercury). Some steam escapes the cold dome on the crucible's side (the pour needs that opening) and
  simply expires. `b2_repulsiveParticle` was not used for the methane: the library only applies it
  between particles of different groups, so loose gas particles would not feel it.
- Buoyancy uses `b2Shape_ApplyBuoyancyWithGravity` with the local field (the world gravity stays
  zero; `b2Shape_ApplyBuoyancy` would use the world gravity).
- The gravity train: leaving the far rim she rises straight up out of the hole, so she has to steer
  aside to land (left alone she falls back in and rides again, losing a little each pass until she
  rests in the ball). Passing the core turns "down" round, so the camera turns half a turn (at its
  usual maximum speed). The core's water is very light (density 0.08) so that she passes through it;
  heavier water stopped her dead in the ball.
- The well: even with static pressure (strength 1.0) the deep water settles ~1.5 m (about 11%) below
  where it was filled; the plain column settles 5-6 m (about 45%). The well's water is light (0.35)
  so a dive is not pushed back up by the deep column; the swimming probe sees the tube's walls, so
  the well keeps her buoyant itself below 0.9 m. The L's atmosphere glow is a circle.
- The rope bridge's handrails are drawn, not simulated. It breaks where she is (the tension along a
  rope is nearly the same everywhere), not at its weakest link. A pound from a normal jump is what
  tires it; nothing on the bridge is high enough to snap it in one.
- Soft play: she never stands on the cubes (her ground probe passes through them): landing on the
  heap she sinks to the pit's floor. Cubes a pound throws far away slide back along the ground (a
  tidy-up charm), which looks a little magical. Running off the diving board's end without jumping
  carries her past the pit's middle into the padded backstop.
- Rainbows: the sun is fixed in the world; only the seasons planet's rain has a shadow test (no bow
  on its night side); the spray volumes are circles, not the drops' real shapes.

## box2d3-wasm features used

Particles (LiquidFun for v3): water, tensile, viscous, powder, colour mixing, elastic, spring and wall
particles (the spring hammock's pairs, read in place from the `pairs` buffer, and the elastic bridge's
triads), `b2ParticleSystem_MarkVelocitiesDirty` (footprints and methane drift write velocities in
place), the expiration-time buffer (stray particles get a lifetime once), group destruction and
creation at runtime (snowballs),
solid particle groups, lifetimes with destroy-by-age, several systems in one world (with their own
density: the bubble bath's is light), gum (`b2_gumParticle`: plastic bonds that break and re-form,
`gumStrength`, `gumBreakStretch`, `gumPlasticity`, the bonds read in place for drawing) and adhesion
(`b2_adhesiveParticle`, `adhesionStrength` per system: the gum and the mud),
`b2ParticleSystem_SetPaused`, `b2ParticleSystem_GetBufferOffsets` (positions, velocities, colours,
weights, and after the step the particle contacts and particle–body contacts), `SetParticleFlags`,
`SetParticleLifetime`, `DestroyParticle`, `CreateParticleFrom`, group state and impulses
(`b2ParticleGroup_GetStateInto`, `ApplyLinearImpulseFrom`). Bodies and joints: the pogo joint
(`b2CreatePogoJointFrom`, `b2PogoJoint_GetStateInto`), revolute joints (rope, lanterns, wheel,
see-saw), `b2Joint_GetConstraintForceInto` (the mooring rope's tension), `b2DestroyJoint`,
`b2Body_SetType` (fruit hang kinematic until knocked down), `b2Body_Enable/Disable` (the meteor pool),
`b2Shape_SetCircle` (shrinking meteors), `b2Shape_ApplyBuoyancyWithGravityFrom`,
`b2Shape_ApplyWindFrom`, `b2World_CastRayClosestFrom`, `BodyStateBuffer`, `b2World_EnableProfiling`,
the threaded `TaskSystem`, kinematic bodies driven by velocity every step (the trampoline's bed) and
the particle–body contacts of the step for splash sounds (particles moving fast into a body).
The eastern geography adds `b2_staticPressureParticle` (with `staticPressureStrength` per system, and
the particle weights read in place for the density readout), systems of light water (`density` 0.08
and 0.35), a 28-plank bridge of revolute joints whose constraint forces are read every step, 64
light boxes with their own collision category that the character's ray cast filters out
(`b2QueryFilter.maskBits`), and `SetParticleLifetime` on water splashed out of the shaft and the tube.

## Tools

- `tools/checks/` runs scripted checks in a real browser (headless Chromium-family browser via the
  DevTools protocol; `BROWSER` picks the executable, default Microsoft Edge on macOS). The game's frame
  loop is stopped and fixed steps are run from the script, so the checks are deterministic:
  - `node tools/checks/run.mjs http://localhost:5173/ traps` — on every planet, from every 0.12 rad,
    hold left and right; where she moves less than 1 m, try a jump, the other way and a pound; a
    *trap* is a spot where nothing moves her (add `?planets=ocean` to the URL for the beach planet
    alone: its shoreline, the sea surface, mid water and just above the sea floor, at varied wave
    phases, alternating the two skins). The sweep now runs the particle system of the planet under
    test (the stopped frame loop never culls them): the gum, the mud and the foam act on her. Result
    this round: 0 traps in 1218 tests on all nine planets (106 each, 370 on the beach planet); the
    last-resort unstick fired twice, both in the mud on the seasons planet; walking through the gum
    puddles from either side and after standing in them for 5 s she always moves 5 m or more in 3 s.
    (Round 2: 0 traps in 1006 tests; the committed version before that round's fix had 7 traps on the
    beach planet's hill.) Materials round: 1536 tests on all twelve planets; 0 traps on the lab,
    atelier and frost peak (106 each). The first sweep found a near-trap on the lab: a drop onto the
    open density column landed her inside the tank (jump 0.05 m, the other way 0.7 m); the column now
    has a lid and the lab sweeps clean (its "blocked but escapable" spots are the bog, the gold basin
    and the column, which she jumps over). In the full sweep one spot under the gum planet's wafer
    ledge counted as a trap (1.42 rad, with gum blobs dripping on her); swept again alone, the gum
    planet had 0 traps (its code and its field pass branch are unchanged, and the blobs' state depends
    on the time the sweep reaches it).
    The atelier's paint vats stand on legs above her head (she walks under them) and its easel lets her
    through (like the trees' trunks): the first atelier sweep had ten blocked spots at sunken vats.
  - `jumps` — standing, left and right jumps from every 0.2 rad of every planet; reports those that
    end on another planet (only the springboards and the tomato's stalk should do that). Result this
    round: none on the beach, dam, waterfall, ember, seasons, bubble-bath (the trampoline included:
    unpumped bounces die down) and gum planets; on the orange and the tomato only running jumps
    towards the tomato's stalk (the launch point) cross over (6 of 78 and 12 of 84). Mizuha's own gravity
    samples favour the planet she last stood on by 2.6 m (hysteresis), so a jump under the tomato's
    body no longer hands her over. Materials round: 0 on the lab (83 jumps), atelier (67) and frost peak
    (93; its summit stands 4.6 m up, inside the 9.5 m full-strength shell); the other planets as above,
    except one running jump on the waterfall planet that ended on the ember planet in the full sweep
    (not reproduced when the waterfall planet was swept alone; its code is unchanged).
  - `pads` — every springboard route, both ways (the tomato ↔ bubble-bath and tomato ↔ gum routes
    included). Result: all 14 land where they should, except that the ember planet → orange flight
    overshot onto the beach planet in one of three runs (the check starts from whatever state the
    running game is in, so it is not fully deterministic there; possibly a meteor's shove; the
    committed version landed on the orange in its one run). Materials round: all 20 routes land,
    the six new ones included (seasons ↔ lab ↔ atelier ↔ frost peak).
    committed version landed on the orange in its one run).
  - The eastern geography (this round): `traps` also tests the insides of the tunnel planet, the well
    planet and soft play (see *The eastern geography*): 0 traps in 1767 tests on all twelve planets
    and the 77 inside spots, every escape out within 8.8 s (the last-resort unstick fired twice in
    the whole sweep). `jumps` on the new planets: none left them (running jumps across the rope bridge
    are counted as crossings: 6 from the tunnel planet, 5–7 from the well planet); off the diving
    board 0 of 18 left soft play: every running jump towards the pit that lets go of the direction at
    take-off came down in it (from the tip, the middle and the back of the board), standing jumps
    mostly come back down on the board, jumps the other way on the board or the frame, and steering
    towards the pit all the way can carry her over the backstop onto the ground beyond; along the
    bridge 0 of 15 left. A final run of the eastern planets alone (after the last changes): 0 traps in
    549 tests, escapes out in 0.5–11.6 s. In one full
    sequential sweep one running jump off the waterfall's cliff and one on the ember planet ended on a
    neighbour (the cliff jump peaks 9–10 m above the ramp, past the waterfall's 8 m field); neither
    did in isolated runs of those planets, on the new code or the old. `pads`: all 20 routes land.
  - `boat` — mooring rope tension, snapping by each method, untying, a voyage, re-mooring.
  - `turn` — turning round: from full speed and from a walk, both ways, on several planets; the time
    to walking speed and full speed the new way, how long the skid pose showed, when her facing turned.
- `tools/checks/shot.mjs` — scripted screenshots: `node tools/checks/shot.mjs <url> <out.jpg> -e "<js>"`
  (pairs repeat; the setup is an async function body with `g`, `w` and `wait(ms)`, the frame loop
  keeps running). The eastern screenshots in `docs/screenshots/` were taken with it.
- `tools/checks/measure.mjs` — per area: `b2World_Step` mean and p95, the field pass, render CPU, fps
  and the running particles (`node tools/checks/measure.mjs <url> [areas]`), or with `--garbage` the
  JS garbage per frame from the sampling heap profiler (collected objects included), split into the
  game's own code, the box2d3-wasm glue and everything, with the top allocation sites. It clicks the
  canvas first, so the sound is running during the measurement.

- `tools/checks/latency.mjs` — input latency and the frame-time diagnosis under load: key presses or
  finger taps through the DevTools protocol, optional CPU throttling, SwiftShader or a device pixel
  ratio; prints the game's own latency numbers, fps, CPU per frame, the GPU-busy fractions, the
  diagnosis and the render scale, plus the browser's Event Timing as a cross-check (see *Input latency
  and frame pacing*).

- `tools/trace-outline.mjs` traces each planet image's alpha outline (PNG decode on `node:zlib`,
  marching squares with a transparent pad, Douglas–Peucker at ≤1% of the radius, a circle fit for
  the idealised gravity shape). For the tomato a morphological closing fills the pockets between the
  sepals and the stalk (and a small opening drops hair-thin leaf tips) for the collision outline
  only; the tool checks that the result stays within 1.2 px of the raw alpha edge on the round body.
- `G` / `?debug=1` overlays collision outlines and gravity arrows (screenshots:
  `docs/screenshots/debug-overlay-*.jpg`).
- `Renderer.skip` (bit mask, see `renderer.ts`) disables passes for profiling; `globalThis.game` and
  `globalThis.clock` are exposed for console experiments.

## Adding a planet

The bubble-bath and gum planets are the templates (the materials showcase keeps its planets' data in
`labLevel.ts` and builds them in their own files, with only small entries in the shared registries):
1. `src/level/level.ts`: its data (`LEVEL.<name>`: position, radius, gravity, features), its springboard
   routes in `LAUNCH_PADS` (both ways), a `WARPS` entry, the names in `PlanetName` and `RegionName`,
   particle budgets in `LEVEL.budget`.
2. `src/level/build<Name>.ts`: terrain (outline chain, meshes), gravity source, atmosphere, bodies,
   particle groups and emitters, returning an info object; called from `buildLevel` (`build.ts`), which
   adds the planet to `planets` (the pads then build themselves). Tag shapes with `physics.surfaceTag`
   for the footsteps.
3. `src/game.ts`: its particle system in `systems` (region centre and radius; pausing, rendering, the
   field pass and the HUD pick it up from there), its behaviour object stepped in `step()` and drawn in
   `drawWorld` / `drawOverlay` / `drawFields` (debug).
4. Sound: its key in `PLANET_KEYS` (`src/audio/music.ts`; a neighbour on the circle of fifths keeps
   the pivots short), events pushed into `sfx` from its behaviour, and a bed in the director if it has
   an ambience.
5. The checks pick the new planet up from `game.level.planets` and `game.level.pads` (and run the
   particle system of the planet's region while they test it: `regionOn` in `tools/checks/lib.js`).

The eastern planets are a template for gravity that is not a ball: a source made of boxes
(`SourceDef.boxes`), or a zone (`physics.field.zones.add…`) that overrides the blend in a region, and
for planets whose `surface(theta)` is not a simple radius (shafts and tubes: give the outer surface,
openings covered, so warps and the checks land on top).

## Layout

```
src/main.ts            boot: isolation, flavour, assets, game
src/game.ts            step/render orchestration, springboards, dam, effects
src/loop.ts            fixed timestep loop
src/perf.ts            latency stats, frame-time diagnosis, adaptive render scale
src/camera.ts          camera springs
src/input.ts, hud.ts   input and DOM HUD
src/jellies.ts         jelly characters
src/volcano.ts         ember planet: meteor shower state machine, lava, steam, obsidian
src/weather.ts         seasons planet: tree characters, wind and sink fields, rain, fruit, leaves, muddy rain
src/bubble.ts          bubble-bath planet: trampoline model and bed, tub upkeep, soap bubbles
src/gum.ts             gum planet: ledge blobs, jawbreakers, stray gum, strands, creak / snap measures
src/lab.ts             the lab: the gold pour and quench, steam and the cold dome, methane, fire, the torch, mercury
src/atelier.ts         the atelier: paint vats and spray, rubber bounces and boings, the spring hammock's wires
src/peak.ts            the frost peak: wind gusts, footprints, snowballs, the scree and its rockfall, snowflakes
src/east.ts            the eastern geography's behaviour for the game loop (and the rainbows' spray volumes)
src/bridge.ts          rope bridge: joint forces, fatigue and snapping, re-tie, handrails
src/bore.ts            tunnel planet: gravity train pump, core water upkeep, spray, whoosh
src/well.ts            well planet: levels and densities (static pressure vs plain), held dive, deep buoyancy
src/softplay.ts        soft play: soft landing, cube thuds and tidy-up, pound scatter, the column's motes
src/audio/             sound: engine (context, unlock, event channel), worklet (the synth), director
                       (game -> notes, beds, placement), music (keys, just intonation, pivots), events
src/boat.ts            mooring rope tension and snapping, untie, sailing, re-mooring
src/level/level.ts     the level as data
src/level/build.ts     builds bodies, particles, fields and meshes from it
src/level/buildWorlds.ts  the ember and seasons planets' terrain, trees, pools, mud and emitters
src/level/buildBubble.ts  the bubble-bath planet: tiles, tub, tap, trampoline pit and bed, ducks
src/level/buildGum.ts     the gum planet: candy terrain, puddles, wafer ledge, gumball machine
src/level/labLevel.ts     the materials showcase as data (positions, apparatus, budgets)
src/level/materialsKit.ts its build helpers (local frames, basins, fills)
src/level/buildLab.ts, buildAtelier.ts, buildPeak.ts   the three showcase planets
src/audio/materialSounds.ts  the showcase's sounds
src/level/east.ts         the eastern geography as data; buildEast.ts builds it (shaft, L, bridge, pit, tower)
src/physics/*          box2d loader, world/bodies, gravity fields, particles, character, wasm memory access
src/render/gpuGate.ts  GPU frame-queue guard (progress markers)
src/render/rainbow.ts  rainbows: the bow round the antisolar point, masked by spray volumes
src/physics/zones.ts   gravity zones: strip, linear interior, bend, column
src/render/*           renderer passes, batches, shaders, art atlas, character animation, effects
tools/, scripts/       outline tracer, vendor copy
public/                planet images, isolation service worker
```

Assets: `public/assets/tomato.png` and `orange.png` are from
[lunar-survey](https://birchlabs.co.uk/lunar-survey/). Everything else is drawn in code.
