/** 对齐 Prime 助手 3.24.1 的 managed_values.body_pool。默认词和比例由私有内容包提供。 */
export const poolGroups = [
  { key: 'female_build', name: '女性体格' },
  { key: 'female_bust', name: '女性胸型' },
  { key: 'male_build', name: '男性体格' },
] as const;
export type BodyPool = Record<(typeof poolGroups)[number]['key'], Record<string, number>>;

export function isBodyPool(value: unknown): value is BodyPool {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  return poolGroups.every(({ key }) => {
    const weights = (value as BodyPool)[key];
    if (!weights || typeof weights !== 'object' || Array.isArray(weights)) return false;
    const entries = Object.entries(weights);
    return (
      entries.length <= 64 &&
      entries.every(
        ([label, n]) =>
          /^[\p{L}\p{N}]{1,24}$/u.test(label) &&
          !['constructor', 'prototype'].includes(label) &&
          Number.isInteger(n) &&
          n >= 0 &&
          n <= 10,
      ) &&
      entries.some(([, n]) => n > 0)
    );
  });
}

/** 每个槽位抽三个候选，允许重复。随机数由本轮种子提供。 */
export function drawBodyPool(pool: BodyPool, female: boolean, random: () => number) {
  const choose = (weights: Record<string, number>) => {
    let draw = random() * Object.values(weights).reduce((total, n) => total + n, 0);
    for (const [label, weight] of Object.entries(weights)) {
      draw -= weight;
      if (draw < 0) return label;
    }
    throw new Error('体型池权重无效');
  };
  const choices = Array.from({ length: 3 }, () =>
    female ? choose(pool.female_build) + '·' + choose(pool.female_bust) : choose(pool.male_build),
  );
  return '[' + choices.join(', ') + ']';
}
