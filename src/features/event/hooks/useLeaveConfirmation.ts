import { useCallback, useRef, useState } from 'react';
import { Alert } from 'react-native';
import { useNavigation } from 'expo-router';
import { usePreventRemove } from 'expo-router/react-navigation';
import { useTranslation } from 'react-i18next';

export function useLeaveConfirmation(stepBack?: () => void) {
  const { t } = useTranslation();
  const navigation = useNavigation();
  const [isDirty, setDirty] = useState(false);
  const canLeaveRef = useRef(false);

  const confirmLeave = useCallback((leave: () => void) => {
    if (!isDirty || canLeaveRef.current) {
      leave();
      return;
    }
    Alert.alert(t('event.discardTitle'), t('event.discardMessage'), [
      { text: t('event.keepEditing'), style: 'cancel' },
      { text: t('event.discard'), style: 'destructive', onPress: () => { if (!canLeaveRef.current) leave(); } },
    ]);
  }, [isDirty, t]);

  usePreventRemove(isDirty || !!stepBack, ({ data }) => {
    confirmLeave(stepBack && !canLeaveRef.current ? stepBack : () => navigation.dispatch(data.action));
  });

  const leaveAfterSave = useCallback((leave: () => void) => {
    canLeaveRef.current = true;
    if (navigation.isFocused()) leave();
  }, [navigation]);

  return { setDirty, leaveAfterSave, confirmLeave };
}
