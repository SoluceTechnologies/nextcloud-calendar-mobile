import { trustedFetch, UntrustedCertError, CleartextNotConsentedError } from '@/services/shared/trustedFetch';
import { TlsTrust } from '@/services/shared/nativeTlsTrust';
import { utf8ToBase64 } from '@/services/shared/base64';
import { addCleartextConsent } from '@/services/shared/cleartextConsent';
import { storage } from '@/storage';

const b64 = (s: string) => utf8ToBase64(s);
const req = TlsTrust.request as jest.Mock;

function mockSequence(responses: unknown[]) {
  responses.forEach((r) => {
    if (r instanceof Error) {
      req.mockRejectedValueOnce(r);
    } else {
      req.mockResolvedValueOnce(r);
    }
  });
}

describe('trustedFetch', () => {
  afterEach(() => {
    jest.clearAllMocks();
    (TlsTrust.request as jest.Mock).mockReset();
  });

  it('adapts a native response (status/headers/text); 207 is 2xx-ok', async () => {
    req.mockResolvedValueOnce({
      type: 'response',
      status: 207,
      headers: { 'content-type': 'application/xml' },
      bodyBase64: b64('<xml/>'),
    });
    const res = await trustedFetch('https://h/dav', { method: 'PROPFIND' });
    expect(res.ok).toBe(true);
    expect(res.status).toBe(207);
    expect(res.headers.get('Content-Type')).toBe('application/xml');
    expect(await res.text()).toBe('<xml/>');
  });

  it('base64() returns the raw body base64 and exposes content-type', async () => {
    req.mockResolvedValueOnce({
      type: 'response',
      status: 200,
      headers: { 'Content-Type': 'image/png' },
      bodyBase64: b64('img'),
    });
    const res = await trustedFetch('https://h/avatar');
    expect(await res.base64()).toBe(b64('img'));
    expect(res.headers.get('content-type')).toBe('image/png');
  });

  it('marks a 4xx as not ok', async () => {
    req.mockResolvedValueOnce({ type: 'response', status: 401, headers: {}, bodyBase64: '' });
    const res = await trustedFetch('https://h/x');
    expect(res.ok).toBe(false);
    expect(res.status).toBe(401);
  });

  it('marks 2xx as ok and encodes string body to base64', async () => {
    req.mockResolvedValueOnce({ type: 'response', status: 200, headers: {}, bodyBase64: b64('ok') });
    const res = await trustedFetch('https://h/x', { method: 'PUT', body: 'hello' });
    expect(res.ok).toBe(true);
    expect(req).toHaveBeenCalledWith(
      expect.objectContaining({ bodyBase64: b64('hello'), method: 'PUT', timeoutMs: 20000 }),
    );
  });

  it('throws UntrustedCertError on untrusted_cert result', async () => {
    const untrusted = {
      type: 'untrusted_cert',
      host: 'h:443',
      sha256: 'AA:BB',
      subject: 'CN=h',
      issuer: 'CN=h',
      notBefore: '2026-01-01T00:00:00Z',
      notAfter: '2027-01-01T00:00:00Z',
    };
    req.mockResolvedValue(untrusted);
    await expect(trustedFetch('https://h/x')).rejects.toBeInstanceOf(UntrustedCertError);
    await expect(trustedFetch('https://h/x')).rejects.toMatchObject({ host: 'h:443', sha256: 'AA:BB' });
  });

  it('maps a transport rejection to a network error', async () => {
    req.mockRejectedValueOnce(new Error('connect timeout'));
    await expect(trustedFetch('https://h/x')).rejects.toThrow(/network|fetch|timeout/i);
  });

  it('retries on 5xx and eventually succeeds', async () => {
    mockSequence([
      { type: 'response', status: 503, headers: {}, bodyBase64: b64('busy') },
      { type: 'response', status: 502, headers: {}, bodyBase64: b64('busy') },
      { type: 'response', status: 200, headers: {}, bodyBase64: b64('ok') },
    ]);
    const res = await trustedFetch('https://h/x', { maxRetries: 2 });
    expect(res.ok).toBe(true);
    expect(res.status).toBe(200);
    expect(req).toHaveBeenCalledTimes(3);
  });

  it('retries on 429 with Retry-After', async () => {
    mockSequence([
      { type: 'response', status: 429, headers: { 'Retry-After': '1' }, bodyBase64: '' },
      { type: 'response', status: 200, headers: {}, bodyBase64: b64('ok') },
    ]);
    const res = await trustedFetch('https://h/x', { maxRetries: 1 });
    expect(res.ok).toBe(true);
    expect(req).toHaveBeenCalledTimes(2);
  });

  it('returns the last 5xx response after exhausting maxRetries', async () => {
    mockSequence([
      { type: 'response', status: 503, headers: {}, bodyBase64: '' },
      { type: 'response', status: 503, headers: {}, bodyBase64: '' },
      { type: 'response', status: 503, headers: {}, bodyBase64: '' },
    ]);
    const res = await trustedFetch('https://h/x', { maxRetries: 2 });
    expect(res.status).toBe(503);
    expect(req).toHaveBeenCalledTimes(3);
  });

  it('does not retry 4xx errors', async () => {
    mockSequence([
      { type: 'response', status: 401, headers: {}, bodyBase64: '' },
      { type: 'response', status: 200, headers: {}, bodyBase64: b64('ok') },
    ]);
    const res = await trustedFetch('https://h/x', { maxRetries: 1 });
    expect(res.status).toBe(401);
    expect(req).toHaveBeenCalledTimes(1);
  });

  it('does not retry untrusted certificate errors', async () => {
    const untrusted = {
      type: 'untrusted_cert',
      host: 'h:443',
      sha256: 'AA:BB',
      subject: 'CN=h',
      issuer: 'CN=h',
      notBefore: '2026-01-01T00:00:00Z',
      notAfter: '2027-01-01T00:00:00Z',
    };
    mockSequence([untrusted, { type: 'response', status: 200, headers: {}, bodyBase64: b64('ok') }]);
    await expect(trustedFetch('https://h/x', { maxRetries: 1 })).rejects.toBeInstanceOf(UntrustedCertError);
    expect(req).toHaveBeenCalledTimes(1);
  });
});

describe('cleartext gate', () => {
  beforeEach(() => {
    storage.clearAll();
    // This describe is a sibling of the main one, so its afterEach does not
    // apply here; reset the native mock explicitly.
    req.mockReset();
  });

  it('lets an https request through', async () => {
    req.mockResolvedValueOnce({ type: 'response', status: 200, headers: {}, bodyBase64: b64('ok') });
    const res = await trustedFetch('https://cloud.example.com/dav');
    expect(res.status).toBe(200);
  });

  it('lets cleartext to a local host through', async () => {
    req.mockResolvedValueOnce({ type: 'response', status: 200, headers: {}, bodyBase64: b64('ok') });
    const res = await trustedFetch('http://192.168.1.50/dav');
    expect(res.status).toBe(200);
  });

  it('refuses cleartext to a public host before any request leaves', async () => {
    await expect(trustedFetch('http://203.0.113.5/dav')).rejects.toBeInstanceOf(
      CleartextNotConsentedError
    );
    expect(req).not.toHaveBeenCalled();
  });

  it('reports the host on the error', async () => {
    const err = await trustedFetch('http://203.0.113.5:8080/dav').catch((e) => e);
    expect(err).toBeInstanceOf(CleartextNotConsentedError);
    expect(err.host).toBe('203.0.113.5:8080');
  });

  it('lets cleartext through once consent is stored', async () => {
    addCleartextConsent('203.0.113.5:80');
    req.mockResolvedValueOnce({ type: 'response', status: 200, headers: {}, bodyBase64: b64('ok') });
    const res = await trustedFetch('http://203.0.113.5/dav');
    expect(res.status).toBe(200);
  });

  it('does not retry a refused request', async () => {
    await trustedFetch('http://203.0.113.5/dav', { maxRetries: 3 }).catch(() => undefined);
    expect(req).not.toHaveBeenCalled();
  });
});

describe('native request watchdog', () => {
  beforeEach(() => {
    jest.useFakeTimers();
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('abandons a native request that never settles instead of hanging forever', async () => {
    req.mockReturnValueOnce(new Promise(() => {}));
    const p = trustedFetch('https://h/x', { timeoutMs: 20 });
    const assertion = expect(p).rejects.toThrow('Network request failed');
    await jest.advanceTimersByTimeAsync(20 + 5000);
    await assertion;
  });

  it('still honours a native response that arrives within the grace window', async () => {
    req.mockImplementationOnce(
      () =>
        new Promise((resolve) =>
          setTimeout(() => resolve({ type: 'response', status: 200, headers: {}, bodyBase64: b64('ok') }), 4000),
        ),
    );
    const p = trustedFetch('https://h/x', { timeoutMs: 20 });
    await jest.advanceTimersByTimeAsync(4100);
    const res = await p;
    expect(res.status).toBe(200);
    expect(await res.text()).toBe('ok');
  });
});

describe('trustedFetch redirect handling', () => {
  const ok200 = { type: 'response', status: 200, headers: {}, bodyBase64: b64('done') };
  const redirectTo = (location: string, status = 302) => ({
    type: 'response',
    status,
    headers: { location },
    bodyBase64: '',
  });

  beforeEach(() => {
    storage.clearAll();
    req.mockReset();
  });

  it('follows a same-origin redirect and preserves the Authorization header', async () => {
    mockSequence([redirectTo('https://cloud.example.com/next'), ok200]);
    const res = await trustedFetch('https://cloud.example.com/start', {
      headers: { Authorization: 'Basic abc' },
    });
    expect(res.status).toBe(200);
    expect(req).toHaveBeenCalledTimes(2);
    expect(req).toHaveBeenLastCalledWith(
      expect.objectContaining({ url: 'https://cloud.example.com/next', headers: expect.objectContaining({ Authorization: 'Basic abc' }) }),
    );
  });

  it('strips Authorization when the redirect crosses origins', async () => {
    mockSequence([redirectTo('https://evil.example.net/harvest'), ok200]);
    const res = await trustedFetch('https://cloud.example.com/start', {
      headers: { Authorization: 'Basic abc', 'x-other': 'kept' },
    });
    expect(res.status).toBe(200);
    const secondCall = req.mock.calls[1][0];
    expect(secondCall.headers.Authorization).toBeUndefined();
    expect(secondCall.headers['x-other']).toBe('kept');
  });

  it('strips cookies too when the redirect crosses origins', async () => {
    mockSequence([redirectTo('https://evil.example.net/harvest'), ok200]);
    await trustedFetch('https://cloud.example.com/start', {
      headers: { Cookie: 'nc_session=secret', 'x-other': 'kept' },
    });
    const secondCall = req.mock.calls[1][0];
    expect(secondCall.headers.Cookie).toBeUndefined();
    expect(secondCall.headers['x-other']).toBe('kept');
  });

  it('blocks a redirect downgrading https to cleartext http without consent', async () => {
    mockSequence([redirectTo('http://cloud.example.com/downgrade')]);
    await expect(trustedFetch('https://cloud.example.com/start')).rejects.toBeInstanceOf(CleartextNotConsentedError);
    expect(req).toHaveBeenCalledTimes(1);
  });

  it('follows an https downgrade redirect when cleartext was consented', async () => {
    addCleartextConsent('cloud.example.com:80');
    mockSequence([redirectTo('http://cloud.example.com/downgrade'), ok200]);
    const res = await trustedFetch('https://cloud.example.com/start');
    expect(res.status).toBe(200);
    expect(req).toHaveBeenCalledTimes(2);
  });

  it('converts POST to GET on 303 and drops the body', async () => {
    mockSequence([redirectTo('https://cloud.example.com/next', 303), ok200]);
    await trustedFetch('https://cloud.example.com/start', { method: 'POST', body: 'payload' });
    expect(req).toHaveBeenLastCalledWith(
      expect.objectContaining({ method: 'GET', bodyBase64: undefined }),
    );
  });

  it('preserves PROPFIND and its XML body on 301 and 302 redirects', async () => {
    for (const status of [301, 302]) {
      req.mockReset();
      mockSequence([redirectTo('https://cloud.example.com/next', status), ok200]);
      await trustedFetch('https://cloud.example.com/start', { method: 'PROPFIND', body: '<propfind/>' });
      expect(req).toHaveBeenLastCalledWith(
        expect.objectContaining({ method: 'PROPFIND', bodyBase64: b64('<propfind/>') }),
      );
    }
  });

  it('converts even PROPFIND to a bodyless GET on 303 See Other (RFC 7231)', async () => {
    mockSequence([redirectTo('https://cloud.example.com/next', 303), ok200]);
    await trustedFetch('https://cloud.example.com/start', { method: 'PROPFIND', body: '<propfind/>' });
    expect(req).toHaveBeenLastCalledWith(
      expect.objectContaining({ method: 'GET', bodyBase64: undefined }),
    );
  });

  it('preserves HEAD on 303 — a size probe must not become a download', async () => {
    mockSequence([redirectTo('https://cloud.example.com/file', 303), ok200]);
    await trustedFetch('https://cloud.example.com/probe', { method: 'HEAD' });
    expect(req).toHaveBeenLastCalledWith(expect.objectContaining({ method: 'HEAD' }));
  });

  it('drops content headers when a POST is rewritten to a bodyless GET', async () => {
    mockSequence([redirectTo('https://cloud.example.com/next', 302), ok200]);
    await trustedFetch('https://cloud.example.com/start', {
      method: 'POST',
      body: 'payload',
      headers: { 'Content-Type': 'application/xml', 'Content-Length': '7', 'x-keep': 'yes' },
    });
    const second = req.mock.calls[1][0];
    expect(second.method).toBe('GET');
    expect(second.bodyBase64).toBeUndefined();
    expect(second.headers['Content-Type']).toBeUndefined();
    expect(second.headers['Content-Length']).toBeUndefined();
    expect(second.headers['x-keep']).toBe('yes');
  });

  it('preserves method and body on 307', async () => {
    mockSequence([redirectTo('https://cloud.example.com/next', 307), ok200]);
    await trustedFetch('https://cloud.example.com/start', { method: 'PROPFIND', body: 'payload' });
    expect(req).toHaveBeenLastCalledWith(
      expect.objectContaining({ method: 'PROPFIND', bodyBase64: b64('payload') }),
    );
  });

  it('bounds redirect loops and returns the last 3xx response', async () => {
    mockSequence(Array(10).fill(redirectTo('https://cloud.example.com/loop')));
    const res = await trustedFetch('https://cloud.example.com/loop');
    expect(res.status).toBe(302);
    expect(req.mock.calls.length).toBeLessThanOrEqual(7);
  });

  it('resolves relative Location headers against the current URL', async () => {
    mockSequence([redirectTo('/rel/path'), ok200]);
    const res = await trustedFetch('https://cloud.example.com/start');
    expect(res.status).toBe(200);
    expect(req).toHaveBeenLastCalledWith(expect.objectContaining({ url: 'https://cloud.example.com/rel/path' }));
  });

  it('re-validates cert trust per hop — untrusted redirect target surfaces', async () => {
    mockSequence([
      redirectTo('https://other.example.net/x'),
      { type: 'untrusted_cert', host: 'other.example.net:443', sha256: 'AA', subject: 's', issuer: 'i', notBefore: '', notAfter: '' },
    ]);
    await expect(trustedFetch('https://cloud.example.com/start')).rejects.toBeInstanceOf(UntrustedCertError);
  });
});
