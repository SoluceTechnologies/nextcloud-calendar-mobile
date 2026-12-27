import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useTheme } from 'expo-router';
import { Eye, EyeOff, LogIn, QrCode } from 'lucide-react-native';

import { Button, IconButton, Stack, TextField, Typography } from '@/ui/components';
import { exchangeOneTimeToken } from '@/services/nextcloud/nextcloud';
import { describeMutationError, HttpError } from '@/services/shared/errors';
import { useReconnectAccount } from '../hooks/useMutateAccount';
import { useCertTrust } from '../hooks/useCertTrust';
import { useClientCert } from '../hooks/useClientCert';
import { useCleartextConsent } from '../hooks/useCleartextConsent';
import { AccountFieldError, type FieldErrors } from '../utils/account';
import { loginWithBrowser } from '../utils/browserLogin';
import { QrLoginScanner, type NcLoginData } from './QrLoginScanner';
import { CertTrustSheet } from './CertTrustSheet';
import { ClientCertSheet } from './ClientCertSheet';
import { CleartextConsentSheet } from './CleartextConsentSheet';
import type { Account } from '@/types';

interface Props {
  account: Account;
  lost: boolean;
  style?: object;
}

export function AccountReconnectForm({ account, lost, style }: Props) {
  const { t } = useTranslation();
  const theme = useTheme();
  const reconnect = useReconnectAccount(account);

  const [appPassword, setAppPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [showScanner, setShowScanner] = useState(false);
  const [errors, setErrors] = useState<FieldErrors>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const [exchanging, setExchanging] = useState(false);
  const [browserLoginRunning, setBrowserLoginRunning] = useState(false);

  const certTrust = useCertTrust();
  const clientCert = useClientCert();
  const cleartextConsent = useCleartextConsent();
  const lastAttempt = useRef<() => void>(undefined);
  const attemptWithClientCert = useRef<() => void>(undefined);

  const withServerPrompts = <T,>(attempt: () => Promise<T>) =>
    cleartextConsent.run(async () => clientCert.run(async () => certTrust.run(attempt)));

  function retryWith(attempt: () => void, withClientCert = attempt) {
    lastAttempt.current = attempt;
    attemptWithClientCert.current = withClientCert;
  }

  async function submit(password: string, username?: string, ownsAppPassword = false) {
    setErrors({});
    setFormError(null);
    setDone(false);
    retryWith(() => submit(password, username, ownsAppPassword));
    try {
      const ok = await withServerPrompts(async () => {
        await reconnect.mutateAsync({ appPassword: password, username, ownsAppPassword });
        return true;
      });
      if (!ok) return;
      setAppPassword('');
      setDone(true);
    } catch (error) {
      if (error instanceof AccountFieldError) {
        setErrors(error.fields);
        if (error.fields.username) {
          setFormError(t(`settings.account.errors.${error.fields.username}`));
        }
      } else {
        setFormError(describeMutationError(error));
      }
    }
  }

  function handleTrustCert() {
    certTrust.confirm();
    lastAttempt.current?.();
  }

  async function handleChooseClientCert() {
    if (await clientCert.choose()) attemptWithClientCert.current?.();
  }

  function handleConsentCleartext() {
    cleartextConsent.confirm();
    lastAttempt.current?.();
  }

  async function handleBrowserLogin() {
    setFormError(null);
    setDone(false);
    retryWith(handleBrowserLogin, () => submit(account.appPassword, undefined, account.ownsAppPassword));
    setBrowserLoginRunning(true);
    let loginData: NcLoginData | null | undefined;
    try {
      loginData = await withServerPrompts(() => loginWithBrowser(account.baseUrl));
    } catch (error) {
      setFormError(describeMutationError(error));
    }
    if (loginData) await handleLoginData(loginData);
    setBrowserLoginRunning(false);
  }

  async function handleLoginData(data: NcLoginData) {
    setShowScanner(false);
    if (!data.oneTime) {
      await submit(data.password, data.user, true);
      return;
    }

    setFormError(null);
    retryWith(() => handleLoginData(data));
    setExchanging(true);
    try {
      const password = await withServerPrompts(() => exchangeOneTimeToken({
        baseUrl: data.server,
        username: data.user,
        oneTimeToken: data.password,
      }));
      setExchanging(false);
      if (!password) return;
      await submit(password, data.user, true);
    } catch (error) {
      setExchanging(false);
      const status = error instanceof HttpError ? error.status : undefined;
      setFormError(
        status === 401 || status === 403
          ? t('setup.errors.qrOneTimeExpired')
          : describeMutationError(error),
      );
    }
  }

  const busy = reconnect.isPending || exchanging || browserLoginRunning;

  if (!lost && !done) return null;

  return (
    <Stack card gap={12} padding={16} hAlign="stretch" style={style}>
      <Typography variant="body1">{t('settings.account.connection')}</Typography>
      {done ? null : (
        <Typography variant="caption" color="danger">
          {t('settings.account.connectionLost')}
        </Typography>
      )}
      <Typography variant="caption" color="secondary">
        {t('settings.account.reconnectHint')}
      </Typography>

      <Button
        testID="account-reconnect-browser"
        variant="primary"
        title={t('settings.account.loginBrowser')}
        icon={<LogIn size={20} color="#fff" />}
        loading={browserLoginRunning}
        disabled={busy}
        onPress={handleBrowserLogin}
      />

      <TextField
        testID="account-reconnect-password"
        label={t('settings.account.appPassword')}
        value={appPassword}
        onChangeText={(value) => { setAppPassword(value); setDone(false); }}
        secureTextEntry={!showPassword}
        autoCapitalize="none"
        autoCorrect={false}
        error={errors.appPassword ? t(`settings.account.errors.${errors.appPassword}`) : undefined}
        right={
          <IconButton variant="plain" size={36} onPress={() => setShowPassword((v) => !v)}>
            {showPassword
              ? <EyeOff size={20} color={theme.colors.textTertiary} />
              : <Eye size={20} color={theme.colors.textTertiary} />}
          </IconButton>
        }
      />

      {formError ? <Typography variant="caption" color="danger">{formError}</Typography> : null}
      {done ? (
        <Typography testID="account-reconnect-success" variant="caption" color="primary">{t('settings.account.reconnected')}</Typography>
      ) : null}

      <Button
        testID="account-reconnect-submit"
        variant="secondary"
        title={t('settings.account.reconnect')}
        loading={reconnect.isPending && !browserLoginRunning}
        disabled={busy || !appPassword.trim()}
        onPress={() => submit(appPassword)}
      />

      <Button
        variant="ghost"
        title={t('settings.account.scanQr')}
        icon={<QrCode size={20} color={theme.colors.primary} />}
        disabled={busy}
        onPress={() => setShowScanner(true)}
      />

      <QrLoginScanner
        visible={showScanner}
        onClose={() => setShowScanner(false)}
        onScanned={handleLoginData}
      />

      <ClientCertSheet
        error={clientCert.pending}
        notChosen={clientCert.notChosen}
        onChoose={handleChooseClientCert}
        onInstall={clientCert.install}
        onCancel={clientCert.dismiss}
      />
      <CertTrustSheet
        error={certTrust.pending}
        onTrust={handleTrustCert}
        onCancel={certTrust.dismiss}
      />

      <CleartextConsentSheet
        error={cleartextConsent.pending}
        onConfirm={handleConsentCleartext}
        onCancel={cleartextConsent.dismiss}
      />
    </Stack>
  );
}
