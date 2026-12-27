import { renderHook, act } from '@testing-library/react-native';
import { useClientCert } from '@/features/account/hooks/useClientCert';
import { ClientCertRequiredError } from '@/services/shared/trustedFetch';
import { TlsTrust } from '@/services/shared/nativeTlsTrust';
import { getClientCertAlias, setClientCertAlias } from '@/services/shared/clientCerts';
import { HttpError } from '@/services/shared/errors';
import { storage } from '@/storage';

const chooser = TlsTrust.chooseClientCertificate as jest.Mock;
const certRequired = () => new ClientCertRequiredError({ type: 'client_cert_required', host: 'h:443', reason: 'missing' });

describe('useClientCert', () => {
  beforeEach(() => {
    storage.clearAll();
    jest.clearAllMocks();
  });

  it('captures the error, stores the chosen alias, then the retry succeeds', async () => {
    chooser.mockResolvedValueOnce('agent');
    const { result } = renderHook(() => useClientCert());
    let attempts = 0;
    const attempt = jest.fn(async () => {
      attempts++;
      if (attempts === 1) throw certRequired();
      return 'done';
    });

    let outcome: string | undefined;
    await act(async () => {
      outcome = await result.current.run('https://h', attempt);
    });
    expect(outcome).toBeUndefined();
    expect(result.current.pending).toMatchObject({ host: 'h:443', reason: 'missing' });

    let chosen = false;
    await act(async () => {
      chosen = await result.current.choose();
    });
    expect(chosen).toBe(true);
    expect(chooser).toHaveBeenCalledWith('h:443');
    expect(getClientCertAlias('h:443')).toBe('agent');
    expect(result.current.pending).toBeNull();

    await act(async () => {
      outcome = await result.current.run('https://h', attempt);
    });
    expect(outcome).toBe('done');
  });

  it('keeps the sheet open and flags it when the user picks nothing', async () => {
    chooser.mockResolvedValueOnce(null);
    const { result } = renderHook(() => useClientCert());
    await act(async () => {
      await result.current.run('https://h', async () => {
        throw certRequired();
      });
    });

    let chosen = true;
    await act(async () => {
      chosen = await result.current.choose();
    });
    expect(chosen).toBe(false);
    expect(getClientCertAlias('h:443')).toBeUndefined();
    expect(result.current.pending).toMatchObject({ host: 'h:443' });
    expect(result.current.notChosen).toBe(true);

    act(() => result.current.dismiss());
    expect(result.current.pending).toBeNull();
    expect(result.current.notChosen).toBe(false);
  });

  it('opens the system certificate installer', () => {
    const { result } = renderHook(() => useClientCert());
    act(() => result.current.install());
    expect(TlsTrust.openCertificateInstaller).toHaveBeenCalledTimes(1);
  });

  it.each([400, 403])('shows a refused certificate when the server answers %i to it', async (status) => {
    setClientCertAlias('h:443', 'agent');
    const { result } = renderHook(() => useClientCert());
    let outcome: string | undefined = 'untouched';
    await act(async () => {
      outcome = await result.current.run('https://h', async () => {
        throw new HttpError(status, 'validateCredentials');
      });
    });
    expect(outcome).toBeUndefined();
    expect(result.current.pending).toMatchObject({ host: 'h:443', reason: 'refused' });
  });

  it('leaves a 403 alone when no certificate is set for the host', async () => {
    const { result } = renderHook(() => useClientCert());
    await expect(
      act(async () => {
        await result.current.run('https://h', async () => {
          throw new HttpError(403, 'validateCredentials');
        });
      }),
    ).rejects.toThrow('403');
    expect(result.current.pending).toBeNull();
  });

  it('rethrows other errors', async () => {
    const { result } = renderHook(() => useClientCert());
    await expect(
      act(async () => {
        await result.current.run('https://h', async () => {
          throw new Error('boom');
        });
      }),
    ).rejects.toThrow('boom');
    expect(result.current.pending).toBeNull();
  });
});
