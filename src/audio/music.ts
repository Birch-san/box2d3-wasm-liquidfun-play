// Keys, modes and tuning for the event sounds.
//
// Every planet has a tonic and a mode; event sounds draw their pitches from it (jumps and trampoline
// bounces climb the tonic arpeggio, landings resolve to the tonic, raindrops are sparse plucks on the
// pentatonic degrees, the magic hum and its shimmer are the tonic's overtones, the pad is its triad).
//
// Tuning is 5-limit just intonation relative to the current tonic (pure 5:4 thirds and 3:2 fifths, so
// chords and the sustained pad are beatless). Moving to another planet changes the key: the new tonic
// is found by pivoting on a pitch class the two scales share, whose frequency stays exactly where it
// was (so the pad's common tone does not move while the chord crossfades). Of the shared tones, the
// one that keeps the new tonic closest to its equal-tempered position is chosen; that bounds the drift
// a tour through many keys would otherwise accumulate (each pivot can shift the lattice by a syntonic
// comma, 81:80 = 21.5 cents). If no pivot keeps it within 30 cents (a long walk through keys that has
// drifted, or keys with no tone in common), the tonic falls back to its 12-TET frequency.
//
// Everything is numbers in typed arrays: choosing a note allocates nothing.

/** semitones and just ratios of the seven degrees of each mode */
const MODES: Record<string, { semis: number[]; ratios: number[]; minor: boolean }> = {
  ionian: { semis: [0, 2, 4, 5, 7, 9, 11], ratios: [1, 9 / 8, 5 / 4, 4 / 3, 3 / 2, 5 / 3, 15 / 8], minor: false },
  dorian: { semis: [0, 2, 3, 5, 7, 9, 10], ratios: [1, 9 / 8, 6 / 5, 4 / 3, 3 / 2, 5 / 3, 9 / 5], minor: true },
  phrygian: { semis: [0, 1, 3, 5, 7, 8, 10], ratios: [1, 16 / 15, 6 / 5, 4 / 3, 3 / 2, 8 / 5, 9 / 5], minor: true },
  lydian: { semis: [0, 2, 4, 6, 7, 9, 11], ratios: [1, 9 / 8, 5 / 4, 45 / 32, 3 / 2, 5 / 3, 15 / 8], minor: false },
  mixolydian: { semis: [0, 2, 4, 5, 7, 9, 10], ratios: [1, 9 / 8, 5 / 4, 4 / 3, 3 / 2, 5 / 3, 16 / 9], minor: false },
  aeolian: { semis: [0, 2, 3, 5, 7, 8, 10], ratios: [1, 9 / 8, 6 / 5, 4 / 3, 3 / 2, 8 / 5, 9 / 5], minor: true },
};

export interface Key {
  /** the tonic as a MIDI note (its register: melodic events sit around it) */
  tonic: number;
  mode: keyof typeof MODES;
}

/** each planet's key: close neighbours on the circle of fifths, so most moves have common tones */
export const PLANET_KEYS: Record<string, Key> = {
  orange: { tonic: 60, mode: 'ionian' }, // C major: the hub
  tomato: { tonic: 60, mode: 'ionian' },
  escher: { tonic: 62, mode: 'dorian' }, // D dorian: the perpetual waterfall
  ocean: { tonic: 55, mode: 'mixolydian' }, // G mixolydian: the beach
  dam: { tonic: 57, mode: 'aeolian' }, // A minor: the moon
  volcano: { tonic: 52, mode: 'phrygian' }, // E phrygian: lava and meteors
  weather: { tonic: 53, mode: 'lydian' }, // F lydian: spring and autumn
  bubble: { tonic: 58, mode: 'ionian' }, // B flat major: the bubble bath
  gum: { tonic: 62, mode: 'ionian' }, // D major: the candy planet
  lab: { tonic: 52, mode: 'dorian' }, // E dorian: the alchemist's lab
  atelier: { tonic: 53, mode: 'ionian' }, // F major: the toy atelier
  peak: { tonic: 57, mode: 'lydian' }, // A lydian: the frost peak
  bore: { tonic: 57, mode: 'mixolydian' }, // A mixolydian: the gravity train (next to D major)
  ell: { tonic: 59, mode: 'aeolian' }, // B minor: the deep well (D major's relative)
  softplay: { tonic: 64, mode: 'ionian' }, // E major: soft play (a fifth above the train)
};

function midiHz(m: number): number {
  return 440 * Math.pow(2, (m - 69) / 12);
}

export class Music {
  /** the current tonic (just tuned, in the key's register) */
  tonicHz = midiHz(60);
  /** pitch class of the tonic */
  pc = 0;
  readonly semis = new Int8Array(7);
  readonly ratios = new Float64Array(7);
  minor = false;
  /** how the last key change was tuned: pivot pitch class, or -1 for the 12-TET fallback */
  lastPivot = -1;
  /** cents between the just tonic and its equal-tempered position */
  drift = 0;
  current = '';

  constructor() {
    this.setMode('ionian');
  }

  private setMode(mode: keyof typeof MODES): void {
    const m = MODES[mode];
    for (let i = 0; i < 7; i++) {
      this.semis[i] = m.semis[i];
      this.ratios[i] = m.ratios[i];
    }
    this.minor = m.minor;
  }

  /** change key (rare: on arriving at a planet); returns true if it changed */
  modulate(planet: string): boolean {
    const key = PLANET_KEYS[planet];
    if (!key || planet === this.current) return false;
    const first = this.current === '';
    const before = PLANET_KEYS[this.current];
    this.current = planet;
    // the same key (the orange and the tomato): nothing to retune
    if (before && before.tonic === key.tonic && before.mode === key.mode) return false;
    const nominal = midiHz(key.tonic);
    const newPc = key.tonic % 12;
    const m = MODES[key.mode];
    let best = nominal, bestDev = 1e9, pivot = -1;
    if (!first) {
      for (let j = 0; j < 7; j++) {
        const pcNew = (newPc + m.semis[j]) % 12;
        for (let i = 0; i < 7; i++) {
          if ((this.pc + this.semis[i]) % 12 !== pcNew) continue;
          // the shared tone keeps its frequency: new tonic = (old frequency of it) / (its new ratio)
          let cand = (this.tonicHz * this.ratios[i]) / m.ratios[j];
          cand *= Math.pow(2, Math.round(Math.log2(nominal / cand)));
          const dev = 1200 * Math.log2(cand / nominal);
          // a small preference for pivoting on the tonic or the fifth of either key
          const score = Math.abs(dev) - (i === 0 || i === 4 || j === 0 || j === 4 ? 2 : 0);
          if (score < bestDev) {
            bestDev = score;
            best = cand;
            pivot = pcNew;
          }
        }
      }
    }
    if (pivot < 0 || Math.abs(1200 * Math.log2(best / nominal)) > 30) {
      best = nominal;
      pivot = -1;
    }
    this.lastPivot = pivot;
    this.tonicHz = best;
    this.drift = 1200 * Math.log2(best / nominal);
    this.pc = newPc;
    this.setMode(key.mode);
    return true;
  }

  /** frequency of scale degree d (any integer: 7 = the octave above the tonic) */
  degree(d: number): number {
    const oct = Math.floor(d / 7);
    const i = d - oct * 7;
    return this.tonicHz * this.ratios[i] * Math.pow(2, oct);
  }

  /** the k-th tone of the tonic triad arpeggio upwards (0 tonic, 1 third, 2 fifth, 3 octave...) */
  arp(k: number): number {
    const oct = Math.floor(k / 3);
    const i = k - oct * 3;
    return this.degree(i * 2 + oct * 7);
  }

  /** a degree of the pentatonic subset (no semitone clashes): k-th upwards */
  penta(k: number): number {
    const oct = Math.floor(k / 5);
    const i = k - oct * 5;
    // major-ish modes: 1 2 3 5 6; minor modes: 1 3 4 5 7
    const d = this.minor ? (i === 0 ? 0 : i === 1 ? 2 : i === 2 ? 3 : i === 3 ? 4 : 6) : (i < 3 ? i : i + 1);
    return this.degree(d + oct * 7);
  }
}
