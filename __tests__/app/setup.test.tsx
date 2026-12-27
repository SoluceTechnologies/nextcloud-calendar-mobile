import React from 'react';
import { act, fireEvent, render, waitFor, within } from '@testing-library/react-native';
import { TextInput } from 'react-native';
import { ThemeProvider } from 'expo-router';
import { lightTheme } from '../../src/theme';
import SetupScreen from '../../app/(auth)/setup';
import { useSettingsStore } from '../../src/stores/settingsStore';
import i18n from '../../src/utils/i18n';
import { ClientCertRequiredError, UntrustedCertError } from '../../src/services/shared/trustedFetch';
import { TlsTrust } from '../../src/services/shared/nativeTlsTrust';
import type { Account } from '../../src/types';

const mockReplace = jest.fn();
const mockLoginWithBrowser = jest.fn();
const mockValidateCredentials = jest.fn();
const mockSaveAccount = jest.fn();
const mockExchangeOneTimeToken = jest.fn();
let mockScanCode: (data: unknown) => void = () => undefined;
let mockAccounts: Account[] = [];

jest.mock('@react-native-async-storage/async-storage', () =>
  require('@react-native-async-storage/async-storage/jest/async-storage-mock')
);
jest.mock('expo-router', () => ({ ...jest.requireActual('expo-router'), useRouter: () => ({ replace: mockReplace, push: jest.fn() }) }));
jest.mock('react-native-safe-area-context', () => require('react-native-safe-area-context/jest/mock').default);
jest.mock('@/features/account/utils/browserLogin', () => ({
  loginWithBrowser: (baseUrl: string) => mockLoginWithBrowser(baseUrl),
}));
jest.mock('@/services/nextcloud/caldav', () => ({
  validateCredentials: (params: unknown) => mockValidateCredentials(params),
}));
jest.mock('@/services/nextcloud/nextcloud', () => ({
  fetchUserInfo: async () => ({ timezone: '', email: '', displayName: 'Alice' }),
  exchangeOneTimeToken: (params: unknown) => mockExchangeOneTimeToken(params),
}));
jest.mock('@/services/nextcloud/auth', () => ({
  saveAccount: (account: unknown) => mockSaveAccount(account),
  setActiveAccountId: async () => undefined,
}));
jest.mock('@/features/account/components/QrLoginScanner', () => ({
  QrLoginScanner: ({ onScanned }: { onScanned: (data: unknown) => void }) => {
    mockScanCode = onScanned;
    return null;
  },
}));
jest.mock('@/hooks/useAccounts', () => ({
  useAccounts: () => mockAccounts,
  getAccounts: () => mockAccounts,
  refreshAccounts: async () => mockAccounts,
}));

function wrapper({ children }: { children: React.ReactNode }) {
  return React.createElement(ThemeProvider, { value: lightTheme, children });
}

const browserLogin = { server: 'https://cloud.example.com', user: 'alice', password: 'app-pw', oneTime: false };

beforeEach(async () => {
  jest.clearAllMocks();
  mockAccounts = [];
  mockLoginWithBrowser.mockResolvedValue(browserLogin);
  mockValidateCredentials.mockResolvedValue({ davUserId: 'alice' });
  mockSaveAccount.mockResolvedValue(undefined);
  await i18n.changeLanguage('en');
  useSettingsStore.setState({ language: 'en' });
});

describe('SetupScreen i18n', () => {
  it('renders the English title by default', () => {
    const { getByText } = render(<SetupScreen />, { wrapper });
    expect(getByText('Connect to Nextcloud')).toBeTruthy();
  });

  it('renders the French title when language is fr', async () => {
    await i18n.changeLanguage('fr');
    useSettingsStore.setState({ language: 'fr' });
    const { getByText } = render(<SetupScreen />, { wrapper });
    expect(getByText('Se connecter à Nextcloud')).toBeTruthy();
  });

  it('moves from field to field with the keyboard next action', () => {
    const { getByTestId } = render(<SetupScreen />, { wrapper });
    fireEvent.press(getByTestId('setup-use-app-password'));

    const serverUrl = getByTestId('setup-server-url');
    const username = getByTestId('setup-username');
    expect(serverUrl.props.returnKeyType).toBe('next');
    expect(username.props.returnKeyType).toBe('next');

    const focus = jest.spyOn(TextInput.prototype, 'focus');
    const focusedField = () => (focus.mock.contexts.at(-1) as { props: { testID?: string } }).props.testID;
    fireEvent(serverUrl, 'submitEditing');
    expect(focusedField()).toBe('setup-username');
    fireEvent(username, 'submitEditing');
    expect(focusedField()).toBe('setup-app-password');
    focus.mockRestore();
  });

  it('submits from the password keyboard action', () => {
    const { getByTestId } = render(<SetupScreen />, { wrapper });
    fireEvent.press(getByTestId('setup-use-app-password'));

    const password = getByTestId('setup-app-password');
    expect(password.props.returnKeyType).toBe('go');
    expect(typeof password.props.onSubmitEditing).toBe('function');

    fireEvent(password, 'submitEditing');
    expect(getByTestId('setup-error')).toBeTruthy();
  });
});

describe('SetupScreen browser login', () => {
  it('logs in through the browser on https when given a bare host', async () => {
    const { getByTestId } = render(<SetupScreen />, { wrapper });

    fireEvent.changeText(getByTestId('setup-server-url'), 'cloud.example.com');
    await act(async () => { fireEvent.press(getByTestId('setup-login-browser')); });

    await waitFor(() => expect(mockReplace).toHaveBeenCalledWith('/(tabs)/calendar'));
    expect(mockLoginWithBrowser).toHaveBeenCalledWith('https://cloud.example.com');
    expect(mockValidateCredentials).toHaveBeenCalledWith({
      baseUrl: 'https://cloud.example.com',
      username: 'alice',
      appPassword: 'app-pw',
    });
    expect(mockSaveAccount).toHaveBeenCalledWith(expect.objectContaining({
      baseUrl: 'https://cloud.example.com',
      username: 'alice',
      appPassword: 'app-pw',
      ownsAppPassword: true,
    }));
  });

  it('marks an app password typed by hand as not created by the app', async () => {
    const { getByTestId } = render(<SetupScreen />, { wrapper });

    fireEvent.press(getByTestId('setup-use-app-password'));
    fireEvent.changeText(getByTestId('setup-server-url'), 'cloud.example.com');
    fireEvent.changeText(getByTestId('setup-username'), 'alice');
    fireEvent.changeText(getByTestId('setup-app-password'), 'typed-pw');
    await act(async () => { fireEvent.press(getByTestId('setup-connect')); });

    await waitFor(() => expect(mockSaveAccount).toHaveBeenCalledWith(expect.objectContaining({
      appPassword: 'typed-pw',
      ownsAppPassword: false,
    })));
  });

  it('shows the app password fields only after asking for them', () => {
    const { getByTestId, queryByTestId } = render(<SetupScreen />, { wrapper });

    expect(queryByTestId('setup-username')).toBeNull();
    expect(getByTestId('setup-server-url').props.returnKeyType).toBe('go');

    fireEvent.press(getByTestId('setup-use-app-password'));

    expect(getByTestId('setup-username')).toBeTruthy();
    expect(getByTestId('setup-server-url').props.returnKeyType).toBe('next');
  });

  it('refuses an account that is already connected', async () => {
    mockAccounts = [{
      id: 'existing',
      displayName: 'Alice',
      baseUrl: 'https://cloud.example.com',
      username: 'alice',
      appPassword: 'old',
      davUserId: 'alice',
    }];
    const { getByTestId } = render(<SetupScreen />, { wrapper });

    fireEvent.changeText(getByTestId('setup-server-url'), 'https://cloud.example.com');
    await act(async () => { fireEvent.press(getByTestId('setup-login-browser')); });

    await waitFor(() => expect(getByTestId('setup-error')).toHaveTextContent(i18n.t('setup.errors.alreadyConnected', {
      location: `${i18n.t('settings.title')} › ${i18n.t('settings.accounts')}`,
    })));
    expect(mockSaveAccount).not.toHaveBeenCalled();
    expect(mockReplace).not.toHaveBeenCalled();
  });

  it('retries only the connection after a certificate is trusted', async () => {
    mockValidateCredentials
      .mockRejectedValueOnce(new UntrustedCertError({
        type: 'untrusted_cert',
        host: 'cloud.example.com',
        sha256: 'AA',
        subject: 'subject',
        issuer: 'issuer',
        notBefore: 'before',
        notAfter: 'after',
      }))
      .mockResolvedValueOnce({ davUserId: 'alice' });
    const { getByTestId, getByText } = render(<SetupScreen />, { wrapper });

    fireEvent.changeText(getByTestId('setup-server-url'), 'cloud.example.com');
    await act(async () => { fireEvent.press(getByTestId('setup-login-browser')); });
    await act(async () => { fireEvent.press(getByText(i18n.t('certTrust.trust'))); });

    await waitFor(() => expect(mockSaveAccount).toHaveBeenCalledTimes(1));
    expect(mockValidateCredentials).toHaveBeenCalledTimes(2);
    expect(mockLoginWithBrowser).toHaveBeenCalledTimes(1);
  });

  it('spins the browser button, not Connect, until the browser login has connected', async () => {
    mockValidateCredentials.mockReturnValue(new Promise(() => undefined));
    const { getByTestId } = render(<SetupScreen />, { wrapper });

    fireEvent.press(getByTestId('setup-use-app-password'));
    fireEvent.changeText(getByTestId('setup-server-url'), 'cloud.example.com');
    await act(async () => { fireEvent.press(getByTestId('setup-login-browser')); });

    await waitFor(() => expect(mockValidateCredentials).toHaveBeenCalled());
    expect(within(getByTestId('setup-login-browser')).queryByText(i18n.t('setup.loginBrowser'))).toBeNull();
    expect(within(getByTestId('setup-connect')).getByText(i18n.t('setup.connect'))).toBeTruthy();
  });

  it('refuses an account already added under a differently cased host', async () => {
    mockAccounts = [{
      id: 'existing',
      displayName: 'Alice',
      baseUrl: 'https://Cloud.Example.com',
      username: 'alice',
      appPassword: 'old',
      davUserId: 'alice',
    }];
    const { getByTestId } = render(<SetupScreen />, { wrapper });

    fireEvent.changeText(getByTestId('setup-server-url'), 'cloud.example.com');
    await act(async () => { fireEvent.press(getByTestId('setup-login-browser')); });

    await waitFor(() => expect(getByTestId('setup-error')).toHaveTextContent(i18n.t('setup.errors.alreadyConnected', {
      location: `${i18n.t('settings.title')} › ${i18n.t('settings.accounts')}`,
    })));
    expect(mockSaveAccount).not.toHaveBeenCalled();
  });

  it('asks for the server URL before opening the browser', async () => {
    const { getByTestId } = render(<SetupScreen />, { wrapper });

    await act(async () => { fireEvent.press(getByTestId('setup-login-browser')); });

    expect(getByTestId('setup-error')).toHaveTextContent(i18n.t('setup.errors.required'));
    expect(mockLoginWithBrowser).not.toHaveBeenCalled();
  });

  it('offers the client certificate on a first login by QR code', async () => {
    mockExchangeOneTimeToken
      .mockRejectedValueOnce(new ClientCertRequiredError({ type: 'client_cert_required', host: 'cloud.example.com:443', reason: 'missing' }))
      .mockResolvedValueOnce('app-pw');
    (TlsTrust.chooseClientCertificate as jest.Mock).mockResolvedValueOnce('phone');
    const { getByTestId } = render(<SetupScreen />, { wrapper });

    await act(async () => { mockScanCode({ ...browserLogin, password: 'one-time', oneTime: true }); });
    await act(async () => { fireEvent.press(getByTestId('client-cert-choose')); });

    expect(mockExchangeOneTimeToken).toHaveBeenCalledTimes(2);
    expect(mockSaveAccount).toHaveBeenCalledWith(expect.objectContaining({ appPassword: 'app-pw' }));
  });
});
