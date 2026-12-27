import { useCallback, useState } from 'react';
import { ClientCertRequiredError } from '@/services/shared/trustedFetch';
import { TlsTrust } from '@/services/shared/nativeTlsTrust';
import { refusedClientCertHost, setClientCertAlias } from '@/services/shared/clientCerts';

export function useClientCert() {
  const [pending, setPending] = useState<ClientCertRequiredError | null>(null);
  const [notChosen, setNotChosen] = useState(false);

  const run = useCallback(async <T,>(baseUrl: string, fn: () => Promise<T>): Promise<T | undefined> => {
    try {
      return await fn();
    } catch (error) {
      const refusedHost = refusedClientCertHost(error, baseUrl);
      const certError = refusedHost
        ? new ClientCertRequiredError({ type: 'client_cert_required', host: refusedHost, reason: 'refused' })
        : error;
      if (!(certError instanceof ClientCertRequiredError)) throw error;
      setNotChosen(false);
      setPending(certError);
      return undefined;
    }
  }, []);

  const choose = useCallback(async (): Promise<boolean> => {
    if (!pending) return false;
    const { host } = pending;
    const alias = await TlsTrust.chooseClientCertificate(host);
    if (!alias) {
      setNotChosen(true);
      return false;
    }
    setClientCertAlias(host, alias);
    setNotChosen(false);
    setPending(null);
    return true;
  }, [pending]);

  const install = useCallback(() => {
    TlsTrust.openCertificateInstaller();
  }, []);

  const dismiss = useCallback(() => {
    setNotChosen(false);
    setPending(null);
  }, []);

  return { pending, notChosen, run, choose, install, dismiss };
}
