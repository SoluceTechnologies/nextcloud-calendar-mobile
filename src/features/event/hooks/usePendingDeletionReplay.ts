import { useEffect } from 'react';

import { getAccounts, useAccounts } from '@/hooks/useAccounts';
import { useIsOnline } from '@/services/shared/network';
import { replayPendingDeletions, schedulePendingDeletionReplay } from '@/features/event/utils/pendingDeletionReplay';

export function usePendingDeletionReplay(): void {
  const accounts = useAccounts();
  const online = useIsOnline();

  useEffect(() => {
    if (!online || accounts.length === 0) return;
    const accountsForReplay = () => {
      const fresh = getAccounts();
      return fresh.length > 0 ? fresh : accounts;
    };
    const retryLater = (delayMs?: number) => schedulePendingDeletionReplay(accountsForReplay, delayMs);
    void replayPendingDeletions(accounts).then((result) => {
      if (result.remaining > 0) retryLater();
    }).catch((error) => {
      console.warn('[usePendingDeletionReplay] replay failed:', String(error));
      retryLater();
    });
  }, [accounts, online]);
}
