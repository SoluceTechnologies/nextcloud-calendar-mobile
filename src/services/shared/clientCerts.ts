import { Platform } from 'react-native';
import { useMMKVObject } from 'react-native-mmkv';
import { storage } from '@/storage';
import { TlsTrust } from './nativeTlsTrust';

const KEY = 'client_cert_aliases';
type AliasMap = Record<string, string>;

export function getClientCertAliases(): AliasMap {
  const raw = storage.getString(KEY);
  return raw ? (JSON.parse(raw) as AliasMap) : {};
}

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

export function useClientCertAlias(host: string | undefined): string | undefined {
  const [aliases] = useMMKVObject<AliasMap>(KEY, storage);
  return host ? aliases?.[host] : undefined;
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

let choosing = false;

export async function chooseClientCert(host: string): Promise<boolean> {
  if (choosing) return false;
  choosing = true;
  try {
    const alias = await TlsTrust.chooseClientCertificate(host);
    if (!alias) return false;
    setClientCertAlias(host, alias);
    return true;
  } catch {
    return false;
  } finally {
    choosing = false;
  }
}
