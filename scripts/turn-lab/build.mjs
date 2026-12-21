import { build } from 'vite';
import { parseArgs } from 'node:util';

// 正式包只打开原卡入口，绝不安装开发用的本机资源插件或启用默认值写回。
const { values } = parseArgs({ options: { outDir: { type: 'string' } } });
await build({
  define: { __TURN_CARD__: true, __POEM_CONTENT_DIR__: false },
  build: {
    sourcemap: false,
    ...(values.outDir ? { outDir: values.outDir, emptyOutDir: false } : {}),
  },
});
