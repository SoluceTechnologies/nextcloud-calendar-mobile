import { Platform } from 'react-native';

export function nativeTabsEnabled(): boolean {
  return Platform.OS === 'ios' && parseInt(Platform.Version as string, 10) >= 26;
}

export const NATIVE_TAB_BAR_CLEARANCE = 88;
export const NATIVE_TAB_BAR_WITH_FAB_CLEARANCE = 150;
