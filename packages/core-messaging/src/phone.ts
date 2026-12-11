// Phone numbers for SMS gateways (P1-10). People type `01712-345678`, `+880 1712 345678` or
// `8801712345678`; gateways each want one shape. Numbers are kept as digits with the country code
// and printed in the provider's format.

export const PHONE_FORMATS = ['e164', 'intl', 'local'] as const;
/** `e164` +8801712345678 · `intl` 8801712345678 · `local` 01712345678 (home country only). */
export type PhoneFormat = (typeof PHONE_FORMATS)[number];

export class InvalidPhoneError extends Error {
  constructor(readonly input: string) {
    super(`Not a phone number: ${input}`);
    this.name = 'InvalidPhoneError';
  }
}

/** Digits with the country code (`8801712345678`); a leading 0 means the home country. */
export function normalisePhone(input: string, countryCode = '880'): string {
  const raw = input.trim().replace(/[\s\-().]/g, '');
  let digits: string;
  if (raw.startsWith('+')) digits = raw.slice(1);
  else if (raw.startsWith('00')) digits = raw.slice(2);
  else if (raw.startsWith('0')) digits = countryCode + raw.slice(1);
  else if (raw.startsWith(countryCode)) digits = raw;
  else digits = countryCode + raw;
  if (!/^\d{8,15}$/.test(digits)) throw new InvalidPhoneError(input);
  return digits;
}

export function formatPhone(digits: string, format: PhoneFormat, countryCode = '880'): string {
  switch (format) {
    case 'e164':
      return `+${digits}`;
    case 'intl':
      return digits;
    case 'local':
      return digits.startsWith(countryCode) ? `0${digits.slice(countryCode.length)}` : `+${digits}`;
  }
}

/** GSM 03.38 basic set (plus the extension characters, which count double). */
const GSM_BASIC =
  '@£$¥èéùìòÇ\nØø\rÅåΔ_ΦΓΛΩΠΨΣΘΞÆæßÉ !"#¤%&\'()*+,-./0123456789:;<=>?¡ABCDEFGHIJKLMNOPQRSTUVWXYZÄÖÑÜ§¿abcdefghijklmnopqrstuvwxyzäöñüà';
const GSM_EXTENDED = '^{}\\[~]|€';

export interface SmsSize {
  /** `gsm` = 160/153 characters per part; `unicode` (Bangla…) = 70/67. */
  encoding: 'gsm' | 'unicode';
  characters: number;
  parts: number;
}

export function smsSize(text: string): SmsSize {
  let gsmLength = 0;
  let gsm = true;
  for (const ch of text) {
    if (GSM_BASIC.includes(ch)) gsmLength += 1;
    else if (GSM_EXTENDED.includes(ch)) gsmLength += 2;
    else {
      gsm = false;
      break;
    }
  }
  if (gsm) {
    return {
      encoding: 'gsm',
      characters: gsmLength,
      parts: gsmLength <= 160 ? 1 : Math.ceil(gsmLength / 153),
    };
  }
  // UCS-2 counts UTF-16 code units.
  const units = text.length;
  return { encoding: 'unicode', characters: units, parts: units <= 70 ? 1 : Math.ceil(units / 67) };
}
