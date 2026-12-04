import { __scrubForTests as scrub } from '@/utils/logger';

declare const __DEV__: boolean;

function withDev(dev: boolean, fn: () => void) {
  const prev = (global as any).__DEV__;
  (global as any).__DEV__ = dev;
  try {
    fn();
  } finally {
    (global as any).__DEV__ = prev;
  }
}

describe('logger URL scrubbing', () => {
  it('strips userinfo even in dev', () => {
    withDev(true, () => {
      expect(scrub('GET https://john:secret@cloud.example.com/x')).toBe('GET https://cloud.example.com/x');
    });
  });

  it('strips query strings and fragments even in dev (token-bearing feed links)', () => {
    withDev(true, () => {
      expect(scrub('https://feed.example.com/cal.ics?token=abc123#frag')).toBe('https://feed.example.com/cal.ics');
    });
  });

  it('keeps host and DAV user visible in dev for debugging', () => {
    withDev(true, () => {
      expect(scrub('https://cloud.example.com/remote.php/dav/calendars/john/work/')).toBe(
        'https://cloud.example.com/remote.php/dav/calendars/john/work/',
      );
    });
  });

  it('redacts the host in release', () => {
    withDev(false, () => {
      expect(scrub('https://cloud.example.com/remote.php/dav/x')).toBe('https://<host>/remote.php/dav/x');
    });
  });

  it('redacts the DAV user segment in release', () => {
    withDev(false, () => {
      expect(scrub('https://cloud.example.com/remote.php/dav/calendars/john/work/')).toBe(
        'https://<host>/remote.php/dav/calendars/<user>/work/',
      );
    });
  });

  it('redacts relative hrefs user segment in release (delete-object logs)', () => {
    withDev(false, () => {
      expect(scrub('/remote.php/dav/calendars/john/work/ev.ics')).toBe(
        '/remote.php/dav/calendars/<user>/work/ev.ics',
      );
    });
  });

  it('still strips credentials and query in release', () => {
    withDev(false, () => {
      expect(scrub('https://u:p@cloud.example.com/cal.ics?token=x')).toBe('https://<host>/cal.ics');
    });
  });

  it('leaves non-URL text untouched', () => {
    withDev(false, () => {
      expect(scrub('sync failed after 3 attempts')).toBe('sync failed after 3 attempts');
    });
  });

  it('handles multiple urls in one message', () => {
    withDev(false, () => {
      const out = scrub('from https://a.example.com/x to https://b.example.com/y');
      expect(out).toBe('from https://<host>/x to https://<host>/y');
    });
  });
});
