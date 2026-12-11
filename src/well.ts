// The well planet's deep water: a flooded tube bent through 90 degrees inside an L-shaped block, under
// a bent field (GravityZones' bend): down the well, round the elbow, and the corridor beyond is "up"
// again, out through the end face. A closed U-tube: both arms stand at one level.
//
// The tube's water has the b2_staticPressureParticle flag (and a stronger static pressure in this
// system): deep water barely compresses. The narrow column beside the well is the same water without
// the flag, filled to the same height: it settles metres lower and is denser at the bottom. Twice a
// second the levels (the highest particle in each arm) and the mean particle weight near the bottom
// (LiquidFun's per particle density) are measured; near the well the HUD shows them.
//
// Swimming at depth uses the controller's swim mode; holding down keeps diving (the dive is renewed
// while it is held), the buoyancy of the water brings her back up whichever arm she is in.
import type { Physics } from './physics/physics';
import type { Particles } from './physics/particles';
import type { EllInfo } from './level/buildEast';
import type { CharacterInput, Witch } from './physics/character';
import { Sfx, sfx } from './audio/events';
import { clock } from './math';
import { MAT_WATER } from './physics/materials';

export class Well {
  /** water levels above the corner (well arm, corridor arm), the column's level, all in metres */
  wellLevel = 0.5;
  corridorLevel = 0.5;
  columnLevel = 0.5;
  /** mean particle weight (density) near the bottom: tube (static pressure), column (plain) */
  tubeWeight = 0.5;
  columnWeight = 0.5;
  /** her depth below the well's water (0 at or above it), and the deepest so far */
  depth = 0.5;
  maxDepth = 0.5;
  /** she is near enough for the readout */
  near = false;
  private gulped = false;
  private textTimer = 0.5;
  text = '';

  constructor(private readonly physics: Physics, private readonly sys: Particles, readonly info: EllInfo,
    private readonly witch: Witch) {
    // after each step of the well's system, with its buffers fresh (only while it runs)
    sys.onStep = () => this.postStep();
    this.target = physics.b2.b2ParticleSystem_GetParticleCount(sys.systemId);
    this.accV = this.accH = this.accC = -1e9;
    this.accTW = this.accCW = 0;
    // (fractions at first, zeroed here: a field first stored as a small integer and later as a
    // fraction changes representation, which deoptimises the code using it)
    this.wellLevel = 0;
    this.corridorLevel = 0;
    this.columnLevel = 0;
    this.tubeWeight = 0;
    this.columnWeight = 0;
    this.depth = 0;
    this.maxDepth = 0;
    this.textTimer = 0;
  }

  step(ci: CharacterInput, poundHeld: boolean): void {
    const dt = clock[1];
    const w = this.witch, e = this.info;
    // in the tube? (either arm or the elbow)
    const dx = w.x - e.kx, dy = w.y - e.ky;
    const inV = (dx < 0 ? -dx : dx) < e.half + 0.2 && dy > -e.half * 2 - 0.3 && dy < e.arm + 0.5;
    const inH = (dy < 0 ? -dy : dy) < e.half + 0.2 && dx < e.half + 0.2 && -dx < e.arm + 0.5;
    const inTube = inV || inH;
    // depth: along whichever arm's potential (smax of the two distances)
    const d1 = dy, d2 = -dx;
    const phi = d1 > d2 ? d1 : d2;
    const level = this.wellLevel > 0 ? this.wellLevel : e.level;
    this.depth = inTube && w.swimming ? (level - phi > 0 ? level - phi : 0) : 0;
    if (this.depth > this.maxDepth) this.maxDepth = this.depth;
    // holding down keeps the dive going
    if (inTube && w.swimming && poundHeld && w.diving < 0.05) ci.poundPressed = true;
    if (inTube && w.swimming && this.depth > 0.9 && w.diving <= 0) {
      // deep in a narrow tube her swimming probe sees the walls as much as water (it reads "near the
      // surface"): keep her buoyant, and let jump stroke her up, as in open water
      const a = w.gmag * 1.25 * 0.3 + (ci.jumpHeld ? 9 : 0);
      const r = this.physics.r, m = w.rec.mass;
      r[0] = w.upx * a * m;
      r[1] = w.upy * a * m;
      this.physics.applyForce(w.rec.id, true);
    }
    if (this.depth > 4 && !this.gulped) {
      this.gulped = true;
      const a = sfx.a;
      a[0] = w.x;
      a[1] = w.y;
      a[2] = this.depth / 12;
      sfx.push(Sfx.DeepGulp);
    } else if (this.depth < 1.5) this.gulped = false;
    const mx = w.x - e.mouthX, my = w.y - e.mouthY;
    this.near = inTube || mx * mx + my * my < 7 * 7;
    this.textTimer -= dt;
    this.refill();
  }

  /**
   * after every step: measure the levels and the bottom densities, a slice of the particles at a time
   * (a whole pass every 15 steps, four times a second). Run every step it is optimised; run twice a
   * second over every particle it stayed in V8's baseline tiers and boxed its doubles (~0.2 KB/frame).
   * (The particles are re-sorted every step, so a pass may see a few twice and miss a few: fine for
   * levels and means.)
   */
  postStep(): void {
    const sys = this.sys, e = this.info;
    const f32 = this.physics.mem.f32, u8 = this.physics.mem.u8;
    const n = sys.count;
    let i = this.scan;
    if (i >= n) i = 0;
    const end = i + ((n / 15) | 0) + 1 < n ? i + ((n / 15) | 0) + 1 : n;
    let v = this.accV, h = this.accH, c = this.accC, tw = this.accTW, cw = this.accCW;
    let tn = this.accTN, cn = this.accCN, marked = 0;
    const hasW = sys.weights !== 0;
    const top = e.arm + 0.4;
    for (; i < end; i++) {
      const x = f32[sys.positions + 2 * i], y = f32[sys.positions + 2 * i + 1];
      const wgt = hasW ? f32[sys.weights + i] : 0;
      const ex = x - e.kx, ey = y - e.ky;
      const tube = ((ex < 0 ? -ex : ex) < e.half + 0.15 && ey > -e.half * 3 && ey < top)
        || ((ey < 0 ? -ey : ey) < e.half + 0.15 && ex < e.half && -ex < top);
      const column = x > e.colX0 - 0.05 && x < e.colX1 + 0.05 && y > e.colBottom - 0.3 && y < e.ky + top;
      if (!tube && !column) {
        // splashed out onto the faces: it soaks away (marked once: the low bit of its red byte)
        const co = sys.colors + (i << 2);
        if ((u8[co] & 1) === 0 && marked < 8) {
          u8[co] |= 1;
          this.physics.b2.b2ParticleSystem_SetParticleLifetime(sys.systemId, i, 3 + (i & 3) * 0.5);
          marked++;
        }
        continue;
      }
      if (column) {
        if (y > c) c = y;
        if (y < e.colBottom + 1.2) {
          cw += wgt;
          cn++;
        }
        continue;
      }
      if ((ex < 0 ? -ex : ex) < e.half + 0.1) {
        if (ey > v) v = ey;
        // the bottom of the well arm, just above the elbow (same depth as the column's bottom)
        if (ey > 0 && ey < 1.2) {
          tw += wgt;
          tn++;
        }
      }
      if ((ey < 0 ? -ey : ey) < e.half + 0.1 && -ex > h && -ex < e.arm + 0.2) h = -ex;
    }
    this.scan = end;
    if (end < n) {
      this.accV = v;
      this.accH = h;
      this.accC = c;
      this.accTW = tw;
      this.accCW = cw;
      this.accTN = tn;
      this.accCN = cn;
      return;
    }
    // a whole pass: publish
    this.wellLevel = v;
    this.corridorLevel = h;
    this.columnLevel = c - e.colBottom;
    this.tubeWeight = tn > 0 ? tw / tn : 0;
    this.columnWeight = cn > 0 ? cw / cn : 0;
    this.accV = -1e9;
    this.accH = -1e9;
    this.accC = -1e9;
    this.accTW = 0;
    this.accCW = 0;
    this.accTN = 0;
    this.accCN = 0;
    this.scan = 0;
  }

  private scan = 0;
  // the pass's accumulators (fractions at first: see the constructor)
  private accV = -0.5;
  private accH = -0.5;
  private accC = -0.5;
  private accTW = 0.5;
  private accCW = 0.5;
  private accTN = 0;
  private accCN = 0;

  /** the system's particles at the start (the refill tops it up to this: water that soaked away) */
  private target = 0;

  /** a few particles a step from above the well's water while it is short */
  private refill(): void {
    // (before the step, not in onStep: creating particles can move the buffers the system's scan reads)
    if (this.sys.paused || this.sys.count >= this.target - 6) return;
    const sys = this.sys, e = this.info;
    const ea = sys.emitArgs;
    const y0 = e.ky + (this.wellLevel > 0 ? this.wellLevel : e.level) + 0.35;
    for (let k = 0; k < 3; k++) {
      ea[0] = e.kx + ((k * 29 + sys.count * 13) % 15 - 7) * 0.08;
      ea[1] = y0 + k * 0.1;
      ea[2] = 0;
      ea[3] = -1;
      ea[4] = 40;
      ea[5] = 150;
      ea[6] = 235;
      ea[7] = MAT_WATER;
      ea[8] = sys.flags.b2_waterParticle | sys.flags.b2_staticPressureParticle;
      ea[9] = 0;
      sys.emit();
    }
  }

  /** the HUD line while she is near (no capital E: the prompt's hand button keys on it) */
  readout(): string {
    if (!this.near) return '';
    if (this.textTimer > 0) return this.text;
    this.textTimer = 0.5;
    const e = this.info;
    const lost = (e.colTop - e.colBottom) - this.columnLevel;
    this.text = `deep well ${this.wellLevel.toFixed(1)} m · density at the bottom ${this.tubeWeight.toFixed(2)} with static pressure,`
      + ` ${this.columnWeight.toFixed(2)} without (the plain column: ${lost.toFixed(1)} m lower)`
      + (this.depth > 0.5 ? ` · you: ${this.depth.toFixed(1)} m down` : '');
    return this.text;
  }
}
