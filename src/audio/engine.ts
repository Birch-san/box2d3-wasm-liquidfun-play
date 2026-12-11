// The audio engine on the main thread: the AudioContext (created and resumed inside the first user
// gesture, which iOS requires), the synth worklet, master volume / mute and a gentle compressor, and the
// event channel to the worklet.
//
// Event channel (protocol.ts): callers fill `ev` (a Float32Array of one record) and call send().
// - cross-origin isolated: a SharedArrayBuffer ring of records with Atomics head / tail; a send is a
//   typed array copy and two atomic operations, no allocation;
// - otherwise: records are batched into one of a few preallocated ArrayBuffers that is transferred to
//   the worklet at most every 40 ms and handed back after reading (no buffer is ever allocated; the
//   message events themselves are the only garbage, a few per second). The limit is a rate, not a
//   delay: a batch goes out at the end of the frame that filled it when the last one went 40 ms or
//   more ago, so a lone sound (a jump after a quiet moment) is not held back.
import { EV_PANIC, HEADER_INTS, REC, RING } from './protocol';
import workletUrl from './worklet.ts?worker&url';

const BATCH = 64;
const POOL = 4;

type AnyAudioContext = typeof AudioContext;

const GESTURES = ['pointerdown', 'pointerup', 'touchstart', 'touchend', 'mousedown', 'keydown', 'click'];

/**
 * iOS plays Web Audio in the "ambient" audio session category, which the ring/silent switch mutes:
 * the tab shows its speaker icon (the context runs) but nothing is heard. A game the player has
 * switched the sound on for should play like a video does:
 * - Safari 16.4+: the Audio Session API, navigator.audioSession.type = 'playback'.
 * - older iOS: playing any HTML media element switches the page's session to playback; a silent
 *   looping <audio> started inside the gesture does it (the long-standing "unmute" workaround).
 * Either way, other apps' audio (music) pauses while the game plays, as with a video.
 */
let silentLoop: HTMLAudioElement | null = null;
function setSessionType(type: 'playback' | 'ambient'): void {
  const nav = navigator as Navigator & { audioSession?: { type: string } };
  if (!nav.audioSession) return;
  try {
    nav.audioSession.type = type;
  } catch {
    // ignore
  }
}
function playbackSession(): void {
  const nav = navigator as Navigator & { audioSession?: { type: string } };
  if (nav.audioSession) {
    try {
      nav.audioSession.type = 'playback';
    } catch {
      // ignore
    }
    return;
  }
  if (silentLoop || !/iPhone|iPad|iPod/.test(navigator.userAgent)) return;
  // 0.1 s of 8 kHz silence as a WAV data URL
  const samples = 800;
  const bytes = new Uint8Array(44 + samples);
  const v = new DataView(bytes.buffer);
  const tag = (o: number, s: string) => { for (let i = 0; i < 4; i++) bytes[o + i] = s.charCodeAt(i); };
  tag(0, 'RIFF'); v.setUint32(4, 36 + samples, true); tag(8, 'WAVE'); tag(12, 'fmt ');
  v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true); v.setUint32(24, 8000, true);
  v.setUint32(28, 8000, true); v.setUint16(32, 1, true); v.setUint16(34, 8, true); tag(36, 'data');
  v.setUint32(40, samples, true);
  bytes.fill(128, 44); // 8-bit unsigned silence
  let s = '';
  for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
  silentLoop = document.createElement('audio');
  silentLoop.setAttribute('x-webkit-airplay', 'deny');
  silentLoop.preload = 'auto';
  silentLoop.loop = true;
  silentLoop.src = 'data:audio/wav;base64,' + btoa(s);
  void silentLoop.play().catch(() => {});
}

function newContext(): AudioContext | null {
  const w = window as unknown as { AudioContext?: AnyAudioContext; webkitAudioContext?: AnyAudioContext };
  const Ctor = w.AudioContext ?? w.webkitAudioContext;
  if (!Ctor) return null;
  playbackSession();
  const ctx = new Ctor({ latencyHint: 'interactive' });
  // iOS: a silent one-sample buffer played inside the gesture unlocks output
  const b = ctx.createBuffer(1, 1, ctx.sampleRate);
  const src = ctx.createBufferSource();
  src.buffer = b;
  src.connect(ctx.destination);
  src.start(0);
  return ctx;
}

// A gesture while the game is still loading (before the engine exists) already creates the context,
// inside that gesture: the engine adopts it.
let early: AudioContext | null = null;
function earlyUnlock(): void {
  if (!early) {
    try {
      early = newContext();
    } catch {
      early = null;
    }
  }
  for (const type of GESTURES) removeEventListener(type, earlyUnlock, { capture: true });
}
for (const type of GESTURES) addEventListener(type, earlyUnlock, { capture: true, passive: true });

export class AudioEngine {
  ctx: AudioContext | null = null;
  private node: AudioWorkletNode | null = null;
  private master: GainNode | null = null;
  /** the synth is loaded and the context runs: sounds may be sent */
  live = false;
  /** why there is no sound (shown in the settings), '' when fine */
  status = 'tap or press a key to start the sound';
  /** one event record: fill it, then send() */
  readonly ev = new Float32Array(REC);
  private header: Int32Array | null = null;
  private ring: Float32Array | null = null;
  private readonly pool: ArrayBuffer[] = [];
  private batch: Float32Array | null = null;
  private batchCount = 0;
  /** seconds since the last batch was posted */
  private sinceFlush = 1.5;
  /** events dropped because the channel was full (stats) */
  dropped = 0;
  sent = 0;
  private hidden = false;
  private readonly unlockBound: () => void;
  private loading = false;

  constructor(public muted: boolean, public volume: number) {
    this.unlockBound = () => this.unlock();
    for (const type of GESTURES) removeEventListener(type, earlyUnlock, { capture: true });
    for (const type of GESTURES) addEventListener(type, this.unlockBound, { capture: true, passive: true });
    if (early) {
      // a gesture during loading made the context: adopt it and load the synth
      this.ctx = early;
      early = null;
      this.ctx.addEventListener('statechange', () => this.onState());
      if (this.muted) void this.ctx.suspend().catch(() => {});
      void this.load();
    }
    document.addEventListener('visibilitychange', () => {
      this.hidden = document.visibilityState === 'hidden';
      this.applyRunning();
    });
  }

  get shared(): boolean {
    return this.header !== null;
  }

  /** inside a user gesture: create / resume the context (iOS only allows it here) */
  private unlock(): void {
    if (!this.ctx) {
      try {
        this.ctx = newContext();
      } catch (e) {
        this.status = 'could not create an AudioContext: ' + String(e);
        this.removeListeners();
        return;
      }
      if (!this.ctx) {
        this.status = 'Web Audio is not available in this browser';
        this.removeListeners();
        return;
      }
      this.ctx.addEventListener('statechange', () => this.onState());
    }
    if (!this.muted && !this.hidden && this.ctx.state !== 'running') void this.ctx.resume().catch(() => {});
    if (!this.node && !this.loading) void this.load();
    this.onState();
  }

  private removeListeners(): void {
    for (const type of GESTURES) removeEventListener(type, this.unlockBound, { capture: true });
  }

  private onState(): void {
    const ok = !!this.ctx && this.ctx.state === 'running' && !!this.node;
    if (ok && !this.live) {
      this.live = true;
      this.status = '';
    } else if (!ok) {
      this.live = false;
    }
    // keep listening for gestures until the context really runs (iOS may need a second tap)
    if (this.ctx && this.ctx.state === 'running' && this.node) this.removeListeners();
    else if (this.ctx) {
      for (const type of ['pointerdown', 'touchend', 'keydown', 'click']) {
        addEventListener(type, this.unlockBound, { capture: true, passive: true });
      }
    }
  }

  private async load(): Promise<void> {
    const ctx = this.ctx!;
    this.loading = true;
    try {
      if (!ctx.audioWorklet) throw new Error('AudioWorklet is not supported');
      await ctx.audioWorklet.addModule(workletUrl);
      let shared: SharedArrayBuffer | undefined;
      if (globalThis.crossOriginIsolated && typeof SharedArrayBuffer !== 'undefined') {
        shared = new SharedArrayBuffer(HEADER_INTS * 4 + REC * RING * 4);
        this.header = new Int32Array(shared, 0, HEADER_INTS);
        this.ring = new Float32Array(shared, HEADER_INTS * 4, REC * RING);
      } else {
        for (let i = 0; i < POOL; i++) this.pool.push(new ArrayBuffer(4 * (1 + BATCH * REC)));
      }
      const node = new AudioWorkletNode(ctx, 'teacup-synth', {
        numberOfInputs: 0, numberOfOutputs: 1, outputChannelCount: [2], processorOptions: { shared },
      });
      // buffers come back from the worklet after it has read them
      node.port.onmessage = (e: MessageEvent) => {
        if (e.data instanceof ArrayBuffer) this.pool.push(e.data);
      };
      const master = ctx.createGain();
      master.gain.value = this.muted ? 0 : this.volume;
      const comp = ctx.createDynamicsCompressor();
      comp.threshold.value = -12;
      comp.knee.value = 10;
      comp.ratio.value = 6;
      comp.attack.value = 0.004;
      comp.release.value = 0.2;
      node.connect(master);
      master.connect(comp);
      comp.connect(ctx.destination);
      this.node = node;
      this.master = master;
    } catch (e) {
      this.status = 'sound unavailable: ' + (e instanceof Error ? e.message : String(e));
      console.warn('audio', e);
    }
    this.loading = false;
    this.onState();
  }

  setMuted(m: boolean): void {
    this.muted = m;
    this.applyGain();
    this.applyRunning();
  }

  setVolume(v: number): void {
    this.volume = v;
    this.applyGain();
  }

  private applyGain(): void {
    if (this.master && this.ctx) this.master.gain.setTargetAtTime(this.muted ? 0 : this.volume, this.ctx.currentTime, 0.03);
  }

  /** muted or hidden: suspend the context (no audio thread work at all); else resume */
  private applyRunning(): void {
    const ctx = this.ctx;
    if (!ctx) return;
    if (this.muted || this.hidden) {
      this.live = false;
      if (ctx.state === 'running') void ctx.suspend().catch(() => {});
      // muted: give the audio session back (other apps' music may play again)
      if (this.muted) setSessionType('ambient');
      silentLoop?.pause();
    } else if (ctx.state !== 'running') {
      // stale beds and voices from before the suspension: start clean
      this.ev.fill(0);
      this.ev[0] = EV_PANIC;
      this.push();
      setSessionType('playback');
      if (silentLoop) void silentLoop.play().catch(() => {});
      void ctx.resume().catch(() => {});
    }
  }

  /** send the record in `ev` (dropped silently when the synth is not running) */
  send(): void {
    if (!this.live) return;
    this.push();
  }

  private push(): void {
    const h = this.header;
    if (h) {
      const tail = Atomics.load(h, 1);
      const next = (tail + 1) & (RING - 1);
      if (next === Atomics.load(h, 0)) {
        this.dropped++;
        return;
      }
      this.ring!.set(this.ev, tail * REC);
      Atomics.store(h, 1, next);
      this.sent++;
      return;
    }
    if (!this.node) return;
    if (!this.batch) {
      const buf = this.pool.pop();
      if (!buf) {
        this.dropped++;
        return;
      }
      this.batch = new Float32Array(buf);
      this.batchCount = 0;
    }
    if (this.batchCount >= BATCH) {
      this.dropped++;
      return;
    }
    this.batch.set(this.ev, 1 + this.batchCount * REC);
    this.batchCount++;
    this.sent++;
  }

  /** end of each frame: the fallback channel posts its batch (at most every 40 ms) */
  frame(dt: number): void {
    this.sinceFlush += dt;
    if (!this.batch || this.batchCount === 0 || !this.node) return;
    if (this.sinceFlush < 0.04) return;
    this.sinceFlush = 0;
    this.batch[0] = this.batchCount;
    const buf = this.batch.buffer as ArrayBuffer;
    this.batch = null;
    this.batchCount = 0;
    this.node.port.postMessage(buf, [buf]);
  }
}
