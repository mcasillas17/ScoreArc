'use client';

import { useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { useTranslations } from '@/i18n/I18nProvider';

/** The schedule is partial, and the page is server-rendered: refreshing re-asks the provider. */
export default function ScheduleUnavailableNotice() {
  const t = useTranslations();
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  return (
    <div className="tp-notice-bar">
      <p role="status">{t('performance.scheduleUnavailable')}</p>
      <button
        type="button"
        className="tp-retry"
        data-ux-action="page-retry"
        disabled={pending}
        aria-busy={pending}
        onClick={() => startTransition(() => router.refresh())}
      >
        {t('common.retry')}
      </button>
    </div>
  );
}
