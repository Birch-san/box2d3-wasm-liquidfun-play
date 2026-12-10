// The Box2D world, its bodies and the per-step application of variable gravity and buoyancy.
//
// Hot path rules followed here (see README "No GC pauses"):
// - argument objects (b2Vec2) are created once and written through a Float32Array aliasing their
//   wasm memory (setVec), because embind setters box doubles and b2Vec2.Set() returns a new handle,
// - ids are plain JS objects created at load time and reused,
// - body transforms are read from a C++ debug-draw command buffer in wasm memory (one b2World_Draw
//   per step) instead of b2Body_GetPosition/GetRotation, which return garbage handles.
import type { Box2D } from './box2d';
import type { b2BodyId, b2ShapeId, b2Vec2, b2WorldId, TaskSystem, b2QueryFilter, b2ParticleSystemId } from 'box2d3-wasm';
import { GravityField } from './gravity';
import { WasmMemory, handlePtr } from './wasmMemory';
import type { DebugDrawCommandBuffer } from 'box2d3-wasm';
import type { Pt } from '../level/geometry';
import type { MeshBuilder } from '../render/mesh';

export const CAT_TERRAIN = 0x0001;
export const CAT_CHARACTER = 0x0002;
export const CAT_PROP = 0x0004;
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
  /** for capsule-only bodies: local axis angle and midpoint (transforms from capsule draw commands) */
  capsuleAngle: number;
  /** local midpoint of the capsule */
  capMx: number;
  capMy: number;
}

/** shape customColor marker: 0xA0 in the high byte, body index in the low 16 bits */
const COLOR_MARK = 0xa00000;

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
  /** per body: x, y, cos, sin (updated each step for awake dynamic bodies) */
  xf = new Float32Array(4 * 256);
  readonly shapeOwner = new Map<number, BodyRec>();
  readonly oceans: Ocean[] = [];
  /** the static body that holds all terrain, at the origin */
  readonly ground: BodyRec;
  systemId: b2ParticleSystemId | null = null;
  readonly queryFilter: b2QueryFilter;
  readonly stats: WorldStats = { stepMs: 0, particleMs: 0, bodyPassMs: 0, steps: 0 };
  readonly subSteps = 4;

  // reusable argument objects
  readonly v1: b2Vec2;
  readonly v2: b2Vec2;
  readonly v3: b2Vec2;
  private readonly zero: b2Vec2;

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
    this.v1 = new b2.b2Vec2(0, 0);
    this.v2 = new b2.b2Vec2(0, 0);
    this.v3 = new b2.b2Vec2(0, 0);
    this.zero = new b2.b2Vec2(0, 0);
    this.queryFilter = b2.b2DefaultQueryFilter();
    this.queryFilter.categoryBits = CAT_CHARACTER;
    this.queryFilter.maskBits = CAT_ALL & ~CAT_CHARACTER;
    this.ground = this.addBody({ kind: BodyKind.Static, x: 0, y: 0, name: 'ground' });

    this.mem = new WasmMemory(b2);
    this.vi = [handlePtr(this.v1) >> 2, handlePtr(this.v2) >> 2, handlePtr(this.v3) >> 2, handlePtr(this.zero) >> 2];
    // check the raw layout against the embind setters once
    this.v1.x = 1.25;
    this.v1.y = -2.5;
    this.rawVecs = this.vi[0] > 0 && this.mem.f32[this.vi[0]] === 1.25 && this.mem.f32[this.vi[0] + 1] === -2.5;
    if (!this.rawVecs) console.warn('b2Vec2 memory layout check failed: using the (allocating) embind setters');

    this.drawBuffer = new b2.DebugDrawCommandBuffer(8192);
    const draw = this.drawBuffer.GetDebugDraw()!;
    draw.drawShapes = true;
    draw.drawJoints = false;
    draw.drawParticles = false;
    draw.drawJointExtras = false;
    this.debugDraw = draw;
    this.cmdStride = this.drawBuffer.GetCommandStride();
  }

  readonly mem: WasmMemory;
  /** float indices of v1, v2, v3, zero in wasm memory */
  private readonly vi: number[];
  private readonly rawVecs: boolean;
  private readonly drawBuffer: DebugDrawCommandBuffer;
  private readonly debugDraw;
  private readonly cmdStride: number;
  private seen = new Int32Array(256);
  private stamp = 0;

  /** write a b2Vec2 argument (0: v1, 1: v2, 2: v3) without allocating */
  setVec(k: number, x: number, y: number): void {
    if (this.rawVecs) {
      const f = this.mem.f32, i = this.vi[k];
      f[i] = x;
      f[i + 1] = y;
    } else {
      const v = k === 0 ? this.v1 : k === 1 ? this.v2 : this.v3;
      v.x = x;
      v.y = y;
    }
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
      linearDampingInOcean: 0, capsuleAngle: 0, capMx: 0, capMy: 0,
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
    return rec;
  }

  private shapeDef(o: ShapeOptions, rec: BodyRec) {
    const sd = this.b2.b2DefaultShapeDef();
    sd.material.customColor = COLOR_MARK | rec.index;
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
    if (o.buoyant) rec.buoyant.push(shapeId);
    return shapeId;
  }

  /** convex polygon in body local coordinates (at most 8 points) */
  addPolygon(rec: BodyRec, points: Pt[], o: ShapeOptions = {}, radius = 0): b2ShapeId {
    const b2 = this.b2;
    const hull = b2.b2ComputeHull(points.map(([x, y]) => ({ x, y })));
    const poly = b2.b2MakePolygon(hull, radius);
    const sd = this.shapeDef(o, rec);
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
    const sd = this.shapeDef(o, rec);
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
    const sd = this.shapeDef(o, rec);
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
    rec.capsuleAngle = Math.atan2(y2 - y1, x2 - x1);
    rec.capMx = (x1 + x2) / 2;
    rec.capMy = (y1 + y2) / 2;
    const sd = this.shapeDef(o, rec);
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
   * After each step: refresh the cached transforms of awake dynamic bodies (and moving kinematic
   * ones). The cache is used for rendering and for the forces before the next step, so each body is
   * read once per step.
   */
  postStep(): void {
    const b2 = this.b2;
    const xf = this.xf;
    const mem = this.mem;
    mem.refresh();
    // one C++ debug draw of all shapes into wasm memory; each record carries its body's transform
    b2.b2World_Draw(this.worldId, this.debugDraw);
    const base = this.drawBuffer.GetCommandsData();
    const n = this.drawBuffer.GetCommandsSize();
    const stride = this.cmdStride;
    const u8 = mem.u8, u32 = mem.u32, f32 = mem.f32;
    const bodies = this.bodies;
    if (this.seen.length < bodies.length) this.seen = new Int32Array(bodies.length * 2);
    const stamp = ++this.stamp;
    for (let i = 0; i < n; i++) {
      const at = base + i * stride;
      const color = u32[(at + 4) >> 2];
      if ((color & 0xff0000) !== COLOR_MARK) continue;
      const index = color & 0xffff;
      if (index >= bodies.length || this.seen[index] === stamp) continue;
      const rec = bodies[index];
      if (rec.kind === BodyKind.Static) continue;
      const type = u8[at];
      const f = (at + 12) >> 2;
      const o = 4 * index;
      if (type === 1 || type === 3) {
        // solid polygon: body transform; solid circle: circle centre (our circles sit at the origin)
        xf[o] = f32[f];
        xf[o + 1] = f32[f + 1];
        xf[o + 2] = f32[f + 3];
        xf[o + 3] = f32[f + 2];
      } else if (type === 4) {
        const x1 = f32[f], y1 = f32[f + 1], x2 = f32[f + 2], y2 = f32[f + 3];
        const a = Math.atan2(y2 - y1, x2 - x1) - rec.capsuleAngle;
        const c = Math.cos(a), sn = Math.sin(a);
        xf[o] = 0.5 * (x1 + x2) - (c * rec.capMx - sn * rec.capMy);
        xf[o + 1] = 0.5 * (y1 + y2) - (sn * rec.capMx + c * rec.capMy);
        xf[o + 2] = c;
        xf[o + 3] = sn;
      } else {
        continue;
      }
      this.seen[index] = stamp;
    }
    this.drawBuffer.ClearCommands();
    const dyn = this.dynamics;
    for (let i = 0; i < dyn.length; i++) dyn[i].awake = b2.b2Body_IsAwake(dyn[i].id);
  }

  readonly movingKinematics: BodyRec[] = [];
  /** water density and linear drag for applyBuoyancy (the witch uses her own) */
  buoyDensity = 1.6;
  buoyDrag = 0.6;
  /** where the camera is (bodies far from it are refreshed less often) */
  focusX = 0;
  focusY = 0;

  /** before each step: gravity, buoyancy and magic for awake dynamic bodies */
  preStep(): void {
    const t0 = performance.now();
    const b2 = this.b2;
    const field = this.field;
    const xf = this.xf;
    const force = this.v1;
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
      this.setVec(0, fx, fy);
      b2.b2Body_ApplyForceToCenter(rec.id, force, false);
      if (rec.buoyant.length > 0) this.applyBuoyancy(rec);
    }
    this.stats.bodyPassMs = performance.now() - t0;
  }

  /**
   * Analytic buoyancy: the local water plane is the tangent of the ocean circle under the body
   * (normal = away from the planet centre, i.e. against gravity), surface at the ocean radius.
   * b2Shape_ApplyBuoyancy uses the world gravity vector for the buoyant force, so the world gravity is
   * set to the local field just for this call (all bodies have gravityScale 0 and the particle system
   * gravityScale 0, so world gravity has no other effect).
   */
  applyBuoyancy(rec: BodyRec): void {
    // the body centre is in field.at (and field.gx/gy is the gravity there): no double arguments
    const wx = this.field.at[0], wy = this.field.at[1];
    const b2 = this.b2;
    for (let k = 0; k < this.oceans.length; k++) {
      const ocean = this.oceans[k];
      const dx = wx - ocean.cx, dy = wy - ocean.cy;
      const d2 = dx * dx + dy * dy;
      const reach = ocean.radius + 3;
      if (d2 > reach * reach || d2 < 1e-6) continue;
      const d = Math.sqrt(d2);
      const nx = dx / d, ny = dy / d;
      this.setVec(1, this.field.gx, this.field.gy);
      b2.b2World_SetGravity(this.worldId, this.v2);
      const normal = this.v2;
      this.setVec(1, nx, ny);
      const surface = this.v3;
      this.setVec(2, ocean.cx + nx * ocean.radius, ocean.cy + ny * ocean.radius);
      for (let j = 0; j < rec.buoyant.length; j++) {
        b2.b2Shape_ApplyBuoyancy(rec.buoyant[j], normal, surface, this.buoyDensity, this.zero, this.buoyDrag, 0.6, false);
      }
    }
  }

  step(dt: number): void {
    const t0 = performance.now();
    this.b2.b2World_Step(this.worldId, dt, this.subSteps);
    this.taskSystem?.ClearTasks();
    this.stats.stepMs = performance.now() - t0;
    this.stats.steps++;
  }

  /** read transforms of all non-static bodies (after the last step of a frame, for rendering) */
  refreshKinematic(rec: BodyRec): void {
    const b2 = this.b2;
    const p = b2.b2Body_GetPosition(rec.id);
    const q = b2.b2Body_GetRotation(rec.id);
    const o = 4 * rec.index;
    this.xf[o] = p.x;
    this.xf[o + 1] = p.y;
    this.xf[o + 2] = q.c;
    this.xf[o + 3] = q.s;
    p.delete();
    q.delete();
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
