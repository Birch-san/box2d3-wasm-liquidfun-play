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
import type { b2JointId, b2PogoJointDef, b2Vec2, b2Rot } from 'box2d3-wasm';
import type { BodyRec, Physics } from './physics';
import { BodyKind, CAT_CHARACTER, CAT_ALL } from './physics';
import { clock, wrapAngle } from '../math';
import { handlePtr } from './wasmMemory';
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
// float offsets of b2PogoJointDef fields after `normal` (b2Vec2): hertz, dampingRatio, restLength,
// maxTensionForce, maxCompressionForce, impulse, velocity
const P_TENSION = 5, P_COMPRESSION = 6, P_IMPULSE = 7, P_VELOCITY = 8;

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
  /** velocity along the tangent relative to the ground (for the walk cycle) */
  walkSpeed = 0;
  /** velocity along up */
  upSpeed = 0;
  groundDistance = 0;
  private jumpTicks = 0;

  private pogoId: b2JointId | null = null;
  private pogoImpulse = 0;
  private pogoVelocity = 0;
  private readonly pogoDef: b2PogoJointDef;
  private readonly pogoBase;
  private readonly frameAp: b2Vec2;
  private readonly frameBp: b2Vec2;
  private readonly frameBq: b2Rot;
  private readonly pogoNormal: b2Vec2;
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

    // one pogo joint definition, mutated in place every step; its nested members are borrowed views
    // that are fetched once (each property access would create a new JS handle)
    this.pogoDef = b2.b2DefaultPogoJointDef();
    this.pogoBase = this.pogoDef.base;
    this.frameAp = this.pogoBase.localFrameA.p;
    this.frameBp = this.pogoBase.localFrameB.p;
    this.frameBq = this.pogoBase.localFrameB.q;
    this.pogoNormal = this.pogoDef.normal;
    this.pogoBase.bodyIdB = this.rec.id;
    this.pogoBase.collideConnected = true;
    this.pogoDef.restLength = POGO_REST;
    this.pogoDef.hertz = this.pogoHertz;
    this.pogoDef.dampingRatio = this.pogoDamping;
    this.frameBp.x = 0;
    this.frameBp.y = C1;

    // raw float indices of the def's fields in wasm memory (see wasmMemory.ts), verified once
    this.iA = handlePtr(this.frameAp) >> 2;
    this.iQ = handlePtr(this.frameBq) >> 2;
    this.iN = handlePtr(this.pogoNormal) >> 2;
    const f = physics.mem.f32;
    this.pogoDef.maxTensionForce = 123.5;
    this.pogoDef.maxCompressionForce = 234.5;
    this.pogoDef.impulse = 3.25;
    this.pogoDef.velocity = -1.5;
    this.frameAp.x = 0.75;
    this.frameBq.s = 0.5;
    this.raw = this.iA > 0 && this.iQ > 0 && this.iN > 0 && f[this.iA] === 0.75 && f[this.iQ + 1] === 0.5 &&
      f[this.iN + P_TENSION] === 123.5 && f[this.iN + P_COMPRESSION] === 234.5 && f[this.iN + P_IMPULSE] === 3.25 &&
      f[this.iN + P_VELOCITY] === -1.5;
    if (!this.raw) console.warn('pogo joint def layout check failed: using the (allocating) embind setters');
  }

  private readonly iA: number;
  private readonly iQ: number;
  private readonly iN: number;
  private readonly raw: boolean;
  private lastGround: BodyRec | null = null;
  /** raw ray result reads, enabled once the layout has been checked against the embind getters */
  private rayRaw = false;
  private rayChecks = 0;

  private checkRayLayout(result: object, x: number, y: number, nx: number, ny: number, fraction: number, index1: number): void {
    const ptr = handlePtr(result) >> 2;
    const f = this.physics.mem.f32;
    this.rayRaw = ptr > 0 && f[ptr + 2] === Math.fround(x) && f[ptr + 3] === Math.fround(y) && f[ptr + 4] === Math.fround(nx) &&
      f[ptr + 5] === Math.fround(ny) && f[ptr + 6] === Math.fround(fraction) && this.physics.mem.i32[ptr] === index1;
    if (!this.rayRaw) console.warn('b2RayResult layout check failed: reading it through embind getters');
  }

  teleport(x: number, y: number): void {
    const b2 = this.physics.b2;
    const p = this.physics.v1;
    p.x = x;
    p.y = y;
    const rot = b2.b2Body_GetRotation(this.rec.id);
    b2.b2Body_SetTransform(this.rec.id, p, rot);
    rot.delete();
    p.x = 0;
    p.y = 0;
    b2.b2Body_SetLinearVelocity(this.rec.id, p);
    this.x = x;
    this.y = y;
    this.jumping = false;
    this.pounding = false;
    this.flight = 0;
    this.destroyPogo();
  }

  private destroyPogo(): void {
    if (this.pogoId !== null) {
      const b2 = this.physics.b2;
      if (b2.b2Joint_IsValid(this.pogoId)) b2.b2DestroyJoint(this.pogoId);
      this.pogoId = null;
    }
    this.pogoImpulse = 0;
    this.pogoVelocity = 0;
  }

  /**
   * After each step (after Physics.postStep, which read the capsule's transform from wasm memory):
   * one embind return for the velocity, deleted immediately.
   */
  sync(): void {
    const physics = this.physics;
    const o = 4 * this.rec.index;
    this.x = physics.xf[o];
    this.y = physics.xf[o + 1];
    this.angle = Math.atan2(physics.xf[o + 3], physics.xf[o + 2]);
    const v = physics.b2.b2Body_GetLinearVelocity(this.rec.id);
    this.vx = v.x;
    this.vy = v.y;
    v.delete();
  }

  /** before each physics step */
  update(input: CharacterInput): void {
    const dt = clock[1];
    const physics = this.physics;
    const b2 = physics.b2;
    const id = this.rec.id;
    // current state, read after the previous step (sync())
    const px = this.x, py = this.y;
    const qc = Math.cos(this.angle), qs = Math.sin(this.angle);
    let vx = this.vx, vy = this.vy;

    // local gravity; in (near) zero gravity keep the previous up
    const field = physics.field;
    field.at[0] = px;
    field.at[1] = py;
    field.sample();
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
    const wasSwimming = this.swimming;
    // hysteresis: in at 0.55, out below 0.25 (no flicker in sloshing shallows)
    if (!this.swimming && wet > 0.55) this.swimming = true;
    else if (this.swimming && wet < 0.25) this.swimming = false;
    if (this.swimming !== wasSwimming) {
      this.splashEvent = this.swimming ? 1 : -1;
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
      const flowT = ((field.probeVx - vx) * tx + (field.probeVy - vy) * ty) * 2 * particleWet;
      physics.setVec(0, mass * (upx * lift + tx * flowT), mass * (upy * lift + ty * flowT));
      b2.b2Body_ApplyForceToCenter(id, physics.v1, true);
    }

    // gravity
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
    physics.setVec(0, fgx * mass, fgy * mass);
    b2.b2Body_ApplyForceToCenter(id, physics.v1, true);

    // ground probe from the centre of the lower capsule circle, along -up
    const rayLength = this.onGround ? POGO_REST * 1.8 : POGO_REST;
    const ox = px - qs * C1, oy = py + qc * C1; // body point (0, C1)
    physics.setVec(1, ox, oy);
    physics.setVec(2, -upx * rayLength, -upy * rayLength);
    const result = b2.b2World_CastRayClosest(physics.worldId, physics.v2, physics.v3, physics.queryFilter);
    const hit = result.hit;
    let hitX = 0, hitY = 0, nX = 0, nY = 0, fraction = 1;
    let ground: BodyRec | undefined;
    if (hit) {
      // b2RayResult { b2ShapeId shapeId; b2Vec2 point, normal; float fraction; ... } read from wasm
      // memory: each embind property access (result.point, .normal, .shapeId) would create a handle
      const ptr = this.rayRaw ? handlePtr(result) >> 2 : 0;
      if (ptr > 0) {
        const f = physics.mem.f32;
        hitX = f[ptr + 2];
        hitY = f[ptr + 3];
        nX = f[ptr + 4];
        nY = f[ptr + 5];
        fraction = f[ptr + 6];
        ground = physics.shapeOwner.get(physics.mem.i32[ptr]);
      } else {
        const point = result.point;
        const normal = result.normal;
        const shapeId = result.shapeId;
        hitX = point.x;
        hitY = point.y;
        nX = normal.x;
        nY = normal.y;
        fraction = result.fraction;
        ground = physics.shapeOwner.get(shapeId.index1);
        if (this.rayRaw === false && this.rayChecks++ < 1) this.checkRayLayout(result, hitX, hitY, nX, nY, fraction, shapeId.index1);
      }
    }
    result.delete();
    this.groundDistance = hit ? fraction * rayLength : rayLength;

    // ground velocity at the contact (standing on the boat)
    let gvx = 0, gvy = 0;
    if (ground && ground.kind !== BodyKind.Static) {
      physics.setVec(1, hitX, hitY);
      const gv = b2.b2Body_GetWorldPointVelocity(ground.id, physics.v2);
      gvx = gv.x;
      gvy = gv.y;
      gv.delete();
    }

    const relVt = (vx - gvx) * tx + (vy - gvy) * ty;
    const relVn = (vx - gvx) * upx + (vy - gvy) * upy;

    if (this.jumping) {
      this.jumpTicks++;
      // (a small tolerance: the pogo spring keeps a resting capsule bobbing by a few mm/s)
      if (this.jumpTicks > 2 && hit && relVn <= 0.4 && this.groundDistance < POGO_REST * 1.3) this.jumping = false;
    }
    // swimming: no ground unless she is actually standing in the shallows
    const wading = this.swimming && hit && !!ground && wet < 0.8 && this.groundDistance < POGO_REST * 1.1;
    if (this.swimming && !wading) {
      this.onGround = false;
      this.walkable = false;
    } else if (hit && ground) {
      this.onGround = !this.jumping;
      this.walkable = nX * upx + nY * upy >= this.minGroundDot;
    } else {
      this.onGround = false;
      this.walkable = false;
    }

    // Quake style friction and acceleration along the tangent
    let newVt = relVt;
    if (this.onGround) {
      const speed = Math.abs(relVt);
      if (speed < this.minSpeed) {
        newVt = 0;
      } else {
        const control = speed < this.stopSpeed ? this.stopSpeed : speed;
        const drop = control * this.friction * dt;
        const ns = Math.max(0, speed - drop);
        newVt = relVt * (ns / speed);
      }
    }
    if (this.recover > 0) this.recover -= dt;
    const throttle = this.recover > 0 || this.pounding ? 0 : input.throttle;
    if (throttle !== 0) this.facing = throttle > 0 ? 1 : -1;
    // wading in shallow water slows the run
    const desired = (wading || (this.inWater && !this.swimming) ? 0.6 : 1) * this.maxSpeed * Math.abs(throttle);
    const dir = throttle > 0 ? 1 : -1;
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
    let dv = newVt - relVt;
    const maxDv = (this.onGround ? (this.walkable ? this.maxGroundAccel : 0) : this.maxAirAccel) * dt;
    if (dv > maxDv) dv = maxDv;
    else if (dv < -maxDv) dv = -maxDv;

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
      this.jumping = true;
      this.jumpTicks = 0;
      this.pounding = false;
    } else if (input.jumpPressed && this.onGround && this.walkable && this.recover <= 0) {
      jumpDv = Math.max(0, this.jumpSpeed - relVn);
      this.onGround = false;
      this.walkable = false;
      this.jumping = true;
      this.jumpTicks = 0;
    }
    // ---------------------------------------------------------------- swimming
    let swimUp = 0;
    if (this.swimming && !wading && launchX === 0) {
      // paddle along the tangent towards a swim speed, with viscous water drag
      const target = throttle * this.swimSpeed;
      let sdv = target - relVt;
      const maxS = 9 * dt;
      sdv = sdv > maxS ? maxS : sdv < -maxS ? -maxS : sdv;
      dv = sdv;
      const nearSurface = oceanSub > 0 ? oceanDepth < 0.45 : particleWet < 0.9;
      if (input.jumpPressed && nearSurface) {
        // a hop out of the water: enough to climb onto the boat, a bank or the beach
        jumpDv = Math.max(0, 7.8 - relVn);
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
      swimUp -= relVn * 1.5;
    } else {
      this.diving = 0;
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
    dv += tangentDv;

    const ix = mass * (dv * tx + (jumpDv + (thrust + swimUp) * dt) * upx + launchX);
    const iy = mass * (dv * ty + (jumpDv + (thrust + swimUp) * dt) * upy + launchY);
    if (ix !== 0 || iy !== 0) {
      physics.setVec(0, ix, iy);
      b2.b2Body_ApplyLinearImpulseToCenter(id, physics.v1, true);
    }
    this.walkSpeed = newVt;
    this.upSpeed = relVn;

    // upright relative to local gravity: drive the angular velocity towards the up angle
    const target = Math.atan2(-upx, upy);
    const lean = this.swimming && !wading ? -0.35 * throttle : 0;
    b2.b2Body_SetAngularVelocity(id, wrapAngle(target + lean - this.angle) * (this.swimming ? 6 : 14));

    // the pogo joint is rebuilt every step (the ground may be a different body)
    if (this.pogoId !== null) {
      if (b2.b2Joint_IsValid(this.pogoId)) {
        this.pogoImpulse = b2.b2PogoJoint_GetImpulse(this.pogoId);
        this.pogoVelocity = b2.b2PogoJoint_GetCurrentSpeed(this.pogoId);
        b2.b2DestroyJoint(this.pogoId);
      }
      this.pogoId = null;
    }
    if (hit && ground && jumpDv === 0 && launchX === 0 && launchY === 0 && !this.levitating) {
      const weight = mass * Math.max(gmag, 2) * this.gravityScale;
      const def = this.pogoDef;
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
      const tension = this.jumping ? 0 : 100 * weight;
      if (this.raw) {
        const f = physics.mem.f32;
        f[this.iA] = ax;
        f[this.iA + 1] = ay;
        f[this.iQ] = luy;
        f[this.iQ + 1] = -lux;
        const n = this.iN;
        f[n] = nX;
        f[n + 1] = nY;
        f[n + P_COMPRESSION] = 100 * weight;
        f[n + P_TENSION] = tension;
        f[n + P_IMPULSE] = this.pogoImpulse;
        f[n + P_VELOCITY] = this.pogoVelocity;
      } else {
        this.frameAp.x = ax;
        this.frameAp.y = ay;
        this.frameBq.c = luy;
        this.frameBq.s = -lux;
        this.pogoNormal.x = nX;
        this.pogoNormal.y = nY;
        def.maxCompressionForce = 100 * weight;
        def.maxTensionForce = tension;
        def.impulse = this.pogoImpulse;
        def.velocity = this.pogoVelocity;
      }
      this.pogoId = b2.b2CreatePogoJoint(physics.worldId, def);
    } else {
      this.pogoImpulse = 0;
      this.pogoVelocity = 0;
    }
  }
}
