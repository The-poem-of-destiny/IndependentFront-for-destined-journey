import { installRuntimePack } from '@engine/content/pack-runtime';
import type { NovelBackground } from '@engine/types/types-content';
import { makePrivatePack } from './pack-auth-fixture';

// 仅含 1 像素 WebP 的测试包。引擎测试不需要私有目录。
export const pixel = 'UklGRh4AAABXRUJQVlA4TBEAAAAvAAAAAAfQ//73v/+BiOh/AAA=';
export function background(
  id: string,
  tag: string,
  portraitX = 50,
  daylight = false,
): NovelBackground {
  return { id, tag, group: '测试布景', portraitX, daylight, webp: pixel };
}

export function installScenes(
  rows = [
    background('guild-hall', '公会大厅', 60),
    background('guild-entrance', '公会门前', 55, true),
    background('guild-archive', '公会资料室'),
    background('high-guild', '上城区大厅'),
    background('dockside-guild', '码头分会', 78),
    background('freight-pier', '货运码头', 64, true),
    background('stone-lane', '石板街', 54, true),
    background('canal-sluice', '旧水闸', 55, true),
    background('river-levee', '河堤', 49, true),
    background('clocktower-west', '学院区', 63, true),
    background('inn-keys', '旅馆大堂'),
    background('inn-room', '旅馆客房'),
  ],
) {
  installRuntimePack({ ...makePrivatePack(), novelBackgrounds: rows }, false);
}
