import { z } from 'zod';
import { safeKey } from './actions/shared';

const name = z.string().refine(safeKey);
const intent = z.strictObject({ item: name, recipient: name, quantity: z.number().positive() });
export type GiftIntent = z.infer<typeof intent>;

/** 赠礼只负责填入可编辑的行动。人物、库存和赠礼结果由原卡叙事处理。 */
export function giftInput(gift: GiftIntent): string | undefined {
  if (!intent.safeParse(gift).success) return;
  return `我将「${gift.item}」× ${gift.quantity} 递给${gift.recipient}，看看对方是否愿意收下。`;
}
