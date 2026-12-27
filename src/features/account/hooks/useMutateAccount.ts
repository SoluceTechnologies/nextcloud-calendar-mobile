import {useCallback} from 'react';

import {saveAccount, deleteAccount} from '@/services/nextcloud/auth';
import {validateCredentials} from '@/services/nextcloud/caldav';
import {clearCachedContacts} from '@/services/nextcloud/contactCache';
import {clearSubscriptionFeedCache} from '@/services/nextcloud/subscriptionFeedCache';
import {getAccounts, refreshAccounts} from '@/hooks/useAccounts';
import {revokeAppPassword} from '@/services/nextcloud/nextcloud';
import {useAsyncAction} from '@/hooks/useAsyncAction';
import {ClearDatabaseForAccount} from '@/database/DatabaseProvider';
import {clearWidgetSnapshots} from '@/features/widget/storage/widgetStore';
import {scheduleEventAlerts} from '@/features/notifications/scheduleAlerts';
import {useAccountStore} from '@/stores/accountStore';
import {storage} from '@/storage';
import {
    AccountFieldError, diffProfile, validateProfilePatch,
    type AccountProfilePatch,
} from '../utils/account';
import type {Account} from '@/types';


export function useUpdateAccount(account: Account) {
    return useAsyncAction<AccountProfilePatch, Account>(
        useCallback(async (patch: AccountProfilePatch) => {
            const changes = diffProfile(account, patch);
            if (Object.keys(changes).length === 0) return account;

            const errors = validateProfilePatch(changes);
            if (errors) throw new AccountFieldError(errors);

            const next: Account = {...account, ...changes};
            await saveAccount(next);
            await refreshAccounts();
            return next;
        }, [account]),
    );
}

export function useReconnectAccount(account: Account) {
    return useAsyncAction<{ appPassword: string; username?: string; ownsAppPassword?: boolean }, Account>(
        useCallback(async ({appPassword, username, ownsAppPassword}) => {
            const password = appPassword.trim();
            if (!password) throw new AccountFieldError({appPassword: 'required'});

            if (username !== undefined && username.trim() !== account.username) {
                throw new AccountFieldError({username: 'accountMismatch'});
            }

            const {davUserId} = await validateCredentials({
                baseUrl: account.baseUrl,
                username: account.username,
                appPassword: password,
            });

            const next: Account = {
                ...account,
                appPassword: password,
                ownsAppPassword: Boolean(ownsAppPassword),
                davUserId: davUserId || account.davUserId,
            };
            await saveAccount(next);
            await refreshAccounts();
            return next;
        }, [account]),
    );
}

export function useDeleteAccount() {
    return useAsyncAction<string, { nextActiveId: string | null }>(
        useCallback(async (id: string) => {
            const wasActive = useAccountStore.getState().activeAccountId === id;
            const account = getAccounts().find((candidate) => candidate.id === id);
            await ClearDatabaseForAccount(id);
            if (account?.ownsAppPassword) await revokeAppPassword(account).catch(() => undefined);
            await deleteAccount(id);
            clearCachedContacts(id);
            clearSubscriptionFeedCache();
            storage.remove(`avatar:${id}`);
            if (wasActive) clearWidgetSnapshots();
            await scheduleEventAlerts().catch(() => undefined);
            const remaining = await refreshAccounts();
            return {nextActiveId: remaining.find((a) => a.id !== id)?.id ?? null};
        }, []),
    );
}
