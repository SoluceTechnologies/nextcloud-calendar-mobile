import { useReducer } from 'react';
import { Alert, Platform } from 'react-native';
import { useTranslation } from 'react-i18next';

import { Button, Stack, Typography } from '@/ui/components';
import { hostKeyFromUrl } from '@/services/shared/certPins';
import { getClientCertAlias, removeClientCertAlias, setClientCertAlias } from '@/services/shared/clientCerts';
import { TlsTrust } from '@/services/shared/nativeTlsTrust';
import type { Account } from '@/types';

interface Props {
  account: Account;
  style?: object;
}

export function AccountClientCertCard({ account, style }: Props) {
  const { t } = useTranslation();
  const host = hostKeyFromUrl(account.baseUrl);
  const [, rerender] = useReducer((count: number) => count + 1, 0);
  const alias = getClientCertAlias(host);

  if (Platform.OS !== 'android' || !alias) return null;

  const handleChange = async () => {
    const chosen = await TlsTrust.chooseClientCertificate(host);
    if (!chosen) return;
    setClientCertAlias(host, chosen);
    rerender();
  };

  const handleRemove = () => {
    Alert.alert(
      t('clientCert.removeTitle'),
      t('clientCert.removeMsg', { alias, host }),
      [
        { text: t('common.cancel'), style: 'cancel' },
        {
          text: t('common.remove'),
          style: 'destructive',
          onPress: () => {
            removeClientCertAlias(host);
            rerender();
          },
        },
      ],
    );
  };

  return (
    <Stack card gap={12} padding={16} hAlign="stretch" style={style}>
      <Stack gap={2}>
        <Typography variant="body1">{t('clientCert.accountTitle')}</Typography>
        <Typography testID="account-client-cert-alias" variant="body2" weight="600">{alias}</Typography>
        <Typography variant="caption" color="secondary">
          {t('clientCert.accountHint', { host })}
        </Typography>
      </Stack>
      <Button testID="account-client-cert-change" variant="secondary" title={t('clientCert.change')} onPress={handleChange} />
      <Button
        testID="account-client-cert-remove"
        variant="ghost"
        color="danger"
        title={t('clientCert.remove')}
        onPress={handleRemove}
      />
    </Stack>
  );
}
