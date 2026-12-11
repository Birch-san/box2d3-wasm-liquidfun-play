// The witch: Box2D v3's dynamic character mover (capsule + pogo joint), adapted to variable gravity.
//
// Based on the dynamicMover sample (port of box2d/samples/dynamic_mover.cpp): a capsule body is held
// above the ground by a pogo joint that is rebuilt every step from a ground ray cast, so it glides
// over bumps and climbs stairs; horizontal motion follows the Quake ground/air model.
//
// Differences for planetoids:
// - "up" is minus the local gravity field direction (from the smooth idealised planet shapes), and
//   walking is along the tangent; the ray cast, the pogo axis (frame B y-axis) and the jump all follow
//   the local up.
// - The capsule is kept upright relative to local gravity by driving its angular velocity.
// - b2_moverJoint clamps its force per *world* axis (x and y separately), which cannot express "drive
//   along the tangent, leave the normal free" when up is rotated. The tangential drive is therefore a
//   force-limited velocity impulse along the tangent, applied before each step (same Quake model and
//   force budget as the sample's mover joint).
// - A normal jump stays on the planet. Flight (hold jump to fly) is only granted for a few seconds
//   by springboards; together with the tomato's stalk tip they are the launch points between planets.
// - Ground pound (down while airborne): a slam along local gravity with extra weight; from orbit it
//   pulls her towards the nearest planet.
import type { b2JointId, b2PogoJointDef } from 'liquidfun3-wasm';
import type { BodyRec, Physics } from './physics';
import { BodyKind, CAT_CHARACTER, CAT_ALL } from './physics';
import { clock, wrapAngle } from '../math';
import { WAVE, oceanWaves } from './gravity';

export interface CharacterInput {
  throttle: number;
  jumpPressed: boolean;
  jumpHeld: boolean;
  poundPressed: boolean;
}

// capsule from (0, C1) to (0, C2): the pogo leaves ~0.47 m of clearance below it, so stairs and
// bumps are stepped over (ground sits at C1 - POGO_REST = -0.87 in the body frame)
export const C1 = -0.12;
export const C2 = 0.3;
export const CAPSULE_RADIUS = 0.28;
const POGO_REST = 0.75;

export class Witch {
  readonly rec: BodyRec;
  // tuning
  maxSpeed = 6.5;
  minSpeed = 0.1;
  stopSpeed = 3;
  accelerate = 14;
  airSteer = 0.35;
  friction = 8;
  jumpSpeed = 10;
  maxGroundAccel = 60;
  maxAirAccel = 12;
  pogoHertz = 5;
  pogoDamping = 0.8;
  gravityScale = 1.25;
  /** seconds of flight granted by a springboard */
  flightTime = 2.6;
  launchSpeed = 18;
  poundSpeed = 18;
  minGroundDot = 0.65;
  /**
   * Skid (turning round at speed on the ground): pressing against her motion faster than skidStart
   * brakes at skidBrake in a skid pose, still facing the old way; below skidEnd she turns (one frame)
   * and walks on. Slower than skidStart, or in the air, she turns at once.
   */
  skidStart = 3.2;
  skidEnd = 0.6;
  skidBrake = 70;

  // state (read by the renderer, HUD and camera)
  x = 0;
  y = 0;
  angle = 0;
  vx = 0;
  vy = 0;
  upx = 0;
  upy = 1;
  gmag = 0;
  onGround = false;
  walkable = false;
  jumping = false;
  levitating = false;
  /** remaining flight (from a springboard) */
  flight = 0;
  pounding = false;
  /** set when a ground pound lands; consumed by the game for the puff and splash */
  poundLanded = false;
  private recover = 0;
  /** swimming (hysteretic), how wet she is (0..1), diving timer, and water entry/exit events */
  swimming = false;
  wet = 0;
  diving = 0;
  splashEvent = 0;
  /** seconds since she got out of the water (for the drips) */
  dryTime = 99;
  swimSpeed = 3.4;
  /** set by the game when she steps on a springboard */
  launchQueued = false;
  /** springboard launch direction (unit) */
  readonly launchDir = new Float64Array(2);
  inWater = false;
  facing = 1;
  /** braking in a skid (see skidStart); `skids` counts them (the sound and the dust watch it) */
  skidding = false;
  skids = 0;
  /** velocity along the tangent relative to the ground (for the walk cycle) */
  walkSpeed = 0;
  /** velocity along up */
  upSpeed = 0;
  groundDistance = 0;
  private jumpTicks = 0;
  /** standing in the shallows on ground (the ground controller, slowed), chest above the water */
  wading = false;
  /** seconds on ground too steep to stand on (she slides off it) */
  private steepTime = 0;
  /** seconds swimming at the surface against a wall or flank (then she clambers out) */
  private clamber = 0;
  /** last resort unstick: where she was when the input started making no progress, and for how long */
  private stuckX = 0;
  private stuckY = 0;
  private stuckTime = 0;
  /** how often the last resort fired (for the regression sweeps; should stay rare) */
  unsticks = 0;
  /** jumps so far (ground jumps and hops out of the water; for the sounds) */
  jumps = 0;
  /** gravity source of the planet she last stood on (hysteresis in her field samples), -1 none */
  home = -1;
  /** index1 of the shape under her feet (the ground ray's hit; for the footsteps) */
  groundShape = 0;
  // (these start as fractions and are zeroed in the constructor: a field first stored as a small
  // integer and later as a fraction changes its representation, which deoptimises the code using it)
  /** 0..1: how deep in mud she is (slows her walk and her jump) */
  mud = 0.5;
  /** 0..1: foam around her (no bath water) */
  foam = 0.5;
  /** 0..1: gum round her boots (it slows her; the adhesion itself is physical) */
  gum = 0.5;
  /** 0..1: snow round her boots (the frost peak sets it: it slows her a little) */
  snow = 0.5;
  /** the body she stands on (null in the air or swimming) */
  standingOn: BodyRec | null = null;
  /** set by the game: an upward bounce (m/s) out of lava on the next step */
  bounceQueued = 0;
  /** set by the trampoline: launch straight up at this absolute speed (m/s) on the next step */
  launchUp = 0.5;
  /** set by the game every step: the wind velocity at her position (trees blowing / inhaling) */
  windX = 0;
  windY = 0;
  /** water drag on her motion along up while swimming (1/s); the tunnel planet's core lowers it */
  swimDragUp = 1.5;

  /** the current pogo joint (valid while hasPogo), its fields refreshed from b2CreatePogoJointFrom */
  private readonly pogoId: b2JointId = { index1: 0, world0: 0, generation: 0 };
  private hasPogo = false;
  private pogoImpulse = 0;
  private pogoVelocity = 0;
  private readonly pogoDef: b2PogoJointDef;
  private readonly pogoBase;
  /** rotation of local frame A (the default, identity), kept as numbers */
  private readonly frameAq = { c: 1, s: 0 };
  private readonly local = new Float64Array(2);

  constructor(private readonly physics: Physics, x: number, y: number) {
    const b2 = physics.b2;
    this.rec = physics.addBody({
      kind: BodyKind.Dynamic, x, y, name: 'witch', gravity: false, sleep: false, angularDamping: 0,
    });
    physics.addCapsule(this.rec, 0, C1, 0, C2, CAPSULE_RADIUS, {
      // heavy enough that particle water cannot pin her (it is light next to a whole pool)
      density: 3, friction: 0, category: CAT_CHARACTER, mask: CAT_ALL, buoyant: true,
    });
    physics.finishBody(this.rec);
    // the witch reads her own state and applies her own gravity in update()
    physics.dynamics.splice(physics.dynamics.indexOf(this.rec), 1);
    this.x = x;
    this.y = y;
    this.mud = 0;
    this.foam = 0;
    this.gum = 0;
    this.snow = 0;
    this.launchUp = 0;

    // one pogo joint definition for the bodies and flags (body A changes with the ground); the frames,
    // normal, spring and warm starting values of each step's joint come from the argument block
    // (b2CreatePogoJointFrom). The base is a borrowed view, fetched once.
    this.pogoDef = b2.b2DefaultPogoJointDef();
    this.pogoBase = this.pogoDef.base;
    this.pogoBase.bodyIdB = this.rec.id;
    this.pogoBase.collideConnected = true;
    const qA = this.pogoBase.localFrameA.q;
    this.frameAq.c = qA.c;
    this.frameAq.s = qA.s;
  }

  private lastGround: BodyRec | null = null;

  /** createPogo() arguments: anchor on the ground (body local), frame B rotation (cos, sin), normal, max compression and tension forces */
  private readonly pogoArgs = new Float64Array(8);

  /**
   * b2CreatePogoJointFrom: the definition keeps the bodies and flags, the varying members go through the
   * argument block in wasm memory (no doubles as arguments, so no garbage in any V8 tier).
   */
  private createPogo(): void {
    const pa = this.pogoArgs, physics = this.physics, r = physics.r;
    // local frame A: x, y, cos, sin; local frame B: x, y, cos, sin
    r[0] = pa[0];
    r[1] = pa[1];
    r[2] = this.frameAq.c;
    r[3] = this.frameAq.s;
    r[4] = 0;
    r[5] = C1;
    r[6] = pa[2];
    r[7] = pa[3];
    // normal, hertz, damping ratio, rest length, max tension, max compression, impulse, velocity
    r[8] = pa[4];
    r[9] = pa[5];
    r[10] = this.pogoHertz;
    r[11] = this.pogoDamping;
    r[12] = POGO_REST;
    r[13] = pa[7];
    r[14] = pa[6];
    r[15] = this.pogoImpulse;
    r[16] = this.pogoVelocity;
    // the new id is written into the scratch block: copied into the one id object (| 0: small integers)
    physics.b2.b2CreatePogoJointFrom(physics.worldId, this.pogoDef, physics.mem.args, physics.mem.scratch);
    const f = physics.mem.f64, s = physics.mem.s;
    this.pogoId.index1 = f[s] | 0;
    this.pogoId.world0 = f[s + 1] | 0;
    this.pogoId.generation = f[s + 2] | 0;
    this.hasPogo = true;
  }

  /** closest ray cast from r[0], r[1] along r[2], r[3]; the hit is in the scratch block */
  private castRay(): boolean {
    const physics = this.physics;
    return physics.b2.b2World_CastRayClosestFrom(physics.worldId, physics.mem.args, physics.queryFilter, physics.mem.scratch);
  }

  /** velocity of the ground body at the world point r[0], r[1], into the scratch block */
  private pointVelocity(ground: BodyRec): void {
    const physics = this.physics;
    physics.b2.b2Body_GetWorldPointVelocityFrom(ground.id, physics.mem.args, physics.mem.scratch);
  }

  teleport(x: number, y: number): void {
    const physics = this.physics;
    const r = physics.r;
    const o = 4 * this.rec.index;
    r[0] = x;
    r[1] = y;
    r[2] = physics.xf[o + 2];
    r[3] = physics.xf[o + 3];
    physics.setTransform(this.rec);
    r[0] = 0;
    r[1] = 0;
    physics.setVelocity(this.rec.id);
    this.x = x;
    this.y = y;
    this.jumping = false;
    this.pounding = false;
    this.flight = 0;
    this.home = -1;
    this.destroyPogo();
  }

  private destroyPogo(): void {
    if (this.hasPogo) {
      const b2 = this.physics.b2;
      if (b2.b2Joint_IsValid(this.pogoId)) b2.b2DestroyJoint(this.pogoId);
      this.hasPogo = false;
    }
    this.pogoImpulse = 0;
    this.pogoVelocity = 0;
  }

  private readonly v = new Float64Array(2);

  /** after each step (after Physics.postStep, which read the capsule's state) */
  sync(): void {
    const physics = this.physics;
    const o = 4 * this.rec.index;
    this.x = physics.xf[o];
    this.y = physics.xf[o + 1];
    this.angle = Math.atan2(physics.xf[o + 3], physics.xf[o + 2]);
    physics.velocity(this.rec, this.v);
    this.vx = this.v[0];
    this.vy = this.v[1];
  }

  /** before each physics step */
  update(input: CharacterInput): void {
    const dt = clock[1];
    const physics = this.physics;
    const id = this.rec.id;
    // current state, read after the previous step (sync())
    const px = this.x, py = this.y;
    const qc = Math.cos(this.angle), qs = Math.sin(this.angle);
    const vx = this.vx, vy = this.vy;

    // local gravity; in (near) zero gravity keep the previous up
    const field = physics.field;
    field.at[0] = px;
    field.at[1] = py;
    field.home = this.home;
    field.sample();
    field.home = -1;
    // the planet she stands on (or swims at) becomes home; launches and flight clear it
    if ((this.onGround || this.swimming) && field.dominant >= 0) this.home = field.dominant;
    if (this.flight > 0 || this.pounding) this.home = -1;
    const gx = field.gx, gy = field.gy;
    const gmag = Math.sqrt(gx * gx + gy * gy);
    this.gmag = gmag;
    if (gmag > 0.25) {
      // follow the field direction smoothly when it is weak (between planets)
      const k = gmag > 2 ? 1 : (gmag - 0.25) / 1.75;
      const ux = this.upx + (-gx / gmag - this.upx) * k;
      const uy = this.upy + (-gy / gmag - this.upy) * k;
      const ul = Math.sqrt(ux * ux + uy * uy) || 1;
      this.upx = ux / ul;
      this.upy = uy / ul;
    }
    const upx = this.upx, upy = this.upy;
    const tx = upy, ty = -upx; // tangent, "right" when up is +y
    const mass = this.rec.mass;

    // ---------------------------------------------------------------- water
    // analytic ocean: how deep the body centre is below the (wavy) surface
    let oceanSub = 0, oceanDepth = -9;
    for (let k = 0; k < physics.oceans.length; k++) {
      const oc = physics.oceans[k];
      const dx = px - oc.cx, dy = py - oc.cy;
      const dist = Math.sqrt(dx * dx + dy * dy);
      WAVE[0] = Math.atan2(dy, dx) * oc.radius;
      WAVE[1] = field.time;
      oceanWaves();
      const surface = oc.radius + WAVE[2];
      const depth = surface - dist;
      if (depth > oceanDepth) oceanDepth = depth;
      const sub = (depth + 0.6) / 1.2;
      if (sub > oceanSub) oceanSub = sub > 1 ? 1 : sub;
    }
    // particle water: the gravity pass counted water particles around her last step (probe)
    const pw = field.probeCount / 90;
    const particleWet = pw > 1 ? 1 : pw;
    const wet = oceanSub > particleWet ? oceanSub : particleWet;
    this.wet = wet;
    this.inWater = wet > 0.3;
    // mud around her feet (from the same probe): thick going
    const md = field.probeMud / 35;
    this.mud += ((md > 1 ? 1 : md) - this.mud) * 0.25;
    const gm = field.probeGum / 30;
    this.gum += ((gm > 1 ? 1 : gm) - this.gum) * 0.25;
    const fm = field.probeFoam / 90;
    this.foam += ((fm > 1 ? 1 : fm) - this.foam) * 0.25;

    // ---------------------------------------------------------------- ground probe
    // from the centre of the lower capsule circle, along -up
    const rayLength = this.onGround || this.wading ? POGO_REST * 1.8 : POGO_REST;
    const ox = px - qs * C1, oy = py + qc * C1; // body point (0, C1)
    physics.r[0] = ox;
    physics.r[1] = oy;
    physics.r[2] = -upx * rayLength;
    physics.r[3] = -upy * rayLength;
    const hit = this.castRay();
    let hitX = 0, hitY = 0, nX = 0, nY = 0, fraction = 1;
    let ground: BodyRec | undefined;
    if (hit) {
      // [point.x, point.y, normal.x, normal.y, fraction, shapeId.index1, world0, generation, ...]
      const f = physics.mem.f64, s = physics.mem.s;
      hitX = f[s];
      hitY = f[s + 1];
      nX = f[s + 2];
      nY = f[s + 3];
      fraction = f[s + 4];
      this.groundShape = f[s + 5] | 0;
      ground = physics.shapeOwner.get(this.groundShape);
    }
    this.groundDistance = hit ? fraction * rayLength : rayLength;
    const groundDot = hit ? nX * upx + nY * upy : 1;

    // ground velocity at the contact (standing on the boat)
    let gvx = 0, gvy = 0;
    if (ground && ground.kind !== BodyKind.Static) {
      physics.r[0] = hitX;
      physics.r[1] = hitY;
      this.pointVelocity(ground);
      gvx = physics.mem.f64[physics.mem.s];
      gvy = physics.mem.f64[physics.mem.s + 1];
    }
    const relVt = (vx - gvx) * tx + (vy - gvy) * ty;
    const relVn = (vx - gvx) * upx + (vy - gvy) * upy;

    if (this.jumping) {
      this.jumpTicks++;
      // (a small tolerance: the pogo spring keeps a resting capsule bobbing by a few mm/s)
      if (this.jumpTicks > 2 && hit && relVn <= 0.4 && this.groundDistance < POGO_REST * 1.3) this.jumping = false;
      // a hop that ended back in the water
      else if (this.swimming && this.jumpTicks > 10 && relVn < 0.5) this.jumping = false;
    }

    if (this.recover > 0) this.recover -= dt;
    const throttle = this.recover > 0 || this.pounding ? 0 : input.throttle;
    // skid: the input is against her motion along the ground, which is still fast: brake facing the
    // old way; turn (a one-frame snap) once the old motion is nearly gone. In the air she turns at
    // once (air control is weak, so her facing shows where the input steers, not where she drifts)
    const against = -relVt * throttle;
    if (throttle !== 0 && this.onGround && this.walkable && !this.swimming && !this.jumping &&
      against > (this.skidding ? this.skidEnd : this.skidStart)) {
      if (!this.skidding) this.skids++;
      this.skidding = true;
      this.facing = relVt > 0 ? 1 : -1;
    } else {
      this.skidding = false;
      if (throttle !== 0) this.facing = throttle > 0 ? 1 : -1;
    }
    const dir = throttle > 0 ? 1 : -1;

    // forward probe (only while steering): what is right in front of her, and which way it faces
    let frontHit = false, fnX = 0, fnY = 0;
    if (throttle !== 0) {
      physics.r[0] = px;
      physics.r[1] = py;
      physics.r[2] = tx * dir * (CAPSULE_RADIUS + 0.35);
      physics.r[3] = ty * dir * (CAPSULE_RADIUS + 0.35);
      if (this.castRay()) {
        const f = physics.mem.f64, s = physics.mem.s;
        fnX = f[s + 2];
        fnY = f[s + 3];
        // it blocks her if it faces against the stroke (walls, steep flanks; not gentle slopes)
        frontHit = (fnX * tx + fnY * ty) * dir < -0.35;
      }
    }

    // ---------------------------------------------------------------- swim / wade / walk
    // The ground probe wins over wetness: when the pogo can reach ground and her chest is out of the
    // water she wades (the ground controller, slowed), whatever the wetness says. Hysteresis on both
    // the reach and the depth so the shallows do not flicker. Otherwise she swims once wet enough.
    const chestDryIn = oceanDepth < 0.25 && particleWet < 0.7;
    const chestDryStay = oceanDepth < 0.45 && particleWet < 0.85;
    const reach = this.wading ? POGO_REST * 1.3 : POGO_REST * 1.1;
    // supportive ground: walkable (a steep flank under water is no place to stand: she swims and clambers)
    const support = hit && !!ground && !this.jumping && this.groundDistance < reach && groundDot >= this.minGroundDot;
    // from swimming she needs the stricter depth to stand up; walking in, the looser one keeps her wading
    this.wading = support && wet > 0.3 && (this.swimming ? chestDryIn : chestDryStay);
    const wasSwimming = this.swimming;
    if (this.wading) this.swimming = false;
    // hysteresis: in at 0.55, out below 0.25 (no flicker in sloshing shallows)
    else if (!this.swimming && wet > 0.55) this.swimming = true;
    else if (this.swimming && wet < 0.25) this.swimming = false;
    if (this.swimming !== wasSwimming) {
      // entering from the shallows (wading) is not a splash
      this.splashEvent = this.swimming ? (this.wet > 0.7 ? 1 : 0) : -1;
      if (!this.swimming) this.dryTime = 0;
      if (this.swimming) {
        this.pounding = false;
        this.flight = 0;
      }
    }
    this.dryTime += dt;
    // the ocean floats her with b2Shape_ApplyBuoyancy (head and shoulders out when idle)
    if (oceanSub > 0) {
      physics.buoyDensity = 5.8;
      physics.buoyDrag = 2.2;
      physics.applyBuoyancy(this.rec);
      physics.buoyDensity = 1.6;
      physics.buoyDrag = 0.6;
    }
    // particle water: lift her up through it and drag her along with the flow
    if (particleWet > 0.2) {
      const lift = gmag * this.gravityScale * (0.8 + 0.9 * (particleWet - 0.5));
      // currents drag her along the surface only (a waterfall must not pin her to the bottom)
      let flowT = ((field.probeVx - vx) * tx + (field.probeVy - vy) * ty) * 2 * particleWet;
      // swimming against the current she digs in: the river slows her, it does not stop her
      if (this.swimming && input.throttle * flowT < 0) flowT *= 0.3;
      physics.r[0] = mass * (upx * lift + tx * flowT);
      physics.r[1] = mass * (upy * lift + ty * flowT);
      physics.applyForce(id, true);
    }

    // gravity (three times the weight while ground pounding; towards the nearest planet from orbit)
    let fgx = gx * this.gravityScale, fgy = gy * this.gravityScale;
    if (this.pounding) {
      if (gmag > 1) {
        fgx *= 3;
        fgy *= 3;
      } else {
        field.nearest();
        fgx = field.near[0] * 30;
        fgy = field.near[1] * 30;
      }
    }
    physics.r[0] = fgx * mass;
    physics.r[1] = fgy * mass;
    physics.applyForce(id, true);

    if (this.swimming) {
      this.onGround = false;
      this.walkable = false;
    } else if (hit && ground) {
      this.onGround = !this.jumping;
      this.walkable = groundDot >= this.minGroundDot;
    } else {
      this.onGround = false;
      this.walkable = false;
    }
    this.standingOn = this.onGround && ground ? ground : null;
    // ground too steep to stand on: after a moment the pogo lets go and she slides down it (she keeps
    // air steering and her jump, so a steep flank is never a trap)
    if (this.onGround && !this.walkable) this.steepTime += dt;
    else this.steepTime = 0;
    const sliding = this.steepTime > 0.12;

    // wind along the tangent: on the ground she moves as if the ground drifted with a quarter of the
    // wind (a drift when idle, slower against it); in the air it carries her (a drag force, below)
    const windT = this.windX * tx + this.windY * ty;
    const drift = this.onGround && this.walkable ? 0.25 * windT : 0;
    const relW = relVt - drift;
    // Quake style friction and acceleration along the tangent
    let newVt = relW;
    if (this.onGround && this.walkable) {
      const speed = Math.abs(relW);
      if (speed < this.minSpeed) {
        newVt = 0;
      } else {
        const control = speed < this.stopSpeed ? this.stopSpeed : speed;
        const drop = control * this.friction * dt;
        const ns = Math.max(0, speed - drop);
        newVt = relW * (ns / speed);
      }
    }
    // wading in shallow water slows the run
    const desired = (this.wading || (this.inWater && !this.swimming) ? 0.6 : 1) * (1 - 0.55 * this.mud) * (1 - 0.4 * this.gum) * (1 - 0.3 * this.snow) * this.maxSpeed * Math.abs(throttle);
    if (desired > 0) {
      const current = newVt * dir;
      const add = desired - current;
      if (add > 0) {
        const steer = this.walkable ? 1 : this.inWater ? 0.6 : this.airSteer;
        let accel = steer * this.accelerate * this.maxSpeed * dt;
        if (accel > add) accel = add;
        newVt += accel * dir;
      }
    }
    let dv = newVt - relW;
    const maxDv = (this.skidding ? this.skidBrake : this.onGround && this.walkable ? this.maxGroundAccel : this.maxAirAccel) * dt;
    if (dv > maxDv) dv = maxDv;
    else if (dv < -maxDv) dv = -maxDv;
    // the direction of dv (the planet tangent unless a stroke follows the sea floor)
    let sx = tx, sy = ty;

    // jump / springboard / flight / ground pound / swim
    let jumpDv = 0;
    let tangentDv = 0;
    let launchX = 0, launchY = 0;
    if (this.launchQueued) {
      this.launchQueued = false;
      // set the velocity to launchSpeed along the springboard's direction
      launchX = this.launchDir[0] * this.launchSpeed - vx;
      launchY = this.launchDir[1] * this.launchSpeed - vy;
      dv = 0;
      this.flight = this.flightTime;
      this.onGround = false;
      this.walkable = false;
      this.wading = false;
      this.jumping = true;
      this.jumpTicks = 0;
      this.pounding = false;
    } else if (this.bounceQueued > 0 || this.launchUp > 0) {
      // bounced out of lava (relative to the ground) or off the trampoline (absolute): straight up,
      // whatever she was doing
      const vu = this.launchUp > 0 ? this.launchUp - (vx * upx + vy * upy) : this.bounceQueued - relVn;
      launchX = upx * vu;
      launchY = upy * vu;
      this.bounceQueued = 0;
      this.launchUp = 0;
      dv = 0;
      this.onGround = false;
      this.walkable = false;
      this.wading = false;
      this.jumping = true;
      this.jumpTicks = 0;
      this.pounding = false;
    } else if (input.jumpPressed && this.onGround && this.recover <= 0) {
      // any ground she stands on: from a steep flank the jump also kicks her off it
      // (mud holds on to her feet a little)
      jumpDv = Math.max(0, this.jumpSpeed * (1 - 0.3 * this.mud) * (1 - 0.15 * this.gum) - relVn);
      if (!this.walkable) tangentDv = (nX * tx + nY * ty) * 3;
      this.jumps++;
      this.onGround = false;
      this.walkable = false;
      this.wading = false;
      this.jumping = true;
      this.jumpTicks = 0;
    }
    // ---------------------------------------------------------------- swimming
    let swimUp = 0;
    if (this.swimming && launchX === 0) {
      // paddle towards a swim speed, with viscous water drag
      const target = throttle * this.swimSpeed;
      let sdv = target - relVt;
      const maxS = 9 * dt;
      sdv = sdv > maxS ? maxS : sdv < -maxS ? -maxS : sdv;
      dv = sdv;
      if (support && groundDot < 0.98) {
        // touching the sea floor: the stroke follows its slope (not into it)
        const tn = tx * nX + ty * nY;
        const ax = tx - tn * nX, ay = ty - tn * nY;
        const al = Math.sqrt(ax * ax + ay * ay);
        if (al > 1e-3) {
          sx = ax / al;
          sy = ay / al;
        }
      }
      const nearSurface = oceanSub > 0 ? oceanDepth < 0.45 : particleWet < 0.9;
      if (frontHit) {
        // a wall or a steep flank ahead: climb along it towards the surface
        swimUp = 7;
        // at the surface, keep pushing against it to clamber out (a hop over the edge)
        if (nearSurface) this.clamber += dt;
      } else {
        this.clamber = 0;
      }
      if ((input.jumpPressed && (nearSurface || support)) || this.clamber > 0.3) {
        // a hop out of the water: enough to climb onto the boat, a bank, the beach or the islet
        jumpDv = Math.max(0, 7.8 - relVn);
        this.jumps++;
        if (this.clamber > 0.3) tangentDv = 1.5 * dir;
        this.clamber = 0;
        this.jumping = true;
        this.jumpTicks = 0;
      } else if (input.jumpHeld && !nearSurface) {
        swimUp = 9; // stroke towards the surface
      }
      if (input.poundPressed) this.diving = 0.7; // dive
      if (this.diving > 0) {
        this.diving -= dt;
        swimUp = -11;
      }
      // water drag on the vertical motion too
      swimUp -= relVn * this.swimDragUp;
    } else {
      this.diving = 0;
      this.clamber = 0;
    }
    if (input.poundPressed && !this.swimming && !this.onGround && !this.pounding && jumpDv === 0 && launchX === 0) {
      this.pounding = true;
      this.flight = 0;
      if (gmag > 1) {
        // slam straight down along local gravity, killing most of the sideways motion
        jumpDv = -this.poundSpeed - relVn;
        tangentDv = -0.7 * relVt;
      }
    }
    if (this.pounding && this.onGround) {
      this.pounding = false;
      this.poundLanded = true;
      this.recover = 0.3;
    }
    if (this.flight > 0) this.flight -= dt;
    this.levitating = false;
    let thrust = 0;
    if (!this.onGround && input.jumpHeld && this.flight > 0 && jumpDv === 0 && !this.pounding) {
      this.levitating = true;
      thrust = Math.max(gmag * this.gravityScale * 1.15, 7);
    }
    if (this.pounding) dv = 0;

    // ---------------------------------------------------------------- last resort: unstick
    // Input but (almost) no displacement for a second, in a state where the controller may lack
    // authority (not on walkable ground, where the jump always works): a nudge along the surface
    // normal and the throttle. Counted in `unsticks` (the regression sweeps expect it to stay rare).
    const sdx = px - this.stuckX, sdy = py - this.stuckY;
    if (sdx * sdx + sdy * sdy > 0.0025 || throttle === 0 || (this.onGround && this.walkable) || this.levitating || this.pounding) {
      this.stuckX = px;
      this.stuckY = py;
      this.stuckTime = 0;
    } else {
      this.stuckTime += dt;
      if (this.stuckTime > 1 && jumpDv === 0 && launchX === 0) {
        this.stuckTime = 0;
        this.unsticks++;
        let bx = upx, by = upy;
        if (frontHit) {
          bx += fnX * 0.5;
          by += fnY * 0.5;
        } else if (hit) {
          bx += nX * 0.5;
          by += nY * 0.5;
        }
        launchX = bx * 5 + tx * dir * 2.5;
        launchY = by * 5 + ty * dir * 2.5;
        dv = 0;
        this.jumping = true;
        this.jumpTicks = 0;
      }
    }
    if (this.recover > 0 && throttle === 0 && input.throttle !== 0) this.stuckTime = 0;

    // in the air the wind carries her: drag towards the wind velocity
    let wax = 0, way = 0;
    if (!this.onGround && !this.swimming && (this.windX !== 0 || this.windY !== 0)) {
      wax = (this.windX - vx) * 0.9 * dt;
      way = (this.windY - vy) * 0.9 * dt;
    }
    const ix = mass * (dv * sx + tangentDv * tx + (jumpDv + (thrust + swimUp) * dt) * upx + launchX + wax);
    const iy = mass * (dv * sy + tangentDv * ty + (jumpDv + (thrust + swimUp) * dt) * upy + launchY + way);
    if (ix !== 0 || iy !== 0) {
      physics.r[0] = ix;
      physics.r[1] = iy;
      physics.applyImpulse(id, true);
    }
    this.walkSpeed = newVt;
    this.upSpeed = relVn;

    // upright relative to local gravity: drive the angular velocity towards the up angle
    const target = Math.atan2(-upx, upy);
    // leaning into the stroke while swimming, into the wind on the ground
    const lean = this.swimming ? -0.35 * throttle : this.onGround ? Math.max(-0.3, Math.min(0.3, windT * 0.05)) : 0;
    physics.r[0] = wrapAngle(target + lean - this.angle) * (this.swimming ? 6 : 14);
    physics.setAngularVelocity(id);

    // the pogo joint is rebuilt every step (the ground may be a different body)
    const b2 = physics.b2;
    if (this.hasPogo) {
      if (b2.b2Joint_IsValid(this.pogoId)) {
        // [current length, current speed, impulse]
        b2.b2PogoJoint_GetStateInto(this.pogoId, physics.mem.scratch);
        this.pogoVelocity = physics.mem.f64[physics.mem.s + 1];
        this.pogoImpulse = physics.mem.f64[physics.mem.s + 2];
        b2.b2DestroyJoint(this.pogoId);
      }
      this.hasPogo = false;
    }
    if (hit && ground && jumpDv === 0 && launchX === 0 && launchY === 0 && !this.levitating) {
      // a weak pogo on ground too steep to stand on: she settles onto it and slides off
      const weight = mass * Math.max(gmag, 2) * this.gravityScale * (sliding ? 0.002 : 1);
      if (ground !== this.lastGround) {
        this.pogoBase.bodyIdA = ground.id;
        this.lastGround = ground;
      }
      let ax: number, ay: number;
      if (ground.kind === BodyKind.Static) {
        // static terrain bodies sit at the origin with identity rotation
        const go = 4 * ground.index;
        ax = hitX - physics.xf[go];
        ay = hitY - physics.xf[go + 1];
      } else {
        physics.toLocal(ground, hitX, hitY, this.local);
        ax = this.local[0];
        ay = this.local[1];
      }
      // pogo axis = frame B y-axis = local up expressed in the body frame
      const lux = qc * upx + qs * upy, luy = -qs * upx + qc * upy;
      const pa = this.pogoArgs;
      pa[0] = ax;
      pa[1] = ay;
      pa[2] = luy;
      pa[3] = -lux;
      pa[4] = nX;
      pa[5] = nY;
      pa[6] = 100 * weight;
      pa[7] = this.jumping ? 0 : 100 * weight;
      this.createPogo();
    } else {
      this.pogoImpulse = 0;
      this.pogoVelocity = 0;
    }
  }
}
