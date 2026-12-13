'use client';
// EN ⇄ বাংলা switch. The text switches instantly on the client; router.refresh() then
// re-renders server components in the new language without a full page reload (14 §7).
import { useI18n } from '@nexus/i18n/react';
import { LanguageIcon } from '@nexus/icons';
import { Button } from '@nexus/ui';

import { useSwitchLanguage } from './use-switch-language';

export function LanguageToggle() {
  const { t } = useI18n();
  const { target, targetName, pending, switchLanguage } = useSwitchLanguage();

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
