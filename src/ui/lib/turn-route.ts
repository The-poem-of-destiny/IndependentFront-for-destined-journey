/** 仅由装载了固定原卡的构建开启，不从 URL 或玩家设置切换。 */
export const turnCardEnabled = typeof __TURN_CARD__ !== 'undefined' && __TURN_CARD__;
export const TURN_LIST = '@list';
