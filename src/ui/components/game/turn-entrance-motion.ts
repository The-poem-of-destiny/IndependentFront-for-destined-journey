/** 借用原卡当前已解码的立绘。图片、视频、层级色和玩家的取景都只有一个来源。 */
type Media = HTMLImageElement | HTMLVideoElement;

function cameraFor(card: HTMLElement) {
  const media = card.querySelector<Media>('.portrait-media');
  if (!media) return;
  const video = media instanceof HTMLVideoElement;
  if (video ? media.readyState < 2 : !media.complete) return;
  const w = video ? media.videoWidth : media.naturalWidth;
  const h = video ? media.videoHeight : media.naturalHeight;
  if (!w || !h) return;
  // CharacterPortrait 使用同一个百分比焦点设置 object-position 和 transform-origin。
  const [x, y] = media.style.objectPosition.split(' ').map((v) => parseFloat(v) / 100);
  const scale = parseFloat(media.style.transform.slice('scale('.length)) || 1;
  const shots = [0.56, 0.1, 0.25].map((top, i) => ({
    x: 0.37 + Math.random() * 0.26,
    y: top + Math.random() * 0.18,
    pan: (i % 2 ? 1 : -1) * (0.06 + Math.random() * 0.08),
    zoom: 1.25 + i * 0.2,
  }));
  return { media, ratio: w / h, x, y, scale, shots };
}

const unit = (v: number) => Math.min(1, Math.max(0, v));
const mix = (a: number, b: number, progress: number) => a + (b - a) * progress;
function ease(time: number, start: number, end: number) {
  const p = unit((time - start) / (end - start));
  return p * p * (3 - 2 * p);
}

export function mountEntrance(stage: HTMLElement, animate: boolean, settled: () => void) {
  const card = stage.querySelector<HTMLElement>('.stage-card')!;
  const veil = stage.querySelector<HTMLElement>('.stage-veil')!;
  const shell = card.querySelector<HTMLElement>('.ill-shell');
  const portrait = card.querySelector<HTMLElement>('.entrance-portrait');
  const next = stage.querySelector<HTMLElement>('.stage-next')!;
  let width = 0,
    height = 0,
    sw = 0,
    sh = 0,
    pw = 0,
    ph = 0,
    fit = 1;

  // 测量未变换的布局，帧循环中只改透明度和变换。图像迟到时静态卡仍会重新适配。
  function resize() {
    if (!shell || !portrait) return;
    width = stage.clientWidth;
    height = stage.clientHeight;
    sw = shell.offsetWidth;
    sh = shell.offsetHeight;
    pw = portrait.offsetWidth;
    ph = portrait.offsetHeight;
    const space = Math.max(0, 2 * next.offsetTop - height - 16);
    fit = Math.min((width - 24) / sw, space / sh, 1.21);
    if (fit > 0) card.style.setProperty('--fit', String(fit));
  }
  const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(resize);
  observer?.observe(stage);
  if (shell) observer?.observe(shell);
  if (portrait) observer?.observe(portrait);
  resize();

  let frame = 0;
  let camera: ReturnType<typeof cameraFor>;
  const beat = parseFloat(getComputedStyle(stage).getPropertyValue('--motion-stagger-step')) || 36;
  const start = performance.now();

  function finish() {
    cancelAnimationFrame(frame);
    card.removeAttribute('data-camera');
    veil.style.removeProperty('opacity');
    card.style.removeProperty('opacity');
    for (const property of [
      'frame',
      'panel',
      'camera',
      'caption',
      'shine',
      'sweep',
      'detail',
      'nav',
    ])
      card.style.removeProperty('--' + property);
    camera = undefined;
    settled();
  }

  function draw(t: number, view: NonNullable<typeof camera>) {
    const { ratio, shots } = view;
    const open = ease(t, 9, 23);
    const zoom = ease(t, 59, 89);
    const move = ease(t, 100, 133);
    const reveal = ease(t, 106, 136);
    const strip = Math.min(width * 0.82, height * 1.19);
    const hero = Math.min(height * 0.82, (width * 0.82) / ratio);
    const w = mix(mix(strip * mix(0.65, 1, open), hero * ratio, zoom), pw * fit, move);
    const h = mix(
      mix(strip * (width < height ? 0.56 : 0.405) * mix(0.03, 1, open), hero, zoom),
      ph * fit,
      move,
    );

    // 居中的框向右展开，左栏随之向左移。两侧内容反向缩放，字形和立绘保持原比例。
    const sx = (w / fit + (sw - pw) * reveal) / sw;
    const sy = h / (ph * fit);
    const style = card.style;
    style.opacity = String(ease(t, 9, 19));
    style.setProperty('--frame', `scale(${sx}, ${sy})`);
    style.setProperty('--panel', `scaleX(${w / (pw * fit * sx)})`);
    style.setProperty('--caption', `scale(${1 / sx}, ${1 / sy}) translateY(${9 * (1 - reveal)}px)`);
    style.setProperty('--detail', String(ease(t, 112, 137)));
    style.setProperty('--nav', String(ease(t, 121, 143)));
    const sweep = unit((t - 73) / 27);
    style.setProperty('--shine', String(Math.sin(sweep * Math.PI) * 0.5));
    style.setProperty('--sweep', `translateX(${sweep * 230 - 115}%)`);

    // 三段随机特写。限制取景边缘，退出全身镜头时逐渐还原原卡的 object-fit: cover。
    const shot = shots[t < 35 ? 0 : t < 48 ? 1 : 2];
    const pan = t < 35 ? unit((t - 16) / 19) : t < 48 ? (t - 35) / 13 : unit((t - 48) / 18);
    const cover = Math.max(w, h * ratio) * mix(1, view.scale, move);
    const iw = Math.max(cover, mix(strip * shot.zoom * (1 + pan * 0.06), cover, zoom));
    const ih = iw / ratio;
    const x = mix(shot.x + shot.pan * (pan - 0.5), view.x, zoom);
    const y = mix(shot.y, view.y, zoom);
    const left = Math.min(0, Math.max(w - iw, w * mix(0.5, view.x, zoom) - iw * x));
    const top = Math.min(0, Math.max(h - ih, h * mix(0.5, view.y, zoom) - ih * y));
    style.setProperty(
      '--camera',
      `translate(${(100 * left) / w}%, ${(100 * top) / h}%) scale(${iw / w}, ${ih / h})`,
    );
  }

  function step(now: number) {
    const t = (now - start) / beat;
    veil.style.opacity = String(ease(t, 0, 17));
    // 在暗幕渐入期间等本地素材。选定无图分支后，不因下载完成而重播。
    if (t < 9) card.style.opacity = '0';
    else if (camera) {
      if (!card.contains(camera.media) || t >= 145 || !(fit > 0 && pw && ph)) return finish();
      draw(t, camera);
    } else if (t < 17 && fit > 0 && pw && ph && (camera = cameraFor(card))) {
      card.setAttribute('data-camera', '');
      draw(t, camera);
    } else if (t >= 41) return finish();
    else {
      card.style.opacity = String(ease(t, 17, 34));
      card.style.setProperty('--detail', String(ease(t, 18, 37)));
      card.style.setProperty('--nav', String(ease(t, 23, 40)));
    }
    frame = requestAnimationFrame(step);
  }
  if (animate && shell && portrait) step(start);
  else if (animate) finish();
  return {
    finish,
    destroy() {
      cancelAnimationFrame(frame);
      observer?.disconnect();
    },
  };
}
