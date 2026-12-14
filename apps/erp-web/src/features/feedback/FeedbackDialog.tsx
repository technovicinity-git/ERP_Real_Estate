'use client';
// Send feedback (P9-13, 14 §14): from the account menu. A problem, an idea or a question, the
// screen it is about (sent automatically) and, if the user wants, a screenshot — taken with the
// browser's own screen sharing (the dialog steps aside while it is taken) or picked as a file.
// The draft survives closing the dialog until it is sent. It stays on the client's server; the
// agent forwards it to vendor support.
import { isApiError, useSendFeedback } from '@nexus/api-client';
import { FEEDBACK_KINDS, type FeedbackKind } from '@nexus/contracts';
import type { MessageKey } from '@nexus/i18n';
import { useI18n } from '@nexus/i18n/react';
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  FormField,
  InlineAlert,
  NativeSelect,
  Textarea,
  toast,
} from '@nexus/ui';
import { usePathname } from 'next/navigation';
import { useRef, useState } from 'react';

import { adminErrorMessage } from '../admin/common';
import {
  canCaptureScreen,
  captureScreen,
  readImageFile,
  type Screenshot,
  ScreenshotError,
} from './screenshot';

const KIND_KEYS: Record<FeedbackKind, MessageKey> = {
  problem: 'feedback.kind.problem',
  idea: 'feedback.kind.idea',
  question: 'feedback.kind.question',
};
const SHOT_ERRORS: Record<ScreenshotError['reason'], MessageKey | null> = {
  unsupported: 'feedback.shot.unsupported',
  cancelled: null,
  unreadable: 'feedback.shot.unreadable',
  tooLarge: 'feedback.shot.tooLarge',
};
const PAGE = /^\/[\w\-./[\]]*$/;

interface Draft {
  kind: FeedbackKind;
  message: string;
  screenshot: Screenshot | null;
}
const EMPTY: Draft = { kind: 'problem', message: '', screenshot: null };

export function FeedbackDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { t } = useI18n();
  const pathname = usePathname();
  const send = useSendFeedback();
  const [draft, setDraft] = useState<Draft>(EMPTY);
  const [messageError, setMessageError] = useState<string | null>(null);
  const [shotError, setShotError] = useState<string | null>(null);
  const [capturing, setCapturing] = useState(false);
  const messageRef = useRef<HTMLTextAreaElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const page = PAGE.test(pathname) && pathname.length <= 300 ? pathname : '/';

  const takeShot = async (how: () => Promise<Screenshot>) => {
    setShotError(null);
    try {
      const screenshot = await how();
      setDraft((d) => ({ ...d, screenshot }));
    } catch (error) {
      const key = error instanceof ScreenshotError ? SHOT_ERRORS[error.reason] : null;
      if (key) setShotError(t(key));
    }
  };

  const capture = async () => {
    // Step aside so the picture shows the screen, not this dialog.
    setCapturing(true);
    onOpenChange(false);
    await new Promise((r) => setTimeout(r, 250));
    await takeShot(captureScreen);
    setCapturing(false);
    onOpenChange(true);
  };

  const submit = () => {
    const message = draft.message.trim();
    if (message.length < 3) {
      setMessageError(t('feedback.messageShort'));
      messageRef.current?.focus();
      return;
    }
    setMessageError(null);
    send.mutate(
      {
        kind: draft.kind,
        message,
        page,
        ...(draft.screenshot
          ? { screenshot: { mime: draft.screenshot.mime, data: draft.screenshot.data } }
          : {}),
      },
      {
        onSuccess: () => {
          toast.success(t('feedback.sent'));
          setDraft(EMPTY);
          onOpenChange(false);
        },
      },
    );
  };

  const sendError =
    send.error && !(isApiError(send.error) && send.error.code === 'VALIDATION_FAILED')
      ? adminErrorMessage(send.error, t)
      : send.error
        ? t('feedback.invalid')
        : null;

  return (
    <Dialog open={open && !capturing} onOpenChange={onOpenChange}>
      <DialogContent closeLabel={t('shell.nav.close')} className="max-w-lg">
        <DialogHeader>
          <DialogTitle>{t('feedback.title')}</DialogTitle>
          <DialogDescription>{t('feedback.description')}</DialogDescription>
        </DialogHeader>
        <form
          noValidate
          className="flex flex-col gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            submit();
          }}
        >
          {sendError ? <InlineAlert tone="danger">{sendError}</InlineAlert> : null}
          <FormField label={t('feedback.kind.label')}>
            {(control) => (
              <NativeSelect
                {...control}
                value={draft.kind}
                onChange={(e) => setDraft((d) => ({ ...d, kind: e.target.value as FeedbackKind }))}
              >
                {FEEDBACK_KINDS.map((k) => (
                  <option key={k} value={k}>
                    {t(KIND_KEYS[k])}
                  </option>
                ))}
              </NativeSelect>
            )}
          </FormField>
          <FormField
            label={t('feedback.message')}
            hint={t('feedback.messageHint')}
            {...(messageError ? { error: messageError } : {})}
          >
            {(control) => (
              <Textarea
                {...control}
                ref={messageRef}
                rows={5}
                maxLength={4000}
                value={draft.message}
                onChange={(e) => setDraft((d) => ({ ...d, message: e.target.value }))}
              />
            )}
          </FormField>
          <fieldset className="flex flex-col gap-2">
            <legend className="mb-1.5 text-sm font-medium">{t('feedback.shot.label')}</legend>
            {draft.screenshot ? (
              <div className="flex flex-col gap-2">
                {/* A data: URL made in this browser; next/image adds nothing here. */}
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={draft.screenshot.preview}
                  alt={t('feedback.shot.preview')}
                  className="max-h-40 w-full rounded-md border object-contain"
                />
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="self-start"
                  onClick={() => setDraft((d) => ({ ...d, screenshot: null }))}
                >
                  {t('feedback.shot.remove')}
                </Button>
              </div>
            ) : (
              <div className="flex flex-wrap gap-2">
                {canCaptureScreen() ? (
                  <Button type="button" variant="outline" size="sm" onClick={() => void capture()}>
                    {t('feedback.shot.capture')}
                  </Button>
                ) : null}
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => fileRef.current?.click()}
                >
                  {t('feedback.shot.file')}
                </Button>
                <input
                  ref={fileRef}
                  type="file"
                  accept="image/*"
                  className="sr-only"
                  tabIndex={-1}
                  aria-label={t('feedback.shot.file')}
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    e.target.value = '';
                    if (file) void takeShot(() => readImageFile(file));
                  }}
                />
              </div>
            )}
            {shotError ? (
              <p role="alert" className="text-xs font-medium text-danger">
                {shotError}
              </p>
            ) : null}
          </fieldset>
          <p className="text-xs text-muted-foreground">{t('feedback.privacy')}</p>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              {t('feedback.cancel')}
            </Button>
            <Button type="submit" disabled={send.isPending}>
              {send.isPending ? t('feedback.sending') : t('feedback.send')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
