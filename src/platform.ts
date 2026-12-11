/**
 * iPhone, iPad and iPod (iPadOS Safari reports a Mac user agent, but a Mac has no multi-touch screen).
 * On these the game avoids cross-origin isolation and worker threads entirely: Safari there has hung
 * the whole site (every page of it, even static ones, until Safari was restarted) after the threaded
 * build ran, and a phone gains little from the threads anyway.
 */
export function isAppleMobile(): boolean {
  if (/iPhone|iPad|iPod/.test(navigator.userAgent)) return true;
  return /Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1;
}

/** `?coi=1`: the player asked for threads (cross-origin isolation) anyway, at their own risk */
export function isolationForced(): boolean {
  return new URLSearchParams(location.search).get('coi') === '1';
}

/** `?coi=0`: threading explicitly off (single threaded, no isolation), on any browser */
export function isolationRefused(): boolean {
  return new URLSearchParams(location.search).get('coi') === '0';
}

/** run single threaded, without isolation: `?coi=0`, or iPhone/iPad without `?coi=1` */
export function avoidThreads(): boolean {
  return isolationRefused() || (isAppleMobile() && !isolationForced());
}
