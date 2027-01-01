/** @vitest-environment jsdom */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';
import { ref } from 'vue';
import type { WorkshopCard } from '@ui/lib/workshop-cards';
import type { BeautifierStorageMutation } from '../../../../src/ui/lib/beautifier-frame';
import BeautifierFrame from '../../../../src/ui/components/game/BeautifierFrame.vue';

const storage = vi.hoisted(() => ({
  entries: [] as [string, string][],
  listener: null as ((mutations: readonly BeautifierStorageMutation[]) => void) | null,
  open: vi.fn(),
  commit: vi.fn(),
  close: vi.fn(),
}));

vi.mock('../../../../src/ui/lib/beautifier-storage', () => ({
  openBeautifierStorageSession: storage.open,
}));

function apply(mutations: readonly BeautifierStorageMutation[]): void {
  const values = new Map(storage.entries);
  for (const mutation of mutations) {
    if (mutation.kind === 'clear') values.clear();
    else if (mutation.kind === 'remove') values.delete(mutation.key);
    else values.set(mutation.key, mutation.value);
  }
  storage.entries = [...values.entries()];
}

function bridgeId(srcdoc: string): string {
  const literal = srcdoc.match(/const bridgeId = ("[^"]+");/)?.[1];
  if (!literal) throw new Error('Missing bridge id');
  return JSON.parse(literal) as string;
}

async function mountFrame() {
  const wrapper = mount(BeautifierFrame, {
    attachTo: document.body,
    props: {
      markup: '<script>window.loadedTheme=localStorage.getItem("theme")</script>',
      ruleName: 'Storage rule',
    },
  });
  expect(wrapper.find('iframe').exists()).toBe(false);
  await flushPromises();
  return wrapper;
}

describe('BeautifierFrame persistent storage bridge', () => {
  beforeEach(() => {
    storage.entries = [['theme', 'night']];
    storage.listener = null;
    storage.open.mockReset();
    storage.commit.mockReset();
    storage.close.mockReset();
    storage.commit.mockImplementation(async (mutations: readonly BeautifierStorageMutation[]) => {
      apply(mutations);
    });
    storage.open.mockImplementation(
      async (listener: (mutations: readonly BeautifierStorageMutation[]) => void) => {
        storage.listener = listener;
        return {
          snapshot: () => storage.entries.map(([key, value]) => [key, value] as const),
          commit: storage.commit,
          close: storage.close,
        };
      },
    );
  });

  it('waits for hydration and embeds the shared snapshot before authored scripts', async () => {
    const wrapper = await mountFrame();
    const iframe = wrapper.get('iframe');
    const srcdoc = iframe.attributes('srcdoc')!;

    expect(srcdoc.indexOf('[[' + '"theme","night"' + ']]')).toBeLessThan(
      srcdoc.indexOf('window.loadedTheme'),
    );
    expect(iframe.attributes('sandbox')).toBe('allow-scripts');
    expect(iframe.attributes()).toHaveProperty('credentialless');

    wrapper.unmount();
    expect(storage.close).toHaveBeenCalledOnce();
  });

  it('persists a frame mutation without replacing or reloading the iframe document', async () => {
    const wrapper = await mountFrame();
    const iframe = wrapper.get('iframe');
    const element = iframe.element as HTMLIFrameElement;
    const initialSrcdoc = iframe.attributes('srcdoc')!;
    const postMessage = vi.spyOn(element.contentWindow!, 'postMessage');
    const id = bridgeId(initialSrcdoc);
    const mutations = [{ kind: 'set', key: 'font', value: 'large' }] as const;

    window.dispatchEvent(
      new MessageEvent('message', {
        source: element.contentWindow,
        data: {
          source: 'fated-poem-beautifier',
          bridgeId: id,
          type: 'storage-mutate',
          sequence: 1,
          mutations,
        },
      }),
    );
    await flushPromises();

    expect(storage.commit).toHaveBeenCalledWith(mutations);
    expect(wrapper.get('iframe').element).toBe(element);
    expect(wrapper.get('iframe').attributes('srcdoc')).toBe(initialSrcdoc);
    expect(postMessage).toHaveBeenCalledWith(
      expect.objectContaining({ bridgeId: id, type: 'storage-sync', mutations }),
      '*',
    );

    wrapper.unmount();
  });

  it('fans peer commits into the live mirror without rebuilding srcdoc', async () => {
    const wrapper = await mountFrame();
    const iframe = wrapper.get('iframe');
    const element = iframe.element as HTMLIFrameElement;
    const initialSrcdoc = iframe.attributes('srcdoc')!;
    const postMessage = vi.spyOn(element.contentWindow!, 'postMessage');
    const mutations = [{ kind: 'remove', key: 'theme' }] as const;
    apply(mutations);

    storage.listener?.(mutations);
    await flushPromises();

    expect(wrapper.get('iframe').element).toBe(element);
    expect(wrapper.get('iframe').attributes('srcdoc')).toBe(initialSrcdoc);
    expect(postMessage).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'storage-sync', mutations }),
      '*',
    );

    wrapper.unmount();
  });

  describe('加固档（relay 牢笼）', () => {
    async function mountHardened(scripts: 'allow' | 'block' = 'allow', workshop?: WorkshopCard) {
      const wrapper = mount(BeautifierFrame, {
        attachTo: document.body,
        props: {
          markup: '<div>card</div>',
          ruleName: 'Hardened rule',
          hardened: true,
          scripts,
          workshop,
        },
      });
      await flushPromises();
      const iframe = wrapper.get('iframe');
      const element = iframe.element as HTMLIFrameElement;
      const srcdoc = iframe.attributes('srcdoc')!;
      const config = JSON.parse(srcdoc.match(/const config = (\{.*\});\n/)![1]) as {
        channel: string;
        link: string;
      };
      return { wrapper, element, srcdoc, id: config.channel, link: config.link };
    }

    function fromFrame(element: HTMLIFrameElement, data: Record<string, unknown>): void {
      // relay 模式下宿主看到的来源是牢笼窗口 —— 正是这个 iframe 元素的 contentWindow。
      window.dispatchEvent(new MessageEvent('message', { source: element.contentWindow, data }));
    }

    it('工坊完整文档展开后可缩回实际内容高度，保留其他文档的最低高度', async () => {
      const { wrapper } = await mountHardened('block', { projectId: 'map', hashes: [] });
      await wrapper.setProps({ ruleName: '旅行日志' });
      expect(wrapper.get('iframe').attributes('title')).toBe('工坊内容：旅行日志');
      await wrapper.setProps({ markup: '<html><body><details>正文</details></body></html>' });
      const resize = async (height: number) => {
        const iframe = wrapper.get('iframe');
        const id = JSON.parse(
          iframe.attributes('srcdoc')!.match(/const config = (\{.*\});\n/)![1],
        ).channel;
        fromFrame(iframe.element as HTMLIFrameElement, {
          source: 'fated-poem-beautifier',
          bridgeId: id,
          type: 'height',
          height,
        });
        await flushPromises();
        return (iframe.element as HTMLIFrameElement).style.height;
      };
      expect(await resize(690)).toBe('690px');
      expect(await resize(95)).toBe('95px');
      await wrapper.setProps({ workshop: undefined });
      expect(wrapper.get('iframe').attributes('title')).toBe('美化内容：旅行日志');
      expect(await resize(95)).toBe('240px');
      wrapper.unmount();
    });

    it('只含固定事件的工坊规则也能读取当前匹配并打开卡内弹窗', async () => {
      const { wrapper } = await mountHardened('block', {
        projectId: 'map',
        hashes: [],
        handlers: ['a'.repeat(43) + '='],
      });
      await wrapper.setProps({
        match: {
          kind: 'match',
          ruleId: 'test',
          ruleName: '星图',
          occurrence: 0,
          origin: 'rule',
          source: '原始匹配',
          captures: ['星图内容'],
          replacement: '<button>打开</button>',
        },
      });
      const iframe = wrapper.get('iframe').element as HTMLIFrameElement;
      const config = JSON.parse(iframe.srcdoc.match(/const config = (\{.*\});\n/)![1]);
      expect(config.inner).toContain('星图内容');
      const header = { source: 'fated-poem-beautifier', bridgeId: config.channel };
      fromFrame(iframe, { ...header, type: 'ready' });
      iframe.focus();
      fromFrame(iframe, { ...header, type: 'dialog', open: true });
      await flushPromises();
      expect(iframe.dataset.workshopDialog).toBe('true');
      wrapper.unmount();
    });

    it('只接受已就绪、获得焦点的当前工坊帧，弹窗关闭恢复卡片高度，撤权换窗口', async () => {
      const draft = vi.fn();
      const { wrapper, id, element } = await mountHardened('block', {
        projectId: 'map',
        hashes: ['a'.repeat(43) + '='],
        draft,
      });
      const message = {
        source: 'fated-poem-beautifier',
        bridgeId: id,
        type: 'draft',
        text: '去观星',
      };
      const original = element.style.height;
      const viewport = element.parentElement!;
      viewport.classList.add('chat-messages');
      Object.defineProperty(viewport, 'clientHeight', { value: 600, configurable: true });
      fromFrame(element, message);
      fromFrame(element, { ...message, type: 'ready' });
      fromFrame(element, message);
      expect(draft).not.toHaveBeenCalled();
      element.focus();
      fromFrame(element, { ...message, bridgeId: 'old' });
      window.dispatchEvent(new MessageEvent('message', { source: window, data: message }));
      fromFrame(element, { ...message, type: 'dialog', open: true });
      await flushPromises();
      expect(element.style.height).toBe('536px');
      fromFrame(element, { ...message, type: 'height', height: 999 });
      fromFrame(element, { ...message, type: 'dialog', open: false });
      fromFrame(element, message);
      await flushPromises();
      expect(element.style.height).toBe(original);
      expect(draft).toHaveBeenCalledExactlyOnceWith('去观星');
      const oldWindow = element.contentWindow;
      await wrapper.setProps({ workshop: undefined });
      const next = wrapper.get('iframe').element as HTMLIFrameElement;
      expect(next).not.toBe(element);
      next.focus();
      window.dispatchEvent(new MessageEvent('message', { source: oldWindow, data: message }));
      expect(draft).toHaveBeenCalledOnce();
      expect(storage.open).not.toHaveBeenCalled();
      wrapper.unmount();
    });

    it('已就绪的卡片按张收到图片与最新状态，楼层刷新不重载，撤权后拒收迟到资源', async () => {
      const stat = ref('{"命运点数":9}');
      const images = vi.fn<(send: (url: string, blob: Blob) => void) => void>();
      const { wrapper, id, element } = await mountHardened('block', {
        projectId: 'map',
        hashes: ['a'.repeat(43) + '='],
        images,
        stat: () => stat.value,
      });
      const post = vi.spyOn(element.contentWindow!, 'postMessage');
      const ready = { source: 'fated-poem-beautifier', bridgeId: id, type: 'ready' };
      stat.value = '{"命运点数":8}';
      await flushPromises();
      expect(images).not.toHaveBeenCalled();
      fromFrame(element, ready);
      fromFrame(element, ready);
      expect(images).toHaveBeenCalledOnce();
      expect(post).toHaveBeenCalledWith(
        expect.objectContaining({ type: 'workshop-state', stat: stat.value }),
        '*',
      );
      stat.value = '{"命运点数":7}';
      await flushPromises();
      expect(post).toHaveBeenCalledWith(
        expect.objectContaining({ type: 'workshop-state', stat: stat.value }),
        '*',
      );
      expect(wrapper.get('iframe').element).toBe(element);
      const send = images.mock.calls[0][0];
      const blob = new Blob(['x']);
      send('https://example.org/first.png', blob);
      expect(post).toHaveBeenCalledWith(
        expect.objectContaining({
          type: 'workshop-image',
          url: 'https://example.org/first.png',
          blob,
        }),
        '*',
      );
      await wrapper.setProps({ workshop: undefined });
      const next = wrapper.get('iframe').element as HTMLIFrameElement;
      const nextPost = vi.spyOn(next.contentWindow!, 'postMessage');
      send('https://example.org/late.png', blob);
      expect(nextPost).not.toHaveBeenCalled();
      wrapper.unmount();
    });

    it('页面只能按序号解码本规则的清单图，切换文档清除等待任务', async () => {
      const session = { decode: vi.fn(), stop: vi.fn() };
      const url = 'https://example.org/map.avif';
      const { wrapper, element, id } = await mountHardened('block', {
        projectId: 'page',
        hashes: ['a'.repeat(43) + '='],
        imageUrls: [url],
        images: () => session,
      });
      const message = { source: 'fated-poem-beautifier', bridgeId: id };
      fromFrame(element, { ...message, type: 'ready' });
      fromFrame(element, { ...message, type: 'workshop-decode', imageIndex: 1 });
      fromFrame(element, { ...message, type: 'workshop-decode', imageIndex: 0, bridgeId: 'old' });
      expect(session.decode).not.toHaveBeenCalled();
      fromFrame(element, {
        ...message,
        type: 'workshop-decode',
        imageIndex: 0,
        url: 'https://example.org/other.avif',
      });
      expect(session.decode).toHaveBeenCalledWith(url);
      await wrapper.setProps({ workshop: undefined });
      expect(session.stop).toHaveBeenCalledOnce();
      wrapper.unmount();
    });

    it('复用组件换作品时，旧窗口不会收到新作品获准读取的角色状态', async () => {
      const hashes = ['a'.repeat(43) + '='];
      const { wrapper, element, id } = await mountHardened('block', { projectId: 'a', hashes });
      const oldPost = vi.spyOn(element.contentWindow!, 'postMessage');
      fromFrame(element, { source: 'fated-poem-beautifier', bridgeId: id, type: 'ready' });
      const stat = ref('{"命运点数":12}');
      await wrapper.setProps({ workshop: { projectId: 'b', hashes, stat: () => stat.value } });
      const next = wrapper.get('iframe').element as HTMLIFrameElement;
      expect(next).not.toBe(element);
      expect(oldPost).not.toHaveBeenCalledWith(
        expect.objectContaining({ type: 'workshop-state' }),
        '*',
      );
      const nextPost = vi.spyOn(next.contentWindow!, 'postMessage');
      const config = JSON.parse(next.srcdoc.match(/const config = (\{.*\});\n/)![1]);
      fromFrame(next, { source: 'fated-poem-beautifier', bridgeId: config.channel, type: 'ready' });
      stat.value = '{"命运点数":11}';
      await flushPromises();
      expect(nextPost).toHaveBeenCalledWith(
        expect.objectContaining({ type: 'workshop-state', stat: stat.value }),
        '*',
      );
      wrapper.unmount();
    });

    it('写入切换忙碌状态时工坊文档和待提交的操作保持有效，右键按实时开关转发', async () => {
      const commit = vi.fn(async (_message, _before, _after, current: () => boolean) => {
        await wrapper.setProps({ forwardContextMenu: false });
        currentInTransaction = current();
      });
      let currentInTransaction = false;
      const { wrapper, element, id, srcdoc } = await mountHardened('block', {
        projectId: 'map',
        hashes: ['a'.repeat(43) + '='],
        variables: () => '{}',
        commit,
      });
      await wrapper.setProps({ messageId: '当前楼', forwardContextMenu: true });
      const iframe = wrapper.get('iframe').element as HTMLIFrameElement;
      expect(iframe).not.toBe(element);
      const doc = iframe.srcdoc;
      expect(doc).not.toBe(srcdoc);
      const next = JSON.parse(doc.match(/const config = (\{.*\});\n/)![1]).channel;
      expect(next).not.toBe(id);
      const header = { source: 'fated-poem-beautifier', bridgeId: next };
      const menu = vi.fn();
      iframe.addEventListener('contextmenu', menu);
      fromFrame(iframe, { ...header, type: 'ready' });
      iframe.focus();
      fromFrame(iframe, { ...header, type: 'contextmenu' });
      fromFrame(iframe, { ...header, type: 'workshop-write', before: '{}', after: '{"a":1}' });
      await flushPromises();
      expect(commit).toHaveBeenCalledOnce();
      expect(currentInTransaction).toBe(true);
      expect(wrapper.get('iframe').element).toBe(iframe);
      expect(iframe.srcdoc).toBe(doc);
      fromFrame(iframe, { ...header, type: 'contextmenu' });
      expect(menu).toHaveBeenCalledOnce();
      await wrapper.setProps({ forwardContextMenu: true });
      fromFrame(iframe, { ...header, type: 'contextmenu' });
      expect(menu).toHaveBeenCalledTimes(2);
      wrapper.unmount();
    });

    it('静态美化只在栏宽变化时重新传递可用宽度，卸载后取消观察', async () => {
      let resize!: () => void;
      const disconnect = vi.fn();
      vi.stubGlobal(
        'ResizeObserver',
        class {
          constructor(callback: () => void) {
            resize = callback;
          }
          observe() {}
          disconnect = disconnect;
        },
      );
      try {
        const { wrapper, element, id } = await mountHardened('block');
        const post = vi.spyOn(element.contentWindow!, 'postMessage');
        let width = 327;
        Object.defineProperty(element, 'clientWidth', { get: () => width });
        fromFrame(element, { source: 'fated-poem-cage', channel: id, type: 'inner-ready' });
        expect(post).toHaveBeenCalledWith(
          expect.objectContaining({
            type: 'theme',
            values: expect.objectContaining({ '--theme-beautifier-inline-size': '327px' }),
          }),
          '*',
        );
        resize();
        post.mockClear();
        resize();
        expect(post).not.toHaveBeenCalled();
        width = 935;
        resize();
        expect(post).toHaveBeenCalledWith(
          expect.objectContaining({
            type: 'theme',
            values: expect.objectContaining({ '--theme-beautifier-inline-size': '935px' }),
          }),
          '*',
        );
        wrapper.unmount();
        expect(disconnect).toHaveBeenCalled();
      } finally {
        vi.unstubAllGlobals();
      }
    });

    it('静态卡片切换右键状态后使用新窗口，接收新文档的实际高度', async () => {
      const { wrapper, element, id } = await mountHardened('block');
      await wrapper.setProps({ forwardContextMenu: true });
      const current = wrapper.get('iframe').element as HTMLIFrameElement;
      expect(current).not.toBe(element);
      const next = JSON.parse(current.srcdoc.match(/const config = (\{.*\});\n/)![1]).channel;
      expect(next).not.toBe(id);
      fromFrame(current, {
        source: 'fated-poem-beautifier',
        bridgeId: next,
        type: 'height',
        height: 133,
      });
      await flushPromises();
      expect(current.style.height).toBe('133px');
      wrapper.unmount();
    });

    it('srcdoc 是 relay 牢笼文档，内层的桥 id 与宿主一致', async () => {
      const { wrapper, srcdoc, id, link } = await mountHardened();

      expect(link).toBe('relay');
      expect(srcdoc).not.toContain('<div>card</div>');
      expect(srcdoc).toContain(JSON.stringify(id));
      expect(wrapper.get('iframe').attributes('sandbox')).toBe('allow-scripts');

      wrapper.unmount();
    });

    it('relay 的 ready 到达前不发宿主消息，就绪后补发主题与存储快照', async () => {
      const { wrapper, element, id } = await mountHardened();
      const postMessage = vi.spyOn(element.contentWindow!, 'postMessage');

      // 牢笼加载、主题变化、同伴存储写入 —— 内层还没就绪，发出去也会被牢笼丢掉。
      await wrapper.get('iframe').trigger('load');
      storage.listener?.([{ kind: 'set', key: 'early', value: '1' }]);
      await flushPromises();
      expect(postMessage).not.toHaveBeenCalled();

      fromFrame(element, { source: 'fated-poem-beautifier', bridgeId: id, type: 'ready' });
      expect(postMessage).toHaveBeenCalledWith(
        expect.objectContaining({ bridgeId: id, type: 'theme' }),
        '*',
      );
      expect(postMessage).toHaveBeenCalledWith(
        expect.objectContaining({ bridgeId: id, type: 'storage-reset' }),
        '*',
      );

      // 就绪之后同伴写入照常经牢笼转发。
      postMessage.mockClear();
      const mutations = [{ kind: 'remove', key: 'theme' }] as const;
      storage.listener?.(mutations);
      expect(postMessage).toHaveBeenCalledWith(
        expect.objectContaining({ type: 'storage-sync', mutations }),
        '*',
      );

      wrapper.unmount();
    });

    it('牢笼的 inner-ready 也算就绪信号，且不会重复补发', async () => {
      const { wrapper, element, id } = await mountHardened();
      const postMessage = vi.spyOn(element.contentWindow!, 'postMessage');
      const innerReady = { source: 'fated-poem-cage', channel: id, type: 'inner-ready' };

      fromFrame(element, { ...innerReady, channel: 'other-frame' });
      expect(postMessage).not.toHaveBeenCalled();

      fromFrame(element, innerReady);
      expect(postMessage).toHaveBeenCalledWith(
        expect.objectContaining({ bridgeId: id, type: 'theme' }),
        '*',
      );
      const calls = postMessage.mock.calls.length;
      fromFrame(element, innerReady);
      expect(postMessage.mock.calls.length).toBe(calls);

      wrapper.unmount();
    });

    it('高度与存储写入经牢笼转发后照常生效，别的窗口发来的一律不认', async () => {
      const { wrapper, element, id } = await mountHardened();

      window.dispatchEvent(
        new MessageEvent('message', {
          source: window,
          data: { source: 'fated-poem-beautifier', bridgeId: id, type: 'height', height: 500 },
        }),
      );
      expect(wrapper.emitted('resize')).toBeUndefined();

      fromFrame(element, {
        source: 'fated-poem-beautifier',
        bridgeId: id,
        type: 'height',
        height: 420,
      });
      await flushPromises();
      expect(wrapper.emitted('resize')).toEqual([[420]]);
      expect(wrapper.get('iframe').attributes('style')).toContain('height: 420px');

      const mutations = [{ kind: 'set', key: 'font', value: 'large' }] as const;
      fromFrame(element, {
        source: 'fated-poem-beautifier',
        bridgeId: id,
        type: 'storage-mutate',
        sequence: 1,
        mutations,
      });
      await flushPromises();
      expect(storage.commit).toHaveBeenCalledWith(mutations);

      wrapper.unmount();
    });

    it('切换加固档会重建文档并重新等待就绪', async () => {
      const { wrapper, element, id } = await mountHardened();
      fromFrame(element, { source: 'fated-poem-beautifier', bridgeId: id, type: 'ready' });

      await wrapper.setProps({ markup: '<div>next</div>' });
      const postMessage = vi.spyOn(element.contentWindow!, 'postMessage');
      storage.listener?.([{ kind: 'set', key: 'late', value: '1' }]);
      await flushPromises();
      expect(postMessage).not.toHaveBeenCalled();

      await wrapper.setProps({ hardened: false });
      const plainSrcdoc = wrapper.get('iframe').attributes('srcdoc')!;
      expect(plainSrcdoc).toContain('<div>next</div>');
      expect(plainSrcdoc).not.toContain('fated-poem-cage');

      wrapper.unmount();
    });
  });
});
