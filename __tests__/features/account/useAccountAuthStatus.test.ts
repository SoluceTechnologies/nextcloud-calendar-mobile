import { renderHook, act, waitFor } from '@testing-library/react-native';
import { AppState } from 'react-native';

import { useAccountAuthStatus } from '@/features/account/hooks/useAccountAuthStatus';
import { validateCredentials } from '@/services/nextcloud/caldav';
import { useIsOnline } from '@/services/shared/network';
import { HttpError } from '@/services/shared/errors';
import { ClientCertRequiredError } from '@/services/shared/trustedFetch';
import { removeClientCertAlias, setClientCertAlias } from '@/services/shared/clientCerts';

jest.mock('@/services/nextcloud/caldav', () => ({ validateCredentials: jest.fn() }));
jest.mock('@/services/shared/network', () => ({ useIsOnline: jest.fn() }));

const mockValidate = validateCredentials as jest.Mock;
const mockOnline = useIsOnline as jest.Mock;

const account = {
  id: 'acc-1', displayName: 'W', baseUrl: 'https://x', username: 'u', appPassword: 'p', davUserId: 'u',
} as const;

let appStateHandler: ((state: string) => void) | null = null;

beforeEach(() => {
  jest.clearAllMocks();
  appStateHandler = null;
  mockOnline.mockReturnValue(true);
  (AppState.addEventListener as jest.Mock) = jest.fn((_type, handler) => {
    appStateHandler = handler;
    return { remove: jest.fn() };
  });
});

describe('useAccountAuthStatus', () => {
  it('probes once on mount and classifies 401 as lost', async () => {
    mockValidate.mockRejectedValue(new HttpError(401, 'x'));
    const { result } = renderHook(() => useAccountAuthStatus(account as never));
    await waitFor(() => expect(result.current).toBe('lost'));
    expect(mockValidate).toHaveBeenCalledTimes(1);
  });

  it('classifies a missing client certificate as lost', async () => {
    mockValidate.mockRejectedValue(new ClientCertRequiredError({ type: 'client_cert_required', host: 'x:443', reason: 'missing' }));
    const { result } = renderHook(() => useAccountAuthStatus(account as never));
    await waitFor(() => expect(result.current).toBe('lost'));
  });

  it('re-probes when the client certificate of the server changes', async () => {
    setClientCertAlias('x:443', 'phone');
    mockValidate.mockResolvedValue({ davUserId: 'u' });
    const { result } = renderHook(() => useAccountAuthStatus(account as never));
    await waitFor(() => expect(result.current).toBe('valid'));

    mockValidate.mockRejectedValue(new ClientCertRequiredError({ type: 'client_cert_required', host: 'x:443', reason: 'missing' }));
    await act(async () => { removeClientCertAlias('x:443'); });
    await waitFor(() => expect(result.current).toBe('lost'));
  });

  it('re-probes when the app returns to the foreground', async () => {
    mockValidate.mockResolvedValue({ davUserId: 'u' });
    const { result } = renderHook(() => useAccountAuthStatus(account as never));
    await waitFor(() => expect(result.current).toBe('valid'));
    expect(mockValidate).toHaveBeenCalledTimes(1);

    mockValidate.mockRejectedValue(new HttpError(401, 'x'));
    await act(async () => { appStateHandler?.('active'); });
    await waitFor(() => expect(result.current).toBe('lost'));
    expect(mockValidate).toHaveBeenCalledTimes(2);
  });

  it('re-probes when connectivity recovers after an offline failure', async () => {
    mockValidate.mockRejectedValue(new Error('network down'));
    const { result, rerender } = renderHook(() => useAccountAuthStatus(account as never));
    await waitFor(() => expect(result.current).toBe('unknown'));
    expect(mockValidate).toHaveBeenCalledTimes(1);

    mockValidate.mockResolvedValue({ davUserId: 'u' });
    mockOnline.mockReturnValue(false);
    rerender({});
    mockOnline.mockReturnValue(true);
    rerender({});
    await waitFor(() => expect(result.current).toBe('valid'));
    expect(mockValidate).toHaveBeenCalledTimes(2);
  });

  it('keeps the previous status while a re-probe is in flight', async () => {
    mockValidate.mockResolvedValue({ davUserId: 'u' });
    const { result } = renderHook(() => useAccountAuthStatus(account as never));
    await waitFor(() => expect(result.current).toBe('valid'));

    let resolveProbe!: (v: unknown) => void;
    mockValidate.mockImplementation(() => new Promise((res) => { resolveProbe = res; }));
    await act(async () => { appStateHandler?.('active'); });
    expect(result.current).toBe('valid');
    await act(async () => { resolveProbe({ davUserId: 'u' }); });
  });

  it('keeps a confirmed lost status when a recheck fails offline', async () => {
    mockValidate.mockRejectedValue(new HttpError(401, 'x'));
    const { result } = renderHook(() => useAccountAuthStatus(account as never));
    await waitFor(() => expect(result.current).toBe('lost'));

    mockValidate.mockRejectedValue(new TypeError('Network request failed'));
    await act(async () => { appStateHandler?.('active'); });
    await new Promise((r) => setImmediate(r));
    expect(result.current).toBe('lost');
  });
});
