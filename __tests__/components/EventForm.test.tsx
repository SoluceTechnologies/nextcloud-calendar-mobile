import React, { createRef, type ReactElement } from 'react';
import { render as rtlRender, act, fireEvent, waitFor } from '@testing-library/react-native';
import DateTimePicker from '@react-native-community/datetimepicker';
import { ThemeWrapper } from '../helpers/theme';

const render = (ui: ReactElement, opts?: Parameters<typeof rtlRender>[1]) =>
  rtlRender(ui, { wrapper: ThemeWrapper, ...opts });
import { EventForm, type EventFormHandle } from '@/features/event/components/EventForm';
import { useAccountStore } from '../../src/stores/accountStore';
import { useSettingsStore } from '../../src/stores/settingsStore';
import i18n from '../../src/utils/i18n';
import type { CalendarMeta } from '../../src/types';

jest.mock('@react-native-async-storage/async-storage', () =>
  require('@react-native-async-storage/async-storage/jest/async-storage-mock')
);

jest.mock('@/features/event/hooks/useContactSuggestions', () => ({
  useContactSuggestions: jest.fn(),
}));

import { useContactSuggestions } from '@/features/event/hooks/useContactSuggestions';

const mockedUseContactSuggestions = useContactSuggestions as jest.MockedFunction<typeof useContactSuggestions>;

beforeEach(() => {
  mockedUseContactSuggestions.mockReturnValue({ suggestions: [], loading: false, error: null });
});

const calendars: CalendarMeta[] = [
  {
    id: 'cal-url', accountId: 'acc-1', displayName: 'Personal', color: '#0082c9',
    ctag: '1', url: 'https://cloud.example.com/remote.php/dav/calendars/john/personal/', slug: 'personal',
  },
];

const baseProps = {
  calendars,
  organizerEmail: 'john@example.com',
  organizerName: 'John',
  onSubmit: () => {},
};

const LOCKED_CAPTION = "Calendar can't be changed for recurring events.";

describe('EventForm calendar picker', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('en');
  });

  it('shows the locked caption when calendar change is disabled (recurring edit)', () => {
    const { getByText } = render(<EventForm {...baseProps} disableCalendarChange />);
    expect(getByText(LOCKED_CAPTION)).toBeTruthy();
  });

  it('does not show the locked caption when calendar change is allowed', () => {
    const { queryByText } = render(<EventForm {...baseProps} />);
    expect(queryByText(LOCKED_CAPTION)).toBeNull();
  });

  it('excludes calendars that cannot hold events (e.g. Deck boards) from the picker', () => {
    const withDeck: CalendarMeta[] = [
      ...calendars,
      {
        id: 'deck-url', accountId: 'acc-1', displayName: 'Deck Roadmap', color: '#ff0000',
        ctag: '1', url: 'https://cloud.example.com/remote.php/dav/calendars/john/app-generated--deck--board-3/',
        slug: 'app-generated--deck--board-3', supportsEvents: false,
      },
    ];
    const { queryByText, getByText } = render(<EventForm {...baseProps} calendars={withDeck} />);
    expect(getByText('Personal')).toBeTruthy();
    expect(queryByText('Deck Roadmap')).toBeNull();
  });
});

describe('EventForm default calendar', () => {
  const twoCalendars: CalendarMeta[] = [
    {
      id: 'personal-url', accountId: 'acc-1', displayName: 'Personal', color: '#0082c9',
      ctag: '1', url: 'https://cloud.example.com/remote.php/dav/calendars/john/personal/', slug: 'personal',
    },
    {
      id: 'work-url', accountId: 'acc-1', displayName: 'Work', color: '#e9322d',
      ctag: '1', url: 'https://cloud.example.com/remote.php/dav/calendars/john/work/', slug: 'work',
    },
  ];
  const account = {
    id: 'acc-1',
    baseUrl: 'https://cloud.example.com',
    username: 'john',
    appPassword: 'x',
  };

  beforeEach(async () => {
    await i18n.changeLanguage('en');
    useSettingsStore.setState({ defaultCalendarByAccount: {} });
  });

  it('pre-selects the stored default calendar for new events', () => {
    const formRef = createRef<EventFormHandle>();
    useSettingsStore.getState().setDefaultCalendar('acc-1', 'work-url');
    const onSubmit = jest.fn();
    const { getByText } = render(
      <EventForm
        ref={formRef}
        {...baseProps}
        calendars={twoCalendars}
        account={account}
        onSubmit={onSubmit}
        initialValues={{ summary: 'Lunch' }}
      />,
    );

    act(() => formRef.current!.submit());
    expect(onSubmit).toHaveBeenCalledWith(
      expect.objectContaining({ calendarId: 'work-url' }),
    );
  });

  it('falls back to the heuristic when the stored calendar is gone', () => {
    const formRef = createRef<EventFormHandle>();
    useSettingsStore.getState().setDefaultCalendar('acc-1', 'deleted-url');
    const onSubmit = jest.fn();
    const { getByText } = render(
      <EventForm
        ref={formRef}
        {...baseProps}
        calendars={twoCalendars}
        account={account}
        onSubmit={onSubmit}
        initialValues={{ summary: 'Lunch' }}
      />,
    );

    act(() => formRef.current!.submit());
    expect(onSubmit).toHaveBeenCalledWith(
      expect.objectContaining({ calendarId: 'personal-url' }),
    );
  });

  it('falls back to the heuristic when the stored calendar became read-only', () => {
    const formRef = createRef<EventFormHandle>();
    useSettingsStore.getState().setDefaultCalendar('acc-1', 'work-url');
    const readOnlyWork = twoCalendars.map((c) =>
      c.id === 'work-url' ? { ...c, isReadOnly: true } : c,
    );
    const onSubmit = jest.fn();
    const { getByText } = render(
      <EventForm
        ref={formRef}
        {...baseProps}
        calendars={readOnlyWork}
        account={account}
        onSubmit={onSubmit}
        initialValues={{ summary: 'Lunch' }}
      />,
    );

    act(() => formRef.current!.submit());
    expect(onSubmit).toHaveBeenCalledWith(
      expect.objectContaining({ calendarId: 'personal-url' }),
    );
  });

  it('lets initialValues.calendarId win over the stored default', () => {
    const formRef = createRef<EventFormHandle>();
    useSettingsStore.getState().setDefaultCalendar('acc-1', 'work-url');
    const onSubmit = jest.fn();
    const { getByText } = render(
      <EventForm
        ref={formRef}
        {...baseProps}
        calendars={twoCalendars}
        account={account}
        onSubmit={onSubmit}
        initialValues={{ summary: 'Lunch', calendarId: 'personal-url' }}
      />,
    );

    act(() => formRef.current!.submit());
    expect(onSubmit).toHaveBeenCalledWith(
      expect.objectContaining({ calendarId: 'personal-url' }),
    );
  });
});

describe('EventForm all-day end date', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('en');
  });

  it('shows the End field when the event is all-day', () => {
    const { getByText } = render(
      <EventForm {...baseProps} initialValues={{ allDay: true }} />
    );
    expect(getByText('End')).toBeTruthy();
  });

  it('shows the End field for timed events too', () => {
    const { getByText } = render(
      <EventForm {...baseProps} initialValues={{ allDay: false }} />
    );
    expect(getByText('End')).toBeTruthy();
  });

  it('allows submit when the all-day end equals the start (single-day event)', () => {
    const formRef = createRef<EventFormHandle>();
    const onSubmit = jest.fn();
    const { getByText } = render(
      <EventForm
        ref={formRef}
        {...baseProps}
        onSubmit={onSubmit}
        initialValues={{
          summary: 'Day trip',
          allDay: true,
          dtstart: new Date(2026, 5, 20),
          dtend: new Date(2026, 5, 20),
        }}
      />
    );
    act(() => formRef.current!.submit());
    expect(onSubmit).toHaveBeenCalledTimes(1);
  });

  it('blocks submit when the all-day end is before the start', () => {
    const formRef = createRef<EventFormHandle>();
    const onSubmit = jest.fn();
    const { getByText } = render(
      <EventForm
        ref={formRef}
        {...baseProps}
        onSubmit={onSubmit}
        initialValues={{
          summary: 'Trip',
          allDay: true,
          dtstart: new Date(2026, 5, 20),
          dtend: new Date(2026, 5, 18),
        }}
      />
    );
    act(() => formRef.current!.submit());
    expect(getByText('End time must be after start time.')).toBeTruthy();
    expect(onSubmit).not.toHaveBeenCalled();
  });
});

describe('EventForm start/end duration (#352)', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('en');
  });

  const changeStart = (startPicker: unknown, d: Date) => {
    const picker = startPicker as { props: { onChange: (e: unknown, d?: Date) => void } };
    act(() => picker.props.onChange({ type: 'set' }, d));
  };

  it('keeps the duration when start minutes change repeatedly', () => {
    const formRef = createRef<EventFormHandle>();
    const onSubmit = jest.fn();
    const { UNSAFE_getAllByType } = render(
      <EventForm
        ref={formRef}
        {...baseProps}
        onSubmit={onSubmit}
        initialValues={{
          summary: 'Shift me',
          dtstart: new Date(2026, 5, 1, 2, 0, 0),
          dtend: new Date(2026, 5, 1, 3, 0, 0),
        }}
      />,
    );

    const startPicker = UNSAFE_getAllByType(DateTimePicker)[0];
    changeStart(startPicker, new Date(2026, 5, 1, 2, 13, 0));
    changeStart(startPicker, new Date(2026, 5, 1, 2, 25, 0));

    act(() => formRef.current!.submit());
    expect(onSubmit).toHaveBeenCalledWith(
      expect.objectContaining({
        dtstart: new Date(2026, 5, 1, 2, 25, 0),
        dtend: new Date(2026, 5, 1, 3, 25, 0),
      }),
    );
  });

  it('preserves a manually customized duration', () => {
    const formRef = createRef<EventFormHandle>();
    const onSubmit = jest.fn();
    const { UNSAFE_getAllByType } = render(
      <EventForm
        ref={formRef}
        {...baseProps}
        onSubmit={onSubmit}
        initialValues={{
          summary: 'Workshop',
          dtstart: new Date(2026, 5, 1, 14, 0, 0),
          dtend: new Date(2026, 5, 1, 17, 30, 0),
        }}
      />,
    );

    const startPicker = UNSAFE_getAllByType(DateTimePicker)[0];
    changeStart(startPicker, new Date(2026, 5, 1, 16, 0, 0));

    act(() => formRef.current!.submit());
    expect(onSubmit).toHaveBeenCalledWith(
      expect.objectContaining({
        dtstart: new Date(2026, 5, 1, 16, 0, 0),
        dtend: new Date(2026, 5, 1, 19, 30, 0),
      }),
    );
  });
});

describe('EventForm recurrence end condition', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('en');
  });

  it('submits the occurrence count chosen in the recurrence picker', () => {
    const formRef = createRef<EventFormHandle>();
    const onSubmit = jest.fn();
    const { getByText, getByTestId, getByDisplayValue } = render(
      <EventForm
        ref={formRef}
        {...baseProps}
        onSubmit={onSubmit}
        initialValues={{ summary: 'Standup', rrule: { freq: 'WEEKLY' } }}
      />
    );

    fireEvent.press(getByTestId('event-form-recurrence'));
    fireEvent.press(getByText('After'));
    fireEvent.changeText(getByDisplayValue('10'), '6');
    act(() => formRef.current!.submit());

    expect(onSubmit).toHaveBeenCalledWith(
      expect.objectContaining({
        rrule: expect.objectContaining({ freq: 'WEEKLY', count: 6, until: undefined }),
      })
    );
  });

  it('defaults the recurrence end date relative to the event start', () => {
    const formRef = createRef<EventFormHandle>();
    const onSubmit = jest.fn();
    const { getByText, getByTestId } = render(
      <EventForm
        ref={formRef}
        {...baseProps}
        onSubmit={onSubmit}
        initialValues={{
          summary: 'Standup',
          dtstart: new Date(2026, 5, 1, 9, 0, 0),
          dtend: new Date(2026, 5, 1, 10, 0, 0),
          rrule: { freq: 'WEEKLY' },
        }}
      />
    );

    fireEvent.press(getByTestId('event-form-recurrence'));
    fireEvent.press(getByText('On date'));
    act(() => formRef.current!.submit());

    expect(onSubmit).toHaveBeenCalledWith(
      expect.objectContaining({
        rrule: expect.objectContaining({ until: new Date(2026, 6, 1, 23, 59, 59) }),
      })
    );
  });
});

describe('EventForm contact suggestions', () => {
  const account = {
    id: 'acc-1',
    baseUrl: 'https://cloud.example.com',
    username: 'john',
    appPassword: 'xxxx',
  };

  beforeEach(async () => {
    await i18n.changeLanguage('en');
    mockedUseContactSuggestions.mockReturnValue({ suggestions: [], loading: false, error: null });
  });

  it('shows contact suggestions from the account', async () => {
    const formRef = createRef<EventFormHandle>();
    mockedUseContactSuggestions.mockReturnValue({
      suggestions: [
        { id: '1', displayName: 'John Smith', email: 'john.smith@example.com', source: 'user' },
      ],
      loading: false,
      error: null,
    });

    const onSubmit = jest.fn();
    const { getByText, queryByText } = render(
      <EventForm
        ref={formRef}
        {...baseProps}
        account={account}
        onSubmit={onSubmit}
        initialValues={{ summary: 'Team sync' }}
      />,
    );

    await waitFor(() => expect(getByText('John Smith')).toBeTruthy());
    expect(queryByText('john.smith@example.com')).toBeTruthy();

    fireEvent.press(getByText('John Smith'));

    act(() => formRef.current!.submit());
    expect(onSubmit).toHaveBeenCalledWith(
      expect.objectContaining({
        attendees: [{ displayName: 'John Smith', email: 'john.smith@example.com' }],
      }),
    );
  });

  it('does not request suggestions when no account is provided', () => {
    render(<EventForm {...baseProps} />);
    expect(mockedUseContactSuggestions).toHaveBeenCalledWith(
      expect.objectContaining({ account: null }),
    );
  });
});

describe('EventForm availability and status (#377)', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('en');
  });

  it('submits busy/confirmed defaults for a new event', () => {
    const formRef = createRef<EventFormHandle>();
    const onSubmit = jest.fn();
    render(
      <EventForm
        ref={formRef}
        {...baseProps}
        onSubmit={onSubmit}
        initialValues={{ summary: 'Sync' }}
      />,
    );

    act(() => formRef.current!.submit());
    expect(onSubmit).toHaveBeenCalledWith(
      expect.objectContaining({ transp: 'opaque', status: 'confirmed' }),
    );
  });

  it('seeds the pickers from initialValues and submits them back', () => {
    const formRef = createRef<EventFormHandle>();
    const onSubmit = jest.fn();
    const { getByText } = render(
      <EventForm
        ref={formRef}
        {...baseProps}
        onSubmit={onSubmit}
        initialValues={{ summary: 'Sync', transp: 'transparent', status: 'tentative' }}
      />,
    );

    expect(getByText('Free')).toBeTruthy();
    expect(getByText('Tentative')).toBeTruthy();

    act(() => formRef.current!.submit());
    expect(onSubmit).toHaveBeenCalledWith(
      expect.objectContaining({ transp: 'transparent', status: 'tentative' }),
    );
  });

  it('submits the values chosen in the pickers', () => {
    const formRef = createRef<EventFormHandle>();
    const onSubmit = jest.fn();
    const { getByTestId } = render(
      <EventForm
        ref={formRef}
        {...baseProps}
        onSubmit={onSubmit}
        initialValues={{ summary: 'Sync' }}
      />,
    );

    fireEvent.press(getByTestId('event-form-more'));
    fireEvent.press(getByTestId('event-form-availability'));
    fireEvent.press(getByTestId('event-form-availability-transparent'));
    fireEvent.press(getByTestId('event-form-status'));
    fireEvent.press(getByTestId('event-form-status-cancelled'));

    act(() => formRef.current!.submit());
    expect(onSubmit).toHaveBeenCalledWith(
      expect.objectContaining({ transp: 'transparent', status: 'cancelled' }),
    );
  });

  it('disables the pickers when the selected calendar is read-only', () => {
    const readOnlyCalendars = calendars.map((c) => ({ ...c, isReadOnly: true }));
    const { getByTestId } = render(
      <EventForm
        {...baseProps}
        calendars={readOnlyCalendars}
        initialValues={{ summary: 'Sync', calendarId: 'cal-url' }}
      />,
    );

    fireEvent.press(getByTestId('event-form-more'));
    expect(getByTestId('event-form-availability').props.accessibilityState).toMatchObject({ disabled: true });
    expect(getByTestId('event-form-status').props.accessibilityState).toMatchObject({ disabled: true });
  });
});

describe('EventForm testIDs', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('en');
  });

  it('exposes the testIDs used by the E2E flows', () => {
    const { getByTestId } = render(<EventForm {...baseProps} />);
    for (const row of ['event-form-recurrence', 'event-form-alert', 'event-form-more']) fireEvent.press(getByTestId(row));
    for (const id of ['event-form-title', 'event-form-all-day', 'event-form-location', 'event-form-recurrence', 'event-form-alert-default', 'event-form-alert-15', 'event-form-attendee-input', 'event-form-attendee-add', 'event-form-recurrence-WEEKLY', 'event-form-availability', 'event-form-status']) {
      expect(getByTestId(id)).toBeTruthy();
    }
  });

  it('marks the pressed alert pill as selected (the E2E flow checks it)', () => {
    const { getByTestId } = render(<EventForm {...baseProps} />);
    fireEvent.press(getByTestId('event-form-alert'));
    fireEvent.press(getByTestId('event-form-alert-15'));
    expect(getByTestId('event-form-alert-15').props.accessibilityState).toMatchObject({ selected: true });
    expect(getByTestId('event-form-alert-default').props.accessibilityState).toMatchObject({ selected: false });
  });
});

describe('EventForm rows', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('en');
    useSettingsStore.setState({ timedAlerts: [10], allDayAlerts: [1] });
  });

  const nameOf = (element: { props: { accessibilityLabel?: string } }) => element.props.accessibilityLabel;

  it('says what the default reminder is, for timed and all-day events', () => {
    const { getByTestId } = render(<EventForm {...baseProps} />);
    expect(nameOf(getByTestId('event-form-alert'))).toBe('Alerts, Default (10 minutes before)');
    fireEvent(getByTestId('event-form-all-day'), 'valueChange', true);
    expect(nameOf(getByTestId('event-form-alert'))).toBe('Alerts, Default (1 day before (9:00))');
  });

  it('sums up the reminders and the repeat rule without opening them', () => {
    const { getByTestId, queryByTestId } = render(
      <EventForm {...baseProps} initialValues={{ alarms: [60, 5], rrule: { freq: 'WEEKLY', byDay: ['MO', 'WE'] } }} />,
    );
    expect(nameOf(getByTestId('event-form-alert'))).toBe('Alerts, 5 minutes before, 1 hour before');
    expect(nameOf(getByTestId('event-form-recurrence'))).toContain('Monday, Wednesday');
    expect(queryByTestId('event-form-recurrence-DAILY')).toBeNull();
  });

  it('does not present an unreadable rule as "does not repeat"', () => {
    const { getByTestId } = render(<EventForm {...baseProps} initialValues={{ hasUnreadableRule: true }} />);
    expect(nameOf(getByTestId('event-form-recurrence'))).toBe('Repeat, Recurring');
  });

  it('hides the repeat rule when only one occurrence is edited', () => {
    const { queryByTestId } = render(<EventForm {...baseProps} hideRecurrence />);
    expect(queryByTestId('event-form-recurrence')).toBeNull();
  });

  it('opens the rare options only when one of them was changed', () => {
    expect(render(<EventForm {...baseProps} />).queryByTestId('event-form-status')).toBeNull();
    expect(render(<EventForm {...baseProps} initialValues={{ status: 'tentative' }} />).getByTestId('event-form-status')).toBeTruthy();
  });

  it('reports unsaved changes, and their end when they are undone', () => {
    const onDirtyChange = jest.fn();
    const { getByTestId } = render(<EventForm {...baseProps} onDirtyChange={onDirtyChange} initialValues={{ summary: 'Lunch' }} />);
    expect(onDirtyChange).toHaveBeenLastCalledWith(false);
    fireEvent.changeText(getByTestId('event-form-title'), 'Dinner');
    expect(onDirtyChange).toHaveBeenLastCalledWith(true);
    fireEvent.changeText(getByTestId('event-form-title'), 'Lunch');
    expect(onDirtyChange).toHaveBeenLastCalledWith(false);
  });

  it('does not draw the dates again while a title is typed', () => {
    const { getByTestId, UNSAFE_getAllByType } = render(<EventForm {...baseProps} />);
    const before = UNSAFE_getAllByType(DateTimePicker).map(({ props }) => props);
    fireEvent.changeText(getByTestId('event-form-title'), 'Lunch');
    UNSAFE_getAllByType(DateTimePicker).forEach(({ props }, index) => expect(props).toBe(before[index]));
  });

  it('shows the title error next to the title', () => {
    const formRef = createRef<EventFormHandle>();
    const onSubmit = jest.fn();
    const { getByTestId } = render(<EventForm ref={formRef} {...baseProps} onSubmit={onSubmit} />);
    act(() => formRef.current!.submit());
    expect(getByTestId('event-form-title-error')).toBeTruthy();
    expect(onSubmit).not.toHaveBeenCalled();
  });
});

describe('EventForm edge cases', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('en');
    useSettingsStore.setState({ timedAlerts: [], allDayAlerts: [] });
  });

  const setup = (props: Partial<React.ComponentProps<typeof EventForm>> = {}) => {
    const formRef = createRef<EventFormHandle>();
    const onSubmit = jest.fn();
    const onDirtyChange = jest.fn();
    const screen = render(<EventForm ref={formRef} {...baseProps} onSubmit={onSubmit} onDirtyChange={onDirtyChange} {...props} />);
    const pick = (index: number, date: Date) =>
      act(() => screen.UNSAFE_getAllByType(DateTimePicker)[index].props.onChange({ type: 'set' }, date));
    const submitted = () => {
      act(() => formRef.current!.submit());
      return onSubmit.mock.calls.at(-1)?.[0];
    };
    return { ...screen, pick, submitted, onDirtyChange };
  };
  const title = 'event-form-title';

  it('keeps a new all-day event on one day when its start moves earlier', () => {
    const { getByTestId, pick, submitted } = setup({ defaultDate: new Date(2026, 11, 28, 9, 30) });
    fireEvent.changeText(getByTestId(title), 'Leave');
    fireEvent(getByTestId('event-form-all-day'), 'valueChange', true);
    pick(0, new Date(2026, 11, 20));
    expect(submitted()).toMatchObject({ dtstart: new Date(2026, 11, 20), dtend: new Date(2026, 11, 20) });
  });

  it('gives an hour to an event that stops being all-day', () => {
    const day = new Date(2026, 11, 28);
    const { getByTestId, submitted } = setup({ initialValues: { summary: 'Leave', allDay: true, dtstart: day, dtend: day } });
    fireEvent(getByTestId('event-form-all-day'), 'valueChange', false);
    expect(submitted()).toMatchObject({ dtstart: day, dtend: new Date(2026, 11, 28, 1) });
  });

  it('does not complain when the end comes back to the day of the start', () => {
    const { queryByTestId, pick, submitted } = setup({
      initialValues: { summary: 'Party', dtstart: new Date(2026, 11, 28, 22), dtend: new Date(2026, 11, 29, 1) },
    });
    pick(1, new Date(2026, 11, 28, 1));
    expect(queryByTestId('event-form-end-error')).toBeNull();
    expect(submitted()).toMatchObject({ dtend: new Date(2026, 11, 28, 23) });
  });

  it('keeps an email that was typed but not added', () => {
    const { getByTestId, submitted, onDirtyChange } = setup({ initialValues: { summary: 'Lunch' } });
    fireEvent.changeText(getByTestId('event-form-attendee-input'), 'bob@example.com');
    expect(onDirtyChange).toHaveBeenLastCalledWith(true);
    expect(submitted().attendees).toEqual([{ email: 'bob@example.com' }]);
  });

  it('creates a private Talk room, or a public one when chosen', () => {
    useAccountStore.setState({ capabilities: { talkEnabled: true, calendarApp: 'available' } });
    const { getByTestId, getByText, submitted } = setup({ initialValues: { summary: 'Meeting' } });
    expect(submitted()).toMatchObject({ withTalkRoom: false });
    fireEvent(getByTestId('event-form-talk'), 'valueChange', true);
    expect(submitted()).toMatchObject({ withTalkRoom: true, talkRoomType: 'private' });
    fireEvent.press(getByText('Public link'));
    expect(submitted()).toMatchObject({ withTalkRoom: true, talkRoomType: 'public' });
    fireEvent.press(getByText('Invite only'));
    expect(submitted()).toMatchObject({ withTalkRoom: true, talkRoomType: 'private' });
  });

  it('selects the default calendar when the calendars load after the form', () => {
    const formRef = createRef<EventFormHandle>();
    const onSubmit = jest.fn();
    const onDirtyChange = jest.fn();
    const form = (calendars: typeof baseProps.calendars) => (
      <EventForm ref={formRef} {...baseProps} calendars={calendars} initialValues={{ summary: 'Lunch' }} onSubmit={onSubmit} onDirtyChange={onDirtyChange} />
    );
    const { rerender, queryByText } = render(form([]));
    expect(queryByText(i18n.t('event.noWritableCalendars'))).toBeNull();
    rerender(form(baseProps.calendars));
    act(() => formRef.current!.submit());
    expect(onSubmit).toHaveBeenCalledWith(expect.objectContaining({ calendarId: baseProps.calendars[0].id }));
    expect(onDirtyChange).not.toHaveBeenCalledWith(true);
  });

  it('says when none of the calendars can be written to', () => {
    const { getByText } = setup({ calendars: baseProps.calendars.map((calendar) => ({ ...calendar, isReadOnly: true })) });
    expect(getByText(i18n.t('event.noWritableCalendars'))).toBeTruthy();
  });

  it('puts a pasted title on one line', () => {
    const { getByTestId, submitted } = setup();
    fireEvent.changeText(getByTestId(title), 'Lunch\n  with Bob');
    expect(submitted().summary).toBe('Lunch with Bob');
  });

  it('tells screen readers why the calendar cannot be changed', () => {
    const { getByTestId } = setup({ disableCalendarChange: true });
    expect(getByTestId('event-form-calendar').props.accessibilityLabel).toContain(LOCKED_CAPTION);
  });

  it('does not offer "None" for a rule it cannot read', () => {
    const { getByTestId, queryByTestId } = setup({ initialValues: { hasUnreadableRule: true } });
    fireEvent.press(getByTestId('event-form-recurrence'));
    expect(queryByTestId('event-form-recurrence-null')).toBeNull();
    expect(getByTestId('event-form-recurrence-DAILY')).toBeTruthy();
  });
});
