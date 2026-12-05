import { utf8ToBase64 } from './base64';

export function basicAuth(username: string, secret: string): string {
  return 'Basic ' + utf8ToBase64(`${username}:${secret}`);
}
