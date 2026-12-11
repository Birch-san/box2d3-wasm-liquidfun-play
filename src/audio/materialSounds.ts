// The materials showcase's sounds (the lab, the atelier and the frost peak), built from the synth's
// three families like the rest: noise for the crunch of gravel, the squeak of snow, the hiss of quenched
// gold and the whoosh of burning methane; Karplus-Strong for mercury's metallic plinks, condensing drips
// and the spring net's twang; PWM for rubber's boing, the bog's bloops and the chimes. Pitched sounds
// take their notes from the planet's key (Music). Rate limits per event kind, as the director's own.
// Allocation free: the director's event record and registers.
import type { SoundDirector } from './director';
import { Sfx } from './events';
import {
  INST_KS, INST_NOISE, INST_PWM, K_BRIGHT, K_FREQ, K_HAMMER, K_STIFF, K_T60, K_VELOCITY, N_DELAY, N_GAIN, P_ATTACK,
  P_CUTOFF, P_DETUNE, P_FREQ, P_GLIDE, P_GLIDE_TIME, P_HOLD, P_LFO_DEPTH, P_LFO_RATE, P_RELEASE, P_WIDTH, Z_ATTACK,
  Z_DENSITY, Z_DUR, Z_F0, Z_F1, Z_MODE, Z_Q, Z_TEXTURE, Z_THUMP, Z_THUMP_DROP, Z_THUMP_GAIN,
} from './protocol';
import { Surface } from '../physics/materials';

const LP = 0, BP = 1, HP = 2;
const CRACKLE = 1, BROWN = 2;

export class MaterialSounds {
  constructor(private readonly d: SoundDirector) {}

  event(id: number, s: number, extra: number): void {
    const d = this.d, m = d.music;
    const k = s > 1 ? 1 : s < 0 ? 0 : s;
    switch (id) {
      case Sfx.Gust: {
        // the mountain wind rising and falling: a long band of noise that sweeps up and back
        if (!d.ok(Sfx.Gust, 2)) return;
        const e = d.begin(INST_NOISE, 0.13 * k);
        e[Z_DUR] = 4.2;
        e[Z_ATTACK] = 1.1;
        e[Z_MODE] = BP;
        e[Z_F0] = 380;
        e[Z_F1] = 1250;
        e[Z_Q] = 1.6;
        d.send();
        return;
      }
      case Sfx.Scree: {
        // sliding gravel: a gritty crackle, a low rumble under a big slide
        if (!d.ok(Sfx.Scree, 0.11)) return;
        let e = d.begin(INST_NOISE, 0.05 + 0.12 * k);
        e[Z_DUR] = 0.32;
        e[Z_ATTACK] = 0.01;
        e[Z_MODE] = BP;
        e[Z_F0] = 2100;
        e[Z_F1] = 900;
        e[Z_Q] = 0.9;
        e[Z_TEXTURE] = CRACKLE;
        e[Z_DENSITY] = 300 + 1500 * k;
        d.send();
        if (k > 0.35) {
          e = d.begin(INST_NOISE, 0.08 * k);
          e[Z_DUR] = 0.5;
          e[Z_ATTACK] = 0.05;
          e[Z_MODE] = LP;
          e[Z_F0] = 320;
          e[Z_F1] = 120;
          e[Z_TEXTURE] = BROWN;
          d.send();
        }
        return;
      }
      case Sfx.Snowball: {
        if (!d.ok(Sfx.Snowball, 0.12)) return;
        if (extra > 0) {
          // a burst: a soft, dull pumf
          const e = d.begin(INST_NOISE, 0.12 + 0.12 * k);
          e[Z_DUR] = 0.3;
          e[Z_ATTACK] = 0.003;
          e[Z_MODE] = LP;
          e[Z_F0] = 1500;
          e[Z_F1] = 240;
          e[Z_Q] = 1.2;
          e[Z_THUMP] = 95;
          e[Z_THUMP_GAIN] = 0.45;
          e[Z_THUMP_DROP] = 0.6;
          d.send();
        } else {
          // packed: a squeaky crunch and a bright little chime (the third and fifth)
          let e = d.begin(INST_NOISE, 0.1);
          e[Z_DUR] = 0.26;
          e[Z_MODE] = BP;
          e[Z_F0] = 2600;
          e[Z_F1] = 3600;
          e[Z_Q] = 7;
          e[Z_TEXTURE] = CRACKLE;
          e[Z_DENSITY] = 2200;
          d.send();
          for (let i = 0; i < 2; i++) {
            e = d.begin(INST_PWM, 0.025);
            e[P_FREQ] = m.arp(4 + i);
            e[P_ATTACK] = 0.003;
            e[P_RELEASE] = 0.35;
            e[P_WIDTH] = 0.2;
            e[P_CUTOFF] = 5;
            e[N_DELAY] = 0.05 + i * 0.07;
            d.send();
          }
        }
        return;
      }
      case Sfx.Quench: {
        // liquid gold into water: a hiss of steam with a sizzle in it
        if (!d.ok(Sfx.Quench, 0.16)) return;
        let e = d.begin(INST_NOISE, 0.05 + 0.1 * k);
        e[Z_DUR] = 0.55;
        e[Z_ATTACK] = 0.01;
        e[Z_MODE] = HP;
        e[Z_F0] = 5200;
        e[Z_F1] = 2600;
        d.send();
        e = d.begin(INST_NOISE, 0.04 + 0.06 * k);
        e[Z_DUR] = 0.45;
        e[Z_MODE] = BP;
        e[Z_F0] = 3200;
        e[Z_Q] = 1.5;
        e[Z_TEXTURE] = CRACKLE;
        e[Z_DENSITY] = 400;
        d.send();
        return;
      }
      case Sfx.Condense: {
        // a drip under the cold dome: a soft high pluck on the pentatonic
        if (!d.ok(Sfx.Condense, 0.22)) return;
        const e = d.begin(INST_KS, 0.035);
        e[K_FREQ] = m.penta(11 + d.irand(5));
        e[K_VELOCITY] = 0.28;
        e[K_T60] = 0.5;
        e[K_BRIGHT] = 0.6;
        e[K_HAMMER] = 1.2;
        d.send();
        return;
      }
      case Sfx.BogBubble: {
        // a bloop: a round pulse gliding up as the bubble breaks
        if (!d.ok(Sfx.BogBubble, 0.09)) return;
        const e = d.begin(INST_PWM, 0.035 + 0.02 * k);
        e[P_FREQ] = m.penta(-2 + d.irand(5));
        e[P_GLIDE] = 1.9;
        e[P_GLIDE_TIME] = 0.06;
        e[P_ATTACK] = 0.004;
        e[P_RELEASE] = 0.09;
        e[P_WIDTH] = 0.5;
        e[P_CUTOFF] = 3;
        d.send();
        return;
      }
      case Sfx.Ignite: {
        // methane catching: a whoosh sweeping up from a low thump
        if (!d.ok(Sfx.Ignite, 0.3)) return;
        let e = d.begin(INST_NOISE, 0.14 + 0.22 * k);
        e[Z_DUR] = 0.75 + 0.4 * k;
        e[Z_ATTACK] = 0.02;
        e[Z_MODE] = LP;
        e[Z_F0] = 350;
        e[Z_F1] = 3400;
        e[Z_Q] = 1.1;
        e[Z_THUMP] = 62;
        e[Z_THUMP_GAIN] = 0.5 + 0.4 * k;
        e[Z_THUMP_DROP] = 0.55;
        d.send();
        e = d.begin(INST_NOISE, 0.05 * k);
        e[Z_DUR] = 0.9;
        e[Z_MODE] = HP;
        e[Z_F0] = 1800;
        e[Z_TEXTURE] = CRACKLE;
        e[Z_DENSITY] = 260;
        e[N_DELAY] = 0.12;
        d.send();
        return;
      }
      case Sfx.Torch: {
        if (!d.ok(Sfx.Torch, 0.3)) return;
        const e = d.begin(INST_NOISE, extra > 0 ? 0.14 : 0.1);
        e[Z_DUR] = extra > 0 ? 0.45 : 0.6;
        e[Z_ATTACK] = 0.01;
        e[Z_MODE] = extra > 0 ? LP : HP;
        e[Z_F0] = extra > 0 ? 500 : 4800;
        e[Z_F1] = extra > 0 ? 2400 : 2000;
        e[Z_THUMP] = extra > 0 ? 90 : 0;
        e[Z_THUMP_GAIN] = 0.3;
        e[Z_THUMP_DROP] = 0.6;
        d.send();
        return;
      }
      case Sfx.Mercury: {
        // metallic plinks: bright, stiff Karplus-Strong notes high up, a pair a step apart
        if (!d.ok(Sfx.Mercury, 0.12)) return;
        for (let i = 0; i < 2; i++) {
          const e = d.begin(INST_KS, 0.03 + 0.04 * k);
          e[K_FREQ] = m.arp(7 + d.irand(4)) * (i === 0 ? 1 : 1.5);
          e[K_VELOCITY] = 0.55;
          e[K_T60] = 0.6;
          e[K_STIFF] = 0.65;
          e[K_BRIGHT] = 0.9;
          e[K_HAMMER] = 0.6;
          e[N_DELAY] = i * 0.06;
          d.send();
        }
        return;
      }
      case Sfx.Boing: {
        // rubber: a pulse that drops and wobbles, a soft thump under it; harder bounces sit higher
        if (!d.ok(Sfx.Boing, 0.08)) return;
        let e = d.begin(INST_PWM, 0.04 + 0.06 * k);
        e[P_FREQ] = m.arp(3 + ((extra | 0) % 4) + (k > 0.6 ? 2 : 0));
        e[P_GLIDE] = 0.5;
        e[P_GLIDE_TIME] = 0.28;
        e[P_ATTACK] = 0.003;
        e[P_HOLD] = 0.05;
        e[P_RELEASE] = 0.3;
        e[P_WIDTH] = 0.35;
        e[P_LFO_RATE] = 17;
        e[P_LFO_DEPTH] = 0.3;
        e[P_DETUNE] = 6;
        e[P_CUTOFF] = 4;
        d.send();
        e = d.begin(INST_NOISE, 0.08 * k);
        e[Z_DUR] = 0.12;
        e[Z_MODE] = LP;
        e[Z_F0] = 420;
        e[Z_THUMP] = 120;
        e[Z_THUMP_GAIN] = 0.5;
        e[Z_THUMP_DROP] = 0.7;
        d.send();
        return;
      }
      case Sfx.PaintSplat: {
        if (extra >= 10) {
          // a colour picked: a little chime on a chord tone per colour
          const e = d.begin(INST_PWM, 0.05);
          e[P_FREQ] = m.arp(4 + (extra | 0) - 10);
          e[P_ATTACK] = 0.004;
          e[P_RELEASE] = 0.45;
          e[P_WIDTH] = 0.18;
          e[P_LFO_RATE] = 5;
          e[P_LFO_DEPTH] = 0.06;
          e[P_CUTOFF] = 5;
          d.send();
          return;
        }
        // a wet splat
        if (!d.ok(Sfx.PaintSplat, 0.1)) return;
        const e = d.begin(INST_NOISE, 0.06 + 0.12 * k);
        e[Z_DUR] = 0.2;
        e[Z_ATTACK] = 0.003;
        e[Z_MODE] = LP;
        e[Z_F0] = 2400;
        e[Z_F1] = 300;
        e[Z_Q] = 3;
        e[Z_THUMP] = 130;
        e[Z_THUMP_GAIN] = 0.2;
        e[Z_THUMP_DROP] = 0.6;
        d.send();
        return;
      }
      case Sfx.Twang: {
        // the spring net: a low string twang (higher the harder it is stretched)
        if (!d.ok(Sfx.Twang, 0.18)) return;
        const e = d.begin(INST_KS, 0.05 + 0.07 * k);
        e[K_FREQ] = m.degree(-7 + (k > 0.5 ? 4 : 0));
        e[K_VELOCITY] = 0.4 + 0.4 * k;
        e[K_T60] = 1.1;
        e[K_STIFF] = 0.35;
        e[K_BRIGHT] = 0.45;
        e[K_HAMMER] = 3;
        d.send();
        return;
      }
      case Sfx.Refill: {
        // an apparatus reset: a rising arpeggio
        for (let i = 0; i < 4; i++) {
          const e = d.begin(INST_PWM, 0.035);
          e[P_FREQ] = m.arp(i);
          e[P_ATTACK] = 0.004;
          e[P_RELEASE] = 0.35;
          e[P_WIDTH] = 0.25;
          e[P_CUTOFF] = 5;
          e[N_DELAY] = i * 0.07;
          d.send();
        }
        return;
      }
    }
  }

  /** footsteps on the showcase's surfaces (the record is already begun by the director) */
  footstep(e: Float32Array, surf: number, k: number): void {
    switch (surf) {
      case Surface.Gravel: // crunch: grit in a mid band, a dull knock under it
        e[Z_DUR] = 0.13; e[Z_MODE] = BP; e[Z_F0] = 1500 * k; e[Z_F1] = 800; e[Z_Q] = 0.9;
        e[Z_TEXTURE] = CRACKLE; e[Z_DENSITY] = 1300; e[Z_THUMP] = 125 * k; e[Z_THUMP_GAIN] = 0.25;
        e[Z_THUMP_DROP] = 0.8; e[N_GAIN] *= 1.3;
        break;
      case Surface.Snow: // squeak: a narrow, rising band with fine crackle in it
        e[Z_DUR] = 0.14; e[Z_MODE] = BP; e[Z_F0] = 2100 * k; e[Z_F1] = 3300 * k; e[Z_Q] = 9;
        e[Z_TEXTURE] = CRACKLE; e[Z_DENSITY] = 3200; e[N_GAIN] *= 1.25;
        break;
      case Surface.Glass: // the lab's glass tiles: a bright tick
        e[Z_DUR] = 0.04; e[Z_MODE] = BP; e[Z_F0] = 4300 * k; e[Z_Q] = 6;
        e[Z_THUMP] = 880 * k; e[Z_THUMP_GAIN] = 0.12; e[Z_THUMP_DROP] = 0.95; e[N_GAIN] *= 0.8;
        break;
      case Surface.Rubber: // a soft, springy thud
        e[Z_DUR] = 0.1; e[Z_MODE] = LP; e[Z_F0] = 380; e[Z_THUMP] = 105 * k; e[Z_THUMP_GAIN] = 0.6;
        e[Z_THUMP_DROP] = 1.25;
        break;
    }
  }
}
