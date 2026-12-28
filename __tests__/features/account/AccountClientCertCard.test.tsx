import React from 'react';
import { Alert, Platform } from 'react-native';
import { render, fireEvent, act } from '@testing-library/react-native';
import { ThemeProvider } from 'expo-router';
import { lightTheme } from '../../../src/theme';
import { AccountClientCertCard } from '@/features/account/components/AccountClientCertCard';
import { getClientCertAlias, setClientCertAlias } from '@/services/shared/clientCerts';
import { TlsTrust } from '@/services/shared/nativeTlsTrust';
import { storage } from '@/storage';
import i18n from '../../../src/utils/i18n';

const account = {
  id: 'acc-1', displayName: 'W', baseUrl: 'https://cloud.example', username: 'u', appPassword: 'p', davUserId: 'u',
} as const;
const chooser = TlsTrust.chooseClientCertificate as jest.Mock;

function wrapper({ children }: { children: React.ReactNode }) {
  return React.createElement(ThemeProvider, { value: lightTheme, children });
}

beforeAll(async () => {
  await i18n.changeLanguage('en');
});

beforeEach(() => {
  storage.clearAll();
  jest.clearAllMocks();
  Platform.OS = 'android';
});

describe('AccountClientCertCard', () => {
  it('stays hidden when no certificate is set for the server', () => {
    const { queryByTestId } = render(<AccountClientCertCard account={account as never} />, { wrapper });
    expect(queryByTestId('account-client-cert-alias')).toBeNull();
  });

  it('shows the certificate and changes it through the system picker', async () => {
    setClientCertAlias('cloud.example:443', 'phone');
    chooser.mockResolvedValueOnce('phone-2027');
    const { getByTestId } = render(<AccountClientCertCard account={account as never} />, { wrapper });
    expect(getByTestId('account-client-cert-alias')).toHaveTextContent('phone');

    await act(async () => {
      fireEvent.press(getByTestId('account-client-cert-change'));
    });
    expect(chooser).toHaveBeenCalledWith('cloud.example:443');
    expect(getClientCertAlias('cloud.example:443')).toBe('phone-2027');
    expect(getByTestId('account-client-cert-alias')).toHaveTextContent('phone-2027');
  });

  it('follows a certificate chosen elsewhere on the screen', () => {
    const { getByTestId } = render(<AccountClientCertCard account={account as never} />, { wrapper });
    act(() => setClientCertAlias('cloud.example:443', 'phone'));
    expect(getByTestId('account-client-cert-alias')).toHaveTextContent('phone');
  });

  it('removes the certificate after confirmation', () => {
    setClientCertAlias('cloud.example:443', 'phone');
    const alert = jest.spyOn(Alert, 'alert').mockImplementation((_title, _message, buttons) => {
      buttons?.find((button) => button.style === 'destructive')?.onPress?.();
    });
    const { getByTestId, queryByTestId } = render(<AccountClientCertCard account={account as never} />, { wrapper });

    act(() => {
      fireEvent.press(getByTestId('account-client-cert-remove'));
    });
    expect(alert).toHaveBeenCalledWith('Remove client certificate?', expect.stringContaining('“phone”'), expect.any(Array));
    expect(getClientCertAlias('cloud.example:443')).toBeUndefined();
    expect(queryByTestId('account-client-cert-alias')).toBeNull();
  });
});
