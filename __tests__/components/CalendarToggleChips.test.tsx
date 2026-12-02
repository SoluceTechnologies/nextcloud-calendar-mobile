import React from 'react';
import { render as rtlRender, fireEvent } from '@testing-library/react-native';
import { ThemeWrapper } from '../helpers/theme';
import { CalendarToggleChips } from '@/features/calendar/components/CalendarToggleChips';
import { useCalendarStore } from '@/stores/calendarStore';
import type { CalendarMeta } from '@/types';
import i18n from '@/utils/i18n';

const render = (ui: React.ReactElement) => rtlRender(ui, { wrapper: ThemeWrapper });

function cal(slug: string, name: string, color = '#0082C9'): CalendarMeta {
  return {
    id: `remote-${slug}`,
    accountId: 'acc-1',
    displayName: name,
    color,
    ctag: 'ctag',
    url: `/remote.php/dav/calendars/user/${slug}/`,
    slug,
  };
}

const CALENDARS = [
  cal('work', 'Work', '#0082C9'),
  cal('personal', 'Personal', '#46BA61'),
  cal('family', 'Family', '#E9322D'),
];

describe('CalendarToggleChips', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('en');
    useCalendarStore.setState({ hiddenCalendarIds: [] });
  });

  it('renders one chip per calendar keyed by slug', () => {
    const { getByTestId } = render(<CalendarToggleChips calendars={CALENDARS} />);
    expect(getByTestId('calendar-toggle-work')).toBeTruthy();
    expect(getByTestId('calendar-toggle-personal')).toBeTruthy();
    expect(getByTestId('calendar-toggle-family')).toBeTruthy();
  });

  it('renders nothing with a single calendar', () => {
    const { queryByTestId } = render(<CalendarToggleChips calendars={[CALENDARS[0]]} />);
    expect(queryByTestId('calendar-toggle-work')).toBeNull();
  });

  it('renders nothing with no calendars', () => {
    const { queryByTestId } = render(<CalendarToggleChips calendars={[]} />);
    expect(queryByTestId('calendar-toggle-work')).toBeNull();
  });

  it('marks visible calendars as selected and hidden ones as not selected', () => {
    useCalendarStore.setState({ hiddenCalendarIds: ['remote-family'] });
    const { getByTestId } = render(<CalendarToggleChips calendars={CALENDARS} />);
    expect(getByTestId('calendar-toggle-work').props.accessibilityState.selected).toBe(true);
    expect(getByTestId('calendar-toggle-family').props.accessibilityState.selected).toBe(false);
  });

  it('hides a calendar on press and shows it again on second press', () => {
    const { getByTestId } = render(<CalendarToggleChips calendars={CALENDARS} />);
    fireEvent.press(getByTestId('calendar-toggle-family'));
    expect(useCalendarStore.getState().hiddenCalendarIds).toContain('remote-family');
    fireEvent.press(getByTestId('calendar-toggle-family'));
    expect(useCalendarStore.getState().hiddenCalendarIds).not.toContain('remote-family');
  });

  it('uses state-dependent accessibility labels naming the calendar', () => {
    useCalendarStore.setState({ hiddenCalendarIds: ['remote-family'] });
    const { getByTestId } = render(<CalendarToggleChips calendars={CALENDARS} />);
    expect(getByTestId('calendar-toggle-work').props.accessibilityLabel).toBe('Hide Work');
    expect(getByTestId('calendar-toggle-family').props.accessibilityLabel).toBe('Show Family');
  });
});
