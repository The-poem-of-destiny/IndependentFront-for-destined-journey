/**
 * patch-rehearsal.ts — 建补丁预演（纯内存，无 I/O）
 *
 * 给一份角色快照 + 一串 StatePatch，按顺序逐条判定能否在提交时落下。提交时注定抛错的补丁
 * 在这里先被判出来，由调用方丢掉。直出建补丁（agents/direct-output.ts）用它。
 *
 * 📌 2026-11-25（审查报告 R5c）：不再手写一份「物品数量 / 技能名」的镜像，而是把角色类补丁
 * 交给提交时那同一份纯变换（`patch-reducer.ts`）去跑 —— 作用在预演自己的角色工作副本上，
 * 所以能落 / 抛什么错与 StateManager 提交时逐字一致。档案域补丁（变量、任务、好感、新闻、
 * 人物增删改名）不在预演范围内：只做静态形状校验，照旧放行。
 */
import type { CharacterState, StatePatch } from '../types/types';
import {
  isCharacterPatchOp,
  readTransferItemRequest,
  reduceCharacterPatch,
  reduceTransferItem,
} from './patch-reducer';
import { characterKeyOfTarget, resolveCharacterByName, validateStatePatch } from './patch-rules';

/** 预演进度：原角色工作副本表 + 同批动态增删表（副本只整份替换、从不就地改，浅拷即可回滚）。 */
interface RehearsalSnapshot {
  working: Map<CharacterState, CharacterState>;
  added: CharacterState[];
  removed: Set<CharacterState>;
}

interface ResolvedRehearsalEntry {
  anchor: CharacterState;
  current: CharacterState;
}

/**
 * 角色工作副本：JSON 往返而不是 structuredClone —— 调用方传进来的可能是前端响应式代理，
 * structuredClone 碰到 Proxy 直接抛 DataCloneError；预演只看补丁能不能落，丢掉 undefined 键无妨。
 */
function cloneCharacter(character: CharacterState): CharacterState {
  return JSON.parse(JSON.stringify(character)) as CharacterState;
}

/**
 * 按补丁顺序预演角色类补丁，提前找出提交时必抛的补丁（物品不存在、数量不足、自我转移、
 * 槽位无法识别、堆叠穿戴、技能不存在、update_character 白名单外的键……）。
 * 预演只读传进来的角色快照，不改它们。
 */
export class PatchRehearsal {
  private working = new Map<CharacterState, CharacterState>();
  private added: CharacterState[] = [];
  private removed = new Set<CharacterState>();

  constructor(private readonly characters: readonly CharacterState[]) {}

  /** 某个角色在预演里的当前样子（还没被补丁碰过的就是原对象本身，只读）。 */
  private current(character: CharacterState): CharacterState {
    return this.working.get(character) ?? character;
  }

  /** 当前预演中所有未被移除的角色（原列表 + 同批新增）及其锚点。 */
  private activeEntries(): ResolvedRehearsalEntry[] {
    const entries: ResolvedRehearsalEntry[] = [];
    for (const ch of this.characters) {
      if (!this.removed.has(ch)) {
        entries.push({ anchor: ch, current: this.current(ch) });
      }
    }
    for (const ch of this.added) {
      if (!this.removed.has(ch)) {
        entries.push({ anchor: ch, current: this.current(ch) });
      }
    }
    return entries;
  }

  /** 记下当前预演进度，供一组补丁（替换的删旧 + 加新）失败时整组回滚 */
  snapshot(): RehearsalSnapshot {
    return {
      working: new Map(this.working),
      added: [...this.added],
      removed: new Set(this.removed),
    };
  }

  restore(snapshot: RehearsalSnapshot): void {
    this.working = new Map(snapshot.working);
    this.added = [...snapshot.added];
    this.removed = new Set(snapshot.removed);
  }

  /** 读取当前预演中所有存活角色的只读视图（按原列表 + 同批新增顺序）。 */
  listCharacters(): CharacterState[] {
    return this.activeEntries().map((entry) => entry.current);
  }

  /** 读取角色在当前预演中的工作副本（未触及则返回原快照，只读） */
  inspectCharacter(key: string): CharacterState {
    return this.resolveEntry(key).current;
  }

  private resolveEntry(key: string): ResolvedRehearsalEntry {
    const entries = this.activeEntries();
    const views = entries.map((e) => e.current);
    const matched = resolveCharacterByName(views, key);
    const hit = entries.find((e) => e.current === matched);
    if (!hit) throw new Error(`角色不存在: ${key}`);
    return hit;
  }

  /** 检查一条补丁；能落就返回「落下」的预演动作，不能落就抛错（文案即提交时的报错） */
  vet(patch: StatePatch): () => void {
    validateStatePatch(patch);

    if (patch.op === 'add_character') {
      const raw = patch.value as Partial<CharacterState> | undefined;
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
        throw new Error('缺少角色数据');
      }
      const name =
        (typeof raw.name === 'string' && raw.name.trim()) ||
        characterKeyOfTarget(patch.target)?.trim() ||
        '';
      if (!name) {
        throw new Error('add_character 需要非空 name（名字是逻辑键，铁律1）');
      }
      const entries = this.activeEntries();
      const rawId = typeof raw.id === 'string' && raw.id.trim() ? raw.id : undefined;
      const existingSameId = rawId ? entries.find((e) => e.current.id === rawId) : undefined;
      if (entries.some((e) => e.current.name === name && (!rawId || e.current.id !== rawId))) {
        throw new Error(`同名角色已存在: ${name}`);
      }
      const created = cloneCharacter({
        ...raw,
        id: rawId ?? `rehearsal:${name}`,
        name,
        inventory: Array.isArray(raw.inventory) ? raw.inventory : [],
        skills: Array.isArray(raw.skills) ? raw.skills : [],
        statusEffects: Array.isArray(raw.statusEffects) ? raw.statusEffects : [],
      } as CharacterState);
      return () => {
        if (existingSameId) {
          this.working.set(existingSameId.anchor, created);
        } else {
          this.added.push(created);
        }
      };
    }

    if (patch.op === 'remove_character') {
      const key = characterKeyOfTarget(patch.target);
      if (key === undefined) throw new Error(`无效的 character target: ${patch.target}`);
      const targetEntry = this.resolveEntry(key);
      return () => {
        this.removed.add(targetEntry.anchor);
      };
    }

    if (patch.op !== 'transfer_item' && !isCharacterPatchOp(patch.op)) {
      return () => undefined;
    }

    const key = characterKeyOfTarget(patch.target);
    if (key === undefined) return () => undefined;
    const ownerEntry = this.resolveEntry(key);
    if (patch.op === 'transfer_item') {
      const request = readTransferItemRequest(patch);
      const receiverEntry = this.resolveEntry(request.to);
      const from = cloneCharacter(ownerEntry.current);
      // 自我转移时两边是同一个角色：reducer 按 id 拦下（克隆保留 id）
      const to =
        receiverEntry.anchor === ownerEntry.anchor ? from : cloneCharacter(receiverEntry.current);
      reduceTransferItem(from, to, request);
      return () => {
        this.working.set(ownerEntry.anchor, from);
        this.working.set(receiverEntry.anchor, to);
      };
    }
    // 按槽位卸下（不带名字）也走 reducer：工作副本已按补丁顺序落下同批的 equip / 拆分，
    // 槽位真空着就在这里抛「该槽位无穿戴」，与提交时一致（2026-11-27 起不再放行）
    const next = cloneCharacter(ownerEntry.current);
    // 补丁也拷一份：reducer 会把补丁里的值并进角色，预演不与要提交的补丁共享引用
    reduceCharacterPatch(next, structuredClone(patch));
    return () => {
      this.working.set(ownerEntry.anchor, next);
    };
  }
}
