/**
 * PlayerPersonaEditorModal — 本地草稿、角色档案与保存/关闭契约。
 *
 * @vitest-environment jsdom
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { mount } from '@vue/test-utils';
import PlayerPersonaEditorModal from '../../../../src/ui/components/game/PlayerPersonaEditorModal.vue';

const PERSONA = {
  personality: '天真',
  appearance: '身形纤细',
  background: '来自异世界',
};

function mountModal(overrides: Record<string, unknown> = {}) {
  return mount(PlayerPersonaEditorModal, {
    props: {
      open: true,
      name: '苏婉',
      identity: '人族 · 水手',
      hasPortrait: false,
      persona: PERSONA,
      saving: false,
      error: '',
      ...overrides,
    },
    global: {
      stubs: {
        AppModal: {
          props: ['open', 'title', 'size', 'closable'],
          emits: ['update:open'],
          template:
            '<section v-if="open" class="modal-stub" :data-closable="String(closable)"><slot/><footer><slot name="footer"/></footer></section>',
        },
        AppButton: {
          props: ['disabled', 'loading'],
          template: '<button :disabled="disabled || loading"><slot/></button>',
        },
      },
    },
  });
}

beforeEach(() => {
  vi.restoreAllMocks();
});

describe('PlayerPersonaEditorModal', () => {
  it('打开时带入三项权威人设，并显示缓存与角色档案', () => {
    const wrapper = mountModal();

    const fields = wrapper.findAll('textarea');
    expect(fields.map((field) => field.element.value)).toEqual(['天真', '身形纤细', '来自异世界']);
    expect(wrapper.get('.persona-heading').text()).toContain('苏婉');
    expect(wrapper.get('.persona-heading').text()).toContain('人族 · 水手');
    expect(wrapper.find('.persona-warning').exists()).toBe(false);
    expect(wrapper.find('.portrait-frame-button').exists()).toBe(false);
  });

  it('上传肖像与调整取景独立于人设保存，切换素材时保留草稿', async () => {
    const wrapper = mountModal();
    await wrapper.get('#persona-background').setValue('海边长大');
    await wrapper.get('.portrait-upload').trigger('click');
    expect(wrapper.emitted('upload')).toHaveLength(1);
    await wrapper.setProps({ hasPortrait: true });
    await wrapper.get('.portrait-frame-button').trigger('click');
    expect(wrapper.emitted('frame')).toHaveLength(1);
    expect(wrapper.emitted('save')).toBeUndefined();
    expect(wrapper.get<HTMLTextAreaElement>('#persona-background').element.value).toBe('海边长大');
  });

  it('未修改时保存禁用；修改后提交完整草稿', async () => {
    const wrapper = mountModal();
    const buttons = wrapper.findAll('button');
    expect(buttons[buttons.length - 1].attributes('disabled')).toBeDefined();

    await wrapper.find('#persona-personality').setValue('冷静但心软');
    const dirtyButtons = wrapper.findAll('button');
    expect(dirtyButtons[dirtyButtons.length - 1].attributes('disabled')).toBeUndefined();
    await dirtyButtons[dirtyButtons.length - 1].trigger('click');

    expect(wrapper.emitted('save')).toEqual([
      [
        {
          personality: '冷静但心软',
          appearance: '身形纤细',
          background: '来自异世界',
        },
      ],
    ]);
  });

  it('保存后以最新人设重新打开时恢复为非脏状态', async () => {
    const wrapper = mountModal();
    await wrapper.find('#persona-personality').setValue('冷静但心软');
    const dirtyButtons = wrapper.findAll('button');
    expect(dirtyButtons[dirtyButtons.length - 1].attributes('disabled')).toBeUndefined();

    await wrapper.setProps({ open: false });
    await wrapper.setProps({
      persona: { ...PERSONA, personality: '冷静但心软' },
      open: true,
    });

    expect((wrapper.find('#persona-personality').element as HTMLTextAreaElement).value).toBe(
      '冷静但心软',
    );
    const reopenedButtons = wrapper.findAll('button');
    expect(reopenedButtons[reopenedButtons.length - 1].attributes('disabled')).toBeDefined();
  });

  it('脏草稿关闭前确认，拒绝确认则保持打开', async () => {
    const wrapper = mountModal();
    await wrapper.find('#persona-background').setValue('新的背景');
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);

    await wrapper.get('footer button').trigger('click');
    expect(confirm).toHaveBeenCalledWith('放弃未保存的人设修改？');
    expect(wrapper.emitted('close')).toBeUndefined();

    confirm.mockReturnValue(true);
    await wrapper.get('footer button').trigger('click');
    expect(wrapper.emitted('close')).toHaveLength(1);
  });

  it('保存中不可关闭，失败原因在弹窗内播报', async () => {
    const wrapper = mountModal({ saving: true, error: '人设保存失败，请重试' });

    expect(wrapper.find('.modal-stub').attributes('data-closable')).toBe('false');
    expect(wrapper.find('[role="alert"]').text()).toContain('人设保存失败，请重试');
    expect(wrapper.text()).toContain('保存中…');
    await wrapper.get('footer button').trigger('click');
    expect(wrapper.emitted('close')).toBeUndefined();
  });
});
