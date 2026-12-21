import { hashMediaBytes } from '../assets/media-hash';
import { isDirectMode } from '../story/generation-mode';
import { DANGEROUS_PATH_SEGMENTS } from '../variables/var-resolver';
import type { Floor, FloorStore, Head } from './floor-store';

const FORMAT = 'pod-if-turn-floors';
const VERSION = 1;
type Payload = { saveId: string; head: Head; floors: Floor[] };

function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function id(value: unknown): value is string {
  return typeof value === 'string' && !!value.trim();
}

// 备份必须可用于原条件重抽。发现认证信息时整份拒绝，不改写正文、请求和历史哈希。
const credentialKey =
  /^(?:(?:x-?)?api[-_]?key|(?:proxy-)?authorization|(?:set-)?cookie|(?:access|refresh|auth)[-_]?token|password|secret|client[-_]?secret)$/i;
const credentialValue =
  /\b(?:sk|rk|pk)-[a-z0-9_-]{8,}|\bbearer\s+[a-z0-9._~+/=-]+|(?:authorization|x-api-key|cookie)\s*:\s*\S|[?&](?:api[_-]?key|key|token|access_token|signature)=\S|https?:\/\/[^\s/?#@]+@/i;

export function checkFloorValues(value: unknown, depth = 0): void {
  if (depth > 128) throw new Error('楼层数据嵌套过深');
  if (typeof value === 'string' && credentialValue.test(value)) throw new Error('楼层中含有凭据');
  if (typeof value === 'number' && !Number.isFinite(value)) throw new Error('楼层含非有限数值');
  if (!value || typeof value !== 'object') return;
  for (const [key, child] of Object.entries(value)) {
    if (DANGEROUS_PATH_SEGMENTS.has(key)) throw new Error('楼层字段名非法');
    if (credentialKey.test(key) || (key === 'token' && typeof child === 'string')) {
      throw new Error('楼层中含有凭据字段');
    }
    checkFloorValues(child, depth + 1);
  }
}

function validate(payload: unknown): asserts payload is Payload {
  if (!record(payload) || !id(payload.saveId) || !Array.isArray(payload.floors)) {
    throw new Error('楼层备份结构损坏');
  }
  const { head, floors, saveId } = payload;
  if (
    !record(head) ||
    !id(head.headId) ||
    typeof head.revision !== 'number' ||
    !Number.isSafeInteger(head.revision) ||
    head.revision < floors.length - 1 ||
    head.revision === Number.MAX_SAFE_INTEGER
  )
    throw new Error('楼层备份指针损坏');
  checkFloorValues(payload);
  const parents = new Map<string, string | null>();
  let contentId: string | undefined;
  let mode: 'direct' | 'direct_cached' | undefined;
  for (const row of floors) {
    if (
      !record(row) ||
      row.saveId !== saveId ||
      !id(row.id) ||
      parents.has(row.id) ||
      (row.id === '0' ? row.parentId !== null : !id(row.parentId))
    ) {
      throw new Error('楼层标识、所属存档或父楼损坏');
    }
    const { data } = row;
    if (
      !record(data) ||
      !id(data.contentId) ||
      !record(data.stat) ||
      !record(data.runtime) ||
      !Array.isArray(data.operations) ||
      typeof data.text !== 'string' ||
      typeof data.input !== 'string' ||
      typeof data.raw !== 'string'
    ) {
      throw new Error('楼层快照损坏');
    }
    if (contentId && contentId !== data.contentId) throw new Error('存档内容版本不一致');
    // 旧版原卡档没有此字段，始终按普通直出读取。切换到兄弟楼也不能切换模式。
    const saved = data.runtime.generationMode;
    const current = saved === undefined ? 'direct' : saved;
    if (!isDirectMode(current) || (mode && mode !== current))
      throw new Error('原卡档生成模式损坏或跨分支不一致');
    mode = current;
    contentId = data.contentId;
    parents.set(row.id, row.parentId as string | null);
  }
  if (!parents.has('0') || !parents.has(head.headId)) throw new Error('缺少开局或活动楼层');
  // 每条边只走一次，连没有被选中的兄弟分支也必须能回到唯一根节点。
  const connected = new Set(['0']);
  for (const key of parents.keys()) {
    const path = new Set<string>();
    let current = key;
    while (!connected.has(current)) {
      const parent = parents.get(current);
      if (!parent || path.has(current)) throw new Error('父楼缺失或楼层形成循环');
      path.add(current);
      current = parent;
    }
    for (const node of path) connected.add(node);
  }
}

async function checksum(payload: Payload): Promise<string> {
  const digest = await hashMediaBytes(new TextEncoder().encode(JSON.stringify(payload)));
  if (!digest) throw new Error('当前环境无法校验备份，请在本机或安全连接下操作');
  return digest;
}

/** 只导出一个存档的已提交楼层。排除草稿、连接配置和旧版数据库。 */
export async function exportFloorBackup(store: FloorStore, saveId: string): Promise<string> {
  const view = await store.read(saveId);
  if (!view) throw new Error('存档不存在');
  const payload = { saveId, head: view.head, floors: view.floors };
  validate(payload);
  return JSON.stringify({
    format: FORMAT,
    formatVersion: VERSION,
    payload,
    digest: await checksum(payload),
  });
}

/** 校验及重映射全部放在写事务外。摘要识别内容损坏和精确重复导入，不证明来源可信。 */
export async function parseFloorBackup(json: string) {
  let file: unknown;
  try {
    file = JSON.parse(json);
  } catch {
    throw new Error('楼层备份 JSON 无效');
  }
  if (!record(file) || file.format !== FORMAT || file.formatVersion !== VERSION) {
    throw new Error('不支持此备份格式或版本');
  }
  const { payload, digest } = file;
  validate(payload);
  if (digest !== (await checksum(payload))) throw new Error('备份校验失败，文件可能已损坏');
  const saveId = 'restore-' + digest;
  const ids = new Map(payload.floors.map(({ id }, i) => [id, id === '0' ? '0' : 'restored-' + i]));
  const floors = payload.floors.map(({ id, parentId, data }) => ({
    id: ids.get(id)!,
    parentId: parentId === null ? null : ids.get(parentId)!,
    saveId,
    data,
  }));
  const head = { headId: ids.get(payload.head.headId)!, revision: payload.head.revision };
  return { saveId, head, floors, digest };
}

export function importFloorBackup(store: FloorStore, json: string): Promise<string> {
  return store.restore(json);
}
