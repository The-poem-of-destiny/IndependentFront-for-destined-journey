// @vitest-environment jsdom
import { mount } from '@vue/test-utils';
import { reactive } from 'vue';
import { expect, it } from 'vitest';
import { parsePreset } from '@engine/turn/presets';
import TurnPresetOptions from '@ui/components/settings/TurnPresetOptions.vue';

it('权重可调、可还原，禁止转述时提醒保留玩家历史，两个开关独立', async () => {
  const prompts = [
    { identifier: 'chatHistory', marker: true },
    {
      identifier: 'update',
      content: 'RECORDER_VARIABLE_UPDATE',
      name: '主接口变量',
      extra: { destined_ui: { group: 'variable-mode' } },
    },
    {
      identifier: 'pool',
      content: '<|女性体型池|><|男性体型池|>',
      extra: { destined_ui: { group: 'pool' } },
    },
    {
      identifier: 'no',
      content: '<input_presentation mode="continue">',
      extra: { destined_ui: { group: 'retelling' } },
    },
  ];
  const draft = reactive(
    parsePreset({
      id: 'demo',
      name: '样本',
      adapter: 'prime',
      bodyPool: { female_build: { 甲: 3, 乙: 1 }, female_bust: { 丙: 1 }, male_build: { 丁: 2 } },
      preset: {
        prompts,
        prompt_order: [{ order: prompts.map(({ identifier }) => ({ identifier, enabled: true })) }],
        extensions: {
          regex_scripts: [
            { scriptName: '仅保留最新', minDepth: 1, placement: [1], promptOnly: true },
          ],
        },
      },
    }),
  );
  const page = mount(TurnPresetOptions, { props: { page: 'daily', modelValue: draft } });
  try {
    const range = page.get<HTMLInputElement>('input[aria-label="女性体格 甲"]');
    expect(range.attributes('aria-valuetext')).toContain('75%');
    await range.setValue('1');
    expect(draft.values.bodyPool?.female_build.甲).toBe(1);
    expect(range.attributes('aria-valuetext')).toContain('50%');
    await page.get('.body-pool button').trigger('click');
    expect(draft.values.bodyPool?.female_build.甲).toBe(3);
    expect(page.text()).toContain('已禁止转述');
    const toggle = page.findAll('label').find((x) => x.text().startsWith('只保留最新'))!;
    await toggle.get('input').setValue(false);
    expect(draft.values.latestInputOnly).toBe(false);
    expect(draft.entries.find((e) => e.id === 'no')?.enabled).toBe(true);
    expect(page.text()).not.toContain('已禁止转述');
  } finally {
    page.unmount();
  }
});

it('对白设置跟随对话量开关，关闭时保留数值，语言协议不提供关闭选项', async () => {
  const prompts = [
    { identifier: 'chatHistory', marker: true },
    {
      identifier: 'update',
      name: '主接口变量',
      content: 'RECORDER_VARIABLE_UPDATE',
      extra: { destined_ui: { group: 'variable-mode' } },
    },
    {
      identifier: 'length',
      name: '语言与字数',
      content: '<VOID_body_protocols target="recorder_body">',
    },
    { identifier: 'dialogue', name: '对话量', content: '<|对白比例|> <|对白轮次|>' },
  ];
  const draft = reactive(
    parsePreset({
      id: 'test',
      name: '样本',
      adapter: 'prime',
      preset: {
        prompts,
        prompt_order: [
          {
            order: prompts.map(({ identifier }) => ({
              identifier,
              enabled: identifier !== 'dialogue',
            })),
          },
        ],
      },
    }),
  );
  const page = mount(TurnPresetOptions, { props: { page: 'daily', modelValue: draft } });
  try {
    const boxes = page.findAll<HTMLInputElement>('input[type=checkbox]');
    expect(boxes).toHaveLength(1);
    const ratio = page
      .findAll<HTMLInputElement>('input[type=number]')
      .find((input) => input.attributes('min') === '0')!;
    expect(ratio.element.disabled).toBe(true);
    await boxes[0].setValue(true);
    expect(ratio.element.disabled).toBe(false);
    await ratio.setValue('52');
    await ratio.setValue('');
    await boxes[0].setValue(false);
    expect(ratio.element.disabled).toBe(true);
    expect(draft.values.dialogueRatio).toBe(52);
    const minimum = page
      .findAll('label')
      .find((el) => el.text().includes('最少字数'))!
      .get('input');
    await minimum.setValue('900');
    await minimum.setValue('');
    await page
      .findAll('select')
      .find((el) => el.text().includes('指定范围'))!
      .setValue('maximum');
    expect(draft.values.min).toBe(900);
    await page.setProps({ page: 'tools' });
    await page
      .findAll('select')
      .find((el) => el.text().includes('缓存直出'))!
      .setValue('direct_cached');
    expect(draft.values.newGameMode).toBe('direct_cached');
    await page.setProps({ saveMode: 'direct' });
    expect(page.text()).toContain('本档 · 直出');
    expect(page.text()).not.toContain('缓存直出策略');
  } finally {
    page.unmount();
  }
});
