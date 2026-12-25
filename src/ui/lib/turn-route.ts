/** 默认按授权读取已安装的包。只有显式启动原卡对照时才使用 pinned。 */
export const turnSource = typeof __TURN_SOURCE__ === 'undefined' ? undefined : __TURN_SOURCE__;
export const turnCardEnabled = turnSource !== undefined;
export const TURN_LIST = '@list';
