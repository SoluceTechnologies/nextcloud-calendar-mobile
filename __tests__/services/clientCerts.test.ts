import {
  getClientCertAliases,
  getClientCertAlias,
  setClientCertAlias,
  removeClientCertAlias,
  pushClientCertsToNative,
  refusedClientCertHost,
} from '@/services/shared/clientCerts';
import { Platform } from 'react-native';
import { HttpError } from '@/services/shared/errors';
import { storage } from '@/storage';
import { TlsTrust } from '@/services/shared/nativeTlsTrust';

const realPlatform = Platform.OS;
const setPlatform = (os: string) => Object.defineProperty(Platform, 'OS', { value: os, configurable: true });

describe('clientCerts', () => {
  beforeEach(() => {
    storage.clearAll();
    jest.clearAllMocks();
    setPlatform('android');
  });

  afterAll(() => setPlatform(realPlatform));

  it('never calls the native module on iOS, which has no client certificate support', () => {
    setPlatform('ios');
    storage.set('client_cert_aliases', JSON.stringify({ 'a:443': 'one' }));
    pushClientCertsToNative();
    setClientCertAlias('b:443', 'two');
    removeClientCertAlias('a:443');
    expect(TlsTrust.setClientCertAliases).not.toHaveBeenCalled();
    expect(getClientCertAliases()).toEqual({ 'b:443': 'two' });
  });

  it('stores one alias per host, persists it and pushes the map to native', () => {
    setClientCertAlias('cloud.example:443', 'phone');
    setClientCertAlias('other.example:8443', 'laptop');
    setClientCertAlias('cloud.example:443', 'phone-2027');
    expect(getClientCertAlias('cloud.example:443')).toBe('phone-2027');
    expect(getClientCertAliases()).toEqual({ 'cloud.example:443': 'phone-2027', 'other.example:8443': 'laptop' });
    expect(TlsTrust.setClientCertAliases).toHaveBeenLastCalledWith({
      'cloud.example:443': 'phone-2027',
      'other.example:8443': 'laptop',
    });
  });

  it('removes a host and leaves the others', () => {
    setClientCertAlias('a:443', 'one');
    setClientCertAlias('b:443', 'two');
    removeClientCertAlias('a:443');
    expect(getClientCertAliases()).toEqual({ 'b:443': 'two' });
    expect(TlsTrust.setClientCertAliases).toHaveBeenLastCalledWith({ 'b:443': 'two' });
  });

  it('does not push when removing a host it does not know', () => {
    removeClientCertAlias('unknown:443');
    expect(TlsTrust.setClientCertAliases).not.toHaveBeenCalled();
  });

  it('pushes the persisted map at startup', () => {
    storage.set('client_cert_aliases', JSON.stringify({ 'a:443': 'one' }));
    pushClientCertsToNative();
    expect(TlsTrust.setClientCertAliases).toHaveBeenLastCalledWith({ 'a:443': 'one' });
  });

  it('treats a 403 as a refused certificate only when one is set for the host', () => {
    expect(refusedClientCertHost(new HttpError(403, 'validateCredentials'), 'https://cloud.example')).toBeNull();
    setClientCertAlias('cloud.example:443', 'phone');
    expect(refusedClientCertHost(new HttpError(403, 'validateCredentials'), 'https://cloud.example')).toBe('cloud.example:443');
    expect(refusedClientCertHost(new HttpError(401, 'validateCredentials'), 'https://cloud.example')).toBeNull();
    expect(refusedClientCertHost(new Error('403'), 'https://cloud.example')).toBeNull();
    expect(refusedClientCertHost(new HttpError(403, 'validateCredentials'), 'https://other.example')).toBeNull();
  });
});
