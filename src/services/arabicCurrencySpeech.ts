const ONES_FEM: Record<number, string> = {
  1: 'واحدة',
  2: 'اثنتان',
  3: 'ثلاثة',
  4: 'أربعة',
  5: 'خمسة',
  6: 'ستة',
  7: 'سبعة',
  8: 'ثمانية',
  9: 'تسعة',
  10: 'عشرة',
};

const ONES_MASC: Record<number, string> = {
  1: 'واحد',
  2: 'اثنان',
  3: 'ثلاثة',
  4: 'أربعة',
  5: 'خمسة',
  6: 'ستة',
  7: 'سبعة',
  8: 'ثمانية',
  9: 'تسعة',
};

const TEENS_MASC: Record<number, string> = {
  11: 'أحد عشر',
  12: 'اثنا عشر',
  13: 'ثلاثة عشر',
  14: 'أربعة عشر',
  15: 'خمسة عشر',
  16: 'ستة عشر',
  17: 'سبعة عشر',
  18: 'ثمانية عشر',
  19: 'تسعة عشر',
};

const TENS: Record<number, string> = {
  20: 'عشرون',
  30: 'ثلاثون',
  40: 'أربعون',
  50: 'خمسون',
  60: 'ستون',
  70: 'سبعون',
  80: 'ثمانون',
  90: 'تسعون',
};

const HUNDREDS: Record<number, string> = {
  100: 'مائة',
  200: 'مائتان',
  300: 'ثلاثمائة',
  400: 'أربعمائة',
  500: 'خمسمائة',
  600: 'ستمائة',
  700: 'سبعمائة',
  800: 'ثمانمائة',
  900: 'تسعمائة',
};

function numberUnder1000(n: number): string {
  if (n === 0) return '';
  if (n <= 10) return ONES_FEM[n] ?? String(n);
  if (n >= 11 && n <= 19) return TEENS_MASC[n] ?? String(n);
  if (n < 100) {
    const t = Math.floor(n / 10) * 10;
    const o = n % 10;
    if (o === 0) return TENS[t] ?? String(n);
    return `${ONES_MASC[o] ?? o} و${TENS[t] ?? t}`;
  }
  const h = Math.floor(n / 100) * 100;
  const rem = n % 100;
  if (rem === 0) return h === 200 ? 'مائتا' : (HUNDREDS[h] ?? String(n));
  return `${HUNDREDS[h] ?? h} و${numberUnder1000(rem)}`;
}

/**
 * Formats an Egyptian Pound amount into clean, grammatically accurate
 * Egyptian Arabic text without heavy diacritics for legible UI and fluent TTS.
 */
export function formatEgyptianCurrencySpeech(amount: number): string {
  const n = Math.max(0, Math.round(amount));
  if (n === 0) return 'صفر جنيه مصري';
  if (n === 1) return 'جنيه مصري واحد';
  if (n === 2) return 'جنيهان مصريان';

  const rem100 = n % 100;
  const unit = rem100 >= 3 && rem100 <= 10 ? 'جنيهات مصرية' : 'جنيه مصري';

  if (n < 1000) {
    return `${numberUnder1000(n)} ${unit}`;
  }

  const thousands = Math.floor(n / 1000);
  const rem = n % 1000;
  const thousandPrefix =
    thousands === 1
      ? 'ألف'
      : thousands === 2
        ? rem === 0
          ? 'ألفا'
          : 'ألفان'
        : thousands >= 3 && thousands <= 10
          ? `${ONES_FEM[thousands]} آلاف`
          : `${numberUnder1000(thousands)} ألف`;

  if (rem === 0) {
    return `${thousandPrefix} جنيه مصري`;
  }
  return `${thousandPrefix} و${numberUnder1000(rem)} ${unit}`;
}

export function formatMultiNoteSummarySpeech(notes: { value: number }[]): string {
  if (!notes.length) return 'لم يتم التعرف على أي عملة.';
  if (notes.length === 1) {
    return formatEgyptianCurrencySpeech(notes[0]!.value);
  }
  const total = notes.reduce((sum, item) => sum + item.value, 0);
  const countText = notes.length === 2 ? 'ورقتين' : `${notes.length} ورقات`;
  const listText = notes.map((item) => formatEgyptianCurrencySpeech(item.value)).join('، و');
  return `تم التعرف على ${countText}: ${listText}. الإجمالي: ${formatEgyptianCurrencySpeech(total)}.`;
}
