// Amount in words (docs/03 §11 `amountInWords`): Bangladesh style, in lakh and crore.
//   en: "Taka One Lakh Twenty-Five Thousand and Paisa Fifty Only"
//   bn: "এক লক্ষ পঁচিশ হাজার টাকা পঞ্চাশ পয়সা মাত্র"
// Exact: the amount is read as a decimal string (half-up to paisa), never a float.
import { toMoneyString } from '@nexus/contracts';

const EN_ONES = [
  '',
  'One',
  'Two',
  'Three',
  'Four',
  'Five',
  'Six',
  'Seven',
  'Eight',
  'Nine',
  'Ten',
  'Eleven',
  'Twelve',
  'Thirteen',
  'Fourteen',
  'Fifteen',
  'Sixteen',
  'Seventeen',
  'Eighteen',
  'Nineteen',
];
const EN_TENS = [
  '',
  '',
  'Twenty',
  'Thirty',
  'Forty',
  'Fifty',
  'Sixty',
  'Seventy',
  'Eighty',
  'Ninety',
];

/** 0–99 in Bangla: irregular, so a table. */
const BN_0_99 = [
  'শূন্য',
  'এক',
  'দুই',
  'তিন',
  'চার',
  'পাঁচ',
  'ছয়',
  'সাত',
  'আট',
  'নয়',
  'দশ',
  'এগারো',
  'বারো',
  'তেরো',
  'চৌদ্দ',
  'পনেরো',
  'ষোলো',
  'সতেরো',
  'আঠারো',
  'উনিশ',
  'বিশ',
  'একুশ',
  'বাইশ',
  'তেইশ',
  'চব্বিশ',
  'পঁচিশ',
  'ছাব্বিশ',
  'সাতাশ',
  'আটাশ',
  'ঊনত্রিশ',
  'ত্রিশ',
  'একত্রিশ',
  'বত্রিশ',
  'তেত্রিশ',
  'চৌত্রিশ',
  'পঁয়ত্রিশ',
  'ছত্রিশ',
  'সাঁইত্রিশ',
  'আটত্রিশ',
  'ঊনচল্লিশ',
  'চল্লিশ',
  'একচল্লিশ',
  'বিয়াল্লিশ',
  'তেতাল্লিশ',
  'চুয়াল্লিশ',
  'পঁয়তাল্লিশ',
  'ছেচল্লিশ',
  'সাতচল্লিশ',
  'আটচল্লিশ',
  'ঊনপঞ্চাশ',
  'পঞ্চাশ',
  'একান্ন',
  'বাহান্ন',
  'তিপ্পান্ন',
  'চুয়ান্ন',
  'পঞ্চান্ন',
  'ছাপ্পান্ন',
  'সাতান্ন',
  'আটান্ন',
  'ঊনষাট',
  'ষাট',
  'একষট্টি',
  'বাষট্টি',
  'তেষট্টি',
  'চৌষট্টি',
  'পঁয়ষট্টি',
  'ছেষট্টি',
  'সাতষট্টি',
  'আটষট্টি',
  'ঊনসত্তর',
  'সত্তর',
  'একাত্তর',
  'বাহাত্তর',
  'তিয়াত্তর',
  'চুয়াত্তর',
  'পঁচাত্তর',
  'ছিয়াত্তর',
  'সাতাত্তর',
  'আটাত্তর',
  'ঊনআশি',
  'আশি',
  'একাশি',
  'বিরাশি',
  'তিরাশি',
  'চুরাশি',
  'পঁচাশি',
  'ছিয়াশি',
  'সাতাশি',
  'আটাশি',
  'ঊননব্বই',
  'নব্বই',
  'একানব্বই',
  'বিরানব্বই',
  'তিরানব্বই',
  'চুরানব্বই',
  'পঁচানব্বই',
  'ছিয়ানব্বই',
  'সাতানব্বই',
  'আটানব্বই',
  'নিরানব্বই',
];

function en99(n: number): string {
  if (n < 20) return EN_ONES[n]!;
  const ones = n % 10;
  return ones ? `${EN_TENS[Math.floor(n / 10)]}-${EN_ONES[ones]}` : EN_TENS[Math.floor(n / 10)]!;
}

function en999(n: number): string {
  const hundreds = Math.floor(n / 100);
  const rest = n % 100;
  return [hundreds ? `${EN_ONES[hundreds]} Hundred` : '', rest ? en99(rest) : '']
    .filter(Boolean)
    .join(' ');
}

function bn999(n: number): string {
  const hundreds = Math.floor(n / 100);
  const rest = n % 100;
  return [hundreds ? `${BN_0_99[hundreds]}শত` : '', rest ? BN_0_99[rest]! : '']
    .filter(Boolean)
    .join(' ');
}

/** Whole number → words in lakh/crore groups (crore repeats for larger amounts). */
function integerWords(n: bigint, lang: 'en' | 'bn'): string {
  if (n === 0n) return lang === 'en' ? 'Zero' : BN_0_99[0]!;
  const parts: string[] = [];
  const crore = n / 10_000_000n;
  let rest = Number(n % 10_000_000n);
  if (crore > 0n) parts.push(`${integerWords(crore, lang)} ${lang === 'en' ? 'Crore' : 'কোটি'}`);
  const lakh = Math.floor(rest / 100_000);
  rest %= 100_000;
  const thousand = Math.floor(rest / 1000);
  rest %= 1000;
  const small = lang === 'en' ? (x: number) => en99(x) : (x: number) => BN_0_99[x]!;
  if (lakh) parts.push(`${small(lakh)} ${lang === 'en' ? 'Lakh' : 'লক্ষ'}`);
  if (thousand) parts.push(`${small(thousand)} ${lang === 'en' ? 'Thousand' : 'হাজার'}`);
  if (rest) parts.push(lang === 'en' ? en999(rest) : bn999(rest));
  return parts.join(' ');
}

export function amountInWords(amount: string | number, locale: 'en' | 'bn' = 'en'): string {
  const fixed = toMoneyString(String(amount), 2);
  const negative = fixed.startsWith('-');
  const [whole, paisaText] = (negative ? fixed.slice(1) : fixed).split('.') as [string, string];
  const taka = BigInt(whole);
  const paisa = Number(paisaText);
  if (locale === 'bn') {
    const words = `${integerWords(taka, 'bn')} টাকা${paisa ? ` ${BN_0_99[paisa]} পয়সা` : ''} মাত্র`;
    return negative ? `ঋণাত্মক ${words}` : words;
  }
  const words = `Taka ${integerWords(taka, 'en')}${paisa ? ` and Paisa ${en99(paisa)}` : ''} Only`;
  return negative ? `Minus ${words}` : words;
}
