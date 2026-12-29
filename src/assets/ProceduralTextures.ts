import * as T from 'three';
import { createRng } from '../core/shared';
import type { BallPattern, CourseId } from '../types';

type Painter = (ctx: CanvasRenderingContext2D, width: number, height: number) => void;

function paint(width: number, height: number, painter: Painter, linear = false) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  painter(canvas.getContext('2d')!, width, height);
  const texture = new T.CanvasTexture(canvas);
  texture.wrapS = texture.wrapT = T.RepeatWrapping;
  texture.anisotropy = 4;
  if (!linear) texture.colorSpace = T.SRGBColorSpace;
  return texture;
}

const fairways = {
  meadow:['#35a950', '#61c94a', '#35a950', '#61c94a'],
  islands:['#93bf35', '#bed747', '#afcf32', '#88bd37'],
  bastion:['#1b7f4b', '#338c40', '#389649', '#218149'],
  fork:['#339863', '#6bb952', '#6bb952', '#339863'],
  coliseum:['#76a543', '#a8c456', '#a8c456', '#76a543'],
};

function grass(roughness: boolean, theme:CourseId = 'meadow') {
  return paint(512, 512, (ctx, w, h) => {
    const rng = createRng(554);
    const colors = roughness ? ['#dcdcdc', '#fdfdfd', '#eeeeee', '#dadada'] :
      fairways[theme];
    colors.forEach((color, i) => {
      ctx.fillStyle = color;
      ctx.fillRect((i % 2) * w / 2, Math.floor(i / 2) * h / 2, w / 2, h / 2);
    });
    for (let i = 0; i < 24500; i++) {
      const x = rng.next() * w;
      const y = rng.next() * h;
      ctx.fillStyle = rng.next() > .5 ? '#ffffff29' : '#1030101a';
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(x + 2, y + 1);
      ctx.lineTo(x + rng.range(-2, 4), y - rng.range(1, 5));
      ctx.fill();
    }
  }, roughness);
}

function oak() {
  return paint(512, 128, (ctx, w, h) => {
    const rng = createRng(8);
    ctx.fillStyle = '#e28c42';
    ctx.fillRect(0, 0, w, h);
    for (let i = 0; i < 60; i++) {
      ctx.strokeStyle = rng.next() < .5 ? '#ffc06f70' : '#9a391831';
      ctx.lineWidth = rng.range(.5, 3.2);
      const y = rng.range(-2, h + 2);
      ctx.beginPath();
      for (let x = 0; x <= w; x += 2) {
        const a = (x / w) * Math.PI * 2;
        ctx.lineTo(x, y + 3 * Math.sin(a + y * .08) + 1.5 * Math.sin(2 * a + y * .14)
          + 6 * Math.exp(-(((x - 340) / 37) ** 2)) * Math.tanh((y - 55) / 9));
      }
      ctx.stroke();
    }
    ctx.fillStyle = '#c56e32';
    ctx.beginPath();
    ctx.ellipse(340, 54, 18, 3, 0, 0, Math.PI * 2);
    ctx.fill();
  });
}

function spot(ctx: CanvasRenderingContext2D, x: number, y: number, r: number, star: boolean) {
  ctx.beginPath();
  if (star) {
    for (let i = 0; i < 10; i++) {
      const a = i * Math.PI / 5;
      const radius = r * (i % 2 ? .5 : 1);
      ctx.lineTo(x + Math.sin(a) * radius, y - Math.cos(a) * radius);
    }
  } else ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.fill();
}

function dimples() {
  return paint(512, 256, (ctx, w, h) => {
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, w, h);
    for (let y = 8; y <= h; y += 16) {
      const lat = Math.sin(Math.PI * y / h);
      const n = Math.round(32 * lat);
      for (let i = 0; i < n; i++) {
        ctx.save();
        ctx.translate((i + (y % 32 === 8 ? .28 : .72)) * w / n, y);
        ctx.scale(1 / lat, 1);
        const grad = ctx.createRadialGradient(0, 0, .5, 0, 0, 7);
        grad.addColorStop(0, '#111');
        grad.addColorStop(1, '#fff');
        ctx.fillStyle = grad;
        spot(ctx, 0, 0, 7, false);
        ctx.restore();
      }
    }
  }, true);
}

function skin(pattern: BallPattern, color: string) {
  return paint(512, 256, (ctx, w, h) => {
    ctx.fillStyle = color;
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = '#fffdec';
    if (pattern === 'stripe') {
      ctx.fillRect(0, 104, w, 48);
      for (const y of [92, 159]) ctx.fillRect(0, y, w, 5);
    }
    if (pattern === 'dots' || pattern === 'star') {
      const star = pattern === 'star';
      const n = star ? 4 : 10;
      for (let j = -1; j <= 1; j++) {
        for (let i = 0; i <= n; i++) {
          spot(ctx, (i + (j ? .5 : 0)) * w / n, h / 2 + j * (star ? 75 : 40),
            star ? (j ? 24 : 43) : 11, star);
        }
      }
    }
  });
}

export class ProceduralTextures {
  readonly turf = grass(false);
  private readonly grounds = new Map<CourseId,T.Texture>([['meadow',this.turf]]);
  fairway(id:CourseId) {
    if (!this.grounds.has(id)) this.grounds.set(id,grass(false,id));
    return this.grounds.get(id)!;
  }
  readonly roughness = grass(true);
  readonly wood = oak();
  readonly dimples = dimples();
  readonly hazard = paint(256, 64, (ctx, w, h) => {
    ctx.fillStyle = '#ffcb13';
    ctx.fillRect(0, 0, w, h);
    ctx.transform(1, 0, -.5, 1, 0, 0);
    ctx.fillStyle = '#20273a';
    for (let x = 0; x <= w; x += 64) ctx.fillRect(x, 0, 32, h);
  });

  // Ball colours are user-selectable. Let the individual ball own its skin.
  ball(pattern: BallPattern, color: string) { return skin(pattern, color); }

  dispose() {
    for (const map of [...this.grounds.values(), this.roughness, this.wood, this.dimples, this.hazard]) map.dispose();
  }
}
