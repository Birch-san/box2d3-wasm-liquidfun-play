// Keyboard, mouse and touch input, collected by DOM events into plain fields read by the game.

/** what a touch drag on the canvas does */
export const enum WandMode { Attract = 0, Repel = 1, Water = 2 }

export class Input {
  left = false;
  right = false;
  jumpHeld = false;
  /** set on key down, consumed by the first physics step */
  jumpQueued = false;
  useQueued = false;
  burstQueued = false;
  /**
   * conjure water at the pointer while held: F held on desktop, or a finger on the canvas in the wand's
   * water mode (a burst on the press, then a rate-limited stream: Game.conjureStream)
   */
  waterHeld = false;
  poundQueued = false;
  /** ground pound / dive held (S, down, or the touch button): keeps diving while swimming */
  poundHeld = false;
  resetQueued = false;
  statsToggle = false;
  debugToggle = false;
  muteToggle = false;
  mouseX = 0;
  mouseY = 0;
  mouseInside = false;
  attract = false;
  repel = false;
  shift = false;
  wheel = 0;
  touchMode = false;
  private touchLeft = false;
  private touchRight = false;
  /** what a finger dragged on the canvas does (touch has no right button or F key): the wand selector */
  touchWand: WandMode = WandMode.Attract;
  /**
   * input latency probes: the event timeStamp (performance.now() timeline) of the earliest press or
   * release not yet consumed by a physics step, -1 none: [0] any input, [1] touch input only;
   * [2] performance.now() of the latest touch event of any kind (see GpuGate.touch)
   */
  readonly stamps = new Float64Array(3);

  /** note an input event for the latency stats (per event, not per frame) */
  private mark(e: Event, touch: boolean): void {
    const now = performance.now();
    let t = e.timeStamp;
    // (very old browsers used epoch milliseconds)
    if (!(t > 0 && t <= now + 1 && now - t < 5000)) t = now;
    if (this.stamps[0] < 0 || t < this.stamps[0]) this.stamps[0] = t;
    if (touch && (this.stamps[1] < 0 || t < this.stamps[1])) this.stamps[1] = t;
    if (touch) this.stamps[2] = now;
  }

  constructor(canvas: HTMLCanvasElement) {
    this.stamps.fill(-1);
    // any touch anywhere (the top bar, dialogs too): see GpuGate.touch
    const touched = (): void => { this.stamps[2] = performance.now(); };
    for (const type of ['touchstart', 'touchmove', 'touchend', 'touchcancel']) {
      addEventListener(type, touched, { capture: true, passive: true });
    }
    addEventListener('keydown', (e) => this.key(e, true));
    addEventListener('keyup', (e) => this.key(e, false));
    addEventListener('blur', () => {
      this.left = this.right = this.jumpHeld = this.attract = this.repel = this.shift = this.waterHeld = this.poundHeld = false;
    });
    canvas.addEventListener('pointermove', (e) => {
      if (e.pointerType === 'touch') return;
      this.mouseX = e.offsetX;
      this.mouseY = e.offsetY;
      this.mouseInside = true;
    });
    canvas.addEventListener('pointerleave', (e) => {
      if (e.pointerType !== 'touch') this.mouseInside = false;
    });
    canvas.addEventListener('pointerdown', (e) => {
      this.mark(e, e.pointerType === 'touch');
      if (e.pointerType === 'touch') {
        this.touchMode = true;
        this.mouseX = e.offsetX;
        this.mouseY = e.offsetY;
        this.mouseInside = true;
        if (this.touchWand === WandMode.Water) {
          this.burstQueued = true;
          this.waterHeld = true;
        } else if (this.touchWand === WandMode.Repel) this.repel = true;
        else this.attract = true;
        canvas.setPointerCapture(e.pointerId);
        return;
      }
      this.mouseX = e.offsetX;
      this.mouseY = e.offsetY;
      this.mouseInside = true;
      if (e.button === 0) {
        if (e.shiftKey) this.repel = true;
        else this.attract = true;
      } else if (e.button === 2) {
        this.repel = true;
      }
      canvas.setPointerCapture(e.pointerId);
    });
    canvas.addEventListener('pointermove', (e) => {
      if (e.pointerType === 'touch') this.stamps[2] = performance.now();
      if (e.pointerType === 'touch' && (this.attract || this.repel || this.waterHeld)) {
        this.mouseX = e.offsetX;
        this.mouseY = e.offsetY;
      }
    });
    const up = (e: PointerEvent) => {
      this.mark(e, e.pointerType === 'touch');
      if (e.pointerType === 'touch') {
        this.attract = false;
        this.repel = false;
        this.waterHeld = false;
        return;
      }
      if (e.button === 0) {
        this.attract = false;
        this.repel = false;
      } else if (e.button === 2) {
        this.repel = false;
      }
    };
    canvas.addEventListener('pointerup', up);
    canvas.addEventListener('pointercancel', up);
    canvas.addEventListener('contextmenu', (e) => e.preventDefault());
    canvas.addEventListener('wheel', (e) => {
      this.wheel += Math.sign(e.deltaY);
      e.preventDefault();
    }, { passive: false });
  }

  private key(e: KeyboardEvent, down: boolean): void {
    if (e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement) return;
    this.shift = e.shiftKey;
    switch (e.code) {
      case 'KeyA':
      case 'ArrowLeft':
        this.left = down;
        break;
      case 'KeyD':
      case 'ArrowRight':
        this.right = down;
        break;
      case 'Space':
      case 'KeyW':
      case 'ArrowUp':
        if (down && !e.repeat) this.jumpQueued = true;
        this.jumpHeld = down;
        e.preventDefault();
        break;
      case 'KeyS':
      case 'ArrowDown':
        if (down && !e.repeat) this.poundQueued = true;
        this.poundHeld = down;
        e.preventDefault();
        break;
      case 'KeyE':
        if (down && !e.repeat) this.useQueued = true;
        break;
      case 'KeyF':
        // a tap: one splash; held: a stream at the pointer
        if (down && !e.repeat) this.burstQueued = true;
        this.waterHeld = down;
        break;
      case 'KeyR':
        if (down && !e.repeat) this.resetQueued = true;
        break;
      case 'KeyM':
        if (down && !e.repeat) this.muteToggle = true;
        break;
      case 'KeyG':
        if (down && !e.repeat) this.debugToggle = true;
        break;
      case 'Backquote':
      case 'KeyH':
        if (down && !e.repeat) this.statsToggle = true;
        break;
      default:
        return;
    }
    if (!e.repeat) this.mark(e, false);
  }

  /** on-screen touch buttons; `wand` holds the three mode segments (attract, repel, water) */
  bindTouchButtons(
    left: HTMLElement, right: HTMLElement, jump: HTMLElement, pound: HTMLElement, use: HTMLElement,
    wand: HTMLElement[], prompt: HTMLElement,
  ): void {
    const hold = (el: HTMLElement, on: (v: boolean) => void) => {
      el.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        this.mark(e, e.pointerType === 'touch');
        el.setPointerCapture(e.pointerId);
        on(true);
      });
      el.addEventListener('pointerup', (e) => { this.mark(e, e.pointerType === 'touch'); on(false); });
      el.addEventListener('pointercancel', () => { this.stamps[2] = performance.now(); on(false); });
    };
    hold(left, (v) => { this.touchLeft = v; });
    hold(right, (v) => { this.touchRight = v; });
    hold(jump, (v) => { if (v) this.jumpQueued = true; this.jumpHeld = v; });
    hold(pound, (v) => { if (v) this.poundQueued = true; this.poundHeld = v; });
    hold(use, (v) => { if (v) this.useQueued = true; });
    // clicking or tapping the context prompt ("E / ✋ untie the boat") does what E does
    prompt.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      this.mark(e, e.pointerType === 'touch');
      this.useQueued = true;
    });
    // the wand's touch mode (DOM work only on the tap, not per frame)
    for (let i = 0; i < wand.length; i++) {
      wand[i].addEventListener('pointerdown', (e) => {
        e.preventDefault();
        this.touchWand = i as WandMode;
        for (let k = 0; k < wand.length; k++) {
          wand[k].classList.toggle('on', k === i);
          wand[k].setAttribute('aria-pressed', k === i ? 'true' : 'false');
        }
      });
    }
  }

  get throttle(): number {
    return ((this.right || this.touchRight) ? 1 : 0) - ((this.left || this.touchLeft) ? 1 : 0);
  }

  get magicMode(): number {
    if (!this.mouseInside) return 0;
    if (this.repel || (this.attract && this.shift)) return -1;
    return this.attract ? 1 : 0;
  }
}
