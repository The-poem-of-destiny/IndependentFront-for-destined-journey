/** 最近的历史轮数，一轮含一对用户与助手消息。各调用方优先采用显式配置。 */
export function defaultHistoryLayers(agentId: string): number {
  switch (agentId) {
    case 'direct_main':
    case 'story':
      return 6;
    case 'memory_summary':
    case 'plot_post_check':
      return 4;
    case 'plot_outline':
    case 'memory_recall':
      return 3;
    case 'request_dispatcher':
    case 'vars_update':
    case 'entity_gen':
    case 'craft_gen':
      return 1;
    default:
      return 2;
  }
}

/** 保留旧接口的截断默认值。NARRATIVE 占位符已停止按字数截断。 */
export function defaultHistorySlice(agentId: string): number {
  switch (agentId) {
    case 'story':
    case 'memory_summary':
      return 1500;
    case 'plot_post_check':
    case 'plot_outline':
    case 'memory_recall':
      return 1000;
    default:
      return 800;
  }
}
