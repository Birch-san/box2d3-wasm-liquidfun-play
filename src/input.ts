// Keyboard, mouse and touch input, collected by DOM events into plain fields read by the game.

export class Input {
  left = false;
  right = false;
  jumpHeld = false;
  /** set on key down, consumed by the first physics step */
  jumpQueued = false;
  useQueued = false;
  burstQueued = false;
  poundQueued = false;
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
  /** touch drags repel instead of attract (toggled by the wand button: touch has no right button) */
  private touchRepel = false;

  constructor(canvas: HTMLCanvasElement) {
    addEventListener('keydown', (e) => this.key(e, true));
    addEventListener('keyup', (e) => this.key(e, false));
    addEventListener('blur', () => {
      this.left = this.right = this.jumpHeld = this.attract = this.repel = this.shift = false;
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
      if (e.pointerType === 'touch') {
        this.touchMode = true;
        this.mouseX = e.offsetX;
        this.mouseY = e.offsetY;
        this.mouseInside = true;
        if (this.touchRepel) this.repel = true;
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
      if (e.pointerType === 'touch' && (this.attract || this.repel)) {
        this.mouseX = e.offsetX;
        this.mouseY = e.offsetY;
      }
    });
    const up = (e: PointerEvent) => {
      if (e.pointerType === 'touch') {
        this.attract = false;
        this.repel = false;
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
        e.preventDefault();
        break;
      case 'KeyE':
        if (down && !e.repeat) this.useQueued = true;
        break;
      case 'KeyF':
        if (down && !e.repeat) this.burstQueued = true;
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
  }

  /** on-screen touch buttons */
  bindTouchButtons(
    left: HTMLElement, right: HTMLElement, jump: HTMLElement, magic: HTMLElement, pound: HTMLElement, use: HTMLElement,
    wand: HTMLElement, prompt: HTMLElement,
  ): void {
    const hold = (el: HTMLElement, on: (v: boolean) => void) => {
      el.addEventListener('pointerdown', (e) => { e.preventDefault(); el.setPointerCapture(e.pointerId); on(true); });
      el.addEventListener('pointerup', () => on(false));
      el.addEventListener('pointercancel', () => on(false));
    };
    hold(left, (v) => { this.touchLeft = v; });
    hold(right, (v) => { this.touchRight = v; });
    hold(jump, (v) => { if (v) this.jumpQueued = true; this.jumpHeld = v; });
    hold(magic, (v) => { if (v) this.burstQueued = true; });
    hold(pound, (v) => { if (v) this.poundQueued = true; });
    hold(use, (v) => { if (v) this.useQueued = true; });
    // clicking or tapping the context prompt ("E / ✋ untie the boat") does what E does
    prompt.addEventListener('pointerdown', (e) => { e.preventDefault(); e.stopPropagation(); this.useQueued = true; });
    // the wand's touch mode: attract <-> repel (DOM work only on the tap, not per frame)
    wand.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      this.touchRepel = !this.touchRepel;
      wand.textContent = this.touchRepel ? '💨' : '🧲';
      wand.title = this.touchRepel ? 'Wand: repel (tap for attract)' : 'Wand: attract (tap for repel)';
      wand.classList.toggle('repel', this.touchRepel);
    });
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
