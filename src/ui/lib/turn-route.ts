/** 当前游戏以楼层存档为准。本机使用固定原卡，普通发行包按授权读取已安装的内容。 */
export const turnSource = typeof __TURN_SOURCE__ === 'undefined' ? undefined : __TURN_SOURCE__;
export const turnCardEnabled = turnSource !== undefined;
export const TURN_LIST = '@list';
