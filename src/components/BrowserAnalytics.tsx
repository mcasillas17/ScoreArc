'use client';

import { Analytics } from '@vercel/analytics/next';
import { SpeedInsights } from '@vercel/speed-insights/next';
import { campaignUrl, withoutQuery } from '@/lib/telemetry/client';

export default function BrowserAnalytics() {
  return <><Analytics beforeSend={campaignUrl} /><SpeedInsights beforeSend={withoutQuery} /></>;
}
