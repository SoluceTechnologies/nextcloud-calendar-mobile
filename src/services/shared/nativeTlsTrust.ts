import { requireNativeModule } from 'expo';

export type NativeRequest = {
  url: string;
  method: string;
  headers: Record<string, string>;
  bodyBase64?: string;
  timeoutMs: number;
  maxBodyBytes?: number;
};

export type NativeResult =
  | {
      type: 'response';
      status: number;
      headers: Record<string, string>;
      bodyBase64: string;
    }
  | {
      type: 'untrusted_cert';
      host: string;
      sha256: string;
      subject: string;
      issuer: string;
      notBefore: string;
      notAfter: string;
    }
  | {
      type: 'client_cert_required';
      host: string;
      reason: ClientCertRequiredReason;
    };

export type ClientCertRequiredReason = 'missing' | 'unavailable' | 'refused';

export interface TlsTrustNative {
  setPins(pins: Record<string, string[]>): void;
  request(params: NativeRequest): Promise<NativeResult>;
  setClientCertAliases(aliases: Record<string, string>): void;
  chooseClientCertificate(host: string): Promise<string | null>;
  openCertificateInstaller(): boolean;
}

export const TlsTrust: TlsTrustNative = requireNativeModule<TlsTrustNative>('TlsTrust');
