import { trustedFetch, UntrustedCertError, CleartextNotConsentedError, ClientCertRequiredError } from '@/services/shared/trustedFetch';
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

  it('sends an empty body for a POST without one, which Android rejects as bodyless', async () => {
    req.mockResolvedValueOnce({ type: 'response', status: 200, headers: {}, bodyBase64: '' });
    await trustedFetch('https://h/index.php/login/v2', { method: 'POST' });
    expect(req.mock.calls[0][0].bodyBase64).toBe('');
  });

  it('sends no body for a GET', async () => {
    req.mockResolvedValueOnce({ type: 'response', status: 200, headers: {}, bodyBase64: '' });
    await trustedFetch('https://h/status.php');
    expect(req.mock.calls[0][0].bodyBase64).toBeUndefined();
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

  it('names the server as the account does, not as the native module does', async () => {
    req.mockResolvedValue({ type: 'client_cert_required', host: '2001:db8::1:443', reason: 'missing' });
    await expect(trustedFetch('https://[2001:db8::1]/x')).rejects.toMatchObject({ host: '[2001:db8::1]:443' });
  });

  it('throws ClientCertRequiredError on client_cert_required and does not retry it', async () => {
    req.mockResolvedValue({ type: 'client_cert_required', host: 'h:443', reason: 'unavailable' });
    await expect(trustedFetch('https://h/x', { maxRetries: 3 })).rejects.toBeInstanceOf(ClientCertRequiredError);
    expect(req).toHaveBeenCalledTimes(1);
    await expect(trustedFetch('https://h/x')).rejects.toMatchObject({ host: 'h:443', reason: 'unavailable' });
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

  it('does not retry a conditional write after an ambiguous network failure', async () => {
    req.mockClear();
    req.mockRejectedValue(new Error('timeout'));
    await expect(
      trustedFetch('https://h/x', { method: 'PUT', headers: { 'If-Match': '"v1"' }, maxRetries: 2 }),
    ).rejects.toThrow('Network request failed');
    expect(req).toHaveBeenCalledTimes(1);
    req.mockReset();
  });

  it('does not retry a conditional write the server may have applied', async () => {
    mockSequence([
      { type: 'response', status: 504, headers: {}, bodyBase64: '' },
      { type: 'response', status: 412, headers: {}, bodyBase64: '' },
    ]);
    const res = await trustedFetch('https://h/x', { method: 'PUT', headers: { 'If-Match': '"v1"' }, maxRetries: 2 });
    expect(res.status).toBe(504);
    expect(req).toHaveBeenCalledTimes(1);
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
