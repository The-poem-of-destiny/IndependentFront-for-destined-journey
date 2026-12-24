import { createPackServerForwarder } from './content-pack';

/**
 * 实机测试数据 → 内容中心服的透传（设计 docs/planning/2026-11-11-playtest-feedback-design.md §6.2）。
 *
 * 与 `/api/content-pack` 同一套转发器（只透传 Bearer 与 JSON、保留状态码与 Retry-After），
 * 单独成前缀只因为**请求体上限不同**：批量上传最大 256 KiB，内容包那边是 4 KiB。
 * 🔴 不记录请求体 —— 里面有玩家写的反馈和勾选上传的正文摘录。
 */
export const playtestRoutes = createPackServerForwarder(262144, [
  ['GET', '/config', '/api/v1/playtest/config'],
  ['POST', '/batch', '/api/v1/playtest/batch'],
  ['POST', '/contact', '/api/v1/playtest/contact'],
]);
