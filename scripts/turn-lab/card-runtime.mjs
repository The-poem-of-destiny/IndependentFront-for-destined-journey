import { createHash } from 'node:crypto';
import { realpathSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, dirname, isAbsolute, relative, resolve, sep } from 'node:path';
import { build } from 'vite';
import { reference } from './reference.mjs';

// 构建结果包含私有文本，必须显式给出引擎仓之外的新文件，不写入前端静态目录。
if (process.argv.length !== 3) throw new Error('请提供一个新的私有输出路径');
const dir = realpathSync(dirname(resolve(process.argv[2])));
const rel = relative(realpathSync('.'), dir);
if (!(rel === '..' || rel.startsWith('..' + sep) || isAbsolute(rel)))
  throw new Error('请勿将私有原卡资料写入引擎仓');

// 与本机入口共享摘要校验、规则提取与适配代码。不要将测试预设带入规则模块。
const { sample, rulesSource } = reference();
const result = await build({
  configFile: false,
  publicDir: false,
  logLevel: 'error',
  plugins: [
    {
      name: 'private-card-rules',
      resolveId(id) {
        if (id === 'virtual:turn-reference') return '\0' + id;
      },
      load(id) {
        if (id === '\0virtual:turn-reference') return rulesSource;
      },
    },
  ],
  build: {
    target: 'es2020',
    write: false,
    lib: {
      entry: resolve('scripts/turn-lab/runtime-entry.mjs'),
      name: 'runRule',
      formats: ['iife'],
    },
  },
});
const chunks = [result].flat().flatMap((r) => r.output);
if (chunks.length !== 1 || chunks[0].type !== 'chunk' || chunks[0].imports.length)
  throw new Error('规则依赖必须封装在单一隔离模块内');
const licenses = ['lodash', 'zod']
  .map((name) =>
    readFileSync(resolve('node_modules', name, 'LICENSE'), 'utf8').replace(/\r\n/g, '\n'),
  )
  .join('\n');
const runtime = {
  apiVersion: 1,
  // 原卡仅提供运行机制和存档兼容数据。世界书只由内容包编译。
  sample: JSON.stringify({ ...sample, prompt: { ...sample.prompt, lore: [] } }),
  module: '/*\n' + licenses + '\n*/\n' + chunks[0].code,
};
const raw = JSON.stringify(runtime);
const digest = createHash('sha256').update(raw).digest('hex');
console.log('原卡规则与资料 SHA-256', digest);
const file = resolve(dir, basename(process.argv[2]));
writeFileSync(file, raw, { flag: 'wx' });
console.log('已生成私有原卡运行资料，字节数', Buffer.byteLength(raw));
