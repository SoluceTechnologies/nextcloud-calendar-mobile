import { Pressable } from 'react-native';
import { useTranslation } from 'react-i18next';
import { useRouter, useTheme } from 'expo-router';

import { useAccountStore } from '@/stores/accountStore';
import { useActiveAccount } from '@/hooks/useAccounts';
import { useAccountAuthStatus } from '@/features/account/hooks/useAccountAuthStatus';
import { Stack, Typography } from '@/ui/components';

/**
 * Proactive surfacing for credential loss (revoked/rotated app password):
 * without it, every sync of the account fails silently and the user stares
 * at frozen data forever, the app *looking* perfectly healthy. Tapping the
 * banner opens the account screen, which hosts the reconnection form.
 */
export function AuthLostBanner() {
  const activeAccountId = useAccountStore((s) => s.activeAccountId);
  const account = useActiveAccount(activeAccountId);
  const status = useAccountAuthStatus(account ?? undefined);
  const { colors } = useTheme();
  const { t } = useTranslation();
  const router = useRouter();

  if (status !== 'lost' || !activeAccountId) return null;
  return (
    <Pressable
      testID="calendar-auth-lost-banner"
      accessibilityRole="button"
      onPress={() => router.push(`/(tabs)/settings/account/${activeAccountId}`)}
    >
      <Stack direction="horizontal" vAlign="center" hAlign="center" padding={[12, 4]} backgroundColor={colors.danger}>
        <Typography variant="caption" color="light" weight="600" nowrap style={{ fontSize: 12 }}>
          {t('calendar.authLostBanner')}
        </Typography>
      </Stack>
    </Pressable>
  );
}
