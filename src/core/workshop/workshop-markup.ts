import { parse, type DefaultTreeAdapterTypes } from 'parse5';

interface WorkshopScript {
  start: number;
  end: number;
  attrs: string;
  body: string;
  src?: string;
  type?: string;
}

interface MarkupVisitor {
  handler(name: string, value: string, start: number, end: number): void;
  text(value: string, start: number, end: number): void;
}

/** 用 HTML 解析器确定元素边界，保留源码偏移以便原位替换。解析阶段不创建浏览器节点或加载资源。 */
export function workshopMarkup(html: string, visitor?: MarkupVisitor) {
  const scripts: WorkshopScript[] = [];
  const handlers: string[] = [];
  const comments: { start: number; end: number; text: string }[] = [];

  // 围栏若作为普通文字进入解析器，会使正文提前开始，完整文档上的 html/head 属性可能丢失。
  const opening = /^\s*```(?:html)?(?=\s|<)/i.exec(html);
  const closing = opening && /```\s*$/.exec(html);
  const offset = opening && closing && closing.index >= opening[0].length ? opening[0].length : 0;
  const source = offset && closing ? html.slice(offset, closing.index) : html;
  const document = parse(source, { sourceCodeLocationInfo: true });
  const stack: DefaultTreeAdapterTypes.Node[] = [document];
  while (stack.length) {
    const node = stack.pop()!;
    if (visitor && 'value' in node && node.nodeName === '#text') {
      const parent = node.parentNode;
      if (
        !parent ||
        !('tagName' in parent) ||
        !/^(?:script|style|textarea|title|noscript|iframe|xmp|plaintext|noembed|noframes)$/.test(
          parent.tagName,
        )
      ) {
        const loc = node.sourceCodeLocation;
        visitor.text(
          node.value,
          loc ? offset + loc.startOffset : -1,
          loc ? offset + loc.endOffset : -1,
        );
      }
    }
    if ('data' in node && node.sourceCodeLocation) {
      const start = offset + node.sourceCodeLocation.startOffset;
      const end = offset + node.sourceCodeLocation.endOffset;
      const text = html.slice(start, end);
      if (text.startsWith('<!--') && text.endsWith('-->')) comments.push({ start, end, text });
    }
    if ('tagName' in node) {
      // CSP 对事件处理器使用浏览器解码后的属性值，前后空白也参与摘要计算。
      for (const attr of node.attrs) {
        if (attr.namespace || !/^on[a-z]+$/.test(attr.name)) continue;
        handlers.push(attr.value);
        const pos = node.sourceCodeLocation?.attrs?.[attr.name];
        if (visitor && pos)
          visitor.handler(attr.name, attr.value, offset + pos.startOffset, offset + pos.endOffset);
      }
      const { startTag, endTag } = node.sourceCodeLocation ?? {};
      if (node.tagName === 'script' && startTag && endTag) {
        scripts.push({
          start: offset + startTag.startOffset,
          end: offset + endTag.endOffset,
          attrs: source.slice(startTag.startOffset + '<script'.length, startTag.endOffset - 1),
          body: source.slice(startTag.endOffset, endTag.startOffset),
          src: node.attrs.find((attr) => attr.name === 'src')?.value,
          type: node.attrs.find((attr) => attr.name === 'type')?.value,
        });
      }
    }
    // 模板的惰性内容保存在独立的 content 片段，只走活动文档的子节点。
    if ('childNodes' in node) {
      for (let i = node.childNodes.length - 1; i >= 0; i--) stack.push(node.childNodes[i]);
    }
  }
  // HTML 纠错可能使文档树顺序与源码顺序不同，调用方按源码顺序拼接。
  scripts.sort((a, b) => a.start - b.start);
  comments.sort((a, b) => a.start - b.start);
  return { scripts, handlers, comments };
}
