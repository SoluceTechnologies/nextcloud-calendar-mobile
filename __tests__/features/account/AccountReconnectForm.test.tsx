import React from 'react';
import { act, fireEvent, render } from '@testing-library/react-native';

import { AccountReconnectForm } from '@/features/account/components/AccountReconnectForm';
import i18n from '@/utils/i18n';
import type { Account } from '@/types';

import { ThemeWrapper } from '../../helpers/theme';

const mockReconnect = jest.fn();

jest.mock('@/features/account/hooks/useMutateAccount', () => ({
  useReconnectAccount: () => ({ mutateAsync: mockReconnect, isPending: false }),
}));
jest.mock('@/features/account/hooks/useCertTrust', () => ({
  useCertTrust: () => ({ pending: null, run: (action: () => Promise<unknown>) => action(), confirm: jest.fn(), dismiss: jest.fn() }),
}));
jest.mock('@/features/account/hooks/useCleartextConsent', () => ({
  useCleartextConsent: () => ({ pending: null, run: (action: () => Promise<unknown>) => action(), confirm: jest.fn(), dismiss: jest.fn() }),
}));
jest.mock('@/features/account/components/QrLoginScanner', () => ({ QrLoginScanner: () => null }));
jest.mock('@/features/account/components/CertTrustSheet', () => ({ CertTrustSheet: () => null }));
jest.mock('@/features/account/components/CleartextConsentSheet', () => ({ CleartextConsentSheet: () => null }));

const account = {
  id: 'acc-1',
  displayName: 'Alice',
  baseUrl: 'https://cloud.example.com',
  username: 'alice',
  appPassword: 'old',
  davUserId: 'alice',
} as Account;

const form = (lost: boolean) => <AccountReconnectForm account={account} lost={lost} />;

describe('AccountReconnectForm', () => {
  beforeEach(async () => {
    jest.clearAllMocks();
    mockReconnect.mockResolvedValue({ ...account, appPassword: 'new' });
    await i18n.changeLanguage('en');
  });

  it('stays hidden while the credentials work', () => {
    expect(render(form(false), { wrapper: ThemeWrapper }).queryByTestId('account-reconnect-password')).toBeNull();
  });

  it('keeps the confirmation once the account is no longer lost', async () => {
    const screen = render(form(true), { wrapper: ThemeWrapper });
    expect(screen.getByText(i18n.t('settings.account.connectionLost'))).toBeTruthy();

    fireEvent.changeText(screen.getByTestId('account-reconnect-password'), 'new');
    await act(async () => { fireEvent.press(screen.getByTestId('account-reconnect-submit')); });
    screen.rerender(form(false));

    expect(mockReconnect).toHaveBeenCalledWith({ appPassword: 'new', username: undefined });
    expect(screen.getByTestId('account-reconnect-success')).toBeTruthy();
    expect(screen.queryByText(i18n.t('settings.account.connectionLost'))).toBeNull();
  });
});
