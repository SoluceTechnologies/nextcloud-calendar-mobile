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

  // Which credential tuple the confirmed 'lost' belongs to — a network
  // failure is not an authentication verdict and must not erase it (the
  // reconnect form would unmount mid-entry, taking the user's draft), but
  // the preservation must not leak across an account switch or a replaced
  // password either.
  const lostKeyRef = useRef<string | null>(null);

  useEffect(() => {
    if (!baseUrl || !username || !appPassword) return;
    let cancelled = false;
    const tupleKey = `${baseUrl}\n${username}\n${appPassword}`;

    validateCredentials({ baseUrl, username, appPassword })
      .then(() => {
        if (cancelled) return;
        lostKeyRef.current = null;
        setStatus('valid');
      })
      .catch((error: unknown) => {
        if (cancelled) return;
        const httpStatus = error instanceof HttpError ? error.status : undefined;
        if (httpStatus === 401 || httpStatus === 403) {
          lostKeyRef.current = tupleKey;
          setStatus('lost');
          return;
        }
        if (lostKeyRef.current === tupleKey) return; // keep confirmed loss
        setStatus('unknown');
      });

    return () => { cancelled = true; };
  }, [baseUrl, username, appPassword, probeGeneration]);

  return status;
}
