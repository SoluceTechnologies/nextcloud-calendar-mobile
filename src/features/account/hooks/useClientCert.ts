import { useCallback, useState } from 'react';
import { ClientCertRequiredError } from '@/services/shared/trustedFetch';
import { TlsTrust } from '@/services/shared/nativeTlsTrust';
import { setClientCertAlias } from '@/services/shared/clientCerts';

export function useClientCert() {
  const [pending, setPending] = useState<ClientCertRequiredError | null>(null);
  const [notChosen, setNotChosen] = useState(false);

  const show = useCallback((error: ClientCertRequiredError) => {
    setNotChosen(false);
    setPending(error);
  }, []);

  const run = useCallback(async <T,>(fn: () => Promise<T>): Promise<T | undefined> => {
    try {
      return await fn();
    } catch (e) {
      if (e instanceof ClientCertRequiredError) {
        show(e);
        return undefined;
      }
      throw e;
    }
  }, [show]);

  const showRefused = useCallback((host: string) => {
    show(new ClientCertRequiredError({ type: 'client_cert_required', host, reason: 'refused' }));
  }, [show]);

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

  return { pending, notChosen, run, showRefused, choose, install, dismiss };
}
