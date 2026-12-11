// The synth: an AudioWorkletProcessor with preallocated voices and continuous beds.
//
// - PWM voices: two band-limited pulse oscillators each (a pulse is the difference of two PolyBLEP
//   saws offset by the pulse width), the width swept by an LFO, the pair detuned for a chorus, an
//   exponential pitch glide, a two-pole lowpass tracking the pitch, attack / hold / release.
// - Karplus-Strong voices (extended): a hammer-like burst of lowpassed noise (brighter and louder with
//   velocity) excites a delay loop with a one-pole loop filter (brightness follows velocity), a chain
//   of first-order allpasses for dispersion (stiffness: partials stretched sharp, piano-like), a
//   first-order allpass for the fractional part of the delay (exact tuning) and a loop gain chosen so
//   the fundamental decays by 60 dB in the requested time whatever the loop filter takes (decay
//   stretching).
// - Noise voices: white, crackle (sparse impulses) or brown noise through a state-variable filter
//   whose cutoff sweeps exponentially, with an optional sine "thump" whose pitch drops.
// - Beds: waterfall, sea, rain, wind, lava, torrent, foam fizz, boat wake, the magic hum (PWM chord and
//   harmonics of the planet's tonic) and the ambient pad (a just-intonation triad in two layers that
//   crossfade when the key changes).
//
// Events arrive as fixed-size float records (protocol.ts) from a SharedArrayBuffer ring, or batched
// in transferred buffers when the page is not cross-origin isolated. Nothing is allocated per event or
// per block: every voice and every buffer is created in the constructor.
import {
  BED_COUNT, BED_FIZZ, BED_GUM, BED_LAVA, BED_MAGIC, BED_PAD, BED_RAIN, BED_SEA, BED_TORRENT, BED_WAKE, BED_WATERFALL, BED_WIND,
  EV_BED, EV_KEY, EV_NOTE, EV_PANIC, EV_TAG, HEADER_INTS, INST_KS, INST_NOISE, INST_PWM, K_BRIGHT, K_FREQ, K_HAMMER,
  K_STIFF, K_T60, K_VELOCITY, N_DELAY, N_GAIN, N_PAN, N_TAG, P_ATTACK, P_CUTOFF, P_DETUNE, P_FREQ, P_GLIDE, P_GLIDE_TIME, P_HOLD,
  P_LFO_DEPTH, P_LFO_RATE, P_RELEASE, P_WIDTH, REC, RING, Z_ATTACK, Z_DENSITY, Z_DUR, Z_F0, Z_F1, Z_MODE, Z_Q,
  Z_TEXTURE, Z_THUMP, Z_THUMP_DROP, Z_THUMP_GAIN,
} from './protocol';

declare const sampleRate: number;
declare function registerProcessor(name: string, ctor: unknown): void;
declare class AudioWorkletProcessor {
  readonly port: MessagePort;
  constructor(options?: unknown);
}

const SR = sampleRate;
const INV_SR = 1 / SR;
const TWO_PI = Math.PI * 2;

// xorshift32: white noise without Math.random
let seed = 0x2545f491;
function white(): number {
  seed ^= seed << 13;
  seed ^= seed >>> 17;
  seed ^= seed << 5;
  return (seed | 0) * 4.656612873077393e-10;
}

/** PolyBLEP residual for a saw with phase t (0..1) and phase increment dt */
function blep(t: number, dt: number): number {
  if (t < dt) {
    t /= dt;
    return t + t - t * t - 1;
  }
  if (t > 1 - dt) {
    t = (t - 1) / dt;
    return t * t + t + t + 1;
  }
  return 0;
}

/** band-limited pulse: the difference of two PolyBLEP saws offset by the width */
function pulse(ph: number, w: number, dt: number): number {
  let t2 = ph + w;
  if (t2 >= 1) t2 -= 1;
  // (zero mean: the -1 offsets of the two saws cancel and the wrap of the second removes the DC)
  return 0.5 * ((2 * ph - blep(ph, dt)) - (2 * t2 - blep(t2, dt)));
}

function panL(p: number): number {
  return Math.cos((p + 1) * 0.7853981633974483);
}
function panR(p: number): number {
  return Math.sin((p + 1) * 0.7853981633974483);
}

// ------------------------------------------------------------------------------------------ voices
class PwmVoice {
  active = false;
  tag = 0;
  t = 0;
  gain = 0;
  gl = 0;
  gr = 0;
  cl = 0;
  cr = 0;
  freq = 0;
  glide = 1;
  glideTime = 0.1;
  attack = 0.01;
  hold = 0;
  release = 0.3;
  width = 0.5;
  lfoRate = 0;
  lfoDepth = 0;
  lfoPh = 0;
  detune = 1;
  cutoff = 4;
  ph1 = 0;
  ph2 = 0.37;
  lp1 = 0;
  lp2 = 0;

  start(r: Float32Array, o: number): void {
    this.active = true;
    this.tag = r[o + N_TAG];
    this.t = -r[o + N_DELAY];
    this.gain = r[o + N_GAIN];
    this.gl = panL(r[o + N_PAN]);
    this.gr = panR(r[o + N_PAN]);
    this.cl = this.gl;
    this.cr = this.gr;
    this.freq = r[o + P_FREQ];
    this.glide = r[o + P_GLIDE] || 1;
    this.glideTime = Math.max(0.005, r[o + P_GLIDE_TIME]);
    this.attack = Math.max(0.002, r[o + P_ATTACK]);
    this.hold = r[o + P_HOLD];
    this.release = Math.max(0.01, r[o + P_RELEASE]);
    this.width = r[o + P_WIDTH] || 0.5;
    this.lfoRate = r[o + P_LFO_RATE];
    this.lfoDepth = r[o + P_LFO_DEPTH];
    this.lfoPh = white() * 3;
    this.detune = Math.pow(2, r[o + P_DETUNE] / 1200);
    this.cutoff = r[o + P_CUTOFF] || 4;
    this.lp1 = this.lp2 = 0;
  }

  render(L: Float32Array, R: Float32Array, n: number): void {
    if (this.t < 0) {
      this.t += n * INV_SR;
      return;
    }
    const t0 = this.t, end = this.attack + this.hold + this.release;
    if (t0 > end) {
      this.active = false;
      return;
    }
    // pitch at the start and end of the block (exponential glide), stepped per sample
    const g0 = t0 < this.glideTime ? t0 / this.glideTime : 1;
    const t1 = t0 + n * INV_SR;
    const g1 = t1 < this.glideTime ? t1 / this.glideTime : 1;
    let f = this.freq * Math.pow(this.glide, g0);
    const fStep = Math.pow(Math.pow(this.glide, g1 - g0), 1 / n);
    const fc = Math.min(this.cutoff * this.freq * Math.pow(this.glide, g1), SR * 0.42);
    const a = 1 - Math.exp(-TWO_PI * fc * INV_SR);
    this.cl += (this.gl - this.cl) * 0.2;
    this.cr += (this.gr - this.cr) * 0.2;
    // (x2.8: a PWM note peaks like the other families at the same gain)
    const gl = this.cl * this.gain * 2.8, gr = this.cr * this.gain * 2.8;
    let ph1 = this.ph1, ph2 = this.ph2, lp1 = this.lp1, lp2 = this.lp2, lfo = this.lfoPh, t = t0;
    const lfoInc = TWO_PI * this.lfoRate * INV_SR;
    const att = this.attack, rel0 = att + this.hold, relK = -6.9 / this.release;
    for (let i = 0; i < n; i++) {
      const dt1 = f * INV_SR, dt2 = dt1 * this.detune;
      let w = this.width + this.lfoDepth * Math.sin(lfo);
      w = w < 0.04 ? 0.04 : w > 0.96 ? 0.96 : w;
      const s = 0.5 * (pulse(ph1, w, dt1) + pulse(ph2, 1 - w, dt2));
      ph1 += dt1;
      if (ph1 >= 1) ph1 -= 1;
      ph2 += dt2;
      if (ph2 >= 1) ph2 -= 1;
      lp1 += (s - lp1) * a;
      lp2 += (lp1 - lp2) * a;
      const env = t < att ? t / att : t < rel0 ? 1 : Math.exp((t - rel0) * relK);
      const y = lp2 * env;
      L[i] += y * gl;
      R[i] += y * gr;
      f *= fStep;
      lfo += lfoInc;
      t += INV_SR;
    }
    this.ph1 = ph1;
    this.ph2 = ph2;
    this.lp1 = lp1;
    this.lp2 = lp2;
    this.lfoPh = lfo % TWO_PI;
    this.t = t;
  }
}

const KS_SIZE = 4096;
const KS_MASK = KS_SIZE - 1;
const DISP_STAGES = 3;

class KsVoice {
  active = false;
  tag = 0;
  t = 0;
  maxT = 1;
  gain = 0;
  gl = 0;
  gr = 0;
  cl = 0;
  cr = 0;
  readonly buf = new Float32Array(KS_SIZE);
  w = 0;
  n = 100;
  // fractional delay allpass
  apA = 0;
  apX = 0;
  apY = 0;
  // loop lowpass (one pole): y += (x - y) * lpK
  lpK = 0.5;
  lpY = 0;
  // dispersion allpasses
  dispA = 0;
  stages = 0;
  readonly dx = new Float32Array(DISP_STAGES);
  readonly dy = new Float32Array(DISP_STAGES);
  rho = 0.99;
  // hammer
  excLen = 0;
  excPos = 0;
  excK = 0.5;
  excY = 0;
  excGain = 1;
  quiet = 0;

  start(r: Float32Array, o: number): void {
    this.active = true;
    this.tag = r[o + N_TAG];
    this.t = -r[o + N_DELAY];
    this.gain = r[o + N_GAIN];
    this.gl = panL(r[o + N_PAN]);
    this.gr = panR(r[o + N_PAN]);
    this.cl = this.gl;
    this.cr = this.gr;
    const f = Math.max(30, Math.min(r[o + K_FREQ], SR * 0.2));
    const vel = Math.max(0.05, Math.min(1, r[o + K_VELOCITY]));
    const t60 = Math.max(0.05, r[o + K_T60]);
    const stiff = Math.max(0, Math.min(1, r[o + K_STIFF]));
    const bright = Math.max(0, Math.min(1, r[o + K_BRIGHT]));
    this.maxT = t60 * 1.2 + 0.05;
    const w0 = TWO_PI * f * INV_SR;
    // loop filter: brighter with velocity
    const k = 0.2 + 0.75 * (0.55 * vel + 0.45 * bright);
    const b = 1 - k;
    this.lpK = k;
    const lpDelay = Math.atan2(b * Math.sin(w0), 1 - b * Math.cos(w0)) / w0;
    const lpMag = k / Math.sqrt(1 - 2 * b * Math.cos(w0) + b * b);
    // dispersion: allpass coefficient (negative: higher partials travel the loop faster -> sharper)
    const total = SR / f;
    let stages = stiff > 0.02 ? DISP_STAGES : 0;
    const ad = -0.6 * stiff;
    let dd = 0;
    if (stages > 0) {
      const ph = Math.atan2(-Math.sin(w0), ad + Math.cos(w0)) - Math.atan2(-ad * Math.sin(w0), 1 + ad * Math.cos(w0));
      dd = -ph / w0;
      while (stages > 0 && total - lpDelay - stages * dd < 3) stages--;
    }
    this.stages = stages;
    this.dispA = ad;
    const rest = total - lpDelay - stages * dd;
    let n = Math.floor(rest - 0.5);
    if (n < 2) n = 2;
    if (n > KS_SIZE - 2) n = KS_SIZE - 2;
    const frac = rest - n;
    this.n = n;
    // first-order allpass with exactly this phase delay at the fundamental (not just near DC)
    this.apA = Math.sin((1 - frac) * w0 * 0.5) / Math.sin((1 + frac) * w0 * 0.5);
    this.apX = this.apY = this.lpY = 0;
    this.dx.fill(0);
    this.dy.fill(0);
    // decay stretching: the loop gain that gives the requested T60 at the fundamental
    const perPeriod = Math.pow(10, -3 / (f * t60));
    this.rho = Math.min(0.99995, perPeriod / lpMag);
    this.buf.fill(0);
    this.w = 0;
    // hammer: a short lowpassed noise burst, longer and darker when soft
    this.excLen = Math.max(8, Math.round((r[o + K_HAMMER] || 3) * 0.001 * SR * (1.4 - 0.6 * vel)));
    this.excPos = 0;
    this.excK = 0.08 + 0.85 * vel * vel;
    this.excY = 0;
    // louder with velocity; the darker (more lowpassed) burst of a soft note is made up for, so soft
    // notes are mellow rather than inaudible (lowpassed white noise has an RMS of ~sqrt(k / (2 - k)))
    this.excGain = (0.5 + 0.5 * vel) * Math.min(3, 0.68 / Math.sqrt(this.excK / (2 - this.excK)));
    this.quiet = 0;
  }

  render(L: Float32Array, R: Float32Array, n: number): void {
    if (this.t < 0) {
      this.t += n * INV_SR;
      return;
    }
    if (this.t > this.maxT) {
      this.active = false;
      return;
    }
    this.cl += (this.gl - this.cl) * 0.2;
    this.cr += (this.gr - this.cr) * 0.2;
    const gl = this.cl * this.gain, gr = this.cr * this.gain;
    const buf = this.buf, delay = this.n, apA = this.apA, lpK = this.lpK, ad = this.dispA, rho = this.rho;
    const stages = this.stages, dx = this.dx, dy = this.dy;
    let w = this.w, apX = this.apX, apY = this.apY, lpY = this.lpY, peak = 0;
    for (let i = 0; i < n; i++) {
      const x = buf[(w - delay) & KS_MASK];
      // fractional delay
      const y0 = apA * x + apX - apA * apY;
      apX = x;
      apY = y0;
      // loop filter
      lpY += (y0 - lpY) * lpK;
      let v = lpY;
      // dispersion chain
      for (let s = 0; s < stages; s++) {
        const y = ad * v + dx[s] - ad * dy[s];
        dx[s] = v;
        dy[s] = y;
        v = y;
      }
      v *= rho;
      if (this.excPos < this.excLen) {
        const p = this.excPos / this.excLen;
        this.excY += (white() - this.excY) * this.excK;
        v += this.excY * this.excGain * (0.5 - 0.5 * Math.cos(TWO_PI * p));
        this.excPos++;
      }
      buf[w] = v;
      w = (w + 1) & KS_MASK;
      L[i] += v * gl;
      R[i] += v * gr;
      const av = v < 0 ? -v : v;
      if (av > peak) peak = av;
    }
    this.w = w;
    this.apX = apX;
    this.apY = apY;
    this.lpY = lpY;
    this.t += n * INV_SR;
    if (this.excPos >= this.excLen && peak < 2e-4) {
      this.quiet++;
      if (this.quiet > 4) this.active = false;
    } else this.quiet = 0;
  }
}

class NoiseVoice {
  active = false;
  tag = 0;
  t = 0;
  gain = 0;
  gl = 0;
  gr = 0;
  cl = 0;
  cr = 0;
  dur = 0.2;
  attack = 0.005;
  mode = 0;
  f0 = 1000;
  f1 = 1000;
  k = 1;
  texture = 0;
  thump = 0;
  thumpGain = 0;
  thumpDrop = 1;
  thumpPh = 0;
  density = 0;
  ic1 = 0;
  ic2 = 0;
  brown = 0;
  crackle = 0;

  start(r: Float32Array, o: number): void {
    this.active = true;
    this.tag = r[o + N_TAG];
    this.t = -r[o + N_DELAY];
    this.gain = r[o + N_GAIN];
    this.gl = panL(r[o + N_PAN]);
    this.gr = panR(r[o + N_PAN]);
    this.cl = this.gl;
    this.cr = this.gr;
    this.dur = Math.max(0.01, r[o + Z_DUR]);
    this.attack = Math.min(this.dur * 0.9, Math.max(0.001, r[o + Z_ATTACK]));
    this.mode = r[o + Z_MODE] | 0;
    this.f0 = Math.max(20, r[o + Z_F0]);
    this.f1 = Math.max(20, r[o + Z_F1] || this.f0);
    this.k = 1 / Math.max(0.3, r[o + Z_Q] || 0.7);
    this.texture = r[o + Z_TEXTURE] | 0;
    this.thump = r[o + Z_THUMP];
    this.thumpGain = r[o + Z_THUMP_GAIN];
    this.thumpDrop = r[o + Z_THUMP_DROP] || 1;
    this.thumpPh = 0;
    this.density = r[o + Z_DENSITY] || 200;
    this.ic1 = this.ic2 = this.brown = this.crackle = 0;
  }

  render(L: Float32Array, R: Float32Array, n: number): void {
    if (this.t < 0) {
      this.t += n * INV_SR;
      return;
    }
    const t0 = this.t, dur = this.dur;
    if (t0 >= dur) {
      this.active = false;
      return;
    }
    const u = (t0 + n * 0.5 * INV_SR) / dur;
    const fc = Math.min(this.f0 * Math.pow(this.f1 / this.f0, u < 1 ? u : 1), SR * 0.45);
    const g = Math.tan(Math.PI * fc * INV_SR), k = this.k;
    const a1 = 1 / (1 + g * (g + k)), a2 = g * a1, a3 = g * a2;
    this.cl += (this.gl - this.cl) * 0.2;
    this.cr += (this.gr - this.cr) * 0.2;
    const gl = this.cl * this.gain, gr = this.cr * this.gain;
    let ic1 = this.ic1, ic2 = this.ic2, t = t0, brown = this.brown, crackle = this.crackle, tph = this.thumpPh;
    const mode = this.mode, texture = this.texture, att = this.attack, decay = dur - att;
    const pc = this.density * INV_SR;
    const thumpHz = this.thump, tg = this.thumpGain, drop = this.thumpDrop;
    for (let i = 0; i < n; i++) {
      let x: number;
      if (texture === 0) x = white();
      else if (texture === 2) {
        brown = brown * 0.985 + white() * 0.15;
        x = brown;
      } else {
        crackle *= 0.55;
        if (white() * 0.5 + 0.5 < pc) crackle += white() * 1.6;
        x = crackle + white() * 0.04;
      }
      const v3 = x - ic2;
      const v1 = a1 * ic1 + a2 * v3;
      const v2 = ic2 + a2 * ic1 + a3 * v3;
      ic1 = 2 * v1 - ic1;
      ic2 = 2 * v2 - ic2;
      let y = mode === 0 ? v2 : mode === 1 ? v1 * k * 1.5 : x - k * v1 - v2;
      const q = t < att ? t / att : 1 - (t - att) / decay;
      let env = t < att ? q : q * q;
      if (env < 0) env = 0;
      if (tg > 0) {
        const tt = t / dur;
        tph += TWO_PI * thumpHz * Math.pow(drop, tt) * INV_SR;
        y += Math.sin(tph) * tg * Math.exp(-tt * 5) * (t < 0.004 ? t / 0.004 : 1);
      }
      y *= env;
      L[i] += y * gl;
      R[i] += y * gr;
      t += INV_SR;
    }
    this.ic1 = ic1;
    this.ic2 = ic2;
    this.brown = brown;
    this.crackle = crackle;
    this.thumpPh = tph % TWO_PI;
    this.t = t;
  }
}

// -------------------------------------------------------------------------------------------- beds
/** a slowly varying 0..1 value from three sines (no allocation, deterministic) */
function drift(t: number, a: number, b: number, c: number): number {
  return 0.5 + 0.22 * Math.sin(t * a) + 0.17 * Math.sin(t * b + 1.3) + 0.11 * Math.sin(t * c + 2.1);
}

class Bed {
  gain = 0;
  target = 0;
  pan = 0;
  cl = 0.7071;
  cr = 0.7071;
  p1 = 0;
  p1s = 0;
  t = 0;
  // filter and oscillator state, used as each bed needs
  a = 0;
  b = 0;
  c = 0;
  d = 0;
  e = 0;
  f = 0;
  // bubbles (lava) / pops (fizz): phase, frequency, amplitude
  readonly bph = new Float32Array(4);
  readonly bf = new Float32Array(4);
  readonly ba = new Float32Array(4);
  // oscillator phases (pad: 2 layers x 3 tones; magic: 2 pulses + harmonics)
  readonly ph = new Float32Array(12);
  readonly lp = new Float32Array(12);
  constructor(readonly kind: number) {}
}

class SynthProcessor extends AudioWorkletProcessor {
  private readonly pwm: PwmVoice[] = [];
  private readonly ks: KsVoice[] = [];
  private readonly noise: NoiseVoice[] = [];
  private readonly beds: Bed[] = [];
  private readonly L = new Float32Array(128);
  private readonly R = new Float32Array(128);
  private readonly header: Int32Array | null = null;
  private readonly ring: Float32Array | null = null;
  /** records from the postMessage fallback, waiting for the next block */
  private readonly pending = new Float32Array(REC * RING);
  private pendingCount = 0;
  // the key: pad chords (two layers), crossfade, magic root
  private readonly chord = new Float32Array(6);
  private layer = 0;
  private fade = 1;
  private fadeRate = 1;
  private magicRoot = 261.6;
  private magicShift = 1;
  private time = 0;

  constructor(options?: { processorOptions?: { shared?: SharedArrayBuffer } }) {
    super(options);
    for (let i = 0; i < 8; i++) this.pwm.push(new PwmVoice());
    for (let i = 0; i < 10; i++) this.ks.push(new KsVoice());
    for (let i = 0; i < 12; i++) this.noise.push(new NoiseVoice());
    for (let i = 0; i < BED_COUNT; i++) this.beds.push(new Bed(i));
    this.chord.set([130.8, 163.5, 196.2, 130.8, 163.5, 196.2]);
    const shared = options?.processorOptions?.shared;
    if (shared) {
      this.header = new Int32Array(shared, 0, HEADER_INTS);
      this.ring = new Float32Array(shared, HEADER_INTS * 4, REC * RING);
    }
    // fallback: a batch of records in a transferred buffer ([0] = count), handed back after reading
    this.port.onmessage = (e: MessageEvent) => {
      const buf = e.data as ArrayBuffer;
      if (!(buf instanceof ArrayBuffer)) return;
      const f = new Float32Array(buf);
      const count = Math.min(f[0] | 0, RING - this.pendingCount);
      for (let i = 0; i < count; i++) {
        for (let j = 0; j < REC; j++) this.pending[(this.pendingCount + i) * REC + j] = f[1 + i * REC + j];
      }
      this.pendingCount += count;
      this.port.postMessage(buf, [buf]);
    };
  }

  private event(r: Float32Array, o: number): void {
    const type = r[o] | 0;
    if (type === EV_NOTE) {
      const fam = r[o + 1] | 0;
      if (fam === INST_PWM) this.pick(this.pwm).start(r, o);
      else if (fam === INST_KS) this.pick(this.ks).start(r, o);
      else if (fam === INST_NOISE) this.pick(this.noise).start(r, o);
    } else if (type === EV_BED) {
      const b = this.beds[r[o + 1] | 0];
      if (!b) return;
      b.target = r[o + 2];
      b.pan = r[o + 3];
      b.p1 = r[o + 4];
    } else if (type === EV_KEY) {
      // the new chord goes into the silent layer, which fades in
      const into = 1 - this.layer;
      this.chord[into * 3] = r[o + 2];
      this.chord[into * 3 + 1] = r[o + 3];
      this.chord[into * 3 + 2] = r[o + 4];
      this.layer = into;
      this.fade = 0;
      this.fadeRate = 1 / Math.max(0.1, r[o + 5]);
      this.magicRoot = r[o + 6];
    } else if (type === EV_TAG) {
      const tag = r[o + 1];
      const gl = panL(r[o + 3]), gr = panR(r[o + 3]), g = r[o + 2];
      // (indexed loops: no iterators in the audio thread)
      for (let i = 0; i < this.noise.length; i++) {
        const v = this.noise[i];
        if (v.active && v.tag === tag) { v.gain = g; v.gl = gl; v.gr = gr; }
      }
      for (let i = 0; i < this.pwm.length; i++) {
        const v = this.pwm[i];
        if (v.active && v.tag === tag) { v.gain = g; v.gl = gl; v.gr = gr; }
      }
      for (let i = 0; i < this.ks.length; i++) {
        const v = this.ks[i];
        if (v.active && v.tag === tag) { v.gain = g; v.gl = gl; v.gr = gr; }
      }
    } else if (type === EV_PANIC) {
      for (let i = 0; i < this.noise.length; i++) this.noise[i].active = false;
      for (let i = 0; i < this.pwm.length; i++) this.pwm[i].active = false;
      for (let i = 0; i < this.ks.length; i++) this.ks[i].active = false;
      for (let i = 0; i < this.beds.length; i++) this.beds[i].gain = this.beds[i].target = 0;
    }
  }

  /** a free voice, else the oldest one (voice stealing) */
  private pick<T extends { active: boolean; t: number }>(list: T[]): T {
    let best = list[0], bt = -1;
    for (let i = 0; i < list.length; i++) {
      const v = list[i];
      if (!v.active) return v;
      if (v.t > bt) {
        bt = v.t;
        best = v;
      }
    }
    return best;
  }

  private readEvents(): void {
    const h = this.header, ring = this.ring;
    if (h && ring) {
      let head = Atomics.load(h, 0);
      const tail = Atomics.load(h, 1);
      while (head !== tail) {
        this.event(ring, head * REC);
        head = (head + 1) & (RING - 1);
      }
      Atomics.store(h, 0, head);
    }
    for (let i = 0; i < this.pendingCount; i++) this.event(this.pending, i * REC);
    this.pendingCount = 0;
  }

  process(_inputs: Float32Array[][], outputs: Float32Array[][]): boolean {
    this.readEvents();
    const out = outputs[0];
    const L = this.L, R = this.R;
    const n = out[0].length;
    L.fill(0);
    R.fill(0);
    for (let i = 0; i < this.pwm.length; i++) if (this.pwm[i].active) this.pwm[i].render(L, R, n);
    for (let i = 0; i < this.ks.length; i++) if (this.ks[i].active) this.ks[i].render(L, R, n);
    for (let i = 0; i < this.noise.length; i++) if (this.noise[i].active) this.noise[i].render(L, R, n);
    if (this.fade < 1) this.fade = Math.min(1, this.fade + this.fadeRate * n * INV_SR);
    for (let i = 0; i < this.beds.length; i++) this.bed(this.beds[i], L, R, n);
    this.time += n * INV_SR;
    const oL = out[0], oR = out.length > 1 ? out[1] : out[0];
    for (let i = 0; i < n; i++) {
      // gentle soft clip (the compressor after the worklet does the real limiting)
      let l = L[i], r = R[i];
      l = l > 0.7 ? 0.7 + (l - 0.7) / (1 + (l - 0.7) * 3) : l < -0.7 ? -0.7 + (l + 0.7) / (1 - (l + 0.7) * 3) : l;
      r = r > 0.7 ? 0.7 + (r - 0.7) / (1 + (r - 0.7) * 3) : r < -0.7 ? -0.7 + (r + 0.7) / (1 - (r + 0.7) * 3) : r;
      oL[i] = l;
      if (oR !== oL) oR[i] = r;
    }
    return true;
  }

  // --------------------------------------------------------------------------------------- beds
  private bed(b: Bed, L: Float32Array, R: Float32Array, n: number): void {
    b.gain += (b.target - b.gain) * 0.04;
    b.p1s += (b.p1 - b.p1s) * 0.03;
    if (b.gain < 1e-4 && b.target < 1e-4) {
      b.gain = 0;
      return;
    }
    b.cl += (panL(b.pan) - b.cl) * 0.05;
    b.cr += (panR(b.pan) - b.cr) * 0.05;
    const gl = b.cl * b.gain, gr = b.cr * b.gain;
    const t0 = b.t;
    b.t += n * INV_SR;
    switch (b.kind) {
      case BED_WATERFALL:
      case BED_TORRENT: {
        // rushing water: pink-ish noise (two one-pole bands), slow surges; the torrent is heavier
        const heavy = b.kind === BED_TORRENT;
        const surge = 0.75 + 0.35 * drift(t0, 0.9, 2.3, 5.1);
        const ka = heavy ? 0.06 : 0.12, kb = heavy ? 0.012 : 0.03;
        let a = b.a, c = b.c;
        for (let i = 0; i < n; i++) {
          const x = white();
          a += (x - a) * ka;
          c += (x - c) * kb;
          const y = (a * 0.9 + c * (heavy ? 2.6 : 1.6) + x * 0.05) * surge;
          L[i] += y * gl;
          R[i] += y * gr;
        }
        b.a = a;
        b.c = c;
        break;
      }
      case BED_SEA: {
        // waves: lowpassed noise whose level and brightness swell slowly
        const sw = Math.sin(t0 * 0.75) * 0.5 + 0.5;
        const swell = 0.25 + 0.9 * sw * sw;
        const k = 0.015 + 0.05 * sw;
        let a = b.a, c = b.c;
        for (let i = 0; i < n; i++) {
          const x = white();
          a += (x - a) * k;
          c += (a - c) * k;
          const y = (c * 3.2 + (x - a) * 0.025 * sw) * swell;
          L[i] += y * gl;
          R[i] += y * gr;
        }
        b.a = a;
        b.c = c;
        break;
      }
      case BED_RAIN: {
        // a soft hiss plus a patter of ticks (the pitched drops are separate pluck notes)
        let a = b.a, c = b.c;
        const pc = (300 + 900 * b.p1s) * INV_SR;
        for (let i = 0; i < n; i++) {
          const x = white();
          a += (x - a) * 0.35;
          c *= 0.5;
          if (white() * 0.5 + 0.5 < pc) c += white();
          const y = (x - a) * 0.35 + c * 0.25;
          L[i] += y * gl;
          R[i] += y * gr;
        }
        b.a = a;
        b.c = c;
        break;
      }
      case BED_WIND: {
        // gusts: bandpassed noise whose centre and level wander (state-variable filter per block)
        const gust = drift(t0, 0.6 + b.p1s, 1.7, 3.9);
        const fc = 220 + 650 * gust;
        const g = Math.tan(Math.PI * fc * INV_SR), k = 1.6;
        const a1 = 1 / (1 + g * (g + k)), a2 = g * a1, a3 = g * a2;
        let ic1 = b.a, ic2 = b.c;
        const lvl = (0.35 + 0.8 * gust) * 1.6;
        for (let i = 0; i < n; i++) {
          const x = white();
          const v3 = x - ic2;
          const v1 = a1 * ic1 + a2 * v3;
          const v2 = ic2 + a2 * ic1 + a3 * v3;
          ic1 = 2 * v1 - ic1;
          ic2 = 2 * v2 - ic2;
          const y = v1 * lvl;
          L[i] += y * gl;
          R[i] += y * gr;
        }
        b.a = ic1;
        b.c = ic2;
        break;
      }
      case BED_LAVA: {
        // a deep rumble and slow bubbles: sine chirps that rise as they burst
        let a = b.a, c = b.c;
        const rate = (1.2 + 3 * b.p1s) * INV_SR;
        for (let i = 0; i < n; i++) {
          const x = white();
          a = a * 0.995 + x * 0.06;
          c += (a - c) * 0.02;
          let y = c * 1.4;
          if (white() * 0.5 + 0.5 < rate) {
            for (let s = 0; s < 4; s++) {
              if (b.ba[s] < 0.01) {
                b.ba[s] = 0.5 + 0.5 * (white() * 0.5 + 0.5);
                b.bf[s] = 60 + 110 * (white() * 0.5 + 0.5);
                b.bph[s] = 0;
                break;
              }
            }
          }
          for (let s = 0; s < 4; s++) {
            const amp = b.ba[s];
            if (amp < 0.01) continue;
            b.bf[s] *= 1.00012;
            b.bph[s] += TWO_PI * b.bf[s] * INV_SR;
            y += Math.sin(b.bph[s]) * amp * 0.35;
            b.ba[s] = amp * 0.99965;
          }
          L[i] += y * gl;
          R[i] += y * gr;
        }
        b.a = a;
        b.c = c;
        break;
      }
      case BED_FIZZ: {
        // foam: a dense high crackle of tiny pops
        let a = b.a, c = b.c;
        const pc = (900 + 2600 * b.p1s) * INV_SR;
        for (let i = 0; i < n; i++) {
          c *= 0.4;
          if (white() * 0.5 + 0.5 < pc) c += white();
          a += (c - a) * 0.5;
          const y = (c - a) * 0.6;
          L[i] += y * gl;
          R[i] += y * gr;
        }
        b.a = a;
        b.c = c;
        break;
      }
      case BED_WAKE: {
        // water parting at the bow: lowpassed noise with a slosh
        const slosh = 0.6 + 0.4 * Math.sin(t0 * 9.4);
        let a = b.a;
        for (let i = 0; i < n; i++) {
          const x = white();
          a += (x - a) * 0.05;
          const y = a * 1.8 * slosh;
          L[i] += y * gl;
          R[i] += y * gr;
        }
        b.a = a;
        break;
      }
      case BED_MAGIC: {
        // a PWM hum on the tonic and its fifth (just 3:2), plus a shimmer of the tonic's harmonics; attract
        // glides up to the octave's brightness, repel down a just fourth (3:4)
        this.magicShift += ((b.p1 < 0 ? 0.75 : 1) - this.magicShift) * 0.02;
        const f0 = this.magicRoot * 2 * this.magicShift;
        const dt1 = f0 * INV_SR, dt2 = f0 * 1.5 * 1.0015 * INV_SR;
        const ph = b.ph, lp = b.lp;
        const bright = b.p1 < 0 ? 0.05 : 0.11;
        const wl = 0.3 + 0.18 * Math.sin(t0 * 1.7);
        for (let i = 0; i < n; i++) {
          let y = 0.5 * (pulse(ph[0], wl, dt1) + pulse(ph[1], 1 - wl, dt2));
          ph[0] += dt1;
          if (ph[0] >= 1) ph[0] -= 1;
          ph[1] += dt2;
          if (ph[1] >= 1) ph[1] -= 1;
          lp[0] += (y - lp[0]) * bright;
          lp[1] += (lp[0] - lp[1]) * bright;
          y = lp[1] * 0.8;
          L[i] += y * gl;
          R[i] += y * gr;
        }
        // shimmer: harmonics 3..8 of the root (the overtone series: pure, beatless against the hum),
        // each fading in and out on its own; the natural seventh (7:4) is the magic's colour
        for (let h = 3; h <= 8; h++) {
          const k = h + 2;
          const amp = ((h === 7 ? 0.09 : 0.06) / h) * (0.5 + 0.5 * Math.sin(t0 * (0.9 + h * 0.37) + h));
          let p = ph[k];
          const inc = TWO_PI * this.magicRoot * this.magicShift * h * INV_SR;
          for (let i = 0; i < n; i++) {
            const y = Math.sin(p) * amp;
            L[i] += y * gl;
            R[i] += y * gr;
            p += inc;
          }
          ph[k] = p % TWO_PI;
        }
        break;
      }
      case BED_GUM: {
        // A rubbery stick-slip creak. Stretching rubber doesn't hum: it grips, slips, grips, and each slip
        // is a click that rings the material briefly. So: sparse irregular clicks, only while the gum is
        // being pulled (the stretch is changing, not merely stretched), each exciting two damped
        // resonators (a soft body). Harder pulling gives denser, slightly higher clicks.
        const st = b.p1s < 0 ? 0 : b.p1s > 1 ? 1 : b.p1s;
        const blockT = n * INV_SR;
        const pull = Math.abs(b.p1s - b.a) / blockT; // stretch per second
        b.a = b.p1s;
        const act = Math.min(Math.max(pull * 3 - 0.15, 0), 1); // slow drips stay quiet
        b.e += (act - b.e) * (act > b.e ? 0.3 : 0.08);
        const activity = b.e;
        const lp = b.lp;
        const f1 = 230 + 260 * st, f2 = f1 * 2.73;
        const w1 = TWO_PI * f1 * INV_SR, w2 = TWO_PI * f2 * INV_SR;
        const r1 = Math.exp(-Math.PI * 70 * INV_SR), r2 = Math.exp(-Math.PI * 160 * INV_SR);
        const c1 = 2 * r1 * Math.cos(w1), d1 = r1 * r1, c2 = 2 * r2 * Math.cos(w2), d2 = r2 * r2;
        const s1 = Math.sin(w1), s2 = Math.sin(w2);
        for (let i = 0; i < n; i++) {
          let x = 0;
          if (activity > 0.04) {
            b.f -= INV_SR;
            if (b.f <= 0) {
              x = (0.55 + 0.45 * (white() * 0.5 + 0.5)) * Math.min(1, activity * 1.5);
              b.f = (0.4 + 1.2 * (white() * 0.5 + 0.5)) / (7 + 38 * activity);
            }
          }
          const y1 = c1 * lp[0] - d1 * lp[1] + x * s1;
          lp[1] = lp[0];
          lp[0] = y1;
          const y2 = c2 * lp[2] - d2 * lp[3] + x * s2;
          lp[3] = lp[2];
          lp[2] = y2;
          const y = (y1 * 0.9 + y2 * 0.35) * 2.2;
          L[i] += y * gl;
          R[i] += y * gr;
        }
        break;
      }
      case BED_PAD: {
        // two layers of a just triad (PWM, soft lowpass, slow width LFOs), crossfading on key changes
        const ph = b.ph, lp = b.lp;
        const fade = this.fade, layer = this.layer;
        for (let l = 0; l < 2; l++) {
          const lg = l === layer ? fade : 1 - fade;
          if (lg < 1e-3) continue;
          for (let v = 0; v < 3; v++) {
            const j = l * 3 + v;
            const f = this.chord[j];
            const dt = f * INV_SR;
            const w = 0.5 + 0.32 * Math.sin(t0 * (0.21 + v * 0.07) + j);
            const kk = 1 - Math.exp(-TWO_PI * Math.min(f * 2.2, 1400) * INV_SR);
            const vg = lg * (v === 0 ? 0.5 : 0.36);
            let p = ph[j], y1 = lp[j], y2 = lp[j + 6];
            for (let i = 0; i < n; i++) {
              const s = pulse(p, w, dt);
              p += dt;
              if (p >= 1) p -= 1;
              y1 += (s - y1) * kk;
              y2 += (y1 - y2) * kk;
              const y = y2 * vg;
              L[i] += y * gl;
              R[i] += y * gr;
            }
            ph[j] = p;
            lp[j] = y1;
            lp[j + 6] = y2;
          }
        }
        break;
      }
    }
  }
}

registerProcessor('teacup-synth', SynthProcessor);
