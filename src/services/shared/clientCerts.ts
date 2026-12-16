import { Platform } from 'react-native';
import { storage } from '@/storage';
import { TlsTrust } from './nativeTlsTrust';
import { HttpError } from './errors';
import { hostKeyFromUrl } from './certPins';

const KEY = 'client_cert_aliases';
type AliasMap = Record<string, string>;

export function getClientCertAliases(): AliasMap {
  const raw = storage.getString(KEY);
  return raw ? (JSON.parse(raw) as AliasMap) : {};
}

// Client certificates come from the Android KeyChain; the iOS module has no
// setClientCertAliases, so calling it there would throw.
function pushToNative(map: AliasMap): void {
  if (Platform.OS !== 'android') return;
  TlsTrust.setClientCertAliases(map);
}

function save(map: AliasMap): void {
  storage.set(KEY, JSON.stringify(map));
  pushToNative(map);
}

export function getClientCertAlias(host: string): string | undefined {
  return getClientCertAliases()[host];
}

export function setClientCertAlias(host: string, alias: string): void {
  save({ ...getClientCertAliases(), [host]: alias });
}

export function removeClientCertAlias(host: string): void {
  const map = getClientCertAliases();
  if (!(host in map)) return;
  delete map[host];
  save(map);
}

export function pushClientCertsToNative(): void {
  pushToNative(getClientCertAliases());
}

export function refusedClientCertHost(error: unknown, baseUrl: string): string | null {
  if (!(error instanceof HttpError) || error.status !== 403) return null;
  let host: string;
  try {
    host = hostKeyFromUrl(baseUrl);
  } catch {
    return null;
  }
  return getClientCertAlias(host) ? host : null;
}
