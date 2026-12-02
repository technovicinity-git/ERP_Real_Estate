'use client';
// EN ⇄ বাংলা switch. The text switches instantly on the client; router.refresh() then
// re-renders server components in the new language without a full page reload (14 §7).
import { type Locale, LOCALE_NAMES } from '@nexus/i18n';
import { useI18n } from '@nexus/i18n/react';
import { LanguageIcon } from '@nexus/icons';
import { Button, toast } from '@nexus/ui';
import { useRouter } from 'next/navigation';
import { useTransition } from 'react';

export function LanguageToggle() {
  const { locale, t, setLocale } = useI18n();
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const target: Locale = locale === 'en' ? 'bn' : 'en';
  const targetName = LOCALE_NAMES[target];

  const switchLanguage = async () => {
    const tNext = await setLocale(target);
    startTransition(() => router.refresh());
    toast.success(tNext('shell.language.changed', { language: targetName }));
  };

  return (
    <Button
      variant="outline"
      size="sm"
      onClick={() => void switchLanguage()}
      disabled={pending}
      // The visible label is the target language's own name; the accessible name says what
      // the button does and contains the visible text (WCAG 2.5.3 label-in-name).
      aria-label={t('shell.language.switchTo', { language: targetName })}
    >
      <LanguageIcon size={16} />
      <span lang={target}>{targetName}</span>
    </Button>
  );
}
