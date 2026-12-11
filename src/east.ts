// The eastern geography's behaviour, in one place for the game loop (see level/east.ts): the rope
// bridge, the tunnel planet's gravity train, the well planet's deep water, the soft-play pit, and the
// rainbows (their spray volumes, for render/rainbow.ts). The game calls step() before Mizuha's update,
// frame() once per rendered frame, and the draw hooks; the tunnel and well planets also look at their
// water after each step of their particle systems (Particles.onStep).
import type { Game } from './game';
import type { CharacterInput } from './physics/character';
import type { SpriteBatch } from './render/batches';
import { SpriteMode } from './render/batches';
import { Bridge } from './bridge';
import { Bore } from './bore';
import { Well } from './well';
import { Softplay } from './softplay';
import { RainbowPass } from './render/rainbow';
import { LEVEL } from './level/level';
import { MAT_RAIN } from './physics/materials';
import { clock } from './math';

export class East {
  readonly bridge: Bridge;
  readonly bore: Bore;
  readonly well: Well;
  readonly softplay: Softplay;
  readonly rainbow: RainbowPass;
  /** rain round the seasons planet (0..1, sampled), and the last splash for a little bow of its own */
  rain = 0.5;
  private rainTimer = 0.5;
  private readonly splash = new Float64Array(3);
  private wasSwimming = false;

  constructor(private readonly game: Game) {
    const g = game, e = g.level.east;
    this.bridge = new Bridge(g.physics, g.level, g.witch, g.sparkles);
    this.bore = new Bore(g.physics, g.systems.bore, e.bore, g.witch);
    this.well = new Well(g.physics, g.systems.ell, e.ell, g.witch);
    this.softplay = new Softplay(g.physics, e.softplay, g.witch);
    this.rainbow = new RainbowPass(g.renderer);
    g.renderer.overlayPass = this.rainbow;
    // (fractions at first, zeroed here: a field first stored as a small integer and later as a
    // fraction changes representation, which deoptimises the code using it)
    this.rain = 0;
    this.rainTimer = 0;
  }

  /** before Mizuha's update (the gravity train's pump may take her jump; holding down keeps a dive) */
  step(ci: CharacterInput): void {
    const g = this.game;
    // the bridge reads its joints while either end's region runs (or she is on it)
    this.bridge.step(!g.systems.bore.paused || !g.systems.ell.paused);
    this.bore.step(ci);
    this.well.step(ci, g.input.poundHeld);
    this.softplay.step();
    const w = g.witch;
    if (w.swimming && !this.wasSwimming && w.vx * w.vx + w.vy * w.vy > 16) {
      this.splash[0] = w.x;
      this.splash[1] = w.y;
      this.splash[2] = 1;
    }
    this.wasSwimming = w.swimming;
  }

  /** E / the hand button: re-tie the broken bridge at either post */
  use(): boolean {
    if (!this.bridge.whole && this.bridge.nearPost()) {
      this.bridge.retie();
      return true;
    }
    return false;
  }

  /** what E would do here, or the well's readout ('' for nothing) */
  prompt(): string {
    if (!this.bridge.whole && this.bridge.nearPost()) return 'E / ✋ re-tie the bridge';
    return this.well.readout();
  }

  pound(x: number, y: number): void {
    this.softplay.pound(x, y);
  }

  /** once per rendered frame: the rainbows' spray volumes */
  frame(): void {
    const g = this.game, dt = clock[0];
    const rb = this.rainbow, v = rb.vol, v2 = rb.vol2;
    let n = 0;
    // rain round the seasons planet (lit side only: the planet shadows the rest)
    this.rainTimer -= dt;
    const ws = g.systems.weather;
    if (this.rainTimer < 0) {
      this.rainTimer = 0.4;
      let rain = 0;
      if (!ws.paused) {
        const mem = g.physics.mem, u8 = mem.u8;
        for (let i = 0; i < ws.count; i += 4) if (u8[ws.colors + (i << 2) + 3] === MAT_RAIN) rain++;
      }
      const d = (rain * 4) / 1500;
      this.rain = d > 1 ? 1 : d;
    }
    const W = LEVEL.weather;
    if (this.rain > 0.02 && !ws.paused) {
      v[4 * n] = W.x;
      v[4 * n + 1] = W.y;
      v[4 * n + 2] = W.radius + W.cloudHeight + 0.6;
      v[4 * n + 3] = this.rain;
      v2[4 * n] = W.radius + 0.4;
      v2[4 * n + 1] = W.radius;
      v2[4 * n + 2] = W.x;
      v2[4 * n + 3] = W.y;
      n++;
    }
    // the waterfall's mist
    if (!g.systems.escher.paused) {
      const m = g.level.mist;
      v[4 * n] = m[0];
      v[4 * n + 1] = m[1];
      v[4 * n + 2] = 4.2;
      v[4 * n + 3] = 0.75;
      v2[4 * n] = 0;
      v2[4 * n + 1] = 0;
      n++;
    }
    // spray from the gravity train's core
    const bo = this.bore;
    if (bo.spray > 0.02) {
      v[4 * n] = bo.sprayAt[0];
      v[4 * n + 1] = bo.sprayAt[1];
      v[4 * n + 2] = 4.5;
      v[4 * n + 3] = bo.spray * 1.3;
      v2[4 * n] = 0;
      v2[4 * n + 1] = 0;
      n++;
    }
    // her last splash (a short-lived little bow)
    const s = this.splash;
    if (s[2] > 0.01) {
      s[2] -= dt * 0.55;
      v[4 * n] = s[0];
      v[4 * n + 1] = s[1];
      v[4 * n + 2] = 3.4;
      v[4 * n + 3] = s[2] > 0 ? s[2] : 0;
      v2[4 * n] = 0;
      v2[4 * n + 1] = 0;
      n++;
    }
    rb.count = n;
  }

  /** world sprites (scene pass): the bridge's handrails, the soft-play column's motes */
  render(b: SpriteBatch): void {
    this.bridge.render(b);
    this.softplay.render(b);
  }

  /** debug overlay: the bridge's strip, the soft-play column */
  drawDebug(b: SpriteBatch): void {
    this.softplay.drawDebug(b);
    const br = this.bridge.info;
    const ux = br.bx - br.ax, uy = br.by - br.ay;
    for (let i = 0; i <= 20; i++) {
      for (let k = 0; k < 2; k++) {
        const off = k === 0 ? -3.4 : 6.8;
        const q = b.args(SpriteMode.Glow, 120, 255, 200, 180);
        q[0] = br.ax + ux * (i / 20) + br.nx * off;
        q[1] = br.ay + uy * (i / 20) + br.ny * off;
        q[2] = q[3] = 0.1;
        q[4] = 0;
        b.centred();
      }
    }
  }
}
