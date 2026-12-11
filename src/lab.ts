// The alchemist's lab: liquid gold, steam, methane (the lab system) and mercury, water and oil (the
// mercury system, with a much stronger surface tension).
//
// - Liquid gold: b2_viscousParticle | b2_tensileParticle (thick, cohesive) and heavy in the field pass
//   (1.7x gravity). The crucible stands upright on its burner; E (or the HUD button) tips it towards the
//   tub, it pours a ladleful and rights itself. The tub starts full of gold nuggets (b2_powderParticle,
//   drawn as crisp gold grains). Where molten gold touches water (the step's particle contacts, the
//   lava -> obsidian pattern of volcano.ts) it freezes into a nugget and the water turns into steam.
//   Gold elsewhere cools in the air: its heat is kept in its colour's blue byte (no extra buffer), which
//   a slice of the gold loses every step; cold gold sets into a lump: b2_gumParticle, so it bonds to
//   the set gold it touches (the lab system's gum is stiff and elastic), drawn as cast metal. Hot gold that touches a nugget
//   melts it back into liquid (the heat shared between them), so a pour onto the heap pools on it and
//   runs before it sets. Nuggets in the tub stay; gold outside it (spilt, scattered, carried off) gets
//   a lifetime, and while there is less gold than the tub's starting fill, nuggets drop back in from a
//   spout under the dome.
// - Steam: water flagged as steam (b2_waterParticle, 0.55x gravity upwards, air drag, a lifetime) rises
//   into the cold glass dome over the basin; where it reaches the glass it condenses back into a water
//   drop that falls into the basin: a water cycle. The cold tap is off until she turns it on (E at it).
// - Methane: bubbles from the bog's floor (a gas: a little upward gravity, drag, a lifetime), rises
//   through the bog water, breaks the surface with a bloop and drifts in a faint haze. Near a flame (the
//   crucible's burner, the torch once lit, molten gold) it ignites: it becomes flame for a moment
//   (rising fast) and the fire spreads through the rest of the cloud from flame to methane nearby.
// - The torch: lit by the wand (cast at its head) or E, put out by water (the wand's water spell).
// - Mercury: b2_tensileParticle in a system with a very high surface tension and 2x gravity: it beads,
//   sinks through water, lies under the water in the density column (and oil, 0.55x gravity, floats on
//   top), and the steel bolts in the dish float on it. It plinks when it is stirred.
import type { Physics } from './physics/physics';
import type { Particles } from './physics/particles';
import type { Witch } from './physics/character';
import { fillLab, type LabInfo } from './level/buildLab';
import { MAT_FLAME, MAT_GOLD, MAT_GOLD_LUMP, MAT_MERCURY, MAT_METHANE, MAT_NUGGET, MAT_STEAM, MAT_WATER } from './physics/materials';
import { SpriteMode, type SpriteBatch } from './render/batches';
import type { Sparkles } from './render/effects';
import { clock } from './math';
import { Sfx, sfx } from './audio/events';

/** flames tracked per step for the spread (positions) */
const MAX_FLAMES = 64;
/** cast gold's red byte (molten gold's is 255: the composite tells them apart by it) */
const LUMP_RED = 150;

export class Lab {
  /** gold in play (molten, nuggets), basin water, steam, methane, flames after the last step */
  molten = 0;
  nuggets = 0;
  basinWater = 0;
  /** all the lab's water (basin, bog, spills): the tap never adds more than the lab started with */
  totalWater = 0;
  steam = 0;
  methane = 0;
  flames = 0;
  /** totals since the start (for the checks and the stats) */
  quenched = 0;
  condensed = 0;
  ignited = 0;
  torchLit = false;
  // (timers start as fractions: a field first stored as a small integer and later as a fraction changes
  // its representation, which deoptimises the code using it)
  private torchTime = 0.5;
  private wandOnTorch = 0.5;
  /** seconds since the crucible was tipped (-1: upright, at rest) */
  private tip = -1.5;
  /** the cold tap runs (E at it, or the HUD button) */
  tapOn = false;
  /** the tap was turned (for the HUD button's label) */
  onTap: (() => void) | null = null;
  private bubbleTimer = 1.25;
  private bounceCooldown = 0.5;
  private seed = 31337;
  private scan = 0;
  /** nuggets in the tub by height (the last step's), and grains marked to expire */
  private readonly hist = new Int32Array(32);
  private marked = 0;
  private readonly flameXY = new Float32Array(MAX_FLAMES * 2);
  private flameN = 0;
  private near = 0;
  /** mercury stirred (particles moving fast) and the bolts' last speeds */
  stirred = 0;
  private readonly boltSpeed: Float32Array;
  private readonly v = new Float64Array(2);

  constructor(private readonly physics: Physics, private readonly lab: Particles, private readonly hg: Particles, readonly info: LabInfo,
    private readonly witch: Witch, private readonly sparkles: Sparkles, private readonly smoke: Sparkles) {
    fillLab(lab, hg, info);
    this.torchTime = 0;
    this.wandOnTorch = 0;
    this.tip = -1;
    this.bounceCooldown = 0;
    this.boltSpeed = new Float32Array(info.bolts.length);
    lab.onStep = () => this.labStep();
    hg.onStep = () => this.mercuryStep();
  }

  private rand(): number {
    this.seed = (Math.imul(this.seed, 1664525) + 1013904223) >>> 0;
    return this.seed / 4294967296;
  }

  /** everything back as it was (the context button) */
  reset(): void {
    const b2 = this.physics.b2;
    for (const s of [this.lab, this.hg]) {
      const n = b2.b2ParticleSystem_GetParticleCount(s.systemId);
      for (let i = 0; i < n; i++) b2.b2ParticleSystem_DestroyParticle(s.systemId, i);
    }
    fillLab(this.lab, this.hg, this.info);
    this.torchLit = false;
    this.tip = -1;
    this.setTilt(0);
    this.info.crucible.rate = 0;
    this.setTap(false);
    const a = sfx.a;
    a[0] = this.info.planet.cx;
    a[1] = this.info.planet.cy;
    a[2] = 1;
    sfx.push(Sfx.Refill);
  }

  /** which apparatus she stands by: 1 the crucible, 2 the torch, 3 the tap, 0 none */
  private nearWhat(): number {
    const w = this.witch, info = this.info;
    let dx = w.x - info.burnerX, dy = w.y - info.burnerY;
    if (dx * dx + dy * dy < 2.4 * 2.4) return 1;
    dx = w.x - info.torchX;
    dy = w.y - info.torchY;
    if (dx * dx + dy * dy < 2.6 * 2.6) return 2;
    dx = w.x - info.tapX;
    dy = w.y - info.tapY;
    if (dx * dx + dy * dy < 1.8 * 1.8) return 3;
    return 0;
  }

  /** E / ✋: tip the crucible, light / put out the torch, or turn the tap; true if used */
  use(): boolean {
    if (this.lab.paused) return false;
    if (this.near === 1) return this.tipCrucible();
    if (this.near === 2) {
      this.setTorch(!this.torchLit);
      return true;
    }
    if (this.near === 3) {
      this.setTap(!this.tapOn);
      return true;
    }
    return false;
  }

  prompt(): string {
    if (this.near === 1) return this.tip < 0 ? 'E / ✋ tip the crucible' : '';
    if (this.near === 2) return this.torchLit ? 'E / ✋ put the torch out' : 'E / ✋ light the torch (or cast at it)';
    if (this.near === 3) return this.tapOn ? 'E / ✋ turn the tap off' : 'E / ✋ turn the tap on';
    return '';
  }

  /** tip the crucible (it pours a ladleful and rights itself); false while it is already tipping */
  tipCrucible(): boolean {
    if (this.tip >= 0) return false;
    this.tip = 0;
    return true;
  }

  setTap(on: boolean): void {
    if (on === this.tapOn) return;
    this.tapOn = on;
    if (this.onTap) this.onTap();
  }

  /** the pot's angle off upright (negative: towards the tub), and the spout's emitter following it */
  private setTilt(a: number): void {
    const info = this.info, physics = this.physics, r = physics.r;
    const ang = info.potAngle + a * info.potSide, c = Math.cos(ang), s = Math.sin(ang);
    r[0] = info.potX;
    r[1] = info.potY;
    r[2] = c;
    r[3] = s;
    physics.setTransform(info.pot);
    const e = info.crucible;
    e.x = info.potX + c * info.lipX - s * info.lipY;
    e.y = info.potY + s * info.lipX + c * info.lipY;
    // out of the spout, past the pot's rim (tipped: down and out over the tub)
    const k = info.potSide, dx = c * k - s * 0.35, dy = s * k + c * 0.35, l = Math.sqrt(dx * dx + dy * dy);
    e.dx = dx / l;
    e.dy = dy / l;
  }

  private setTorch(on: boolean): void {
    if (on === this.torchLit) return;
    this.torchLit = on;
    this.torchTime = 0;
    const a = sfx.a;
    a[0] = this.info.torchX;
    a[1] = this.info.torchY;
    a[2] = 1;
    a[3] = on ? 1 : 0;
    sfx.push(Sfx.Torch);
    for (let k = 0; k < 16; k++) {
      const e = on ? this.sparkles.a : this.smoke.a;
      const ang = (k / 16) * 6.2831853;
      e[0] = this.info.torchX;
      e[1] = this.info.torchY;
      e[2] = Math.cos(ang) * (on ? 2.5 : 0.8);
      e[3] = Math.sin(ang) * (on ? 2.5 : 0.8);
      e[4] = on ? 0.5 : 1.2;
      e[5] = on ? 0.1 : 0.3;
      e[6] = on ? 255 : 200;
      e[7] = on ? 180 : 200;
      e[8] = on ? 80 : 205;
      if (on) this.sparkles.emit();
      else this.smoke.emit();
    }
  }

  /** before the step: the crucible's pour, the bog's bubbles, the torch and the wand, gold bounces her */
  step(): void {
    const lab = this.lab;
    this.near = lab.paused ? 0 : this.nearWhat();
    if (lab.paused) return;
    const dt = clock[1], info = this.info, physics = this.physics;
    // the crucible: tipped (E), it swings over, pours a ladleful while it is past ~50 degrees, and rights itself
    if (this.tip >= 0) {
      const t = (this.tip += dt);
      let a: number;
      if (t < 0.7) {
        const k = t / 0.7;
        a = -1.2 * k * k * (3 - 2 * k);
      } else if (t < 2.3) a = -1.2;
      else if (t < 3.2) {
        const k = (t - 2.3) / 0.9;
        a = -1.2 * (1 - k * k * (3 - 2 * k));
      } else {
        a = 0;
        this.tip = -1;
      }
      this.setTilt(a);
      info.crucible.rate = a < -0.85 ? 55 : 0;
    } else info.crucible.rate = 0;
    // the cold tap, while it is on (water that spills out of the tub soaks away; counting all the lab's
    // water, the tap pauses rather than flooding the planet)
    const waterCap = (info.waterTarget + info.fills.bog.length / 2) * 1.02;
    info.tap.rate = this.tapOn && this.totalWater < waterCap ? 22 : 0;
    // stray gold that expired comes back: nuggets dropping into the tub from under the dome
    info.respawn.rate = this.molten + this.nuggets < info.goldTarget ? 14 : 0;
    // the bog: a few methane bubbles from its floor every now and then
    this.bubbleTimer -= dt;
    if (this.bubbleTimer <= 0) {
      this.bubbleTimer = 0.35 + this.rand() * 0.6;
      if (this.methane < 150) this.bubble();
    }
    // the torch: the wand lights it (casting at its head), it burns for a while
    if (this.torchLit) {
      this.torchTime += dt;
      if (this.torchTime > 40) this.setTorch(false);
    } else if (physics.attractMode !== 0) {
      const dx = physics.attractX - info.torchX, dy = physics.attractY - info.torchY;
      if (dx * dx + dy * dy < 0.8 * 0.8) {
        this.wandOnTorch += dt;
        if (this.wandOnTorch > 0.25) this.setTorch(true);
      } else this.wandOnTorch = 0;
    } else this.wandOnTorch = 0;
    // molten gold bounces her out (like lava): she never gets hurt
    if (this.bounceCooldown > 0) this.bounceCooldown -= dt;
    this.drift(dt);
  }

  /** a methane bubble: a few gas particles on the bog's floor */
  private bubble(): void {
    const info = this.info, P = info.planet, ea = this.lab.emitArgs;
    // (over the bog's flat floor: its walls start a third of the way in from the edge)
    const t = info.bogAngle + (Math.random() * 2 - 1) * info.bogHalf * 0.55;
    const r = info.bogBottom + 0.16;
    const n = 3 + ((Math.random() * 3) | 0);
    for (let i = 0; i < n; i++) {
      const rr = r + i * 0.05;
      ea[0] = P.cx + Math.cos(t) * rr + (Math.random() - 0.5) * 0.08;
      ea[1] = P.cy + Math.sin(t) * rr + (Math.random() - 0.5) * 0.08;
      ea[2] = Math.cos(t) * 0.4;
      ea[3] = Math.sin(t) * 0.4;
      ea[4] = 200;
      ea[5] = 225;
      ea[6] = 120;
      ea[7] = MAT_METHANE;
      ea[8] = 0;
      ea[9] = 11 + (i & 3);
      this.lab.emit();
    }
  }

  /** methane above the bog drifts and spreads (a gentle swirl of the air), velocities written in place */
  private drift(dt: number): void {
    const sys = this.lab;
    if (this.methane === 0) return;
    const mem = this.physics.mem, f32 = mem.f32, u8 = mem.u8, n = sys.count, t = clock[2];
    const P = this.info.planet, level = this.info.bogLevel + 0.1;
    let touched = 0;
    for (let i = 0; i < n; i++) {
      if (u8[sys.colors + (i << 2) + 3] !== MAT_METHANE) continue;
      const x = f32[sys.positions + 2 * i], y = f32[sys.positions + 2 * i + 1];
      const px = x - P.cx, py = y - P.cy;
      if (px * px + py * py < level * level) continue;
      // a divergence-free swirl (the curl of a sum of sines), a few metres across
      const sx = Math.sin(1.3 * x + 0.7 * t) * Math.cos(1.1 * y - 0.5 * t);
      const sy = -Math.cos(1.3 * x + 0.7 * t) * Math.sin(1.1 * y - 0.5 * t);
      f32[sys.velocities + 2 * i] += sx * 1.2 * dt;
      f32[sys.velocities + 2 * i + 1] += sy * 1.2 * dt;
      touched++;
    }
    if (touched > 0) this.physics.b2.b2ParticleSystem_MarkVelocitiesDirty(sys.systemId);
  }

  /** after the lab's step: gold meets water, steam meets the cold glass, methane meets fire */
  private labStep(): void {
    const sys = this.lab, info = this.info, P = info.planet, b2 = this.physics.b2, w = this.witch;
    const mem = this.physics.mem, f32 = mem.f32, u8 = mem.u8, i32 = mem.i32;
    const n = sys.count, colors = sys.colors, pos = sys.positions;
    const flags = sys.flags;
    // ---------------------------------------------------------------- a pass over the particles
    let molten = 0, nuggets = 0, basin = 0, water = 0, steam = 0, methane = 0, flames = 0, goldNear = 0, condense = 6, ignite = 0;
    let fn = 0, pops = 0, popX = 0, popY = 0;
    const bc = Math.cos(info.basinAngle), bs = Math.sin(info.basinAngle), bCos = Math.cos(info.basinHalf * 1.2), bTop = info.waterLevel + 0.6;
    const gc = Math.cos(info.bogAngle), gs = Math.sin(info.bogAngle), gCos = Math.cos(info.bogHalf * 1.1);
    const dx0 = info.domeX, dy0 = info.domeY, dr = info.domeR;
    const tx = info.torchX, ty = info.torchY, bx = info.burnerX, by = info.burnerY;
    const torch = this.torchLit;
    // the tub pays for a pour: while more gold is kept than the tub's fill, the grains at the bottom of
    // the tub go (below this line, from last step's height histogram), so a lump cast on top stays and
    // the heap settles under it
    const hist = this.hist, histLo = info.waterLevel - 1.6, histK = 32 / (bTop - histLo), deep = info.waterLevel - 0.5;
    let over = this.molten + this.nuggets - this.marked - info.goldTarget * 1.05, low = -1;
    if (over > 0) {
      for (let k = 0; k < 32 && over > 0; k++) {
        over -= hist[k];
        low = histLo + (k + 1) / histK;
      }
    }
    hist.fill(0);
    let marked = 0;
    const slice = (n >> 3) + 1;
    const end = this.scan + slice > n ? n : this.scan + slice;
    const wx = w.x, wy = w.y;
    for (let i = 0; i < n; i++) {
      const co = colors + (i << 2);
      const mat = u8[co + 3];
      const x = f32[pos + 2 * i], y = f32[pos + 2 * i + 1];
      if (mat === MAT_GOLD) {
        molten++;
        const ex = x - wx, ey = y - wy;
        if (ex * ex + ey * ey < 0.7 * 0.7) goldNear++;
        // cooling in the air: the heat is the colour's blue byte
        if (i >= this.scan && i < end) {
          const heat = u8[co + 2];
          if (heat > 14) u8[co + 2] = heat - 1;
          else this.cast(i, co);
        }
        continue;
      }
      if (mat === MAT_NUGGET || mat === MAT_GOLD_LUMP) {
        nuggets++;
        // a grain in the tub stays; outside it gets a lifetime (blue byte 1 marks it: nugget and cast gold
        // shades keep that byte at 30..60), and is kept again only once it is deep in the tub. Blue byte 2:
        // taken from the bottom of the tub to pay for a pour (on its way out)
        const px = x - P.cx, py = y - P.cy, d = Math.sqrt(px * px + py * py);
        const tag = u8[co + 2];
        if (tag === 2) {
          marked++;
          continue;
        }
        const sector = px * bc + py * bs > bCos * d;
        const inTub = sector && (tag === 1 ? d < deep : d < bTop);
        if (tag === 1) marked++;
        else if (inTub) {
          if (d < low) {
            u8[co + 2] = 2;
            b2.b2ParticleSystem_SetParticleLifetime(sys.systemId, i, 0.2 + (i & 3) * 0.1);
            marked++;
            continue;
          }
          let k = ((d - histLo) * histK) | 0;
          k = k < 0 ? 0 : k > 31 ? 31 : k;
          hist[k]++;
        }
        if (!inTub) {
          if (tag !== 1) {
            u8[co + 2] = 1;
            b2.b2ParticleSystem_SetParticleLifetime(sys.systemId, i, 20 + (i & 7));
          }
        } else if (tag === 1) {
          u8[co + 2] = 40 + (i & 15);
          b2.b2ParticleSystem_SetParticleLifetime(sys.systemId, i, 0);
        }
        continue;
      }
      if (mat === MAT_WATER) {
        const px = x - P.cx, py = y - P.cy, d = Math.sqrt(px * px + py * py);
        water++;
        const inBasin = px * bc + py * bs > bCos * d;
        if (d < bTop && inBasin) basin++;
        // spilt over the rim (outside the basin and the bog): it soaks away, and the tap makes it up
        else if (!inBasin && u8[co + 2] !== 254 && px * gc + py * gs <= gCos * d) {
          u8[co + 2] = 254;
          b2.b2ParticleSystem_SetParticleLifetime(sys.systemId, i, 2 + (i & 3) * 0.25);
        }
        // water on the lit torch puts it out
        if (torch) {
          const ex = x - tx, ey = y - ty;
          if (ex * ex + ey * ey < 0.35 * 0.35) this.setTorch(false);
        }
        continue;
      }
      if (mat === MAT_STEAM) {
        steam++;
        // steam that reaches the cold glass condenses into a drop
        const ex = x - dx0, ey = y - dy0, d2 = ex * ex + ey * ey;
        if (condense > 0 && d2 < dr * dr && d2 > (dr - 0.42) * (dr - 0.42)) {
          let a = Math.atan2(ey, ex) - info.domeA0;
          a = a < 0 ? a + 6.283185307 : a;
          if (a < info.domeA1 - info.domeA0) {
            condense--;
            u8[co] = 70;
            u8[co + 1] = 160;
            u8[co + 2] = 255;
            u8[co + 3] = MAT_WATER;
            b2.b2ParticleSystem_SetParticleFlags(sys.systemId, i, flags.b2_waterParticle | flags.b2_tensileParticle);
            b2.b2ParticleSystem_SetParticleLifetime(sys.systemId, i, 0);
            this.condensed++;
            if ((this.condensed & 3) === 0) {
              const s = sfx.a;
              s[0] = x;
              s[1] = y;
              s[2] = 0.5;
              sfx.push(Sfx.Condense);
            }
          }
        }
        continue;
      }
      if (mat === MAT_FLAME) {
        flames++;
        if (fn < MAX_FLAMES) {
          this.flameXY[2 * fn] = x;
          this.flameXY[2 * fn + 1] = y;
          fn++;
        }
        continue;
      }
      if (mat === MAT_METHANE) {
        methane++;
        // a bubble breaking the bog's surface
        const px = x - P.cx, py = y - P.cy, d = Math.sqrt(px * px + py * py);
        if (d > info.bogLevel - 0.04 && d < info.bogLevel + 0.08 && px * gc + py * gs > gCos * d) {
          pops++;
          popX = x;
          popY = y;
        }
        // fire nearby (the torch, the burner) sets it alight
        let ex = x - bx, ey = y - by;
        let hot = ex * ex + ey * ey < 0.7 * 0.7;
        if (!hot && torch) {
          ex = x - tx;
          ey = y - ty;
          hot = ex * ex + ey * ey < 0.75 * 0.75;
        }
        if (hot && ignite < 24) {
          this.light(i, co);
          ignite++;
        }
      }
    }
    this.scan = end >= n ? 0 : end;
    // fire spreads from the flames of the last step to the methane round them
    if (this.flameN > 0 && methane > 0) {
      for (let i = 0; i < n && ignite < 30; i++) {
        const co = colors + (i << 2);
        if (u8[co + 3] !== MAT_METHANE) continue;
        const x = f32[pos + 2 * i], y = f32[pos + 2 * i + 1];
        for (let k = 0; k < this.flameN; k++) {
          const ex = x - this.flameXY[2 * k], ey = y - this.flameXY[2 * k + 1];
          if (ex * ex + ey * ey < 0.85 * 0.85) {
            this.light(i, co);
            ignite++;
            break;
          }
        }
      }
    }
    this.flameN = fn;
    // ---------------------------------------------------------------- contacts: gold on water, gold on methane
    const o = sys.offsetsIndex, S = sys.slot;
    const contacts = i32[o + S.contacts] >> 2;
    const count = i32[o + S.contactCount];
    const W = b2.B2_PARTICLE_CONTACT_WORDS;
    let budget = 8, qx = 0, qy = 0, quench = 0, melt = 0;
    if (molten > 0) {
      for (let c = 0; c < count && budget > 0; c++) {
        const k = contacts + c * W;
        const a = i32[k], b = i32[k + 1];
        if (a >= n || b >= n) continue;
        const ma = u8[colors + (a << 2) + 3], mb = u8[colors + (b << 2) + 3];
        let gold = -1, other = -1;
        if (ma === MAT_GOLD) { gold = a; other = b; } else if (mb === MAT_GOLD) { gold = b; other = a; } else continue;
        const mo = u8[colors + (other << 2) + 3];
        if (mo === MAT_WATER) {
          budget--;
          this.freeze(gold, colors + (gold << 2));
          // the water flashes into steam
          const wo = colors + (other << 2);
          u8[wo] = 236;
          u8[wo + 1] = 240;
          u8[wo + 2] = 248;
          u8[wo + 3] = MAT_STEAM;
          b2.b2ParticleSystem_SetParticleFlags(sys.systemId, other, flags.b2_waterParticle);
          b2.b2ParticleSystem_SetParticleLifetime(sys.systemId, other, 7 + (other & 3));
          quench++;
          qx = f32[pos + 2 * gold];
          qy = f32[pos + 2 * gold + 1];
        } else if ((mo === MAT_NUGGET || mo === MAT_GOLD_LUMP) && melt < 12) {
          // hot gold melts the grain it touches: the two share the heat
          const go = colors + (gold << 2), no = colors + (other << 2);
          const heat = u8[go + 2];
          // (only the hottest gold melts what it lands on, and melting costs it: the top of the heap melts,
          // not the whole tub)
          if (heat >= 70) {
            melt++;
            const shared = heat - 14;
            u8[go + 2] = shared;
            u8[no] = info.goldColor[0];
            u8[no + 1] = info.goldColor[1];
            u8[no + 2] = shared - 6;
            u8[no + 3] = MAT_GOLD;
            b2.b2ParticleSystem_SetParticleFlags(sys.systemId, other, flags.b2_viscousParticle | flags.b2_tensileParticle);
            b2.b2ParticleSystem_SetParticleLifetime(sys.systemId, other, 0);
          }
        } else if (mo === MAT_METHANE && ignite < 30) {
          this.light(other, colors + (other << 2));
          ignite++;
        }
      }
    }
    if (quench > 0) {
      this.quenched += quench;
      const s = sfx.a;
      s[0] = qx;
      s[1] = qy;
      s[2] = quench / 6;
      sfx.push(Sfx.Quench);
      const pa = this.smoke.a;
      pa[0] = qx;
      pa[1] = qy;
      pa[2] = (this.rand() - 0.5) * 0.6;
      pa[3] = 0;
      pa[4] = 1.3;
      pa[5] = 0.35;
      pa[6] = 240;
      pa[7] = 244;
      pa[8] = 250;
      this.smoke.emit();
    }
    if (ignite > 0) {
      this.ignited += ignite;
      const s = sfx.a;
      s[0] = this.flameN > 0 ? this.flameXY[0] : tx;
      s[1] = this.flameN > 0 ? this.flameXY[1] : ty;
      s[2] = ignite / 18;
      sfx.push(Sfx.Ignite);
    }
    // (one bloop now and then, not one per bubble)
    if (pops > 0 && this.rand() < 0.12) {
      const s = sfx.a;
      s[0] = popX;
      s[1] = popY;
      s[2] = pops > 3 ? 1 : pops / 3;
      sfx.push(Sfx.BogBubble);
    }
    this.molten = molten;
    this.nuggets = nuggets;
    this.marked = marked;
    this.basinWater = basin;
    this.totalWater = water;
    this.steam = steam;
    this.methane = methane;
    this.flames = flames;
    // molten gold under her: a bounce out and a singe puff (she never gets hurt)
    if (goldNear >= 4 && this.bounceCooldown <= 0) {
      this.bounceCooldown = 0.7;
      w.bounceQueued = 10;
      const s = sfx.a;
      s[0] = w.x;
      s[1] = w.y;
      s[2] = 1;
      sfx.push(Sfx.Singe);
    }
  }

  /** molten gold sets in the air: cast gold, gum bonded to the set gold it touches (a lump) */
  private cast(i: number, co: number): void {
    const u8 = this.physics.mem.u8, sys = this.lab;
    const shade = (i * 13) & 15;
    u8[co] = LUMP_RED;
    u8[co + 1] = 104 + shade;
    u8[co + 2] = 30 + shade;
    u8[co + 3] = MAT_GOLD_LUMP;
    this.physics.b2.b2ParticleSystem_SetParticleFlags(sys.systemId, i, sys.flags.b2_gumParticle);
  }

  /** gold quenched in water freezes into a nugget (a loose powder grain) */
  private freeze(i: number, co: number): void {
    const b2 = this.physics.b2, u8 = this.physics.mem.u8, sys = this.lab;
    const shade = (i * 13) & 31;
    u8[co] = 230 + (shade >> 2);
    u8[co + 1] = 170 + shade;
    u8[co + 2] = 40 + (shade >> 1);
    u8[co + 3] = MAT_NUGGET;
    b2.b2ParticleSystem_SetParticleFlags(sys.systemId, i, sys.flags.b2_powderParticle);
    // (no lifetime: in the tub it stays, outside it the next pass gives it one)
  }

  /** methane catches fire: a short-lived flame that rises fast */
  private light(i: number, co: number): void {
    const u8 = this.physics.mem.u8, b2 = this.physics.b2, sys = this.lab;
    u8[co] = 255;
    u8[co + 1] = 150 + ((i * 7) & 63);
    u8[co + 2] = 40;
    u8[co + 3] = MAT_FLAME;
    b2.b2ParticleSystem_SetParticleLifetime(sys.systemId, i, 1);
  }

  /** after the mercury system's step: stirred mercury plinks, bolts dropping in */
  private mercuryStep(): void {
    const sys = this.hg, mem = this.physics.mem, f32 = mem.f32, u8 = mem.u8, n = sys.count;
    let fast = 0, sx = 0, sy = 0;
    for (let i = 0; i < n; i += 2) {
      if (u8[sys.colors + (i << 2) + 3] !== MAT_MERCURY) continue;
      const vx = f32[sys.velocities + 2 * i], vy = f32[sys.velocities + 2 * i + 1];
      if (vx * vx + vy * vy > 2.4 * 2.4) {
        fast++;
        sx += f32[sys.positions + 2 * i];
        sy += f32[sys.positions + 2 * i + 1];
      }
    }
    this.stirred = fast;
    if (fast >= 12 && this.rand() < 0.12) {
      const a = sfx.a;
      a[0] = sx / fast;
      a[1] = sy / fast;
      a[2] = fast / 40;
      sfx.push(Sfx.Mercury);
    }
    const bolts = this.info.bolts, xf = this.physics.xf, v = this.v;
    for (let k = 0; k < bolts.length; k++) {
      this.physics.velocity(bolts[k], v);
      const sp = Math.sqrt(v[0] * v[0] + v[1] * v[1]);
      if (this.boltSpeed[k] > 2.5 && sp < this.boltSpeed[k] * 0.5) {
        const a = sfx.a;
        a[0] = xf[4 * bolts[k].index];
        a[1] = xf[4 * bolts[k].index + 1];
        a[2] = this.boltSpeed[k] / 6;
        sfx.push(Sfx.Mercury);
      }
      this.boltSpeed[k] = sp;
    }
  }

  /** the gases and flames (over the fluid pass): steam puffs, a faint methane shimmer, flames */
  renderGas(b: SpriteBatch): void {
    const sys = this.lab;
    if (sys.paused) return;
    const mem = this.physics.mem, f32 = mem.f32, u8 = mem.u8, n = sys.count, time = clock[2];
    const P = this.info.planet, level2 = this.info.bogLevel * this.info.bogLevel;
    if (this.steam + this.methane + this.flames > 0) {
      for (let i = 0; i < n; i++) {
        const mat = u8[sys.colors + (i << 2) + 3];
        if (mat !== MAT_STEAM && mat !== MAT_METHANE && mat !== MAT_FLAME) continue;
        const x = f32[sys.positions + 2 * i], y = f32[sys.positions + 2 * i + 1];
        if (mat === MAT_STEAM) {
          const q = b.args(SpriteMode.Mist, 240, 244, 252, 150);
          q[0] = x;
          q[1] = y;
          q[2] = q[3] = 0.6 + 0.1 * Math.sin(time * 3 + i);
          q[4] = 0;
          b.centred();
        } else if (mat === MAT_METHANE) {
          const px = x - P.cx, py = y - P.cy;
          if (px * px + py * py < level2) {
            // under the bog's surface: a bubble
            const q = b.args(SpriteMode.Bubble, 220, 255, 200, 230);
            q[11] = (i * 0.37) % 1;
            q[0] = x;
            q[1] = y;
            q[2] = q[3] = 0.09;
            q[4] = 0;
            b.centred();
          } else {
            // in the air: mostly invisible, a faint greenish shimmer that breathes
            const q = b.args(SpriteMode.Mist, 190, 225, 140, (90 + 60 * Math.sin(time * 4 + i * 1.7)) | 0);
            q[0] = x;
            q[1] = y;
            q[2] = q[3] = 0.32;
            q[4] = 0;
            b.centred();
          }
        } else {
          const q = b.args(SpriteMode.Glow, 255, u8[sys.colors + (i << 2) + 1], 60, 255);
          q[0] = x;
          q[1] = y;
          q[2] = q[3] = 0.55 + 0.15 * Math.sin(time * 30 + i);
          q[4] = 0;
          b.centred();
          const q2 = b.args(SpriteMode.Glow, 120, 170, 255, 120);
          q2[0] = x;
          q2[1] = y;
          q2[2] = q2[3] = 0.25;
          q2[4] = 0;
          b.centred();
        }
      }
    }
    // the burner under the crucible, and the torch when lit: flickering flames
    // (flameAt's numbers go through a register: doubles passed to a call V8 does not inline are boxed)
    const fa = this.fa;
    fa[3] = time;
    if (this.torchLit) {
      fa[0] = this.info.torchX;
      fa[1] = this.info.torchY;
      fa[2] = 0.9;
      this.flameAt(b);
    }
    fa[0] = this.info.burnerX;
    fa[1] = this.info.burnerY;
    fa[2] = 0.45;
    this.flameAt(b);
  }

  /** flameAt() arguments: x, y, size, time */
  private readonly fa = new Float64Array(4);

  private flameAt(b: SpriteBatch): void {
    const P = this.info.planet, fa = this.fa;
    const x = fa[0], y = fa[1], s = fa[2], time = fa[3];
    const ux = (x - P.cx) / P.radius, uy = (y - P.cy) / P.radius;
    const ul = Math.sqrt(ux * ux + uy * uy) || 1;
    const fl = 0.85 + 0.15 * Math.sin(time * 17) + 0.08 * Math.sin(time * 29 + 1);
    let q = b.args(SpriteMode.Glow, 255, 120, 30, 220);
    q[0] = x + (ux / ul) * s * 0.25;
    q[1] = y + (uy / ul) * s * 0.25;
    q[2] = q[3] = s * 1.6 * fl;
    q[4] = 0;
    b.centred();
    q = b.args(SpriteMode.Glow, 255, 210, 90, 255);
    q[0] = x + (ux / ul) * s * 0.35;
    q[1] = y + (uy / ul) * s * 0.35;
    q[2] = q[3] = s * 0.8 * fl;
    q[4] = 0;
    b.centred();
    q = b.args(SpriteMode.Glow, 255, 250, 220, 255);
    q[0] = x + (ux / ul) * s * 0.2;
    q[1] = y + (uy / ul) * s * 0.2;
    q[2] = q[3] = s * 0.35;
    q[4] = 0;
    b.centred();
  }
}
