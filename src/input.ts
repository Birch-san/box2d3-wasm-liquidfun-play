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
        this.attract = true;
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
      if (e.pointerType === 'touch' && this.attract) {
        this.mouseX = e.offsetX;
        this.mouseY = e.offsetY;
      }
    });
    const up = (e: PointerEvent) => {
      if (e.pointerType === 'touch') {
        this.attract = false;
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
    blockPageZoom();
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
  bindTouchButtons(left: HTMLElement, right: HTMLElement, jump: HTMLElement, magic: HTMLElement, pound: HTMLElement): void {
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

/**
 * iOS Safari ignores `user-scalable=no`, so a double-tap or pinch zooms the page, and it restores
 * that zoom on reload. Block the gestures, and undo a zoom that is already in effect.
 */
function blockPageZoom(): void {
  const stop = (e: Event): void => { e.preventDefault(); };
  const opts = { passive: false } as const;
  // WebKit-only pinch events
  document.addEventListener('gesturestart', stop, opts);
  document.addEventListener('gesturechange', stop, opts);
  document.addEventListener('gestureend', stop, opts);
  document.addEventListener('dblclick', stop, opts);
  // a second finger anywhere outside the canvas would otherwise start a pinch
  document.addEventListener('touchmove', (e) => { if (e.touches.length > 1) e.preventDefault(); }, opts);

  const viewport = document.querySelector<HTMLMetaElement>('meta[name="viewport"]');
  const vv = window.visualViewport;
  if (!viewport || !vv) return;
  const base = viewport.content;
  let pending = false;
  const reset = (): void => {
    if (vv.scale <= 1.01 || pending) return;
    pending = true;
    // re-applying the viewport with a pinned scale makes Safari snap back to 1
    viewport.content = 'width=device-width, initial-scale=1, minimum-scale=1, maximum-scale=1, user-scalable=no';
    setTimeout(() => { viewport.content = base; pending = false; }, 300);
  };
  vv.addEventListener('resize', reset);
  window.addEventListener('pageshow', reset);
  reset();
}
