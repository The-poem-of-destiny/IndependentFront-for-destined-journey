import { row } from '@engine/turn/actions/shared';
import type { FloorData } from '@engine/turn/floor-store';
import type { NovelPage } from './novel-pages';
import type { TurnChatBinding } from './turn-chat';
import {
  arrivalInContext,
  sceneForBackground,
  sceneryForLocation,
  sceneryOnDeparture,
} from './novel-scenery';

type History = TurnChatBinding['history'];

/** 只消费读到的提示，回看时由前往后重建相对地点。新场景无法匹配时交还旁白和存档。 */
export function readBackground(
  pages: readonly NovelPage[],
  index: number,
  origin: string,
  hero: string,
  preferSnapshot = false,
) {
  let picked: ReturnType<typeof sceneForBackground>;
  let region = sceneryOnDeparture(origin);
  const remember = (location: string) => {
    region = sceneryOnDeparture(location) ?? region;
  };
  let next = 0;
  for (let i = 0; i <= index; i++) {
    const page = pages[i];
    if (!page?.background || page.line === pages[i - 1]?.line) continue;
    const candidate = sceneForBackground(page.background, picked?.location ?? origin);
    // 无效标签等同漏标。保留最近的有效地点，让本段也参与后续的到达判断。
    if (!candidate) continue;
    // 本楼可能先抵达新城，再用一个通用标签进店。离店时不能退回出发城市。
    if (next < i) readArrival(pages, i - 1, hero, picked?.location ?? origin, next, remember);
    remember(candidate.location);
    picked = candidate;
    next = i + 1;
    while (next <= index && pages[next]?.line === page.line) next++;
    // 通用图也可能配在「抵达白港」这一行。保留当行标签，只为后续离开建筑记住新城。
    if (next <= index) readArrival(pages, next - 1, hero, candidate.location, i, remember);
  }
  // 同一行的分页共用提示。后面漏标的段落只在读到明确抵达时改选，不接受对白或计划。
  if (!picked && preferSnapshot) return;
  if (next <= index) {
    const location = readArrival(pages, index, hero, picked?.location ?? origin, next, remember);
    if (location && location !== picked?.location) {
      const scenery = location === '途中' ? (region ?? 'neutral') : sceneryForLocation(location);
      return { location, scenery };
    }
  }
  return picked;
}

/** 结算快照只在读完对应楼层后可用。草稿可能是重抽，父楼不一定是最后一条消息。 */
export function readingAnchor(
  history: History,
  id: string,
  settled: boolean,
  firstUnread?: number,
) {
  const index = history.findIndex((row) => row.id === id);
  if (index < 0) return;
  const unread = firstUnread !== undefined && firstUnread <= index;
  const limit = unread ? firstUnread : index;
  const row = history[limit];
  if (!row) return;
  if (row.parentId === null || (!unread && (settled || row.kind !== 'story'))) return row;
  return history[limit - 1]?.id === row.parentId ? history[limit - 1] : undefined;
}

// 旁白有时已离开，但本楼只推进了时间。若连同值写入也没有，末页无需切回继承的旧地点。
export function inheritedLocation(data: FloorData | undefined) {
  if (!data) return false;
  const changes = data.runtime?.changes;
  const isPlace = (path: unknown) => typeof path === 'string' && /^\/?世界(?:\/地点)?$/u.test(path);
  return (
    Array.isArray(changes) &&
    Array.isArray(data.operations) &&
    !changes.some((change) => isPlace(row(change).path)) &&
    !data.operations.some(
      (op) => isPlace(row(op).path) || isPlace(row(op).to) || isPlace(row(op).from),
    )
  );
}

// 地名本身不触发转场。优先接纳玩家已经完成的位移，排除转述、计划、否定和 NPC 动作。
const movement =
  /(走进|走入|踏进|踏入|迈进|跨进|步入|拐进|进入|回到|来到|抵达|到达|走到|踏上|踩上|走上|登上|钻进|住进|站在|走出|离开|迈出)了?(.{1,36})$/u;
const adverbs =
  /^(?:已经|终于|径直|直接|重新|缓缓|慢慢|随后|转身|快步|大步|迈步|左转|右转|推门|刚|便|也|才|又|再|就|一同|一起|顺利)*$/;
const quoted = /「[^」]*(?:」|$)|『[^』]*(?:』|$)|“[^”]*(?:”|$)|"[^"]*(?:"|$)|《[^》]*(?:》|$)/gu;
const indirect =
  /如果|假如|要是|想象|回忆|打算|准备|计划|决定|看见|看到|听说|指着|吩咐|提议|提醒|建议|地图|委托|写着|写道|说道|打听|介绍|交谈|提起|询问|俯瞰|望见|望着|望向|看着|想起|远眺|遥望/;
const distant = /曾经|记忆|远处|远方|远远|仿佛|似乎|将会/;
const sameActor = /^(?:将|把|抬头|低头|顺势|随即|接着|紧接着|随后|避开)/;
const ambient = /^(?:时针|分针|窗外|门外|[^的，。]{0,4}的?(?:阳光|日光|冬阳|月光|晨光|灯光))/u;

function subjectOf(text: string, hero: string) {
  return hero && text.startsWith(hero) ? hero : /^(?:你们|我们|我|你|两人|一行人)/.exec(text)?.[0];
}

// 略去位移动作时只认近景。推开公会大门既可能进也可能出，须再读到大厅内部才能确认。
function surroundings(clause: string, nearGuild: boolean, previous: string, context: string) {
  if (indirect.test(clause) || distant.test(clause)) return;
  // 报价提到「单间」仍在前台。出现房间内家具的近景才切到客房。
  if (
    /^(?:房间|客房|屋子)(?:不大|很小|狭小|很窄|很宽敞|里|内)$/.test(previous) &&
    /^(?:一张|两张|靠墙|窗下|墙边|角落).{0,12}(?:床|床铺|床头柜)/.test(clause) &&
    sceneryForLocation(context) === 'inn-keys'
  )
    return '房间';
  if (/^(?:过了|走过了?|穿过了?)(?:这座|那座)?(?:石拱|石)?桥$/.test(previous)) {
    const street = /^(?:对岸)?桥头(?:是|有)(?:一条)?(?:狭窄的)?(窄街|石板街|小巷|商业街)$/.exec(
      clause,
    );
    if (street) return street[1];
  }
  const hall = /((?:艾瑟嘉德|帝都|河港区?)?(?:冒险者)?(?:公会(?:分驻所)?|分驻所)的?大厅)/.exec(
    clause,
  );
  if (
    hall &&
    hall.index <= 10 &&
    /^(?:[里内]?(?:宽敞|挑高|灯火|人声|暖意|一片|正是)|比.{1,8}(?:安静|吵嚷|热闹))/u.test(
      clause.slice(hall.index + hall[0].length),
    )
  ) {
    return hall[1].replace('的大厅', '大厅');
  }
  if (nearGuild && /^(?:挑高的)?大厅(?:里|内|呈|面积|中央|两侧|正中)/.test(clause))
    return '公会大厅';
  const shore = /(堤岸|河岸|河堤|岸堤)(?:沿着|顺着|向|在脚下).{0,10}(?:延伸|铺开|蜿蜒)/u.exec(
    clause,
  );
  if (shore) return shore[1];
  // 单独比较两座水闸还不算抵达。相邻分句已经写到闸墩上的水痕或运转的闸板才采信。
  const sluice = /^(旧水闸|水闸|石闸|水文闸)/.exec(previous);
  if (
    sluice &&
    !indirect.test(previous) &&
    !distant.test(previous) &&
    /^.{0,12}(?:闸墩上(?:留|刻|长|附)|闸板正)/u.test(clause)
  )
    return sluice[1];
  const pier = /^(?:沿河|沿岸|岸边)(?:修|建|架|排列).{0,16}(栈桥|码头)$/u.exec(clause);
  if (pier) return pier[1];
}

function arrival(clause: string, hero: string, origin: string) {
  const subject = subjectOf(clause, hero);
  const action = clause.slice(subject?.length ?? 0);
  if (
    subject &&
    /^(?:沿着|顺着)(?:堤路|堤道|河堤|河岸)(?:往|向|朝)?[东西南北前]?(?:走|行)(?:去|着)?$/.test(
      action,
    )
  )
    return '河堤';
  if (subject && /^(?:跟着|随后|也|跟着也)?(?:走|踏|登)?上了桥(?:面)?$/.test(action)) return '桥面';
  const walking =
    /^(?:沿着|顺着).{0,16}(堤道|河堤|堤岸|河岸|江岸|林道|石板街|驿道)(?:往|向|朝)?[东西南北前]?(?:走|行)了[一二三四五六七八九十百千万余来几\d]+(?:步|米|里)$/u.exec(
      action,
    );
  if (walking && !indirect.test(action)) return walking[1];
  if (/^沿着.{1,24}(?:穿过|走过)了?.{0,10}(?:街|巷|路|桥|城门)$/u.test(clause)) return '途中';
  const match = movement.exec(clause);
  if (!match) return;
  const prefix = clause.slice(0, match.index).trim();
  const lead = prefix
    .slice(subject?.length ?? 0)
    .replace(/^(?:顺着|沿着)(?:石阶|台阶|阶梯|石梯)$/, '')
    .replace(/推开了?[^没未不别要想将待若如门]{0,14}门$/u, '');
  if (!adverbs.test(lead)) return;
  const verb = match[1];
  const target = match[2]
    .replace(/(?:上)?站稳(?:脚步)?$/, '')
    .replace(/^(?:坐落在|干燥|温暖).{0,16}的/u, '')
    .replace(/(拱桥)[东西南北]侧的?(?:人行)?(?:石道|步道)$/, '$1')
    .replace(/^门外.{0,14}的(?:[青灰黑白褐]+色?)?(石板路|石板街)$/u, '$1');
  if (
    indirect.test(target) ||
    /之前|以后|之后|的话|任务|路线|方向|附近的|订单|告示(?!牌前)|通知|前往|通往|再去|再到|前去/.test(
      target,
    )
  )
    return;
  if (/走出|离开|迈出/.test(verb)) {
    if (
      sceneryForLocation(target) !== 'neutral' ||
      /(?:大厅|大门|门廊|学院|旅馆|酒馆|食铺)$/.test(target)
    )
      return '途中';
    return;
  }
  // 只展示已读的短地点名。前往水闸的路上和水闸本身是两个位置。
  if (/(?:卧室|荒野)$/u.test(target)) return target;
  const destination = arrivalInContext(target, origin);
  if (sceneryForLocation(destination) !== 'neutral') return destination;
}

/** 只拼回已读的旁白，保留跨页、跨段引号。未完的分句不能把「走进公会 / 旁的客栈」判成公会。 */
export function readArrival(
  pages: readonly NovelPage[],
  index: number,
  hero: string,
  origin = '',
  start = 0,
  onArrival?: (location: string) => void,
) {
  let text = '';
  for (let i = start; i <= index; i++) {
    const page = pages[i];
    if (!page || page.rich || page.speaker) continue;
    if (page.line !== pages[i - 1]?.line) text += '\n';
    text += page.text;
  }
  const clauses = text.replace(quoted, '。').split(/([，。！？、；：,!?;:\n])/u);
  let place: string | undefined;
  let context = origin;
  // split 保留标点，两个数组元素为一个分句。近景和省略主语最多参考前八个分句。
  const nearby = 8 * 2;
  let threshold = -Infinity,
    lastHero = -Infinity;
  let continuation = false,
    player = false,
    reported = false;
  for (let j = 0; j < clauses.length - 1; j += 2) {
    const clause = clauses[j].trim();
    const explicit = !!subjectOf(clause, hero);
    const thirdPerson = j - lastHero <= nearby && /^[他她](?!们)/.test(clause);
    // 「伙计招手，转身进门」的省略主语仍是伙计，「你打算…，随后进门」仍是计划。
    if (!continuation) reported = false;
    let reached: string | undefined;
    if (!reported) {
      const near = surroundings(
        clause,
        j - threshold <= nearby,
        clauses[j - 2]?.trim() ?? '',
        context,
      );
      if (near) reached = arrivalInContext(near, context);
      else if (!continuation || player || explicit || thirdPerson)
        reached = arrival(thirdPerson ? clause.slice(1) : clause, hero, context);
    }
    if (
      !reported &&
      !indirect.test(clause) &&
      /(?:推开|来到|抵达|站在).{0,14}(?:公会|分驻所)(?:.{0,14}门[前口外]?)?$/u.test(clause)
    )
      threshold = j;
    if (reached) {
      if (!context.endsWith(reached)) context = reached;
      place = context;
      if (reached !== '途中') onArrival?.(context);
    }
    if (reached === '途中' || (reached && !/公会|分驻所/.test(reached))) threshold = -Infinity;
    // 换成他人行动后，下一句的「他／她」不再默认指向更早出现的主角。
    const follows: boolean = continuation && player && sameActor.test(clause);
    if (
      indirect.test(clause) ||
      (clause && !explicit && !thirdPerson && !reached && !follows && !ambient.test(clause))
    )
      lastHero = -Infinity;
    else if (!reported && hero && clause.startsWith(hero)) lastHero = j;
    reported ||= indirect.test(clause);
    player =
      explicit ||
      thirdPerson ||
      !!reached ||
      ((!continuation || player) &&
        /^(?:穿过|沿着|推开|迈步|走过|走出|迈出|赶回|快步赶回)/.test(clause)) ||
      follows;
    continuation = /[，、,：:]/.test(clauses[j + 1]);
  }
  return place;
}
