/**
 * build-web-server.mjs — 将 `server/web-server.ts` 经 Vite SSR 打包为单文件生产入口
 * `dist-server/web-server.mjs`，并校验除 `node:` 内置模块外无任何外部导入。
 */
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = resolve(HERE, '..');
const OUT_DIR = join(REPO, 'dist-server');

function listFiles(dir) {
  const result = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) result.push(...listFiles(full));
    else if (entry.isFile()) result.push(full);
  }
  return result;
}

async function main() {
  const { build } = await import('vite');
  mkdirSync(OUT_DIR, { recursive: true });
  await build({
    root: REPO,
    configFile: false,
    mode: 'production',
    logLevel: 'warn',
    publicDir: false,
    build: {
      ssr: join(REPO, 'server', 'web-server.ts'),
      outDir: OUT_DIR,
      emptyOutDir: true,
      minify: false,
      sourcemap: false,
      rollupOptions: {
        output: { format: 'es', entryFileNames: 'web-server.mjs', inlineDynamicImports: true },
      },
    },
    ssr: { noExternal: true, target: 'node' },
  });

  const outputs = listFiles(OUT_DIR);
  if (outputs.length !== 1 || !outputs[0].endsWith('web-server.mjs')) {
    throw new Error(
      `build-web-server 应只产出 web-server.mjs，实际：${outputs.map((f) => relative(OUT_DIR, f)).join(', ')}`,
    );
  }

  const code = readFileSync(outputs[0], 'utf8');
  const specifiers = new Set();
  const patterns = [
    /^\s*(?:import|export)\b[^;'"]*?\bfrom\s*["']([^"']+)["']/gm,
    /^\s*import\s*["']([^"']+)["']/gm,
    /\bimport\s*\(\s*["']([^"']+)["']\s*\)/g,
    /\brequire\s*\(\s*["']([^"']+)["']\s*\)/g,
  ];
  for (const pattern of patterns) {
    for (const match of code.matchAll(pattern)) specifiers.add(match[1]);
  }
  const external = [...specifiers].filter((s) => !s.startsWith('node:'));
  if (external.length > 0) {
    throw new Error(`web-server.mjs 存在非 node: 的外部导入：${external.join(', ')}`);
  }

  const pkg = JSON.parse(readFileSync(join(REPO, 'package.json'), 'utf8'));
  writeFileSync(
    join(OUT_DIR, 'build-info.json'),
    `${JSON.stringify({ version: pkg.version, builtAt: new Date().toISOString() }, null, 2)}\n`,
  );
  console.log(`[build-web-server] 已产出 ${relative(REPO, outputs[0])}`);
}

main().catch((error) => {
  console.error(
    `[build-web-server] 构建失败：${error instanceof Error ? error.message : String(error)}`,
  );
  process.exit(1);
});
