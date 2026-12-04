import { useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';

import { validateCredentials } from '@/services/nextcloud/caldav';
import { HttpError } from '@/services/shared/errors';
import { useIsOnline } from '@/services/shared/network';
import type { Account } from '@/types';

export type AccountAuthStatus = 'checking' | 'valid' | 'lost' | 'unknown';

/**
 * Probes the account credentials and classifies the outcome. Beyond the
 * initial probe, revalidation happens on two transitions — never on a timer:
 * - the app returns to the foreground (covers revocation done outside the
 *   app while it was backgrounded),
 * - connectivity recovers (a probe that failed offline as 'unknown' gets a
 *   definitive answer).
 * Re-probes keep the previous status until they complete, so the banner
 * never flickers.
 */
export function useAccountAuthStatus(account: Account | undefined): AccountAuthStatus {
  const [status, setStatus] = useState<AccountAuthStatus>('checking');
  const baseUrl = account?.baseUrl;
  const username = account?.username;
  const appPassword = account?.appPassword;

  const [probeGeneration, setProbeGeneration] = useState(0);
  const online = useIsOnline();

  useEffect(() => {
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') setProbeGeneration((g) => g + 1);
    });
    return () => sub.remove();
  }, []);

  const wasOnline = useRef(online);
  useEffect(() => {
    if (online && !wasOnline.current) setProbeGeneration((g) => g + 1);
    wasOnline.current = online;
  }, [online]);

  useEffect(() => {
    if (!baseUrl || !username || !appPassword) return;
    let cancelled = false;

    validateCredentials({ baseUrl, username, appPassword })
      .then(() => { if (!cancelled) setStatus('valid'); })
      .catch((error: unknown) => {
        if (cancelled) return;
        const httpStatus = error instanceof HttpError ? error.status : undefined;
        setStatus(httpStatus === 401 || httpStatus === 403 ? 'lost' : 'unknown');
      });

    return () => { cancelled = true; };
  }, [baseUrl, username, appPassword, probeGeneration]);

  return status;
}
