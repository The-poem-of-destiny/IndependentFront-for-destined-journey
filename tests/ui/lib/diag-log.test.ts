/**
 * diag-log —— 前端诊断环形缓冲
 *
 * 守的是：条目字段齐全、entries() 返回副本、上限 200 丢最旧、clear；
 * 四种 level 走对的 console 方法且首参带 `[source]` 前缀；
 * error / unhandledrejection 监听与 Vue errorHandler 都记进缓冲（后者串联原 handler）；
 * console 自己抛错时 reportDiag 不抛。
 *
 * node 环境（CI 是 Node 20，无 navigator / window），window 用 vi.stubGlobal 替身。
 */
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';
import type { App } from 'vue';
import { installRuntimePack } from '@engine/content/pack-runtime';
import { installDiagHooks, reportDiag } from '../../../src/ui/lib/diag-log';

type Listener = (e: unknown) => void;

let listeners: Map<string, Listener>;
let fakeApp: { config: Record<string, unknown> };
let infoSpy: MockInstance;
let warnSpy: MockInstance;
let errorSpy: MockInstance;

function diag() {
  const handle = (globalThis as unknown as { window: Window }).window.__podDiag;
  if (!handle) throw new Error('__podDiag 未挂载');
  return handle;
}

beforeEach(() => {
  listeners = new Map();
  vi.stubGlobal('window', {
    addEventListener: (type: string, fn: Listener) => {
      listeners.set(type, fn);
    },
  });
  fakeApp = { config: {} };
  installDiagHooks(fakeApp as unknown as App);
  diag().clear();
  infoSpy = vi.spyOn(console, 'info').mockImplementation(() => {});
  warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
  errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('缓冲', () => {
  it('条目字段齐全，entries() 返回副本', () => {
    reportDiag('toast', 'warning', '注意', '细节');
    const list = diag().entries();
    expect(list).toHaveLength(1);
    expect(list[0]).toEqual({
      ts: expect.any(Number),
      source: 'toast',
      level: 'warning',
      message: '注意',
      detail: '细节',
    });
    list.pop();
    expect(diag().entries()).toHaveLength(1);
  });

  it('写 205 条只留 200 条，最旧的被丢', () => {
    for (let i = 0; i < 205; i++) reportDiag('toast', 'info', `第${i}条`);
    const list = diag().entries();
    expect(list).toHaveLength(200);
    expect(list[0]!.message).toBe('第5条');
    expect(list[199]!.message).toBe('第204条');
  });

  it('clear 清空缓冲', () => {
    reportDiag('toast', 'info', '一条');
    diag().clear();
    expect(diag().entries()).toEqual([]);
  });
});

describe('console 输出', () => {
  it.each([
    ['info', 'info'],
    ['success', 'info'],
    ['warning', 'warn'],
    ['error', 'error'],
  ] as const)('%s 走 console.%s，首参带前缀', (level, method) => {
    reportDiag('toast', level, '提示');
    const spies = { info: infoSpy, warn: warnSpy, error: errorSpy };
    expect(spies[method]).toHaveBeenCalledWith('[toast] 提示');
    for (const [name, spy] of Object.entries(spies)) {
      if (name !== method) expect(spy).not.toHaveBeenCalled();
    }
  });

  it('有 raw 时作为第二参', () => {
    const raw = new Error('x');
    reportDiag('vue', 'error', '坏了', undefined, raw);
    expect(errorSpy).toHaveBeenCalledWith('[vue] 坏了', raw);
  });

  it('console 抛错时 reportDiag 不抛', () => {
    errorSpy.mockImplementation(() => {
      throw new Error('console 坏了');
    });
    expect(() => reportDiag('error', 'error', '照样记')).not.toThrow();
  });
});

describe('全局监听', () => {
  it('error 事件：有 Error 取 name: message 与 stack', () => {
    const err = new TypeError('读不到属性');
    listeners.get('error')!({ error: err, message: '忽略我' });
    const [entry] = diag().entries();
    expect(entry).toMatchObject({
      source: 'error',
      level: 'error',
      message: 'TypeError: 读不到属性',
    });
    expect(entry!.detail).toContain('读不到属性');
    expect(errorSpy).toHaveBeenCalledWith('[error] TypeError: 读不到属性', err);
  });

  it('error 事件：没有 error 时退回 e.message', () => {
    listeners.get('error')!({ error: null, message: 'Script error.' });
    const [entry] = diag().entries();
    expect(entry).toMatchObject({ source: 'error', message: 'Script error.' });
    expect(entry!.detail).toBeUndefined();
  });

  it('unhandledrejection：Error 原因', () => {
    listeners.get('unhandledrejection')!({ reason: new RangeError('越界') });
    const [entry] = diag().entries();
    expect(entry).toMatchObject({ source: 'rejection', message: 'RangeError: 越界' });
    expect(entry!.detail).toContain('越界');
  });

  it('unhandledrejection：字符串原因', () => {
    listeners.get('unhandledrejection')!({ reason: '网络断了' });
    const [entry] = diag().entries();
    expect(entry).toMatchObject({ source: 'rejection', message: '网络断了' });
    expect(entry!.detail).toBeUndefined();
  });
});

describe('Vue errorHandler', () => {
  it("记 'vue'、打 console.error 并串联原 handler", () => {
    const prev = vi.fn();
    const app = { config: { errorHandler: prev } } as unknown as App;
    installDiagHooks(app);
    diag().clear();
    const err = new Error('渲染失败');
    const instance = { $options: { name: 'ChatFlow' } };
    app.config.errorHandler!(err, instance as never, 'render function');
    const [entry] = diag().entries();
    expect(entry).toMatchObject({ source: 'vue', level: 'error', message: 'Error: 渲染失败' });
    expect(entry!.detail).toContain('info: render function');
    expect(entry!.detail).toContain('component: ChatFlow');
    expect(errorSpy).toHaveBeenCalledWith('[vue] Error: 渲染失败', err);
    expect(prev).toHaveBeenCalledWith(err, instance, 'render function');
  });

  it('没有原 handler 时也能装上', () => {
    const handler = fakeApp.config.errorHandler as (e: unknown, i: null, info: string) => void;
    expect(typeof handler).toBe('function');
    expect(() => handler('字符串错误', null, 'setup function')).not.toThrow();
    expect(diag().entries()[0]).toMatchObject({ source: 'vue', message: '字符串错误' });
  });
});

describe('凭据脱敏与受保护内容包隔离', () => {
  afterEach(() => {
    installRuntimePack(undefined, false);
  });

  it('message 与 detail 中的 Bearer / sk- 凭据会被自动脱敏', () => {
    reportDiag(
      'error',
      'error',
      'Authorization: Bearer sk-secret-token-123456',
      'api_key=sk-detail-secret-999999',
    );
    const [entry] = diag().entries();
    expect(entry?.message).not.toContain('sk-secret-token-123456');
    expect(entry?.detail).not.toContain('sk-detail-secret-999999');
  });

  it('受保护内容包激活时省略 detail、不向 console 暴露 raw，并在锁包/卸载时自动清空缓冲', () => {
    installRuntimePack(
      {
        packId: 'protected-fixture',
        packVersion: '1.0.0',
        manifest: { name: 'Protected', version: '1.0.0', description: '' },
      } as never,
      true,
    );
    const raw = new Error('敏感对象');
    reportDiag('vue', 'error', '组件报错', '敏感世界书片段不应留存', raw);
    const [entry] = diag().entries();
    expect(entry?.message).toBe('组件报错');
    expect(entry?.detail).toBeUndefined();
    expect(errorSpy).toHaveBeenCalledWith('[vue] 组件报错');

    installRuntimePack(undefined, false);
    expect(diag().entries()).toEqual([]);
  });
});
