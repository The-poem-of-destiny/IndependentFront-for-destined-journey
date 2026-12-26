/**
 * asset-store.ts — 素材库 Pinia 薄壳 (Asset System v1)
 *
 * 设计: docs/planning/2026-07-29-asset-management-system-design.md §4.5 / §5.4 / §7.3 / §7.4 / §7.6
 *
 * 职责: **执行器**。一次导入的全部决策（路由 / 媒体规则 / 命名不变式 / 碰撞编号 /
 * 哈希去重 / 清单合并）都已经由 `planImport` 这个纯同步函数定完了；本模块只做那件
 * 蠢而明显的事 —— 照单写行、刷新、报一次账（§6.1 结尾）。
 *
 * 于是这里**没有任何自己的判断逻辑**，取而代之的是四条纪律:
 *
 * 1. **错误处理照抄音频那套已发货的模式**（§7.6）: 逐条 try/catch、单条失败不中断、
 *    结束后**一条**汇总、如实呈现部分成功。那套模式是音频系统 2026-07-27 审查的
 *    **修复结果**（③⑧⑬），复用它是免费的，重新发明等于把那次审查再走一遍。
 *    批量结果直接复用 {@link AudioBatchResult} 的形状，不另发明第二个批量回执类型（§6.3）。
 * 2. **分配器只有一套**。改名与设为主图撞位时要编号，编号策略必须与导入器**逐位一致**
 *    （max+1 / 换号不嵌套 / 单空格加整数），所以这里**不重写分配器**，而是直接调
 *    引擎导出的 `allocateVariantSlot` —— 一份规则，三个入口（§5.3 "One collision
 *    rule, two entry points"）。⚠️ 早期版本是把目标行格式化成**文件名**再喂给
 *    `planImport` 反推，那条路是错的: 文件名是有损载体，名字里带 `/` 的行会被
 *    `basenameOf` 拍平到另一个组，一个组里能坐出两个基图（详见 allocateSlot）。
 * 3. **导出范围窄于"库里的一切"**（D17）: 素材全导，音频**只导 `source: 'blob'`**。
 *    内置曲目带着 `license: PLACEHOLDER-PENDING-REVIEW`，打进一个可分享的 zip 就是
 *    **再分发占位授权素材** —— 正是仓库 2026-07-28 把那 57 首移出版本库时修掉的错误；
 *    `'file'` 的字节在用户自己的文件夹里，需要活的授权、还可能 `missing`。
 *    **摘要必须把每一项排除都说出来**，否则"导出的包比屏幕上的库小"读起来就是数据丢失。
 * 4. **绝不持久化 object URL**（§7.5）: 调用方存逻辑键，渲染时再解析。
 * 5. **两个导入入口，一条管线**: `importZip` 与 `importFiles` 只在"字节从哪来"上
 *    不同，汇合于 `executeImport`。第二条并行管线就是第二套路由与第二套去重。
 * 6. **远程素材同步同样只是执行器**（远程素材 v1）: 清单（要下什么 / 要删什么 /
 *    谁让路）全在 `lib/remote-asset-sync.ts` 的纯函数里算完，本店只负责等齐前置、
 *    交出 Dexie 写口与 URL 缓存的撤销口、然后报一次账。
 *
 * 边界:
 * - 字节读取走注入缝: 本模块持有**一份** {@link createAssetUrlCache}，它的 `loadBlob`
 *   就是 `getAssetBlob` —— 对齐 audio-singleton.ts 的 `BlobResolver` 单层间接（D6）。
 *   日后加磁盘层，换的是这一行。
 * - 浏览器全局（`navigator` / `Blob` / `URL`）**惰性写在函数体内**，测试可替身。
 * - 音频半边写完之后调**音频 store 的公开动作**刷库，绝不伸手进它的内部状态。
 */
import { defineStore } from 'pinia';
import { computed, onScopeDispose, reactive, ref, watch } from 'vue';
import {
  getActivePackPayload,
  isProtectedContentInstalled,
  isProtectedPackBookId,
  subscribePackRuntime,
} from '@engine/content/pack-runtime';
import { collectWorldBookRemoteAssets } from '@engine/assets/remote-asset-catalogue';
import { discordSession } from '../lib/discord-auth-client';
import { ASSET_TYPES } from '@engine/types/types';
import type { AssetFraming, AssetMetaRecord, AssetType, AudioTrack } from '@engine/types/types';
import {
  getAsset,
  getAssets,
  saveAsset,
  deleteAsset as dbDeleteAsset,
  getAssetBlob,
  getAudioTracks,
  saveAudioTrack,
  getAudioBlob,
  getDatabase,
} from '@engine/persistence/database';
import { allocateVariantSlot, planImport } from '@engine/assets/asset-import-plan';
import type {
  DecodedEntry,
  ExistingRows,
  ImportManifest,
  ImportPlan,
  ImportWarning,
} from '@engine/assets/asset-import-plan';
import {
  formatAssetFilename,
  violatesNamingInvariant,
  violatesZipEntryName,
} from '@engine/assets/asset-filename';
import {
  ASSET_MIME_BY_EXTENSION,
  clampAssetFraming,
  isDefaultAssetFraming,
  isMediaAllowed,
  mimeForAssetExtension,
} from '@engine/assets/asset-types';
import { hashMediaBlob } from '../lib/media-hash';
import {
  cropImageBlob,
  resolveOutputMime,
  FALLBACK_OUTPUT_MIME,
  ImageCropError,
  type CropRect,
  type ImageCropSeams,
} from '../lib/image-crop';
import {
  AUDIO_MIME_BY_EXTENSION,
  normalizeAudioName,
  uniqueAudioName,
} from '@engine/audio/audio-names';
import {
  assetZipEntryLimit,
  audioZipFilename,
  planAssetArchives,
  readAssetZip,
  writeAssetZip,
  AssetZipError,
  type AssetZipErrorCode,
  type AssetZipManifest,
  type AssetZipSource,
  type ReadAssetZipOptions,
} from '../lib/asset-zip';
import { createAssetUrlCache, type AssetUrlCache } from '../lib/asset-url';
import {
  collectDesiredRemoteAssets,
  formatRemoteSyncCounts,
  pruneRemoteAssetTombstones,
  remoteAssetSlotKey,
  runRemoteAssetSync,
  type RemoteAssetSyncResult,
} from '../lib/remote-asset-sync';
import { useAudioStore } from './audio-store';
import type { AudioBatchResult } from './audio-store';
import { isQuotaError, notify } from './store-utils';
import { detach } from './db-write';
import { mutationFail, mutationOk, type MutationResult } from './store-result';

// ═══════════════════════════════════════════════════════════
// 常量
// ═══════════════════════════════════════════════════════════

/**
 * 传给 `readAssetZip` 的停滞超时。
 *
 * 不传就是默认 15s；显式传是为了让"一个死掉的解码 worker 不该把界面永久挂住"
 * 这件事在**调用点**可见（§7.6：不可取消的转圈是用户中途强刷的原因）。
 * 给得比默认宽一点，因为一个 200 文件的包在慢机器上确实会喘。
 */
export const ASSET_IMPORT_STALL_TIMEOUT_MS = 25_000;

/** 导出包的建议文件名前缀；真正的下载动作归 UI */
const EXPORT_FILENAME_PREFIX = '素材包';

// ═══════════════════════════════════════════════════════════
// 对外形状
// ═══════════════════════════════════════════════════════════

/**
 * 按名字分组的视图（§7.3 「按角色」）。
 *
 * 分组键是**原始 `name`，严格 `===`，不做任何归一化**（D2）—— 音频那套
 * `normalizeAudioName` 是音频自己的规矩，素材刻意不采用。
 */
export interface AssetGroup {
  /** 原始名字，即分组键 */
  name: string;
  /** 组内全部行，按 类型顺序 → 基图优先 → 变体名 排序 */
  rows: AssetMetaRecord[];
  total: number;
  /**
   * 带变体的行数 —— 让**累积的重复可见**而不是藏起来（D11 的成本，§7.3 明写要显示）。
   * 永不覆盖的代价就是同一个角色下会慢慢堆出 `_2`、`_3`，界面得说出来。
   */
  variantCount: number;
  /** 有基图（无变体行）的类型 */
  baseTypes: AssetType[];
  /** 组里出现过、但**没有基图**的类型 —— §8 的「无主图」，删基图后的常态 */
  baselessTypes: AssetType[];
}

/** 一次导入的完整回执；`message` 就是那条唯一的汇总提示 */
export interface AssetImportSummary {
  /**
   * 每一个压缩包都读成功了吗。**混合导入时是"与"** —— 一个包读不出来就是 false，
   * 但那**不掩盖**另一半成功导入的内容（计数照样是真的）。
   * 具体的读取失败原因在 {@link readErrors} 里，一条也不丢。
   */
  read: boolean;
  /**
   * 读取失败的人话原因（每个读不出来的压缩包一条）。
   *
   * 与 `read` 分开存在是为了让"致命读取失败"与"读得好好的、只是什么都没变"**可区分**:
   * 前者要说出哪个包坏了，后者只该说"全部跳过"。混合导入时两种结局可以同时发生。
   *
   * **可选**是为了让别处手写的回执字面量（测试替身、UI 的桩数据）不因为新增字段而
   * 编译不过 —— 本 store 产出的回执一定带着它；读的时候按 `?? []` 兜。
   */
  readErrors?: string[];
  /** 浏览器配额耗尽而中止（不是个案，后面基本也没戏）。可选同上 */
  quotaHit?: boolean;
  /**
   * 用户中途取消了（`cancelImport()`）。
   *
   * **取消不是失败**: 取消前已经写进去的行**如实留着**（与部分成功同一套纪律），
   * 所以这条要与 `failed` 分开报 —— 把用户自己按的取消说成错误，是在制造焦虑。
   */
  cancelled: boolean;
  assetsAdded: number;
  audioAdded: number;
  duplicatesSkipped: number;
  /** 自动改号的条数（素材改号 + 音频改名之和，同计划器口径） */
  renumbered: number;
  namingConflicts: number;
  /** 立绘上的 mp4（D7 媒体规则） */
  mediaRuleSkipped: number;
  /** 两张路由表都不认的 + `__MACOSX`/dotfile + 解压前就被筛掉的，合计 */
  ignored: number;
  /** 计划里有、但写库没成功的条数 */
  failed: number;
  warnings: ImportWarning[];
  message: string;
}

interface ExportDownload {
  filename: string;
  label?: string;
  blob: Blob;
}

/** 一次导出的完整回执 */
export interface AssetExportResult {
  /** 单包下载。拆包时必须使用 parts，不能只下载第一包。 */
  blob: Blob | null;
  /** 建议下载名；真正的下载归 UI */
  filename: string;
  parts: ExportDownload[];
  originals: ExportDownload[];
  canExportPartial: boolean;
  assets: number;
  audio: number;
  /** 内置曲目（占位授权，不可再分发 —— D17） */
  skippedBuiltin: number;
  /** 本机音乐文件夹曲目（字节不是本应用的） */
  skippedFile: number;
  /** 受保护官方包与创意工坊远程素材（禁止随素材包再分发） */
  skippedProtected?: number;
  /** 导出名撞车而让路的条数（存量重名行的兜底，不抛错） */
  skippedCollision: number;
  /** 字节缺失、未能打包的原件和读取失败的表数 */
  failed: number;
  message: string;
}

/**
 * 改名 / 设为主图的结论 —— **可判别**，因为 UI 要就地区分"被不变式拒了"
 * 和"写库失败了"（§7.4：拒绝要 inline 提示）。
 */
export type AssetMutationOutcome =
  | 'ok'
  | 'not-found'
  /** name / variant 里含类型 token（D16）—— 拒收，不修补 */
  | 'naming-invariant'
  /** 立绘 + mp4（D7） */
  | 'media-rule'
  /**
   * 名字/变体进不了 zip 条目名（D19）: 含 `/` `\` 会在导出包里变成路径、
   * 再导入时被拍平；以 `.` 开头会被当 dotfile 噪音丢掉。两者都过不了往返。
   */
  | 'unrepresentable-name'
  /** 已经是基图，无事可做 */
  | 'already-base'
  /**
   * 已有一次导入在跑 —— 定点导入（{@link useAssetStore} 的 `importForCharacter`）
   * 与整批导入共用同一道互斥闸，所以它也会以"忙"收场。
   * 改名 / 设为主图**永不**返回这个值。
   */
  | 'busy'
  /**
   * 两个类型都写了 `'skip'` —— **只有 `importPortraitPair` 会产出它**。
   *
   * "一张都不生成"意味着这次调用什么也不做，那是调用点写错了。单独一个值是为了
   * 不把**程序错误**混进 `'failed'`（写库失败）里 —— 那两件事的处置完全不同。
   */
  | 'no-crops'
  | 'failed';

export interface AssetMutationResult {
  outcome: AssetMutationOutcome;
  /** 落库后的行（`outcome === 'ok'` 时有） */
  row?: AssetMetaRecord;
  /**
   * 目标位被占，自动编号到了别处时的**原变体**（§5.3）。
   * 本来无变体（从 base 位被挤走）时是空串 `''`，与"没改号"的 undefined 区分。
   */
  renumberedFrom?: string;
}

/**
 * 一个类型在「一源两图」里的取材方式 —— **三态，且三态各有一个字面值**。
 *
 * | 值 | 含义 |
 * |---|---|
 * | {@link CropRect} | **裁剪**: 按这个框（源图像素）过画布真裁，长边受上限约束 |
 * | `'whole'` | **整图**: 原始字节原样存，**不过画布** —— 过一趟画布会把动态 WebP 拍成第一帧、把 JPEG 再有损编码一次，而用户什么都没要求。因此长边上限对它无效：没有"裁"可言。 |
 * | `'skip'` | **不生成这个类型**: 一行都不写，库里既有的同类型行原样不动 |
 *
 * 🔴 **刻意不用"缺省"表达任何一态**（{@link PortraitCropPlan} 两个字段都是必填）。
 * 早期版本用 `crops: { portrait?, avatar? }`，把"省略"读成"整图" —— 于是**没有
 * 任何写法能表示"这个类型不要"**，每次重裁立绘都会顺手再铸一张头像变体，
 * 库按次数累积膨胀。补一个 `null` 当"跳过"能修好行为，但 `undefined` 与 `null`
 * 在 JS 里长得太像（`?.`、解构默认值、`JSON.parse` 都会把两者搅在一起），
 * 调用点写错时静默走另一条分支。字面量 `'whole'` / `'skip'` 读一眼就知道说的是哪一档，
 * 拼错则是编译错误。
 */
export type PortraitCropSpec = CropRect | 'whole' | 'skip';

/**
 * 「一源两图」的取材计划: 两个类型各表一次态，**都必须显式写出来**。
 *
 * 必填不是为了严格而严格 —— 见 {@link PortraitCropSpec} 里那段: 一旦允许省略，
 * 省略的含义就得靠约定，而这个约定恰好是上一版最贵的那个 bug。
 */
export interface PortraitCropPlan {
  portrait: PortraitCropSpec;
  avatar: PortraitCropSpec;
}

/**
 * 裁剪产出的**长边上限**（源图像素），按类型各一档。
 *
 * 数字的来路: 立绘最高渲染到 ~24rem 高、头像最高 ~11.25rem，按 16px 根字号
 * 约合 384px 与 180px。取 2048 / 768 已覆盖 3× 高密度屏并留足余量
 * （3× 分别只需 ~1152 / ~540）。再往上存的是**任何显示面都拿不出来的像素**：
 * 字节按面积平方增长，配额是共享的，而屏幕上一个像素的差别都看不见。
 *
 * 不会放大: `fitWithinMaxEdge` 在"本来就没超"时原样返回，所以一张 300px 的
 * 小图不会被这两个数字撑成 768。
 */
export const PORTRAIT_CROP_MAX_EDGE = 2048;
export const AVATAR_CROP_MAX_EDGE = 768;

/**
 * 「一源两图」的回执（`importPortraitPair`）。
 *
 * 两个 id 各自独立**就是这个形状存在的理由**: 部分成功时 `outcome` 说的是失败的
 * 那一半的理由，而落地的那一半仍然把 id 带回来 —— 调用方据此既能如实提示，
 * 又能立刻用上已经存好的那张图。
 */
export interface PortraitPairResult {
  /** 两半都成才是 `'ok'`；否则是**先出问题的那一半**的理由 */
  outcome: AssetMutationOutcome;
  /** 立绘那一行（成功落地或被哈希认成库里已有行时才有） */
  portraitId?: string;
  /** 头像那一行，同上 */
  avatarId?: string;
}

/** 浏览器配额（§4.5 的配额条） */
export interface AssetStorageEstimate {
  used: number;
  quota: number;
  pct: number;
}

// ═══════════════════════════════════════════════════════════
// 无状态小工具
// ═══════════════════════════════════════════════════════════

function newId(prefix: string): string {
  const c = (globalThis as { crypto?: Crypto }).crypto;
  if (c && typeof c.randomUUID === 'function') return `${prefix}_${c.randomUUID()}`;
  return `${prefix}_${Date.now().toString(36)}${Math.floor(Math.random() * 1e6).toString(36)}`;
}

interface BlobCtorLike {
  new (parts: BlobPart[], options?: { type?: string }): Blob;
}

/**
 * 字节 → Blob，**惰性取全局**。拿不到 `Blob` 返回 null（调用方计入 failed），
 * 不抛 —— 一个没有 Blob 的环境不该让导入路径炸在半途。
 *
 * `slice()` 复制一份独立缓冲区: 直接持解压视图会连带整块底层 buffer 常驻。
 */
function makeBlob(bytes: Uint8Array, mime: string): Blob | null {
  const Ctor = (globalThis as { Blob?: BlobCtorLike }).Blob;
  if (!Ctor) return null;
  return new Ctor([bytes.slice().buffer as ArrayBuffer], { type: mime });
}

/**
 * 素材 MIME → 扩展名的反查表。
 *
 * 用在**字节不是从文件来**的路径上（裁剪产出的 blob 只有 mime，没有文件名），
 * 而 `AssetMetaRecord.ext` 是必填的 —— 导出时的文件名靠它拼。
 *
 * 与音频那张反查表同一套构造与同一条"先到先得"规则: `ASSET_MIME_BY_EXTENSION`
 * 的键序决定谁赢，于是 `image/jpeg` 稳定反查成 `jpg` 而不是 `jpeg`/`jpe`。
 * 两张表都从**同一份正向路由表**推出来，不手写第二份（手写的那份就是漂移的来路）。
 */
const ASSET_EXTENSION_BY_MIME: Readonly<Record<string, string>> = (() => {
  const out: Record<string, string> = {};
  for (const [ext, mime] of Object.entries(ASSET_MIME_BY_EXTENSION)) {
    if (!Object.prototype.hasOwnProperty.call(out, mime)) out[mime] = ext;
  }
  return out;
})();

/** MIME → 扩展名的反查表（导出音频要给文件名一个扩展名，路由表是唯一来源） */
const AUDIO_EXTENSION_BY_MIME: Readonly<Record<string, string>> = (() => {
  const out: Record<string, string> = {};
  for (const [ext, mime] of Object.entries(AUDIO_MIME_BY_EXTENSION)) {
    // 先到先得: `audio/ogg` 反查稳定得到 `ogg` 而不是 `oga`
    if (!Object.prototype.hasOwnProperty.call(out, mime)) out[mime] = ext;
  }
  return out;
})();

/**
 * 给一条待导出的音轨挑扩展名。
 *
 * 音轨名**不带扩展名**（上传路径 `stripExt` 过），而导入器只按扩展名路由，
 * 所以导出时必须补回一个。顺序: `mimeType` 反查 → Blob 自带的 type 反查 →
 * `mp3` 兜底。兜错也不影响往返身份（去重看 名字 + 哈希，不看 mime），
 * 只是重新导入后 `mimeType` 会变成路由表里的那个值。
 */
function audioExportExtension(track: AudioTrack, blob: Blob): string {
  const fromTrack = track.mimeType ? AUDIO_EXTENSION_BY_MIME[track.mimeType] : undefined;
  if (fromTrack) return fromTrack;
  const fromBlob = blob.type ? AUDIO_EXTENSION_BY_MIME[blob.type] : undefined;
  if (fromBlob) return fromBlob;
  return 'mp3';
}

/**
 * 这些 MIME 都表示 zip —— 但**扩展名优先**，MIME 只是兜底（见 {@link isZipFile}）。
 */
const ZIP_MIME_TYPES = new Set([
  'application/zip',
  'application/x-zip-compressed',
  'application/x-zip',
  'multipart/x-zip',
]);

/**
 * 这个文件是压缩包吗 —— 混合拖拽时的路由依据。
 *
 * ⚠️ **先看扩展名，MIME 只兜底**，这不是随手写的顺序: Windows 上 `.zip` 常被报成
 * `application/x-zip-compressed`，某些情况下 `file.type` 干脆是**空字符串**。
 * 只信 MIME 会让 Windows 用户拖进来的包被当成"未知扩展名"静默忽略。
 *
 * （这份平台知识原本住在 UI 的 `isZipFile` 里；"什么算压缩包"是路由决策，
 * 跟着导入管线走才不会两边各有一份。）
 */
export function isZipFile(file: File): boolean {
  if (/\.zip$/i.test(file.name)) return true;
  return ZIP_MIME_TYPES.has(file.type);
}

/** 文件名 → 小写无点扩展名；没有扩展名（或以点开头的隐藏文件）给空串 */
function extensionOf(filename: string): string {
  const dot = filename.lastIndexOf('.');
  return dot > 0
    ? filename
        .slice(dot + 1)
        .trim()
        .toLowerCase()
    : '';
}

/**
 * 一份源字节的素材 MIME —— 先信 `blob.type`，`File` 可以退到文件名扩展名。
 *
 * 顺序是有讲究的，与 {@link isZipFile} 那条平台知识同源: 从磁盘选出来的 `File`
 * 在某些系统 / 某些格式上 `type` 干脆是**空字符串**，只信它会让一张好好的 png
 * 被判成"类型不明"。反过来，`type` 有值时它比扩展名可靠（扩展名可以被改错）。
 *
 * 问不出来就返回 `undefined` —— 调用方据此算失败，**不猜**: 猜错了会给行填上一个
 * 假的 ext/mime，而那两个字段是导出文件名与再导入路由的依据。
 */
function resolveSourceMime(source: Blob): string | undefined {
  const declared = (source.type ?? '').trim().toLowerCase();
  if (declared !== '' && ASSET_EXTENSION_BY_MIME[declared] !== undefined) return declared;
  const named = source as Partial<File>;
  if (typeof named.name === 'string') {
    const byExt = mimeForAssetExtension(extensionOf(named.name));
    if (byExt !== undefined) return byExt;
  }
  return undefined;
}

/**
 * 画布**真的产出了**什么类型 —— 用来给行填 `mime` / `ext`，**取代开裁前的预测**。
 *
 * 🔴 为什么不能信 `resolveOutputMime()` 的预测: 那个函数回答的是"这次**要**编成
 * 什么"，而画布**不保证**照办。webp 编码并非哪儿都有（Firefox 就没有），
 * `toBlob('image/webp')` 按 HTML 规范会静默产出 **PNG 字节**。信预测的结果是库里
 * 出现一行 `mime: image/webp` / `ext: webp` **盖在 PNG 字节上** —— 界面上完全看不
 * 出来（浏览器渲染时嗅探字节），但导出的文件名、再导入时的路由、以及"ext 是权威"
 * 这条契约全在说谎，而且要到用户把包带去另一台机器才炸。
 * image-crop.ts 早就为 gif/avif 讲过同一条理由（"别记一个字节并不具备的类型"），
 * 只是当时没把它落到 webp 上 —— 这里补上，落点在**记账的那一侧**。
 *
 * **只信 blob 自称的类型，绝不嗅字节**: 嗅字节要把整份内容读出来，为一个
 * "几乎总是对得上"的字段付这个代价不划算；而 blob 是编码器自己交回来的，
 * 它比我们的预测近一手。
 *
 * 兜底一律 {@link FALLBACK_OUTPUT_MIME}（PNG），两种情形共用:
 * - `type` 是空串（注入的替身、或某些老引擎不填）；
 * - `type` 不在素材路由表里（含 `video/*`：画布产不出视频，出现即是替身在乱来，
 *   顺着记只会给行编一个更假的 ext）。
 *
 * 为什么兜底是 PNG 而不是"沿用预测": 规范给画布定的默认就是 PNG（请求的类型不被
 * 支持时产出 `image/png`），所以在没有别的线索时它是**最可能为真**的那个；
 * 而沿用预测等于把要修的那个谎原样再写一遍。
 */
function producedAssetType(blob: Blob): { mime: string; ext: string } {
  const declared = (blob.type ?? '').trim().toLowerCase();
  if (declared.startsWith('image/')) {
    const ext = ASSET_EXTENSION_BY_MIME[declared];
    if (ext !== undefined) return { mime: declared, ext };
  }
  return { mime: FALLBACK_OUTPUT_MIME, ext: ASSET_EXTENSION_BY_MIME[FALLBACK_OUTPUT_MIME] };
}

/**
 * 同一份字节，但 `type` 换成 `mime`。**字节一个都不改** —— 所以哈希不变，
 * 去重照样认得出它就是那张图。
 *
 * 为什么需要: 整图路径要原样存源字节（不过画布），但源 blob 的 `type` 可能是空的
 * 或与我们推断出来的 MIME 不一致，而 `AssetMetaRecord.mime` 与字节自称的类型对不上
 * 是日后最难查的一类问题。`type` 已经一致时直接原样返回，连拷贝都省了。
 */
async function sameBytesAs(source: Blob, mime: string): Promise<Blob | null> {
  if ((source.type ?? '').toLowerCase() === mime) return source;
  return makeBlob(new Uint8Array(await source.arrayBuffer()), mime);
}

/** 行排序: 类型顺序 → 基图优先 → 变体名 */
function compareRows(a: AssetMetaRecord, b: AssetMetaRecord): number {
  const ta = ASSET_TYPES.indexOf(a.type);
  const tb = ASSET_TYPES.indexOf(b.type);
  if (ta !== tb) return ta - tb;
  const va = a.variant ?? '';
  const vb = b.variant ?? '';
  if (va === '' && vb !== '') return -1;
  if (vb === '' && va !== '') return 1;
  if (va !== vb) return va.localeCompare(vb, 'zh-Hans-CN');
  return a.createdAt - b.createdAt;
}

/**
 * **玩家动过 = 玩家所有，镜像不再管它**（远程素材 v1 / 审查轮）。
 *
 * 任何由用户发起、会重写这一行的路径（改名 / 提主图 / 取景 …）都必须先过这里:
 * 摘掉 `remote` 戳，这一行从此是**用户自己的**素材。
 *
 * 🔴 少了这一下的症状不是报错，是**下次启动悄悄改回去**: 那个戳是镜像同步认领所有权的
 * 唯一凭据（`remote-asset-sync.ts` 纪律 2/3）。带着戳被改名的行，会同时满足
 * 「声明的位空了 → 把原图再下一份」与「这一行的位不在声明里 → 镜像删掉」两条 ——
 * 玩家眼里就是「我改的名字第二天没了，图还变回了原来那张」。
 *
 * 配套的另一半在 {@link rememberRemoteTombstone}: 光摘戳只保住了**这一行**，
 * 它腾出来的那个**位**仍会被重新下一份原件。
 */
type ProtectedAssetOrigin = 'protected-pack' | 'workshop';
type ManagedAssetMetaRecord = AssetMetaRecord & {
  protectedOrigin?: ProtectedAssetOrigin;
  /** 只有和声明地址、槽位都吻合时才能判定玩家来源。无标记的旧缓存不可据此删除。 */
  remoteOrigin?: 'user-worldbook' | 'public';
};

function readProtectedOrigin(row: AssetMetaRecord | undefined): ProtectedAssetOrigin | undefined {
  const origin = (row as ManagedAssetMetaRecord | undefined)?.protectedOrigin;
  return origin === 'protected-pack' || origin === 'workshop' ? origin : undefined;
}

function isPackLocked(): boolean {
  return isProtectedContentInstalled() && !getActivePackPayload();
}

function isProtectedOrWorkshopRow(row: AssetMetaRecord): boolean {
  if (readProtectedOrigin(row) !== undefined) return true;
  // 无来源的旧缓存只在锁定/导出时保守隐藏，不能当作卸载清单。
  return (
    row.remote !== undefined &&
    !(row as ManagedAssetMetaRecord).remoteOrigin &&
    isProtectedContentInstalled()
  );
}

function isWorkshopWorldBook(book: { id?: string; partition?: string }): boolean {
  return (
    book.partition === 'creative_workshop' ||
    (typeof book.id === 'string' && book.id.startsWith('workshop:'))
  );
}

function isProtectedWorldBook(book: { id?: string; builtIn?: boolean }): boolean {
  if (!isProtectedContentInstalled()) return false;
  return book.builtIn === true || (typeof book.id === 'string' && isProtectedPackBookId(book.id));
}

function claimByUser(row: AssetMetaRecord): AssetMetaRecord {
  // 🔴 detach 而不是 `{ ...row }`：store 里的行是深代理，带 `framing` 的行只展开一层
  //    交给 Dexie 会抛 DataCloneError（改名 / 设主图 / 取景都经过这里）
  // 受保护官方包/工坊来源标记必须保留，防止通过本地改名或调取景绕过导出与锁包隔离。
  const next: ManagedAssetMetaRecord = detach(row);
  delete next.remote;
  return next;
}

/** 造一行的副本并覆盖变体位；**无变体时把键整个去掉**，不留 `variant: undefined` */
function withVariant(row: AssetMetaRecord, variant?: string): AssetMetaRecord {
  // 提主图 / 降级都是用户发起的重写 —— 同样按「玩家动过 = 玩家所有」摘戳
  const next: AssetMetaRecord = { ...claimByUser(row), updatedAt: Date.now() };
  if (variant === undefined || variant === '') delete next.variant;
  else next.variant = variant;
  return next;
}

// ═══════════════════════════════════════════════════════════
// Store
// ═══════════════════════════════════════════════════════════

export const useAssetStore = defineStore('asset', () => {
  // ── 库 ────────────────────────────────────────────────
  const assets = ref<AssetMetaRecord[]>([]);
  const loading = ref(false);
  const importing = ref(false);
  const exporting = ref(false);

  /**
   * 导入进度，仅在 `importing` 期间有意义（§7.6）。
   *
   * 两段口径不同，靠 {@link progressPhase} 区分:
   * - `'read'` 解压段 —— `progressTotal` 恒为 **0**，即"没有分母"，只能显示已完成条目数。
   *   asset-zip 的 `total` 会随发现新条目往上长，拿它当分母会让百分比**倒退**。
   * - `'write'` 写库段 —— 计划已定，`progressTotal` 是固定的行数，可以显示真百分比。
   *
   * 所以 UI 的规矩是: **`progressTotal <= 0` 就别算百分比**（也别除它）。
   */
  const progressDone = ref(0);
  const progressTotal = ref(0);
  const progressPhase = ref<'idle' | 'read' | 'write'>('idle');

  /**
   * `navigator.storage.persist()` 的结果: null = 还没问过。
   *
   * 它**可以被拒**，而拒绝不是错误 —— 记下来给配额条如实显示，绝不阻塞导入（§4.5）。
   */
  const storagePersisted = ref<boolean | null>(null);

  let initialized = false;
  /** 只在**首次导入成功**后请求一次持久化，不在启动期（§4.5） */
  let persistRequested = false;
  /**
   * 在飞导入的取消闸。不进响应式状态 —— 它是宿主对象，只被动作读写
   * （同 audio-store 对目录句柄的处理）。
   */
  let abortController: AbortController | null = null;

  /**
   * 取消在飞的导入（UI 的取消按钮绑的就是这个名字）。
   *
   * 一个不可取消的转圈是用户中途强刷页面的原因，而强刷发生在写库中途才是真的糟糕
   * （§7.6）。取消**不回滚**已写入的行: 部分成功如实留着，与逐条 try/catch 那套纪律
   * 是同一条 —— 回滚反而会把用户已经拿到的东西再拿走。
   */
  function cancelImport(): void {
    abortController?.abort();
  }

  // ── 视图 ──────────────────────────────────────────────

  /** 全部素材（§7.3 「全部素材」），含名字匹配不到任何角色的行 */
  const flat = computed<AssetMetaRecord[]>(() =>
    [...assets.value].sort(
      (a, b) => a.name.localeCompare(b.name, 'zh-Hans-CN') || compareRows(a, b),
    ),
  );

  /** 按名字分组（§7.3 「按角色」）—— 严格 `===` 分组，不归一化（D2） */
  const groups = computed<AssetGroup[]>(() => {
    const byName = new Map<string, AssetMetaRecord[]>();
    for (const row of assets.value) {
      const list = byName.get(row.name);
      if (list) list.push(row);
      else byName.set(row.name, [row]);
    }
    const out: AssetGroup[] = [];
    for (const [name, rows] of byName) {
      const sorted = [...rows].sort(compareRows);
      const baseTypes: AssetType[] = [];
      const baselessTypes: AssetType[] = [];
      for (const type of ASSET_TYPES) {
        const inType = sorted.filter((r) => r.type === type);
        if (inType.length === 0) continue;
        if (inType.some((r) => r.variant === undefined || r.variant === '')) baseTypes.push(type);
        else baselessTypes.push(type);
      }
      let variantCount = 0;
      for (const r of sorted) if (r.variant !== undefined && r.variant !== '') variantCount += 1;
      out.push({
        name,
        rows: sorted,
        total: sorted.length,
        variantCount,
        baseTypes,
        baselessTypes,
      });
    }
    out.sort((a, b) => a.name.localeCompare(b.name, 'zh-Hans-CN'));
    return out;
  });

  function findAsset(id: string): AssetMetaRecord | undefined {
    return assets.value.find((a) => a.id === id);
  }

  /** 同 `(name, type)` 下的全部行 —— 分配与设为主图都按这个作用域算 */
  function rowsInGroup(name: string, type: AssetType): AssetMetaRecord[] {
    return assets.value.filter((a) => a.name === name && a.type === type);
  }

  // ═══ 库加载 ═══════════════════════════════════════════

  async function refreshAssets(): Promise<void> {
    try {
      const all = await getAssets();
      assets.value = isPackLocked() ? all.filter((row) => !isProtectedOrWorkshopRow(row)) : all;
    } catch {
      // IndexedDB 不可用 → 空库，界面照样能开（对齐 audio-store 的降级）
      assets.value = [];
    }
  }

  /** 清理持久化的受保护官方包与创意工坊远程素材行（退登 / 切号 / 卸载时调用） */
  async function purgeProtectedRemoteAssets(): Promise<void> {
    revokeAllUrls();
    const purgedSlots = new Set<string>();
    try {
      // 在一个事务内选取并删除，避免清理期间同一槽位重新写入了其他账号或玩家素材。
      const db = getDatabase();
      await db.transaction('rw', db.assetMeta, db.assetBlobs, async () => {
        const targets = (await getAssets()).filter((row) => readProtectedOrigin(row) !== undefined);
        for (const row of targets) {
          purgedSlots.add(remoteAssetSlotKey(row.name, row.type, row.variant));
        }
        const ids = targets.map((row) => row.id);
        await db.assetMeta.bulkDelete(ids);
        await db.assetBlobs.bulkDelete(ids);
      });
      if (purgedSlots.size > 0) {
        try {
          const { useSettingsStore } = await import('./settings-store');
          const s = useSettingsStore().settings;
          if (Array.isArray(s.remoteAssetTombstones) && s.remoteAssetTombstones.length > 0) {
            const next = s.remoteAssetTombstones.filter((key) => !purgedSlots.has(key));
            if (next.length !== s.remoteAssetTombstones.length) {
              s.remoteAssetTombstones = next;
            }
          }
        } catch {
          /* 设置 store 不可用时跳过墓碑清理 */
        }
      }
    } catch {
      // 持久化失败时维持已经隐藏的投影，不重新展示待清理素材。
      return;
    }
    await refreshAssets();
  }

  let remoteController: AbortController | undefined;
  onScopeDispose(() => remoteController?.abort());
  let wasProtectedInstalled = isProtectedContentInstalled();

  onScopeDispose(
    subscribePackRuntime(() => {
      remoteController?.abort();
      const nowProtected = isProtectedContentInstalled();
      const locked = isPackLocked();
      if (locked) {
        revokeAllUrls();
        assets.value = assets.value.filter((row) => !isProtectedOrWorkshopRow(row));
        void refreshAssets();
      } else if (wasProtectedInstalled && !nowProtected) {
        // 受保护内容包已卸载：立刻释放内存 URL 并清理持久化的受保护/工坊远程素材
        assets.value = assets.value.filter((row) => readProtectedOrigin(row) === undefined);
        void purgeProtectedRemoteAssets();
      } else {
        void refreshAssets();
      }
      wasProtectedInstalled = nowProtected;
    }),
  );

  watch(
    () => discordSession.value?.user?.id ?? null,
    (nextUserId, prev) => {
      remoteController?.abort();
      if (prev !== null && prev !== nextUserId) {
        assets.value = assets.value.filter((row) => readProtectedOrigin(row) === undefined);
        void purgeProtectedRemoteAssets();
      }
    },
    { flush: 'sync' },
  );

  /** 幂等；分区 onMounted 里调 */
  async function init(): Promise<void> {
    if (initialized) return;
    initialized = true;
    loading.value = true;
    try {
      await refreshAssets();
    } finally {
      loading.value = false;
    }
  }

  // ═══ object URL（LRU + 逐出即撤销，§7.5）═══════════════

  /**
   * 本 store 持有的**唯一**一份缓存。`loadBlob` 就是 `getAssetBlob` —— 单层间接，
   * 对齐 audio-singleton.ts 的 `BlobResolver`（D6）: 日后字节搬去磁盘层，改的是这一行。
   */
  let urlCache: AssetUrlCache | null = null;
  function cache(): AssetUrlCache {
    if (!urlCache) urlCache = createAssetUrlCache({ loadBlob: getAssetBlob });
    return urlCache;
  }

  /**
   * 取素材的 object URL；字节缺失返回 null。
   *
   * ⚠️ **绝不持久化返回值**（§7.5）: 存逻辑键（name/type/variant），渲染时再来取。
   * object URL 只在当前会话有效，刷新/逐出/`revokeAllUrls()` 之后立刻是死链。
   */
  async function assetUrl(id: string): Promise<string | null> {
    if (isPackLocked() && !findAsset(id)) {
      const row = await getAsset(id).catch(() => undefined);
      if (row && isProtectedOrWorkshopRow(row)) return null;
    }
    return cache().get(id);
  }

  /**
   * 取素材的**原始字节**；查无此行、或元数据在而字节丢了，都返回 `null`。
   *
   * 为什么要有它，而不是让调用点自己 `import { getAssetBlob }`: store 是 UI
   * 通往 Dexie 的**唯一边界**（本文件开头「边界」那条），而"我要的是字节不是
   * object URL"是个正当需求 —— 裁剪台要喂给画布的就是源字节。少了这个动作，
   * 需要字节的组件只能绕过 store 直取数据库，于是 D6 那条注入缝（日后换磁盘层
   * 只改一行）从"一处"变成"一处 + 每个绕过去的调用点"。
   *
   * 🔴 **不吞异常**: 读失败（IndexedDB 挂了、事务被中止）与"这条素材没有字节"
   * 是两件事，调用点的话术也不一样（前者"可以再试一次"，后者"图像已丢失"）。
   * 在这里 catch 成 `null` 会把两者压成一句话。
   */
  async function assetBlob(id: string): Promise<Blob | null> {
    if (isPackLocked() && !findAsset(id)) {
      const row = await getAsset(id).catch(() => undefined);
      if (row && isProtectedOrWorkshopRow(row)) return null;
    }
    return (await getAssetBlob(id)) ?? null;
  }

  /** 同步窥视已铸造的 URL，不触发加载 */
  function peekAssetUrl(id: string): string | null {
    return cache().peek(id);
  }

  function releaseAssetUrl(id: string): void {
    cache().release(id);
  }

  /**
   * 这一条的**字节换了 / 行没了** —— 作废缓存里那条 URL。
   *
   * 与 {@link releaseAssetUrl} 别混: release 是「我这一份用完了」（还引用），
   * evict 是「这条 URL 已经不代表现在的字节了」（作废条目）。拿 release 当作废用会
   * 在两个持有者时留着旧图不更新、在一个持有者时打死一张正在显示的图。
   */
  function evictAssetUrl(id: string): void {
    cache().evict(id);
  }

  /** 分区 unmount 时调：撤销全部存活 URL */
  function revokeAllUrls(): void {
    urlCache?.revokeAll();
  }

  // ═══ 配额与持久化（§4.5）═══════════════════════════════

  /**
   * 浏览器存储用量。与 settings-store 的 `getStorageUsage()` 同一套
   * `navigator.storage.estimate()` 口径（那边是设置页的通用配额条，这边要和
   * `storagePersisted` 一起喂素材分区的配额条），全局惰性引用，不支持就返回 null。
   */
  async function getStorageEstimate(): Promise<AssetStorageEstimate | null> {
    try {
      const nav = (globalThis as { navigator?: Navigator }).navigator;
      if (!nav?.storage || typeof nav.storage.estimate !== 'function') return null;
      const est = await nav.storage.estimate();
      const used = est.usage ?? 0;
      const quota = est.quota ?? 0;
      return { used, quota, pct: quota > 0 ? (used / quota) * 100 : 0 };
    } catch {
      return null;
    }
  }

  /**
   * 请求持久化存储 —— **首次导入成功之后**才问，不在启动期（§4.5）。
   *
   * Chromium 默认是 best-effort 存储，磁盘吃紧时**整库**可被驱逐，而本项目今天
   * 没有任何地方请求过持久化 —— 一次驱逐会连存档和音频一起带走。
   * **可以被拒**，拒绝只是记录下来给配额条，绝不阻塞导入。
   */
  async function requestPersistence(): Promise<boolean | null> {
    try {
      const nav = (globalThis as { navigator?: Navigator }).navigator;
      if (!nav?.storage || typeof nav.storage.persist !== 'function') return null;
      if (typeof nav.storage.persisted === 'function' && (await nav.storage.persisted())) {
        storagePersisted.value = true;
        return true;
      }
      const granted = await nav.storage.persist();
      storagePersisted.value = granted;
      return granted;
    } catch {
      // 浏览器不支持 / 抛了 —— 记成"不知道"，不写 false（那是"被拒"的意思）
      return null;
    }
  }

  // ═══ 分配器复用（§5.3）═══════════════════════════════

  interface SlotAllocation {
    ok: boolean;
    variant?: string;
    renumberedFrom?: string;
    reason?: AssetMutationOutcome;
  }

  /**
   * 给一个目标位算终态变体 —— 借导入器**同一个**分配器
   * （{@link allocateVariantSlot}），不另写一份 max+1。
   *
   * 🔴 曾经的做法是把目标行 `formatAssetFilename` 成文件名再喂给 `planImport`
   * 反推。**那是错的**: 文件名是有损载体，计划器的 `basenameOf` 会在最后一个
   * 分隔符处拍平，于是名字里带 `/`（`圣殿/内庭`）的行被算到另一个 `(name, type)`
   * 组上 —— 两行都以为 base 位空着，一个组里坐出**两个基图**，D11 当场破功；
   * 名字以 `.` 开头还会被判成 dotfile 噪音，表现成莫名其妙的 `'failed'`。
   * 复用分配器是对的，用文件名当载体是错的 —— 现在只复用后者的槽位计算。
   *
   * 合法性三关由这里自己把: D16 命名不变式 / D19 zip 条目名可承载性 / D7 媒体规则。
   * 之前它们是从 `planImport` 的拒收理由里白拿的，现在换成显式判断 —— 反而更清楚
   * 谁在管什么。
   */
  function allocateSlot(
    target: { name: string; type: AssetType; variant?: string; ext: string },
    excludeIds: readonly string[] = [],
  ): SlotAllocation {
    const gate = checkNameGates(target);
    if (gate !== null) return { ok: false, reason: gate };

    const skip = new Set(excludeIds);
    const rows = assets.value.filter((a) => !skip.has(a.id));
    const allocated = allocateVariantSlot(target.name, target.type, target.variant, rows);

    const out: SlotAllocation = { ok: true };
    if (allocated.variant !== undefined) out.variant = allocated.variant;
    if (allocated.renumberedFrom !== undefined) out.renumberedFrom = allocated.renumberedFrom;
    return out;
  }

  /**
   * 这一行**能不能存在** —— 与"它该占哪个槽位"分开的三道闸门；过不了就拒，不修补。
   *
   * - **D16 命名不变式**: name 的任何下划线段、variant 的任何段等于类型 token。
   *   没有它，`(苏婉, 头像, 变体=立绘)` 一次导出再导入就静默变成
   *   `(苏婉_头像, 立绘, 无变体)`。
   * - **D19 zip 条目名可承载性**（新）: 名字/变体带 `/` `\` 会在导出包里变成**路径**，
   *   再导入时被拍平成别的名字；名字以 `.` 开头在导入侧算 dotfile 噪音、整条被丢掉。
   *   两者都过不了 §5.4 的往返，所以在**唯一能产生它们的入口**（改名）拦住 ——
   *   导入侧拍平 basename 在先，本来就造不出这两种名字。
   *   ⚠️ **空白照原样留着**: 前后空格在 zip 条目名里是可表示的，D2 要求名字保持原始，
   *   trim 掉等于替用户改名。
   * - **D7 媒体规则**: mp4 只能落在不需要 alpha 的类型上。
   *
   * 归属说明: 前两条判据都住在 `@engine/assets/asset-filename`（引擎层，全部入口共用）。
   * D19 那条曾在本文件里另存一份私有实现，远程素材 v1 的波 1 把它提到引擎层之后
   * 本地那份已删 —— 远程目录解析器与改名入口现在读的是**同一份**判据。
   */
  function checkNameGates(target: {
    name: string;
    type: AssetType;
    variant?: string;
    ext: string;
  }): AssetMutationOutcome | null {
    const { name, type, variant, ext } = target;
    if (name === '') return 'naming-invariant';
    if (violatesNamingInvariant(name, variant)) return 'naming-invariant';
    if (violatesZipEntryName(name, variant)) return 'unrepresentable-name';
    if (!isMediaAllowed(type, ext)) return 'media-rule';
    return null;
  }

  // ═══ 导入（一键，两个入口共用一份实现 —— D9）═══════════

  /** `ExistingRows` 的音频半边: 只取计划器真正会看的字段 */
  function toExistingAudio(tracks: readonly AudioTrack[]): ExistingRows['audio'] {
    return tracks.map((t) => ({ id: t.id, name: t.name, source: t.source, hash: t.hash }));
  }

  function emptySummary(): AssetImportSummary {
    return {
      read: false,
      readErrors: [],
      quotaHit: false,
      cancelled: false,
      assetsAdded: 0,
      audioAdded: 0,
      duplicatesSkipped: 0,
      renumbered: 0,
      namingConflicts: 0,
      mediaRuleSkipped: 0,
      ignored: 0,
      failed: 0,
      warnings: [],
      message: '',
    };
  }

  /** 计划的定量部分 → 摘要（写库结果由调用侧补） */
  function summarizePlan(plan: ImportPlan, preFilteredNoise: number): AssetImportSummary {
    let mediaRuleSkipped = 0;
    let unknownExtension = 0;
    for (const skip of plan.skips) {
      if (skip.reason === 'mp4-on-立绘') mediaRuleSkipped += 1;
      else if (skip.reason === 'unknown-extension') unknownExtension += 1;
    }
    return {
      read: true,
      readErrors: [],
      quotaHit: false,
      cancelled: false,
      assetsAdded: 0,
      audioAdded: 0,
      duplicatesSkipped: plan.summary.duplicatesSkipped,
      renumbered: plan.summary.renumbered,
      namingConflicts: plan.summary.namingConflicts,
      mediaRuleSkipped,
      // 解压前就被筛掉的条目（PSD / readme / __MACOSX）计划器根本没见过，
      // 得把 asset-zip 报回来的那份并进来，否则摘要会漏说"忽略了什么"
      ignored: plan.summary.noise + unknownExtension + preFilteredNoise,
      failed: 0,
      warnings: [...plan.warnings],
      message: '',
    };
  }

  const WARNING_TEXT: Readonly<Record<ImportWarning, string>> = {
    'hash-unavailable': '哈希不可用，已跳过去重',
    'suspect-filename-encoding': '文件名编码可疑，建议用支持 UTF-8 的压缩工具重新打包',
    'suspect-missing-type':
      '部分文件名疑似漏写类型（如 `_头像`），请检查它们是否落到了预期的角色下',
  };

  /**
   * 解压阶段的进度 —— **刻意不设分母**（`progressTotal` 留 0，phase 报 `'read'`）。
   *
   * 为什么: `onProgress` 的 `total` 是"**到目前为止发现的**可导入条目数"，它会往上长
   * （zip 的条目总数写在文件末尾的中央目录里，流式解压从头读局部头，读完之前根本不可知；
   * asset-zip 刻意不去倒扒 EOCD 拼一个把噪音也算进去的假分母）。于是 `done/total`
   * 这个百分比**会往回跳** —— 一个会倒退的进度条读起来就是坏了。
   *
   * 所以解压段按"不确定态"处理（UI 显示「正在读取… n」，没有百分比），真百分比留给
   * 写库段 —— 那时计划已经定了，`progressTotal` 是个诚实的固定值。
   * 另一条路（按压缩字节算连续百分比）也成立，但那要求两段用两套口径，
   * 而两段共用同一对计数器时，"读取段没有分母"是更小、更诚实的改动。
   */
  function onReadProgress(done: number, _total: number): void {
    // _total 刻意丢弃 —— 见上：它会长，拿它做分母就是让进度条倒退
    progressTotal.value = 0;
    progressDone.value = done;
    progressPhase.value = 'read';
  }

  /**
   * 取消的错误码。用 `AssetZipErrorCode` 标注**不是装饰**: asset-zip 那边若把这个
   * 成员改名或删掉，本行会在编译期炸掉，而不是让取消静默退化成一个红色错误提示。
   */
  const ABORTED_CODE: AssetZipErrorCode = 'aborted';

  /** 这个错误是"用户取消"而不是"包坏了"吗 */
  function isAbortError(e: unknown, signal?: AbortSignal): boolean {
    if (signal?.aborted) return true;
    if (e instanceof AssetZipError && e.code === ABORTED_CODE) return true;
    // 非 asset-zip 抛的中止（DOMException）也认，取消永远不该被报成失败
    return (e as { name?: unknown } | null)?.name === 'AbortError';
  }

  /** 唯一那条汇总文案（§7.2）—— 两个入口、两个半边，都只播报这一行 */
  function buildImportMessage(s: AssetImportSummary): string {
    const parts = [`素材 ${s.assetsAdded} 新增`, `音频 ${s.audioAdded} 新增`];
    if (s.duplicatesSkipped > 0) parts.push(`跳过 ${s.duplicatesSkipped} 重复`);
    if (s.renumbered > 0) parts.push(`编号 ${s.renumbered}`);
    if (s.namingConflicts > 0) parts.push(`命名冲突 ${s.namingConflicts}`);
    if (s.mediaRuleSkipped > 0) parts.push(`立绘不支持 mp4 ${s.mediaRuleSkipped}`);
    if (s.ignored > 0) parts.push(`忽略无关文件 ${s.ignored}`);
    if (s.failed > 0) parts.push(`失败 ${s.failed}`);
    let msg = parts.join(' · ');
    for (const w of s.warnings) msg += `；${WARNING_TEXT[w]}`;
    return msg;
  }

  /**
   * "重新导入一遍"这句话在**算不出哈希**的机器上是假的 —— 去重靠哈希，
   * `hash-unavailable` 时再导一遍会把已有的全部当成新文件、自动编号成 `_2`、`_3`。
   * 这个代码库对"如实呈现部分成功"是认真的，话术就得跟着真相走。
   */
  function reimportHint(s: AssetImportSummary): string {
    return s.warnings.includes('hash-unavailable')
      ? '注意：这台机器上算不出文件哈希（多半是用明文 http 访问的），' +
          '再导一次**不会**识别出重复，已有的会被再导入一份并自动编号。'
      : '重新导入同一个包即可补齐 —— 已有的会被识别成重复而跳过。';
  }

  /**
   * **一次导入 = 一条提示**（§7.2）。所有入口都在这里收口，包括混合导入合并之后的那份。
   *
   * 分支顺序即优先级: 取消 → 配额满 → 有写入失败 → 有新增 → 什么都没变。
   * 读取失败（坏压缩包）**不是一个独立分支**，而是附在上面任意一条后面 ——
   * "一个包读不出来 + 十张图导进来了"必须同时说出来: 只说前者是在谎报数据丢失，
   * 只说后者是在藏起一个真实的失败。
   */
  function notifyImportSummary(s: AssetImportSummary): AssetImportSummary {
    const counts = buildImportMessage(s);
    const changed = s.assetsAdded + s.audioAdded > 0;
    const readErrors = s.readErrors ?? [];
    // 读取失败的尾巴，附在任何分支后面
    const readTail =
      readErrors.length > 0
        ? `另有 ${readErrors.length} 个文件读取失败：${readErrors.join('；')}`
        : '';

    let text: string;
    let type: 'info' | 'error';

    if (s.cancelled) {
      text =
        `已取消导入：${counts}。取消前写入的内容都留在库里（不是坏数据）。` +
        reimportHint(s) +
        (readTail ? ` ${readTail}` : '');
      type = 'info';
    } else if (s.quotaHit === true) {
      text =
        `${counts}。浏览器存储空间已满，剩下的文件没有继续导入。` +
        '已导入的内容都已落库并保留；素材字节存在浏览器配额里，几百 MB 的素材包很容易撑满。' +
        (readTail ? ` ${readTail}` : '');
      type = 'error';
    } else if (s.failed > 0) {
      text =
        `${counts}。有 ${s.failed} 个文件没能写入（已写入 ${s.assetsAdded + s.audioAdded} 个）。` +
        `已写入的都完整保留，没写入的库里一个字节都没留下。${reimportHint(s)}` +
        (readTail ? ` ${readTail}` : '');
      type = 'error';
    } else if (changed) {
      // 有东西进来了就不是"导入失败" —— 但坏包照样说清楚，不藏
      text = readTail ? `${counts}。${readTail}` : counts;
      type = readTail ? 'error' : 'info';
    } else if (readErrors.length > 0) {
      // 纯失败: 什么都没进来，只有坏包
      text = `导入失败：${readErrors.join('；')}`;
      type = 'error';
    } else {
      text = `${counts}（全部跳过，库没有变化）`;
      type = 'info';
    }

    // `message` **就是**用户看到的那句话 —— 回执与提示不该是两套说法
    s.message = text;
    notify(text, type);
    return s;
  }

  /**
   * 把若干半边的回执并成一份 —— 混合导入（若干 zip + 一堆散文件）只该产出一份回执。
   *
   * 诚实规则:
   * - `read` 取**与**，但读取失败的原因逐条留在 `readErrors` 里，绝不让它盖住
   *   另一半真的导进来的东西；
   * - 计数逐项相加，`cancelled` / `quotaHit` 取或；
   * - 告警**取并集**（按首次出现顺序去重）—— 一台算不出哈希的机器，
   *   两个半边都会报 `hash-unavailable`，用户只需要看到一次。
   */
  function mergeSummaries(parts: readonly AssetImportSummary[]): AssetImportSummary {
    const out = emptySummary();
    if (parts.length === 0) {
      out.read = true;
      return out;
    }
    out.read = parts.every((p) => p.read);
    const warnings: ImportWarning[] = [];
    const readErrors: string[] = [];
    for (const p of parts) {
      readErrors.push(...(p.readErrors ?? []));
      out.cancelled = out.cancelled || p.cancelled;
      out.quotaHit = out.quotaHit === true || p.quotaHit === true;
      out.assetsAdded += p.assetsAdded;
      out.audioAdded += p.audioAdded;
      out.duplicatesSkipped += p.duplicatesSkipped;
      out.renumbered += p.renumbered;
      out.namingConflicts += p.namingConflicts;
      out.mediaRuleSkipped += p.mediaRuleSkipped;
      out.ignored += p.ignored;
      out.failed += p.failed;
      for (const w of p.warnings) if (!warnings.includes(w)) warnings.push(w);
    }
    out.warnings = warnings;
    out.readErrors = readErrors;
    out.message = buildImportMessage(out);
    return out;
  }

  /** 在飞导入的互斥闸 —— 两个入口共用一份，返回非空就表示"别开第二个" */
  function rejectIfBusy(): AssetImportSummary | null {
    if (!importing.value) return null;
    const busy = emptySummary();
    busy.message = '已有一个导入正在进行，请等它结束。';
    notify(busy.message, 'error');
    return busy;
  }

  /**
   * 导入的**公共下半程**: 攒基准行 → `planImport` → 照单写行 → 刷新 → 一条摘要。
   *
   * zip 与单文件两个入口在这里汇合（§7.3 承诺的单文件导入不该长出第二条管线）。
   * 于是路由（`.mp3` 落音频）、D16 拒收、哈希去重、变体编号、署名合并、部分成功回执
   * 全部**白拿** —— 上半程的差别只有"字节从哪来、清单从哪来"。
   */
  async function executeImport(
    entries: readonly DecodedEntry[],
    manifest: ImportManifest | undefined,
    preFilteredNoise: number,
    signal?: AbortSignal,
    progress: { base?: number; indeterminate?: boolean } = {},
  ): Promise<AssetImportSummary> {
    // ── 攒基准行 ──
    await refreshAssets();
    let audioRows: AudioTrack[] = [];
    try {
      audioRows = await getAudioTracks();
    } catch {
      // 音频表读不到 → 当作没有音频行。去重会失效、撞名会编号，但不该整包失败
      audioRows = [];
    }
    const existing: ExistingRows = {
      assets: assets.value.map((a) => ({
        id: a.id,
        name: a.name,
        type: a.type,
        variant: a.variant,
        hash: a.hash,
      })),
      audio: toExistingAudio(audioRows),
    };

    // ── 定计划（全部决策都在这一行里发生）──
    const plan = planImport(entries, existing, manifest);
    const summary = summarizePlan(plan, preFilteredNoise);
    // 进度进入第二段（写库）: 单批时这里有诚实的固定分母，可以显示真百分比。
    // **混合导入是不确定态**（`indeterminate`）: 后面还有几批、每批几行要等各自规划完
    // 才知道，分母会往上长 —— 那正是会让百分比倒退的情形，所以干脆不给分母。
    // 同样先写计数、最后翻 phase（见 importZip 开头那段注释）
    const progressBase = progress.base ?? 0;
    progressDone.value = progressBase;
    progressTotal.value = progress.indeterminate
      ? 0
      : progressBase + plan.assets.length + plan.audio.length;
    progressPhase.value = 'write';

    let quotaHit = false;
    const now = Date.now();

    // ── 素材半边 ──
    for (const planned of plan.assets) {
      // 取消: 已经写进去的行**如实留着**，只是不再往下写（写库是大包里耗时的那一半）
      if (signal?.aborted) {
        summary.cancelled = true;
        break;
      }
      try {
        const blob = makeBlob(planned.entry.bytes, planned.mime);
        if (!blob) {
          summary.failed += 1;
          continue;
        }
        const meta: AssetMetaRecord = {
          id: newId('asset'),
          name: planned.name,
          type: planned.type,
          ext: planned.ext,
          mime: planned.mime,
          bytes: planned.entry.bytes.length,
          createdAt: now,
          updatedAt: now,
        };
        if (planned.variant !== undefined) meta.variant = planned.variant;
        if (planned.entry.hash !== undefined) meta.hash = planned.entry.hash;
        if (planned.credit !== undefined) meta.credit = planned.credit;
        if (planned.license !== undefined) meta.license = planned.license;
        // 取景同署名: 文件名承载不了，只能靠清单带走（D10 —— 清单补显示元数据，
        // 永不碰身份）。计划器已经夹逼过；被判成重复的条目根本走不到这里，
        // 于是清单永远改不动一条既有行的取景。
        if (planned.framing !== undefined) meta.framing = planned.framing;
        await saveAsset(meta, blob);
        summary.assetsAdded += 1;
      } catch (e) {
        summary.failed += 1;
        if (isQuotaError(e)) {
          quotaHit = true;
          break;
        }
      } finally {
        progressDone.value += 1;
      }
    }

    // ── 音频半边（同一个包、同一次导入 —— §7.2）──
    if (!quotaHit && !summary.cancelled) {
      for (const planned of plan.audio) {
        if (signal?.aborted) {
          summary.cancelled = true;
          break;
        }
        try {
          const blob = makeBlob(planned.entry.bytes, planned.mime);
          if (!blob) {
            summary.failed += 1;
            continue;
          }
          const track: AudioTrack = {
            id: newId('audio'),
            name: planned.name,
            kind: 'music',
            // 从 zip 进来的字节只能落 IndexedDB：'file' 要目录句柄，'builtin' 是内置清单
            source: 'blob',
            mimeType: planned.mime,
            size: planned.entry.bytes.length,
            tags: [...planned.tags],
            createdAt: now,
            updatedAt: now,
          };
          if (planned.entry.hash !== undefined) track.hash = planned.entry.hash;
          // 署名照原样落库（AudioTrack 新增的 credit / license 两列，非索引属性，
          // 无需升版）。清单存在的全部理由就是让文件名承载不了的署名活下来（D10）——
          // 导入时丢掉它，等于让这条链条断在最后一步。
          if (planned.credit !== undefined) track.credit = planned.credit;
          if (planned.license !== undefined) track.license = planned.license;
          await saveAudioTrack(track, blob);
          summary.audioAdded += 1;
        } catch (e) {
          summary.failed += 1;
          if (isQuotaError(e)) {
            quotaHit = true;
            break;
          }
        } finally {
          progressDone.value += 1;
        }
      }
    }

    // ── 刷新两边的库 ──
    await refreshAssets();
    if (summary.audioAdded > 0) {
      try {
        // 音频半边写完必须让音频分区看见 —— 调它的**公开动作**，不碰它的内部状态
        await useAudioStore().refreshTracks();
      } catch {
        // 无 Pinia 上下文 / 音频 store 起不来: 素材半边已经落库，不该因此报失败
      }
    }

    // ── 首次导入成功才请求持久化（§4.5），永不阻塞 ──
    if (!persistRequested && summary.assetsAdded + summary.audioAdded > 0) {
      persistRequested = true;
      await requestPersistence();
    }

    summary.quotaHit = quotaHit;
    summary.message = buildImportMessage(summary);
    // ⚠️ **不在这里 notify**: 一次导入只该有一条提示（§7.2），而"一次导入"可能由
    // 多个半边组成（混合拖拽 = 若干 zip + 一堆散文件）。提示统一由
    // {@link notifyImportSummary} 在最外层发一次。
    return summary;
  }

  /**
   * 读一个压缩包并执行 —— **半边**，不发提示。
   *
   * 独立成函数是为了让 `importZip` 与 `importAny` 用同一段逻辑: 一个包读坏了，
   * 它只是这次导入里失败的**一半**，不该由它决定整次导入怎么播报。
   */
  async function runZipHalf(
    file: File | Blob | Uint8Array,
    signal: AbortSignal | undefined,
    progress: { base?: number; indeterminate?: boolean } = {},
  ): Promise<AssetImportSummary> {
    let zipResult: Awaited<ReturnType<typeof readAssetZip>>;
    try {
      const options: ReadAssetZipOptions = {
        stallTimeoutMs: ASSET_IMPORT_STALL_TIMEOUT_MS,
        onProgress: onReadProgress,
      };
      if (signal) options.signal = signal;
      zipResult = await readAssetZip(file, options);
    } catch (e) {
      const summary = emptySummary();
      // 取消是用户自己按的，不是失败 —— 此时这一半还一个字节都没写
      if (isAbortError(e, signal)) {
        summary.read = true;
        summary.cancelled = true;
        return summary;
      }
      summary.readErrors = [describeZipError(e)];
      return summary;
    }

    if (signal?.aborted) {
      const summary = emptySummary();
      summary.read = true;
      summary.cancelled = true;
      return summary;
    }

    return executeImport(
      zipResult.entries,
      zipResult.manifest,
      zipResult.skippedNoise.length,
      signal,
      progress,
    );
  }

  /**
   * 把一批 `File` 解码成计划器的输入并执行 —— **半边**，不发提示。
   *
   * 读不出字节的文件既不进计划、也不算失败，差额并进"忽略"（它们没有产生任何后果）。
   */
  async function runFilesHalf(
    files: readonly File[],
    signal: AbortSignal | undefined,
    progress: { base?: number; indeterminate?: boolean } = {},
  ): Promise<AssetImportSummary> {
    const entries: DecodedEntry[] = [];
    const oversize: string[] = [];
    for (const file of files) {
      if (signal?.aborted) break;
      const limit = assetZipEntryLimit(file.name);
      if (file.size > limit) {
        oversize.push(file.name + ' 超过单文件上限 ' + limit / 1024 / 1024 + ' MiB，未导入');
        continue;
      }
      try {
        const bytes = new Uint8Array(await file.arrayBuffer());
        const entry: DecodedEntry = { path: file.name, bytes };
        // 哈希算不出就不带 —— 计划器据此报 hash-unavailable 并回落到编号路径，
        // 与 zip 那条路同一条降级规则（绝不换第二种哈希）
        const hash = await hashMediaBlob(file);
        if (hash !== undefined) entry.hash = hash;
        entries.push(entry);
      } catch {
        // 单个文件读不出字节（权限/被移走）不该连累其余
      }
    }

    if (signal?.aborted) {
      const summary = emptySummary();
      summary.read = true;
      summary.cancelled = true;
      return summary;
    }

    const summary = await executeImport(
      entries,
      undefined,
      files.length - entries.length - oversize.length,
      signal,
      progress,
    );
    if (oversize.length) {
      summary.read = false;
      summary.readErrors = oversize;
    }
    return summary;
  }

  /** 起一次导入: 上闸、建取消控制器、复位进度。返回本次的 signal 与收尾函数 */
  function beginImport(): { signal: AbortSignal | undefined; end: () => void } {
    importing.value = true;
    // 先把计数写成一致状态，**最后**才翻 phase —— phase 是"这一对计数可以读了"的提交点。
    // 反过来写会露出一个瞬时的错配三元组（新 phase + 旧分母），同步 watcher 与 computed
    // 都看得见，表现就是进度条闪一下。
    progressDone.value = 0;
    progressTotal.value = 0;
    progressPhase.value = 'read';

    const Ctor = (globalThis as { AbortController?: new () => AbortController }).AbortController;
    const controller = Ctor ? new Ctor() : null;
    abortController = controller;
    return {
      signal: controller?.signal,
      end: () => {
        importing.value = false;
        progressPhase.value = 'idle';
        // 只清自己那一份: 别把后来者的控制器抹掉
        if (abortController === controller) abortController = null;
      },
    };
  }

  /**
   * 一键导入一个压缩包（§5 / D9）。
   *
   * 错误处理照抄音频那套（§7.6）: 逐条 try/catch，失败就 `failed += 1` 然后 `continue`,
   * **绝不 rethrow、绝不 break**（配额耗尽是唯一的例外 —— 它不是个案，后面基本也没戏），
   * 结束后**一条**汇总（分支见 {@link notifyImportSummary}）。**如实呈现部分成功。**
   */
  async function importZip(file: File | Blob | Uint8Array): Promise<AssetImportSummary> {
    const busy = rejectIfBusy();
    if (busy) return busy;
    const { signal, end } = beginImport();
    try {
      // ⚠️ 必须 `return await`: 裸 `return promise` 会让 finally 在**执行还没开始**时
      // 就跑掉 —— 互斥闸提前放开、进度提前复位成 idle，界面看着像导入瞬间结束了
      return notifyImportSummary(await runZipHalf(file, signal));
    } finally {
      end();
    }
  }

  /**
   * 逐个文件导入（§1 / §7.3 承诺的单文件路径）—— 拖进来几张图、选中一批文件都走这里。
   *
   * **不长第二条管线**: 每个 `File` 变成一条 `DecodedEntry`（`path` = 文件名、字节、
   * 哈希），然后交给与 zip 完全相同的 {@link executeImport}。于是按扩展名路由
   * （拖进来的 `.mp3` 照样落到音频库）、D16 拒收、`(name,type)` 去重、变体编号、
   * 部分成功回执**全都白拿**，且行为与解包导入逐位一致。
   *
   * 非媒体文件（`.psd` / `.txt`）**算跳过，不算拒绝**: 计划器把它们记成
   * `unknown-extension`，摘要里并进"忽略无关文件"。
   *
   * 没有清单可言（清单只存在于 zip 根），所以这条路径进来的素材没有署名（D10）。
   * 压缩包混在里面时用 {@link importAny}，别自己分流。
   */
  async function importFiles(files: File[]): Promise<AssetImportSummary> {
    const busy = rejectIfBusy();
    if (busy) return busy;
    const { signal, end } = beginImport();
    try {
      return notifyImportSummary(await runFilesHalf(files, signal));
    } finally {
      end();
    }
  }

  /**
   * **混合导入**: 一堆文件里既有压缩包又有散装素材/音频（拖拽的常态）。
   *
   * 这是给 UI 的**唯一入口** —— 分流是导入管线自己的事（"什么算压缩包"见
   * {@link isZipFile}，它带着 Windows 的 MIME 怪癖）。让 UI 自己分流再合并回执，
   * 就会出现两次 `notify`，而 §7.2 明写**一次导入只产出一条摘要**；
   * 提示是本层的职责，UI 拿不到它，所以这个洞只能在这里补。
   *
   * 压缩包**逐个顺序处理**（不并发）: 写库要按顺序才能让整批的变体编号连续
   * （`_2`、`_3` 而不是两个 `_2`），并发会让基准行相互看不见。
   *
   * 多半边时进度**不给分母**: 后面还有几批、每批几行要等各自规划完才知道，
   * 分母只会往上长 —— 那正是会让百分比倒退的情形（同解压段的取舍）。
   */
  async function importAny(files: File[]): Promise<AssetImportSummary> {
    const busy = rejectIfBusy();
    if (busy) return busy;
    const { signal, end } = beginImport();
    try {
      const zips = files.filter((f) => isZipFile(f));
      const loose = files.filter((f) => !isZipFile(f));
      const multi = zips.length + (loose.length > 0 ? 1 : 0) > 1;
      const parts: AssetImportSummary[] = [];
      let base = 0;

      for (const zip of zips) {
        if (signal?.aborted) break;
        const part = await runZipHalf(zip, signal, { base, indeterminate: multi });
        parts.push(part);
        base += part.assetsAdded + part.audioAdded + part.failed;
      }
      if (loose.length > 0 && !signal?.aborted) {
        parts.push(await runFilesHalf(loose, signal, { base, indeterminate: multi }));
      }
      // 中途取消时后面的半边根本没跑 —— 合并出来的回执也得说出取消这件事
      if (signal?.aborted && !parts.some((p) => p.cancelled)) {
        const stub = emptySummary();
        stub.read = true;
        stub.cancelled = true;
        parts.push(stub);
      }
      return notifyImportSummary(mergeSummaries(parts));
    } finally {
      end();
    }
  }

  // ═══ 定点导入（花名册驱动，§7.3）══════════════════════════

  /**
   * 「提主图」的结论 → 定点导入的结论。
   *
   * `'already-base'` 在改名/设为主图那条路上是"你没改动任何东西"，但在这条路上
   * 它恰恰是**期望结局**（新写的行本来就落在基图位上）—— 同一个值在两条路上
   * 读法不同，所以在这里翻译一次，而不是让调用方去猜。
   */
  function asSlotOutcome(res: AssetMutationResult): AssetMutationOutcome {
    return res.outcome === 'already-base' ? 'ok' : res.outcome;
  }

  /**
   * 把一个**任意文件名**的文件导进指定的 `(name, type)` 槽位。
   *
   * 与 {@link importFiles} 的唯一区别是**名字从哪来**:
   * - `importFiles` 里文件名说了算（`<name>[_<type>][_<variant>].<ext>`，D1）；
   * - 这里文件名**只提供扩展名**，name 与 type 由调用点（被聚焦的角色槽位）给定。
   *
   * 于是 `IMG_1234.png` 不会在库里长出一个叫 `IMG_1234` 的幽灵角色组（§2 明写的
   * phantom group 风险，在这条路径上根本不存在）—— 这正是这条路径存在的理由。
   *
   * 其余规矩一条不减，且全部**复用**既有实现、不另起一套:
   * 互斥闸（{@link rejectIfBusy} / {@link beginImport}）· 三道闸门
   * （{@link checkNameGates}: D16 命名不变式 / D19 zip 条目名可承载性 / D7 媒体规则）·
   * 哈希去重（作用域仍是 `(name, type)`，D12）· 撞位编号（{@link allocateSlot}，
   * §5.3，**永不覆盖**）。
   *
   * **结局一定是"这个槽位显示这张图"**: 无论是新写了一行，还是被哈希认成了库里
   * 已有的一行，最后都过一遍 {@link setPrimary}。否则用户对着一个槽位点了导入，
   * 却因为库里早有一张同字节的**变体**而看不到任何变化 —— 那读起来就是没生效。
   *
   * 拒收一律**返回具体理由**、不发提示（UI 就地解释，见 §7.4）；只有"忙"与
   * 配额耗尽两条会播报，前者由 `rejectIfBusy` 发、后者是"再试一次"这句话会说谎的
   * 唯一情形。
   */
  async function importForCharacter(
    file: File,
    name: string,
    type: AssetType,
  ): Promise<{ outcome: AssetMutationOutcome; id?: string }> {
    if (rejectIfBusy() !== null) return { outcome: 'busy' };

    // 文件名在这条路径上**只**贡献扩展名 —— 绝不从它反推 name / type。
    //
    // 🔴 类型判定走**共用**的 {@link resolveSourceMime}（先 `blob.type`、再文件名
    // 扩展名），与 {@link importPortraitPair} 逐字同一条优先级。此前这里只认扩展名，
    // 于是"一个没有扩展名、但 `type: 'video/mp4'` 的文件"在调用方那边被判成视频、
    // 送到这里却算不出 MIME —— 用户拿到的是一句含糊的「格式不支持」。**一个决定
    // 两个解析器**正是漂移的来路。
    //
    // ext 从 MIME 反查而不是直接取文件名: 文件名可能压根没有扩展名（那时
    // `extensionOf` 给空串），而 `ext` 是导出文件名与再导入路由的依据，不能是空的。
    const mime = resolveSourceMime(file);
    if (mime === undefined) return { outcome: 'failed' };
    const ext = ASSET_EXTENSION_BY_MIME[mime];
    if (ext === undefined) return { outcome: 'failed' };

    const { end } = beginImport();
    try {
      // 三道闸门先过: 名字不合法时**连字节都不必读**（`writeIntoSlot` 里还会再判
      // 一次，那是权威的一道；这一次纯粹是为了省下读整个文件的开销）
      const gate = checkNameGates({ name, type, ext });
      if (gate !== null) return { outcome: gate };

      // 单文件有诚实的固定分母，直接进写库段（解压段那套"没有分母"不适用）
      progressDone.value = 0;
      progressTotal.value = 1;
      progressPhase.value = 'write';

      let bytes: Uint8Array;
      try {
        bytes = new Uint8Array(await file.arrayBuffer());
      } catch {
        return { outcome: 'failed' };
      }
      const blob = makeBlob(bytes, mime);
      if (!blob) return { outcome: 'failed' };

      const res = await writeIntoSlot(blob, name, type, ext, mime);
      if (res.id !== undefined) progressDone.value = 1;
      return res;
    } finally {
      end();
    }
  }

  /**
   * 定点写入的**共同内核**: 一份已经定好的字节 → `(name, type)` 槽位。
   *
   * 单独抽出来不是为了少写几行，而是为了让"定点导入"这件事**只有一套闸门**。
   * `importForCharacter` 与 `importPortraitPair` 走的是同一段代码，于是
   * D16/D19/D7 三关、`(name, type)` 作用域的哈希去重（D12）、**永不覆盖**的撞位
   * 编号（D11 / §5.3）、以及末尾那次 `setPrimary`，两条路径逐字一致 ——
   * 而不是"看起来一样"的两份实现（那正是 §5.3 反复点名的漂移来路）。
   *
   * 调用方负责: 互斥闸（{@link rejectIfBusy} / {@link beginImport}）与进度计数。
   * 本函数负责: 其余全部，包括每次都先 `refreshAssets()` —— 成对写入时第二次调用
   * 必须看得见第一次刚落的行，否则两行会去抢同一个槽位。
   *
   * @param blob 已经确定 MIME 的字节（裁剪产出的，或按扩展名重新包过的原文件）
   */
  async function writeIntoSlot(
    blob: Blob,
    name: string,
    type: AssetType,
    ext: string,
    mime: string,
  ): Promise<{ outcome: AssetMutationOutcome; id?: string }> {
    // 权威的一道闸门（调用方可能已经先判过一次省开销，判两次无害）
    const gate = checkNameGates({ name, type, ext });
    if (gate !== null) return { outcome: gate };

    await refreshAssets();

    // 哈希算不出就跳过去重，**绝不换第二种算法** —— 与两条导入路径同一条降级规则
    const hash = await hashMediaBlob(blob);

    // 去重仍是 `(name, type)` 作用域（D12）: 同一张占位图给第 2..N 个角色用是合法的
    if (hash !== undefined) {
      const twin = rowsInGroup(name, type).find((r) => r.hash === hash);
      if (twin) {
        // 不写新行，但**照样提主图** —— 见 importForCharacter 的
        // "结局一定是这个槽位显示这张图"
        return { outcome: asSlotOutcome(await setPrimary(twin.id)), id: twin.id };
      }
    }

    const alloc = allocateSlot({ name, type, ext });
    if (!alloc.ok) return { outcome: alloc.reason ?? 'failed' };

    const now = Date.now();
    const meta: AssetMetaRecord = {
      id: newId('asset'),
      name,
      type,
      ext,
      mime,
      bytes: blob.size,
      createdAt: now,
      updatedAt: now,
    };
    // 基图位被占时先落在变体位上（永不覆盖，D11），下面再由 setPrimary 换过来
    if (alloc.variant !== undefined) meta.variant = alloc.variant;
    if (hash !== undefined) meta.hash = hash;

    try {
      await saveAsset(meta, blob);
    } catch (e) {
      if (isQuotaError(e)) {
        // 配额耗尽时"可以再试一次"这句话是假的，得当场说清
        notify('浏览器存储空间已满，这张素材没有导入；先清理一些素材或音频再试。', 'error');
      }
      return { outcome: 'failed' };
    }
    await refreshAssets();

    // 与两条导入路径同一条: 首次写入成功之后才请求持久化，永不阻塞（§4.5）
    if (!persistRequested) {
      persistRequested = true;
      await requestPersistence();
    }

    return { outcome: asSlotOutcome(await setPrimary(meta.id)), id: meta.id };
  }

  // ═══ 一源两图（裁剪编辑器的落库端）═══════════════════════

  /**
   * 从**一张源图**烘出一对素材: 立绘 + 头像，同一个 `name` 下的两行。
   *
   * 为什么不是两次 `importForCharacter`: 用户手里只有一张图，两个框是他在裁剪
   * 编辑器里拉出来的。让他导两次、各裁一次，等于把"这两张图来自同一张源图"
   * 这件事的记账推给用户。这里一次调用把两份**真字节**都烘出来
   * （见 image-crop.ts 开头"为什么要真裁"）。
   *
   * **两个类型各表一次态**（{@link PortraitCropSpec}）: 给框 = 真裁，`'whole'` =
   * 整张源图原始字节原样存（不过画布），`'skip'` = **这个类型一行都不写**。
   * 两个都 `'skip'` 是调用方的错（那次调用什么也不做），返回 `'no-crops'`。
   *
   * 🔴 `'skip'` 不是可有可无的第三档，它是**库不按次数膨胀**的前提: 素材库里
   * 重裁一张立绘是常规操作，若每次都顺带铸一张头像，重裁 5 次就留下 5 张头像变体
   * —— 用户从没要过其中任何一张。
   *
   * 长边上限（{@link PORTRAIT_CROP_MAX_EDGE} / {@link AVATAR_CROP_MAX_EDGE}）
   * **只作用于真裁那一半**: 整图路径上没有"裁"可言，也不该为了压尺寸去重编码。
   *
   * 闸门与 {@link importForCharacter} **逐条相同**，因为走的就是同一个
   * {@link writeIntoSlot}: 互斥闸 · D16 命名不变式 · D19 zip 条目名可承载性 ·
   * D7 媒体规则 · 名字不 trim（D2）· 永不覆盖（撞位进变体槽，D11）· 哈希去重（D12）·
   * 末尾 `setPrimary`（新图就是显示出来的那张）。
   *
   * 🔴 **部分成功如实报**（与本 store 每一条批量路径同一条纪律）: 立绘写成功、
   * 头像失败时，`outcome` 是**那个失败的理由**，而 `portraitId` 照样带回来。
   * 绝不回滚已经落地的那一半（回滚等于把用户已经拿到的东西再拿走），
   * 也绝不因为"至少成一个"就报成功。
   *
   * @param source 源图字节。视频一律拒（D7 + 画布取不到"哪一帧"）
   * @param name 角色名，严格 `===`，**不 trim**（D2）
   * @param crops 两个类型各自的取材方式（框的单位是源图像素）
   * @param options `maxEdge` 覆盖按类型的默认长边上限（测试与特殊调用点用，
   *   生产不传）；其余是解码/画布注入缝
   */
  async function importPortraitPair(
    source: File | Blob,
    name: string,
    crops: PortraitCropPlan,
    options: { maxEdge?: number } & ImageCropSeams = {},
  ): Promise<PortraitPairResult> {
    if (crops.portrait === 'skip' && crops.avatar === 'skip') {
      return { outcome: 'no-crops' };
    }
    if (rejectIfBusy() !== null) return { outcome: 'busy' };

    // 源类型: 先信 blob 自带的 type，`File` 可以退到文件名扩展名。两者都问不出
    // 就没法给行填一个诚实的 ext/mime —— 那不该靠猜，直接算失败。
    const sourceMime = resolveSourceMime(source);
    if (sourceMime === undefined) return { outcome: 'failed' };
    // 视频到不了裁剪台（画布只有某一帧），而且 D7 本来就不让它落在 立绘 上
    if (sourceMime.startsWith('video/')) return { outcome: 'media-rule' };

    // 裁出来**打算**是什么类型 —— 开裁之前就要有个值，因为闸门要拿 ext 判，
    // 而"名字不合法"不该等到字节都烘好了才发现。
    //
    // ⚠️ 这**只是预测**，不是记账依据: 画布可以不照我们点的类型编（webp 编码
    // 并非哪儿都有）。真正写进行里的 mime/ext 一律取自产出的 blob
    // （见下面的 {@link producedAssetType}）。
    let cropMime: string;
    try {
      cropMime = resolveOutputMime(sourceMime);
    } catch {
      return { outcome: 'media-rule' };
    }
    const wholeExt = ASSET_EXTENSION_BY_MIME[sourceMime];
    const cropExt = ASSET_EXTENSION_BY_MIME[cropMime];
    if (wholeExt === undefined || cropExt === undefined) return { outcome: 'failed' };

    /**
     * 立绘在前 —— 部分成功的语义要有确定的先后，否则"哪一半落了"取决于时序。
     *
     * `'skip'` 的类型**根本不进这个数组**: 它不占进度分母、不过闸门、不写行。
     */
    const plan: { type: AssetType; rect?: CropRect; maxEdge: number }[] = [];
    if (crops.portrait !== 'skip') {
      plan.push({
        type: '立绘',
        ...(crops.portrait === 'whole' ? {} : { rect: crops.portrait }),
        maxEdge: options.maxEdge ?? PORTRAIT_CROP_MAX_EDGE,
      });
    }
    if (crops.avatar !== 'skip') {
      plan.push({
        type: '头像',
        ...(crops.avatar === 'whole' ? {} : { rect: crops.avatar }),
        maxEdge: options.maxEdge ?? AVATAR_CROP_MAX_EDGE,
      });
    }

    // 一个字节都还没烘之前，要写的类型闸门全过一遍: 名字不合法时不该先切出一张图
    // 再发现存不进去。
    //
    // 🔴 这一道拿的是**预测**的 ext，所以它只是"省开销的一道"，不是权威的一道:
    // 预测与产出不符时，`writeIntoSlot` 会拿**真实** ext 再判一次，那次才算数。
    // 反过来的方向（预测过得了、真实过不了）也由那一次接住，混不进库里。
    for (const step of plan) {
      const gate = checkNameGates({
        name,
        type: step.type,
        ext: step.rect === undefined ? wholeExt : cropExt,
      });
      if (gate !== null) return { outcome: gate };
    }

    const { end } = beginImport();
    try {
      progressDone.value = 0;
      progressTotal.value = plan.length;
      progressPhase.value = 'write';

      const out: PortraitPairResult = { outcome: 'ok' };
      let firstProblem: AssetMutationOutcome | null = null;

      for (const step of plan) {
        const rect = step.rect;

        let blob: Blob | null;
        try {
          blob =
            rect === undefined
              ? // 整图: 不过画布，字节就是源字节，`sameBytesAs` 只把 type 对齐成
                // 我们已经问准了的 `sourceMime` —— 这一半本来就没有"预测"可言
                await sameBytesAs(source, sourceMime)
              : await cropImageBlob(source, rect, {
                  mime: cropMime,
                  // 按类型各一档的上限（调用方可用 options.maxEdge 整体覆盖）
                  maxEdge: step.maxEdge,
                  ...(options.decode !== undefined ? { decode: options.decode } : {}),
                  ...(options.createCanvas !== undefined
                    ? { createCanvas: options.createCanvas }
                    : {}),
                });
        } catch (e) {
          // 裁剪失败只毁掉**这一半**: 另一半照跑，结果如实报（部分成功纪律）
          blob = null;
          if (e instanceof ImageCropError && e.code === 'video-source') {
            firstProblem = firstProblem ?? 'media-rule';
          }
        }
        if (!blob) {
          firstProblem = firstProblem ?? 'failed';
          continue;
        }

        // 🔴 记账用**产出的**类型，不用开裁前的预测（见 {@link producedAssetType}）:
        // 画布可能没照我们点的类型编（webp 在 Firefox 上会退回 PNG 字节）。
        // 整图那一半不过画布、字节即源字节，所以继续用问准的源类型。
        const { mime, ext } =
          rect === undefined ? { mime: sourceMime, ext: wholeExt } : producedAssetType(blob);

        // 预测与现实不一致时，权威的那道闸门在 `writeIntoSlot` 里 —— 它拿的是这里
        // 算出来的**真实** ext，所以一行绝不可能靠"预测过得了闸"混进库里。
        const res = await writeIntoSlot(blob, name, step.type, ext, mime);
        if (res.id !== undefined) {
          progressDone.value += 1;
          if (step.type === '立绘') out.portraitId = res.id;
          else out.avatarId = res.id;
        }
        if (res.outcome !== 'ok') firstProblem = firstProblem ?? res.outcome;
      }

      if (firstProblem !== null) out.outcome = firstProblem;
      return out;
    } finally {
      end();
    }
  }

  // ═══ 取景（framing）═══════════════════════════════════

  /**
   * 存一张素材的取景（焦点 + 缩放）。
   *
   * **一律先夹逼**（`clampAssetFraming`）: 这个动作的上游是一个拖拽 UI，
   * 而拖拽算出来的数值有大把机会变成 NaN（除以一个还没测量出来的 0 宽容器就够了）。
   * 一个 NaN 落库之后每次渲染都会让整条 `object-position` 失效，表现成
   * "这张图偶尔没对齐" —— 所以收敛点必须在**写入侧**，而不是指望每个读方都记得夹。
   *
   * 不进互斥闸: 它既不写字节也不动槽位，与导入没有可争的东西。
   */
  async function setAssetFraming(id: string, framing: AssetFraming): Promise<AssetMutationResult> {
    const row = findAsset(id);
    if (!row) return { outcome: 'not-found' };

    // 取景不动槽位，但仍是一次用户重写 —— 同样按「玩家动过 = 玩家所有」摘戳立碑，
    // 否则远程侧一旦换址就会把他调好的取景连同字节一起换掉
    const next: AssetMetaRecord = {
      ...claimByUser(row),
      framing: clampAssetFraming(framing),
      updatedAt: Date.now(),
    };
    try {
      await saveAsset(next);
    } catch {
      return { outcome: 'failed' };
    }
    await rememberRemoteTombstone(row);
    await refreshAssets();
    return { outcome: 'ok', row: findAsset(id) ?? next };
  }

  /** `AssetZipError` → 人话。按 `code` 判别，不去 match 文案 */
  function describeZipError(e: unknown): string {
    if (e instanceof AssetZipError) {
      switch (e.code) {
        case 'entry-too-large':
          return `导入失败：压缩包里 ${e.path ?? '某个文件'} 解压后超过单文件上限（${e.limit ?? 0} 字节）。库没有任何改动。`;
        case 'total-too-large':
          return '导入失败：压缩包解压后体积超过上限，已中止解压。库没有任何改动。';
        case 'read-failed':
          return '导入失败：这个压缩包读不出来（可能被截断、损坏，或不是 zip）。库没有任何改动。';
        default:
          return `导入失败：${e.message}。库没有任何改动。`;
      }
    }
    return `导入失败：${e instanceof Error ? e.message : String(e)}。库没有任何改动。`;
  }

  // ═══ 导出（D17：范围窄于"库里的一切"）════════════════

  /**
   * 打一个**导入侧原样接受**的包（§5.4）。
   *
   * 范围: 素材全部 + 音频**仅** `source: 'blob'`。
   * 排除 `'builtin'`（占位授权，打进可分享的 zip 就是再分发）与 `'file'`
   * （字节在用户自己的文件夹里，要活的授权、还可能 missing）。
   * **摘要把每一项排除都说出来** —— 静默产出一个比屏幕上的库小的包，读起来就是数据丢失。
   */
  async function exportZip(allowPartial = false): Promise<AssetExportResult> {
    const stamp = new Date();
    const pad = (n: number): string => String(n).padStart(2, '0');
    const result: AssetExportResult = {
      blob: null,
      parts: [],
      originals: [],
      canExportPartial: false,
      filename: `${EXPORT_FILENAME_PREFIX}_${stamp.getFullYear()}${pad(stamp.getMonth() + 1)}${pad(stamp.getDate())}.zip`,
      assets: 0,
      audio: 0,
      skippedBuiltin: 0,
      skippedFile: 0,
      skippedProtected: 0,
      skippedCollision: 0,
      failed: 0,
      message: '',
    };
    if (exporting.value) {
      result.message = '已有一个导出正在进行，请等它结束。';
      notify(result.message, 'error');
      return result;
    }
    exporting.value = true;
    try {
      const entries: AssetZipSource[] = [];
      /** zip 的目录是个字典 —— 重名会让 writeAssetZip 抛错，所以这里先让路并如实计数 */
      const used = new Set<string>();

      // 导出必须区分空表和读取失败。不要用界面刷新失败时的空数组兜底，也不清空界面。
      const [images, audio] = await Promise.allSettled([getAssets(), getAudioTracks()]);
      const unreadable: string[] = [];
      if (images.status === 'rejected') unreadable.push('素材库');
      if (audio.status === 'rejected') unreadable.push('音轨库');
      result.failed = unreadable.length;
      const readError = unreadable.length ? unreadable.join('、') + '读取失败' : '';
      if (unreadable.length && (!allowPartial || unreadable.length === 2)) {
        result.canExportPartial = unreadable.length === 1;
        result.message = readError + '，未导出。请重试。';
        notify(result.message, 'error');
        return result;
      }
      const tracks = audio.status === 'fulfilled' ? audio.value : [];
      for (const row of images.status === 'fulfilled' ? images.value : []) {
        if (isProtectedOrWorkshopRow(row)) {
          result.skippedProtected = (result.skippedProtected ?? 0) + 1;
          continue;
        }
        try {
          const blob = await getAssetBlob(row.id);
          if (!blob) {
            // 元数据在、字节没了。导出不该整体失败，如实计一条
            result.failed += 1;
            continue;
          }
          const name = formatAssetFilename(row);
          if (used.has(name)) {
            result.skippedCollision += 1;
            continue;
          }
          used.add(name);
          const meta: AssetZipManifest['assets'][string] = {};
          if (row.credit !== undefined) meta.credit = row.credit;
          if (row.license !== undefined) meta.license = row.license;
          // 取景只在**偏离默认**时写出来。默认值写进去是个无操作，却会让每一条
          // 素材都在清单里长出一段 —— 一个 200 图的包白白多几 KB 噪音，还让读的人
          // 以为作者特意调过构图。`isDefaultAssetFraming` 先夹逼再比，所以存量的
          // 垃圾值（NaN / 越界）夹回默认后同样被省掉。
          if (row.framing !== undefined && !isDefaultAssetFraming(row.framing)) {
            meta.framing = clampAssetFraming(row.framing);
          }
          entries.push({ name, blob, section: 'assets', meta });
        } catch {
          result.failed += 1;
        }
      }

      /**
       * 内置曲目**不落 Dexie**（每次启动从 `/audio/manifest.json` 重建），所以
       * `getAudioTracks()` 里根本没有它们 —— 要数得到那 57 首，只能问音频 store
       * 的 `builtinTracks`（它的公开状态，不是内部实现）。数不到就报 0，其余照常导出：
       * 少说一句排除，好过为了一句话让整个导出失败。
       */
      const builtinIds = new Set<string>();
      for (const t of tracks) if (t.source === 'builtin') builtinIds.add(t.id);
      try {
        for (const t of useAudioStore().builtinTracks) builtinIds.add(t.id);
      } catch {
        // 无 Pinia 上下文 / 音频 store 起不来
      }
      result.skippedBuiltin = builtinIds.size;

      // 旧库可能已有同名音轨。按导入时的曲名规则预先编号，避免重导时再次分配新号。
      const audioNames = tracks
        .filter((t) => t.source === 'blob')
        .map(({ id, name }) => ({ id, name }));
      const seenAudio = new Set<string>();
      for (const track of tracks) {
        // 'builtin' 已在上面数过；'file' 的字节在用户自己的文件夹里，不是本应用的
        if (track.source === 'builtin') continue;
        if (track.source === 'file') {
          result.skippedFile += 1;
          continue;
        }
        try {
          const blob = await getAudioBlob(track.id);
          if (!blob) {
            result.failed += 1;
            continue;
          }
          const key = normalizeAudioName(track.name);
          let title = track.name;
          if (seenAudio.has(key)) {
            title = uniqueAudioName(audioNames, track.name);
            audioNames.push({ id: track.id, name: title });
          }
          seenAudio.add(key);
          const name = audioZipFilename(title, audioExportExtension(track, blob));
          // 署名与 tags 一样，都是文件名承载不了、只能靠清单带走的东西（D10）
          const meta: AssetZipManifest['audio'][string] = {};
          if (track.tags.length > 0) meta.tags = [...track.tags];
          if (track.credit !== undefined) meta.credit = track.credit;
          if (track.license !== undefined) meta.license = track.license;
          entries.push({ name, label: title, blob, section: 'audio', meta });
        } catch {
          result.failed += 1;
        }
      }

      // 内置曲目是全局共享的，任何一个存档都能看到，所以它必须被说出来 ——
      // 哪怕素材与用户音频都是 0，用户屏幕上仍有 57 首。
      const { parts, originals } = planAssetArchives(entries);
      result.originals = originals.map(({ name, blob, label }) => ({
        filename: name,
        blob,
        label,
      }));
      const missing = result.failed - unreadable.length;
      result.failed += originals.length;
      const partial = result.failed > 0 || result.skippedCollision > 0;
      if (partial) result.filename = result.filename.replace(/\.zip$/, '_不完整.zip');
      const skipParts: string[] = [];
      if (readError) skipParts.push(readError);
      if (result.skippedBuiltin > 0) skipParts.push(`内置 ${result.skippedBuiltin}`);
      if (result.skippedFile > 0) skipParts.push(`本地文件 ${result.skippedFile}`);
      if ((result.skippedProtected ?? 0) > 0)
        skipParts.push(`受保护/工坊素材 ${result.skippedProtected}`);
      if (result.skippedCollision > 0) skipParts.push(`同名让路 ${result.skippedCollision}`);
      if (missing > 0) skipParts.push(`字节缺失 ${missing}`);
      if (originals.length) skipParts.push(`超限 ${originals.length} 项，可单独保存原件`);
      const skipText = skipParts.length > 0 ? ` · 已跳过 ${skipParts.join(' · ')}` : '';

      if (parts.length === 0) {
        result.message = originals.length
          ? `没有可打包的内容${skipText}。`
          : `没有可导出的内容${skipText}。`;
        notify(
          result.message +
            (result.skippedBuiltin > 0
              ? '内置曲目带的是占位授权，不随导出包再分发；本地文件夹里的曲目字节也不属于本应用。'
              : ''),
          partial ? 'error' : 'info',
        );
        return result;
      }

      try {
        for (const [index, part] of parts.entries()) {
          const files = [];
          for (const { name, blob } of part.files) {
            files.push({ name, bytes: new Uint8Array(await blob.arrayBuffer()) });
          }
          const blob = await writeAssetZip(files, part.manifest);
          const filename =
            parts.length === 1
              ? result.filename
              : result.filename.replace(/\.zip$/, `_${index + 1}-${parts.length}.zip`);
          result.parts.push({ filename, blob });
        }
        if (result.parts.length === 1) result.blob = result.parts[0].blob;
        for (const part of parts) {
          for (const { section } of part.files) result[section]++;
        }
      } catch (e) {
        result.message =
          e instanceof AssetZipError
            ? `导出失败：${e.message}`
            : `导出失败：${e instanceof Error ? e.message : String(e)}`;
        notify(result.message, 'error');
        result.failed++;
        result.parts = [];
        return result;
      }

      const status = partial
        ? '导出不完整'
        : parts.length > 1
          ? `已分为 ${parts.length} 个素材包`
          : '已导出';
      result.message = `${status} 素材 ${result.assets} · 音频 ${result.audio}${skipText}`;
      notify(
        result.skippedBuiltin > 0 || result.skippedFile > 0
          ? `${result.message}。内置曲目带的是占位授权、本地文件夹曲目的字节不属于本应用，两者都刻意不打进包里。`
          : result.message,
        partial ? 'error' : 'info',
      );
      return result;
    } finally {
      exporting.value = false;
    }
  }

  // ═══ 改名（D14：name / type / variant 全可改）══════════

  /**
   * 改名 —— **三个字段都能改**（D14），但两条闸门:
   *
   * 1. **命名不变式（D16）**: name 的任何下划线段、variant 的任何段等于类型 token
   *    一律**拒收**（`'naming-invariant'`），不修补。没有它，`(苏婉, 头像, 变体=立绘)`
   *    导出成 `苏婉_头像_立绘.png`、再导入就变成 `(苏婉_头像, 立绘, 无变体)` —— 一次
   *    往返静默改行。
   * 2. **目标位被占 → 自动编号**（§5.3），且用的是**导入器那一个分配器**（见
   *    {@link allocateSlot}），不是一份"看起来一样"的实现。
   *
   * 为什么"锁死 name+type"这条 RPT 的做法这里不采纳: §3.2 下打错的名字既查不出来
   * 也改不回来（只能删掉重导，而源 zip 可能早没了），逃生口比护栏值钱。
   */
  async function renameAsset(
    id: string,
    patch: { name?: string; type?: AssetType; variant?: string },
  ): Promise<AssetMutationResult> {
    const row = findAsset(id);
    if (!row) return { outcome: 'not-found' };

    // **不 trim**: 前后空白是名字的一部分（D2 原样保留），而且它在 zip 条目名里
    // 完全可表示 —— 替用户悄悄改名比留着一个带空格的名字糟得多。
    const name = patch.name ?? row.name;
    const type = patch.type ?? row.type;
    const rawVariant = patch.variant ?? row.variant;
    // 空串变体 = 清空变体（与"无变体"是同一行，见 asset-filename 的空尾巴处理）
    const variant = rawVariant === '' ? undefined : rawVariant;

    // 三关（D16 / D19 / D7）在 allocateSlot 里统一判 —— 一份规则，导入与改名共用
    const alloc = allocateSlot({ name, type, variant, ext: row.ext }, [id]);
    if (!alloc.ok) return { outcome: alloc.reason ?? 'failed' };

    // 玩家动过 = 玩家所有（见 claimByUser）；顺带给原来那个位立墓碑，
    // 否则下次同步会往腾空的位上再下一份原件（"改了名字，原图又回来了"）
    const next: AssetMetaRecord = { ...claimByUser(row), name, type, updatedAt: Date.now() };
    if (alloc.variant === undefined) delete next.variant;
    else next.variant = alloc.variant;

    try {
      await saveAsset(next);
    } catch {
      return { outcome: 'failed' };
    }
    await rememberRemoteTombstone(row);
    await refreshAssets();
    const out: AssetMutationResult = { outcome: 'ok', row: findAsset(id) ?? next };
    if (alloc.renumberedFrom !== undefined) out.renumberedFrom = alloc.renumberedFrom;
    return out;
  }

  // ═══ 设为主图（§7.4：先降级、再清空，一个事务）═════════

  /**
   * 把某一行提成基图（无变体的那个位）。
   *
   * **两步，顺序不能反**:
   * 1. 现任基图**降级**成变体，号由分配器给 —— `max+1`，**不是硬编码 `_2`**（`_2`
   *    完全可能已经被占）；
   * 2. 然后才清空所选行的变体。
   *
   * 这个顺序意味着基图位**从来不会（哪怕瞬间）被两行同时占据**，于是两步之间失败
   * 只会留下一个**无主图**的组 —— §8 已经在渲染这个状态 —— 而不是重复。
   * 两写包在**同一个 Dexie 事务**里（这也是本模块唯一直接摸 Dexie 的地方: database.ts
   * 没有导出"两行原子更新"的写口，而这里的原子性是设计明写的要求）。
   */
  async function setPrimary(id: string): Promise<AssetMutationResult> {
    const row = findAsset(id);
    if (!row) return { outcome: 'not-found' };
    if (row.variant === undefined || row.variant === '') return { outcome: 'already-base' };

    const base = rowsInGroup(row.name, row.type).find(
      (r) => r.id !== id && (r.variant === undefined || r.variant === ''),
    );

    // 组里本来就没有基图（删过基图的常态）→ 只需一次写入
    if (!base) {
      try {
        await saveAsset(withVariant(row, undefined));
      } catch {
        return { outcome: 'failed' };
      }
      await rememberRemoteTombstone(row);
      await refreshAssets();
      return { outcome: 'ok', row: findAsset(id) };
    }

    // 现任基图去哪: 它是"撞在基图位上的一行"，所以拿**当前全部行**去算 max+1
    // （基图位算 1 号，已有数字变体照数），得到的号绝不会撞上所选行现在的号。
    const alloc = allocateSlot({ name: base.name, type: base.type, ext: base.ext });
    if (!alloc.ok) return { outcome: alloc.reason ?? 'failed' };

    const demoted = withVariant(base, alloc.variant);
    const promoted = withVariant(row, undefined);

    try {
      const db = getDatabase();
      await db.transaction('rw', db.assetMeta, async () => {
        await db.assetMeta.put(demoted);
        await db.assetMeta.put(promoted);
      });
    } catch {
      // 事务回滚 = 两行都没动；就算引擎层出了怪事，最坏也只是组里暂时没有基图
      await refreshAssets();
      return { outcome: 'failed' };
    }
    // 两行都换了槽位，两个原位都立碑（withVariant 已经替它们摘了戳）
    await rememberRemoteTombstone(row);
    await rememberRemoteTombstone(base);
    await refreshAssets();
    const out: AssetMutationResult = { outcome: 'ok', row: findAsset(id) };
    if (alloc.variant !== undefined) out.renumberedFrom = '';
    return out;
  }

  // ═══ 远程素材同步（远程素材 v1）═══════════════════════

  /**
   * 上一次同步的状态 —— 设置页的「立即同步」按钮与结果行读它。
   *
   * `reactive` 而不是三个裸 ref: 三个字段永远一起变（跑完那一刻同时写 `running`
   * / `lastResult` / `lastAt`），拆开只会给出三个可以各自过期的读法。
   */
  /**
   * 给一个**曾经是远程行**的槽位立墓碑 —— 「这个位我自己说了算，别再往里放东西」。
   *
   * 谁来叫: 每一条会让远程行离开原位或改变它的用户路径（改名 / 提主图 / 取景 / 删除）。
   * 不是远程行（没有 `remote` 戳）就直接返回 —— 用户自己的行本来就赢，不需要墓碑。
   *
   * 🔴 光摘 `remote` 戳不够（见 {@link claimByUser}）: 摘戳保住的是**那一行**，
   * 而它腾出来的**位**在声明清单里还在，下一次同步照样会往里下一份原件。玩家看到的是
   * 「删掉的图第二天自己回来了」「改了名字之后多出一张原图」。
   *
   * 墓碑存在设置里（跟着 `UiSettings` 落 localStorage），并在每次同步后按当前声明清单
   * 收拢（{@link pruneRemoteAssetTombstones}）—— 既不让它无限长，也让作者撤掉再重新
   * 声明的位能重新开始。
   *
   * **永不抛**: 设置面起不来时删除/改名照样算数，墓碑只是「别再下回来」的备忘。
   */
  async function rememberRemoteTombstone(row: AssetMetaRecord | undefined): Promise<void> {
    if (row?.remote === undefined) return;
    try {
      const { useSettingsStore } = await import('./settings-store');
      const s = useSettingsStore().settings;
      const key = remoteAssetSlotKey(row.name, row.type, row.variant);
      const list = Array.isArray(s.remoteAssetTombstones) ? s.remoteAssetTombstones : [];
      if (!list.includes(key)) s.remoteAssetTombstones = [...list, key];
    } catch (e) {
      console.warn('[asset-store] 远程素材墓碑没能记下:', e);
    }
  }

  const remoteSync = reactive({
    running: false,
    lastResult: null as RemoteAssetSyncResult | null,
    /** epoch ms；0 = 本次会话还没同步过 */
    lastAt: 0,
  });

  /**
   * 在飞的那一次 —— **单飞闸**。启动链会踢一脚，设置页的按钮也会踢一脚，
   * 两次同时进来必须合并成一次：两条同步各自拿着**同一份**旧库快照去算镜像清单，
   * 会双双去下同一批图（重复流量），删除那一半更糟 —— 第二条会把第一条刚落的行
   * 当成「不在清单里的远程行」删掉（它的 `existing` 快照里根本没有那一行）。
   */
  let remoteSyncPromise: Promise<RemoteAssetSyncResult | null> | null = null;

  /**
   * 按本地声明同步一次远程素材（幂等、并发合并、**永不抛**）。
   *
   * 前置条件由本函数自己等齐（全部幂等，谁先到谁等着）:
   * 世界书 init（声明的一半在条目正文里）· 工坊 init（工坊装的书也落在同一张表，
   * 少等它就会漏掉那批声明）· 内容注册表（另一半声明在 `remoteAssets` 面，
   * 且 pack 值要赢过占位）· 素材库 init。
   *
   * 🔴 **等的是 `ensureContentRegistryLoaded()` 而不是 `contentReadyPromise`**:
   * 后者在模块加载时就 resolve（它的语义是「占位骨架已就位」，不是「pack 已生效」），
   * 拿它当门等于在 pack 装进来之前就去读那一面 —— 声明清单会少掉整包那一半，
   * 而少掉的表现是「装了包却没有立绘」，不报错。
   *
   * @returns 回执；开关关着 / 前置失败时返回 `null`（**不是**一份全零回执 ——
   *   「没跑」与「跑了但什么都没变」是两件事，界面话术也不同）
   */
  async function syncRemoteAssets(): Promise<RemoteAssetSyncResult | null> {
    if (remoteSyncPromise && !remoteController?.signal.aborted) return remoteSyncPromise;
    remoteController = new AbortController();
    const run = doSyncRemoteAssets(remoteController.signal).finally(() => {
      if (remoteSyncPromise === run) {
        remoteSyncPromise = null;
        remoteController = undefined;
        remoteSync.running = false;
      }
    });
    remoteSyncPromise = run;
    return run;
  }

  async function doSyncRemoteAssets(signal: AbortSignal): Promise<RemoteAssetSyncResult | null> {
    remoteSync.running = true;
    try {
      const { useSettingsStore } = await import('./settings-store');
      const settings = useSettingsStore().settings;
      // 🔴 判据写成 `!== true` 而不是 `=== false`: 老档案的设置袋里没有这个键，
      //    而「缺席」在这里必须读成「按默认走」—— 默认是开，所以要读 getDefaults
      //    灌好的那个值。settings-store 启动时会补齐缺省键，这里只是不再猜。
      if (settings.remoteAssetsEnabled === false) return null;

      // ── 前置：声明的两个来源与落库面都得先就位 ──
      const [{ useWorldBookStore }, { useWorkshopStore }, content] = await Promise.all([
        import('./worldbook-store'),
        import('./workshop-store'),
        import('./content-store'),
      ]);
      const wb = useWorldBookStore();
      await wb.init();
      await useWorkshopStore().init();
      await content.ensureContentRegistryLoaded();
      await init();
      if (signal.aborted) return null;

      const locked = isPackLocked();
      const allBooks = wb.books;
      const protectedBooks = allBooks.filter((book) => isProtectedWorldBook(book));
      const workshopBooks = allBooks.filter((book) => isWorkshopWorldBook(book));
      const userBooks = allBooks.filter(
        (book) => !isProtectedWorldBook(book) && !isWorkshopWorldBook(book),
      );

      // 锁包态仅同步纯用户自定义世界书，跳过受保护包与创意工坊声明并保留其墓碑与存量行
      const registry = content.getContentRegistry();
      const decls = locked
        ? collectDesiredRemoteAssets(userBooks, undefined, undefined)
        : collectDesiredRemoteAssets(allBooks, registry.remoteAssets, registry.characters);

      // 声明去重是先到者胜出。槽位同名时，必须比较选中声明的实际地址。
      const signature = (d: { name: string; type: string; variant?: string; url: string }) =>
        JSON.stringify([remoteAssetSlotKey(d.name, d.type, d.variant), d.url]);
      const protectedAssets = new Set(
        !locked && isProtectedContentInstalled()
          ? collectDesiredRemoteAssets(
              protectedBooks,
              registry.remoteAssets,
              registry.characters,
            ).map(signature)
          : [],
      );
      const workshopAssets = new Set(
        locked ? [] : collectWorldBookRemoteAssets(workshopBooks).map(signature),
      );
      const userAssets = new Set(collectWorldBookRemoteAssets(userBooks).map(signature));
      function classify(meta: ManagedAssetMetaRecord) {
        if (!meta.remote) return;
        const key = signature({
          name: meta.name,
          type: meta.type,
          variant: meta.variant,
          url: meta.remote.url,
        });
        delete meta.protectedOrigin;
        delete meta.remoteOrigin;
        if (protectedAssets.has(key)) meta.protectedOrigin = 'protected-pack';
        else if (workshopAssets.has(key)) meta.protectedOrigin = 'workshop';
        else meta.remoteOrigin = userAssets.has(key) ? 'user-worldbook' : 'public';
      }

      // 基准行必须是**此刻**的库（前置里的任何一步都可能刚写过素材表）
      await refreshAssets();
      if (signal.aborted) return null;

      // 已下载且地址未变的旧行不会经过 saveAsset。只为有明确声明的行补来源，不猜测其余旧缓存。
      if (!locked && (protectedAssets.size || workshopAssets.size || userAssets.size)) {
        const current = new Set(decls.map(signature));
        const isLegacy = (meta: ManagedAssetMetaRecord) =>
          meta.remote &&
          !meta.protectedOrigin &&
          !meta.remoteOrigin &&
          current.has(signature({ ...meta, url: meta.remote.url }));
        if (assets.value.some(isLegacy)) {
          await getDatabase()
            .assetMeta.filter((row) => !!isLegacy(row))
            .modify((row) => {
              signal.throwIfAborted();
              classify(row);
            });
          if (signal.aborted) return null;
        }
      }

      // 墓碑收拢：锁包态下受保护与工坊声明被隐藏，必须跳过清理，避免把用户已删槽位的墓碑反清零导致重解锁后复活
      const rawTombstones = Array.isArray(settings.remoteAssetTombstones)
        ? settings.remoteAssetTombstones
        : [];
      const tombstones = locked ? rawTombstones : pruneRemoteAssetTombstones(rawTombstones, decls);
      if (!locked && tombstones.length !== (settings.remoteAssetTombstones?.length ?? 0)) {
        settings.remoteAssetTombstones = tombstones;
      }

      const saveSyncedAsset: typeof saveAsset = async (meta, blob) => {
        signal.throwIfAborted();
        classify(meta);
        return saveAsset(meta, blob);
      };
      const result = await runRemoteAssetSync({
        signal,
        decls,
        existing: assets.value,
        tombstones,
        saveAsset: saveSyncedAsset,
        deleteAsset: (id) => {
          signal.throwIfAborted();
          return dbDeleteAsset(id);
        },
        // 🔴 写前/删前各回读一次**此刻**的行（lib 那两条 dep 的注释写着为什么）:
        //    计划是下载前那份快照算出来的，而下载要几秒 —— 玩家在这几秒里导入/改名的
        //    行必须赢，光看快照看不见他。
        lookupSlot: async ({ name, type, variant }) =>
          (await getAssets()).find(
            (r) => r.name === name && r.type === type && (r.variant ?? '') === (variant ?? ''),
          ),
        lookupRow: (id: string) => getAsset(id),
        // 同一个 id 换了字节 / 被删掉 —— 缓存里那条 object URL 已经指着旧字节了。
        // 🔴 必须是 `evict` 不是 `release`: 后者只把计数 -1，两个组件同时挂着这张图时
        //    旧 URL 原样留着（界面永远显示旧字节），恰好一个时又会撤掉一条**正在显示**
        //    的 URL（死图）。见 lib/asset-url.ts 那两条契约。
        onBytesReplaced: evictAssetUrl,
      });
      if (signal.aborted) return null;
      await refreshAssets();
      if (signal.aborted) return null;

      remoteSync.lastResult = result;
      remoteSync.lastAt = Date.now();

      // 🔴 **全是 kept 时一个字都不说**: 这件事每次启动都跑一遍，而绝大多数时候
      //    结论是「什么都不用做」—— 那种情况下弹提示只会训练用户忽略它。
      const changed = result.downloaded + result.replaced + result.deleted > 0;
      if (changed || result.failed.length > 0) {
        notify(
          `远程素材同步：${formatRemoteSyncCounts(result)}`,
          result.failed.length > 0 ? 'error' : 'info',
        );
      }
      return result;
    } catch (e) {
      // 前置 store 起不来 / 无 Pinia 上下文 —— 同步是旁路，绝不该让它拦住任何东西
      console.warn('[asset-store] 远程素材同步失败:', e);
      return null;
    }
  }

  // ═══ 删除 ═════════════════════════════════════════════

  /**
   * 删一行。
   *
   * **删掉基图不会自动提拔变体**（§7.4）: 组留成「无主图」，由 设为主图 显式修。
   * 自动提拔等于悄悄改写一个用户没碰过的文件名，还在猜他的意图。
   */
  async function deleteAssetById(id: string): Promise<MutationResult> {
    // 删之前先记下这一行是谁 —— 删完就查不到了，而墓碑要按它的槽位立
    const doomed = findAsset(id);
    try {
      await dbDeleteAsset(id);
    } catch {
      // Q-14: 回执从裸 boolean 收成判别式。文案仍由 store 弹（素材面既有的「尽力做完」
      // 播报模式，调用点只播报成功），但失败原因现在能被调用点读到，而不用反查库。
      const message = '删除失败，这条素材仍在库里，可以再试一次。';
      notify(message, 'error');
      return mutationFail('failed', message);
    }
    // 🔴 删掉的行**立墓碑**，否则它下次启动就自己回来了（远程素材 v1 / 审查轮）
    await rememberRemoteTombstone(doomed);
    // 行没了 = 那条 URL 已经不代表任何东西，作废（release 只减计数，见 evictAssetUrl）
    evictAssetUrl(id);
    await refreshAssets();
    return mutationOk();
  }

  /**
   * 批量删除（多选）。**尽力做完**: 单条删不掉不连累其余，否则表现成
   * "选了 12 条，删了 3 条就不动了"而且毫无解释。查无此行算 skipped（不适用，不是错）。
   * 结束后**一条**汇总。回执沿用 {@link AudioBatchResult} 的形状（§6.3）。
   *
   * 刻意逐条走 `deleteAsset` 而不是 database.ts 的原子 `deleteAssets`: 原子版只有
   * "全删/全不删"两种结局，报不出部分成功，而这条路径上如实呈现部分成功比原子性值钱
   * （每条自己的元数据+字节仍然是原子的）。
   */
  async function deleteAssetsByIds(ids: readonly string[]): Promise<AudioBatchResult> {
    const res: AudioBatchResult = { ok: 0, skipped: 0, failed: 0 };
    for (const id of ids) {
      const doomed = findAsset(id);
      if (!doomed) {
        res.skipped += 1;
        continue;
      }
      try {
        await dbDeleteAsset(id);
        // 与单条删除同一条纪律：立墓碑（别再下回来）+ 作废 URL（行已经没了）
        await rememberRemoteTombstone(doomed);
        evictAssetUrl(id);
        res.ok += 1;
      } catch {
        res.failed += 1;
      }
    }
    await refreshAssets();

    if (res.failed > 0) {
      notify(
        `已删除 ${res.ok} 条素材，但有 ${res.failed} 条没能删除，它们仍留在库里。` +
          '可以再删一次重试；已删除的字节不会回来。',
        'error',
      );
    } else if (res.ok > 0) {
      notify(
        res.skipped > 0
          ? `已删除 ${res.ok} 条素材，另有 ${res.skipped} 条已不在库里，已跳过。`
          : `已删除 ${res.ok} 条素材。`,
        'info',
      );
    } else if (res.skipped > 0) {
      notify(`选中的 ${res.skipped} 条素材都已不在库里，没有任何改动。`, 'info');
    }
    return res;
  }

  return {
    // state
    assets,
    loading,
    importing,
    exporting,
    progressDone,
    progressTotal,
    progressPhase,
    storagePersisted,
    remoteSync,
    // views
    flat,
    groups,
    findAsset,
    rowsInGroup,
    // lifecycle
    init,
    refreshAssets,
    // zip
    importZip,
    importFiles,
    importAny,
    importForCharacter,
    importPortraitPair,
    cancelImport,
    exportZip,
    // 远程素材
    syncRemoteAssets,
    // mutations
    renameAsset,
    setPrimary,
    setAssetFraming,
    deleteAsset: deleteAssetById,
    deleteAssets: deleteAssetsByIds,
    // urls
    assetUrl,
    assetBlob,
    peekAssetUrl,
    releaseAssetUrl,
    revokeAllUrls,
    // quota
    getStorageEstimate,
    requestPersistence,
  };
});
