// Minimal DOM HUD: controls hint, stats (toggle), settings, warps, resets. Text updates at most 4x/s.
import type { Game } from './game';
import { loadSettings, reloadWith, saveSettings, type GpuGuard, type Quality } from './config';
import type { RollingStat } from './perf';
import { WARPS, type PlanetName } from './level/level';
import type { PlanetInfo } from './level/build';
import { isAppleMobile, isolationForced, isolationRefused } from './platform';

declare global {
  interface Performance {
    memory?: { usedJSHeapSize: number; totalJSHeapSize: number };
  }
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls: string, parent?: HTMLElement, text?: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text) e.textContent = text;
  parent?.appendChild(e);
  return e;
}

export class Hud {
  private readonly stats: HTMLPreElement;
  private readonly settingsPanel: HTMLDivElement;
  private readonly toast: HTMLDivElement;
  private readonly prompt: HTMLDivElement;
  private useButton: HTMLElement | null = null;
  private promptText = '';
  private readonly touch: HTMLDivElement;
  private statsVisible: boolean;
  private acc = 0;
  private lastFrames = 0;
  private lastSteps = 0;
  private fps = 0;
  private sps = 0;
  private lastHeap = 0;
  private heapRate = 0;
  private toastTimer = 0;
  private readonly speaker: HTMLButtonElement;
  private readonly soundInfo: HTMLParagraphElement;

  constructor(root: HTMLElement, private readonly game: Game) {
    const s = game.settings;
    // the key bindings: hidden on touch-only devices (CSS), which have no keyboard
    const hint = el('div', 'hud hint', root);
    hint.innerHTML =
      '<b>A/D</b> or <b>←/→</b> walk · <b>Space</b> jump · <b>S</b>/<b>↓</b> ground pound · jump on a springboard to fly to another planet (hold jump to steer)<br>' +
      '<b>Hold mouse</b>: attract water (magic) · <b>right / shift</b>: repel · <b>F</b>: conjure water (hold: a stream) · ' +
      '<b>E</b>: dam lever, untie the boat · on the boat <b>A/D</b> sail · <b>R</b>: refill dam · <b>wheel</b>: zoom · <b>H</b>: stats · <b>G</b>: collision + gravity overlay · <b>M</b>: sound on/off';
    const note = el('div', 'hud note', root);
    note.textContent = 'Splashy water, sand, honey, foam, mud and jellies are particles (LiquidFun for Box2D v3); ' +
      'the sea around the beach planet is analytic buoyancy (b2Shape_ApplyBuoyancy).';

    addEventListener('keydown', (e) => { if (e.key === 'Escape') this.closeDialog(); });
    const bar = el('div', 'hud bar', root);
    // panels open below the bar, whose height depends on how many rows it wraps to (and which context
    // buttons are showing): publish it as --bar-h (only on change, so nothing per frame)
    new ResizeObserver(() => {
      document.documentElement.style.setProperty('--bar-h', `${Math.ceil(bar.getBoundingClientRect().bottom)}px`);
    }).observe(bar);
    // the speaker: sound on / off (a tap also starts the sound on iOS: it is a user gesture)
    this.speaker = el('button', 'speaker', bar, s.muted ? '🔇' : '🔊');
    this.speaker.title = 'Sound on / off (M)';
    this.speaker.addEventListener('click', () => this.toggleMute());
    // threading on / off, with a dialog explaining why (and, on iPhone/iPad, how to try threads anyway)
    const L0 = game.loaded;
    const threads = el('button', 'threads', bar, L0.threads > 0 ? `threads: ${L0.threads}` : 'threads: OFF');
    threads.title = 'About threading';
    if (L0.threads === 0) threads.classList.add('off');
    threads.addEventListener('click', () => this.threadsDialog());
    // quick travel: one button; the destinations open in a dialog (big buttons, rarely needed)
    const travel = el('button', 'travel', bar, '🧭 Quick travel');
    travel.title = 'Quick travel to another planet';
    travel.addEventListener('click', () => this.travelDialog());
    // context buttons: only while the planet they belong to is the nearest one (see update)
    const dam = el('button', 'ctx', bar, 'Open/close dam');
    dam.addEventListener('click', () => game.toggleDam());
    const refill = el('button', 'ctx', bar, 'Refill dam');
    refill.addEventListener('click', () => game.resetDam());
    const moor = el('button', 'ctx', bar, 'Re-moor boat');
    moor.title = 'Put the beach boat back at its post, rope and all';
    moor.addEventListener('click', () => game.boat.remoor());
    const retie = el('button', 'ctx', bar, 'Re-tie bridge');
    retie.title = 'Put the rope bridge between the tunnel and well planets back together';
    retie.addEventListener('click', () => game.east.bridge.retie());
    this.contextButtons = [[dam, 'dam'], [refill, 'dam'], [moor, 'ocean'], [retie, 'bore'], [retie, 'ell'], ...this.materialButtons(bar)];
    for (const [b] of this.contextButtons) b.style.display = 'none';
    const reset = el('button', '', bar, 'Reset all');
    reset.addEventListener('click', () => location.reload());
    const statsBtn = el('button', '', bar, 'Stats');
    statsBtn.addEventListener('click', () => this.toggleStats());
    const gear = el('button', '', bar, 'Settings');
    gear.addEventListener('click', () => this.settingsPanel.classList.toggle('open'));

    this.stats = el('pre', 'hud stats', root);
    this.statsVisible = s.stats;
    this.stats.style.display = this.statsVisible ? '' : 'none';
    game.renderer.timers.enabled = this.statsVisible;
    // Box2D's profile (12 clock reads per step: garbage) only while the stats are shown
    game.physics.setProfiling(this.statsVisible);

    this.settingsPanel = el('div', 'hud settings scrollable', root);
    const row = (label: string, input: HTMLElement) => {
      const r = el('label', '', this.settingsPanel);
      el('span', '', r, label);
      r.appendChild(input);
    };
    const select = (options: [string, string][], value: string, onChange: (v: string) => void) => {
      const sel = el('select', '');
      for (const [v, t] of options) {
        const o = el('option', '', sel, t);
        o.value = v;
      }
      sel.value = value;
      sel.addEventListener('change', () => onChange(sel.value));
      return sel;
    };
    row('Frame rate cap', select([['30', '30 fps'], ['60', '60 fps'], ['90', '90 fps'], ['120', '120 fps'], ['0', 'display rate']],
      String(s.fpsCap), (v) => {
        s.fpsCap = Number(v);
        game.loop.capHz = s.fpsCap;
        saveSettings(s);
      }));
    row('Physics rate', select([['30', '30 Hz'], ['60', '60 Hz'], ['120', '120 Hz']], String(s.physicsHz), (v) => {
      s.physicsHz = Number(v);
      saveSettings(s);
      reloadWith(s);
    }));
    row('Quality (particles)', select([['low', 'low'], ['medium', 'medium'], ['high', 'high'], ['ultra', 'ultra']], s.quality, (v) => {
      s.quality = v as Quality;
      reloadWith(s);
    }));
    const cores = navigator.hardwareConcurrency || 4;
    const threadOptions: [string, string][] = [['0', 'off (single thread)']];
    for (const n of [1, 2, 3, 4, 6, 8, 12, 16]) if (n <= Math.max(2, cores)) threadOptions.push([String(n), `${n} workers`]);
    if (!threadOptions.some(([v]) => v === String(s.threads))) threadOptions.push([String(s.threads), `${s.threads} workers`]);
    row('Threads (reload)', select(threadOptions, String(s.threads), (v) => {
      s.threads = Number(v);
      reloadWith(s);
    }));
    row('Build', select([['auto', 'auto'], ['deluxe', 'deluxe (SIMD+threads)'], ['compat', 'compat']], s.flavour, (v) => {
      s.flavour = v as typeof s.flavour;
      reloadWith(s);
    }));
    row('Camera turn speed', select([['0.6', 'slow'], ['0.8', 'gentle'], ['1', 'default'], ['1.3', 'quick']], String(s.camTurn), (v) => {
      const k = Number(v) / s.camTurn;
      s.camTurn = Number(v);
      game.camera.angleOmega *= k;
      game.camera.maxAngularSpeed *= k;
      saveSettings(s);
    }));
    row('Character', select([['magical', 'magical girl'], ['witch', 'witch']], s.skin, (v) => {
      s.skin = v as typeof s.skin;
      game.witchAnim.skin = s.skin;
      saveSettings(s);
    }));
    // render resolution: adaptive (steps down while the GPU cannot keep up) or a fixed pixel ratio cap
    const dprOptions: [string, string][] = [['auto', 'auto (adaptive, up to 2×)']];
    for (const d of [0.5, 0.75, 1, 1.25, 1.5, 2, 3]) dprOptions.push([String(d), `${d}× (fixed)`]);
    if (!s.adaptiveDpr && !dprOptions.some(([v]) => v === String(s.maxDpr))) dprOptions.push([String(s.maxDpr), `${s.maxDpr}× (fixed)`]);
    row('Resolution', select(dprOptions, s.adaptiveDpr ? 'auto' : String(s.maxDpr), (v) => {
      s.adaptiveDpr = v === 'auto';
      s.maxDpr = s.adaptiveDpr ? 2 : Number(v);
      game.renderer.maxDpr = s.maxDpr;
      game.perf.setAdaptive(s.adaptiveDpr);
      saveSettings(s);
    }));
    // the GPU frame-queue guard (src/render/gpuGate.ts): off only to compare
    row('GPU frame queue', select([['1', 'guard: 1 frame in flight'], ['2', 'guard: strict (0 in flight)'], ['0', 'off (browser queues)']],
      String(s.gpuGuard), (v) => {
        s.gpuGuard = Number(v) as GpuGuard;
        game.gate.mode = s.gpuGuard;
        saveSettings(s);
      }));
    row('Touch button size', select([['small', 'small'], ['medium', 'medium'], ['large', 'large']], s.touchSize, (v) => {
      s.touchSize = v as typeof s.touchSize;
      document.documentElement.dataset.touchSize = s.touchSize;
      saveSettings(s);
    }));
    row('Volume', select([['0.25', '25%'], ['0.45', '45%'], ['0.7', '70%'], ['1', '100%']],
      String([0.25, 0.45, 0.7, 1].reduce((a, b) => Math.abs(b - s.volume) < Math.abs(a - s.volume) ? b : a)), (v) => {
        s.volume = Number(v);
        game.sound.engine.setVolume(s.volume);
        saveSettings(s);
      }));
    const dbg = el('input', '');
    dbg.type = 'checkbox';
    dbg.checked = s.debug;
    dbg.addEventListener('change', () => {
      s.debug = dbg.checked;
      game.renderer.showDebug = s.debug;
      saveSettings(s);
    });
    row('Collision + gravity overlay (G)', dbg);
    const info = el('p', 'small', this.settingsPanel);
    const L = game.loaded;
    info.textContent = `Box2D build: ${L.flavour} (${L.reason}), ${L.threads ? `${L.threads} worker threads` : 'single threaded'}. ` +
      `Cross-origin isolated: ${L.isolated ? 'yes' : 'no'}.`;
    void loadSettings;
    this.soundInfo = el('p', 'small', this.settingsPanel);

    this.toast = el('div', 'hud toast', root);
    this.prompt = el('div', 'hud prompt', root);
    this.prompt.style.display = 'none';
    this.touch = el('div', 'hud touch', root);
    // touch button size (fixed CSS pixels: about the same physical size on every phone)
    document.documentElement.dataset.touchSize = s.touchSize;
    if (matchMedia('(pointer: coarse)').matches) this.touch.classList.add('show');
  }

  touchButtons(): [HTMLElement, HTMLElement, HTMLElement, HTMLElement, HTMLElement, HTMLElement[], HTMLElement] {
    const l = el('button', 'tl', this.touch, '◀');
    const r = el('button', 'tr', this.touch, '▶');
    const j = el('button', 'tj', this.touch, '⤒');
    const p = el('button', 'tp', this.touch, '⤓');
    // the hand: use what is in reach (the dam lever, the mooring post); shown only then
    const u = el('button', 'tu', this.touch, '✋');
    this.useButton = u;
    u.style.display = 'none';
    // the wand: what dragging a finger on the canvas does. Attract and repel are one control in two
    // halves (opposites); water is a segment of its own
    const wand = el('div', 'wand', this.touch);
    el('div', 'label', wand, 'spell:');
    const group = el('div', 'row', wand);
    group.setAttribute('role', 'group');
    group.setAttribute('aria-label', 'Spell: what dragging a finger does');
    const pair = el('div', 'pair', group);
    const seg = (parent: HTMLElement, cls: string, icon: string, caption: string, title: string) => {
      const b = el('button', cls, parent);
      el('span', 'icon', b, icon);
      el('span', 'cap', b, caption);
      b.title = title;
      b.setAttribute('aria-pressed', 'false');
      return b;
    };
    const attract = seg(pair, 'seg on', '🧲', 'pull', 'Wand: attract water and objects to your finger');
    attract.setAttribute('aria-pressed', 'true');
    const repel = seg(pair, 'seg', '💨', 'push', 'Wand: push water and objects away from your finger');
    const water = seg(group, 'seg water', '💧', 'water', 'Wand: conjure water at your finger while held');
    // the prompt itself is clickable too (desktop: clicking the "E / ✋" prompt does the same as E)
    return [l, r, j, p, u, [attract, repel, water], this.prompt];
  }

  private dialog: HTMLDivElement | null = null;
  /** the materials showcase's context buttons: refills, and the atelier's paint colour */
  private materialButtons(bar: HTMLElement): [HTMLElement, PlanetName][] {
    const game = this.game;
    const tip = el('button', 'ctx', bar, 'Tip crucible');
    tip.title = 'Pour a ladleful of molten gold into the tub (or E at the crucible)';
    tip.addEventListener('click', () => game.lab.tipCrucible());
    const tapLabel = () => (game.lab.tapOn ? 'Tap: on' : 'Tap: off');
    const tap = el('button', 'ctx', bar, tapLabel());
    tap.title = 'Turn the cold tap over the tub on or off (or E at the tap)';
    tap.addEventListener('click', () => game.lab.setTap(!game.lab.tapOn));
    game.lab.onTap = () => { tap.textContent = tapLabel(); };
    const lab = el('button', 'ctx', bar, 'Reset lab');
    lab.title = 'Put the lab back as it was: a tub of nuggets, the tap off, the bog and the mercury refilled';
    lab.addEventListener('click', () => game.lab.reset());
    const paint = el('button', 'ctx', bar, game.atelier.paintLabel());
    paint.title = 'The colour the water spell sprays here (or E at a vat)';
    paint.addEventListener('click', () => {
      game.atelier.setPaint((game.atelier.paint + 1) % 3);
      paint.textContent = game.atelier.paintLabel();
    });
    game.atelier.onPaint = () => { paint.textContent = game.atelier.paintLabel(); };
    const toys = el('button', 'ctx', bar, 'Reset toys & paint');
    toys.addEventListener('click', () => game.atelier.reset());
    const snow = el('button', 'ctx', bar, 'Reset snow & scree');
    snow.addEventListener('click', () => game.peak.reset());
    return [[tip, 'lab'], [tap, 'lab'], [lab, 'lab'], [paint, 'atelier'], [toys, 'atelier'], [snow, 'peak']];
  }

  /** bar buttons shown only while their planet is the nearest */
  private contextButtons: [HTMLElement, PlanetName][] = [];
  private nearest: PlanetName | '' = '';
  private planetList: [PlanetName, PlanetInfo][] | null = null;

  /** the planet whose surface is nearest to Mizuha (centre distance minus radius) */
  private nearestPlanet(): PlanetName | '' {
    const g = this.game;
    if (!this.planetList) this.planetList = Object.entries(g.level.planets) as [PlanetName, PlanetInfo][];
    let best: PlanetName | '' = '';
    let bestD = Infinity;
    const x = g.witch.x, y = g.witch.y;
    for (let i = 0; i < this.planetList.length; i++) {
      // (no destructuring, no Math.hypot: this runs every frame)
      const e = this.planetList[i], p = e[1];
      const dx = x - p.cx, dy = y - p.cy;
      const d = Math.sqrt(dx * dx + dy * dy) - p.radius;
      if (d < bestD) { bestD = d; best = e[0]; }
    }
    return best;
  }

  private static readonly TRAVEL_EMOJI: Partial<Record<PlanetName, string>> = {
    orange: '🍊', tomato: '🍅', escher: '🏞️', ocean: '🏖️', dam: '🌊',
    volcano: '☄️', weather: '🍁', bubble: '🫧', gum: '🍬',
    lab: '⚗️', atelier: '🎨', peak: '🏔️',
    bore: '🚇', ell: '🪣', softplay: '🧸',
  };

  /** quick travel: every planet as a big button in a closeable dialog */
  private travelDialog(): void {
    this.closeDialog();
    const d = el('div', 'hud dialog travel scrollable', document.body);
    this.dialog = d;
    const close = el('button', 'close', d, '✕');
    close.title = 'Close';
    close.addEventListener('click', () => this.closeDialog());
    el('h3', '', d, 'Quick travel');
    const grid = el('div', 'dest', d);
    for (const w of WARPS) {
      const b = el('button', '', grid);
      el('span', 'emoji', b, Hud.TRAVEL_EMOJI[w.name] ?? '🪐');
      el('span', 'name', b, w.label);
      if (w.name === this.nearest) b.classList.add('here');
      b.title = `Travel to ${w.label}`;
      b.addEventListener('click', () => {
        this.closeDialog();
        this.game.warp(w.name, w.angle);
      });
    }
  }

  private closeDialog(): void {
    if (this.dialog) {
      this.dialog.remove();
      this.dialog = null;
    }
  }

  /** a closeable dialog about threading: why it is off (or on), and how to change that */
  private threadsDialog(): void {
    // the threads button toggles its own dialog; any other open dialog is replaced
    const wasOpen = this.dialog?.classList.contains('threads') ?? false;
    this.closeDialog();
    if (wasOpen) return;
    const L = this.game.loaded;
    const d = el('div', 'hud dialog threads scrollable', document.body);
    this.dialog = d;
    const close = el('button', 'close', d, '✕');
    close.title = 'Close';
    close.addEventListener('click', () => { d.remove(); this.dialog = null; });
    const p = (text: string) => el('p', '', d, text);
    const link = (text: string, url: URL) => {
      const a = el('a', 'action', d, text);
      a.href = url.href;
    };
    const here = (change: (q: URLSearchParams) => void) => {
      const u = new URL(location.href);
      change(u.searchParams);
      return u;
    };
    // the stats overlay (H) for touch devices too: numbers a tester can report
    const statsLink = () => {
      const a = el('a', 'action', d, this.statsVisible ? 'Hide stats' : 'Show stats');
      a.href = '#';
      a.addEventListener('click', (e) => {
        e.preventDefault();
        this.toggleStats();
        d.remove();
        this.dialog = null;
      });
    };
    const apple = isAppleMobile();
    const forced = isolationForced();
    const offUrl = here((q) => { q.delete('flavour'); q.set('coi', '0'); });
    const howToTurnOff = () => {
      p('To turn threading off explicitly, add coi=0 to the address (it replaces coi=1 if that is there). ' +
        'The page is then not cross-origin isolated and runs the single-threaded build, on any browser:');
      el('code', 'url', d, offUrl.href);
    };
    if (L.threads > 0) {
      el('h3', '', d, `Threads: ${L.threads}`);
      p(`Box2D steps the world and the particle systems on ${L.threads} worker threads (the "deluxe" build: ` +
        'WASM SIMD + threads, which needs a cross-origin isolated page for SharedArrayBuffer).');
      if (apple && forced) {
        p('You turned threads on with ?coi=1. If the site ever gets stuck on a blank white page (every page of ' +
          'it, even after reloading), force-quit Safari: swipe it away in the app switcher, then open the game ' +
          'again without coi=1 in the address.');
      }
      howToTurnOff();
      link('Turn threads off', offUrl);
      statsLink();
      return;
    }
    el('h3', '', d, 'Threads: OFF');
    p(`This page runs the single-threaded ("compat") build of Box2D. Reason: ${L.reason}.`);
    if (isolationRefused()) {
      p('You turned threading off with coi=0 in the address. Remove it to go back to the default' +
        (apple ? ' (on iPhone and iPad that is single threaded too; see coi=1 to try threads there).' : '.'));
      link('Back to the default', here((q) => { q.delete('coi'); q.delete('flavour'); }));
    } else if (apple && !forced) {
      p('On iPhone and iPad, Safari has been seen to get stuck after the multi-threaded build ran: every page of ' +
        'this site (even simple static ones) then loaded as a blank white page, in normal and private tabs, until ' +
        'Safari was force-quit. Threads on a phone gain little anyway, so they are off by default here.');
      p('You can try threads at your own risk. The page reloads with ?coi=1 (and may reload once more to set up ' +
        'the isolation it needs). If you then get a blank white page that does not go away: force-quit Safari ' +
        '(swipe it away in the app switcher) and open the game again with coi=0 in the address (or without ' +
        'coi=1), for example:');
      el('code', 'url', d, offUrl.href);
      link('Try threads (at your own risk)', here((q) => { q.set('coi', '1'); q.delete('flavour'); }));
    } else if (apple && forced) {
      p('You asked for threads with ?coi=1, but the page still is not cross-origin isolated (or the threaded build ' +
        'did not start in time), so it fell back to this build.');
      link('Go back to the default', here((q) => { q.delete('coi'); q.delete('flavour'); }));
      howToTurnOff();
    } else if (!L.isolated) {
      p('Threads need SharedArrayBuffer, which browsers only allow on cross-origin isolated pages (the server sends ' +
        'COOP and COEP headers, or the game\'s service worker adds them).');
      link('Retry with threads', here((q) => { q.set('coi', '1'); q.delete('flavour'); }));
      howToTurnOff();
    } else {
      link('Retry with the threaded build', here((q) => { q.set('flavour', 'deluxe'); q.delete('coi'); }));
      howToTurnOff();
    }
    statsLink();
  }

  /** a context prompt (what E / the hand button does here); '' hides it. Only touches the DOM on change */
  setPrompt(text: string): void {
    if (text === this.promptText) return;
    this.promptText = text;
    this.prompt.textContent = text;
    this.prompt.style.display = text ? '' : 'none';
    if (this.useButton) this.useButton.style.display = text && text.includes('E') ? '' : 'none';
  }

  toggleMute(): void {
    const s = this.game.settings;
    s.muted = !s.muted;
    this.game.sound.engine.setMuted(s.muted);
    this.speaker.textContent = s.muted ? '🔇' : '🔊';
    saveSettings(s);
  }

  toggleStats(): void {
    this.statsVisible = !this.statsVisible;
    this.stats.style.display = this.statsVisible ? '' : 'none';
    this.game.renderer.timers.enabled = this.statsVisible;
    // Box2D's own step profile (its clock reads produce garbage) only while the stats are shown
    this.game.physics.setProfiling(this.statsVisible);
  }

  /** particles per region system (paused systems in brackets) */
  private particleLine(): string {
    let total = 0, text = '';
    for (const p of this.game.systemList) {
      total += p.count;
      text += p.paused ? ` [${p.name} ${p.count}]` : ` ${p.name} ${p.count}`;
    }
    return `${total} particles:${text}`;
  }

  /** Box2D's b2World_GetProfile (profiling is enabled while the stats are shown) */
  private profileLine(): string {
    const g = this.game;
    const p = g.loaded.box2d.b2World_GetProfile(g.physics.worldId);
    const line = `box2d profile ms: step ${p.step.toFixed(2)} · particles ${p.particles.toFixed(2)} · collide ${p.collide.toFixed(2)} · solve ${p.solve.toFixed(2)}`;
    p.delete();
    return line;
  }

    message(text: string): void {
    this.toast.textContent = text;
    this.toast.classList.add('show');
    this.toastTimer = 4;
  }

  update(dt: number): void {
    if (this.toastTimer > 0) {
      this.toastTimer -= dt;
      if (this.toastTimer <= 0) this.toast.classList.remove('show');
    }
    this.acc += dt;
    if (this.acc < 0.25) return;
    const g = this.game;
    const span = this.acc;
    this.acc = 0;
    this.fps = (g.frames - this.lastFrames) / span;
    this.lastFrames = g.frames;
    if (this.settingsPanel.classList.contains('open')) {
      const e = g.sound.engine, m = g.sound.music;
      const text = `Sound: ${g.settings.muted ? 'muted' : e.status || (e.live ? 'on' : 'starting…')}` +
        (e.live ? ` · ${e.shared ? 'shared ring' : 'message batches'} · key ${m.current} (tonic ${m.tonicHz.toFixed(1)} Hz, ` +
          `${m.lastPivot >= 0 ? 'pivot ' + m.lastPivot : '12-TET'}, ${m.drift.toFixed(1)} c)` : '');
      if (this.soundInfo.textContent !== text) this.soundInfo.textContent = text;
    }
    const near = this.nearestPlanet();
    if (near !== this.nearest) {
      this.nearest = near;
      // (a button may belong to several planets: hide all, then show the ones for this planet)
      for (const [b] of this.contextButtons) b.style.display = 'none';
      for (const [b, planet] of this.contextButtons) if (planet === near) b.style.display = '';
    }
    const steps = g.physics.stats.steps;
    this.sps = (steps - this.lastSteps) / span;
    this.lastSteps = steps;
    const mem = performance.memory;
    if (mem) {
      const used = mem.usedJSHeapSize;
      if (this.lastHeap > 0 && used >= this.lastHeap) this.heapRate += ((used - this.lastHeap) / span - this.heapRate) * 0.3;
      this.lastHeap = used;
    }
    if (!this.statsVisible) return;
    const t = g.renderer.timers;
    let gpu = 'GPU passes: n/a (no timer query extension)';
    if (t.supported) {
      gpu = 'GPU ms: ';
      for (let i = 0; i < t.names.length; i++) gpu += `${t.names[i]} ${t.ms[i].toFixed(2)}  `;
    }
    const field = g.physics.field;
    const loop = field.sourceCounts[g.level.escherSource];
    const pf = g.perf, gate = g.gate;
    const lat = (r: RollingStat) => r.count > 0 ? `${r.mean().toFixed(0)} ms (max ${r.max().toFixed(0)}, n ${r.count})` : '–';
    const pct = (x: number) => `${(x * 100).toFixed(0)}%`;
    const guard = gate.broken ? 'off (markers never completed)' : gate.mode === 0 ? 'off' : gate.mode === 1 ? '1 in flight' : 'strict';
    const ctx = g.sound.engine.ctx;
    const ms = (x: number | undefined) => x === undefined || !Number.isFinite(x) ? 'n/a' : `${(x * 1000).toFixed(1)} ms`;
    const audio = ctx ? `audio latency: base ${ms(ctx.baseLatency)} · output ${ms(ctx.outputLatency)} (Bluetooth adds 100–300 ms) · ` +
      `${g.sound.engine.shared ? 'shared ring' : 'message batches'}` : 'audio: not started';
    this.stats.textContent =
      `${this.fps.toFixed(0)} fps, ${this.sps.toFixed(0)} steps/s (${g.settings.physicsHz} Hz, cap ${g.settings.fpsCap || 'none'}) · ` +
      `${pf.diagnosis()}\n` +
      `latency: input→frame ${lat(pf.inputToFrame)} · touch→frame ${lat(pf.touchToFrame)} · input→GPU done ${lat(gate.latency)}\n` +
      `CPU per frame: physics ${pf.physicsMs.toFixed(2)} ms + render submit ${pf.renderMs.toFixed(2)} ms (budget ${pf.budgetMs.toFixed(1)} ms; ` +
      `main thread busy ${pct(pf.load)}, physics ${pct(pf.physicsLoad)})\n` +
      `GPU: not ready ${pct(pf.gpuNotReady)} · >1 frame behind ${pct(pf.gpuOverloaded)} · skipped ${pct(pf.skippedFrac)} ` +
      `(guard ${guard}, ${gate.useQuery ? 'query' : 'fence'}) · scale ${g.renderer.dpr}× ` +
      `(${pf.adaptive ? `auto, base ${pf.baseDpr}×, ${pf.changes} changes` : 'fixed'}) ${g.renderer.width}×${g.renderer.height}\n` +
      `${audio}\n` +
      `physics step ${g.stepMsAvg.toFixed(2)} ms · gravity loop ${g.gravityMsAvg.toFixed(2)} ms · whole step ${g.particleMsAvg.toFixed(2)} ms\n` +
      `render CPU ${g.frameMs.toFixed(2)} ms · ${this.particleLine()} · waterfall loop ${loop}\n` +
      `${gpu}\n` +
      `box2d ${g.loaded.flavour}, ${g.loaded.threads ? g.loaded.threads + ' workers' : '1 thread'} · particle iterations ${g.systems.escher.iterationCount} · fluid ${g.renderer.floatTargets ? 'RGBA16F' : 'RGBA8'}\n` +
      (mem ? `JS heap ${(mem.usedJSHeapSize / 1048576).toFixed(1)} MB, growth ~${(this.heapRate / 1024).toFixed(1)} KB/s (${(this.heapRate / Math.max(1, this.fps) / 1024).toFixed(2)} KB/frame)\n` : '') +
      `wasm heap ${(g.physics.mem.heapBytes() / 1048576).toFixed(0)} MB, growths since start ${g.heapGrowths} · dropped ${g.loop.droppedMs.toFixed(0)} ms\n` +
      this.profileLine();
  }
}
