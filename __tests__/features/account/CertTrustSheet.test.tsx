import React from 'react';
import { render, fireEvent } from '@testing-library/react-native';
import { ThemeProvider } from 'expo-router';
import { lightTheme } from '../../../src/theme';
import { CertTrustSheet } from '@/features/account/components/CertTrustSheet';
import { UntrustedCertError } from '@/services/shared/trustedFetch';
import i18n from '../../../src/utils/i18n';

const mockSetString = jest.fn().mockResolvedValue(undefined);
jest.mock('expo-clipboard', () => ({ setStringAsync: (...a: unknown[]) => mockSetString(...a) }));

const err = new UntrustedCertError({
  type: 'untrusted_cert',
  host: '192.168.178.30:443',
  sha256: 'AB:CD:EF',
  subject: 'CN=nc.local',
  issuer: 'CN=nc.local',
  notBefore: '2026-01-01T00:00:00Z',
  notAfter: '2027-01-01T00:00:00Z',
});

function wrapper({ children }: { children: React.ReactNode }) {
  return React.createElement(ThemeProvider, { value: lightTheme, children });
}

beforeAll(async () => {
  await i18n.changeLanguage('en');
});

describe('CertTrustSheet', () => {
  it('shows the fingerprint and host, and buttons call handlers', () => {
    const onTrust = jest.fn();
    const onCancel = jest.fn();
    const { getByText } = render(
      <CertTrustSheet error={err} onTrust={onTrust} onCancel={onCancel} />,
      { wrapper },
    );

    expect(getByText('AB:CD:EF')).toBeTruthy();
    expect(getByText(/192\.168\.178\.30:443/)).toBeTruthy();

    fireEvent.press(getByText('Trust & connect'));
    expect(onTrust).toHaveBeenCalledTimes(1);

    fireEvent.press(getByText('Cancel'));
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  it('copies the fingerprint to the clipboard for out-of-band verification', async () => {
    mockSetString.mockClear();
    const { getByText, findByText } = render(
      <CertTrustSheet error={err} onTrust={jest.fn()} onCancel={jest.fn()} />,
      { wrapper },
    );
    fireEvent.press(getByText('Copy fingerprint'));
    expect(mockSetString).toHaveBeenCalledWith('AB:CD:EF');
    expect(await findByText('Copied')).toBeTruthy();
  });

  it('makes cancel the primary action and trust the secondary one', () => {
    // Security affordance: trusting an unknown certificate is the risky
    // action and must not carry the prominent filled style. The Button
    // component receives its variant as a prop — assert via testID-free
    // introspection of the rendered tree instead.
    const { getByText } = render(
      <CertTrustSheet error={err} onTrust={jest.fn()} onCancel={jest.fn()} />,
      { wrapper },
    );
    const cancelNode = getByText('Cancel');
    const trustNode = getByText('Trust & connect');
    // Walk up to the Button component props.
    const variantOf = (node: unknown): string | undefined => {
      let cur = node as { parent?: unknown };
      while (cur && cur.parent) {
        cur = cur.parent as { parent?: unknown; props?: { variant?: string } };
        const props = (cur as { props?: { variant?: string } }).props;
        if (props && typeof props.variant === 'string' && ['primary', 'secondary', 'ghost', 'link'].includes(props.variant)) return props.variant;
      }
      return undefined;
    };
    expect(variantOf(cancelNode)).toBe('primary');
    expect(variantOf(trustNode)).toBe('secondary');
  });

  it('renders nothing visible when error is null', () => {
    const { queryByText } = render(
      <CertTrustSheet error={null} onTrust={jest.fn()} onCancel={jest.fn()} />,
      { wrapper },
    );
    expect(queryByText('Trust & connect')).toBeNull();
  });
});
