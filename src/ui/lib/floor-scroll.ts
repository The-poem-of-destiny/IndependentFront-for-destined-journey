/** 两种阅读模式互斥挂载。切回长分支时，前面各楼的正则帧和插画会陆续恢复高度。 */
const ROWS = ':scope > [data-floor-input], :scope > [data-floor]';
const BLOCKS = '.floor-heading, .beautified-narrative > *, .floor-summary, .floor-notice';

export function nearChatEnd(view: HTMLElement) {
  return view.scrollHeight - view.scrollTop - view.clientHeight < 96;
}

export function rememberFloorScroll(view: HTMLElement) {
  const top = view.getBoundingClientRect().top;
  // 正文顶部有留白，上一楼的边缘可能仍有几像素落在其中。
  const start = top + (parseFloat(getComputedStyle(view).paddingTop) || 0);
  const visible = (el: HTMLElement) => el.getBoundingClientRect().bottom > start;
  const rows = Array.from(view.querySelectorAll<HTMLElement>(ROWS));
  const row = rows.findIndex(visible);
  if (row < 0) return;
  const blocks = Array.from(rows[row].querySelectorAll<HTMLElement>(BLOCKS));
  const block = blocks.findIndex(visible);
  const target = blocks[block] ?? rows[row];
  return { row, block, offset: target.getBoundingClientRect().top - top };
}

export function restoreFloorScroll(
  view: HTMLElement,
  mark: ReturnType<typeof rememberFloorScroll>,
) {
  if (!mark) return;
  const row = view.querySelectorAll<HTMLElement>(ROWS)[mark.row];
  if (!row) return;
  const target = row.querySelectorAll<HTMLElement>(BLOCKS)[mark.block] ?? row;
  return alignFloorScroll(view, target, mark.offset);
}

/** 只校正布局变化造成的偏差。一旦玩家移动滚动条，就把控制权交还给浏览器。 */
export function alignFloorScroll(view: HTMLElement, target: HTMLElement, offset: number) {
  let expected = view.scrollTop;
  let observer: ResizeObserver | undefined;
  const previous = view.style.overflowAnchor;
  function stop() {
    if (!observer) return;
    observer.disconnect();
    observer = undefined;
    view.style.overflowAnchor = previous;
    view.removeEventListener('scroll', releaseOnScroll);
  }
  function releaseOnScroll() {
    if (Math.abs(view.scrollTop - expected) > 1) stop();
  }
  function align() {
    if (!view.contains(target)) return stop();
    const diff = target.getBoundingClientRect().top - view.getBoundingClientRect().top - offset;
    if (Math.abs(diff) > 0.5) view.scrollTop += diff;
    expected = view.scrollTop;
  }
  align();
  // 已在末尾时沿用 ChatFlow 的钉底行为，后续逐节推进仍能跟随正文。
  if (typeof ResizeObserver !== 'undefined' && !nearChatEnd(view)) {
    view.style.overflowAnchor = 'none';
    observer = new ResizeObserver(align);
    for (const row of view.querySelectorAll<HTMLElement>(ROWS)) {
      observer.observe(row);
      if (row.contains(target)) break;
    }
    view.addEventListener('scroll', releaseOnScroll, { passive: true });
  }
  return stop;
}
