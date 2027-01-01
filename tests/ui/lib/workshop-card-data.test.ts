/** @vitest-environment jsdom */
import { afterEach, describe, expect, it } from 'vitest';
import { workshopCardDataRuntime } from '@ui/lib/workshop-card-data';

function card(captures: string[], source = '') {
  const frame = document.createElement('iframe');
  document.body.append(frame);
  const child = frame.contentWindow! as Window & typeof globalThis;
  child.Function('match', workshopCardDataRuntime)({ source, captures });
  const doc = child.document;
  const ready = () => doc.dispatchEvent(new child.Event('readystatechange'));
  return { child, doc, ready };
}
afterEach(() => {
  document.querySelectorAll('iframe').forEach((frame) => frame.remove());
});

describe('受限卡片的数据节点', () => {
  it('同步初始化前能读取带连字符的子节点、文本和数据编号，编号不遮蔽固定元素', async () => {
    const value =
      '<trade-log id="pageId">清单<trade-group kind="buy"><trade-option id="a">甲</trade-option></trade-group></trade-log>';
    const { child, doc } = card([], value);
    let upgraded = 0;
    child.customElements.define(
      'trade-log',
      class extends child.HTMLElement {
        constructor() {
          super();
          upgraded++;
        }
      },
    );
    const container = doc.createElement('div');
    container.className = 'source';
    doc.body.append(container);
    container.textContent = value;
    await Promise.resolve();
    const root = doc.querySelector('.source > trade-log')!;
    expect(root.tagName).toBe('TRADE-LOG');
    expect(root.namespaceURI).toBeNull();
    expect(root.getAttribute('id')).toBe('pageId');
    expect(root.childNodes[0].textContent).toBe('清单');
    expect(root.childNodes[1].nodeName).toBe('TRADE-GROUP');
    const option = root.querySelector('trade-group[kind="buy"] > trade-option')!;
    expect(option.textContent).toBe('甲');
    expect(option.getAttribute('id')).toBe('a');
    expect(doc.getElementById('pageId')).toBeNull();
    expect(doc.getElementById('a')).toBeNull();
    expect(child).not.toHaveProperty('pageId');
    child.customElements.define(
      'trade-option',
      class extends child.HTMLElement {
        constructor() {
          super();
          upgraded++;
        }
      },
    );
    expect(upgraded).toBe(0);
  });

  it('只还原完整的独立捕获，保留兄弟、嵌套字段、换行及实体字面量', () => {
    const item = '<entry_item mode="展示"><field_name>纸 & 笔 &lt;a&gt;</field_name></entry_item>';
    const value = item + '\r\n' + item;
    const { doc, ready } = card([value]);
    const slot = doc.createElement('div');
    slot.textContent = '  ' + value.replace('\r\n', '\n') + '  ';
    const extra = doc.createElement('small');
    extra.textContent = '来源';
    slot.append(extra);
    doc.body.append(slot);
    ready();
    const items = slot.querySelectorAll('entry_item');
    expect(items).toHaveLength(2);
    expect(items[0].getAttribute('mode')).toBe('展示');
    expect(items[0].querySelector('field_name')!.textContent).toBe('纸 & 笔 &lt;a&gt;');
    expect(slot.textContent).toBe('纸 & 笔 &lt;a&gt;\n纸 & 笔 &lt;a&gt;来源');
    expect(slot.lastElementChild).toBe(extra);
  });

  it('内联事件、样式和资源属性不进入文档，数据编号只供脚本读取', () => {
    const value =
      '<entry_item id="access" title="桥" class="host" style="display:none" src="x" onerror="bad()" onclick="bad()" href="x" is="host-card">书</entry_item>';
    const { doc, ready } = card([value]);
    doc.body.textContent = value;
    ready();
    const item = doc.querySelector<HTMLElement>('entry_item')!;
    expect(item.getAttributeNames()).toEqual(['title']);
    expect(item.getAttribute('id')).toBe('access');
    item.setAttribute('hidden', '');
    expect(item.hidden).toBe(true);
    item.dataset.phase = 'ok';
    expect(item.getAttribute('data-phase')).toBe('ok');
  });

  it.each([
    '<fields><script>bad()</script></fields>',
    '<fields><img src="x" onerror="bad()" /></fields>',
    '<fields><a href="x">伪装</a></fields>',
    '<fields><svg onload="bad()"/></fields>',
    '<fields xmlns="urn:test"><item>伪装</item></fields>',
    '<fields>未闭合</field>',
    '<fields>A</fields>夹带正文<fields>B</fields>',
    '<fields>'.repeat(40) + '正文' + '</fields>'.repeat(40),
  ])('混入原生 HTML、畸形或超限输入时保留整体原文 %#', (value) => {
    const { doc, ready } = card([value]);
    doc.body.textContent = value;
    ready();
    expect(doc.body.childElementCount).toBe(0);
    expect(doc.body.textContent).toBe(value);
  });

  it('纯数据插槽、代码块、未经捕获的相似文字，以及初始化结束后的文字不重建', async () => {
    const value = '<record>甲</record>';
    const { doc, ready } = card([value]);
    for (const tag of ['textarea', 'code', 'pre']) {
      const field = doc.createElement(tag);
      field.textContent = value;
      doc.body.append(field);
    }
    doc.body.append('<record>乙</record>');
    ready();
    doc.body.append(value);
    await Promise.resolve();
    expect(doc.querySelectorAll('record')).toHaveLength(0);
    expect(doc.querySelector('textarea')?.value).toBe(value);
  });
});
