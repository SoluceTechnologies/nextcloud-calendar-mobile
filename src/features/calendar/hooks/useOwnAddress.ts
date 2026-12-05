import { useMemo } from 'react';

import { useActiveAccount } from '@/hooks/useAccounts';
import { useAccountStore } from '@/stores/accountStore';
import { resolveOrganizer } from '@/features/event/utils/organizer';

export function useOwnAddress(): string | undefined {
  const activeAccountId = useAccountStore((state) => state.activeAccountId);
  const account = useActiveAccount(activeAccountId);
  return useMemo(
    () => (account ? resolveOrganizer(account).organizerEmail.toLowerCase() : undefined),
    [account],
  );
}
