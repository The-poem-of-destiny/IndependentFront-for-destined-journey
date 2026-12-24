import type { FloorStore } from './floor-store';
import { exportFloorBackup, importFloorBackup, parseFloorBackup } from './floor-backup';

const FORMAT = 'pod-if-turn-archive';
const VERSION = 1;

export interface ArchiveReport {
  count: number;
  errors: string[];
}

export interface ArchivePreview extends ArchiveReport {
  duplicates: number;
  floors: number;
  /** 仅在玩家确认后调用。重复提交按单档摘要去重。 */
  apply: (store: FloorStore) => Promise<ArchiveReport>;
}

function problem(index: number, error: unknown) {
  const reason = error instanceof Error ? error.message : '处理存档失败';
  return '第 ' + (index + 1) + ' 份存档 · ' + reason;
}

/** 每次只读一个档案树。直接交给 Blob 的分段，避免把整批长档再次序列化。 */
export async function exportTurnArchive(
  store: FloorStore,
): Promise<ArchiveReport & { parts: string[] }> {
  const entries = (await store.list()).filter((item) => !item.saveId.startsWith('lab-'));
  const errors: string[] = [];
  const parts = ['{"format":"' + FORMAT + '","formatVersion":' + VERSION + ',"backups":['];
  let count = 0;
  for (const [index, { saveId }] of entries.entries()) {
    try {
      const backup = await exportFloorBackup(store, saveId);
      if (count) parts.push(',');
      parts.push(backup);
      count++;
    } catch (error) {
      errors.push(problem(index, error));
    }
  }
  parts.push('],"count":' + count + '}');
  return { parts, count, errors };
}

/** 选择文件仅校验，连目标数据库都不打开。确认后也只导入已预检的原始单档内容。 */
export async function previewTurnArchive(
  json: string,
  options: { allowSingle?: boolean } = {},
): Promise<ArchivePreview> {
  let file: unknown;
  try {
    file = JSON.parse(json);
  } catch {
    throw new Error('无法解析原卡备份，请选择完整的 JSON 文件');
  }
  // 设置页同时接受游戏内导出的单档。完整校验仍统一交给 parseFloorBackup。
  if (
    options.allowSingle &&
    file &&
    typeof file === 'object' &&
    'format' in file &&
    file.format !== FORMAT &&
    'payload' in file
  ) {
    file = { format: FORMAT, formatVersion: VERSION, count: 1, backups: [file] };
  }
  if (
    !file ||
    typeof file !== 'object' ||
    !('format' in file) ||
    file.format !== FORMAT ||
    !('formatVersion' in file) ||
    file.formatVersion !== VERSION ||
    !('backups' in file) ||
    !Array.isArray(file.backups) ||
    !('count' in file) ||
    file.count !== file.backups.length
  )
    throw new Error('原卡批量备份的格式、版本或数量不符');

  const candidates = new Map<string, { index: number; json: string }>();
  const errors: string[] = [];
  let duplicates = 0;
  let floors = 0;
  for (const [index, entry] of file.backups.entries()) {
    try {
      const raw = JSON.stringify(entry);
      const checked = await parseFloorBackup(raw);
      if (entry.payload.saveId.startsWith('lab-')) throw new Error('不能导入试验存档');
      if (candidates.has(checked.digest)) {
        duplicates++;
        continue;
      }
      candidates.set(checked.digest, { index, json: raw });
      floors += checked.floors.length;
    } catch (error) {
      errors.push(problem(index, error));
    }
  }
  return {
    count: candidates.size,
    errors,
    duplicates,
    floors,
    async apply(store) {
      const failures: string[] = [];
      let count = 0;
      for (const candidate of candidates.values()) {
        try {
          // 复用单档事务，再次校验内容并重映射楼层。某一档失败不影响后续档案。
          await importFloorBackup(store, candidate.json);
          count++;
        } catch (error) {
          failures.push(problem(candidate.index, error));
        }
      }
      return { count, errors: failures };
    },
  };
}
