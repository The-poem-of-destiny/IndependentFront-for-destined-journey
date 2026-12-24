import { build } from 'vite';
import { parseArgs } from 'node:util';

// 与普通构建共用游戏页。发行包不安装本机资源插件，也不启用默认值写回。
const { values } = parseArgs({ options: { outDir: { type: 'string' } } });
await build({
  define: { __POEM_CONTENT_DIR__: false },
  build: {
    ...(values.outDir ? { outDir: values.outDir, emptyOutDir: false } : {}),
  },
});
