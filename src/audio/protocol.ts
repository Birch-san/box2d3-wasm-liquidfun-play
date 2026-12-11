// The event protocol between the main thread and the synth worklet (src/audio/worklet.ts).
//
// Events are fixed-size records of float32 values. When the page is cross-origin isolated they are
// written into a SharedArrayBuffer ring (Atomics for the head and tail indices): the main thread
// allocates nothing per event. Otherwise records are batched into a few preallocated ArrayBuffers
// that are transferred to the worklet and handed back (a small, rate-limited postMessage fallback).
//
// Plain numeric constants (no enums): the worklet is a separate bundle and imports these.

/** float32 values per event record */
export const REC = 20;
/** records in the ring (a power of two) */
export const RING = 256;
/** Int32 header of the shared ring: [0] head (read by the worklet), [1] tail (written by main) */
export const HEADER_INTS = 4;

// ------------------------------------------------------------------------------- event types (word 0)
/** a note: word 1 is the instrument family */
export const EV_NOTE = 1;
/** a continuous bed: word 1 bed id, 2 gain, 3 pan, 4.. params */
export const EV_BED = 2;
/** a new key: 2..4 pad chord (root, third, fifth Hz), 5 crossfade seconds, 6 magic root Hz, 7 seventh Hz */
export const EV_KEY = 3;
/** move tagged voices (a moving source): 1 tag, 2 gain, 3 pan */
export const EV_TAG = 4;
/** silence every voice (after a mute or a long suspension) */
export const EV_PANIC = 5;

// ------------------------------------------------------------------------- instrument families (word 1)
/** band-limited pulse pair (PolyBLEP), LFO-swept width, detuned chorus, lowpass */
export const INST_PWM = 0;
/** extended Karplus-Strong: hammer excitation, tuned allpass, loop lowpass, dispersion, decay stretch */
export const INST_KS = 1;
/** filtered noise (white / crackle / brown) with a sweeping state-variable filter and a sine thump */
export const INST_NOISE = 2;

// --------------------------------------------------------------------------------- note words
// common to all families
export const N_GAIN = 2;
export const N_PAN = 3;
/** a tag (> 0) lets EV_TAG move the voice later (meteor whooshes follow their meteor) */
export const N_TAG = 4;
/** seconds before the note starts (little figures: a pluck and its answer) */
export const N_DELAY = 16;
// PWM
export const P_FREQ = 5;
/** pitch at the end of the glide, as a ratio of P_FREQ */
export const P_GLIDE = 6;
export const P_GLIDE_TIME = 7;
export const P_ATTACK = 8;
/** release: seconds to fall by 60 dB after the hold */
export const P_RELEASE = 9;
export const P_HOLD = 10;
/** pulse width at rest (0.05..0.5) */
export const P_WIDTH = 11;
export const P_LFO_RATE = 12;
export const P_LFO_DEPTH = 13;
/** detune of the second oscillator, cents */
export const P_DETUNE = 14;
/** lowpass cutoff, as a multiple of the frequency */
export const P_CUTOFF = 15;
// Karplus-Strong
export const K_FREQ = 5;
/** 0..1: hammer brightness and loudness */
export const K_VELOCITY = 6;
/** seconds to decay by 60 dB at the fundamental */
export const K_T60 = 7;
/** 0..1: dispersion (piano-like stiffness) */
export const K_STIFF = 8;
/** 0..1: loop filter brightness on top of the velocity */
export const K_BRIGHT = 9;
/** hammer length, ms */
export const K_HAMMER = 10;
// noise
export const Z_DUR = 5;
export const Z_ATTACK = 6;
/** 0 lowpass, 1 bandpass, 2 highpass */
export const Z_MODE = 7;
export const Z_F0 = 8;
export const Z_F1 = 9;
export const Z_Q = 10;
/** 0 white, 1 crackle, 2 brown */
export const Z_TEXTURE = 11;
/** a sine thump under the noise: start Hz, gain, end ratio */
export const Z_THUMP = 12;
export const Z_THUMP_GAIN = 13;
export const Z_THUMP_DROP = 14;
/** crackle density (impulses per second) */
export const Z_DENSITY = 15;

// ------------------------------------------------------------------------------------------- beds
export const BED_WATERFALL = 0;
export const BED_SEA = 1;
export const BED_RAIN = 2;
/** p1: gustiness */
export const BED_WIND = 3;
/** p1: bubble rate */
export const BED_LAVA = 4;
export const BED_TORRENT = 5;
/** p1: activity (more pops) */
export const BED_FIZZ = 6;
export const BED_WAKE = 7;
/** p1: +1 attract, -1 repel */
export const BED_MAGIC = 8;
/** the soft ambient pad (its chord comes from EV_KEY) */
export const BED_PAD = 9;
/** stretching gum: a creaking PWM whose pitch bends up with the stretch (p1: 0..1) */
export const BED_GUM = 10;
export const BED_COUNT = 11;
