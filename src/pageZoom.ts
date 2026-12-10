/**
 * iOS Safari ignores `user-scalable=no`, so a double-tap or pinch zooms the page, and it restores
 * that zoom on reload. Block the gestures, and undo a zoom that is already in effect.
 */
export function blockPageZoom(): void {
  const stop = (e: Event): void => { e.preventDefault(); };
  const opts = { passive: false } as const;
  // WebKit-only pinch events
  document.addEventListener('gesturestart', stop, opts);
  document.addEventListener('gesturechange', stop, opts);
  document.addEventListener('gestureend', stop, opts);
  document.addEventListener('dblclick', stop, opts);
  // Safari's double-tap zoom is only cancelled by refusing the second tap's touchend
  let lastTouchEnd = 0;
  document.addEventListener('touchend', (e) => {
    const now = e.timeStamp;
    if (now - lastTouchEnd < 400) e.preventDefault();
    lastTouchEnd = now;
  }, opts);
  document.addEventListener('touchstart', (e) => { if (e.touches.length > 1) e.preventDefault(); }, opts);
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
