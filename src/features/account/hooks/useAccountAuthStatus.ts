import { useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';

import { validateCredentials } from '@/services/nextcloud/caldav';
import { hostKeyFromUrl } from '@/services/shared/certPins';
import { useClientCertAlias } from '@/services/shared/clientCerts';
import { HttpError } from '@/services/shared/errors';
import { ClientCertRequiredError } from '@/services/shared/trustedFetch';
import { useIsOnline } from '@/services/shared/network';
import type { Account } from '@/types';

export type AccountAuthStatus = 'checking' | 'valid' | 'lost' | 'unknown';

export function useAccountAuthStatus(account: Account | undefined): AccountAuthStatus {
  const [status, setStatus] = useState<AccountAuthStatus>('checking');
  const baseUrl = account?.baseUrl;
  const username = account?.username;
  const appPassword = account?.appPassword;
  const clientCertAlias = useClientCertAlias(baseUrl && hostKeyFromUrl(baseUrl));

  const [probeGeneration, setProbeGeneration] = useState(0);
  const online = useIsOnline();

  useEffect(() => {
    const subscription = AppState.addEventListener('change', (appState) => {
      if (appState === 'active') setProbeGeneration((generation) => generation + 1);
    });
    return () => subscription.remove();
  }, []);

  const wasOnline = useRef(online);
  useEffect(() => {
    if (online && !wasOnline.current) setProbeGeneration((generation) => generation + 1);
    wasOnline.current = online;
  }, [online]);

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
        if (httpStatus === 401 || httpStatus === 403 || error instanceof ClientCertRequiredError) {
          lostKeyRef.current = tupleKey;
          setStatus('lost');
          return;
        }
        if (lostKeyRef.current === tupleKey) return;
        setStatus('unknown');
      });

    return () => { cancelled = true; };
  }, [baseUrl, username, appPassword, clientCertAlias, probeGeneration]);

  return status;
}
