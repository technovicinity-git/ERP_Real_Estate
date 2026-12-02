// Server-side: the language for this request (cookie → Accept-Language → en).
import { type Locale, LOCALE_COOKIE, negotiateLocale } from '@nexus/i18n';
import { cookies, headers } from 'next/headers';

export async function getRequestLocale(): Promise<Locale> {
  const [cookieStore, headerList] = await Promise.all([cookies(), headers()]);
  return negotiateLocale({
    cookie: cookieStore.get(LOCALE_COOKIE)?.value,
    acceptLanguage: headerList.get('accept-language'),
  });
}
