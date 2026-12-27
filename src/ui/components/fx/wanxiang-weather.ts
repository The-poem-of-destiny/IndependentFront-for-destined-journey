import type { WanxiangWeather } from '../../lib/wanxiang';

export interface WanxiangWeatherProps {
  weather: WanxiangWeather;
  night: number;
  sunset: number;
  terrain?: string;
  side?: 'left' | 'right';
}

const tau = 2 * Math.PI;
const wrap = (n: number, size: number) => ((n % size) + size) % size;
const clamp = (n: number) => Math.min(1, Math.max(0, n));
const smooth = (n: number) => n * n * (3 - 2 * n);
const mix = (a: number, b: number, t: number) => a + (b - a) * t;

function randomFor(seed: number | string) {
  let s = 2166136261;
  for (const ch of String(seed)) s = Math.imul(s ^ ch.charCodeAt(0), 16777619);
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

// 只生成小尺寸的无缝云图。四个尺度的噪声叠出细碎的受光边和柔软的内阴影。
function vapor(seed: string, fog: boolean, front: boolean) {
  const rand = randomFor(seed);
  const surface = document.createElement('canvas');
  const w = 224,
    h = 88;
  surface.width = w;
  surface.height = h;
  const ctx = surface.getContext('2d');
  if (!ctx) return null;
  const image = ctx.createImageData(w, h);
  const density = new Float32Array(w * h);
  for (let octave = 0; octave < 4; octave++) {
    const cols = (front ? 3 : 5) << octave,
      rows = (fog ? 7 : 4) << octave;
    const grid = Float32Array.from({ length: cols * (rows + 1) }, rand);
    const weight = [0.54, 0.27, 0.13, 0.06][octave];
    for (let y = 0; y < h; y++) {
      const gy = (y / h) * rows,
        line = Math.floor(gy) * cols,
        dy = smooth(gy % 1);
      for (let x = 0; x < w; x++) {
        const gx = (x / w) * cols,
          col = Math.floor(gx),
          dx = smooth(gx % 1);
        const i = line + col,
          j = line + ((col + 1) % cols);
        density[y * w + x] +=
          weight * mix(mix(grid[i], grid[j], dx), mix(grid[i + cols], grid[j + cols], dx), dy);
      }
    }
  }
  for (let i = 0; i < density.length; i++) {
    const y = Math.floor(i / w) / h;
    const lift = density[Math.max(0, i - 2 * w)] - density[i];
    const lum = fog ? 203 + density[i] * 42 : (front ? 87 : 147) + 45 * y + 235 * lift;
    const edge = fog ? Math.sin(y * Math.PI) ** 2 : smooth(clamp((1 - y) * 3.3));
    const alpha = smooth(clamp((density[i] - (fog ? 0.24 : 0.3)) * 2.35));
    image.data[i * 4] = lum - 10;
    image.data[i * 4 + 1] = lum;
    image.data[i * 4 + 2] = lum + 12;
    image.data[i * 4 + 3] = 255 * edge * alpha;
  }
  ctx.putImageData(image, 0, 0);
  return surface;
}

/** 每栏只创建一批粒子，同一类云雾按需生成一次，换天气不重建画布。 */
export function createWeatherPainter(
  ctx: CanvasRenderingContext2D,
  side?: WanxiangWeatherProps['side'],
) {
  const seed = side === 'left' ? 42 : 43;
  const rand = randomFor(seed);
  const particles = Array.from({ length: 420 }, () => ({
    x: rand(),
    y: rand(),
    z: rand(),
    p: rand(),
    v: rand(),
    drift: rand(),
  }));
  const textures = new Map<string, HTMLCanvasElement | null>();
  let w = 0,
    h = 0,
    area = 0,
    clock = 0;
  let weather: WanxiangWeather;

  function halo(x: number, y: number, r: number, rgb: string, opacity: number) {
    const g = ctx.createRadialGradient(x, y, 0, x, y, r);
    g.addColorStop(0, 'rgba(' + rgb + ',' + opacity + ')');
    g.addColorStop(0.4, 'rgba(' + rgb + ',' + opacity * 0.38 + ')');
    g.addColorStop(1, 'rgba(' + rgb + ',0)');
    ctx.fillStyle = g;
    ctx.fillRect(x - r, y - r, 2 * r, 2 * r);
  }

  function dot(x: number, y: number, radius: number) {
    ctx.beginPath();
    ctx.arc(x, y, radius, 0, tau);
    ctx.fill();
  }

  function wisps(fog: boolean, front: boolean, opacity: number) {
    const key = (fog ? 'fog' : 'cloud') + Number(front);
    if (!textures.has(key)) textures.set(key, vapor(seed + ':' + key, fog, front));
    const tile = textures.get(key);
    if (!tile) return;
    const span = Math.max(280, Math.min(900, w * 1.5)),
      tall = h * (fog ? 0.95 : front ? 0.72 : 0.98);
    const speed = (front ? 8 : 3.3) * (weather === 'storm' ? 3 : 1);
    const left = -wrap(clock * speed + particles[front ? 5 : 3].x * span, span);
    const top = fog ? h * ((front ? 0.16 : -0.1) + Math.sin(clock * 0.14) * 0.055) : 0;
    ctx.globalAlpha = opacity;
    for (let x = left; x < w; x += span) ctx.drawImage(tile, x, top, span + 0.5, tall);
    ctx.globalAlpha = 1;
  }

  function sun({ night, sunset, terrain = '' }: WanxiangWeatherProps) {
    const x = (0.5 + (side === 'left' ? 1 : -1) * sunset * 0.28) * w;
    const sea = /海|洋|湿地|湖/.test(terrain);
    const forest = /林|草原|湿地/.test(terrain);
    halo(
      x,
      h * 0.15,
      Math.min(420, Math.hypot(w, h) * 0.66),
      night > 0.6 ? '148,192,255' : sunset > 0.52 ? '255,186,103' : '255,241,182',
      0.23 - night * 0.12,
    );
    for (let i = 0; i < Math.min(88, 7 + area / 4200); i++) {
      const a = particles[i],
        t = clock * (0.55 + a.v) + a.p * tau;
      const pulse = 0.5 + 0.5 * Math.sin(t * 1.7);
      const py = a.y * h,
        px = a.x * w;
      if (sea && a.y > 0.44) {
        const shine = pulse ** 5;
        ctx.fillStyle = 'rgba(255,245,205,' + shine * 0.83 + ')';
        ctx.fillRect(px - 4 * Math.sin(t), py + Math.cos(t), 1 + a.z * shine * 12, 0.55 + a.z);
      } else if (forest && a.y > 0.28 && a.z > 0.38) {
        const bx = px + 9 * Math.sin(0.75 * t),
          by = py + 7 * Math.cos(0.62 * t);
        const glow = (0.22 + 0.78 * pulse) * (0.45 + 0.55 * night);
        halo(bx, by, 5 + 6 * a.z, '248,229,108', glow * 0.58);
        ctx.fillStyle = 'rgba(255,248,159,' + glow + ')';
        dot(bx, by, 0.7 + a.z);
      } else if (night > 0.02) {
        ctx.fillStyle = 'rgba(230,244,255,' + night * (0.26 + 0.62 * pulse) + ')';
        dot(px, py, 0.38 + a.z ** 3 * 1.06);
      } else if (a.z > 0.5) {
        ctx.fillStyle = 'rgba(255,234,174,' + (0.14 + 0.44 * pulse) + ')';
        dot(px + 7 * Math.sin(t * 0.3), wrap(py - clock * (1.7 + a.z), h), a.z * 1.4);
      }
    }
  }

  function rain(storm: boolean) {
    const count = Math.min(particles.length, 12 + area / (storm ? 850 : 1920));
    const slant = storm ? 0.46 + Math.sin(clock * 1.8) * 0.043 : 0.145;
    ctx.strokeStyle = storm ? '#d9eeff' : '#bfddf4';
    ctx.lineCap = 'round';
    for (let i = 0; i < count; i++) {
      const a = particles[i],
        depth = 0.27 + a.z * 0.73;
      const target = h * (0.52 + a.y * 0.48);
      const speed = (storm ? 740 : 485) * (0.54 + depth * 0.62);
      const fall = target / speed;
      const cycle = clock / (fall + 0.19) + a.p;
      const dt = (cycle % 1) * (fall + 0.19);
      const end = a.x * w + Math.floor(cycle) * (a.v + 1) * 0.37 * w;
      if (dt < fall) {
        const y = dt * speed,
          x = wrap(end + (target - y) * slant, w);
        const len = depth * (storm ? 40 : 24);
        ctx.globalAlpha = (storm ? 0.64 : 0.59) * depth;
        ctx.lineWidth = 0.48 + depth * 0.94;
        ctx.beginPath();
        ctx.moveTo(x + len * slant, y - len);
        ctx.lineTo(x, y);
        ctx.stroke();
      } else if (a.drift < 0.54) {
        const spread = (dt - fall) / 0.19;
        const r = depth * (1 + spread * 13);
        ctx.lineWidth = 0.9;
        ctx.globalAlpha = 0.61 * depth * (1 - spread);
        ctx.beginPath();
        ctx.ellipse(wrap(end, w), target, r, r * 0.21, 0, 0, tau);
        ctx.stroke();
      }
    }
  }

  function snow() {
    const count = Math.min(260, 12 + area / 1260);
    ctx.fillStyle = '#f8fcff';
    for (let i = 0; i < count; i++) {
      const a = particles[i],
        depth = a.z ** 2;
      const t = clock * (0.52 + a.v * 0.7) + a.p * tau;
      const y = wrap(a.y * h + clock * (12 + 36 * depth), h + 12) - 6;
      const x =
        wrap(
          a.x * w -
            clock * (4 + 9 * depth) +
            Math.sin(t) * (3 + 9 * depth) +
            Math.sin(clock * 0.45) * 12,
          w + 12,
        ) - 6;
      const radius = 0.6 + depth * 2.4;
      if (a.z > 0.85) {
        ctx.globalAlpha = 0.16;
        dot(x, y, radius * 1.78);
      }
      ctx.globalAlpha = 0.46 + 0.47 * a.drift;
      dot(x, y, radius * (0.86 + 0.13 * Math.cos(t * 2)));
    }
  }

  return function paint(
    scene: WanxiangWeatherProps,
    width: number,
    height: number,
    seconds: number,
  ) {
    w = width;
    h = height;
    area = width * height;
    clock = seconds;
    weather = scene.weather;
    ctx.clearRect(0, 0, w, h);
    if (weather === 'unknown') return;
    if (weather === 'clear') sun(scene);
    else if (weather === 'fog') {
      wisps(true, false, 0.54);
      wisps(true, true, 0.62);
    } else if (weather === 'snow') {
      wisps(true, false, 0.22);
      snow();
    } else {
      const storm = weather === 'storm';
      wisps(false, false, storm ? 0.6 : 0.48);
      wisps(false, true, storm ? 0.7 : 0.42);
      if (storm || weather === 'rain') rain(storm);
    }
    ctx.globalAlpha = 1;
  };
}
