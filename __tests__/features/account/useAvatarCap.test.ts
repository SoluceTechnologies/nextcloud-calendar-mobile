// QW2: avatar downloads must be size-capped so a broken/hostile server
// cannot OOM the app through an unbounded image response.

const mockTrustedFetch = jest.fn();
jest.mock('../../../src/services/shared/trustedFetch', () => ({
  trustedFetch: (...args: unknown[]) => mockTrustedFetch(...args),
}));
jest.mock('../../../src/storage', () => ({
  storage: { getString: () => undefined, set: jest.fn() },
}));

import { renderHook, waitFor } from '@testing-library/react-native';
import { useAvatar } from '../../../src/features/account/hooks/useAvatar';
import { useContactAvatar } from '../../../src/features/event/hooks/useContactAvatar';

const account = {
  id: 'acc-1',
  baseUrl: 'https://nc.test',
  username: 'u',
  appPassword: 'p',
  davUserId: 'u',
} as never;

describe('avatar size caps', () => {
  beforeEach(() => mockTrustedFetch.mockReset());

  it('useAvatar passes a 2 MiB body cap to trustedFetch', async () => {
    mockTrustedFetch.mockResolvedValue({
      ok: true,
      headers: { get: () => 'image/jpeg' },
      base64: async () => 'AAAA',
    });
    renderHook(() => useAvatar(account));
    await waitFor(() => expect(mockTrustedFetch).toHaveBeenCalled());
    const init = mockTrustedFetch.mock.calls[0][1] as { maxBodyBytes?: number };
    expect(init.maxBodyBytes).toBe(2 * 1024 * 1024);
  });

  it('useContactAvatar passes a 2 MiB body cap to trustedFetch', async () => {
    mockTrustedFetch.mockResolvedValue({
      ok: true,
      headers: { get: () => 'image/jpeg' },
      base64: async () => 'AAAA',
    });
    renderHook(() => useContactAvatar(account, 'https://nc.test/photo.jpg'));
    await waitFor(() => expect(mockTrustedFetch).toHaveBeenCalled());
    const init = mockTrustedFetch.mock.calls[0][1] as { maxBodyBytes?: number };
    expect(init.maxBodyBytes).toBe(2 * 1024 * 1024);
  });

  it('an oversized rejection leaves the avatar uncached instead of crashing', async () => {
    mockTrustedFetch.mockRejectedValue(new Error('response too large'));
    const { result } = renderHook(() => useAvatar(account));
    await waitFor(() => expect(result.current.data).toBeNull());
  });
});
