// Central logger with URL scrubbing.
//
// Server URLs end up in logs all over the sync layer, and they are sensitive:
// the hostname identifies the user's server, hrefs embed the username
// (`/remote.php/dav/calendars/<user>/…`), and feed or public-link URLs can
// carry tokens in their query string. logcat is readable on shared or rooted
// devices, so release builds must not write any of that.
//
// Scrubbing rules:
//   - always: userinfo (`user:pass@`) and query/fragment are stripped — those
//     are never safe to log, even in development;
//   - release builds only: the host is redacted to `<host>` and the user
//     segment of DAV paths to `<user>` — keeping enough structure to debug
//     without identifying anyone;
//   - Error objects pass through untouched so stack traces survive.
//
// Use exactly like console: log/warn/error/info.

declare const __DEV__: boolean;

function scrubText(text: string): string {
  // strip userinfo and query/fragment — always, even in dev
  let out = text.replace(/(https?:\/\/)[^/\s?#]*@/g, '$1');
  out = out.replace(/(https?:\/\/[^\s?#]+)[?#][^\s]*/g, '$1');
  if (!__DEV__) {
    // redact host in absolute URLs
    out = out.replace(/(https?:\/\/)[^/\s]+/g, '$1<host>');
    // redact the user segment of DAV-ish paths (absolute or relative)
    out = out.replace(/(\/(?:remote\.php\/dav\/)?(?:calendars|principals|users|addressbooks)\/)[^/\s]+/g, '$1<user>');
  }
  return out;
}

function scrubArgs(args: unknown[]): unknown[] {
  return args.map((a) => (typeof a === 'string' ? scrubText(a) : a));
}

export const logger = {
  log: (...args: unknown[]) => console.log(...scrubArgs(args)),
  info: (...args: unknown[]) => console.info(...scrubArgs(args)),
  warn: (...args: unknown[]) => console.warn(...scrubArgs(args)),
  error: (...args: unknown[]) => console.error(...scrubArgs(args)),
};

export const __scrubForTests = scrubText;
