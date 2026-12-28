import { useEffect } from 'react';

import { useAccountStore } from '@/stores/accountStore';
import { useActiveAccount } from '@/hooks/useAccounts';
import { fetchCapabilities } from '@/services/nextcloud/nextcloud';

export function useCapabilitiesSync(): void {
  const activeAccountId = useAccountStore((s) => s.activeAccountId);
  const account = useActiveAccount(activeAccountId);
  const setCapabilities = useAccountStore((s) => s.setCapabilities);

  useEffect(() => {
    if (!account) return;
    let active = true;
    fetchCapabilities(account)
      .then((caps) => { if (active) setCapabilities(caps); })
      .catch(() => undefined);
    return () => { active = false; };
  }, [account?.id, setCapabilities]);
}
