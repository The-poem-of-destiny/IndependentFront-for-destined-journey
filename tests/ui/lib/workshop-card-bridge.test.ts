/** @vitest-environment jsdom */
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  BEAUTIFIER_FRAME_MESSAGE_SOURCE as source,
  buildBeautifierFrameDocument,
  isBeautifierFrameMessage,
} from '@ui/lib/beautifier-frame';
import type { WorkshopFramePolicy } from '@ui/lib/workshop-card-bridge';
import { workshopTemplate } from '@ui/lib/workshop-template';

const bridgeId = 'bridge';
const hash = 'a'.repeat(43) + '=';
const options = {
  markup: '<div>星图</div>',
  bridgeId,
  scripts: 'block' as const,
  hardened: true,
  blockRemote: false,
};
function documentOf(workshop: WorkshopFramePolicy) {
  const outer = buildBeautifierFrameDocument({ ...options, workshop });
  const { inner } = JSON.parse(outer.match(/const config = (\{.*\});\n/)![1]) as { inner: string };
  return { inner, outer };
}

function runtime(workshop: WorkshopFramePolicy) {
  const { inner } = documentOf(workshop);
  const iframe = document.createElement('iframe');
  document.body.append(iframe);
  const child = iframe.contentWindow! as Window &
    typeof globalThis & {
      getVariables: (opt?: { type: string }) => {
        stat_data?: Record<string, unknown>;
        [key: string]: unknown;
      };
      insertOrAssignVariables: (patch: object, opt?: { type: string }) => boolean | Promise<never>;
      setMessageVar: (key: string, value: unknown) => boolean;
      getMessageVar: (key: string) => unknown;
      eventOn: (name: string, handler: (value: unknown) => void) => void;
      setChatInput: (text: string) => boolean;
      createChatMessages: (rows: { role: string; message: string }[]) => Promise<boolean>;
      __workshopImage: (url: string) => Promise<Blob | undefined> | Blob | undefined;
      setExtensionPrompt: (key: string, text: string, position: number, depth: number) => boolean;
      __workshopCapture: (key: string) => string;
      getCurrentCharacterName: () => string;
      setVariables: (data: object) => boolean;
      Mvu: { getMvuData: () => object; replaceMvuData: (value: object, opt: object) => boolean };
      TavernHelper: { getVariables: () => object };
    };
  Object.defineProperties(child, {
    ResizeObserver: {
      value: class {
        observe() {}
      },
    },
    requestAnimationFrame: {
      value: (handler: () => void) => {
        queueMicrotask(handler);
        return 1;
      },
    },
    TextEncoder: { value: TextEncoder },
  });
  const activation = { isActive: false };
  vi.spyOn(child.document, 'hasFocus').mockReturnValue(true);
  Object.defineProperty(child.navigator, 'userActivation', { value: activation });
  child.HTMLDialogElement.prototype.showModal = function () {
    this.open = true;
  };
  const post = vi.spyOn(child.parent, 'postMessage').mockImplementation(() => {});
  const makeUrl = vi.fn(() => 'blob:local');
  Object.defineProperty(child.URL, 'createObjectURL', { value: makeUrl, configurable: true });
  const bootstrap = inner.match(/<script nonce="[^"]+">\n([\s\S]*?)<\/script>/)![1];
  // jsdom 没有浏览器生成的可信点击，直接驱动捕获监听器，并保留普通事件的 isTrusted 检查。
  const events = vi.spyOn(child, 'addEventListener');
  child.Function(bootstrap)();
  const click = () => {
    activation.isActive = true;
    const listener = events.mock.calls.find(
      ([name, , capture]) => name === 'click' && capture === true,
    )?.[1];
    if (typeof listener !== 'function') throw new Error('缺少手势捕获监听器');
    listener.call(child, { isTrusted: true } as Event);
  };
  const message = (data: Record<string, unknown>, sender: Window = child.parent) => {
    child.dispatchEvent(
      new child.MessageEvent('message', { source: sender, data: { source, bridgeId, ...data } }),
    );
  };
  return { child, post, activation, click, makeUrl, message };
}
afterEach(() => {
  document.querySelectorAll('iframe').forEach((el) => el.remove());
  vi.restoreAllMocks();
});

describe('工坊卡片兼容桥', () => {
  const page = {
    url: 'https://example.org/status/index.html',
    kind: 'html' as const,
    source: '<main></main>',
  };
  const variables = JSON.stringify({
    message: { stat_data: { 主角: { 姓名: '原角色' } } },
    chat: { 位置: '甲' },
  });
  it('后台只在交互过的独立页面暂存变化，过期、撤回及超限替换均清除旧提议', async () => {
    const { child, post, click, message } = runtime({
      hashes: [hash],
      write: true,
      variables,
      resources: [page],
    });
    const stage = async (patch: object) => {
      await expect(child.insertOrAssignVariables(patch, { type: 'chat' })).rejects.toThrow(
        '手动保存',
      );
    };
    const pending = () => child.document.querySelector('button')?.textContent;
    await stage({ 位置: '乙' });
    expect(pending()).toBeUndefined();
    click();
    await new Promise((resolve) => setTimeout(resolve, 5));
    await stage({ 清单: [] });
    expect(pending()).toBeUndefined();
    await stage({ 位置: '乙' });
    expect(pending()).toBe('保存页面更改');
    child.document.querySelector('button')?.click();
    await stage({ 位置: '甲' });
    expect(pending()).toBeUndefined();
    await stage({ 位置: '乙' });
    await stage({ 位置: '长'.repeat(262120) });
    expect(pending()).toBeUndefined();
    expect(child.document.body.textContent).toContain('超出保存上限');
    await stage({ 位置: '丙' });
    expect(pending()).toBeTruthy();
    message({ type: 'workshop-state', variables: variables.replace('甲', '丁') });
    expect(pending()).toBeUndefined();
    expect(child.getVariables({ type: 'chat' })).toEqual({ 位置: '丁' });
    expect(post).not.toHaveBeenCalledWith(expect.objectContaining({ type: 'workshop-write' }), '*');
  });
  it('开局设定只拼到同一手势的玩家草稿，等待宿主确认接收才提示成功', async () => {
    const { child, post, click, message } = runtime({
      hashes: [hash],
      opening: true,
      write: true,
      variables,
      resources: [page],
    });
    const row = { role: 'user', message: '出发' };
    expect(await child.createChatMessages([row])).toBe(false);
    click();
    expect(await child.createChatMessages([{ ...row, role: 'assistant' }])).toBe(false);
    expect(
      child.Mvu.replaceMvuData({ stat_data: { 主角: { 姓名: '旅人' } } }, { type: 'message' }),
    ).toBe(false);
    expect(await child.createChatMessages([row])).toBe(true);
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(post).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'draft',
        text: '出发\n\n【开局角色设定】\n{"主角":{"姓名":"旅人"}}',
      }),
      '*',
    );
    expect(child.document.body.textContent).not.toContain('仅生成开局草稿');
    message({ type: 'workshop-draft', added: false });
    expect(child.document.body.textContent).toContain('暂时无法');
    click();
    expect(await child.createChatMessages([row])).toBe(true);
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(post).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'draft', text: '出发' }),
      '*',
    );
    message({ type: 'workshop-draft', added: true });
    expect(child.document.body.textContent).toContain('仅生成开局草稿');
    expect(child.getVariables().stat_data).toEqual({});
    expect(post).not.toHaveBeenCalledWith(expect.objectContaining({ type: 'workshop-write' }), '*');
  });
  it('页面图片只等待授权清单，排队中的图片与失败结果都由宿主结算', async () => {
    const urls = ['甲', '乙', '丙'].map((x) => 'https://example.org/' + x + '.png');
    const { child, message, post } = runtime({ hashes: [hash], images: true, imageUrls: urls });
    const timer = vi.spyOn(child, 'setTimeout');
    expect(child.__workshopImage('https://example.org/other.png')).toBeUndefined();
    const result = child.__workshopImage(urls[0]);
    expect(child.__workshopImage(urls[0])).toBe(result);
    expect(timer).not.toHaveBeenCalled();
    post.mockClear();
    message({ type: 'workshop-images-ready' });
    expect(post).toHaveBeenCalledWith(
      { source, bridgeId, type: 'workshop-decode', imageIndex: 0 },
      '*',
    );
    const img = child.document.createElement('img');
    img.src = urls[2];
    child.document.body.append(img);
    await Promise.resolve();
    expect(post).toHaveBeenCalledWith(
      { source, bridgeId, type: 'workshop-decode', imageIndex: 2 },
      '*',
    );
    const blob = new child.Blob(['map']);
    message({ type: 'workshop-image', url: urls[0], blob });
    expect(await result).toBe(blob);
    const failed = child.__workshopImage(urls[1]);
    message({ type: 'workshop-image', url: urls[1] });
    expect(await failed).toBeUndefined();
    message({ type: 'workshop-image', url: urls[2] });
    expect(child.__workshopImage(urls[2])).toBeUndefined();
  });
  it('只重定向真实的外层窗口，保留函数参数、局部节点和同名属性', () => {
    const { child } = runtime({ hashes: [hash] });
    const program = workshopTemplate(
      '<script>function paint(parent){const top=document.createElement("p");top.appendChild(document.createTextNode("标题"));parent.appendChild(top)}' +
        'paint(document.body);window.result=[parent.document===document,window.top.document===document,((self)=>self.parent.value)({parent:{value:3}})]</script>',
    );
    child.Function(program.scripts[0])();
    expect(child.document.body.textContent).toContain('标题');
    expect(Reflect.get(child, 'result')).toEqual([true, true, 3]);
    const frameApi = workshopTemplate(
      '<script>if (iframe_events) window.frameResult = window.parent.document.getElementById(window.frameElement.id) === window.frameElement</script>',
    );
    child.Function(frameApi.scripts[0])();
    expect(Reflect.get(child, 'frameResult')).toBe(true);
  });
  it('固定脚本摘要在两层生效，维持禁外网、禁内联事件、禁共享存储', () => {
    const workshop = { hashes: [hash, "bad' 'unsafe-eval"], stat: '{"主角":"</script>"}' };
    const { inner, outer } = documentOf(workshop);
    for (const frame of [outer, inner]) {
      const csp = frame.match(/Content-Security-Policy" content="([^"]+)"/)![1];
      expect(csp).toContain("'sha256-" + hash + "'");
      expect(csp).toContain("connect-src 'none'");
      expect(csp).toContain("script-src-attr 'none'");
      expect(csp).toContain('img-src data: blob:');
      expect(csp).not.toMatch(/unsafe-eval|https?:|wss?:/);
    }
    expect(inner).toContain('const __beautifierSharedStorage = false');
    expect(inner).not.toContain('主角\\":\\"</script>');
    expect(inner).toContain('id="send_textarea" hidden');
    expect(() => buildBeautifierFrameDocument({ ...options, hardened: false, workshop })).toThrow();
    expect(() =>
      buildBeautifierFrameDocument({ ...options, scripts: 'allow', workshop }),
    ).toThrow();
    const { inner: untrusted } = documentOf({ hashes: [], configure: true });
    expect(untrusted).not.toContain('id="send_textarea"');
    expect(untrusted).not.toContain('sha256-');
    expect(untrusted).toContain('event.isTrusted');
  });
  it('读取只给新副本，只认当前会话宿主更新，未授权时拒绝后补数据', () => {
    const { child, message } = runtime({ hashes: [hash], stat: '{"命运点数":88}' });
    child.getVariables().stat_data!.命运点数 = 0;
    expect(child.setVariables({ 命运点数: 1 })).toBe(false);
    const next = { type: 'workshop-state', stat: '{"命运点数":66}' };
    message(next, child);
    message({ ...next, bridgeId: '过期' });
    expect(child.Mvu.getMvuData()).toEqual({ stat_data: { 命运点数: 88 } });
    message(next);
    expect(child.TavernHelper.getVariables()).toEqual({ stat_data: { 命运点数: 66 } });
    const locked = runtime({ hashes: [hash] });
    locked.message(next);
    expect(locked.child.getVariables()).toEqual({});
  });
  it('草稿只在用户激活时提出一次，连续 input / change 不重复，不能回读宿主输入', async () => {
    const { child, post, click } = runtime({ hashes: [hash] });
    const area = child.document.createElement('textarea');
    area.id = 'send_textarea';
    child.document.body.append(area);
    const fire = () => {
      area.value = '看星图';
      area.dispatchEvent(new child.Event('input', { bubbles: true }));
      area.dispatchEvent(new child.Event('change', { bubbles: true }));
    };
    post.mockClear();
    fire();
    expect(post).not.toHaveBeenCalled();
    click();
    fire();
    expect(area.value).toBe('');
    await vi.waitFor(() =>
      expect(post.mock.calls.filter(([m]) => m.type !== 'height')).toEqual([
        [{ source, bridgeId, type: 'draft', text: '看星图' }, '*'],
      ]),
    );
  });
  it('点击过后浏览器仍激活，后台定时器和合成点击也不能开启保存或追加草稿', async () => {
    const { child, click, activation, post } = runtime({
      hashes: [hash],
      variables: JSON.stringify({ message: {}, chat: {} }),
      write: true,
    });
    click();
    await new Promise<void>((resolve) => child.setTimeout(resolve, 0));
    expect(activation.isActive).toBe(true);
    child.document.body.click();
    expect(child.setMessageVar('默认值', 1)).toBe(false);
    expect(child.setChatInput('自动追加')).toBe(false);
    await expect(child.insertOrAssignVariables({ 默认值: 1 })).rejects.toThrow('手动保存');
    expect(child.getMessageVar('默认值')).toBeUndefined();
    expect(
      post.mock.calls.filter(([m]) => m.type.startsWith('workshop-') || m.type === 'draft'),
    ).toEqual([]);
  });
  it.each(['setTimeout', 'setInterval'] as const)(
    '手势前注册的 %s 不能混入待确认的操作或覆盖已选择的草稿',
    async (schedule) => {
      const variables = JSON.stringify({ message: {}, chat: {} });
      const { child, click, post } = runtime({ hashes: [hash], variables, write: true });
      const background = new Promise<boolean[]>((resolve) => {
        const id = child[schedule](() => {
          child.clearInterval(id);
          const value = child.setMessageVar('后台', 1);
          queueMicrotask(() => resolve([value, child.setChatInput('后台')]));
        }, 10);
      });
      click();
      child.setMessageVar('手动', 1);
      child.setChatInput('保留选择');
      expect(await background).toEqual([false, false]);
      await vi.waitFor(() =>
        expect(post.mock.calls.filter(([m]) => m.type === 'workshop-write')).toEqual([
          [
            {
              source,
              bridgeId,
              type: 'workshop-write',
              before: variables,
              after: JSON.stringify({ message: { 手动: 1 }, chat: {} }),
              text: '保留选择',
            },
            '*',
          ],
        ]),
      );
    },
  );
  it.each([true, false])('一次操作中的异步写入与草稿同批确认，先填草稿 %s', async (first) => {
    const variables = JSON.stringify({ message: { stat_data: { 命运点数: 10 } }, chat: {} });
    const { child, click, post, message } = runtime({
      hashes: [hash],
      variables,
      write: true,
    });
    click();
    post.mockClear();
    if (first) child.setChatInput('沿河前往');
    child.setMessageVar('stat_data.命运点数', 5);
    await new Promise<void>((resolve) => child.setTimeout(resolve, 10));
    await child.insertOrAssignVariables({ 已记录: true }, { type: 'chat' });
    if (!first) child.setChatInput('沿河前往');
    expect(child.getMessageVar('stat_data.命运点数')).toBe(5);
    const changes = () => post.mock.calls.map(([m]) => m).filter((m) => m.type !== 'height');
    await vi.waitFor(() => expect(changes()).toHaveLength(1));
    const after = JSON.stringify({
      message: { stat_data: { 命运点数: 5 } },
      chat: { 已记录: true },
    });
    expect(changes()).toEqual([
      { source, bridgeId, type: 'workshop-write', before: variables, after, text: '沿河前往' },
    ]);
    expect(child.setChatInput('正在保存')).toBe(false);
    message({ type: 'workshop-saved', variables: after });
    expect(child.getVariables({ type: 'chat' })).toEqual({ 已记录: true });
  });
  it('发起写入的卡片在宿主提交后只广播一次规范化的实际状态', async () => {
    const variables = JSON.stringify({ message: { stat_data: {} }, chat: {} });
    const { child, click, post, message } = runtime({
      hashes: [hash],
      variables,
      write: true,
    });
    const changed = vi.fn();
    child.eventOn('variable_update_ended', changed);
    click();
    child.setMessageVar('stat_data.物品', { 名称: '车票' });
    await vi.waitFor(() =>
      expect(post.mock.calls.some(([m]) => m.type === 'workshop-write')).toBe(true),
    );
    const stored = { stat_data: { 物品: { 名称: '车票', 数量: 1 } } };
    const actual = JSON.stringify({ message: stored, chat: {} });
    message({ type: 'workshop-state', variables: actual });
    expect(changed).not.toHaveBeenCalled();
    message({ type: 'workshop-saved', variables: actual });
    expect(changed).toHaveBeenCalledExactlyOnceWith(stored);
    expect(child.getVariables()).toEqual(stored);
  });
  it('其他变量域在单张卡片内隔离，危险路径不能投影为消息数据', () => {
    const { child } = runtime({ hashes: [hash], stat: '{"主角":{"姓名":"行者"}}' });
    for (const type of ['character', 'global', 'script', 'world']) {
      expect(child.insertOrAssignVariables({ label: type }, { type })).toBe(true);
    }
    for (const type of ['character', 'global', 'script', 'world'])
      expect(child.getVariables({ type })).toEqual({ label: type });
    expect(child.getVariables().label).toBeUndefined();
    expect(child.getMessageVar('stat_data.主角.姓名')).toBe('行者');
    expect(child.getMessageVar('constructor')).toBeUndefined();
    expect(child.setMessageVar('stat_data.__proto__.name', 1)).toBe(false);
    const other = runtime({ hashes: [hash] });
    expect(other.child.getVariables({ type: 'global' })).toEqual({});
  });
  it('未点击时的默认值初始化不打断脚本，也不让等待保存的脚本误判成功', async () => {
    const { child, post } = runtime({ hashes: [hash], write: true });
    const record = { label: '初始' };
    const opt = { type: 'chat' };
    expect(() => {
      void child.insertOrAssignVariables(record, opt);
    }).not.toThrow();
    await expect(child.insertOrAssignVariables(record, opt)).rejects.toThrow('手动保存');
    expect(child.getVariables(opt)).toEqual({});
    expect(post.mock.calls.some(([m]) => m.type === 'workshop-write')).toBe(false);
  });
  it('不能通过捕获内容结束引导脚本，支持命名和两位数回退', () => {
    const input = '</script><script>bad()</script>';
    const policy = {
      hashes: [hash],
      match: { source: '原文', captures: [input], groups: { name: '命名槽' } },
    };
    expect(documentOf(policy).inner).not.toContain(input);
    const { child, post } = runtime(policy);
    expect(child.__workshopCapture('1')).toBe(input);
    expect(child.__workshopCapture('10')).toBe(input + '0');
    expect(child.__workshopCapture('2')).toBe('$2');
    expect(child.__workshopCapture('<name>')).toBe('命名槽');
    expect(child.__workshopCapture('&')).toBe('原文');
    expect(child.__workshopCapture('0')).toBe('原文');
    expect(child.__workshopCapture('user')).toBe('玩家');
    const named = runtime({ ...policy, stat: JSON.stringify({ 主角: { 姓名: '旅人' } }) });
    expect(named.child.__workshopCapture('user')).toBe('旅人');
    const created = runtime({
      ...policy,
      stat: JSON.stringify({ 主角: { 姓名: '渡客' } }),
      variables: JSON.stringify({ message: { stat_data: { 主角: {} } }, chat: {} }),
    });
    expect(created.child.__workshopCapture('user')).toBe('渡客');
    expect(created.child.getCurrentCharacterName()).toBe('渡客');
    expect(created.child.getMessageVar('stat_data.主角.姓名')).toBeUndefined();
    post.mockClear();
    expect(child.setExtensionPrompt('背景', '后续', 0, 0)).toBe(false);
    expect(post).not.toHaveBeenCalled();
    const approved = runtime({ ...policy, prompts: true });
    expect(approved.child.setExtensionPrompt('背景', '后续', 0, 1)).toBe(true);
    expect(approved.post).toHaveBeenCalledWith(
      { source, bridgeId, type: 'workshop-prompt', key: '背景', text: '后续', depth: 1 },
      '*',
    );
  });
  it('扩展弹窗前结束透明入场，保留遮罩、循环、退场和暂停动画', () => {
    const { child, post, activation } = runtime({ hashes: [hash] });
    const dialog = child.document.createElement('dialog');
    const fade = (from: number, to: number, iterations = 1) => ({
      playState: 'running',
      playbackRate: 1,
      effect: {
        target: dialog,
        pseudoElement: '',
        getTiming: () => ({ iterations }),
        getComputedTiming: () => ({ endTime: 200 * iterations }),
        getKeyframes: () => [{ opacity: String(from) }, { opacity: String(to) }],
      },
      finish: vi.fn(),
    });
    const enter = fade(0, 1);
    const backdrop = fade(0, 1);
    backdrop.effect.pseudoElement = '::backdrop';
    const other = [
      backdrop,
      fade(0, 1, Infinity),
      fade(1, 0),
      fade(0.5, 1),
      { ...fade(0, 1), playState: 'paused' },
    ];
    Object.defineProperty(dialog, 'getAnimations', { value: () => [enter, ...other] });
    activation.isActive = true;
    post.mockClear();
    dialog.showModal();
    expect(dialog.open).toBe(true);
    expect(enter.finish).toHaveBeenCalledOnce();
    for (const animation of other) expect(animation.finish).not.toHaveBeenCalled();
    expect(post).toHaveBeenCalledWith({ source, bridgeId, type: 'dialog', open: true }, '*');
    dialog.dispatchEvent(new child.Event('close'));
    expect(post).toHaveBeenCalledWith({ source, bridgeId, type: 'dialog', open: false }, '*');
  });
  it('图像逐张生效，未使用的不创建地址，动态样式和静态图片都能显示', async () => {
    const { child, makeUrl, message } = runtime({ hashes: [], configure: true, images: true });
    const doc = child.document;
    const url = 'https://example.org/map.png';
    const img = doc.createElement('img');
    img.src = url;
    doc.body.append(img);
    const data = { type: 'workshop-image', url, blob: new child.Blob(['img']) };
    message({ ...data, bridgeId: '旧会话' });
    message(data, child);
    message({ ...data, url: 'https://example.org/other.png' });
    await Promise.resolve();
    expect(makeUrl).not.toHaveBeenCalled();
    message(data);
    await Promise.resolve();
    expect(img.getAttribute('src')).toBe('blob:local');
    const style = doc.createElement('style');
    style.textContent = 'div {background-image:url("' + url + '")}';
    doc.head.append(style);
    const div = doc.createElement('div');
    doc.body.append(div);
    div.style.backgroundImage = 'url("' + url + '")';
    await Promise.resolve();
    expect(style.textContent).toContain('blob:local');
    expect(div.style.backgroundImage).toContain('blob:local');
    expect(makeUrl).toHaveBeenCalledOnce();
  });
  it('拒绝非法动作、跨会话、过长文本和帧自选下载请求', () => {
    const valid = (data: object) =>
      isBeautifierFrameMessage({ source, bridgeId, ...data }, bridgeId);
    expect(valid({ type: 'draft', text: '看星图' })).toBe(true);
    expect(valid({ type: 'dialog', open: true })).toBe(true);
    for (const value of [
      { type: 'draft', text: '  ' },
      { type: 'draft', text: '长'.repeat(4097) },
      { type: 'draft', text: 123 },
      { type: 'dialog', open: 1 },
      { type: 'configure', bridgeId: 'old' },
      { type: 'workshop-image', url: 'https://example.org/new.png' },
      { type: 'workshop-decode', imageIndex: -1 },
      { type: 'workshop-decode', imageIndex: 1.5 },
      { type: 'workshop-decode', url: 'https://example.org/new.png' },
      { type: 'send' },
      { type: 'setVariables' },
    ]) {
      expect(valid(value)).toBe(false);
    }
  });
});
