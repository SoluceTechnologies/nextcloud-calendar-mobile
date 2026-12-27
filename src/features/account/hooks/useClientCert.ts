import { useCallback, useState } from 'react';
import { ClientCertRequiredError } from '@/services/shared/trustedFetch';
import { TlsTrust } from '@/services/shared/nativeTlsTrust';
import { chooseClientCert } from '@/services/shared/clientCerts';

export function useClientCert() {
  const [pending, setPending] = useState<ClientCertRequiredError | null>(null);
  const [notChosen, setNotChosen] = useState(false);

  const run = useCallback(async <T,>(fn: () => Promise<T>): Promise<T | undefined> => {
    try {
      return await fn();
    } catch (error) {
      if (!(error instanceof ClientCertRequiredError)) throw error;
      setNotChosen(false);
      setPending(error);
      return undefined;
    }
  }, []);

  const choose = useCallback(async (): Promise<boolean> => {
    if (!pending) return false;
    const chosen = await chooseClientCert(pending.host);
    setNotChosen(!chosen);
    if (chosen) setPending(null);
    return chosen;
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
