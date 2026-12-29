// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { enableAutoUnmount, mount } from '@vue/test-utils';
import { defineComponent, h, inject, nextTick } from 'vue';
import SectionDialogs from '../../../../src/ui/components/settings/SectionDialogs.vue';
import {
  assetDialogsKey,
  audioDialogsKey,
  provideSectionDialogs,
} from '../../../../src/ui/components/settings/section-dialogs';

enableAutoUnmount(afterEach);

describe('音频与素材分区弹窗', () => {
  it('分区各自处理请求，Esc 仅取消顶层，卸载后仍能安全取消', async () => {
    const Child = defineComponent({
      setup: () => ({ assets: inject(assetDialogsKey)!, audio: inject(audioDialogsKey)! }),
      render: () => null,
    });
    const wrapper = mount(
      defineComponent({
        setup() {
          const assets = provideSectionDialogs(assetDialogsKey);
          const audio = provideSectionDialogs(audioDialogsKey);
          return () => [
            h(SectionDialogs, { ref: assets }),
            h(SectionDialogs, { ref: audio }),
            h(Child),
          ];
        },
      }),
    );
    const { assets, audio } = wrapper.getComponent(Child).vm;
    const options = { title: '删除确认', message: '确认删除？', danger: true };
    const first = assets.askConfirm(options);
    await nextTick();
    const second = audio.askConfirm({ ...options, title: '移除曲目' });
    await nextTick();
    expect(document.querySelectorAll('[role="dialog"]')).toHaveLength(2);
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    await expect(second).resolves.toBe(false);
    expect(document.querySelector('.modal-title')?.textContent).toBe('删除确认');
    wrapper.unmount();
    await expect(first).resolves.toBe(false);
    await expect(assets.askConfirm(options)).resolves.toBe(false);
    await expect(audio.askPrompt({ title: '新增', label: '名称', value: '' })).resolves.toBeNull();
  });

  it('重开取消旧输入，回车提交去掉首尾空白的值', async () => {
    const wrapper = mount(SectionDialogs);
    const options = { title: '新建', label: '名称', value: '默认值' };
    const first = wrapper.vm.askPrompt(options);
    const second = wrapper.vm.askPrompt({ ...options, value: '  新名称  ' });
    await expect(first).resolves.toBeNull();
    await nextTick();
    const input = document.querySelector<HTMLInputElement>('.dialog-input')!;
    expect(document.activeElement).toBe(input);
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    await expect(second).resolves.toBe('新名称');
    const pending = wrapper.vm.askPrompt(options);
    wrapper.unmount();
    await expect(pending).resolves.toBeNull();
  });
});
