/** Review hint only. A quoted amount could describe a price or an earlier transaction. */
export function refundAmountConflict(message: string, refunds: readonly { amount: number }[]) {
  if (refunds.length !== 1 || !/\brefund(?:s|ed|ing)?\b/i.test(message)) return;
  const amounts = /(?:\bAUD\s*\$?|\bA?\$|\$)\s*(\d+(?:,\d+)*(?:\.\d{1,2})?)(?!\d|[.,]\d)|\b(\d+(?:,\d+)*(?:\.\d{1,2})?)\s*(?:AUD|dollars?)\b(?!\s+cents?\b)/gi;
  for (const match of message.matchAll(amounts)) {
    const raw = match[1] ?? match[2];
    if (!/^(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d{1,2})?$/.test(raw)) continue;
    const [whole, fraction = ''] = raw.replaceAll(',', '').split('.');
    const mentioned = Number(whole) * 100 + Number(fraction.padEnd(2, '0'));
    if (Number.isSafeInteger(mentioned) && mentioned !== refunds[0].amount)
      return { mentionedCents: mentioned, committedCents: refunds[0].amount };
  }
}
