import React from 'react';
import { render, fireEvent } from '@testing-library/react-native';
import { ThemeProvider } from 'expo-router';
import { lightTheme } from '../../../src/theme';
import { ClientCertSheet } from '@/features/account/components/ClientCertSheet';
import { ClientCertRequiredError } from '@/services/shared/trustedFetch';
import type { ClientCertRequiredReason } from '@/services/shared/nativeTlsTrust';
import i18n from '../../../src/utils/i18n';

const certRequired = (reason: ClientCertRequiredReason) =>
  new ClientCertRequiredError({ type: 'client_cert_required', host: 'cloud.example:443', reason });

function wrapper({ children }: { children: React.ReactNode }) {
  return React.createElement(ThemeProvider, { value: lightTheme, children });
}

beforeAll(async () => {
  await i18n.changeLanguage('en');
});

describe('ClientCertSheet', () => {
  it('explains each reason with the host', () => {
    for (const [reason, pattern] of [
      ['missing', /asks for a client certificate/],
      ['unavailable', /no longer available/],
      ['refused', /refused the client certificate/],
    ] as const) {
      const { getByText, unmount } = render(
        <ClientCertSheet error={certRequired(reason)} notChosen={false} onChoose={jest.fn()} onInstall={jest.fn()} onCancel={jest.fn()} />,
        { wrapper },
      );
      expect(getByText(pattern)).toHaveTextContent(/cloud\.example:443/);
      unmount();
    }
  });

  it('offers to install a certificate only after nothing was chosen', () => {
    const onInstall = jest.fn();
    const props = { error: certRequired('missing'), onChoose: jest.fn(), onInstall, onCancel: jest.fn() };
    const { queryByTestId, rerender, getByTestId } = render(<ClientCertSheet {...props} notChosen={false} />, { wrapper });
    expect(queryByTestId('client-cert-install')).toBeNull();
    expect(queryByTestId('client-cert-not-chosen')).toBeNull();

    rerender(<ClientCertSheet {...props} notChosen />);
    expect(getByTestId('client-cert-not-chosen')).toBeTruthy();
    fireEvent.press(getByTestId('client-cert-install'));
    expect(onInstall).toHaveBeenCalledTimes(1);
  });
});
