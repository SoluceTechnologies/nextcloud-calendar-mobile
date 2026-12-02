import React from 'react';
import { render as rtlRender } from '@testing-library/react-native';
import { ThemeWrapper } from '../helpers/theme';
import { CalendarTopBar } from '@/features/calendar/components/CalendarTopBar';
import { useSettingsStore } from '@/stores/settingsStore';
import { useCalendarStore } from '@/stores/calendarStore';
import type { CalendarMeta } from '@/types';

const render = (ui: React.ReactElement) => rtlRender(ui, { wrapper: ThemeWrapper });

jest.mock('react-native-safe-area-context', () => require('react-native-safe-area-context/jest/mock').default);

function cal(slug: string, name: string): CalendarMeta {
  return {
    id: `remote-${slug}`,
    accountId: 'acc-1',
    displayName: name,
    color: '#0082C9',
    ctag: 'ctag',
    url: `/remote.php/dav/calendars/user/${slug}/`,
    slug,
  };
}

function renderTopBar(calendars: CalendarMeta[] = []) {
  return render(
    <CalendarTopBar headerTitle="Sep" isToday={false} viewMode="month" calendars={calendars} onOpenDrawer={() => {}} onToday={() => {}} onSwitchMode={() => {}} />,
  );
}

describe('CalendarTopBar', () => {
  beforeEach(() => {
    useSettingsStore.setState({ calendarQuickTogglesEnabled: true });
    useCalendarStore.setState({ hiddenCalendarIds: [] });
  });

  it('exposes drawer, today and one selectable chip per mode', () => {
    const { getByTestId } = renderTopBar();
    expect(getByTestId('calendar-drawer-open')).toBeTruthy();
    expect(getByTestId('calendar-today')).toBeTruthy();
    expect(getByTestId('calendar-mode-month').props.accessibilityState.selected).toBe(true);
    expect(getByTestId('calendar-mode-week').props.accessibilityState.selected).toBe(false);
    for (const mode of ['3days', 'day', 'schedule']) expect(getByTestId(`calendar-mode-${mode}`)).toBeTruthy();
  });

  it('shows quick toggle chips with several calendars when the setting is on', () => {
    const { getByTestId } = renderTopBar([cal('work', 'Work'), cal('personal', 'Personal')]);
    expect(getByTestId('calendar-toggle-work')).toBeTruthy();
    expect(getByTestId('calendar-toggle-personal')).toBeTruthy();
  });

  it('hides quick toggle chips when the setting is off', () => {
    useSettingsStore.setState({ calendarQuickTogglesEnabled: false });
    const { queryByTestId } = renderTopBar([cal('work', 'Work'), cal('personal', 'Personal')]);
    expect(queryByTestId('calendar-toggle-work')).toBeNull();
  });

  it('hides quick toggle chips with a single calendar even when the setting is on', () => {
    const { queryByTestId } = renderTopBar([cal('work', 'Work')]);
    expect(queryByTestId('calendar-toggle-work')).toBeNull();
  });
});
