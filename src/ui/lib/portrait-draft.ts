import type { UiSettings } from '../stores/settings-types';

type Library = NonNullable<UiSettings['portraitPromptLibrary']>;
type PromptFields = { label: string; name: string; prompt: string; negative: string };

// NovelAI 的两个标签槽继续留空。自定义内容原样发送，不自动拼接构图要求。
const templates = {
  first: { label: '预设一', name: '', prompt: '', negative: '' },
  second: { label: '预设二', name: '', prompt: '', negative: '' },
  custom: { label: '自定义', name: '', prompt: '', negative: '' },
};

export function portraitLibrary(
  settings: Pick<UiSettings, 'portraitPromptLibrary' | 'portraitCustomPrompt'>,
): Library {
  const library = settings.portraitPromptLibrary;
  if (Array.isArray(library?.items)) {
    const items = library.items.filter(
      (item) =>
        typeof item?.id === 'string' &&
        item.id &&
        !(item.id in templates) &&
        typeof item.name === 'string' &&
        typeof item.prompt === 'string' &&
        typeof item.negative === 'string',
    );
    return { items, defaultId: items.find((item) => item.id === library.defaultId)?.id };
  }
  const old = settings.portraitCustomPrompt;
  if (
    typeof old?.prompt !== 'string' ||
    typeof old.negative !== 'string' ||
    !(old.prompt.trim() || old.negative.trim())
  )
    return { items: [] };
  const id = 'legacy-custom';
  return {
    items: [{ id, name: '我的提示词', prompt: old.prompt, negative: old.negative }],
    defaultId: id,
  };
}

// OpenAI 两种取景共享本次建档的人物描述。这里不写入示例角色的外貌或身份。
const openaiLayouts = {
  first: {
    label: '预设一 · 对话立绘',
    prompt: `奇幻视觉小说的单人对话立绘，竖幅 2:3，透明 PNG。画面上方留出一条清楚可见的透明空隙，约半个额头高。最上面的发丝、头饰和两侧衣袖都在画框内，人物只在下边缘的大腿中段自然截断。
平视，脸在上方中央，眼睛约在画面从上往下五分之一处。身体微侧，双眼看向玩家，像听见一句令自己在意的话。通过眉眼、嘴角和重心表现角色性格。手臂姿态自然，不遮住脸和标志性配饰。
日系幻想 RPG 角色原画。细致的有色轮廓线，明快的明暗分组，柔和的手绘笔触。脸部对比最清晰，布料、皮革、金属用不同的反光质感区分，保留大块安静的底色。忠实呈现角色设定，避免重复挂件。
只画这个人。轮廓外完全透明，无光晕、地面、投影、景物、文字或边框。`,
  },
  second: {
    label: '预设二 · 全身立绘',
    prompt: `奇幻 RPG 单人全身立绘，竖幅 2:3，透明 PNG。镜头退到能同时看见头顶与两只鞋底的距离。角色居中完整站在画面内，发梢、头饰、衣摆、装备和脚尖四周都有一圈窄窄的透明留白。双脚下方可见空隙，人物尽量占满画面高度。
平视，躯干微侧，视线与玩家相接。角色停步站稳，双腿自然分开，双脚相距约半个肩宽，左右鞋尖分别朝外，能看见两只鞋完整而独立的轮廓，脚踝之间留出一小块透明空隙。用自然的站姿和手势表现职业和性格，双臂和随身物品轮廓分明。依照设定的年龄、种族和体型绘制，保留关键特征。
日系幻想游戏角色原画，清晰的有色线稿，柔和的手绘色块。脸部明亮，服装剪裁和配饰有明确主次，少量高光表现材质。只画一个人物、一个视角。轮廓外完全透明，无地面、投影、光晕、场景、文字或边框。`,
  },
};

function imageConnection() {
  return { baseUrl: 'https://api.openai.com/v1', apiKey: '', model: 'gpt-image-2.5-flare' };
}

export function newPortraitDraft(
  key?: string,
  library: Library = { items: [] },
  preferredId?: string,
) {
  const prompts: Record<string, PromptFields> & typeof templates = structuredClone(templates);
  for (const { id, name, prompt, negative } of library.items) {
    prompts[id] = { label: name, name, prompt, negative };
  }
  const selected =
    library.items.find((item) => item.id === preferredId) ??
    library.items.find((item) => item.id === library.defaultId);
  return {
    key,
    busy: '',
    provider: undefined as 'novelai' | 'openai' | undefined,
    temporary: {} as Partial<Record<'novelai' | 'openai' | 'editor', string>>,
    token: '',
    openai: imageConnection(),
    openaiLayouts: structuredClone(openaiLayouts),
    openaiDescription: '',
    editor: imageConnection(),
    separateEditor: undefined as boolean | undefined,
    slot: selected?.id ?? 'first',
    prompts,
    editing: false,
    editPrompt: '',
    reference: undefined as Blob | undefined,
    candidate: undefined as Blob | undefined,
  };
}
