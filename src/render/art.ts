// Original vector art, rasterised with Canvas2D into one texture atlas at load time.
// Every part is drawn in metres with y up; a part's pivot is where it attaches to its parent.

export interface Part {
  u0: number;
  v0: number;
  u1: number;
  v1: number;
  w: number;
  h: number;
  /** pivot, metres from the bottom-left corner */
  px: number;
  py: number;
}

const PPM = 256; // atlas pixels per metre
const SIZE = 2048;

type Draw = (c: CanvasRenderingContext2D) => void;

export class Atlas {
  readonly canvas: HTMLCanvasElement;
  readonly parts: Record<string, Part> = {};
  private x = 2;
  private y = 2;
  private rowH = 0;
  private readonly ctx: CanvasRenderingContext2D;

  constructor() {
    this.canvas = document.createElement('canvas');
    this.canvas.width = SIZE;
    this.canvas.height = SIZE;
    this.ctx = this.canvas.getContext('2d')!;
    drawAll(this);
  }

  add(name: string, w: number, h: number, px: number, py: number, draw: Draw): void {
    const pw = Math.ceil(w * PPM) + 4, ph = Math.ceil(h * PPM) + 4;
    if (this.x + pw > SIZE) {
      this.x = 2;
      this.y += this.rowH + 2;
      this.rowH = 0;
    }
    const c = this.ctx;
    c.save();
    c.translate(this.x + 2, this.y + 2 + h * PPM);
    c.scale(PPM, -PPM);
    c.lineJoin = 'round';
    c.lineCap = 'round';
    draw(c);
    c.restore();
    this.parts[name] = {
      u0: (this.x + 2) / SIZE, v0: (this.y + 2) / SIZE, u1: (this.x + 2 + w * PPM) / SIZE, v1: (this.y + 2 + h * PPM) / SIZE,
      w, h, px, py,
    };
    this.x += pw + 2;
    this.rowH = Math.max(this.rowH, ph);
  }
}

function ellipse(c: CanvasRenderingContext2D, x: number, y: number, rx: number, ry: number, fill: string, stroke?: string, lw = 0.02) {
  c.beginPath();
  c.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2);
  c.fillStyle = fill;
  c.fill();
  if (stroke) {
    c.lineWidth = lw;
    c.strokeStyle = stroke;
    c.stroke();
  }
}

function poly(c: CanvasRenderingContext2D, pts: number[], fill: string, stroke?: string, lw = 0.02) {
  c.beginPath();
  c.moveTo(pts[0], pts[1]);
  for (let i = 2; i < pts.length; i += 2) c.lineTo(pts[i], pts[i + 1]);
  c.closePath();
  c.fillStyle = fill;
  c.fill();
  if (stroke) {
    c.lineWidth = lw;
    c.strokeStyle = stroke;
    c.stroke();
  }
}

function star(c: CanvasRenderingContext2D, x: number, y: number, r: number, fill: string, stroke?: string) {
  const pts: number[] = [];
  for (let i = 0; i < 10; i++) {
    const a = Math.PI / 2 + (i * Math.PI) / 5;
    const rr = i % 2 ? r * 0.45 : r;
    pts.push(x + Math.cos(a) * rr, y + Math.sin(a) * rr);
  }
  poly(c, pts, fill, stroke, 0.012);
}

const INK = '#2a1838';
const SKIN = '#ffe1cf';
const HAIR = '#4a2c86';
const HAIR_HI = '#7a56c4';
const DRESS = '#7c4fd8';
const DRESS_DARK = '#5634a8';
const CAPE = '#262a72';
const LINING = '#d9405e';
const HAT = '#3a2470';
const GOLD = '#ffd25a';

function drawAll(a: Atlas) {
  // ------------------------------------------------------------------ the witch
  a.add('cape', 0.62, 0.8, 0.46, 0.76, (c) => {
    poly(c, [0.46, 0.78, 0.36, 0.7, 0.12, 0.25, 0.02, 0.02, 0.2, 0.06, 0.34, 0.02, 0.5, 0.07, 0.56, 0.5, 0.52, 0.74], CAPE, INK);
    poly(c, [0.46, 0.74, 0.4, 0.68, 0.24, 0.3, 0.2, 0.1, 0.34, 0.06, 0.46, 0.12, 0.5, 0.5], LINING);
  });
  a.add('hairBack', 0.5, 0.72, 0.3, 0.66, (c) => {
    c.beginPath();
    c.moveTo(0.3, 0.7);
    c.bezierCurveTo(0.05, 0.68, 0.02, 0.35, 0.08, 0.05);
    c.bezierCurveTo(0.14, 0.12, 0.2, 0.08, 0.24, 0.0);
    c.bezierCurveTo(0.3, 0.1, 0.4, 0.12, 0.46, 0.2);
    c.bezierCurveTo(0.48, 0.45, 0.45, 0.62, 0.3, 0.7);
    c.fillStyle = HAIR;
    c.fill();
    c.lineWidth = 0.02;
    c.strokeStyle = INK;
    c.stroke();
    c.beginPath();
    c.moveTo(0.2, 0.55);
    c.bezierCurveTo(0.14, 0.4, 0.14, 0.25, 0.16, 0.12);
    c.lineWidth = 0.025;
    c.strokeStyle = HAIR_HI;
    c.stroke();
  });
  a.add('leg', 0.26, 0.5, 0.08, 0.48, (c) => {
    // striped stocking
    c.save();
    c.beginPath();
    c.rect(0.03, 0.1, 0.1, 0.4);
    c.clip();
    for (let i = 0; i < 8; i++) {
      c.fillStyle = i % 2 ? '#f4f0ff' : '#5a3aa8';
      c.fillRect(0.0, 0.1 + i * 0.055, 0.2, 0.055);
    }
    c.restore();
    c.lineWidth = 0.018;
    c.strokeStyle = INK;
    c.strokeRect(0.03, 0.1, 0.1, 0.4);
    // boot
    poly(c, [0.01, 0.16, 0.14, 0.16, 0.15, 0.08, 0.24, 0.06, 0.25, 0.0, 0.01, 0.0], '#5b3420', INK);
    poly(c, [0.01, 0.16, 0.14, 0.16, 0.14, 0.13, 0.01, 0.13], '#8a5a34');
  });
  a.add('dress', 0.66, 0.66, 0.33, 0.44, (c) => {
    poly(c, [0.2, 0.64, 0.46, 0.64, 0.5, 0.44, 0.64, 0.04, 0.02, 0.04, 0.16, 0.44], DRESS, INK);
    poly(c, [0.1, 0.24, 0.56, 0.24, 0.64, 0.04, 0.02, 0.04], DRESS_DARK);
    // frilly hem
    c.fillStyle = '#f4f0ff';
    for (let i = 0; i < 7; i++) {
      c.beginPath();
      c.arc(0.06 + i * 0.09, 0.04, 0.05, Math.PI, 0, false);
      c.fill();
    }
    // belt + buckle
    poly(c, [0.155, 0.47, 0.505, 0.47, 0.5, 0.41, 0.165, 0.41], '#2e1b52');
    poly(c, [0.3, 0.485, 0.37, 0.485, 0.37, 0.395, 0.3, 0.395], GOLD, INK, 0.012);
    star(c, 0.47, 0.18, 0.05, GOLD);
    star(c, 0.2, 0.12, 0.035, GOLD);
  });
  a.add('arm', 0.16, 0.38, 0.08, 0.35, (c) => {
    ellipse(c, 0.08, 0.3, 0.075, 0.07, DRESS, INK);
    poly(c, [0.03, 0.3, 0.13, 0.3, 0.12, 0.08, 0.04, 0.08], DRESS_DARK, INK, 0.015);
    ellipse(c, 0.08, 0.06, 0.05, 0.05, SKIN, INK, 0.015);
  });
  const head = (variant: 'open' | 'blink' | 'surprised') => (c: CanvasRenderingContext2D) => {
    // hair behind face
    ellipse(c, 0.29, 0.32, 0.27, 0.26, HAIR, INK);
    // face
    ellipse(c, 0.32, 0.29, 0.22, 0.21, SKIN, INK);
    // fringe
    c.beginPath();
    c.moveTo(0.08, 0.36);
    c.bezierCurveTo(0.12, 0.6, 0.48, 0.62, 0.55, 0.38);
    c.bezierCurveTo(0.5, 0.42, 0.45, 0.36, 0.42, 0.42);
    c.bezierCurveTo(0.38, 0.36, 0.3, 0.4, 0.28, 0.44);
    c.bezierCurveTo(0.24, 0.38, 0.16, 0.42, 0.14, 0.36);
    c.closePath();
    c.fillStyle = HAIR;
    c.fill();
    c.lineWidth = 0.015;
    c.strokeStyle = INK;
    c.stroke();
    c.beginPath();
    c.moveTo(0.2, 0.5);
    c.quadraticCurveTo(0.3, 0.56, 0.4, 0.52);
    c.strokeStyle = HAIR_HI;
    c.lineWidth = 0.018;
    c.stroke();
    // eyes (looking right)
    for (const ex of [0.33, 0.46]) {
      if (variant === 'blink') {
        c.beginPath();
        c.moveTo(ex - 0.035, 0.27);
        c.quadraticCurveTo(ex, 0.245, ex + 0.035, 0.27);
        c.strokeStyle = INK;
        c.lineWidth = 0.018;
        c.stroke();
      } else {
        ellipse(c, ex, 0.27, 0.035, variant === 'surprised' ? 0.05 : 0.045, INK);
        ellipse(c, ex + 0.01, 0.285, 0.013, 0.015, '#ffffff');
        ellipse(c, ex - 0.005, 0.25, 0.012, 0.01, '#9a7cff');
      }
    }
    // blush + mouth
    ellipse(c, 0.27, 0.2, 0.035, 0.02, 'rgba(255,120,150,0.55)');
    ellipse(c, 0.5, 0.2, 0.03, 0.018, 'rgba(255,120,150,0.55)');
    if (variant === 'surprised') {
      ellipse(c, 0.42, 0.16, 0.022, 0.028, '#7a2a3a', INK, 0.01);
    } else {
      c.beginPath();
      c.moveTo(0.38, 0.17);
      c.quadraticCurveTo(0.42, 0.14, 0.46, 0.17);
      c.strokeStyle = INK;
      c.lineWidth = 0.014;
      c.stroke();
    }
  };
  a.add('head', 0.6, 0.6, 0.3, 0.08, head('open'));
  a.add('headBlink', 0.6, 0.6, 0.3, 0.08, head('blink'));
  a.add('headSurprised', 0.6, 0.6, 0.3, 0.08, head('surprised'));
  a.add('hat', 0.95, 0.85, 0.47, 0.1, (c) => {
    // cone with a bent tip
    c.beginPath();
    c.moveTo(0.22, 0.12);
    c.bezierCurveTo(0.3, 0.4, 0.3, 0.62, 0.08, 0.82);
    c.bezierCurveTo(0.4, 0.7, 0.58, 0.45, 0.7, 0.12);
    c.closePath();
    c.fillStyle = HAT;
    c.fill();
    c.lineWidth = 0.02;
    c.strokeStyle = INK;
    c.stroke();
    poly(c, [0.22, 0.12, 0.7, 0.12, 0.66, 0.24, 0.26, 0.24], '#d9405e');
    star(c, 0.46, 0.18, 0.05, GOLD);
    ellipse(c, 0.47, 0.1, 0.46, 0.07, HAT, INK);
    ellipse(c, 0.47, 0.115, 0.36, 0.04, '#4b3290');
  });
  a.add('wand', 0.55, 0.16, 0.03, 0.08, (c) => {
    c.beginPath();
    c.moveTo(0.02, 0.08);
    c.lineTo(0.42, 0.08);
    c.lineWidth = 0.035;
    c.strokeStyle = '#6b3f22';
    c.stroke();
    star(c, 0.46, 0.08, 0.075, GOLD, INK);
  });

  // ------------------------------------------------------------------ the magical girl (default skin)
  // Original design with magical-girl style cues: golden twin tails, a pink beret, juliet sleeves,
  // a puffy layered skirt with frills and ribbons. The hair has its own colour family (never the
  // outfit colours) with a dark outline, strands and a highlight, so it reads as hair.
  const H = '#f6c445', H_DARK = '#d6922a', H_HI = '#fff2b0', H_LINE = '#7a4b12';
  const W = '#fffaff', PINK = '#ff7fb8', PINK_D = '#e04a86', RED = '#e8324f';
  const lock = (c: CanvasRenderingContext2D, pts: number[], fill: string) => {
    // a hair lock: a smooth closed curve through the given points
    c.beginPath();
    c.moveTo(pts[0], pts[1]);
    for (let i = 2; i + 3 < pts.length; i += 4) c.quadraticCurveTo(pts[i], pts[i + 1], pts[i + 2], pts[i + 3]);
    c.closePath();
    c.fillStyle = fill;
    c.fill();
    c.lineWidth = 0.014;
    c.strokeStyle = H_LINE;
    c.stroke();
  };
  const strand = (c: CanvasRenderingContext2D, x0: number, y0: number, cx: number, cy: number, x1: number, y1: number, col: string, w = 0.012) => {
    c.beginPath();
    c.moveTo(x0, y0);
    c.quadraticCurveTo(cx, cy, x1, y1);
    c.lineWidth = w;
    c.strokeStyle = col;
    c.stroke();
  };
  a.add('mg.tails', 0.8, 0.9, 0.42, 0.82, (c) => {
    // back tail (darker), then the near tail, each tied with a red ribbon
    lock(c, [0.36, 0.84, 0.12, 0.7, 0.1, 0.4, 0.06, 0.12, 0.02, 0.02, 0.14, 0.1, 0.2, 0.38, 0.26, 0.66, 0.36, 0.84], H_DARK);
    lock(c, [0.46, 0.84, 0.36, 0.62, 0.34, 0.36, 0.3, 0.1, 0.26, 0.0, 0.42, 0.1, 0.46, 0.36, 0.5, 0.62, 0.46, 0.84], H);
    strand(c, 0.42, 0.74, 0.36, 0.42, 0.33, 0.1, H_LINE);
    strand(c, 0.44, 0.7, 0.42, 0.45, 0.4, 0.2, H_HI, 0.018);
    strand(c, 0.3, 0.76, 0.14, 0.45, 0.08, 0.14, H_LINE);
    for (const [x, y] of [[0.36, 0.8], [0.46, 0.8]]) {
      ellipse(c, x - 0.04, y, 0.04, 0.025, RED, INK, 0.01);
      ellipse(c, x + 0.04, y, 0.04, 0.025, RED, INK, 0.01);
      ellipse(c, x, y, 0.018, 0.018, '#ff6b81');
    }
  });
  a.add('mg.bow', 0.62, 0.62, 0.46, 0.46, (c) => {
    // a big ribbon bow tied at the back of the waist, with long tails that flutter
    poly(c, [0.46, 0.46, 0.2, 0.02, 0.12, 0.08, 0.28, 0.08], RED, INK, 0.014);
    poly(c, [0.46, 0.46, 0.38, 0.0, 0.3, 0.06, 0.44, 0.06], '#c9213d', INK, 0.014);
    ellipse(c, 0.34, 0.5, 0.14, 0.08, RED, INK, 0.016);
    ellipse(c, 0.56, 0.52, 0.06, 0.1, '#c9213d', INK, 0.014);
    ellipse(c, 0.46, 0.47, 0.045, 0.045, '#ff6b81', INK, 0.012);
  });
  a.add('mg.dress', 0.68, 0.68, 0.34, 0.44, (c) => {
    // petticoat frills peeking below the skirt
    c.fillStyle = W;
    for (let i = 0; i < 8; i++) {
      c.beginPath();
      c.arc(0.05 + i * 0.083, 0.07, 0.05, Math.PI, 0, false);
      c.fill();
    }
    // puffy pink skirt (bell), a white middle tier and gold trim
    c.beginPath();
    c.moveTo(0.18, 0.42);
    c.bezierCurveTo(0.02, 0.36, 0.0, 0.16, 0.03, 0.08);
    c.lineTo(0.65, 0.08);
    c.bezierCurveTo(0.68, 0.16, 0.66, 0.36, 0.5, 0.42);
    c.closePath();
    c.fillStyle = PINK;
    c.fill();
    c.lineWidth = 0.016;
    c.strokeStyle = INK;
    c.stroke();
    poly(c, [0.06, 0.2, 0.62, 0.2, 0.645, 0.11, 0.035, 0.11], W);
    for (let i = 0; i < 7; i++) {
      c.beginPath();
      c.arc(0.07 + i * 0.09, 0.11, 0.045, Math.PI, 0, true);
      c.fillStyle = W;
      c.fill();
    }
    poly(c, [0.05, 0.215, 0.625, 0.215, 0.622, 0.2, 0.055, 0.2], GOLD);
    strand(c, 0.22, 0.4, 0.18, 0.3, 0.16, 0.22, PINK_D, 0.014);
    strand(c, 0.34, 0.41, 0.34, 0.3, 0.34, 0.22, PINK_D, 0.014);
    strand(c, 0.46, 0.4, 0.5, 0.3, 0.52, 0.22, PINK_D, 0.014);
    // white bodice with pink trim and a chest bow
    poly(c, [0.22, 0.66, 0.46, 0.66, 0.5, 0.42, 0.18, 0.42], W, INK, 0.016);
    poly(c, [0.2, 0.47, 0.48, 0.47, 0.49, 0.42, 0.19, 0.42], GOLD);
    poly(c, [0.28, 0.66, 0.4, 0.66, 0.34, 0.6], PINK, INK, 0.01);
    ellipse(c, 0.3, 0.58, 0.05, 0.03, RED, INK, 0.01);
    ellipse(c, 0.38, 0.58, 0.05, 0.03, RED, INK, 0.01);
    ellipse(c, 0.34, 0.58, 0.02, 0.02, '#ff6b81');
    poly(c, [0.33, 0.57, 0.3, 0.5, 0.33, 0.51], RED);
    poly(c, [0.35, 0.57, 0.38, 0.5, 0.35, 0.51], RED);
    star(c, 0.5, 0.3, 0.035, GOLD);
  });
  a.add('mg.arm', 0.18, 0.4, 0.09, 0.36, (c) => {
    // juliet sleeve: a puffed shoulder, then a fitted sleeve, a frilly cuff and a white glove
    ellipse(c, 0.09, 0.32, 0.085, 0.075, W, INK, 0.014);
    strand(c, 0.03, 0.31, 0.09, 0.28, 0.15, 0.31, PINK, 0.02);
    poly(c, [0.05, 0.27, 0.13, 0.27, 0.12, 0.12, 0.06, 0.12], PINK, INK, 0.012);
    for (let i = 0; i < 3; i++) ellipse(c, 0.05 + i * 0.04, 0.11, 0.025, 0.02, W, INK, 0.008);
    ellipse(c, 0.09, 0.06, 0.045, 0.048, W, INK, 0.012);
  });
  a.add('mg.leg', 0.26, 0.5, 0.08, 0.48, (c) => {
    poly(c, [0.035, 0.5, 0.125, 0.5, 0.125, 0.15, 0.035, 0.15], W, INK, 0.014);
    poly(c, [0.035, 0.44, 0.125, 0.44, 0.125, 0.42, 0.035, 0.42], PINK);
    // boots with a little bow
    poly(c, [0.02, 0.2, 0.14, 0.2, 0.15, 0.09, 0.24, 0.07, 0.25, 0.0, 0.02, 0.0], PINK_D, INK, 0.014);
    ellipse(c, 0.1, 0.17, 0.03, 0.018, RED);
    ellipse(c, 0.06, 0.17, 0.03, 0.018, RED);
  });
  const mgHead = (variant: 'open' | 'blink' | 'surprised') => (c: CanvasRenderingContext2D) => {
    // hair at the back of the head (a rounded bob), behind the face
    lock(c, [0.3, 0.6, 0.02, 0.58, 0.04, 0.3, 0.06, 0.12, 0.16, 0.06, 0.12, 0.3, 0.3, 0.3, 0.56, 0.32, 0.56, 0.52, 0.5, 0.62, 0.3, 0.6], H_DARK);
    // face
    ellipse(c, 0.33, 0.29, 0.21, 0.205, SKIN, INK);
    // bangs: pointed locks over the forehead, a side lock in front of the ear
    lock(c, [0.08, 0.36, 0.1, 0.6, 0.34, 0.6, 0.58, 0.58, 0.55, 0.36, 0.5, 0.42, 0.47, 0.34, 0.43, 0.43, 0.38, 0.33, 0.33, 0.44, 0.27, 0.35, 0.2, 0.44, 0.14, 0.3, 0.1, 0.36, 0.08, 0.36], H);
    lock(c, [0.12, 0.42, 0.06, 0.3, 0.1, 0.14, 0.13, 0.06, 0.17, 0.14, 0.2, 0.28, 0.12, 0.42], H);
    strand(c, 0.18, 0.56, 0.22, 0.48, 0.24, 0.4, H_LINE);
    strand(c, 0.36, 0.58, 0.38, 0.48, 0.38, 0.38, H_LINE);
    strand(c, 0.48, 0.55, 0.5, 0.48, 0.5, 0.42, H_LINE);
    strand(c, 0.14, 0.38, 0.13, 0.25, 0.14, 0.14, H_LINE);
    // highlight band
    strand(c, 0.16, 0.52, 0.32, 0.585, 0.48, 0.54, H_HI, 0.022);
    // eyes (looking right): big and teal with sparkles
    for (const ex of [0.33, 0.46]) {
      if (variant === 'blink') {
        strand(c, ex - 0.036, 0.255, ex, 0.235, ex + 0.036, 0.255, INK, 0.018);
      } else {
        const h = variant === 'surprised' ? 0.058 : 0.05;
        ellipse(c, ex, 0.255, 0.036, h, INK);
        ellipse(c, ex, 0.245, 0.026, h - 0.014, '#2bb3a6');
        ellipse(c, ex + 0.01, 0.275, 0.012, 0.014, '#ffffff');
        ellipse(c, ex - 0.008, 0.228, 0.008, 0.007, '#e8fffb');
      }
    }
    ellipse(c, 0.27, 0.18, 0.035, 0.018, 'rgba(255,120,150,0.55)');
    ellipse(c, 0.5, 0.18, 0.03, 0.017, 'rgba(255,120,150,0.55)');
    if (variant === 'surprised') {
      ellipse(c, 0.43, 0.14, 0.02, 0.026, '#7a2a3a', INK, 0.01);
    } else {
      strand(c, 0.39, 0.15, 0.425, 0.125, 0.46, 0.15, INK, 0.014);
    }
  };
  a.add('mg.head', 0.6, 0.64, 0.3, 0.08, mgHead('open'));
  a.add('mg.headBlink', 0.6, 0.64, 0.3, 0.08, mgHead('blink'));
  a.add('mg.headSurprised', 0.6, 0.64, 0.3, 0.08, mgHead('surprised'));
  a.add('mg.beret', 0.5, 0.3, 0.25, 0.05, (c) => {
    ellipse(c, 0.24, 0.12, 0.22, 0.08, PINK, INK, 0.016);
    ellipse(c, 0.22, 0.15, 0.16, 0.05, '#ff9ccb');
    poly(c, [0.06, 0.06, 0.42, 0.06, 0.42, 0.09, 0.06, 0.09], PINK_D);
    ellipse(c, 0.25, 0.21, 0.02, 0.02, PINK_D, INK, 0.01);
    // a ribbon and a gem on the side
    ellipse(c, 0.38, 0.12, 0.05, 0.03, RED, INK, 0.01);
    ellipse(c, 0.46, 0.12, 0.05, 0.03, RED, INK, 0.01);
    ellipse(c, 0.42, 0.12, 0.025, 0.025, GOLD, INK, 0.008);
  });
  a.add('mg.wand', 0.55, 0.18, 0.03, 0.09, (c) => {
    c.beginPath();
    c.moveTo(0.02, 0.09);
    c.lineTo(0.4, 0.09);
    c.lineWidth = 0.032;
    c.strokeStyle = W;
    c.stroke();
    strand(c, 0.05, 0.09, 0.2, 0.09, 0.36, 0.09, GOLD, 0.012);
    // heart with a star in it
    c.beginPath();
    c.moveTo(0.46, 0.02);
    c.bezierCurveTo(0.37, 0.08, 0.38, 0.17, 0.43, 0.16);
    c.bezierCurveTo(0.45, 0.16, 0.46, 0.14, 0.46, 0.13);
    c.bezierCurveTo(0.46, 0.14, 0.47, 0.16, 0.49, 0.16);
    c.bezierCurveTo(0.54, 0.17, 0.55, 0.08, 0.46, 0.02);
    c.fillStyle = PINK;
    c.fill();
    c.lineWidth = 0.012;
    c.strokeStyle = INK;
    c.stroke();
    star(c, 0.46, 0.1, 0.03, GOLD);
  });

  // ------------------------------------------------------------------ jelly faces & outfits (1 unit = jelly size)
  a.add('eyeWhite', 0.24, 0.24, 0.12, 0.12, (c) => ellipse(c, 0.12, 0.12, 0.1, 0.11, '#ffffff', INK, 0.02));
  a.add('pupil', 0.12, 0.12, 0.06, 0.06, (c) => {
    ellipse(c, 0.06, 0.06, 0.05, 0.055, INK);
    ellipse(c, 0.075, 0.08, 0.015, 0.015, '#ffffff');
  });
  a.add('lid', 0.24, 0.12, 0.12, 0.06, (c) => {
    c.beginPath();
    c.moveTo(0.02, 0.06);
    c.quadraticCurveTo(0.12, 0.0, 0.22, 0.06);
    c.lineWidth = 0.025;
    c.strokeStyle = INK;
    c.stroke();
  });
  a.add('mouthSmile', 0.3, 0.14, 0.15, 0.07, (c) => {
    c.beginPath();
    c.moveTo(0.04, 0.1);
    c.quadraticCurveTo(0.15, -0.01, 0.26, 0.1);
    c.lineWidth = 0.025;
    c.strokeStyle = INK;
    c.stroke();
  });
  a.add('mouthO', 0.16, 0.18, 0.08, 0.09, (c) => ellipse(c, 0.08, 0.09, 0.05, 0.07, '#7a2a3a', INK, 0.02));
  a.add('mouthGrumpy', 0.3, 0.14, 0.15, 0.07, (c) => {
    c.beginPath();
    c.moveTo(0.04, 0.03);
    c.quadraticCurveTo(0.15, 0.13, 0.26, 0.03);
    c.lineWidth = 0.025;
    c.strokeStyle = INK;
    c.stroke();
  });
  a.add('brows', 0.5, 0.12, 0.25, 0.06, (c) => {
    c.lineWidth = 0.03;
    c.strokeStyle = INK;
    c.beginPath();
    c.moveTo(0.04, 0.1);
    c.lineTo(0.18, 0.04);
    c.moveTo(0.46, 0.1);
    c.lineTo(0.32, 0.04);
    c.stroke();
  });
  a.add('swimsuit', 1.1, 0.3, 0.55, 0.15, (c) => {
    c.save();
    c.beginPath();
    c.rect(0.02, 0.04, 1.06, 0.22);
    c.clip();
    for (let i = 0; i < 12; i++) {
      c.fillStyle = i % 2 ? '#ffffff' : '#ff4f6d';
      c.fillRect(0.02 + i * 0.09, 0.0, 0.09, 0.3);
    }
    c.restore();
    c.lineWidth = 0.02;
    c.strokeStyle = INK;
    c.strokeRect(0.02, 0.04, 1.06, 0.22);
  });
  a.add('swimRing', 1.5, 0.42, 0.75, 0.21, (c) => {
    c.save();
    ellipse(c, 0.75, 0.21, 0.72, 0.19, '#ffcf3a', INK, 0.025);
    c.beginPath();
    c.ellipse(0.75, 0.21, 0.72, 0.19, 0, 0, Math.PI * 2);
    c.clip();
    for (let i = 0; i < 6; i++) {
      c.fillStyle = '#ff5a5a';
      c.fillRect(0.03 + i * 0.26, 0, 0.12, 0.42);
    }
    c.restore();
    ellipse(c, 0.75, 0.25, 0.5, 0.06, 'rgba(255,255,255,0.35)');
  });
  a.add('goggles', 1.1, 0.3, 0.55, 0.15, (c) => {
    poly(c, [0.0, 0.12, 1.1, 0.12, 1.1, 0.18, 0.0, 0.18], '#2a6fd8');
    ellipse(c, 0.38, 0.15, 0.15, 0.12, 'rgba(120,220,255,0.6)', INK, 0.03);
    ellipse(c, 0.72, 0.15, 0.15, 0.12, 'rgba(120,220,255,0.6)', INK, 0.03);
    ellipse(c, 0.34, 0.19, 0.04, 0.03, 'rgba(255,255,255,0.8)');
    ellipse(c, 0.68, 0.19, 0.04, 0.03, 'rgba(255,255,255,0.8)');
  });
  a.add('sunglasses', 0.8, 0.22, 0.4, 0.11, (c) => {
    poly(c, [0.05, 0.18, 0.75, 0.18, 0.75, 0.15, 0.05, 0.15], INK);
    poly(c, [0.08, 0.18, 0.36, 0.18, 0.33, 0.04, 0.11, 0.04], '#1b1b2e', INK, 0.015);
    poly(c, [0.44, 0.18, 0.72, 0.18, 0.69, 0.04, 0.47, 0.04], '#1b1b2e', INK, 0.015);
    poly(c, [0.12, 0.16, 0.2, 0.16, 0.14, 0.08], 'rgba(255,255,255,0.5)');
  });
  a.add('pinaColada', 0.5, 0.75, 0.2, 0.05, (c) => {
    // glass
    c.beginPath();
    c.moveTo(0.08, 0.5);
    c.quadraticCurveTo(0.12, 0.18, 0.2, 0.15);
    c.lineTo(0.2, 0.05);
    c.lineTo(0.1, 0.02);
    c.lineTo(0.3, 0.02);
    c.lineTo(0.2, 0.05);
    c.lineTo(0.2, 0.15);
    c.quadraticCurveTo(0.28, 0.18, 0.32, 0.5);
    c.closePath();
    c.fillStyle = 'rgba(220,240,255,0.7)';
    c.fill();
    c.lineWidth = 0.012;
    c.strokeStyle = INK;
    c.stroke();
    // drink
    c.beginPath();
    c.moveTo(0.095, 0.44);
    c.quadraticCurveTo(0.13, 0.2, 0.2, 0.18);
    c.quadraticCurveTo(0.27, 0.2, 0.305, 0.44);
    c.closePath();
    c.fillStyle = '#fff3c4';
    c.fill();
    // pineapple wedge
    poly(c, [0.28, 0.5, 0.4, 0.56, 0.36, 0.44], '#ffd23a', INK, 0.01);
    // straw
    c.beginPath();
    c.moveTo(0.16, 0.3);
    c.lineTo(0.12, 0.68);
    c.lineWidth = 0.022;
    c.strokeStyle = '#ff4f9a';
    c.stroke();
    // umbrella
    poly(c, [0.2, 0.62, 0.42, 0.62, 0.31, 0.7], '#3ad1c4', INK, 0.01);
    c.beginPath();
    c.moveTo(0.31, 0.62);
    c.lineTo(0.27, 0.44);
    c.lineWidth = 0.01;
    c.strokeStyle = INK;
    c.stroke();
  });
  // round soft dot for sparkles etc. is procedural (sprite modes); a tiny white quad for tinted shapes
  a.add('white', 0.05, 0.05, 0.025, 0.025, (c) => poly(c, [0, 0, 0.05, 0, 0.05, 0.05, 0, 0.05], '#ffffff'));
  drawWorldParts(a);
}

/** meteors, fruit, leaves and the tree characters' face parts */
function drawWorldParts(a: Atlas) {
  const line = (c: CanvasRenderingContext2D, w: number, color: string) => {
    c.lineWidth = w;
    c.strokeStyle = color;
    c.stroke();
  };
  // a lumpy basalt rock with glowing cracks (1 unit = 0.3 m radius at scale 1)
  a.add('meteor', 0.64, 0.64, 0.32, 0.32, (c) => {
    const pts: number[] = [];
    for (let i = 0; i < 11; i++) {
      const t = (i / 11) * Math.PI * 2, r = 0.29 * (0.86 + 0.14 * Math.sin(i * 2.7));
      pts.push(0.32 + Math.cos(t) * r, 0.32 + Math.sin(t) * r);
    }
    poly(c, pts, '#3a2a28', '#1c1212', 0.02);
    ellipse(c, 0.26, 0.38, 0.12, 0.08, '#4d3833');
    c.beginPath();
    c.moveTo(0.16, 0.22);
    c.lineTo(0.3, 0.3);
    c.lineTo(0.27, 0.46);
    c.moveTo(0.3, 0.3);
    c.lineTo(0.46, 0.26);
    line(c, 0.025, '#ff8a3a');
  });
  a.add('apple', 0.42, 0.46, 0.21, 0.2, (c) => {
    ellipse(c, 0.21, 0.2, 0.17, 0.16, '#e2343c', '#7a1420', 0.02);
    ellipse(c, 0.15, 0.25, 0.05, 0.035, '#ff9a9a');
    c.beginPath();
    c.moveTo(0.21, 0.34);
    c.lineTo(0.23, 0.42);
    line(c, 0.025, '#5a3a1a');
    poly(c, [0.23, 0.4, 0.33, 0.44, 0.27, 0.37], '#5fbf4a');
  });
  a.add('chestnut', 0.34, 0.34, 0.17, 0.16, (c) => {
    // a spiky husk split open round a glossy nut
    for (let i = 0; i < 14; i++) {
      const t = (i / 14) * Math.PI * 2;
      c.beginPath();
      c.moveTo(0.17 + Math.cos(t) * 0.1, 0.16 + Math.sin(t) * 0.1);
      c.lineTo(0.17 + Math.cos(t) * 0.16, 0.16 + Math.sin(t) * 0.16);
      line(c, 0.012, '#7a9a3a');
    }
    ellipse(c, 0.17, 0.16, 0.12, 0.11, '#9ab84e', '#5a7a2a', 0.015);
    ellipse(c, 0.17, 0.15, 0.08, 0.075, '#7a3d1e', '#3d1e0e', 0.015);
    ellipse(c, 0.15, 0.18, 0.025, 0.015, '#c88a5a');
  });
  // white silhouettes, tinted per leaf
  a.add('leaf', 0.24, 0.14, 0.12, 0.07, (c) => {
    c.beginPath();
    c.moveTo(0.01, 0.07);
    c.quadraticCurveTo(0.12, 0.17, 0.23, 0.07);
    c.quadraticCurveTo(0.12, -0.03, 0.01, 0.07);
    c.fillStyle = '#ffffff';
    c.fill();
    c.beginPath();
    c.moveTo(0.02, 0.07);
    c.lineTo(0.21, 0.07);
    line(c, 0.008, '#c8c8c8');
  });
  a.add('petal', 0.14, 0.12, 0.07, 0.06, (c) => {
    c.beginPath();
    c.moveTo(0.07, 0.0);
    c.quadraticCurveTo(0.15, 0.06, 0.09, 0.115);
    c.lineTo(0.07, 0.095);
    c.lineTo(0.05, 0.115);
    c.quadraticCurveTo(-0.01, 0.06, 0.07, 0.0);
    c.fillStyle = '#ffffff';
    c.fill();
  });
  a.add('cheek', 0.2, 0.12, 0.1, 0.06, (c) => {
    const g = c.createRadialGradient(0.1, 0.06, 0, 0.1, 0.06, 0.1);
    g.addColorStop(0, 'rgba(255,120,150,0.85)');
    g.addColorStop(1, 'rgba(255,120,150,0)');
    c.fillStyle = g;
    c.fillRect(0, 0, 0.2, 0.12);
  });
  a.add('mouthBlow', 0.14, 0.14, 0.07, 0.07, (c) => {
    ellipse(c, 0.07, 0.07, 0.05, 0.05, '#d65a78', INK, 0.02);
    ellipse(c, 0.07, 0.07, 0.022, 0.022, '#5a1a2a');
  });
  a.add('mouthWide', 0.26, 0.2, 0.13, 0.1, (c) => {
    ellipse(c, 0.13, 0.1, 0.11, 0.085, '#6a1f30', INK, 0.02);
    ellipse(c, 0.13, 0.06, 0.06, 0.03, '#e0607a');
  });
  a.add('eyeShut', 0.24, 0.12, 0.12, 0.06, (c) => {
    c.beginPath();
    c.moveTo(0.03, 0.07);
    c.quadraticCurveTo(0.12, 0.0, 0.21, 0.07);
    line(c, 0.025, INK);
  });
  a.add('eyeSqueeze', 0.24, 0.16, 0.12, 0.08, (c) => {
    c.beginPath();
    c.moveTo(0.04, 0.13);
    c.lineTo(0.18, 0.08);
    c.lineTo(0.04, 0.03);
    line(c, 0.028, INK);
  });
  // a droopy moss moustache for Grandpa Momiji
  a.add('moustache', 0.6, 0.2, 0.3, 0.14, (c) => {
    for (const s of [-1, 1]) {
      c.beginPath();
      c.moveTo(0.3, 0.15);
      c.bezierCurveTo(0.3 + s * 0.12, 0.2, 0.3 + s * 0.24, 0.12, 0.3 + s * 0.27, 0.02);
      c.bezierCurveTo(0.3 + s * 0.2, 0.08, 0.3 + s * 0.1, 0.08, 0.3, 0.1);
      c.fillStyle = '#7d9a4a';
      c.fill();
      c.strokeStyle = '#4a6328';
      c.lineWidth = 0.012;
      c.stroke();
    }
  });
  a.add('zzz', 0.2, 0.2, 0.1, 0.1, (c) => {
    c.beginPath();
    c.moveTo(0.04, 0.16);
    c.lineTo(0.16, 0.16);
    c.lineTo(0.04, 0.04);
    c.lineTo(0.16, 0.04);
    line(c, 0.03, '#ffffff');
  });
  // soft bushy brows (white, tinted: leafy green for Kazehiko, white for Grandpa Momiji)
  a.add('browsSoft', 0.5, 0.12, 0.25, 0.06, (c) => {
    for (const s of [-1, 1]) {
      c.beginPath();
      c.moveTo(0.25 + s * 0.06, 0.05);
      c.quadraticCurveTo(0.25 + s * 0.13, 0.11, 0.25 + s * 0.22, 0.05);
      line(c, 0.04, '#ffffff');
    }
  });
}
