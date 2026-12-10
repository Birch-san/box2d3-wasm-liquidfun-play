// Camera: follows the witch and rotates so that her feet point along local gravity.
//
// The angle is kept *unwrapped* (a continuous real number). Each frame the target up-angle comes from
// the gravity direction at the witch (not from her body, so flips and tumbles don't spin the view);
// the shortest signed difference wrap(target - angle) in (-pi, pi] drives a critically damped spring
// with a maximum angular speed. Any number of laps in the same direction just accumulates, nothing
// ever unwinds, and brief thrashing of the target is filtered. In weak/ambiguous gravity the target
// is held. Position and zoom use critically damped springs too; all forms are exact for any dt.
import { Spring, clamp, clock, wrapAngle } from './math';
import type { Witch } from './physics/character';

export class Camera {
  readonly x = new Spring();
  readonly y = new Spring();
  readonly angle = new Spring();
  readonly zoom = new Spring(22);
  /** visible height in metres at zoom 1 */
  baseHeight = 22;
  /** rotation spring frequency (rad/s) and maximum angular speed (rad/s); scaled by the settings */
  angleOmega = 2.15;
  maxAngularSpeed = 1.8;
  private targetAngle = 0;
  /** extra zoom requested by the user (mouse wheel) */
  userZoom = 1;

  snap(x: number, y: number, upAngle: number): void {
    this.x.x = x;
    this.y.x = y;
    this.x.v = this.y.v = 0;
    this.angle.x = upAngle;
    this.angle.v = 0;
    this.targetAngle = upAngle;
  }

  /** per frame (dt from clock[0]); follows the witch's position, velocity and local gravity */
  update(w: Witch, airborne: boolean): void {
    const dt = clock[0];
    const vx = w.vx, vy = w.vy, gmag = w.gmag;
    // lead the target a little in the direction of motion
    this.x.target = w.x + vx * 0.18;
    this.x.omega = 3.2;
    this.x.step();
    this.y.target = w.y + vy * 0.18;
    this.y.omega = 3.2;
    this.y.step();

    if (gmag > 1.5) this.targetAngle = Math.atan2(-w.upx, w.upy);
    const a = this.angle;
    const before = a.x;
    a.target = before + wrapAngle(this.targetAngle - before);
    a.omega = this.angleOmega;
    a.step();
    a.v = clamp(a.v, -this.maxAngularSpeed, this.maxAngularSpeed);
    const maxDelta = this.maxAngularSpeed * dt;
    a.x = before + clamp(a.x - before, -maxDelta, maxDelta);

    const speed = Math.sqrt(vx * vx + vy * vy);
    let h = this.baseHeight * (1 + 0.45 * clamp((speed - 4) / 10, 0, 1));
    if (airborne && gmag < 3) h *= 1.35;
    this.zoom.target = h * this.userZoom;
    this.zoom.omega = 1.6;
    this.zoom.step();
  }

  get height(): number {
    return this.zoom.x;
  }
}
