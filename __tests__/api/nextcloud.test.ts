import { fetchUserInfo, exchangeOneTimeToken, fetchCapabilities, startLoginFlow, pollLoginFlow, revokeAppPassword } from '../../src/services/nextcloud/nextcloud';
import { HttpError } from '../../src/services/shared/errors';
import type { Account } from '../../src/types';

const account: Account = {
  id: 'acc-1',
  displayName: 'Work',
  baseUrl: 'https://cloud.example.com',
  username: 'john',
  appPassword: 'xxxx-xxxx',
  davUserId: 'john',
};

const mockFetch = jest.fn();
(globalThis as any).fetch = mockFetch;

beforeEach(() => jest.clearAllMocks());

describe('fetchUserInfo', () => {
  it('returns timezone and email from OCS JSON response', async () => {
    mockFetch.mockResolvedValue({
      ok: true,
      json: async () => ({
        ocs: {
          data: {
            timezone: 'Europe/Paris',
            email: 'john@example.com',
            displayname: 'John Doe',
          },
        },
      }),
    });

    const result = await fetchUserInfo(account);

    expect(result).toEqual({ timezone: 'Europe/Paris', email: 'john@example.com', displayName: 'John Doe' });
    expect(mockFetch).toHaveBeenCalledWith(
      'https://cloud.example.com/ocs/v2.php/cloud/users/john',
      expect.objectContaining({
        headers: expect.objectContaining({
          'OCS-APIRequest': 'true',
          'Accept': 'application/json',
        }),
      })
    );
  });

  it('returns empty strings on network error', async () => {
    mockFetch.mockRejectedValue(new Error('network error'));
    const result = await fetchUserInfo(account);
    expect(result).toEqual({ timezone: '', email: '', displayName: '' });
  });

  it('returns empty strings on non-ok response', async () => {
    mockFetch.mockResolvedValue({ ok: false, json: async () => ({}) });
    const result = await fetchUserInfo(account);
    expect(result).toEqual({ timezone: '', email: '', displayName: '' });
  });

  it('returns empty strings when OCS data fields are missing', async () => {
    mockFetch.mockResolvedValue({
      ok: true,
      json: async () => ({ ocs: { data: {} } }),
    });
    const result = await fetchUserInfo(account);
    expect(result).toEqual({ timezone: '', email: '', displayName: '' });
  });
});

describe('exchangeOneTimeToken', () => {
  const params = {
    baseUrl: 'https://cloud.example.com',
    username: 'john',
    oneTimeToken: 'one-time-abc',
  };

  it('trades the one-time token for a permanent app password', async () => {
    mockFetch.mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ ocs: { data: { apppassword: 'perm-xyz' } } }),
    });

    await expect(exchangeOneTimeToken(params)).resolves.toBe('perm-xyz');

    expect(mockFetch).toHaveBeenCalledTimes(1);
    expect(mockFetch).toHaveBeenCalledWith(
      'https://cloud.example.com/ocs/v2.php/core/getapppassword-onetime',
      expect.objectContaining({
        headers: expect.objectContaining({
          Authorization: 'Basic ' + btoa('john:one-time-abc'),
          'OCS-APIRequest': 'true',
        }),
      })
    );
  });

  it('throws HttpError when the token is already used or expired', async () => {
    mockFetch.mockResolvedValue({
      ok: false,
      status: 401,
      headers: { get: () => null },
      json: async () => ({}),
    });

    await expect(exchangeOneTimeToken(params)).rejects.toBeInstanceOf(HttpError);
  });

  it('throws when the response carries no app password', async () => {
    mockFetch.mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ ocs: { data: {} } }),
    });

    await expect(exchangeOneTimeToken(params)).rejects.toThrow(/apppassword/i);
  });
});

describe('revokeAppPassword', () => {
  it('revokes the app password the account signs in with', async () => {
    mockFetch.mockResolvedValue({ ok: true, status: 200, json: async () => ({}) });

    await expect(revokeAppPassword(account)).resolves.toBeUndefined();
    expect(mockFetch).toHaveBeenCalledWith(
      'https://cloud.example.com/ocs/v2.php/core/apppassword',
      expect.objectContaining({
        method: 'DELETE',
        headers: expect.objectContaining({
          Authorization: 'Basic ' + btoa('john:xxxx-xxxx'),
          'OCS-APIRequest': 'true',
        }),
      })
    );
  });

  it('rejects when the server refuses the revocation', async () => {
    mockFetch.mockResolvedValue({ ok: false, status: 403, headers: { get: () => null }, json: async () => ({}) });

    await expect(revokeAppPassword(account)).rejects.toMatchObject({ status: 403 });
  });
});

describe('startLoginFlow', () => {
  it('starts the flow anonymously and returns the login URL and poll token', async () => {
    mockFetch.mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({
        poll: { token: 'poll-token', endpoint: 'http://internal/login/v2/poll' },
        login: 'https://cloud.example.com/login/v2/flow/abc',
      }),
    });

    await expect(startLoginFlow('https://cloud.example.com')).resolves.toEqual({
      loginUrl: 'https://cloud.example.com/login/v2/flow/abc',
      pollToken: 'poll-token',
    });
    expect(mockFetch).toHaveBeenCalledWith(
      'https://cloud.example.com/index.php/login/v2',
      expect.objectContaining({
        method: 'POST',
        headers: expect.objectContaining({ 'User-Agent': 'Nextcloud Calendar (iOS)' }),
      })
    );
    expect(mockFetch.mock.calls[0][1].headers).not.toHaveProperty('Authorization');
  });

  it('rejects with the HTTP status when the server has no login flow', async () => {
    mockFetch.mockResolvedValue({ ok: false, status: 404, headers: { get: () => null }, json: async () => ({}) });

    await expect(startLoginFlow('https://cloud.example.com')).rejects.toMatchObject({ status: 404 });
    await expect(startLoginFlow('https://cloud.example.com')).rejects.toBeInstanceOf(HttpError);
  });

  it('rejects when the response carries no poll token', async () => {
    mockFetch.mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ login: 'https://cloud.example.com/login/v2/flow/abc' }),
    });

    await expect(startLoginFlow('https://cloud.example.com')).rejects.toThrow(/startLoginFlow/);
  });
});

describe('pollLoginFlow', () => {
  const flow = { baseUrl: 'https://cloud.example.com', pollToken: 'poll+token' };

  it('polls the base URL rather than the endpoint the server returned', async () => {
    mockFetch.mockResolvedValue({ ok: false, status: 404, headers: { get: () => null }, json: async () => ({}) });

    await expect(pollLoginFlow(flow)).resolves.toBeNull();
    expect(mockFetch).toHaveBeenCalledWith(
      'https://cloud.example.com/index.php/login/v2/poll',
      expect.objectContaining({
        method: 'POST',
        body: 'token=poll%2Btoken',
        headers: expect.objectContaining({ 'Content-Type': 'application/x-www-form-urlencoded' }),
      })
    );
  });

  it('returns the login name and app password once granted', async () => {
    mockFetch.mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ server: 'http://internal', loginName: 'alice', appPassword: 'app-pw' }),
    });

    await expect(pollLoginFlow(flow)).resolves.toEqual({ loginName: 'alice', appPassword: 'app-pw' });
  });

  it('rejects on any other status', async () => {
    mockFetch.mockResolvedValue({ ok: false, status: 500, headers: { get: () => null }, json: async () => ({}) });

    await expect(pollLoginFlow(flow)).rejects.toMatchObject({ status: 500 });
  });
});

describe('fetchCapabilities', () => {
  it('reports Talk when the server advertises spreed', async () => {
    mockFetch.mockImplementation(async (url: string) => ({
      ok: true,
      json: async () => (url.includes('/capabilities')
        ? { ocs: { data: { capabilities: { spreed: {} } } } }
        : { ocs: { data: [{ id: 'calendar' }] } }),
    }));

    expect(await fetchCapabilities(account)).toEqual({ talkEnabled: true, calendarApp: 'available' });
  });

  it('leaves talkEnabled unset when the capabilities request fails, so a stored value is kept', async () => {
    mockFetch.mockImplementation(async (url: string) => (url.includes('/capabilities')
      ? { ok: false, status: 503, json: async () => ({}) }
      : { ok: true, json: async () => ({ ocs: { data: [{ id: 'calendar' }] } }) }));

    const caps = await fetchCapabilities(account);
    expect(caps).not.toHaveProperty('talkEnabled');
    expect(caps.calendarApp).toBe('available');
  });
});
