// The sound director: turns the game into notes for the synth worklet, once per frame.
//
// - Events raised by the simulation (sfx queue) and changes it polls (jumps, landings, footsteps and
//   swim strokes from the walk cycle, the rope's tension, meteor states, the magic) become notes of
//   the three instrument families (PWM, Karplus-Strong, noise) with pitches from the current planet's
//   key (Music): jumps and trampoline bounces climb the tonic arpeggio, landings resolve to the
//   tonic, raindrops and drips are sparse pentatonic plucks, impacts are low Karplus-Strong clusters,
//   the magic sparkles are the tonic's overtones.
// - Placement: gain falls off with the distance from the middle of the view and the pan follows the
//   position across the (rotated) view. Moving sources (falling meteors) are re-placed every frame
//   through their voice tags.
// - Beds (continuous): waterfall, sea, rain (by the rain in view), wind (the trees' blowing,
//   breathing in and sneezing), lava, the dam's torrent, foam fizz, boat wake, the magic hum and the
//   ambient pad; each fades with how much of its region is in view and is silent while its region's
//   particle system is paused.
// - Rate limits per sound kind; the worklet itself has fixed polyphony with voice stealing.
//
// Allocation free per frame: numbers in typed arrays, records written into the engine's event record.
import type { Game } from '../game';
import { AudioEngine } from './engine';
import { Music } from './music';
import { Sfx, sfx } from './events';
import {
  BED_COUNT, BED_FIZZ, BED_GUM, BED_LAVA, BED_MAGIC, BED_PAD, BED_RAIN, BED_SEA, BED_TORRENT, BED_WAKE, BED_WATERFALL, BED_WIND,
  EV_BED, EV_KEY, EV_NOTE, EV_TAG, INST_KS, INST_NOISE, INST_PWM, K_BRIGHT, K_FREQ, K_HAMMER, K_STIFF, K_T60,
  K_VELOCITY, N_DELAY, N_GAIN, N_PAN, N_TAG, P_ATTACK, P_CUTOFF, P_DETUNE, P_FREQ, P_GLIDE, P_GLIDE_TIME, P_HOLD,
  P_LFO_DEPTH, P_LFO_RATE, P_RELEASE, P_WIDTH, Z_ATTACK, Z_DENSITY, Z_DUR, Z_F0, Z_F1, Z_MODE, Z_Q, Z_TEXTURE,
  Z_THUMP, Z_THUMP_DROP, Z_THUMP_GAIN,
} from './protocol';
import { MAT_RAIN, Surface } from '../physics/materials';
import { Wind, WIND_STRIDE } from '../physics/gravity';
import { clock } from '../math';
import { LEVEL, type PlanetName } from '../level/level';
import { MaterialSounds } from './materialSounds';

/** rate limit slots: the Sfx ids, then the polled sounds */
const R_STEP = Sfx.Count, R_STROKE = Sfx.Count + 1, R_CREAK = Sfx.Count + 2, R_CRACKLE = Sfx.Count + 3,
  R_SPARKLE = Sfx.Count + 4, R_RAINDROP = Sfx.Count + 5, R_JUMP = Sfx.Count + 6, R_SKID = Sfx.Count + 7, R_SLOTS = Sfx.Count + 8;

const enum Lo { LP = 0, BP = 1, HP = 2 }
const enum Tex { White = 0, Crackle = 1, Brown = 2 }

export class SoundDirector {
  readonly engine: AudioEngine;
  readonly music = new Music();
  private readonly ev: Float32Array;
  private readonly last = new Float64Array(R_SLOTS).fill(-99);
  private time = 0;
  /** place(): input position, outputs gain and pan */
  readonly at = new Float64Array(2);
  gainOut = 0;
  panOut = 0;
  /** the materials showcase's sounds (src/audio/materialSounds.ts) */
  private readonly materials: MaterialSounds;
  // the view (set each frame)
  private vx = 0;
  private vy = 0;
  private vc = 1;
  private vs = 0;
  private halfW = 10;
  private halfH = 6;
  private seed = 99991;
  // trackers
  private jumpsSeen = 0;
  private skidsSeen = 0;
  private jumpIdx = 0;
  private lastLand = -99;
  private stepIndex = 0;
  private stepFlip = 0;
  private brokeSeen = -1;
  private wasLive = false;
  private readonly meteorSeen = new Uint8Array(32);
  private sampleTimer = 0;
  private rainDensity = 0;
  private torrent = 0;
  private readonly bedSent = new Float32Array(BED_COUNT * 2).fill(-1);
  private readonly sourcePlanet: string[] = [];

  constructor(private readonly game: Game) {
    const s = game.settings;
    this.engine = new AudioEngine(s.muted, s.volume);
    this.ev = this.engine.ev;
    for (const [name, p] of Object.entries(game.level.planets)) this.sourcePlanet[p.source] = name;
    this.materials = new MaterialSounds(this);
  }

  irand(k: number): number {
    this.seed = (Math.imul(this.seed, 1664525) + 1013904223) >>> 0;
    return ((this.seed >>> 16) * k) >>> 16;
  }

  /** gain / pan for the position in `at` (outputs gainOut, panOut) */
  place(): void {
    const dx = this.at[0] - this.vx, dy = this.at[1] - this.vy;
    const lx = this.vc * dx + this.vs * dy;
    const d = Math.sqrt(dx * dx + dy * dy);
    const near = this.halfH * 0.75;
    const e = d > near ? (d - near) / (this.halfH * 0.9) : 0;
    this.gainOut = 1 / (1 + e * e * 1.5);
    let p = lx / (this.halfW * 1.15);
    p = p > 1 ? 1 : p < -1 ? -1 : p;
    this.panOut = p * 0.85;
  }

  ok(slot: number, gap: number): boolean {
    if (this.time - this.last[slot] < gap) return false;
    this.last[slot] = this.time;
    return true;
  }

  /** start a note record of a family with the placed gain (times `level`) and pan */
  begin(family: number, level: number): Float32Array {
    const e = this.ev;
    e.fill(0);
    e[0] = EV_NOTE;
    e[1] = family;
    e[N_GAIN] = level * this.gainOut;
    e[N_PAN] = this.panOut;
    return e;
  }

  send(): void {
    if (this.ev[N_GAIN] > 0.0004) this.engine.send();
  }

  // ------------------------------------------------------------------------------------------ frame
  frame(): void {
    const dt = clock[0];
    this.time += dt;
    const g = this.game, w = g.witch;
    const live = this.engine.live;
    // the view (camera frame: x axis rotated by the camera angle)
    const v = g.view;
    this.vx = v.x;
    this.vy = v.y;
    this.vc = Math.cos(v.angle);
    this.vs = Math.sin(v.angle);
    this.halfW = g.renderer.halfW;
    this.halfH = g.renderer.halfH;

    // the key follows the planet she is on
    if (w.home >= 0 && (w.onGround || w.swimming)) {
      const name = this.sourcePlanet[w.home];
      if (name && this.music.modulate(name)) this.sendKey();
    }
    if (!live) {
      // keep the trackers current, so nothing bursts out when the sound starts
      sfx.count = 0;
      this.jumpsSeen = w.jumps;
      this.skidsSeen = w.skids;
      this.brokeSeen = g.boat.brokeAt;
      this.wasLive = false;
      return;
    }
    if (!this.wasLive) {
      // (re)started: the worklet has nothing yet, send the key and every bed
      this.wasLive = true;
      this.bedSent.fill(-1);
      this.sendKey();
    }

    // simulation events
    const q = sfx.buf;
    for (let i = 0; i < sfx.count; i++) {
      const o = i * 5;
      this.at[0] = q[o + 1];
      this.at[1] = q[o + 2];
      this.place();
      this.event(q[o] | 0, q[o + 3], q[o + 4]);
    }
    sfx.count = 0;

    this.polled();
    // every frame: code that runs only now and then stays in V8's baseline tiers, where every double
    // is a heap number (garbage); run every frame it is optimised. Sends only happen on changes.
    this.beds();
    // post this frame's events now (the fallback channel's batch), not a frame later
    this.engine.frame(dt);
  }

  private sendKey(): void {
    const m = this.music, e = this.ev;
    e.fill(0);
    e[0] = EV_KEY;
    // the pad: the tonic triad an octave below the melodic register (just: 1, 5/4 or 6/5, 3/2)
    e[2] = m.degree(-7);
    e[3] = m.degree(-5);
    e[4] = m.degree(-3);
    e[5] = 2.5;
    e[6] = m.tonicHz;
    this.engine.send();
  }

  // ------------------------------------------------------------------------------- one-shot events
  private event(id: number, s: number, extra: number): void {
    const m = this.music;
    switch (id) {
      case Sfx.Land: {
        if (!this.ok(Sfx.Land, 0.08)) return;
        const surf = this.surface();
        // a thump by impact speed (mud splats are their own event)
        let e = this.begin(INST_NOISE, Math.min(0.5, 0.12 + s * 0.35));
        e[Z_DUR] = 0.14 + 0.15 * s;
        e[Z_ATTACK] = 0.002;
        e[Z_MODE] = Lo.LP;
        e[Z_F0] = surf === Surface.Sand || surf === Surface.Leaves ? 2200 : 700;
        e[Z_F1] = 180;
        e[Z_Q] = 0.8;
        e[Z_TEXTURE] = surf === Surface.Sand || surf === Surface.Leaves ? Tex.Crackle : Tex.White;
        e[Z_DENSITY] = 2000;
        e[Z_THUMP] = 80;
        e[Z_THUMP_GAIN] = 0.5;
        e[Z_THUMP_DROP] = 0.6;
        this.send();
        // a climb of hops resolves to the tonic
        if (this.jumpIdx >= 2 || s > 0.7) {
          e = this.begin(INST_KS, 0.11 + 0.05 * s);
          e[K_FREQ] = m.degree(this.jumpIdx >= 2 ? 0 : -7);
          e[K_VELOCITY] = 0.35 + 0.3 * s;
          e[K_T60] = 0.9;
          e[K_STIFF] = 0.25;
          e[K_BRIGHT] = 0.25;
          e[K_HAMMER] = 4;
          this.send();
        }
        this.lastLand = this.time;
        return;
      }
      case Sfx.Pound: {
        let e = this.begin(INST_NOISE, 0.36);
        e[Z_DUR] = 0.5;
        e[Z_ATTACK] = 0.002;
        e[Z_MODE] = Lo.LP;
        e[Z_F0] = 600;
        e[Z_F1] = 80;
        e[Z_Q] = 0.9;
        e[Z_TEXTURE] = Tex.Brown;
        e[Z_THUMP] = 72;
        e[Z_THUMP_GAIN] = 0.9;
        e[Z_THUMP_DROP] = 0.45;
        this.send();
        // a low power chord (tonic and fifth, just 3:2), struck hard
        for (let k = 0; k < 2; k++) {
          e = this.begin(INST_KS, 0.09);
          e[K_FREQ] = m.degree(k === 0 ? -14 : -10);
          e[K_VELOCITY] = 0.75;
          e[K_T60] = 1.6;
          e[K_STIFF] = 0.55;
          e[K_BRIGHT] = 0.3;
          e[K_HAMMER] = 5;
          this.send();
        }
        return;
      }
      case Sfx.SplashIn:
      case Sfx.SplashOut: {
        const into = id === Sfx.SplashIn;
        let e = this.begin(INST_NOISE, into ? 0.3 : 0.14);
        e[Z_DUR] = into ? 0.6 : 0.32;
        e[Z_ATTACK] = 0.006;
        e[Z_MODE] = into ? Lo.LP : Lo.BP;
        e[Z_F0] = into ? 4200 : 2600;
        e[Z_F1] = into ? 500 : 1100;
        e[Z_Q] = 0.8;
        e[Z_THUMP] = into ? 110 : 0;
        e[Z_THUMP_GAIN] = into ? 0.3 : 0;
        e[Z_THUMP_DROP] = 0.6;
        this.send();
        // droplets: two soft plucks, the second answering the first
        for (let k = 0; k < 2; k++) {
          e = this.begin(INST_KS, 0.035);
          e[K_FREQ] = m.penta(10 + this.irand(5));
          e[K_VELOCITY] = 0.3;
          e[K_T60] = 0.35;
          e[K_BRIGHT] = 0.6;
          e[K_HAMMER] = 1.5;
          e[N_DELAY] = 0.08 + k * 0.11;
          this.send();
        }
        return;
      }
      case Sfx.Springboard: {
        let e = this.begin(INST_PWM, 0.1);
        e[P_FREQ] = m.degree(-7);
        e[P_GLIDE] = 3; // up an octave and a just fifth
        e[P_GLIDE_TIME] = 0.32;
        e[P_ATTACK] = 0.005;
        e[P_HOLD] = 0.15;
        e[P_RELEASE] = 0.55;
        e[P_WIDTH] = 0.25;
        e[P_LFO_RATE] = 11;
        e[P_LFO_DEPTH] = 0.22;
        e[P_DETUNE] = 12;
        e[P_CUTOFF] = 4;
        this.send();
        e = this.begin(INST_NOISE, 0.06);
        e[Z_DUR] = 0.3;
        e[Z_MODE] = Lo.BP;
        e[Z_F0] = 380;
        e[Z_F1] = 1100;
        e[Z_Q] = 5;
        this.send();
        return;
      }
      case Sfx.TrampolineLand: {
        if (!this.ok(Sfx.TrampolineLand, 0.12)) return;
        let e = this.begin(INST_NOISE, 0.13 + 0.16 * Math.min(1, s));
        e[Z_DUR] = 0.3;
        e[Z_ATTACK] = 0.003;
        e[Z_MODE] = Lo.LP;
        e[Z_F0] = 320;
        e[Z_F1] = 120;
        e[Z_THUMP] = 70;
        e[Z_THUMP_GAIN] = 0.8;
        e[Z_THUMP_DROP] = 0.55;
        this.send();
        e = this.begin(INST_KS, 0.1 * Math.min(1, 0.4 + s));
        e[K_FREQ] = m.degree(-7);
        e[K_VELOCITY] = 0.3 + 0.4 * Math.min(1, s);
        e[K_T60] = 0.7;
        e[K_STIFF] = 0.3;
        e[K_BRIGHT] = 0.15;
        e[K_HAMMER] = 6;
        this.send();
        return;
      }
      case Sfx.TrampolineBounce: {
        // a rubbery boing that climbs the tonic arpeggio with each pumped bounce
        const e = this.begin(INST_PWM, 0.05 + 0.05 * Math.min(1, s));
        const k = extra > 7 ? 7 : extra;
        e[P_FREQ] = m.arp(k) * 0.5;
        e[P_GLIDE] = 2;
        e[P_GLIDE_TIME] = 0.1;
        e[P_ATTACK] = 0.004;
        e[P_HOLD] = 0.05;
        e[P_RELEASE] = 0.4;
        e[P_WIDTH] = 0.3;
        e[P_LFO_RATE] = 8;
        e[P_LFO_DEPTH] = 0.25;
        e[P_DETUNE] = 9;
        e[P_CUTOFF] = 3.5;
        this.send();
        return;
      }
      case Sfx.DamOpen:
      case Sfx.DamClose: {
        const open = id === Sfx.DamOpen;
        let e = this.begin(INST_NOISE, 0.35);
        e[Z_DUR] = open ? 2.6 : 1.2;
        e[Z_ATTACK] = open ? 0.4 : 0.05;
        e[Z_MODE] = Lo.LP;
        e[Z_F0] = 90;
        e[Z_F1] = 380;
        e[Z_TEXTURE] = Tex.Brown;
        this.send();
        // the gate groans (a slow, rattling low PWM), and clanks shut
        e = this.begin(INST_PWM, 0.035);
        e[P_FREQ] = m.degree(-14);
        e[P_GLIDE] = open ? 0.94 : 1.06;
        e[P_GLIDE_TIME] = 0.9;
        e[P_ATTACK] = 0.08;
        e[P_HOLD] = 0.6;
        e[P_RELEASE] = 0.5;
        e[P_WIDTH] = 0.15;
        e[P_LFO_RATE] = 23;
        e[P_LFO_DEPTH] = 0.25;
        e[P_DETUNE] = 25;
        e[P_CUTOFF] = 3;
        this.send();
        if (!open) {
          e = this.begin(INST_KS, 0.1);
          e[K_FREQ] = m.degree(-10);
          e[K_VELOCITY] = 0.85;
          e[K_T60] = 0.5;
          e[K_STIFF] = 0.8;
          e[K_HAMMER] = 2;
          e[N_DELAY] = 0.9;
          this.send();
        }
        return;
      }
      case Sfx.JellyHop: {
        if (!this.ok(Sfx.JellyHop, 0.15)) return;
        const e = this.begin(INST_PWM, 0.06);
        e[P_FREQ] = m.penta(5 + (extra | 0) % 5) * 0.7;
        e[P_GLIDE] = 1.5;
        e[P_GLIDE_TIME] = 0.08;
        e[P_ATTACK] = 0.003;
        e[P_RELEASE] = 0.14;
        e[P_WIDTH] = 0.42;
        e[P_DETUNE] = 6;
        e[P_CUTOFF] = 5;
        this.send();
        return;
      }
      case Sfx.JellySquish: {
        if (!this.ok(Sfx.JellySquish, 0.12)) return;
        const e = this.begin(INST_NOISE, 0.1 + 0.12 * Math.min(1, s));
        e[Z_DUR] = 0.22;
        e[Z_MODE] = Lo.LP;
        e[Z_F0] = 900;
        e[Z_F1] = 170;
        e[Z_Q] = 3;
        e[Z_THUMP] = 120;
        e[Z_THUMP_GAIN] = 0.35;
        e[Z_THUMP_DROP] = 0.6;
        this.send();
        return;
      }
      case Sfx.RopeSnap: {
        let e = this.begin(INST_NOISE, 0.35);
        e[Z_DUR] = 0.08;
        e[Z_ATTACK] = 0.001;
        e[Z_MODE] = Lo.HP;
        e[Z_F0] = 1800;
        this.send();
        // the rope twangs on the dominant
        e = this.begin(INST_KS, 0.13);
        e[K_FREQ] = m.degree(11);
        e[K_VELOCITY] = 1;
        e[K_T60] = 1.4;
        e[K_STIFF] = 0.15;
        e[K_BRIGHT] = 0.8;
        e[K_HAMMER] = 1;
        this.send();
        e = this.begin(INST_KS, 0.07);
        e[K_FREQ] = m.degree(4);
        e[K_VELOCITY] = 0.7;
        e[K_T60] = 1.1;
        e[K_STIFF] = 0.1;
        e[K_HAMMER] = 2;
        this.send();
        return;
      }
      case Sfx.Untie: {
        let e = this.begin(INST_NOISE, 0.1);
        e[Z_DUR] = 0.55;
        e[Z_ATTACK] = 0.15;
        e[Z_MODE] = Lo.LP;
        e[Z_F0] = 1500;
        e[Z_F1] = 600;
        this.send();
        // a falling fifth to the tonic: free
        for (let k = 0; k < 2; k++) {
          e = this.begin(INST_KS, 0.16);
          e[K_FREQ] = m.degree(k === 0 ? 4 : 0);
          e[K_VELOCITY] = 0.45;
          e[K_T60] = 0.9;
          e[K_BRIGHT] = 0.5;
          e[K_HAMMER] = 2;
          e[N_DELAY] = 0.12 + k * 0.22;
          this.send();
        }
        return;
      }
      case Sfx.MeteorSpawn: {
        // a whoosh whose pitch falls as it comes in; it follows its meteor (tag 100 + k)
        if (!this.ok(Sfx.MeteorSpawn, 0.3)) return;
        const e = this.begin(INST_NOISE, 0.22);
        e[N_TAG] = 100 + extra;
        e[Z_DUR] = 2.6;
        e[Z_ATTACK] = 0.7;
        e[Z_MODE] = Lo.BP;
        e[Z_F0] = 3200;
        e[Z_F1] = 260;
        e[Z_Q] = 1.6;
        this.send();
        return;
      }
      case Sfx.MeteorImpact: {
        if (!this.ok(Sfx.MeteorImpact, 0.12)) return;
        let e = this.begin(INST_NOISE, 0.22 + 0.12 * Math.min(1, s));
        e[Z_DUR] = 1.4;
        e[Z_ATTACK] = 0.002;
        e[Z_MODE] = Lo.LP;
        e[Z_F0] = 700;
        e[Z_F1] = 70;
        e[Z_TEXTURE] = Tex.Brown;
        e[Z_THUMP] = 52;
        e[Z_THUMP_GAIN] = 1;
        e[Z_THUMP_DROP] = 0.5;
        this.send();
        // a low cluster: tonic, the mode's second (a semitone in phrygian) and fifth, stiff like a piano
        for (let k = 0; k < 3; k++) {
          e = this.begin(INST_KS, 0.06);
          e[K_FREQ] = m.degree(k === 0 ? -14 : k === 1 ? -13 : -10);
          e[K_VELOCITY] = 0.85;
          e[K_T60] = 2.2;
          e[K_STIFF] = 0.8;
          e[K_BRIGHT] = 0.3;
          e[K_HAMMER] = 6;
          e[N_DELAY] = k * 0.012;
          this.send();
        }
        return;
      }
      case Sfx.MeteorSink:
      case Sfx.Steam:
      case Sfx.Singe: {
        if (!this.ok(id, id === Sfx.Steam ? 0.35 : 0.2)) return;
        const e = this.begin(INST_NOISE, id === Sfx.Steam ? 0.07 : 0.16);
        e[Z_DUR] = id === Sfx.Steam ? 0.7 : 1.0;
        e[Z_ATTACK] = 0.04;
        e[Z_MODE] = Lo.HP;
        e[Z_F0] = 2600;
        e[Z_F1] = 6500;
        e[Z_Q] = 0.7;
        this.send();
        if (id === Sfx.Singe) {
          const p = this.begin(INST_PWM, 0.05);
          p[P_FREQ] = m.degree(0);
          p[P_GLIDE] = 2;
          p[P_GLIDE_TIME] = 0.15;
          p[P_RELEASE] = 0.3;
          p[P_WIDTH] = 0.3;
          p[P_LFO_RATE] = 9;
          p[P_LFO_DEPTH] = 0.2;
          p[P_CUTOFF] = 4;
          this.send();
        }
        return;
      }
      case Sfx.KazeInhale:
      case Sfx.MomijiInhale: {
        const long = id === Sfx.MomijiInhale;
        const e = this.begin(INST_NOISE, 0.13);
        e[Z_DUR] = long ? 3.1 : 1.3;
        e[Z_ATTACK] = long ? 2.6 : 1.0;
        e[Z_MODE] = Lo.BP;
        e[Z_F0] = 320;
        e[Z_F1] = 1400;
        e[Z_Q] = 1.3;
        this.send();
        return;
      }
      case Sfx.KazeBlow: {
        let e = this.begin(INST_NOISE, 0.13);
        e[Z_DUR] = 1.0;
        e[Z_ATTACK] = 0.04;
        e[Z_MODE] = Lo.BP;
        e[Z_F0] = 1300;
        e[Z_F1] = 330;
        this.send();
        // and a soft whistle on the third
        e = this.begin(INST_PWM, 0.016);
        e[P_FREQ] = m.degree(9);
        e[P_GLIDE] = 0.97;
        e[P_GLIDE_TIME] = 1;
        e[P_ATTACK] = 0.2;
        e[P_HOLD] = 0.8;
        e[P_RELEASE] = 0.6;
        e[P_WIDTH] = 0.08;
        e[P_LFO_RATE] = 5;
        e[P_LFO_DEPTH] = 0.03;
        e[P_CUTOFF] = 2;
        this.send();
        return;
      }
      case Sfx.MomijiSnore: {
        const e = this.begin(INST_NOISE, 0.17);
        e[Z_DUR] = 1.0;
        e[Z_ATTACK] = 0.45;
        e[Z_MODE] = Lo.LP;
        e[Z_F0] = 150;
        e[Z_F1] = 260;
        e[Z_Q] = 2;
        e[Z_TEXTURE] = Tex.Brown;
        e[Z_THUMP] = 46;
        e[Z_THUMP_GAIN] = 0.35;
        e[Z_THUMP_DROP] = 1.08;
        this.send();
        return;
      }
      case Sfx.MomijiHold: {
        // "ahh..." rising on the fifth while he holds his breath
        const e = this.begin(INST_PWM, 0.03);
        e[P_FREQ] = m.degree(-3);
        e[P_GLIDE] = 1.125;
        e[P_GLIDE_TIME] = 1.2;
        e[P_ATTACK] = 0.25;
        e[P_HOLD] = 0.9;
        e[P_RELEASE] = 0.25;
        e[P_WIDTH] = 0.2;
        e[P_LFO_RATE] = 6;
        e[P_LFO_DEPTH] = 0.12;
        e[P_DETUNE] = 14;
        e[P_CUTOFF] = 2.5;
        this.send();
        return;
      }
      case Sfx.MomijiSneeze: {
        const e = this.begin(INST_NOISE, 0.28);
        e[Z_DUR] = 0.45;
        e[Z_ATTACK] = 0.004;
        e[Z_MODE] = Lo.HP;
        e[Z_F0] = 1900;
        e[Z_F1] = 800;
        e[Z_Q] = 0.7;
        e[Z_THUMP] = 140;
        e[Z_THUMP_GAIN] = 0.4;
        e[Z_THUMP_DROP] = 0.5;
        this.send();
        return;
      }
      case Sfx.Apple:
      case Sfx.Chestnut: {
        if (!this.ok(id, 0.06)) return;
        const apple = id === Sfx.Apple;
        let e = this.begin(INST_KS, (apple ? 0.3 : 0.24) * Math.min(1, 0.3 + s));
        e[K_FREQ] = apple ? m.degree(-7 + 2 * this.irand(3)) : m.degree(this.irand(2) === 0 ? 4 : 7);
        e[K_VELOCITY] = apple ? 0.45 : 0.75;
        e[K_T60] = apple ? 0.3 : 0.22;
        e[K_STIFF] = apple ? 0.25 : 0.45;
        e[K_BRIGHT] = apple ? 0.1 : 0.5;
        e[K_HAMMER] = apple ? 6 : 2;
        this.send();
        e = this.begin(INST_NOISE, 0.1 * Math.min(1, 0.3 + s));
        e[Z_DUR] = 0.08;
        e[Z_MODE] = Lo.LP;
        e[Z_F0] = 500;
        e[Z_THUMP] = apple ? 110 : 220;
        e[Z_THUMP_GAIN] = 0.4;
        e[Z_THUMP_DROP] = 0.7;
        this.send();
        return;
      }
      case Sfx.Leaves: {
        if (!this.ok(Sfx.Leaves, 0.25)) return;
        const e = this.begin(INST_NOISE, 0.05 + 0.06 * Math.min(1, s));
        e[Z_DUR] = 0.45;
        e[Z_ATTACK] = 0.05;
        e[Z_MODE] = Lo.HP;
        e[Z_F0] = 2800;
        e[Z_F1] = 4800;
        e[Z_TEXTURE] = Tex.Crackle;
        e[Z_DENSITY] = 600;
        this.send();
        return;
      }
      case Sfx.Drip: {
        if (!this.ok(Sfx.Drip, 0.3)) return;
        this.pluck(0.07);
        return;
      }
      case Sfx.Splash: {
        if (!this.ok(Sfx.Splash, 0.12)) return;
        const e = this.begin(INST_NOISE, 0.05 + 0.12 * Math.min(1, s));
        e[Z_DUR] = 0.16 + 0.2 * Math.min(1, s);
        e[Z_ATTACK] = 0.004;
        e[Z_MODE] = Lo.BP;
        e[Z_F0] = 2000;
        e[Z_F1] = 700;
        e[Z_Q] = 0.9;
        this.send();
        return;
      }
      case Sfx.FoamPop:
      case Sfx.BubblePop: {
        if (!this.ok(Sfx.BubblePop, 0.07)) return;
        let e = this.begin(INST_PWM, 0.025);
        e[P_FREQ] = m.penta(12 + this.irand(5));
        e[P_GLIDE] = 1.6;
        e[P_GLIDE_TIME] = 0.03;
        e[P_ATTACK] = 0.002;
        e[P_RELEASE] = 0.06;
        e[P_WIDTH] = 0.5;
        e[P_CUTOFF] = 6;
        this.send();
        e = this.begin(INST_NOISE, 0.04);
        e[Z_DUR] = 0.03;
        e[Z_MODE] = Lo.HP;
        e[Z_F0] = 4000;
        this.send();
        return;
      }
      case Sfx.MudSplat: {
        if (!this.ok(Sfx.MudSplat, 0.15)) return;
        const e = this.begin(INST_NOISE, 0.3 * Math.min(1, 0.4 + s));
        e[Z_DUR] = 0.42;
        e[Z_ATTACK] = 0.004;
        e[Z_MODE] = Lo.LP;
        e[Z_F0] = 1400;
        e[Z_F1] = 170;
        e[Z_Q] = 2.6;
        e[Z_THUMP] = 85;
        e[Z_THUMP_GAIN] = 0.5;
        e[Z_THUMP_DROP] = 0.6;
        this.send();
        return;
      }
      case Sfx.Jawbreaker: {
        // a hard candy clack: a bright, stiff Karplus-Strong tick on a chord tone, and a click
        if (!this.ok(Sfx.Jawbreaker, 0.06)) return;
        let e = this.begin(INST_KS, 0.06 + 0.1 * Math.min(1, s));
        e[K_FREQ] = extra < 0 ? m.degree(4) : m.arp(6 + ((extra | 0) % 4));
        e[K_VELOCITY] = 0.8;
        e[K_T60] = 0.2;
        e[K_STIFF] = 0.7;
        e[K_BRIGHT] = 0.8;
        e[K_HAMMER] = 0.8;
        this.send();
        e = this.begin(INST_NOISE, 0.06 * Math.min(1, 0.3 + s));
        e[Z_DUR] = 0.03;
        e[Z_MODE] = Lo.BP;
        e[Z_F0] = 3800;
        e[Z_Q] = 2;
        this.send();
        return;
      }
      case Sfx.GumSplat: {
        if (!this.ok(Sfx.GumSplat, 0.2)) return;
        let e = this.begin(INST_NOISE, 0.16);
        e[Z_DUR] = 0.3;
        e[Z_MODE] = Lo.LP;
        e[Z_F0] = 1200;
        e[Z_F1] = 220;
        e[Z_Q] = 3;
        e[Z_THUMP] = 140;
        e[Z_THUMP_GAIN] = 0.3;
        e[Z_THUMP_DROP] = 0.5;
        this.send();
        e = this.begin(INST_PWM, 0.03);
        e[P_FREQ] = m.degree(4);
        e[P_GLIDE] = 0.5;
        e[P_GLIDE_TIME] = 0.18;
        e[P_RELEASE] = 0.2;
        e[P_WIDTH] = 0.15;
        e[P_CUTOFF] = 3;
        this.send();
        return;
      }
      case Sfx.GumSnap: {
        // a pop: a pitch that springs down (the strand recoiling), on a chord tone, and a click
        if (!this.ok(Sfx.GumSnap, 0.09)) return;
        let e = this.begin(INST_PWM, 0.05 + 0.04 * Math.min(1, s));
        e[P_FREQ] = m.arp(4 + this.irand(4));
        e[P_GLIDE] = 0.45;
        e[P_GLIDE_TIME] = 0.07;
        e[P_ATTACK] = 0.002;
        e[P_RELEASE] = 0.12;
        e[P_WIDTH] = 0.2;
        e[P_DETUNE] = 10;
        e[P_CUTOFF] = 4;
        this.send();
        e = this.begin(INST_NOISE, 0.08);
        e[Z_DUR] = 0.025;
        e[Z_MODE] = Lo.HP;
        e[Z_F0] = 2500;
        this.send();
        return;
      }
      case Sfx.Burst: {
        let e = this.begin(INST_NOISE, 0.15);
        e[Z_DUR] = 0.5;
        e[Z_MODE] = Lo.LP;
        e[Z_F0] = 3000;
        e[Z_F1] = 700;
        this.send();
        for (let k = 0; k < 3; k++) {
          e = this.begin(INST_PWM, 0.02);
          e[P_FREQ] = m.arp(6 + k);
          e[P_ATTACK] = 0.003;
          e[P_RELEASE] = 0.5;
          e[P_WIDTH] = 0.15;
          e[P_LFO_RATE] = 4;
          e[P_LFO_DEPTH] = 0.05;
          e[P_CUTOFF] = 5;
          e[N_DELAY] = k * 0.06;
          this.send();
        }
        return;
      }
      // ---- the eastern geography (east.ts)
      case Sfx.BridgeCreak: {
        // wood and rope under load: a narrow crackly band that bends with the strain, and under a real
        // load a low stiff groan on the tonic or fifth (the joint picks which)
        if (!this.ok(Sfx.BridgeCreak, 0.2)) return;
        let e = this.begin(INST_NOISE, 0.05 + 0.09 * s);
        e[Z_DUR] = 0.3 + 0.25 * s;
        e[Z_ATTACK] = 0.04;
        e[Z_MODE] = Lo.BP;
        e[Z_F0] = 300 + 160 * s;
        e[Z_F1] = 250 + 330 * s;
        e[Z_Q] = 9;
        e[Z_TEXTURE] = Tex.Crackle;
        e[Z_DENSITY] = 60 + 220 * s;
        this.send();
        if (s > 0.5) {
          e = this.begin(INST_KS, 0.05 * s);
          e[K_FREQ] = m.degree((extra | 0) % 2 === 0 ? -14 : -10);
          e[K_VELOCITY] = 0.3;
          e[K_T60] = 0.6;
          e[K_STIFF] = 0.6;
          e[K_BRIGHT] = 0.12;
          e[K_HAMMER] = 6;
          this.send();
        }
        return;
      }
      case Sfx.TrainWhoosh: {
        // rushing through the core: air rising then falling, and a faint falling glide (a passing note)
        if (!this.ok(Sfx.TrainWhoosh, 0.5)) return;
        const k = Math.min(1, s);
        let e = this.begin(INST_NOISE, 0.12 + 0.16 * k);
        e[Z_DUR] = 1.0;
        e[Z_ATTACK] = 0.3;
        e[Z_MODE] = Lo.BP;
        e[Z_F0] = 2600 + 1200 * k;
        e[Z_F1] = 260;
        e[Z_Q] = 1.6;
        this.send();
        e = this.begin(INST_PWM, 0.03 * k);
        e[P_FREQ] = m.degree(7);
        e[P_GLIDE] = 2 / 3;
        e[P_GLIDE_TIME] = 0.5;
        e[P_ATTACK] = 0.05;
        e[P_HOLD] = 0.1;
        e[P_RELEASE] = 0.5;
        e[P_WIDTH] = 0.4;
        e[P_CUTOFF] = 3;
        this.send();
        return;
      }
      case Sfx.CubeThud: {
        // a foam cube landing: a soft, dull thud, and now and then a tiny pentatonic tick
        if (!this.ok(Sfx.CubeThud, 0.05)) return;
        const k = Math.min(1, s);
        let e = this.begin(INST_NOISE, 0.05 + 0.12 * k);
        e[Z_DUR] = 0.1 + 0.08 * k;
        e[Z_ATTACK] = 0.003;
        e[Z_MODE] = Lo.LP;
        e[Z_F0] = 700 + 500 * k;
        e[Z_F1] = 140;
        e[Z_Q] = 0.7;
        e[Z_THUMP] = 70 + this.irand(20);
        e[Z_THUMP_GAIN] = 0.45;
        e[Z_THUMP_DROP] = 0.5;
        this.send();
        if (this.irand(3) === 0) {
          e = this.begin(INST_KS, 0.025 + 0.03 * k);
          e[K_FREQ] = m.penta(5 + this.irand(5));
          e[K_VELOCITY] = 0.25;
          e[K_T60] = 0.25;
          e[K_BRIGHT] = 0.2;
          e[K_HAMMER] = 5;
          this.send();
        }
        return;
      }
      case Sfx.DeepGulp: {
        // deep water: a low bubbly gulp on the low tonic
        if (!this.ok(Sfx.DeepGulp, 1)) return;
        let e = this.begin(INST_PWM, 0.07);
        e[P_FREQ] = m.degree(-14);
        e[P_GLIDE] = 1.5;
        e[P_GLIDE_TIME] = 0.12;
        e[P_ATTACK] = 0.01;
        e[P_HOLD] = 0.05;
        e[P_RELEASE] = 0.45;
        e[P_WIDTH] = 0.5;
        e[P_CUTOFF] = 2;
        this.send();
        e = this.begin(INST_NOISE, 0.06);
        e[Z_DUR] = 0.6;
        e[Z_ATTACK] = 0.02;
        e[Z_MODE] = Lo.LP;
        e[Z_F0] = 500;
        e[Z_F1] = 160;
        e[Z_TEXTURE] = Tex.Crackle;
        e[Z_DENSITY] = 40;
        this.send();
        return;
      }
      default:
        if (id > Sfx.GumSnap) this.materials.event(id, s, extra);
    }
  }

  /** a soft pentatonic pluck high up (raindrops, drips), at the placed position */
  private pluck(level: number): void {
    const e = this.begin(INST_KS, level);
    e[K_FREQ] = this.music.penta(10 + this.irand(6));
    e[K_VELOCITY] = 0.25;
    e[K_T60] = 0.45;
    e[K_BRIGHT] = 0.55;
    e[K_HAMMER] = 1.2;
    this.send();
  }

  // ---------------------------------------------------------------------------------- polled sounds
  /** what is under her feet */
  /** a skid's scrape: band-passed noise sweeping down, grainy on loose ground, a swish in water */
  private skid(surf: number, k: number): void {
    const e = this.begin(INST_NOISE, 0.07 + 0.09 * k);
    e[Z_ATTACK] = 0.006;
    e[Z_MODE] = Lo.BP;
    e[Z_DUR] = 0.16 + 0.12 * k;
    e[Z_F0] = 2600;
    e[Z_F1] = 900;
    e[Z_Q] = 1.6;
    switch (surf) {
      case Surface.Water:
      case Surface.Foam:
        e[Z_F0] = 1700; e[Z_F1] = 520; e[Z_Q] = 0.9; e[Z_DUR] += 0.08;
        break;
      case Surface.Sand:
      case Surface.Grass:
      case Surface.Leaves:
        e[Z_TEXTURE] = Tex.Crackle; e[Z_DENSITY] = 2400;
        break;
      case Surface.Mud:
      case Surface.Gum:
        e[Z_MODE] = Lo.LP; e[Z_F0] = 900; e[Z_F1] = 260; e[Z_Q] = 4;
        break;
      case Surface.Tile:
      case Surface.Candy:
      case Surface.Metal:
        // a squeak on hard, smooth ground
        e[Z_F0] = 3400; e[Z_F1] = 2600; e[Z_Q] = 7; e[Z_DUR] *= 0.7;
        break;
      default:
        break;
    }
    this.send();
  }

  /** what she stands on (footsteps, skids; the skid dust's colour) */
  surface(): number {
    const g = this.game, w = g.witch;
    if (w.mud > 0.25) return Surface.Mud;
    if (w.gum > 0.2) return Surface.Gum;
    if (w.foam > 0.25) return Surface.Foam;
    if (w.wading || w.inWater) return Surface.Water;
    // the materials showcase: snow and gravel (particles) underfoot, rubber
    const mat = g.peak.underfoot || g.atelier.underfoot;
    if (mat !== 0) return mat;
    const on = w.standingOn;
    if (on && on.kind !== 0) {
      if (on.name === 'trampoline') return Surface.Trampoline;
      if (on.name === 'gate') return Surface.Metal;
      return Surface.Wood;
    }
    const tag = g.physics.surface[w.groundShape] ?? 0;
    if (tag !== Surface.Unset) return tag;
    const name = w.home >= 0 ? this.sourcePlanet[w.home] as PlanetName : 'orange';
    switch (name) {
      case 'orange':
      case 'tomato':
        return Surface.Fruit;
      case 'ocean': {
        const O = LEVEL.ocean, P = g.level.planets.ocean;
        const t = Math.atan2(w.y - P.cy, w.x - P.cx);
        return t > O.plateau.to - 0.05 && t < O.beach.to + 0.1 ? Surface.Sand : Surface.Rock;
      }
      case 'weather': {
        const P = g.level.planets.weather;
        const t = Math.atan2(w.y - P.cy, w.x - P.cx);
        return Math.cos(t - LEVEL.weather.spring.angle) > 0 ? Surface.Grass : Surface.Leaves;
      }
      case 'bubble':
        return Surface.Tile;
      case 'gum':
        return Surface.Candy;
      default:
        return Surface.Rock;
    }
  }

  private footstep(surf: number, level: number): void {
    const flip = this.stepFlip = 1 - this.stepFlip;
    const k = flip ? 1.07 : 0.94;
    const e = this.begin(INST_NOISE, level);
    e[Z_ATTACK] = 0.002;
    e[Z_Q] = 1;
    switch (surf) {
      case Surface.Fruit: // squishy flesh
        e[Z_DUR] = 0.11; e[Z_MODE] = Lo.LP; e[Z_F0] = 760 * k; e[Z_F1] = 280; e[Z_Q] = 2;
        e[Z_THUMP] = 95 * k; e[Z_THUMP_GAIN] = 0.5; e[Z_THUMP_DROP] = 0.7; e[N_GAIN] *= 0.9;
        break;
      case Surface.Sand:
        e[Z_DUR] = 0.14; e[Z_MODE] = Lo.BP; e[Z_F0] = 2600 * k; e[Z_F1] = 1800; e[Z_Q] = 0.8;
        e[Z_TEXTURE] = Tex.Crackle; e[Z_DENSITY] = 1800;
        break;
      case Surface.Wood:
        e[Z_DUR] = 0.09; e[Z_MODE] = Lo.BP; e[Z_F0] = 820 * k; e[Z_Q] = 2.5;
        e[Z_THUMP] = 175 * k; e[Z_THUMP_GAIN] = 0.4; e[Z_THUMP_DROP] = 0.85;
        break;
      case Surface.Grass:
        e[Z_DUR] = 0.12; e[Z_MODE] = Lo.HP; e[Z_F0] = 3300 * k; e[Z_TEXTURE] = Tex.Crackle; e[Z_DENSITY] = 900;
        e[N_GAIN] *= 0.8;
        break;
      case Surface.Leaves:
        e[Z_DUR] = 0.17; e[Z_MODE] = Lo.BP; e[Z_F0] = 3100 * k; e[Z_Q] = 0.7; e[Z_TEXTURE] = Tex.Crackle;
        e[Z_DENSITY] = 1500; e[N_GAIN] *= 1.2;
        break;
      case Surface.Tile:
        e[Z_DUR] = 0.045; e[Z_MODE] = Lo.BP; e[Z_F0] = 3400 * k; e[Z_Q] = 3;
        e[Z_THUMP] = 310 * k; e[Z_THUMP_GAIN] = 0.2; e[Z_THUMP_DROP] = 0.9; e[N_GAIN] *= 0.8;
        break;
      case Surface.Mud: // squelch: a resonant sweep upwards
        e[Z_DUR] = 0.2; e[Z_MODE] = Lo.LP; e[Z_F0] = 260 * k; e[Z_F1] = 1150; e[Z_Q] = 5; e[N_GAIN] *= 1.4;
        break;
      case Surface.Gum: // sticky: a wet resonant pull downwards
        e[Z_DUR] = 0.22; e[Z_MODE] = Lo.LP; e[Z_F0] = 1300 * k; e[Z_F1] = 240; e[Z_Q] = 6; e[N_GAIN] *= 1.3;
        break;
      case Surface.Candy: // hard sugar
        e[Z_DUR] = 0.05; e[Z_MODE] = Lo.BP; e[Z_F0] = 2900 * k; e[Z_Q] = 2.5;
        e[Z_THUMP] = 260 * k; e[Z_THUMP_GAIN] = 0.25; e[Z_THUMP_DROP] = 0.85;
        break;
      case Surface.Foam:
        e[Z_DUR] = 0.16; e[Z_MODE] = Lo.HP; e[Z_F0] = 3800; e[Z_TEXTURE] = Tex.Crackle; e[Z_DENSITY] = 2600;
        e[N_GAIN] *= 0.7;
        break;
      case Surface.Water:
        e[Z_DUR] = 0.2; e[Z_MODE] = Lo.BP; e[Z_F0] = 1500 * k; e[Z_F1] = 700; e[Z_Q] = 1;
        break;
      case Surface.Trampoline:
        e[Z_DUR] = 0.09; e[Z_MODE] = Lo.LP; e[Z_F0] = 320; e[Z_THUMP] = 88 * k; e[Z_THUMP_GAIN] = 0.6;
        e[Z_THUMP_DROP] = 0.8;
        break;
      case Surface.Metal:
        e[Z_DUR] = 0.12; e[Z_MODE] = Lo.BP; e[Z_F0] = 3000 * k; e[Z_Q] = 8; e[Z_THUMP] = 620 * k;
        e[Z_THUMP_GAIN] = 0.15;
        break;
      case Surface.Gravel:
      case Surface.Snow:
      case Surface.Glass:
      case Surface.Rubber:
        this.materials.footstep(e, surf, k);
        break;
      default: // rock
        e[Z_DUR] = 0.065; e[Z_MODE] = Lo.BP; e[Z_F0] = 2200 * k; e[Z_F1] = 1500; e[Z_Q] = 1.5;
        e[Z_THUMP] = 160 * k; e[Z_THUMP_GAIN] = 0.3; e[Z_THUMP_DROP] = 0.8;
    }
    this.send();
  }

  private polled(): void {
    const g = this.game, w = g.witch, m = this.music;
    this.at[0] = w.x;
    this.at[1] = w.y;
    this.place();
    // jumps climb the tonic arpeggio (a run of hops in quick succession), else start from the tonic
    if (w.jumps !== this.jumpsSeen) {
      this.jumpsSeen = w.jumps;
      if (this.time - this.lastLand > 0.9 || this.jumpIdx >= 7) this.jumpIdx = 0;
      if (this.ok(R_JUMP, 0.1)) {
        const e = this.begin(INST_PWM, 0.055);
        e[P_FREQ] = m.arp(this.jumpIdx) * 0.84;
        e[P_GLIDE] = 1 / 0.84;
        e[P_GLIDE_TIME] = 0.07;
        e[P_ATTACK] = 0.004;
        e[P_HOLD] = 0.04;
        e[P_RELEASE] = 0.18;
        e[P_WIDTH] = 0.32;
        e[P_LFO_RATE] = 7;
        e[P_LFO_DEPTH] = 0.12;
        e[P_DETUNE] = 8;
        e[P_CUTOFF] = 5;
        this.send();
      }
      this.jumpIdx++;
    }
    // a skid: a short scrape (its colour from the ground), louder the faster she was going
    if (w.skids !== this.skidsSeen) {
      this.skidsSeen = w.skids;
      if (this.ok(R_SKID, 0.15)) this.skid(this.surface(), Math.min(1, Math.abs(w.walkSpeed) / w.maxSpeed));
    }
    // footsteps and swim strokes from the walk cycle (one every half cycle)
    const step = Math.floor(g.witchAnim.phase / Math.PI);
    if (step !== this.stepIndex) {
      this.stepIndex = step;
      if (w.swimming) {
        if (g.input.throttle !== 0 && this.ok(R_STROKE, 0.22)) {
          const e = this.begin(INST_NOISE, 0.08);
          e[Z_DUR] = 0.32;
          e[Z_ATTACK] = 0.06;
          e[Z_MODE] = Lo.BP;
          e[Z_F0] = 760;
          e[Z_F1] = 340;
          e[Z_Q] = 1.2;
          this.send();
          if (this.irand(3) === 0) {
            const p = this.begin(INST_PWM, 0.016);
            p[P_FREQ] = m.penta(11 + this.irand(4));
            p[P_GLIDE] = 1.5;
            p[P_GLIDE_TIME] = 0.04;
            p[P_RELEASE] = 0.06;
            p[P_WIDTH] = 0.5;
            p[P_CUTOFF] = 6;
            p[N_DELAY] = 0.1;
            this.send();
          }
        }
      } else if (w.onGround && Math.abs(w.walkSpeed) > 0.7 && this.ok(R_STEP, 0.12)) {
        this.footstep(this.surface(), 0.05 + 0.04 * Math.min(1, Math.abs(w.walkSpeed) / 6));
      }
    }
    // foam pops around her while she moves through it
    if (w.foam > 0.3 && w.vx * w.vx + w.vy * w.vy > 1 && this.irand(4) === 0 && this.ok(Sfx.FoamPop, 0.1)) {
      this.at[0] = w.x + (this.irand(100) - 50) * 0.01;
      this.at[1] = w.y + (this.irand(100) - 50) * 0.01;
      this.place();
      this.last[Sfx.BubblePop] = -99;
      this.event(Sfx.FoamPop, 0.5, 0);
    }
    // the mooring rope: creaks under tension, a snap, an untie
    const boat = g.boat;
    if (boat.moored && boat.force > 7 && this.ok(R_CREAK, 0.18) && this.irand(100) < 18 + boat.force * 2) {
      const o = 4 * boat.rope.links[4].index;
      this.at[0] = g.physics.xf[o];
      this.at[1] = g.physics.xf[o + 1];
      this.place();
      const t = Math.min(1, boat.force / boat.snapForce);
      const e = this.begin(INST_NOISE, 0.05 + 0.08 * t);
      e[Z_DUR] = 0.28;
      e[Z_ATTACK] = 0.03;
      e[Z_MODE] = Lo.BP;
      e[Z_F0] = 420 + 260 * t;
      e[Z_F1] = 380 + 200 * t;
      e[Z_Q] = 7;
      e[Z_TEXTURE] = Tex.Crackle;
      e[Z_DENSITY] = 90 + 160 * t;
      this.send();
    }
    if (boat.brokeAt !== this.brokeSeen) {
      if (boat.brokeAt >= 0) {
        const o = 4 * boat.rope.links[Math.min(boat.brokeAt, boat.rope.links.length - 1)].index;
        this.at[0] = g.physics.xf[o];
        this.at[1] = g.physics.xf[o + 1];
        this.place();
        this.event(boat.untied ? Sfx.Untie : Sfx.RopeSnap, 1, 0);
      }
      this.brokeSeen = boat.brokeAt;
    }
    // meteors: a whoosh on spawn (follows its meteor), crackles while they smoulder
    const vol = g.volcano;
    const vis = this.visible(g.systems.volcano);
    for (let k = 0; k < vol.count && k < 32; k++) {
      const st = vol.stateOf(k);
      const rec = vol.info.meteors[k];
      const o = 4 * rec.index;
      this.at[0] = g.physics.xf[o];
      this.at[1] = g.physics.xf[o + 1];
      this.place();
      if (st !== this.meteorSeen[k]) {
        if (st === 1 && vis > 0.05) this.event(Sfx.MeteorSpawn, 1, k);
        this.meteorSeen[k] = st;
      }
      if (st === 1 && vis > 0) {
        const ev = this.ev;
        ev.fill(0);
        ev[0] = EV_TAG;
        ev[1] = 100 + k;
        ev[2] = 0.22 * this.gainOut * vis;
        ev[3] = this.panOut;
        this.engine.send();
      } else if (st === 2 && vis > 0.05 && this.ok(R_CRACKLE, 0.22) && this.irand(4) === 0) {
        const e = this.begin(INST_NOISE, 0.06 * vis);
        e[Z_DUR] = 0.5;
        e[Z_MODE] = Lo.HP;
        e[Z_F0] = 1500;
        e[Z_TEXTURE] = Tex.Crackle;
        e[Z_DENSITY] = 70;
        this.send();
      }
    }
    // magic: overtone sparkles of the tonic (harmonics 4, 5, 6, 8: pure against the hum)
    if (g.input.magicMode !== 0 && this.ok(R_SPARKLE, 0.35)) {
      this.at[0] = g.mouseWorld[0];
      this.at[1] = g.mouseWorld[1];
      this.place();
      const h = this.irand(4);
      const e = this.begin(INST_PWM, 0.02);
      e[P_FREQ] = m.tonicHz * (h === 0 ? 4 : h === 1 ? 5 : h === 2 ? 6 : 8) * (g.input.magicMode < 0 ? 0.75 : 1);
      e[P_ATTACK] = 0.003;
      e[P_RELEASE] = 0.7;
      e[P_WIDTH] = 0.12;
      e[P_LFO_RATE] = 3;
      e[P_LFO_DEPTH] = 0.05;
      e[P_DETUNE] = 4;
      e[P_CUTOFF] = 6;
      this.send();
    }
    // raindrops: sparse soft plucks, by the rain in view
    if (this.rainDensity > 0.05 && this.ok(R_RAINDROP, 0.25) && this.irand(1000) < this.rainDensity * 380) {
      this.at[0] = this.vx + (this.irand(200) - 100) * 0.01 * this.halfW;
      this.at[1] = this.vy + (this.irand(200) - 100) * 0.01 * this.halfH;
      this.place();
      this.pluck(0.05 * this.rainDensity + 0.02);
    }
  }

  /** how much a region is in view (0..1), zero while its particle system is paused */
  private visible(p: { cx: number; cy: number; regionRadius: number; paused: boolean }): number {
    if (p.paused) return 0;
    const dx = p.cx - this.vx, dy = p.cy - this.vy;
    const d = Math.sqrt(dx * dx + dy * dy);
    const reach = p.regionRadius * 0.7 + this.halfH;
    const v = 1 - (d - reach) / 14;
    return v > 1 ? 1 : v < 0 ? 0 : v;
  }

  /** bed() arguments: gain, pan, p1 (registers: doubles passed as arguments would be boxed) */
  private readonly ba = new Float64Array(3);

  private bed(id: number): void {
    const gain = this.ba[0], pan = this.ba[1], o = id * 2;
    if (Math.abs(gain - this.bedSent[o]) < 0.004 && Math.abs(pan - this.bedSent[o + 1]) < 0.04 && gain !== 0) return;
    if (gain === 0 && this.bedSent[o] === 0) return;
    this.bedSent[o] = gain;
    this.bedSent[o + 1] = pan;
    const e = this.ev;
    e.fill(0);
    e[0] = EV_BED;
    e[1] = id;
    e[2] = gain;
    e[3] = pan;
    e[4] = this.ba[2];
    this.engine.send();
  }

  /** the continuous beds, ten times a second */
  private beds(): void {
    const g = this.game, S = g.systems, w = g.witch, xf = g.physics.xf;
    this.sampleTimer++;
    if (this.sampleTimer % 24 === 0) this.sample();
    // waterfall at the plunge pool
    let v = this.visible(S.escher);
    this.at[0] = g.level.mist[0];
    this.at[1] = g.level.mist[1];
    this.place();
    this.ba[0] = 0.13 * v * (0.4 + 0.6 * this.gainOut);
    this.ba[1] = this.panOut * 0.6;
    this.ba[2] = 0;
    this.bed(BED_WATERFALL);
    // the sea round the beach planet
    v = this.visible(S.ocean);
    this.at[0] = S.ocean.cx;
    this.at[1] = S.ocean.cy;
    this.place();
    this.ba[0] = 0.1 * v;
    this.ba[1] = this.panOut * 0.3;
    this.ba[2] = 0;
    this.bed(BED_SEA);
    // boat wake, by the boat's speed
    {
      const o = 4 * g.boat.rope.boat.index;
      g.physics.velocity(g.boat.rope.boat, this.at);
      const sp = Math.sqrt(this.at[0] * this.at[0] + this.at[1] * this.at[1]);
      this.at[0] = xf[o];
      this.at[1] = xf[o + 1];
      this.place();
      const k = sp > 0.8 ? Math.min(1, (sp - 0.8) / 4) : 0;
      this.ba[0] = 0.3 * k * v * this.gainOut;
      this.ba[1] = this.panOut;
      this.ba[2] = 0;
      this.bed(BED_WAKE);
    }
    // lava
    v = this.visible(S.volcano);
    const glow = g.level.volcano.glows[2];
    this.at[0] = glow[0];
    this.at[1] = glow[1];
    this.place();
    this.ba[0] = 0.08 * v * (0.35 + 0.65 * this.gainOut);
    this.ba[1] = this.panOut * 0.7;
    this.ba[2] = 0.5;
    this.bed(BED_LAVA);
    // the dam's water on the move
    v = this.visible(S.dam);
    this.at[0] = S.dam.cx;
    this.at[1] = S.dam.cy;
    this.place();
    this.ba[0] = 0.2 * v * this.torrent;
    this.ba[1] = this.panOut * 0.5;
    this.ba[2] = 0;
    this.bed(BED_TORRENT);
    // rain in view, and the trees' winds
    v = this.visible(S.weather);
    this.ba[0] = 0.2 * this.rainDensity;
    this.ba[1] = 0;
    this.ba[2] = this.rainDensity;
    this.bed(BED_RAIN);
    {
      const W = g.physics.field.winds, ws = WIND_STRIDE, we = g.weather;
      const blow = W[we.windBlow * ws + Wind.ON], inhale = W[we.windInhale * ws + Wind.ON], sneeze = W[we.windSneeze * ws + Wind.ON];
      let src = we.windBlow;
      let lv = blow;
      if (inhale * 0.7 > lv) { lv = inhale * 0.7; src = we.windInhale; }
      if (sneeze > lv) { lv = sneeze; src = we.windSneeze; }
      this.at[0] = W[src * ws + Wind.X];
      this.at[1] = W[src * ws + Wind.Y];
      this.place();
      this.ba[0] = 0.45 * lv * v * (0.3 + 0.7 * this.gainOut);
      this.ba[1] = this.panOut;
      this.ba[2] = blow;
      this.bed(BED_WIND);
    }
    // foam fizz on the bubble planet (louder when she wades through it)
    v = this.visible(S.bubble);
    this.at[0] = S.bubble.cx;
    this.at[1] = S.bubble.cy;
    this.place();
    const act = w.foam * Math.min(1, (w.vx * w.vx + w.vy * w.vy) / 9);
    this.ba[0] = 0.35 * v + 0.7 * w.foam;
    this.ba[1] = this.panOut * 0.3;
    this.ba[2] = act;
    this.bed(BED_FIZZ);
    // stretching gum creaks (where the stretched strands are)
    v = this.visible(S.gum);
    this.at[0] = g.gum.stretchX;
    this.at[1] = g.gum.stretchY;
    this.place();
    this.ba[0] = 0.2 * g.gum.stretch * v * this.gainOut;
    this.ba[1] = this.panOut;
    this.ba[2] = g.gum.stretch;
    this.bed(BED_GUM);
    // magic hum at the cursor
    const mode = g.input.magicMode;
    this.at[0] = g.mouseWorld[0];
    this.at[1] = g.mouseWorld[1];
    this.place();
    this.ba[0] = mode !== 0 ? 0.28 : 0;
    this.ba[1] = this.panOut;
    this.ba[2] = mode;
    this.bed(BED_MAGIC);
    // the ambient pad
    this.ba[0] = 0.05;
    this.ba[1] = 0;
    this.ba[2] = 0;
    this.bed(BED_PAD);
  }

  /** rain in view and the dam's flow, sampled from the particle buffers (every 0.4 s) */
  private sample(): void {
    const g = this.game, mem = g.physics.mem, f32 = mem.f32, u8 = mem.u8;
    const r2 = (this.halfH * 1.2) * (this.halfH * 1.2);
    const ws = g.systems.weather;
    let rain = 0;
    if (!ws.paused) {
      for (let i = 0; i < ws.count; i += 3) {
        if (u8[ws.colors + (i << 2) + 3] !== MAT_RAIN) continue;
        const dx = f32[ws.positions + 2 * i] - this.vx, dy = f32[ws.positions + 2 * i + 1] - this.vy;
        if (dx * dx + dy * dy < r2) rain++;
      }
    }
    const d = (rain * 3) / 420;
    this.rainDensity = d > 1 ? 1 : d;
    const dm = g.systems.dam;
    let sum = 0, n = 0;
    if (!dm.paused && dm.count > 0) {
      for (let i = 0; i < dm.count; i += 23) {
        const vx = f32[dm.velocities + 2 * i], vy = f32[dm.velocities + 2 * i + 1];
        sum += Math.sqrt(vx * vx + vy * vy);
        n++;
      }
    }
    const avg = n > 0 ? sum / n : 0;
    const t = (avg - 0.6) / 2.5;
    this.torrent = t > 1 ? 1 : t < 0 ? 0 : t;
  }
}
