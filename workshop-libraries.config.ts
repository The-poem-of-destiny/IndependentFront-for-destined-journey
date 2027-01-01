import { build } from 'esbuild';
import { readFile, readdir } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { createRequire } from 'node:module';
import type { Plugin } from 'vite';

const icons = 'virtual:workshop-fontawesome';
const navigation = 'virtual:workshop-osd-buttons';

// 地图组件会把 prefixUrl 加在每个状态的图标前。隔离文档用同版本本地包内的贴图。
async function navigationSource() {
  const require = createRequire(import.meta.url);
  const folder = join(
    dirname(require.resolve('openseadragon/build/openseadragon/openseadragon.min.js')),
    'images',
  );
  const files = (await readdir(folder))
    .filter((name) => /^[a-z]+_(?:rest|hover|grouphover|pressed)\.png$/.test(name))
    .sort();
  const buttons = await Promise.all(
    files.map(async (file) => [
      file,
      'data:image/png;base64,' + (await readFile(join(folder, file))).toString('base64'),
    ]),
  );
  return `
;(function(viewer,buttons){
  const make=viewer.makeTransparentImage;
  viewer.makeTransparentImage=function(src){
    const key=typeof src==='string' ? src.split(/[?#]/,1)[0].split('/').pop() : '';
    return make.call(this,Object.prototype.hasOwnProperty.call(buttons,key)?buttons[key]:src);
  };
})(globalThis.OpenSeadragon,${JSON.stringify(Object.fromEntries(buttons))});`;
}

// 隔离帧不能继承站点样式。将应用已有的实心、常规两套字形和名称表一起放在按需资源中。
async function iconSource() {
  const require = createRequire(import.meta.url);
  const file = (name: string) => require.resolve('@fortawesome/fontawesome-free/' + name);
  const face = async (name: string, weight: number) => {
    const css = await readFile(file('css/' + name + '.min.css'), 'utf8');
    const font = await readFile(file('webfonts/fa-' + name + '-' + weight + '.woff2'));
    return css.replace(
      /src:[^}]+/,
      'src:url("data:font/woff2;base64,' + font.toString('base64') + '") format("woff2")',
    );
  };
  const styles = await Promise.all([
    readFile(file('css/fontawesome.min.css'), 'utf8'),
    face('solid', 900),
    face('regular', 400),
  ]);
  return (
    'document.head.appendChild(document.createElement("style")).textContent=' +
    JSON.stringify(styles.join('\n')) +
    ';'
  );
}

/** 无独立浏览器发行版的库在构建期打成纯文本。入口固定，不接收作品、请求参数或本机路径。 */
export function workshopBrowserLibraries(): Plugin {
  const require = createRequire(import.meta.url);
  const entries = new Map([
    ['virtual:workshop-immer', [require.resolve('immer'), 'immer']],
    ['virtual:workshop-klona', [require.resolve('klona'), 'Klona']],
    ['virtual:workshop-scheduler', [require.resolve('scheduler'), 'Scheduler']],
    ['virtual:workshop-zod', [require.resolve('zod'), 'z']],
  ]);
  return {
    name: 'workshop-browser-libraries',
    resolveId(id) {
      if (id === icons || id === navigation || entries.has(id)) return '\0' + id;
    },
    async load(id) {
      if (!id.startsWith('\0')) return;
      if (id.slice(1) === icons) return 'export default ' + JSON.stringify(await iconSource());
      if (id.slice(1) === navigation)
        return 'export default ' + JSON.stringify(await navigationSource());
      const entry = entries.get(id.slice(1));
      if (!entry) return;
      const [name, globalName] = entry;
      const output = await build({
        entryPoints: [name],
        format: 'iife',
        platform: 'browser',
        globalName,
        bundle: true,
        minify: true,
        write: false,
        legalComments: 'inline',
      });
      return 'export default ' + JSON.stringify(output.outputFiles[0].text);
    },
  };
}
