import { StyleSheet } from 'react-native';
import { useTranslation } from 'react-i18next';
import { Dialog, Stack, Typography, Button } from '@/ui/components';
import type { ClientCertRequiredError } from '@/services/shared/trustedFetch';

interface ClientCertSheetProps {
  error: ClientCertRequiredError | null;
  notChosen: boolean;
  onChoose: () => void;
  onInstall: () => void;
  onCancel: () => void;
}

const BODY_BY_REASON = {
  missing: 'clientCert.body',
  unavailable: 'clientCert.bodyUnavailable',
  refused: 'clientCert.bodyRefused',
} as const;

export function ClientCertSheet({ error, notChosen, onChoose, onInstall, onCancel }: ClientCertSheetProps) {
  const { t } = useTranslation();

  return (
    <Dialog visible={error !== null} onClose={onCancel}>
      {error ? (
        <Stack gap={12} style={styles.content}>
          <Typography variant="h4">{t('clientCert.title')}</Typography>
          <Typography variant="caption" color="secondary">
            {t(BODY_BY_REASON[error.reason], { host: error.host })}
          </Typography>
          {notChosen ? (
            <Typography testID="client-cert-not-chosen" variant="caption" color="danger" weight="600">
              {t('clientCert.notChosen')}
            </Typography>
          ) : null}
          <Stack gap={8} style={styles.actions}>
            <Button testID="client-cert-choose" variant="primary" title={t('clientCert.choose')} onPress={onChoose} />
            {notChosen ? (
              <Button testID="client-cert-install" variant="secondary" title={t('clientCert.install')} onPress={onInstall} />
            ) : null}
            <Button variant="ghost" title={t('clientCert.cancel')} onPress={onCancel} />
          </Stack>
        </Stack>
      ) : null}
    </Dialog>
  );
}

const styles = StyleSheet.create({
  content: { width: '100%' },
  actions: { width: '100%', marginTop: 4 },
});
