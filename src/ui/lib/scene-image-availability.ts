import { turnCardEnabled } from './turn-route';

/** 楼层暂时只读已有插画。保留用户的出图档位，恢复时无需迁移设置。 */
export function isSceneImageGenerationPaused(): boolean {
  return turnCardEnabled;
}
