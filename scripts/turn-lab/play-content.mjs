import { readFile, realpath } from 'node:fs/promises';
import { join } from 'node:path';

// 对齐内置世界书清单和向导实际读取的目录、角色定义、默认配置。其余 URL 仍走公开资源。
const allowed = new Set([
  'defaults/turn-presets.json',
  'defaults/agent-config.json',
  'defaults/presets.json',
  'defaults/beautifier-rules.json',
  'defaults/map-marker-presets.json',
  'content/catalog.json',
  'content/characters.json',
  'content/locations.json',
  'content/bloodlines.json',
  'content/name-pools.json',
  'content/branding.json',
  'content/image-dialects.json',
  'content/map-pack.json',
  'content/random-events.json',
  'content/remote-assets.json',
  'content/novel-backgrounds.json',
  ...[
    'world_setting',
    'race',
    'faction',
    'character',
    'event',
    'adventure_area',
    'monster_ecology',
    'industry',
    'organization',
    'system_core',
    'variable',
    'quick_feature',
    'extra_setting',
    'cot',
    'dlc',
    'combat_extra',
  ].map((id) => 'worldbooks/' + id + '.json'),
]);

async function serve(root, file, res) {
  try {
    const path = join(root, file);
    // root 已规范化。目录内的链接也不能把允许的名字指向另一份文件。
    if ((await realpath(path)) !== path) return res.writeHead(403).end();
    const data = await readFile(path);
    res
      .writeHead(200, {
        'Content-Type': file.endsWith('.webp') ? 'image/webp' : 'application/json; charset=utf-8',
        'X-Content-Type-Options': 'nosniff',
        'Cross-Origin-Resource-Policy': 'same-origin',
      })
      .end(data);
  } catch (error) {
    res.writeHead(error.code === 'ENOENT' ? 404 : 500).end();
  }
}

export function localCardOnly(root, port) {
  const host = 'localhost:' + port;
  return (req, res, next) => {
    const source = req.headers.origin;
    if (req.headers.host !== host || (source && source !== 'http://' + host)) {
      res.writeHead(403).end();
      return;
    }
    res.setHeader('Cache-Control', 'no-store');
    const path = req.url?.split('?')[0] ?? '';
    if (path.startsWith('/data/')) {
      const file = path.slice('/data/'.length);
      const scene = /^content\/novel-backgrounds\/([a-z][a-z0-9]*(?:-[a-z0-9]+)*)\.webp$/.exec(
        file,
      );
      if (allowed.has(file) || (scene && scene[1].length <= 64 && scene[1] !== 'neutral')) {
        if (req.method !== 'GET') res.writeHead(405).end();
        else void serve(root, file, res);
        return;
      }
    }
    next();
  };
}
