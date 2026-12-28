import React from 'react';
import { act, fireEvent, render, within } from '@testing-library/react-native';

import { AccountReconnectForm } from '@/features/account/components/AccountReconnectForm';
import i18n from '@/utils/i18n';
import { AccountFieldError } from '@/features/account/utils/account';
import { ClientCertRequiredError, UntrustedCertError } from '@/services/shared/trustedFetch';
import { TlsTrust } from '@/services/shared/nativeTlsTrust';
import type { Account } from '@/types';

import { ThemeWrapper } from '../../helpers/theme';

const mockReconnect = jest.fn();
const mockLoginWithBrowser = jest.fn();

jest.mock('@/features/account/hooks/useMutateAccount', () => ({
  useReconnectAccount: () => ({ mutateAsync: mockReconnect, isPending: false }),
}));
jest.mock('@/features/account/hooks/useCleartextConsent', () => ({
  useCleartextConsent: () => ({ pending: null, run: (action: () => Promise<unknown>) => action(), confirm: jest.fn(), dismiss: jest.fn() }),
}));
jest.mock('@/features/account/utils/browserLogin', () => ({
  loginWithBrowser: (baseUrl: string) => mockLoginWithBrowser(baseUrl),
}));
jest.mock('@/features/account/components/QrLoginScanner', () => ({ QrLoginScanner: () => null }));
jest.mock('@/features/account/components/CertTrustSheet', () => {
  const { Text } = require('react-native');
  return {
    CertTrustSheet: ({ error, onTrust }: { error: unknown; onTrust: () => void }) =>
      error ? <Text onPress={onTrust}>trust-certificate</Text> : null,
  };
});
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

    expect(mockReconnect).toHaveBeenCalledWith({ appPassword: 'new', username: undefined, ownsAppPassword: false });
    expect(screen.getByTestId('account-reconnect-success')).toBeTruthy();
    expect(screen.queryByText(i18n.t('settings.account.connectionLost'))).toBeNull();
  });

  it('reconnects with the credentials granted in the browser', async () => {
    mockLoginWithBrowser.mockResolvedValue({ server: 'https://cloud.example.com', user: 'alice', password: 'app-pw', oneTime: false });
    const screen = render(form(true), { wrapper: ThemeWrapper });

    await act(async () => { fireEvent.press(screen.getByTestId('account-reconnect-browser')); });

    expect(mockLoginWithBrowser).toHaveBeenCalledWith('https://cloud.example.com');
    expect(mockReconnect).toHaveBeenCalledWith({ appPassword: 'app-pw', username: 'alice', ownsAppPassword: true });
    expect(screen.getByTestId('account-reconnect-success')).toBeTruthy();
  });

  it('stays idle when the browser closes without a grant', async () => {
    mockLoginWithBrowser.mockResolvedValue(null);
    const screen = render(form(true), { wrapper: ThemeWrapper });

    await act(async () => { fireEvent.press(screen.getByTestId('account-reconnect-browser')); });

    expect(mockReconnect).not.toHaveBeenCalled();
    expect(screen.queryByTestId('account-reconnect-success')).toBeNull();
    expect(screen.getByText(i18n.t('settings.account.connectionLost'))).toBeTruthy();
  });

  it('shows the mismatch error when another account was granted', async () => {
    mockLoginWithBrowser.mockResolvedValue({ server: 'https://cloud.example.com', user: 'bob', password: 'app-pw', oneTime: false });
    mockReconnect.mockRejectedValue(new AccountFieldError({ username: 'accountMismatch' }));
    const screen = render(form(true), { wrapper: ThemeWrapper });

    await act(async () => { fireEvent.press(screen.getByTestId('account-reconnect-browser')); });

    expect(screen.getByText(i18n.t('settings.account.errors.accountMismatch'))).toBeTruthy();
  });

  it('spins the browser button while the granted credentials are checked', async () => {
    mockLoginWithBrowser.mockResolvedValue({ server: 'https://cloud.example.com', user: 'alice', password: 'app-pw', oneTime: false });
    mockReconnect.mockReturnValue(new Promise(() => undefined));
    const screen = render(form(true), { wrapper: ThemeWrapper });

    await act(async () => { fireEvent.press(screen.getByTestId('account-reconnect-browser')); });

    expect(mockReconnect).toHaveBeenCalled();
    expect(within(screen.getByTestId('account-reconnect-browser')).queryByText(i18n.t('settings.account.loginBrowser'))).toBeNull();
  });

  it('retries only the reconnection after a certificate is trusted', async () => {
    mockLoginWithBrowser.mockResolvedValue({ server: 'https://cloud.example.com', user: 'alice', password: 'app-pw', oneTime: false });
    mockReconnect
      .mockRejectedValueOnce(new UntrustedCertError({
        type: 'untrusted_cert',
        host: 'cloud.example.com',
        sha256: 'AA',
        subject: 'subject',
        issuer: 'issuer',
        notBefore: 'before',
        notAfter: 'after',
      }))
      .mockResolvedValueOnce({ ...account, appPassword: 'app-pw' });
    const screen = render(form(true), { wrapper: ThemeWrapper });

    await act(async () => { fireEvent.press(screen.getByTestId('account-reconnect-browser')); });
    await act(async () => { fireEvent.press(screen.getByText('trust-certificate')); });

    expect(mockLoginWithBrowser).toHaveBeenCalledTimes(1);
    expect(mockReconnect).toHaveBeenCalledTimes(2);
    expect(mockReconnect).toHaveBeenLastCalledWith({ appPassword: 'app-pw', username: 'alice', ownsAppPassword: true });
    expect(screen.getByTestId('account-reconnect-success')).toBeTruthy();
  });

  it('keeps the saved password when only the client certificate was the problem', async () => {
    mockLoginWithBrowser.mockRejectedValue(
      new ClientCertRequiredError({ type: 'client_cert_required', host: 'cloud.example.com:443', reason: 'unavailable' }),
    );
    (TlsTrust.chooseClientCertificate as jest.Mock).mockResolvedValueOnce('phone');
    const screen = render(form(true), { wrapper: ThemeWrapper });

    await act(async () => { fireEvent.press(screen.getByTestId('account-reconnect-browser')); });
    await act(async () => { fireEvent.press(screen.getByTestId('client-cert-choose')); });

    expect(mockLoginWithBrowser).toHaveBeenCalledTimes(1);
    expect(mockReconnect).toHaveBeenCalledWith({ appPassword: 'old', username: undefined, ownsAppPassword: false });
    expect(screen.getByTestId('account-reconnect-success')).toBeTruthy();
  });
});
