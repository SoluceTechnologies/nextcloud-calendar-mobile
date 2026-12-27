import { renderHook, act } from '@testing-library/react-native';
import { useClientCert } from '@/features/account/hooks/useClientCert';
import { ClientCertRequiredError } from '@/services/shared/trustedFetch';
import { TlsTrust } from '@/services/shared/nativeTlsTrust';
import { getClientCertAlias } from '@/services/shared/clientCerts';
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
      outcome = await result.current.run(attempt);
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
      outcome = await result.current.run(attempt);
    });
    expect(outcome).toBe('done');
  });

  it('keeps the sheet open and flags it when the user picks nothing', async () => {
    chooser.mockResolvedValueOnce(null);
    const { result } = renderHook(() => useClientCert());
    await act(async () => {
      await result.current.run(async () => {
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

  it('retries once when the choose button is pressed twice', async () => {
    let pick: (alias: string) => void = () => undefined;
    chooser.mockReturnValueOnce(new Promise((resolve) => { pick = resolve; }));
    const { result } = renderHook(() => useClientCert());
    await act(async () => {
      await result.current.run(async () => { throw certRequired(); });
    });

    let outcomes: boolean[] = [];
    await act(async () => {
      const presses = Promise.all([result.current.choose(), result.current.choose()]);
      pick('agent');
      outcomes = await presses;
    });
    expect(chooser).toHaveBeenCalledTimes(1);
    expect(outcomes).toEqual([true, false]);
    expect(result.current.pending).toBeNull();
  });

  it('treats a system picker that cannot open as nothing chosen', async () => {
    chooser.mockRejectedValueOnce(new Error('NO_ACTIVITY'));
    const { result } = renderHook(() => useClientCert());
    await act(async () => {
      await result.current.run(async () => { throw certRequired(); });
    });
    await act(async () => { await result.current.choose(); });
    expect(result.current.pending).not.toBeNull();
    expect(result.current.notChosen).toBe(true);
  });

  it('rethrows other errors', async () => {
    const { result } = renderHook(() => useClientCert());
    await expect(
      act(async () => {
        await result.current.run(async () => {
          throw new Error('boom');
        });
      }),
    ).rejects.toThrow('boom');
    expect(result.current.pending).toBeNull();
  });
});
