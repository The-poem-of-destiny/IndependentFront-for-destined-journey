import type { ReplayRules } from '@engine/turn/replay';
import { creationEntries } from '@engine/turn/creation';
import { packLore } from '@engine/turn/prompt/pack-lore';
import { hashMediaBytes } from '@engine/assets/media-hash';
import {
  getActivePackPayload,
  isProtectedContentInstalled,
  subscribePackRuntime,
} from '@engine/content/pack-runtime';
import type { QuickJSWASMModule } from 'quickjs-emscripten';

// 核验移除旧世界书快照后的运行资料与隔离代码。正文始终从当前包的 worldBooks 读取。
const fingerprint = '184341a8ec6cbf7b69924c0f11ef722d5e81e177883969cc5bb762ed225ec408';
type Pack = NonNullable<ReturnType<typeof getActivePackPayload>>;
let active: { pack: Pack; rules: ReplayRules; release: () => void } | undefined;

function current(pack: Pack) {
  return getActivePackPayload() === pack;
}

// 不在浏览器执行下载的 JS。只允许两个同步 JSON 操作，不注册模块、网络、存档或宿主回调。
// 一次安装只解析一次隔离模块，后续各条操作分别预算，自动化的可变状态仍按楼创建。
function isolate(quickJS: QuickJSWASMModule, source: string, pack: Pack) {
  const vm = quickJS.newContext();
  vm.runtime.setMemoryLimit(96 * 1024 * 1024);
  vm.runtime.setMaxStackSize(1024 * 1024);
  let deadline = performance.now() + 2500;
  vm.runtime.setInterruptHandler(() => performance.now() > deadline);
  const entry = vm.evalCode(source + '\n;runRule', 'rules.js', { type: 'global' });
  if (entry.error || vm.typeof(entry.value) !== 'function') {
    (entry.error ?? entry.value).dispose();
    vm.dispose();
    throw new Error('原卡规则初始化失败');
  }
  const fn = entry.value;
  function run<T>(operation: 'normalize' | 'apply', args: unknown[]): T {
    if (!vm.alive || !current(pack)) throw new Error('当前内容包已切换或锁定');
    const input = JSON.stringify(args);
    if (input.length > 12 * 1024 * 1024) throw new Error('原卡状态过大');
    deadline = performance.now() + 1200;
    const op = vm.newString(operation);
    const arg = vm.newString(input);
    try {
      const result = vm.callFunction(fn, vm.undefined, op, arg);
      if (result.error) {
        // 只传递原卡校验错误的类别，不泄漏输入。超时、内存和脚本错误仍须停止回合。
        const error = new Error(
          operation === 'normalize' ? '原卡字段校验未通过' : '原卡自动化未完成',
        );
        try {
          if (operation === 'normalize') {
            const kind = vm.getProp(result.error, 'name');
            try {
              if (vm.typeof(kind) === 'string' && vm.getString(kind) === 'ZodError')
                error.name = 'ZodError';
            } finally {
              kind.dispose();
            }
          }
        } finally {
          result.error.dispose();
        }
        throw error;
      }
      try {
        const json = vm.getString(result.value);
        if (json.length > 12 * 1024 * 1024) throw new Error('原卡处理结果过大');
        return JSON.parse(json);
      } finally {
        result.value.dispose();
      }
    } finally {
      op.dispose();
      arg.dispose();
    }
  }
  return {
    run,
    release() {
      fn.dispose();
      vm.dispose();
    },
  };
}

subscribePackRuntime(() => {
  if (
    active &&
    (!current(active.pack) || active.rules.protectedContent !== isProtectedContentInstalled())
  ) {
    active.release();
    active = undefined;
  }
});

/** 开发入口由 pinnedCard 插件替换，正式入口只能从当前解锁的内容包加载。 */
export async function loadReferenceRules(): Promise<ReplayRules> {
  const pack = getActivePackPayload();
  if (!pack)
    throw new Error(
      isProtectedContentInstalled()
        ? '请先在设置中解锁当前内容包'
        : '请先在设置中安装含原卡资料的内容包',
    );
  if (active?.pack === pack) return active.rules;
  const { apiVersion, sample, module } = pack.turnPresets?.runtime ?? {};
  if (apiVersion !== 1 || typeof sample !== 'string' || typeof module !== 'string')
    throw new Error('内容包缺少兼容的原卡资料，请先更新内容包');
  if (sample.length > 4 * 1024 * 1024 || module.length > 2 * 1024 * 1024)
    throw new Error('原卡运行资料超过支持的大小');
  const bytes = new TextEncoder().encode(JSON.stringify({ apiVersion, sample, module }));
  const digest = await hashMediaBytes(bytes);
  if (digest === '408b6d0078d08efd441364188a044c7befef3d23e704d1aeb3a02c9d1bfd62a7')
    throw new Error('旧内容包仍包含独立世界书快照，请更新内容包后继续原存档');
  if (digest !== fingerprint)
    throw new Error('原卡资料与当前引擎不匹配，请通过安全连接打开并核对版本');
  const { getQuickJS } = await import('quickjs-emscripten');
  const quickJS = await getQuickJS();
  if (!current(pack)) throw new Error('内容包已切换或锁定，请重新读取');
  if (active?.pack === pack) return active.rules;
  const data = JSON.parse(sample);
  data.prompt.lore = packLore(pack.worldBooks ?? [], data.prompt.projection);
  const sandbox = isolate(quickJS, module, pack);
  const rules: ReplayRules = {
    ...data,
    protectedContent: isProtectedContentInstalled(),
    creationEntries: creationEntries(pack.worldBooks),
    normalize: (stat) => sandbox.run('normalize', [stat]),
    apply: (stat, previous, { date, messageId, prompts }, seed, local = false) =>
      sandbox.run('apply', [stat, previous, { date, messageId, prompts }, seed, local]),
  };
  active = { pack, rules, release: sandbox.release };
  return rules;
}
