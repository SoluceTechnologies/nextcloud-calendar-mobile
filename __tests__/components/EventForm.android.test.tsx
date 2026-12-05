import { createRef } from 'react';
import { Platform } from 'react-native';
import { render, act, fireEvent } from '@testing-library/react-native';
import DateTimePicker, { type DateTimePickerEvent } from '@react-native-community/datetimepicker';

import { EventForm, type EventFormHandle } from '@/features/event/components/EventForm';
import i18n from '@/utils/i18n';
import type { CalendarMeta } from '@/types';

import { ThemeWrapper } from '../helpers/theme';

jest.mock('@react-native-async-storage/async-storage', () =>
  require('@react-native-async-storage/async-storage/jest/async-storage-mock')
);
jest.mock('@/features/event/hooks/useContactSuggestions', () => ({
  useContactSuggestions: () => ({ suggestions: [], loading: false, error: null }),
}));

const calendars: CalendarMeta[] = [
  {
    id: 'cal-1', accountId: 'acc-1', displayName: 'Personal', color: '#0082c9',
    ctag: '1', url: 'https://cloud.example.com/remote.php/dav/calendars/john/personal/', slug: 'personal',
  },
];

const start = new Date(2026, 5, 1, 10, 0);
const end = new Date(2026, 5, 1, 11, 0);

function pickerEvent(type: DateTimePickerEvent['type'], date: Date): DateTimePickerEvent {
  return { type, nativeEvent: { timestamp: date.getTime(), utcOffset: 0 } };
}

function renderForm() {
  const formRef = createRef<EventFormHandle>();
  const onSubmit = jest.fn();
  const screen = render(
    <EventForm
      ref={formRef}
      calendars={calendars}
      organizerEmail="john@example.com"
      organizerName="John"
      onSubmit={onSubmit}
      initialValues={{ summary: 'Planning', dtstart: start, dtend: end }}
    />,
    { wrapper: ThemeWrapper },
  );
  const picker = () => screen.UNSAFE_queryAllByType(DateTimePicker)[0];
  const submit = () => act(() => formRef.current!.submit());
  return { screen, picker, onSubmit, submit };
}

describe('EventForm Android pickers', () => {
  const realPlatform = Platform.OS;

  beforeAll(() => {
    Object.defineProperty(Platform, 'OS', { value: 'android', configurable: true });
  });

  afterAll(() => {
    Object.defineProperty(Platform, 'OS', { value: realPlatform, configurable: true });
  });

  beforeEach(async () => {
    await i18n.changeLanguage('en');
  });

  it('closes on cancel without opening the time step or changing the end', () => {
    const { screen, picker, onSubmit, submit } = renderForm();
    fireEvent.press(screen.getByTestId('event-form-end'));
    act(() => picker().props.onChange(pickerEvent('dismissed', end), end));

    expect(picker()).toBeUndefined();
    submit();
    expect(onSubmit).toHaveBeenCalledWith(expect.objectContaining({ dtstart: start, dtend: end }));
  });

  it('flags an end before the start picked through the date then time steps', () => {
    const { screen, picker } = renderForm();
    fireEvent.press(screen.getByTestId('event-form-end'));
    act(() => picker().props.onChange(pickerEvent('set', end), end));
    const earlier = new Date(2026, 5, 1, 9, 0);
    act(() => picker().props.onChange(pickerEvent('set', earlier), earlier));

    expect(screen.getByTestId('event-form-end-error')).toBeTruthy();
  });

  it('keeps the same change handler across renders, so the open dialog is not reopened', () => {
    const { screen, picker } = renderForm();
    fireEvent.press(screen.getByTestId('event-form-end'));
    const handler = picker().props.onChange;

    fireEvent.changeText(screen.getByTestId('event-form-title'), 'Planning 2');

    expect(picker().props.onChange).toBe(handler);
  });
});
