/** 角色素材直通导入前只读文件头，避免画布把动图重新编码为单帧。 */
export async function isAnimatedAsset(blob: Blob, mime = blob.type): Promise<boolean> {
  // 即使只有一帧也保留 GIF / APNG 原件。大视频无需加载到内存判断。
  if (mime.startsWith('video/') || mime === 'image/gif' || mime === 'image/apng') return true;
  if (!['image/png', 'image/webp', 'image/avif'].includes(mime) || blob.size < 12) return false;
  const header = new Uint8Array(await blob.slice(0, 4096).arrayBuffer());
  const view = new DataView(header.buffer);
  const tag = (at: number) => String.fromCharCode(...header.subarray(at, at + 4));
  if (tag(0) === 'RIFF' && tag(8) === 'WEBP') {
    // 扩展 WebP 的 VP8X 标志位，普通 VP8 / VP8L 仍可裁剪。
    return tag(12) === 'VP8X' && (header[20] & 2) !== 0;
  }
  if (tag(4) === 'ftyp') {
    const end = Math.min(header.length, view.getUint32(0));
    for (let i = 8; i + 4 <= end; i += 4) {
      if (i !== 12 && tag(i) === 'avis') return true;
    }
    return false;
  }
  if (view.getUint32(0) !== 0x89504e47 || view.getUint32(4) !== 0x0d0a1a0a) return false;
  // .png 也可以是 APNG。acTL 必须出现在第一段 IDAT 之前，跳过色彩配置等大块。
  let offset = 8;
  for (let count = 0; offset + 8 <= blob.size; count++) {
    // 超长的辅助块序列不值得逐个请求。保留原件，避免误裁成静态图片。
    if (count >= 128) return true;
    const chunk =
      offset + 8 <= header.length
        ? new DataView(header.buffer, offset, 8)
        : new DataView(await blob.slice(offset, offset + 8).arrayBuffer());
    const type = chunk.getUint32(4);
    if (type === 0x6163544c) return true; // acTL
    if (type === 0x49444154 || type === 0x49454e44) return false; // IDAT / IEND
    offset += chunk.getUint32(0) + 12;
  }
  return false;
}
