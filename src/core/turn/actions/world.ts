import { integer, key, lookup, row, type Plan, type Row } from './shared';

const weekdays = '日一二三四五六';
const padded = (n: number) => String(n).padStart(2, '0');

// 原卡历法与公历对齐。星期从存档本身推进，不依赖设备时区或公元年份的星期。
function calendar(year: number, month: number, day: number) {
  const date = new Date(0);
  date.setUTCFullYear(year, month - 1, day);
  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  )
    throw new Error('原卡日期无效');
  return date;
}

function clock(time: unknown) {
  const match =
    /^(.+纪元)(\d{1,4})年-(\d{1,2})月-(\d{1,2})日-星期([一二三四五六日天])-((?:[01]?\d|2[0-3]):[0-5]\d)$/.exec(
      String(time),
    );
  if (!match) throw new Error('请先核对世界时间格式');
  const [, era, y, m, d, w, hm] = match;
  const date = calendar(+y, +m, +d);
  return {
    date,
    advance(days: number) {
      const next = new Date(date);
      next.setUTCDate(date.getUTCDate() + days);
      if (!Number.isFinite(next.getTime()) || next.getUTCFullYear() > 9999)
        throw new Error('旅行日期超出原卡支持范围');
      const weekday = weekdays[(weekdays.indexOf(w === '天' ? '日' : w) + days) % 7];
      return (
        era +
        next.getUTCFullYear() +
        '年-' +
        (next.getUTCMonth() + 1) +
        '月-' +
        next.getUTCDate() +
        '日-星期' +
        weekday +
        '-' +
        hm
      );
    },
  };
}

/** 只收取能够从原卡核实的已到期固定租金。估价、预计收益、无起算日的合同不入账。 */
export function rentPlan(stat: Row, name: string): Plan {
  const hero = row(stat.主角);
  const asset = lookup(hero.资产, name);
  if (typeof asset.结算 !== 'string') throw new Error('租金协议缺失');
  if (
    Array.isArray(asset.标签) &&
    asset.标签.some((v) => /^状态[:：]\s*(未启动|建设中|自住|停业)/.test(String(v)))
  )
    throw new Error('该资产当前不处于收租状态');
  const terms = asset.结算;
  const match =
    /^(?:资产估价[:：]\s*\d+Z[^;；|]*[;；]\s*)?固定(每日|日|每周|周|每月|月|每季|季|每年|年)租金[:：]\s*([1-9]\d*)Z(?:\s+[\p{L}·]+)?\s*\|\s*(?:上次结算日[:：]\s*)?(\d{1,4})-(\d{1,2})-(\d{1,2})$/u.exec(
      terms,
    );
  if (!match) throw new Error('需要明确的固定租金和上次结算日');
  const [, unit, price, y, m, d] = match;
  const today = clock(row(stat.世界).时间).date;
  const last = calendar(+y, +m, +d);
  const due = new Date(last);
  const period = unit.slice(-1);
  if (period === '日' || period === '周') due.setUTCDate(+d + (period === '日' ? 1 : 7));
  else {
    // 月末按目标月份最后一日封顶，每次只收一笔，保留未结的整期。
    due.setUTCMonth(last.getUTCMonth() + (period === '月' ? 1 : period === '季' ? 3 : 12) + 1, 0);
    due.setUTCDate(Math.min(+d, due.getUTCDate()));
  }
  if (due > today) throw new Error('下一期租金尚未到期');
  const dueDate =
    String(due.getUTCFullYear()).padStart(y.length, '0') +
    '-' +
    padded(due.getUTCMonth() + 1) +
    '-' +
    padded(due.getUTCDate());
  const money = integer(integer(hero.金钱) + integer(+price));
  return {
    text: '收取' + name + '固定租金 ' + price + 'Z，结算至 ' + dueDate,
    operations: [
      {
        op: 'replace',
        path: '/主角/资产/' + key(name) + '/结算',
        value: terms.replace(/\d+-\d+-\d+$/, dueDate),
      },
      { op: 'replace', path: '/主角/金钱', value: money },
    ],
  };
}

function rows(v: unknown) {
  return Array.isArray(v) ? v.map(row) : [];
}

function normalize(name: string) {
  return name.replace(/\s+/g, '').replace(/（/g, '(').replace(/）/g, ')').toLowerCase();
}

/** 仅从锁定内容包的地理表取邻接边。浏览其它地点不会改变实际出发地。 */
export function atlas(stat: Row, geo: Row, preview = '') {
  const places = rows(geo.places).filter(
    (p) => typeof p.id === 'string' && typeof p.name === 'string' && p.name,
  );
  const byId = new Map(places.map((p) => [String(p.id), p]));
  if (byId.size !== places.length) throw new Error('地理资料存在重复地点编号');
  const location = String(row(stat.世界).地点 ?? '');
  let current = '';
  for (const part of location.split(/[-－—>＞/／,，、;；\n]+/).reverse()) {
    const token = normalize(part);
    if (!token) continue;
    // 方位后缀可能是正式名称的一部分，只有找不到全称时才剥掉开场路径里的附注。
    const match = (partName: string) =>
      places.filter((p) =>
        [p.name, ...(Array.isArray(p.keywords) ? p.keywords : [])].some(
          (x) => typeof x === 'string' && normalize(x) === partName,
        ),
      );
    const exact = match(token);
    const matches = exact.length ? exact : match(token.replace(/\([^()]*\)$/, ''));
    if (!matches.length) continue;
    if (matches.length === 1) current = String(matches[0].id);
    break;
  }
  const origin = preview || current;
  const routes = rows(geo.edges).flatMap((edge, index) => {
    if (!origin || (edge.from !== origin && edge.to !== origin)) return [];
    const reversed = edge.to === origin;
    const to = String(reversed ? edge.from : edge.to);
    const end = byId.get(to);
    if (!end || to === origin) return [];
    const parts = rows(edge.segments);
    if (reversed) parts.reverse();
    const duration = parts.reduce(
      (sum, p) =>
        sum +
        (typeof p.days === 'number' && Number.isSafeInteger(p.days) && p.days >= 0 ? p.days : NaN),
      0,
    );
    const days = parts.length && Number.isSafeInteger(duration) ? duration : null;
    const transport = parts
      .map((p) => String(p.transport ?? ''))
      .filter(Boolean)
      .join(' → ');
    const chain: string[] = [];
    const seen = new Set<Row>();
    let node: Row | undefined = end;
    while (node && !seen.has(node)) {
      seen.add(node);
      chain.unshift(String(node.name));
      if (!node.parent) break;
      node = byId.get(String(node.parent));
      if (!node) return [];
    }
    if (node?.parent) return [];
    const path = chain.join('-');
    return [{ index, from: origin, to, name: String(end.name), path, transport, days }];
  });
  return {
    current,
    places: places.map((p) => ({
      id: String(p.id),
      name: String(p.name),
      brief: String(row(p.description).brief ?? ''),
    })),
    routes,
  };
}

export function travelPlan(stat: Row, geo: Row, index: number, from: string, to: string): Plan {
  const route = atlas(stat, geo).routes.find(
    (r) => r.index === index && r.from === from && r.to === to,
  );
  if (!route || route.days === null) throw new Error('起点或路线无效，或原卡缺少路程天数');
  if (route.days === 0)
    return {
      text: '前往' + route.path + '，当日抵达',
      operations: [{ op: 'replace', path: '/世界/地点', value: route.path }],
      protectedPaths: ['/世界/时间'],
    };
  const time = clock(row(stat.世界).时间).advance(route.days);
  return {
    text: '前往' + route.path + '，耗时 ' + route.days + ' 天，抵达时间 ' + time,
    operations: [
      { op: 'replace', path: '/世界/时间', value: time },
      { op: 'replace', path: '/世界/地点', value: route.path },
    ],
  };
}
