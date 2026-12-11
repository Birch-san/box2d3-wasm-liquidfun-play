// The Box2D world, its bodies and the per-step application of variable gravity and buoyancy.
//
// Hot path rules followed here (see README "No GC in the frame loop"), with box2d3-wasm's zero-garbage
// helpers:
// - forces, velocities and transforms go through the ...From helpers: the doubles are written into the
//   `r` argument block in wasm memory and the call passes only ids, integers and booleans, which does
//   not allocate even in code V8 has not optimized,
// - ids are plain JS objects created at load time and reused (passing them allocates nothing),
// - body transforms, velocities and the awake flags come from one BodyStateBuffer update per step (the
//   bodies that moved in the step), read through a Float32Array over the wasm heap.
import type { Box2D } from './box2d';
import type { b2BodyId, b2ShapeId, b2WorldId, TaskSystem, b2QueryFilter, b2ParticleSystemId, BodyStateBuffer } from 'liquidfun3-wasm';
import { GravityField } from './gravity';
import { WasmMemory } from './wasmMemory';
import type { Pt } from '../level/geometry';
import type { MeshBuilder } from '../render/mesh';

export const CAT_TERRAIN = 0x0001;
export const CAT_CHARACTER = 0x0002;
export const CAT_PROP = 0x0004;
/** trees: rain and the ground probe of nothing; Mizuha and fruit pass in front of them */
export const CAT_TREE = 0x0008;
export const CAT_ALL = 0xffff;

export const enum BodyKind {
  Static = 0,
  Kinematic = 1,
  Dynamic = 2,
}

export interface ShapeOptions {
  density?: number;
  friction?: number;
  restitution?: number;
  category?: number;
  mask?: number;
  /** analytic buoyancy in the ocean */
  buoyant?: boolean;
  rollingResistance?: number;
}

export interface BodyRec {
  index: number;
  id: b2BodyId;
  kind: BodyKind;
  name: string;
  /** apply variable gravity */
  gravity: boolean;
  /** pulled by the witch's magic (light props) */
  magnetic: boolean;
  mass: number;
  lcx: number;
  lcy: number;
  awake: boolean;
  shapes: b2ShapeId[];
  buoyant: b2ShapeId[];
  mesh: MeshBuilder | null;
  /** a gravity source this body was placed on (kept "upright" for rendering hints) */
  linearDampingInOcean: number;
  /** slot in Physics.states (non-static bodies), -1 for static bodies */
  slot: number;
}

/** values per body in a BodyStateBuffer: x, y, cos, sin, vx, vy, angular velocity, awake */
const STATE_STRIDE = 8;

export interface Ocean {
  cx: number;
  cy: number;
  radius: number;
  density: number;
}

export interface WorldStats {
  stepMs: number;
  particleMs: number;
  bodyPassMs: number;
  steps: number;
}

export class Physics {
  readonly worldId: b2WorldId;
  readonly field = new GravityField();
  readonly bodies: BodyRec[] = [];
  readonly dynamics: BodyRec[] = [];
  /** per body: x, y, cos, sin (updated after each step for the bodies that moved) */
  xf = new Float32Array(4 * 256);
  readonly shapeOwner = new Map<number, BodyRec>();
  /** what each shape sounds like underfoot (Surface, by shape index1; 0 = decided by the planet) */
  readonly surface = new Uint8Array(65536);
  /** the surface code given to the shapes created next (set by the level builder) */
  surfaceTag = 0;
  readonly oceans: Ocean[] = [];
  /** the static body that holds all terrain, at the origin */
  readonly ground: BodyRec;
  systemId: b2ParticleSystemId | null = null;
  readonly queryFilter: b2QueryFilter;
  readonly stats: WorldStats = { stepMs: 0, particleMs: 0, bodyPassMs: 0, steps: 0 };
  readonly subSteps = 4;

  /**
   * the argument block of the ...From helpers in wasm memory (Physics.mem.r): the small wrappers below
   * (applyForce, setVelocity, setTransform...) take their numbers from it
   */
  get r(): Float64Array {
    return this.mem.r;
  }
  /** transforms, velocities and awake flags of all non-static bodies, updated after every step */
  readonly states: BodyStateBuffer;
  private readonly moving: BodyRec[] = [];

  /** mouse magic acting on light bodies */
  attractX = 0;
  attractY = 0;
  attractMode = 0;
  attractRadius = 4;

  constructor(readonly b2: Box2D, readonly taskSystem: TaskSystem | null) {
    const def = b2.b2DefaultWorldDef();
    def.gravity.x = 0;
    def.gravity.y = 0;
    def.contactHertz = 30;
    def.maximumLinearSpeed = 60;
    this.worldId = taskSystem ? b2.b2CreateThreadedWorld(def, taskSystem) : b2.b2CreateWorld(def);
    def.delete();
    // Box2D's profile timers read performance.now() ~70 times per step (garbage): only while the stats
    // are shown (setProfiling). The step time itself is measured once around b2World_Step.
    b2.b2World_EnableProfiling(this.worldId, false);
    this.queryFilter = b2.b2DefaultQueryFilter();
    this.queryFilter.categoryBits = CAT_CHARACTER;
    this.queryFilter.maskBits = CAT_ALL & ~CAT_CHARACTER & ~CAT_TREE;
    this.mem = new WasmMemory(b2);
    this.states = new b2.BodyStateBuffer(256);
    this.ground = this.addBody({ kind: BodyKind.Static, x: 0, y: 0, name: 'ground' });
  }

  readonly mem: WasmMemory;

  /** Box2D's own step profile (b2World_GetProfile), for the stats display */
  setProfiling(on: boolean): void {
    this.b2.b2World_EnableProfiling(this.worldId, on);
  }

  // ---------------------------------------------------------------- small wrappers (arguments in r)

  /** force r[0], r[1] at the centre of mass */
  applyForce(id: b2BodyId, wake: boolean): void {
    this.b2.b2Body_ApplyForceToCenterFrom(id, this.mem.args, wake);
  }

  /** linear impulse r[0], r[1] at the centre of mass */
  applyImpulse(id: b2BodyId, wake: boolean): void {
    this.b2.b2Body_ApplyLinearImpulseToCenterFrom(id, this.mem.args, wake);
  }

  /** angular velocity r[0] */
  setAngularVelocity(id: b2BodyId): void {
    this.b2.b2Body_SetAngularVelocityFrom(id, this.mem.args);
  }

  /** linear velocity r[0], r[1] */
  setVelocity(id: b2BodyId): void {
    this.b2.b2Body_SetLinearVelocityFrom(id, this.mem.args);
  }

  /**
   * position r[0], r[1] and rotation (cos r[2], sin r[3]); the body's cached state is refreshed (a body
   * moved while asleep reports no move event)
   */
  setTransform(rec: BodyRec): void {
    this.b2.b2Body_SetTransformFrom(rec.id, this.mem.args);
    this.refreshBody(rec);
  }

  /** after enabling/disabling a body or moving it by hand: re-read its state now */
  refreshBody(rec: BodyRec): void {
    if (rec.slot < 0) return;
    this.states.UpdateSlot(rec.slot);
    this.readState(rec);
  }

  // ---------------------------------------------------------------- building (load time)

  addBody(o: {
    kind: BodyKind; x: number; y: number; angle?: number; name: string; gravity?: boolean;
    linearDamping?: number; angularDamping?: number; bullet?: boolean; magnetic?: boolean; fixedRotation?: boolean;
    sleep?: boolean;
  }): BodyRec {
    const b2 = this.b2;
    const def = b2.b2DefaultBodyDef();
    def.type = o.kind === BodyKind.Static ? b2.b2BodyType.b2_staticBody
      : o.kind === BodyKind.Kinematic ? b2.b2BodyType.b2_kinematicBody : b2.b2BodyType.b2_dynamicBody;
    def.position.x = o.x;
    def.position.y = o.y;
    const angle = o.angle ?? 0;
    def.rotation.c = Math.cos(angle);
    def.rotation.s = Math.sin(angle);
    def.gravityScale = 0;
    def.linearDamping = o.linearDamping ?? 0;
    def.angularDamping = o.angularDamping ?? 0.05;
    def.isBullet = o.bullet ?? false;
    def.fixedRotation = o.fixedRotation ?? false;
    def.enableSleep = o.sleep ?? true;
    const id = b2.b2CreateBody(this.worldId, def);
    def.delete();
    const rec: BodyRec = {
      index: this.bodies.length, id, kind: o.kind, name: o.name, gravity: o.gravity ?? o.kind === BodyKind.Dynamic,
      magnetic: o.magnetic ?? false, mass: 0, lcx: 0, lcy: 0, awake: true, shapes: [], buoyant: [], mesh: null,
      linearDampingInOcean: 0, slot: -1,
    };
    b2.b2Body_SetUserData(id, rec.index + 1);
    this.bodies.push(rec);
    if (this.xf.length < 4 * this.bodies.length) {
      const bigger = new Float32Array(this.xf.length * 2);
      bigger.set(this.xf);
      this.xf = bigger;
    }
    const o4 = 4 * rec.index;
    this.xf[o4] = o.x;
    this.xf[o4 + 1] = o.y;
    this.xf[o4 + 2] = Math.cos(angle);
    this.xf[o4 + 3] = Math.sin(angle);
    if (o.kind === BodyKind.Dynamic) this.dynamics.push(rec);
    if (o.kind !== BodyKind.Static) {
      rec.slot = this.states.Add(id);
      this.moving.push(rec);
    }
    return rec;
  }

  private shapeDef(o: ShapeOptions) {
    const sd = this.b2.b2DefaultShapeDef();
    sd.density = o.density ?? 1;
    sd.material.friction = o.friction ?? 0.6;
    sd.material.restitution = o.restitution ?? 0;
    sd.material.rollingResistance = o.rollingResistance ?? 0;
    sd.filter.categoryBits = o.category ?? CAT_PROP;
    sd.filter.maskBits = o.mask ?? CAT_ALL;
    return sd;
  }

  private registerShape(rec: BodyRec, shapeId: b2ShapeId, o: ShapeOptions): b2ShapeId {
    rec.shapes.push(shapeId);
    this.shapeOwner.set(shapeId.index1, rec);
    if (shapeId.index1 < this.surface.length) this.surface[shapeId.index1] = this.surfaceTag;
    if (o.buoyant) rec.buoyant.push(shapeId);
    return shapeId;
  }

  /** convex polygon in body local coordinates (at most 8 points) */
  addPolygon(rec: BodyRec, points: Pt[], o: ShapeOptions = {}, radius = 0): b2ShapeId {
    const b2 = this.b2;
    const hull = b2.b2ComputeHull(points.map(([x, y]) => ({ x, y })));
    const poly = b2.b2MakePolygon(hull, radius);
    const sd = this.shapeDef(o);
    const id = b2.b2CreatePolygonShape(rec.id, sd, poly);
    sd.delete();
    poly.delete();
    hull.delete();
    return this.registerShape(rec, id, o);
  }

  addBox(rec: BodyRec, hx: number, hy: number, cx = 0, cy = 0, angle = 0, o: ShapeOptions = {}): b2ShapeId {
    const b2 = this.b2;
    const centre = new b2.b2Vec2(cx, cy);
    const rot = b2.b2MakeRot(angle);
    const poly = b2.b2MakeOffsetBox(hx, hy, centre, rot);
    const sd = this.shapeDef(o);
    const id = b2.b2CreatePolygonShape(rec.id, sd, poly);
    sd.delete();
    poly.delete();
    rot.delete();
    centre.delete();
    return this.registerShape(rec, id, o);
  }

  addCircle(rec: BodyRec, cx: number, cy: number, r: number, o: ShapeOptions = {}): b2ShapeId {
    const b2 = this.b2;
    const circle = new b2.b2Circle();
    circle.center.x = cx;
    circle.center.y = cy;
    circle.radius = r;
    const sd = this.shapeDef(o);
    const id = b2.b2CreateCircleShape(rec.id, sd, circle);
    sd.delete();
    circle.delete();
    return this.registerShape(rec, id, o);
  }

  addCapsule(rec: BodyRec, x1: number, y1: number, x2: number, y2: number, r: number, o: ShapeOptions = {}): b2ShapeId {
    const b2 = this.b2;
    const capsule = new b2.b2Capsule();
    capsule.center1.x = x1;
    capsule.center1.y = y1;
    capsule.center2.x = x2;
    capsule.center2.y = y2;
    capsule.radius = r;
    const sd = this.shapeDef(o);
    const id = b2.b2CreateCapsuleShape(rec.id, sd, capsule);
    sd.delete();
    capsule.delete();
    return this.registerShape(rec, id, o);
  }

  /** closed chain loop (counter-clockwise: collides on the outside) */
  addChainLoop(rec: BodyRec, points: Pt[], o: ShapeOptions = {}): void {
    const b2 = this.b2;
    const def = b2.b2DefaultChainDef();
    def.SetPoints(points.map(([x, y]) => ({ x, y })));
    def.isLoop = true;
    def.filter.categoryBits = o.category ?? CAT_TERRAIN;
    def.filter.maskBits = o.mask ?? CAT_ALL;
    def.SetMaterials([{ friction: o.friction ?? 0.7, restitution: o.restitution ?? 0 }]);
    const chainId = b2.b2CreateChain(rec.id, def);
    def.delete();
    const count = b2.b2Chain_GetSegmentCount(chainId);
    const segments = b2.b2Chain_GetSegments(chainId, count) as b2ShapeId[];
    for (const s of segments) this.registerShape(rec, s, o);
  }

  /** call after adding the shapes of a dynamic body */
  finishBody(rec: BodyRec): void {
    if (rec.kind !== BodyKind.Dynamic) return;
    const b2 = this.b2;
    rec.mass = b2.b2Body_GetMass(rec.id);
    const lc = b2.b2Body_GetLocalCenter(rec.id);
    rec.lcx = lc.x;
    rec.lcy = lc.y;
    lc.delete();
  }

  // ---------------------------------------------------------------- per step

  /**
   * After each step: refresh the cached transforms (and awake flags) of the bodies that moved, from one
   * BodyStateBuffer update (b2World's body move events). The cache is used for rendering and for the
   * forces before the next step, so each body is read once per step.
   */
  postStep(): void {
    this.states.UpdateMoved(this.worldId);
    this.mem.refresh();
    const moving = this.moving;
    for (let i = 0; i < moving.length; i++) this.readState(moving[i]);
  }

  /** linear velocity of a non-static body after the last step, into out[0..1] */
  velocity(rec: BodyRec, out: Float64Array): void {
    const f = this.mem.f32, k = (this.states.GetDataPointer() >> 2) + rec.slot * STATE_STRIDE;
    out[0] = f[k + 4];
    out[1] = f[k + 5];
  }

  private readState(rec: BodyRec): void {
    const f = this.mem.f32, xf = this.xf;
    const k = (this.states.GetDataPointer() >> 2) + rec.slot * STATE_STRIDE;
    const o = 4 * rec.index;
    xf[o] = f[k];
    xf[o + 1] = f[k + 1];
    xf[o + 2] = f[k + 2];
    xf[o + 3] = f[k + 3];
    rec.awake = f[k + 7] > 0;
  }

  /** water density and linear drag for applyBuoyancy (the witch uses her own) */
  buoyDensity = 1.6;
  buoyDrag = 0.6;
  /** where the camera is (bodies far from it are refreshed less often) */
  focusX = 0;
  focusY = 0;

  /** before each step: gravity, buoyancy and magic for awake dynamic bodies */
  preStep(): void {
    const t0 = performance.now();
    const field = this.field;
    const xf = this.xf;
    const dyn = this.dynamics;
    for (let i = 0; i < dyn.length; i++) {
      const rec = dyn[i];
      if (!rec.awake || !rec.gravity) continue;
      const o = 4 * rec.index;
      const c = xf[o + 2], s = xf[o + 3];
      const wx = xf[o] + c * rec.lcx - s * rec.lcy;
      const wy = xf[o + 1] + s * rec.lcx + c * rec.lcy;
      field.at[0] = wx;
      field.at[1] = wy;
      field.sample();
      let fx = field.gx * rec.mass, fy = field.gy * rec.mass;
      if (this.attractMode !== 0 && rec.magnetic) {
        const dx = this.attractX - wx, dy = this.attractY - wy;
        const d2 = dx * dx + dy * dy;
        const r = this.attractRadius * 1.3;
        if (d2 < r * r && d2 > 1e-4) {
          const d = Math.sqrt(d2);
          const a = this.attractMode * 22 * (1 - d / r) / d;
          fx += dx * a * rec.mass;
          fy += dy * a * rec.mass;
        }
      }
      const r = this.r;
      r[0] = fx;
      r[1] = fy;
      this.applyForce(rec.id, false);
      if (rec.buoyant.length > 0) this.applyBuoyancy(rec);
    }
    this.stats.bodyPassMs = performance.now() - t0;
  }

  /**
   * Analytic buoyancy: the local water plane is the tangent of the ocean circle under the body
   * (normal = away from the planet centre, i.e. against gravity), surface at the ocean radius.
   * b2Shape_ApplyBuoyancyWithGravity takes the local gravity (the world gravity is zero).
   */
  applyBuoyancy(rec: BodyRec): void {
    // the body centre is in field.at (and field.gx/gy is the gravity there): no double arguments
    const wx = this.field.at[0], wy = this.field.at[1];
    for (let k = 0; k < this.oceans.length; k++) {
      const ocean = this.oceans[k];
      const dx = wx - ocean.cx, dy = wy - ocean.cy;
      const d2 = dx * dx + dy * dy;
      const reach = ocean.radius + 3;
      if (d2 > reach * reach || d2 < 1e-6) continue;
      const d = Math.sqrt(d2);
      // b2Shape_ApplyBuoyancyWithGravityFrom: normal, surface point, density, current, linear and
      // angular drag, gravity
      const r = this.r;
      r[0] = dx / d;
      r[1] = dy / d;
      r[2] = ocean.cx + r[0] * ocean.radius;
      r[3] = ocean.cy + r[1] * ocean.radius;
      r[4] = this.buoyDensity;
      r[5] = 0;
      r[6] = 0;
      r[7] = this.buoyDrag;
      r[8] = 0.6;
      r[9] = this.field.gx;
      r[10] = this.field.gy;
      for (let j = 0; j < rec.buoyant.length; j++) this.b2.b2Shape_ApplyBuoyancyWithGravityFrom(rec.buoyant[j], this.mem.args, false);
    }
  }

  step(dt: number): void {
    const t0 = performance.now();
    this.b2.b2World_Step(this.worldId, dt, this.subSteps);
    this.taskSystem?.ClearTasks();
    this.stats.stepMs = performance.now() - t0;
    this.stats.steps++;
  }

  /** world point -> body local point using the cached transform */
  toLocal(rec: BodyRec, x: number, y: number, out: Float64Array): void {
    const o = 4 * rec.index;
    const dx = x - this.xf[o], dy = y - this.xf[o + 1];
    const c = this.xf[o + 2], s = this.xf[o + 3];
    out[0] = c * dx + s * dy;
    out[1] = -s * dx + c * dy;
  }
}
