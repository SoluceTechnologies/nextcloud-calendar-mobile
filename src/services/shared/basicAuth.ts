import { utf8ToBase64 } from './base64';

/**
 * Single source for HTTP Basic authorization headers.
 *
 * The previous per-file copies used raw `btoa`, which throws on any input
 * outside Latin-1 — a password containing é, ü, кириллица or CJK made login
 * impossible with a confusing low-level error. UTF-8 encoding first is the
 * behavior every server expects (RFC 7617).
 */
export function basicAuth(username: string, secret: string): string {
  return 'Basic ' + utf8ToBase64(`${username}:${secret}`);
}
