import { useRef, useState } from 'react';
import * as Crypto from 'expo-crypto';
import { StyleSheet, KeyboardAvoidingView, ScrollView, type TextInput } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { QrCode, Eye, EyeOff, LogIn } from 'lucide-react-native';
import { useRouter, useTheme } from 'expo-router';
import { validateCredentials } from '@/services/nextcloud/caldav';
import { HttpError, describeMutationError } from '@/services/shared/errors';
import { getAccounts, refreshAccounts, useAccounts } from '@/hooks/useAccounts';
import { saveAccount, setActiveAccountId } from '@/services/nextcloud/auth';
import { fetchUserInfo, exchangeOneTimeToken } from '@/services/nextcloud/nextcloud';
import { useAccountStore } from '@/stores/accountStore';
import { QrLoginScanner } from '@/features/account/components/QrLoginScanner';
import type { NcLoginData } from '@/features/account/components/QrLoginScanner';
import { CertTrustSheet } from '@/features/account/components/CertTrustSheet';
import { useCertTrust } from '@/features/account/hooks/useCertTrust';
import { ClientCertSheet } from '@/features/account/components/ClientCertSheet';
import { useClientCert } from '@/features/account/hooks/useClientCert';
import { CleartextConsentSheet } from '@/features/account/components/CleartextConsentSheet';
import { useCleartextConsent } from '@/features/account/hooks/useCleartextConsent';
import { loginWithBrowser } from '@/features/account/utils/browserLogin';
import { normalizeServerUrl, serverKey } from '@/features/account/utils/account';
import { maybeUpgradeToHttps } from '@/services/shared/httpsProbe';
import { refusedClientCertHost } from '@/services/shared/clientCerts';
import type { Account } from '@/types';
import { useTranslation } from 'react-i18next';
import { LanguageSheet } from '@/components/LanguageSheet';
import {
  ViewContainer, Stack, Typography, Button, TextField, IconButton, ScreenHeader,
} from '@/ui/components';

export default function SetupScreen() {
  const router = useRouter();
  const theme = useTheme();
  const setStoreId = useAccountStore((s) => s.setActiveAccountId);
  const { t } = useTranslation();
  const canGoBack = useAccounts().length > 1 && router.canGoBack();

  const [baseUrl, setBaseUrl] = useState('');
  const [username, setUsername] = useState('');
  const [appPassword, setAppPassword] = useState('');
  const usernameRef = useRef<TextInput>(null);
  const appPasswordRef = useRef<TextInput>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showPassword, setShowPassword] = useState(false);
  const [showScanner, setShowScanner] = useState(false);
  const [showAppPassword, setShowAppPassword] = useState(false);
  const [browserLoginRunning, setBrowserLoginRunning] = useState(false);

  const certTrust = useCertTrust();
  const clientCert = useClientCert();
  const cleartextConsent = useCleartextConsent();
  const lastAttempt = useRef<() => void>(undefined);

  function describeConnectError(error: unknown): string {
    const status = error instanceof HttpError ? error.status : undefined;
    return status === 401 ? t('setup.errors.invalidCreds')
      : status === 404 ? t('setup.errors.serverNotFound')
      : describeMutationError(error);
  }

  async function connectWith(params: {
    baseUrl: string;
    username: string;
    appPassword: string;
    ownsAppPassword: boolean;
  }) {
    setError(null);
    lastAttempt.current = () => connectWith(params);
    const normalizedUrl = normalizeServerUrl(params.baseUrl);
    setLoading(true);
    try {
      const connected = await cleartextConsent.run(async () => clientCert.run(async () =>
        certTrust.run(async () => {
          const baseUrl = await maybeUpgradeToHttps(normalizedUrl);
          const { davUserId } = await validateCredentials({
            baseUrl,
            username: params.username,
            appPassword: params.appPassword,
          });
          const userInfo = await fetchUserInfo({
            baseUrl,
            username: params.username,
            appPassword: params.appPassword,
            davUserId,
          });
          return { davUserId, userInfo, baseUrl };
        }),
      ));

      if (!connected) return;

      const alreadyConnected = getAccounts().some((existing) =>
        serverKey(existing.baseUrl) === serverKey(connected.baseUrl) && existing.davUserId === connected.davUserId);
      if (alreadyConnected) {
        setError(t('setup.errors.alreadyConnected', { location: `${t('settings.title')} › ${t('settings.accounts')}` }));
        return;
      }

      const account: Account = {
        id: Crypto.randomUUID(),
        displayName: connected.userInfo.displayName || params.username,
        baseUrl: connected.baseUrl,
        username: params.username,
        appPassword: params.appPassword,
        ownsAppPassword: params.ownsAppPassword,
        davUserId: connected.davUserId,
        timezone: connected.userInfo.timezone,
        email: connected.userInfo.email,
      };
      await saveAccount(account);
      await setActiveAccountId(account.id);
      setStoreId(account.id);
      await refreshAccounts();
      router.replace('/(tabs)/calendar');
    } catch (e: unknown) {
      const refusedHost = refusedClientCertHost(e, normalizedUrl);
      if (refusedHost) {
        clientCert.showRefused(refusedHost);
        return;
      }
      console.error(e);
      setError(describeConnectError(e));
    } finally {
      setLoading(false);
    }
  }

  async function handleBrowserLogin() {
    if (loading) return;
    if (!baseUrl.trim()) {
      setError(t('setup.errors.required'));
      return;
    }
    setError(null);
    lastAttempt.current = handleBrowserLogin;
    setLoading(true);
    setBrowserLoginRunning(true);
    let loginData: NcLoginData | null | undefined;
    try {
      loginData = await cleartextConsent.run(async () => clientCert.run(async () =>
        certTrust.run(async () => loginWithBrowser(await maybeUpgradeToHttps(normalizeServerUrl(baseUrl)))),
      ));
    } catch (loginError: unknown) {
      const refusedHost = refusedClientCertHost(loginError, normalizeServerUrl(baseUrl));
      if (refusedHost) clientCert.showRefused(refusedHost);
      else setError(describeConnectError(loginError));
    } finally {
      setLoading(false);
    }
    if (loginData) await handleLoginData(loginData);
    setBrowserLoginRunning(false);
  }

  function handleTrustCert() {
    certTrust.confirm();
    lastAttempt.current?.();
  }

  async function handleChooseClientCert() {
    if (await clientCert.choose()) lastAttempt.current?.();
  }

  function handleConsentCleartext() {
    cleartextConsent.confirm();
    lastAttempt.current?.();
  }

  function handleAdd() {
    if (loading) return;
    if (!baseUrl || !username || !appPassword) {
      setError(t('setup.errors.required'));
      return;
    }
    connectWith({ baseUrl, username, appPassword, ownsAppPassword: false });
  }

  async function handleLoginData(data: NcLoginData) {
    setShowScanner(false);
    setBaseUrl(data.server);
    setUsername(data.user);

    if (!data.oneTime) {
      setAppPassword(data.password);
      await connectWith({ baseUrl: data.server, username: data.user, appPassword: data.password, ownsAppPassword: true });
      return;
    }

    setError(null);
    setLoading(true);
    let appPassword: string;
    try {
      appPassword = await exchangeOneTimeToken({
        baseUrl: data.server,
        username: data.user,
        oneTimeToken: data.password,
      });
    } catch (e: unknown) {
      setLoading(false);
      const status = e instanceof HttpError ? e.status : undefined;
      setError(
        status === 401 || status === 403
          ? t('setup.errors.qrOneTimeExpired')
          : describeMutationError(e)
      );
      return;
    }
    setLoading(false);
    setAppPassword(appPassword);
    await connectWith({ baseUrl: data.server, username: data.user, appPassword, ownsAppPassword: true });
  }

  const errorMessage = error
    ? <Typography testID="setup-error" variant="caption" color="danger">{error}</Typography>
    : null;

  return (
    <ViewContainer centered>
      <SafeAreaView style={styles.flex}>
      <ScreenHeader
        onBack={canGoBack ? () => router.back() : undefined}
        right={<LanguageSheet variant="icon" />}
      />
      <KeyboardAvoidingView style={styles.flex} behavior="padding">
        <ScrollView style={styles.flex} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
          <Stack gap={8}>
            <Typography variant="caption" color="primary" weight="700">{t('setup.brand')}</Typography>
            <Typography variant="h2">{t('setup.title')}</Typography>
          </Stack>

          <Stack gap={16} style={styles.section}>
            <TextField
              testID="setup-server-url"
              label={t('setup.serverUrl')}
              placeholder={t('setup.placeholders.serverUrl')}
              autoCapitalize="none"
              autoCorrect={false}
              keyboardType="url"
              value={baseUrl}
              onChangeText={setBaseUrl}
              returnKeyType={showAppPassword ? 'next' : 'go'}
              submitBehavior={showAppPassword ? 'submit' : 'blurAndSubmit'}
              onSubmitEditing={showAppPassword ? () => usernameRef.current?.focus() : handleBrowserLogin}
            />

            <Button
              testID="setup-login-browser"
              variant="primary"
              title={t('setup.loginBrowser')}
              icon={<LogIn size={22} color="#fff" />}
              loading={browserLoginRunning || (loading && !showAppPassword)}
              disabled={loading}
              onPress={handleBrowserLogin}
            />

            {showAppPassword ? null : errorMessage}

            <Button
              variant="secondary"
              title={t('setup.scanQr')}
              icon={<QrCode size={22} color={theme.colors.primary} />}
              disabled={loading}
              onPress={() => setShowScanner(true)}
            />

            <Button
              testID="setup-use-app-password"
              variant="link"
              title={t('setup.useAppPassword')}
              disabled={loading}
              onPress={() => setShowAppPassword((shown) => !shown)}
            />

            {showAppPassword ? (
              <Stack gap={16}>
                <TextField
                  ref={usernameRef}
                  testID="setup-username"
                  label={t('setup.username')}
                  placeholder={t('setup.placeholders.username')}
                  autoCapitalize="none"
                  autoCorrect={false}
                  value={username}
                  onChangeText={setUsername}
                  returnKeyType="next"
                  submitBehavior="submit"
                  onSubmitEditing={() => appPasswordRef.current?.focus()}
                />

                <TextField
                  ref={appPasswordRef}
                  testID="setup-app-password"
                  label={t('setup.appPassword')}
                  placeholder={t('setup.placeholders.appPassword')}
                  secureTextEntry={!showPassword}
                  autoCapitalize="none"
                  autoCorrect={false}
                  value={appPassword}
                  onChangeText={setAppPassword}
                  returnKeyType="go"
                  onSubmitEditing={handleAdd}
                  right={
                    <IconButton variant="plain" size={36} onPress={() => setShowPassword((v) => !v)}>
                      {showPassword
                        ? <EyeOff size={20} color={theme.colors.textTertiary} />
                        : <Eye size={20} color={theme.colors.textTertiary} />}
                    </IconButton>
                  }
                />

                {errorMessage}

                <Button
                  testID="setup-connect"
                  variant="primary"
                  title={t('setup.connect')}
                  loading={loading && !browserLoginRunning}
                  disabled={loading}
                  onPress={handleAdd}
                />

                <Typography variant="caption" color="secondary">{t('setup.hint')}</Typography>
              </Stack>
            ) : null}
          </Stack>
        </ScrollView>
      </KeyboardAvoidingView>

      <Stack padding={[16, 8]}>
        <Typography variant="caption" color="secondary" align="center">{t('setup.footer')}</Typography>
      </Stack>

      </SafeAreaView>

      <QrLoginScanner
        visible={showScanner}
        onClose={() => setShowScanner(false)}
        onScanned={handleLoginData}
      />

      <CertTrustSheet
        error={certTrust.pending}
        onTrust={handleTrustCert}
        onCancel={certTrust.dismiss}
      />

      <ClientCertSheet
        error={clientCert.pending}
        notChosen={clientCert.notChosen}
        onChoose={handleChooseClientCert}
        onInstall={clientCert.install}
        onCancel={clientCert.dismiss}
      />

      <CleartextConsentSheet
        error={cleartextConsent.pending}
        onConfirm={handleConsentCleartext}
        onCancel={cleartextConsent.dismiss}
      />
    </ViewContainer>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  content: { padding: 24 },
  section: { marginTop: 28 },
});
