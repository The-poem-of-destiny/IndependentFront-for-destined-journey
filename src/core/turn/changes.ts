import { deepEqualVars } from '../ejs/ejs-vars-diff';

type State = Record<string, unknown>;
export type TurnChange = { path: string; before?: unknown; after?: unknown };
function record(value: unknown): value is State {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/** 用最终快照解释实际变化，包括取整、自动化和物品归零。此记录从不用于回滚。 */
export function changesBetween(previous: State, next: State): TurnChange[] {
  const changes: TurnChange[] = [];
  function visit(path: string, before: unknown, after: unknown) {
    if (before === after) return;
    if (record(before) && record(after)) {
      const keys = new Set([...Object.keys(before), ...Object.keys(after)]);
      for (const key of keys) {
        const part = key.replace(/~/g, '~0').replace(/\//g, '~1');
        visit(
          path + '/' + part,
          Object.prototype.hasOwnProperty.call(before, key) ? before[key] : undefined,
          Object.prototype.hasOwnProperty.call(after, key) ? after[key] : undefined,
        );
      }
    } else if (!deepEqualVars(before, after)) {
      changes.push({
        path,
        ...(before === undefined ? {} : { before }),
        ...(after === undefined ? {} : { after }),
      });
    }
  }
  visit('', previous, next);
  return changes;
}
