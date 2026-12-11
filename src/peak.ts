// The frost peak's behaviour: snow and a gravel scree (both b2_powderParticle grains in one system with
// larger particles, 0.075 m; their differences come from the field pass and from here).
//
// - Gravel is heavy (1.3x gravity) and held by static friction while it rests (MAT_REST: settled grains
//   slower than 0.75 m/s are damped hard), so the scree keeps its slope until something shoves it: her
//   feet, a ground pound, the wand. Then it slides as a powder avalanche, crunching (the sound follows
//   the sliding grains). Gravel that ends up off the scree (the talus at its foot) gets a lifetime and a
//   rockfall at the top of the scree tops it up again.
// - Snow is light (0.55x gravity, air drag) and held at rest the same way, so it lies in a layer and
//   keeps the dents her boots press into it (every step the grains under her feet are pushed down and
//   aside: footprints), slows her a little, squeaks underfoot and is drawn over her boots (she sinks in).
//   Clouds snow on the summit (lifetimes keep the count bounded) and a mountain wind gusts over the
//   summit now and then (a wind source in the field pass): it carries the loose and falling snow down
//   the west flank into the hollow at its foot, where it drifts.
// - Snowballs: holding the pull spell on the snow gathers it; once enough is packed under the cursor it
//   becomes a snowball (the loose grains are replaced by an elastic solid group), which the pull carries
//   and the push throws. A snowball that hits something hard bursts back into loose snow.
//
// Per step work is one pass over the peak's particles (only while the region runs), in typed arrays and
// numbers; nothing is allocated except when a snowball is packed (a rare event).
import type { b2ParticleGroupId } from 'liquidfun3-wasm';
import type { Physics } from './physics/physics';
import type { Particles } from './physics/particles';
import type { Witch } from './physics/character';
import { Wind, WIND_STRIDE } from './physics/gravity';
import { fillPeak, SNOW_COLOR, GRAVEL_COLOR, type PeakInfo } from './level/buildPeak';
import { discFill } from './level/materialsKit';
import { MAT_GRAVEL, MAT_SNOW, MAT_SNOWBALL, MAT_SNOWFLAKE, Surface } from './physics/materials';
import { SpriteMode, type SpriteBatch } from './render/batches';
import type { Sparkles } from './render/effects';
import { clock } from './math';
import { Sfx, sfx } from './audio/events';

const MAX_BALLS = 3;

export class Peak {
  /** what is under her feet here (Surface.Snow / Surface.Gravel / 0), for the footsteps */
  underfoot = 0;
  /** gravel on the scree, gravel sliding, snow and gravel under her feet (after the last step) */
  scree = 0;
  sliding = 0;
  snowAtFeet = 0;
  gravelAtFeet = 0;
  /** the mountain wind: 0..1 (animated), and its wind source index */
  gust = 0.5;
  readonly wind: number;
  private gustTimer = 6.5;
  private gustPhase = 0;
  private readonly balls: (b2ParticleGroupId | null)[] = [];
  private readonly ballAge = new Float32Array(MAX_BALLS);
  private readonly ballSpeed = new Float32Array(MAX_BALLS);
  ballsMade = 0;
  ballsBurst = 0;
  /** snow under the cursor while the pull is held: count, centroid, how long */
  private gathered = 0;
  private gatherX = 0.5;
  private gatherY = 0.5;
  private gatherTime = 0.5;
  private scan = 0;
  private seed = 4711;
  private readonly rockfall;
  private readonly screeTarget: number;

  constructor(private readonly physics: Physics, private readonly sys: Particles, readonly info: PeakInfo,
    private readonly witch: Witch, private readonly sparkles: Sparkles) {
    fillPeak(sys, info);
    for (let k = 0; k < MAX_BALLS; k++) this.balls.push(null);
    this.gust = 0;
    this.gatherTime = 0;
    this.screeTarget = info.fills.gravel.length / 2;
    const P = info.planet;
    // the mountain wind: from just east of the summit, blowing over it and down the west flank
    const t = info.summitAngle - 0.32;
    const r = P.surface(t) + 1.4;
    const field = physics.field;
    this.wind = field.addWind(P.cx + Math.cos(t) * r, P.cy + Math.sin(t) * r, 11, 0.55, 6.5, 0, P.cx, P.cy);
    const o = this.wind * WIND_STRIDE;
    field.winds[o + Wind.DX] = -Math.sin(t);
    field.winds[o + Wind.DY] = Math.cos(t);
    // a rockfall at the top of the scree (topped up while the scree is short)
    const rt = info.screeTo - 0.03, rr = P.surface(rt) + 0.4;
    this.rockfall = sys.addEmitter({
      x: P.cx + Math.cos(rt) * rr, y: P.cy + Math.sin(rt) * rr, dx: Math.sin(rt), dy: -Math.cos(rt), speed: 0.6, rate: 0,
      width: 0.3, lifetime: 0, r: GRAVEL_COLOR[0], g: GRAVEL_COLOR[1], b: GRAVEL_COLOR[2], material: MAT_GRAVEL,
      flags: sys.flags.b2_powderParticle, enabled: true,
    });
    sys.onStep = () => this.postStep();
    sys.onResume = () => this.resume();
  }

  private rand(): number {
    this.seed = (Math.imul(this.seed, 1664525) + 1013904223) >>> 0;
    return this.seed / 4294967296;
  }

  /** everything back as it was (the context button) */
  reset(): void {
    const b2 = this.physics.b2, id = this.sys.systemId;
    const n = b2.b2ParticleSystem_GetParticleCount(id);
    for (let i = 0; i < n; i++) b2.b2ParticleSystem_DestroyParticle(id, i);
    for (let k = 0; k < MAX_BALLS; k++) this.balls[k] = null;
    fillPeak(this.sys, this.info);
    const a = sfx.a;
    a[0] = this.info.planet.cx;
    a[1] = this.info.planet.cy;
    a[2] = 1;
    sfx.push(Sfx.Refill);
  }

  private resume(): void {
    this.gustTimer = 2;
  }

  /** before the step: the wind, footprints, packing a snowball, snowballs flying */
  step(): void {
    const sys = this.sys;
    if (sys.paused) {
      this.physics.field.winds[this.wind * WIND_STRIDE + Wind.ON] = 0;
      // (decayed, never set to a small integer: her controller reads the field every step, and storing
      // an integer into a field that holds fractions made V8 box its doubles: ~150 B of garbage a frame)
      if (this.witch.snow > 1e-6) this.witch.snow *= 0.5;
      return;
    }
    const dt = clock[1];
    this.windStep(dt);
    this.footprints();
    if (this.gatherTime > 0.45 && this.gathered >= 42) this.pack();
    this.ballsStep(dt);
    // snow under her boots slows her a little (she wades through it)
    const k = this.snowAtFeet / 30;
    this.witch.snow += ((k > 1 ? 1 : k) - this.witch.snow) * 0.2;
    // the rockfall runs while the scree is short
    this.rockfall.rate = this.scree < this.screeTarget * 0.9 ? 6 : 0;
  }

  /** the gust cycle: calm, a rise, a few seconds of wind, a fall */
  private windStep(dt: number): void {
    const W = this.physics.field.winds, o = this.wind * WIND_STRIDE;
    this.gustTimer -= dt;
    if (this.gustPhase === 0 && this.gustTimer <= 0) {
      this.gustPhase = 1;
      this.gustTimer = 4.5 + this.rand() * 2;
      const a = sfx.a;
      a[0] = W[o + Wind.X];
      a[1] = W[o + Wind.Y];
      a[2] = 0.7 + this.rand() * 0.3;
      sfx.push(Sfx.Gust);
    } else if (this.gustPhase === 1 && this.gustTimer <= 0) {
      this.gustPhase = 0;
      this.gustTimer = 7 + this.rand() * 5;
    }
    const target = this.gustPhase === 1 ? (this.gustTimer > 1.2 ? 1 : this.gustTimer / 1.2) : 0;
    this.gust += (target - this.gust) * (target > this.gust ? 1.5 : 1) * dt;
    W[o + Wind.ON] = this.gust;
  }

  /** the snow under her feet is pressed down and aside while she walks: footprints */
  private footprints(): void {
    const w = this.witch;
    if (!w.onGround || this.snowAtFeet < 3) return;
    const moving = Math.abs(w.walkSpeed) > 0.4;
    const sys = this.sys, mem = this.physics.mem, f32 = mem.f32, u8 = mem.u8;
    const fx = w.x - w.upx * 0.82, fy = w.y - w.upy * 0.82;
    const tx = w.upy, ty = -w.upx;
    const n = sys.count;
    let touched = 0;
    for (let i = 0; i < n; i++) {
      if (u8[sys.colors + (i << 2) + 3] !== MAT_SNOW) continue;
      const dx = f32[sys.positions + 2 * i] - fx, dy = f32[sys.positions + 2 * i + 1] - fy;
      const d2 = dx * dx + dy * dy;
      if (d2 > 0.36 * 0.36) continue;
      const along = dx * tx + dy * ty;
      const side = along > 0 ? 1 : -1;
      const push = moving ? 1.3 : 0.5;
      f32[sys.velocities + 2 * i] = tx * side * push - w.upx * 0.9;
      f32[sys.velocities + 2 * i + 1] = ty * side * push - w.upy * 0.9;
      touched++;
    }
    if (touched > 0) this.physics.b2.b2ParticleSystem_MarkVelocitiesDirty(sys.systemId);
  }

  /** the gathered snow becomes a snowball: the loose grains go, an elastic solid group comes */
  private pack(): void {
    let slot = -1;
    for (let k = 0; k < MAX_BALLS; k++) if (this.balls[k] === null) { slot = k; break; }
    if (slot < 0) {
      // the oldest one crumbles to make room
      let oldest = 0;
      for (let k = 1; k < MAX_BALLS; k++) if (this.ballAge[k] > this.ballAge[oldest]) oldest = k;
      this.burst(oldest);
      slot = oldest;
    }
    const sys = this.sys, mem = this.physics.mem, f32 = mem.f32, u8 = mem.u8, b2 = this.physics.b2;
    const cx = this.gatherX, cy = this.gatherY, n = sys.count;
    let removed = 0;
    for (let i = 0; i < n && removed < 90; i++) {
      if (u8[sys.colors + (i << 2) + 3] !== MAT_SNOW) continue;
      const dx = f32[sys.positions + 2 * i] - cx, dy = f32[sys.positions + 2 * i + 1] - cy;
      if (dx * dx + dy * dy > 0.75 * 0.75) continue;
      b2.b2ParticleSystem_DestroyParticle(sys.systemId, i);
      u8[sys.colors + (i << 2) + 3] = 0;
      removed++;
    }
    const radius = Math.max(0.22, Math.min(0.42, Math.sqrt(removed * sys.stride * sys.stride / Math.PI) * 0.9));
    // (rare: a new array for the group's points)
    const pts = discFill(cx, cy, radius, sys.stride * 0.95);
    const g = sys.createGroup(pts, {
      flags: sys.flags.b2_elasticParticle, groupFlags: 1, color: [244, 248, 255], material: MAT_SNOWBALL, jitter: 5,
    });
    this.gatherTime = -1.2;
    if (!g) return;
    this.balls[slot] = g;
    this.ballAge[slot] = 0;
    this.ballSpeed[slot] = 0;
    this.ballsMade++;
    const a = sfx.a;
    a[0] = cx;
    a[1] = cy;
    a[2] = 0.8;
    a[3] = 0;
    sfx.push(Sfx.Snowball);
  }

  private ballsStep(dt: number): void {
    const b2 = this.physics.b2, mem = this.physics.mem, f = mem.f64, s = mem.s;
    for (let k = 0; k < MAX_BALLS; k++) {
      const g = this.balls[k];
      if (g === null) continue;
      if (!b2.b2ParticleGroup_IsValid(g) || b2.b2ParticleGroup_GetParticleCount(g) < 8) {
        this.balls[k] = null;
        continue;
      }
      this.ballAge[k] += dt;
      b2.b2ParticleGroup_GetStateInto(g, mem.scratch);
      const vx = f[s + 2], vy = f[s + 3];
      const sp = Math.sqrt(vx * vx + vy * vy);
      // a hard stop (a throw into the ground, a wall, a tree) or old age: it bursts
      if ((this.ballSpeed[k] > 5 && sp < this.ballSpeed[k] * 0.45) || this.ballAge[k] > 50) {
        this.burst(k);
        continue;
      }
      this.ballSpeed[k] = sp;
    }
  }

  /** a snowball bursts into loose snow (with a lifetime) */
  private burst(k: number): void {
    const g = this.balls[k];
    this.balls[k] = null;
    if (g === null) return;
    const b2 = this.physics.b2, mem = this.physics.mem, f = mem.f64, s = mem.s;
    if (!b2.b2ParticleGroup_IsValid(g)) return;
    b2.b2ParticleGroup_GetStateInto(g, mem.scratch);
    const cx = f[s], cy = f[s + 1];
    const n = b2.b2ParticleGroup_GetParticleCount(g);
    b2.b2ParticleGroup_DestroyParticles(g);
    const ea = this.sys.emitArgs;
    for (let i = 0; i < n; i++) {
      const a = this.rand() * 6.2831853, rr = Math.sqrt(this.rand()) * 0.3, sp = 1 + this.rand() * 2.5;
      ea[0] = cx + Math.cos(a) * rr;
      ea[1] = cy + Math.sin(a) * rr;
      ea[2] = Math.cos(a) * sp;
      ea[3] = Math.sin(a) * sp;
      ea[4] = SNOW_COLOR[0];
      ea[5] = SNOW_COLOR[1];
      ea[6] = SNOW_COLOR[2];
      ea[7] = MAT_SNOWFLAKE;
      ea[8] = this.sys.flags.b2_powderParticle;
      ea[9] = 20 + (i & 7);
      if (!this.sys.emit()) break;
    }
    for (let j = 0; j < 14; j++) {
      const a = (j / 14) * 6.2831853;
      const e = this.sparkles.a;
      e[0] = cx;
      e[1] = cy;
      e[2] = Math.cos(a) * 3;
      e[3] = Math.sin(a) * 3;
      e[4] = 0.5;
      e[5] = 0.1;
      e[6] = 235;
      e[7] = 245;
      e[8] = 255;
      this.sparkles.emit();
    }
    this.ballsBurst++;
    const a = sfx.a;
    a[0] = cx;
    a[1] = cy;
    a[2] = Math.min(1, n / 60);
    a[3] = 1;
    sfx.push(Sfx.Snowball);
  }

  /** after the step: what is under her feet, the scree and its slides, snow gathered under the wand */
  private postStep(): void {
    const sys = this.sys, mem = this.physics.mem, f32 = mem.f32, u8 = mem.u8;
    const w = this.witch, P = this.info.planet, physics = this.physics;
    const fx = w.x - w.upx * 0.87, fy = w.y - w.upy * 0.87;
    const pulling = physics.attractMode > 0;
    const ax = physics.attractX, ay = physics.attractY;
    const c0 = Math.cos(this.info.screeFrom), s0 = Math.sin(this.info.screeFrom);
    const c1 = Math.cos(this.info.screeTo), s1 = Math.sin(this.info.screeTo);
    const n = sys.count;
    let snowFeet = 0, gravelFeet = 0, scree = 0, sliding = 0, sx = 0, sy = 0, gn = 0, gx = 0, gy = 0, marked = 0;
    const slice = (n >> 3) + 1;
    const end = this.scan + slice > n ? n : this.scan + slice;
    const wts = sys.weights;
    for (let i = 0; i < n; i++) {
      const co = sys.colors + (i << 2);
      let mat = u8[co + 3];
      if (mat === MAT_SNOWFLAKE) {
        // a flake that has landed (on snow, or come to rest) joins the snow
        const vx = f32[sys.velocities + 2 * i], vy = f32[sys.velocities + 2 * i + 1];
        if ((wts > 0 && f32[wts + i] > 0.3) || vx * vx + vy * vy < 0.3 * 0.3) {
          u8[co + 3] = MAT_SNOW;
          mat = MAT_SNOW;
        } else continue;
      }
      if (mat !== MAT_SNOW && mat !== MAT_GRAVEL) continue;
      const x = f32[sys.positions + 2 * i], y = f32[sys.positions + 2 * i + 1];
      const dx = x - fx, dy = y - fy;
      const near = dx * dx + dy * dy < 0.45 * 0.45;
      if (mat === MAT_SNOW) {
        if (near) snowFeet++;
        if (pulling) {
          const ex = x - ax, ey = y - ay;
          if (ex * ex + ey * ey < 0.7 * 0.7) {
            gn++;
            gx += x;
            gy += y;
          }
        }
        continue;
      }
      if (near) gravelFeet++;
      const vx = f32[sys.velocities + 2 * i], vy = f32[sys.velocities + 2 * i + 1];
      if (vx * vx + vy * vy > 1.4 * 1.4) {
        sliding++;
        sx += x;
        sy += y;
      }
      // on the scree (between its two edge rays) or off it (the talus: it wears away)
      const px = x - P.cx, py = y - P.cy;
      const onScree = px * s0 - py * c0 <= 0 && px * s1 - py * c1 >= 0;
      if (onScree) scree++;
      else if (i >= this.scan && i < end && marked < 24 && (u8[co] & 1) === 0) {
        u8[co] |= 1;
        physics.b2.b2ParticleSystem_SetParticleLifetime(sys.systemId, i, 30 + (i & 15));
        marked++;
      }
    }
    this.scan = end >= n ? 0 : end;
    this.snowAtFeet = snowFeet;
    this.gravelAtFeet = gravelFeet;
    this.scree = scree;
    this.sliding = sliding;
    this.underfoot = !w.onGround ? 0 : snowFeet >= 4 ? Surface.Snow : gravelFeet >= 4 ? Surface.Gravel : 0;
    if (sliding > 12) {
      const a = sfx.a;
      a[0] = sx / sliding;
      a[1] = sy / sliding;
      a[2] = sliding / 150;
      sfx.push(Sfx.Scree);
    }
    this.gathered = gn;
    if (gn >= 30) {
      this.gatherX = gx / gn;
      this.gatherY = gy / gn;
      this.gatherTime += clock[1];
    } else if (this.gatherTime > 0) this.gatherTime = 0;
    else if (this.gatherTime < 0) this.gatherTime += clock[1];
  }

  /** clouds over the summit */
  render(b: SpriteBatch): void {
    if (this.sys.paused) return;
    const info = this.info, P = info.planet, time = clock[2];
    for (let k = 0; k < info.clouds.length; k++) {
      const t = info.clouds[k];
      for (let j = -3; j <= 3; j++) {
        const a = t + j * 0.05;
        const top = (j & 1) === 0 ? 0.35 : 0;
        const rr = info.cloudR + top + 0.12 * Math.sin(time * 0.4 + k * 1.7 + j);
        const shade = 205 + top * 100 + 8 * Math.sin(k * 3.1 + j);
        const q = b.args(SpriteMode.Cloud, shade | 0, (shade + 6) | 0, (shade + 16 > 255 ? 255 : shade + 16) | 0, 230);
        q[0] = P.cx + Math.cos(a) * rr;
        q[1] = P.cy + Math.sin(a) * rr;
        q[2] = q[3] = 0.8 + 0.45 * Math.cos(j * 0.45);
        q[4] = 0;
        b.centred();
      }
    }
  }

  /** the scree's edges (debug overlay) */
  drawDebug(b: SpriteBatch): void {
    const info = this.info, P = info.planet;
    for (let e = 0; e < 2; e++) {
      const t = e === 0 ? info.screeFrom : info.screeTo;
      for (let i = 0; i < 8; i++) {
        const r = P.surface(t) - 0.5 + i * 0.25;
        const q = b.args(SpriteMode.Glow, 200, 160, 120, 200);
        q[0] = P.cx + Math.cos(t) * r;
        q[1] = P.cy + Math.sin(t) * r;
        q[2] = q[3] = 0.08;
        q[4] = 0;
        b.centred();
      }
    }
  }
}
