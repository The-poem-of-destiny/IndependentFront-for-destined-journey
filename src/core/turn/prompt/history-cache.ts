import type { PromptHistory } from './types';

type CachedRow = { id: string; raw: string; input: string; content: string };

/** 只保留已提交分支的正文清洗结果。摘要深度、活动条目、模板与输入仍按本轮计算。 */
export class CommittedHistory {
  private scope = '';
  private rows: CachedRow[] = [];

  project(scope: string, history: PromptHistory[], render: (raw: string) => string) {
    const previous = scope === this.scope ? this.rows : [];
    const rows: CachedRow[] = [];
    let hits = 0;
    for (const {
      id,
      data: { raw, input },
    } of history) {
      const old = previous[rows.length];
      if (
        hits === rows.length &&
        id &&
        old &&
        id === old.id &&
        old.raw === raw &&
        old.input === input
      ) {
        rows.push(old);
        hits++;
      } else {
        rows.push({ id: id ?? '', raw, input, content: render(raw) });
      }
    }
    this.scope = scope;
    this.rows = rows;
    return { hits, contents: rows.map((r) => r.content) };
  }
}
