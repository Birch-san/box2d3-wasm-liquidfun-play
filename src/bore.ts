// The tunnel planet: a gravity train. A shaft runs right through a uniform planet, and inside a uniform
// ball gravity points at the centre and grows linearly with the radius (GravityZones' linear zone):
// whatever falls in oscillates through the core like a mass on a spring, the same period from any
// depth (2 pi sqrt(R / g), 5.2 s for her, a little longer for the water). The shaft's water has
// collected at the core as a floating ball (gravity points at it from every side).
//
// - A fall from rest at one rim would, without losses, just reach the other rim; the water at the core
//   takes some of her speed (its splash, and a light vertical water drag set on her while she is in
//   it), so stepping in she falls short and settles in the ball after a few passes. A jump in, or a
//   dive off the rim, carries her through and out of the far side, where she steers aside to land.
// - Pumping (fun and never a soft-lock): in the ball, jump strokes along the way she is moving (from
//   rest: towards the side she came from), like pumping a swing; a few strokes take her out of either
//   end. Ground pound / down dives towards the centre (the controller's dive).
// - The ball keeps its water: what is splashed out onto the surface is given a lifetime (and marked)
//   and the core refills to its starting count, a few particles a step, from the middle of the ball.
// - Rushing through the core at speed raises a whoosh (and spray: the rainbow pass reads `spray`).
import type { Physics } from './physics/physics';
import type { Particles } from './physics/particles';
import type { BoreInfo } from './level/buildEast';
import type { CharacterInput, Witch } from './physics/character';
import { Sfx, sfx } from './audio/events';
import { clock } from './math';
import { MAT_WATER } from './physics/materials';

/** the stroke's acceleration along the shaft (m/s^2) while jump is held in the ball */
const KICK = 15;
/** vertical water drag on her in the core's water (1/s; the controller's default is 1.5) */
const CORE_DRAG = 0.08;

export class Bore {
  /** she is in the shaft or the chamber; in the core's water */
  inShaft = false;
  inBall = false;
  /** passes through the core (the checks count them), and the last one's speed */
  passes = 0;
  passSpeed = 0.5;
  /** 0..1 spray (fast water out of the ball) for the rainbow, and where it is */
  spray = 0.5;
  readonly sprayAt = new Float64Array(2);
  /** particles in the core region at the last scan */
  core = 0;
  private side = 0;
  private readonly R: number;

  constructor(private readonly physics: Physics, private readonly sys: Particles, readonly info: BoreInfo,
    private readonly witch: Witch) {
    this.R = info.planet.radius;
    // after each step of the core's system, with its buffers fresh (only while it runs)
    sys.onStep = () => this.postStep();
    // (fractions at first, zeroed here: a field first stored as a small integer and later as a
    // fraction changes representation, which deoptimises the code using it)
    this.passSpeed = 0;
    this.spray = 0;
    this.accX = 0;
    this.accY = 0;
  }

  /** before the witch's update: the pump (it may take her jump), the drag, the whoosh */
  step(ci: CharacterInput): void {
    const dt = clock[1];
    const w = this.witch, b = this.info;
    const dx = w.x - b.planet.cx, dy = w.y - b.planet.cy;
    const u = dx * b.ax + dy * b.ay, v = -dx * b.ay + dy * b.ax;
    const r2 = dx * dx + dy * dy;
    const R = this.R;
    this.inShaft = ((v < 0 ? -v : v) < b.half + 0.3 && (u < 0 ? -u : u) < R + 0.6) || r2 < (b.chamber + 0.3) * (b.chamber + 0.3);
    this.inBall = this.inShaft && w.swimming && r2 < (b.chamber + 0.6) * (b.chamber + 0.6);
    w.swimDragUp = this.inBall ? CORE_DRAG : 1.5;
    const va = w.vx * b.ax + w.vy * b.ay;
    if (this.inBall && (ci.jumpHeld || ci.jumpPressed)) {
      // a stroke along the shaft: the way she is moving, or (nearly still) towards the side she is on
      let dir = va > 0.6 ? 1 : va < -0.6 ? -1 : 0;
      if (dir === 0) dir = w.upx * b.ax + w.upy * b.ay >= 0 ? 1 : -1;
      const k = w.rec.mass * KICK * dt * dir;
      const r = this.physics.r;
      r[0] = b.ax * k;
      r[1] = b.ay * k;
      this.physics.applyImpulse(w.rec.id, true);
      // (the controller's own stroke and surface hop would fight the pump in here)
      ci.jumpHeld = false;
      ci.jumpPressed = false;
    }
    // crossing the core
    const side = u > 0 ? 1 : -1;
    if (this.inShaft && side !== this.side && r2 < 1.5 * 1.5) {
      const speed = va < 0 ? -va : va;
      this.passes++;
      this.passSpeed = speed;
      if (speed > 4) {
        const e = sfx.a;
        e[0] = w.x;
        e[1] = w.y;
        e[2] = speed / 15;
        e[3] = side;
        sfx.push(Sfx.TrainWhoosh);
      }
    }
    if (r2 < 1.5 * 1.5 || !this.inShaft) this.side = side;
    if (this.sys.paused) this.spray = 0;
    this.refill();
  }

  /**
   * after every step (the system's buffers fresh): a slice of the particles (a whole pass every 8
   * steps; run every step it is optimised, see Well.postStep): water out on the surface soaks away,
   * the core's count and the spray are measured
   */
  postStep(): void {
    const sys = this.sys;
    const mem = this.physics.mem;
    const f32 = mem.f32, u8 = mem.u8;
    const b = this.info;
    const cx = b.planet.cx, cy = b.planet.cy;
    const lim = b.half + 0.25, R = this.R - 0.3;
    const n = sys.count;
    let i = this.scan;
    if (i >= n) i = 0;
    const end = i + ((n / 8) | 0) + 1 < n ? i + ((n / 8) | 0) + 1 : n;
    let core = this.accCore, fast = this.accFast, sx = this.accX, sy = this.accY, marked = 0;
    const ch2 = (b.chamber + 0.2) * (b.chamber + 0.2);
    for (; i < end; i++) {
      const x = f32[sys.positions + 2 * i] - cx, y = f32[sys.positions + 2 * i + 1] - cy;
      const u = x * b.ax + y * b.ay, v = -x * b.ay + y * b.ax;
      const r2 = x * x + y * y;
      const inside = r2 < ch2 || ((v < 0 ? -v : v) < lim && (u < 0 ? -u : u) < R);
      if (inside) {
        if (r2 < ch2) core++;
        const vx = f32[sys.velocities + 2 * i], vy = f32[sys.velocities + 2 * i + 1];
        if (vx * vx + vy * vy > 9 && r2 > 4) {
          fast++;
          sx += x;
          sy += y;
        }
        continue;
      }
      // out on the surface: it soaks away (marked once: the low bit of its red byte)
      const co = sys.colors + (i << 2);
      if ((u8[co] & 1) === 0 && marked < 8) {
        u8[co] |= 1;
        this.physics.b2.b2ParticleSystem_SetParticleLifetime(sys.systemId, i, 3 + (i & 3) * 0.5);
        marked++;
      }
    }
    this.scan = end;
    if (end < n) {
      this.accCore = core;
      this.accFast = fast;
      this.accX = sx;
      this.accY = sy;
      return;
    }
    this.core = core;
    const sp = fast / 160;
    this.spray += ((sp > 1 ? 1 : sp) - this.spray) * 0.5;
    if (fast > 0) {
      this.sprayAt[0] = cx + sx / fast;
      this.sprayAt[1] = cy + sy / fast;
    }
    this.accCore = 0;
    this.accFast = 0;
    this.accX = 0;
    this.accY = 0;
    this.scan = 0;
  }

  private scan = 0;
  private accCore = 0;
  private accFast = 0;
  // (fractions at first, zeroed in the constructor: see Well)
  private accX = 0.5;
  private accY = 0.5;

  /**
   * a few particles a step back into the middle of the ball while it is short (before the step, not in
   * onStep: creating particles can move the buffers the system's own post-step scan reads)
   */
  private refill(): void {
    const sys = this.sys;
    if (sys.paused || sys.count >= this.info.target - 4) return;
    const b = this.info;
    const ea = sys.emitArgs;
    for (let k = 0; k < 3; k++) {
      ea[0] = b.planet.cx + ((k * 37 + sys.count * 11) % 21 - 10) * 0.03;
      ea[1] = b.planet.cy + ((k * 53 + sys.count * 7) % 21 - 10) * 0.03;
      ea[2] = 0;
      ea[3] = 0;
      ea[4] = 60;
      ea[5] = 170;
      ea[6] = 255;
      ea[7] = MAT_WATER;
      ea[8] = sys.flags.b2_waterParticle;
      ea[9] = 0;
      sys.emit();
    }
  }
}
