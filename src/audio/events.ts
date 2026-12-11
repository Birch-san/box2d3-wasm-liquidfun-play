// Sound events raised by the simulation (jelly hops, rope snaps, meteor impacts...). The simulation
// modules only push records here (no audio code in them, nothing allocated); the sound director drains
// the queue once per frame and turns the events into notes (src/audio/director.ts).

export const enum Sfx {
  Pound = 0,
  SplashIn,
  SplashOut,
  Springboard,
  DamOpen,
  DamClose,
  JellyHop,
  JellySquish,
  RopeSnap,
  Untie,
  MeteorSpawn,
  MeteorImpact,
  MeteorSink,
  Steam,
  Singe,
  KazeInhale,
  KazeBlow,
  MomijiSnore,
  MomijiInhale,
  MomijiHold,
  MomijiSneeze,
  Apple,
  Chestnut,
  Leaves,
  Drip,
  Splash,
  TrampolineLand,
  TrampolineBounce,
  FoamPop,
  BubblePop,
  MudSplat,
  Burst,
  /** a landing (strength: impact speed / 15) */
  Land,
  /** a jawbreaker bounces (extra: its index) or is shot out of the machine (extra: -1) */
  Jawbreaker,
  /** a gum blob thrown at the ledge, or landing */
  GumSplat,
  /** stretched gum strings snapping (strength: how many) */
  GumSnap,
  // the materials showcase (src/audio/materialSounds.ts)
  /** the frost peak's wind gust starting (strength: how hard) */
  Gust,
  /** gravel on the move: a scree slide (strength: how much) */
  Scree,
  /** the wand packed a snowball, or a snowball burst on impact (extra: 1) */
  Snowball,
  /** liquid gold hissing into the quench basin (strength: how much) */
  Quench,
  /** steam condensing into a drip under the cold dome */
  Condense,
  /** a methane bubble breaking the bog's surface */
  BogBubble,
  /** methane catching fire (strength: how much burnt this frame) */
  Ignite,
  /** the torch lit (extra 1) or put out (extra 0) */
  Torch,
  /** mercury blobs merging or splitting (strength) */
  Mercury,
  /** a bounce off rubber (strength: impact speed / 10; extra: rubber toy index) */
  Boing,
  /** thick paint splatting (strength); extra: the colour index picked (a pick: extra >= 10) */
  PaintSplat,
  /** the spring net twanging (strength: stretch) */
  Twang,
  /** a planet's apparatus reset (refill) */
  Refill,
  /** the rope bridge creaks (strength: its strain, extra: the joint) */
  BridgeCreak,
  /** the gravity train: rushing through the tunnel planet's core (strength: speed / 15) */
  TrainWhoosh,
  /** a foam cube lands (strength: impact speed / 10) */
  CubeThud,
  /** deep water: a low gulp when she dives below 4 m in the well (strength: depth / 12) */
  DeepGulp,
  Count,
}

const CAP = 64;

export class SoundEvents {
  /** arguments of push(): x, y, strength (0..1, more for big events), extra (a tag or a variant) */
  readonly a = new Float64Array(4);
  readonly buf = new Float64Array(CAP * 5);
  count = 0;

  push(id: Sfx): void {
    if (this.count >= CAP) return;
    const o = this.count * 5, a = this.a;
    this.buf[o] = id;
    this.buf[o + 1] = a[0];
    this.buf[o + 2] = a[1];
    this.buf[o + 3] = a[2];
    this.buf[o + 4] = a[3];
    a[3] = 0;
    this.count++;
  }
}

/** the one queue (module state: the simulation pushes, the director drains) */
export const sfx = new SoundEvents();
