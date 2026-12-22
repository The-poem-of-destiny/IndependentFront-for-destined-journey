/** 原卡旅行按公历推进日期。setUTCFullYear 同时支持一、两位数的纪元年份。 */
export function cardDay(year: number, month: number, day: number) {
  const result = new Date(0);
  result.setUTCFullYear(year, month - 1, day);
  return result;
}

/** 生日日程按年重复，未指定年份时允许闰日；具体年份只在确有该日时显示。 */
export function cardMonthLength(month: number, year = 2000) {
  return cardDay(year, month + 1, 0).getUTCDate();
}
