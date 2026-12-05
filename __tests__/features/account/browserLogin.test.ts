import * as WebBrowser from 'expo-web-browser';

import { loginWithBrowser } from '@/features/account/utils/browserLogin';
import { pollLoginFlow, startLoginFlow } from '@/services/nextcloud/nextcloud';

jest.mock('expo-web-browser', () => ({ openAuthSessionAsync: jest.fn(), dismissAuthSession: jest.fn() }));
jest.mock('@/services/nextcloud/nextcloud', () => ({ startLoginFlow: jest.fn(), pollLoginFlow: jest.fn() }));

const mockOpenAuthSession = WebBrowser.openAuthSessionAsync as jest.Mock;
const mockDismissAuthSession = WebBrowser.dismissAuthSession as jest.Mock;
const mockStartLoginFlow = startLoginFlow as jest.Mock;
const mockPollLoginFlow = pollLoginFlow as jest.Mock;

const baseUrl = 'https://cloud.example.com';
const granted = { loginName: 'alice', appPassword: 'app-pw' };
const loginData = { server: baseUrl, user: 'alice', password: 'app-pw', oneTime: false };

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((settle) => { resolve = settle; });
  return { promise, resolve };
}

let closeBrowser: () => void;

beforeEach(() => {
  jest.useFakeTimers();
  jest.clearAllMocks();
  mockStartLoginFlow.mockResolvedValue({ loginUrl: `${baseUrl}/login/v2/flow/abc`, pollToken: 'poll-token' });
  const browser = deferred<{ type: string }>();
  closeBrowser = () => browser.resolve({ type: 'cancel' });
  mockOpenAuthSession.mockReturnValue(browser.promise);
});

afterEach(() => {
  jest.useRealTimers();
});

describe('loginWithBrowser', () => {
  it('returns the credentials granted while the browser is open and closes it', async () => {
    mockPollLoginFlow.mockResolvedValueOnce(null).mockResolvedValueOnce(granted);

    const login = loginWithBrowser(baseUrl);
    await jest.advanceTimersByTimeAsync(2000);

    await expect(login).resolves.toEqual(loginData);
    expect(mockDismissAuthSession).toHaveBeenCalledTimes(1);
    expect(mockOpenAuthSession).toHaveBeenCalledWith(
      `${baseUrl}/login/v2/flow/abc`,
      'nextcloud-calendar://login',
      { preferEphemeralSession: true },
    );
    expect(mockPollLoginFlow).toHaveBeenCalledWith({ baseUrl, pollToken: 'poll-token' });
  });

  it('returns null after one more poll when the browser closes without a grant', async () => {
    mockPollLoginFlow.mockResolvedValue(null);

    const login = loginWithBrowser(baseUrl);
    await jest.advanceTimersByTimeAsync(0);
    closeBrowser();

    await expect(login).resolves.toBeNull();
    expect(mockPollLoginFlow).toHaveBeenCalledTimes(2);
    expect(mockDismissAuthSession).not.toHaveBeenCalled();
  });

  it('keeps credentials granted while a poll was in flight when the browser closed', async () => {
    const firstPoll = deferred<null>();
    mockPollLoginFlow.mockReturnValueOnce(firstPoll.promise).mockResolvedValueOnce(granted);

    const login = loginWithBrowser(baseUrl);
    await jest.advanceTimersByTimeAsync(0);
    expect(mockPollLoginFlow).toHaveBeenCalledTimes(1);
    closeBrowser();
    await jest.advanceTimersByTimeAsync(0);
    firstPoll.resolve(null);

    await expect(login).resolves.toEqual(loginData);
    expect(mockDismissAuthSession).not.toHaveBeenCalled();
  });

  it('retries a failed poll while the browser is open', async () => {
    mockPollLoginFlow.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(granted);

    const login = loginWithBrowser(baseUrl);
    await jest.advanceTimersByTimeAsync(2000);

    await expect(login).resolves.toEqual(loginData);
  });

  it('throws a failed poll once the browser is closed', async () => {
    mockPollLoginFlow.mockResolvedValueOnce(null).mockRejectedValueOnce(new Error('offline'));

    const login = loginWithBrowser(baseUrl);
    await jest.advanceTimersByTimeAsync(0);
    closeBrowser();

    await expect(login).rejects.toThrow('offline');
  });

  it('reports a browser that cannot open', async () => {
    mockOpenAuthSession.mockRejectedValue(new Error('no browser'));
    mockPollLoginFlow.mockResolvedValue(null);

    await expect(loginWithBrowser(baseUrl)).rejects.toThrow('no browser');
  });

  it('gives up after 20 minutes and closes the browser', async () => {
    mockPollLoginFlow.mockResolvedValue(null);

    const login = loginWithBrowser(baseUrl);
    await jest.advanceTimersByTimeAsync(20 * 60 * 1000);

    await expect(login).resolves.toBeNull();
    expect(mockDismissAuthSession).toHaveBeenCalledTimes(1);
    expect(jest.getTimerCount()).toBe(0);
  });
});
