// QW3: raw btoa throws outside Latin-1 — passwords with accents or Cyrillic
// made login impossible. basicAuth must encode UTF-8 first (RFC 7617).
import { basicAuth } from '../../src/services/shared/basicAuth';

function decode(header: string): string {
  const b64 = header.replace('Basic ', '');
  const binary = atob(b64);
  const bytes = Uint8Array.from(binary, (c) => c.charCodeAt(0));
  return new TextDecoder().decode(bytes);
}

describe('basicAuth', () => {
  it('encodes latin-1 credentials identically to legacy btoa', () => {
    expect(basicAuth('user', 'pass123')).toBe('Basic ' + btoa('user:pass123'));
  });

  it('does not throw on accented passwords', () => {
    expect(() => basicAuth('user', 'éèêü')).not.toThrow();
    expect(decode(basicAuth('user', 'éèêü'))).toBe('user:éèêü');
  });

  it('does not throw on cyrillic or CJK passwords', () => {
    expect(decode(basicAuth('user', 'пароль'))).toBe('user:пароль');
    expect(decode(basicAuth('user', '密码'))).toBe('user:密码');
  });

  it('round-trips the exact UTF-8 byte sequence servers expect', () => {
    // é in UTF-8 is 0xC3 0xA9 — the base64 must encode those bytes, not Latin-1
    const b64 = basicAuth('u', 'é').replace('Basic ', '');
    const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
    expect(Array.from(bytes)).toEqual([0x75, 0x3a, 0xc3, 0xa9]); // "u:" + é
  });
});
