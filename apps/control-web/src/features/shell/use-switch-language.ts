'use client';
// Switch to the other language: instant on the client, then refresh server components
// (14 §7). Shared by the topbar toggle and the command palette.
import { type Locale, LOCALE_NAMES } from '@nexus/i18n';
import { useI18n } from '@nexus/i18n/react';
import { toast } from '@nexus/ui';
import { useRouter } from 'next/navigation';
import { useTransition } from 'react';

export function useSwitchLanguage() {
  const { locale, setLocale } = useI18n();
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const target: Locale = locale === 'en' ? 'bn' : 'en';
  const targetName = LOCALE_NAMES[target];

  const switchLanguage = async () => {
    const tNext = await setLocale(target);
    startTransition(() => router.refresh());
    toast.success(tNext('shell.language.changed', { language: targetName }));
  };

  return { target, targetName, pending, switchLanguage };
}
