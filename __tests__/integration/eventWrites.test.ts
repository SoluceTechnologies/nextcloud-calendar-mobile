import { act, renderHook } from '@testing-library/react-native';
import { Alert } from 'react-native';

import { patchEvent } from '@/database/eventWrites';
import { pendingKeys, releasePending, requestFullReread } from '@/database/pendingWrites';
import { syncCalendarDelta } from '@/database/sync';
import { useEventByUid } from '@/database/useEventByUid';
import { decideMoveEventScope } from '@/features/calendar/utils/moveEventScope';
import { eventToInput } from '@/features/calendar/utils/eventToInput';
import { useCreateEvent, useDeleteEvent, useUpdateEvent } from '@/features/event/hooks/useMutateEvent';
import { useToggleTask } from '@/features/event/hooks/useMutateTask';
import { useRespondToEvent } from '@/features/event/hooks/useRespondToEvent';
import { eventToFormValues, parseIcsToEvents } from '@/features/event/utils/icsImport';
import { createTalkRoom } from '@/services/nextcloud/talk';
import type { CalendarEvent, CreateEventInput, RecurrenceEditScope } from '@/types';

import {
  account, agenda, agendaOf, CalendarServer, calendarNamed, clearDatabase, component, localEvents, runAction, vcalendar,
} from '../helpers/calendarServer';

jest.mock('@/database/DatabaseProvider', () => {
  const { Database } = require('@nozbe/watermelondb');
  const LokiJSAdapter = require('@nozbe/watermelondb/adapters/lokijs').default;
  const { mySchema } = require('@/database/schema');
  const adapter = new LokiJSAdapter({
    schema: mySchema, useWebWorker: false, useIncrementalIndexedDB: false, dbName: 'writes',
    extraLokiOptions: { autosave: false },
  });
  const database = new Database({
    adapter,
    modelClasses: [require('@/database/models/Event').default, require('@/database/models/Calendar').default],
  });
  return { getDatabaseInstance: () => database, useDatabase: () => database };
});

jest.mock('@/services/nextcloud/talk', () => ({ createTalkRoom: jest.fn() }));
jest.mock('expo-crypto', () => ({ randomUUID: () => `uid-${Math.random().toString(36).slice(2)}` }));

const personal = calendarNamed('personal');
const shared = calendarNamed('shared');
const paris = (time: string) => new Date(`${time}:00+01:00`);
const at = (stamp: string, zone = 'Europe/Paris') => `;TZID=${zone}:${stamp}`;
const MORNING = [`DTSTART${at('20261228T100000')}`, `DTEND${at('20261228T110000')}`];
const NEW_YORK_MONDAY = [`DTSTART${at('20270104T200000', 'America/New_York')}`, `DTEND${at('20270104T210000', 'America/New_York')}`];

let server: CalendarServer;
let alerts: string[];

function series(...lines: string[]): string[] {
  return component('VEVENT', 'UID:series', 'SUMMARY:Standup', ...MORNING, ...lines);
}

function changedOccurrence(slot: string, start: string, end: string, ...lines: string[]): string[] {
  return component('VEVENT', 'UID:series', `RECURRENCE-ID${at(slot)}`, `DTSTART${at(start)}`, `DTEND${at(end)}`, ...lines);
}

const href = (uid = 'series', calendar = personal) => server.href(calendar, uid);

async function store(ics: string, calendar = personal, uid = 'series'): Promise<CalendarEvent[]> {
  server.put(href(uid, calendar), ics);
  await syncCalendarDelta(account, calendar);
  return localEvents();
}

function update(
  event: CalendarEvent,
  changes: Partial<CreateEventInput>,
  scope: RecurrenceEditScope = 'all',
  datesOnly = false,
) {
  return runAction(() => useUpdateEvent(account, [personal, shared]), {
    event, input: { ...eventToInput(event, account), ...changes }, scope, datesOnly,
  });
}

const remove = (event: CalendarEvent, scope: RecurrenceEditScope = 'all') =>
  runAction(() => useDeleteEvent(account), { event, scope });

beforeEach(async () => {
  server = new CalendarServer();
  server.install();
  alerts = [];
  jest.spyOn(Alert, 'alert').mockImplementation((title) => { alerts.push(title); });
  jest.spyOn(console, 'warn').mockImplementation(() => undefined);
  jest.spyOn(console, 'error').mockImplementation(() => undefined);
  await clearDatabase();
});

afterEach(async () => {
  expect(pendingKeys().size).toBe(0);
  if (server.offline) return;
  server.refuses = () => false;
  server.losesReplyTo = () => false;
  await syncCalendarDelta(account, personal);
  await syncCalendarDelta(account, shared);
  const onServer = [...server.resources.values()].flatMap(({ ics }) => agendaOf(ics)).sort();
  const local = (await localEvents()).filter(({ dtstart, dtend }) => dtend > new Date('2026-12-01') && dtstart < new Date('2027-04-15'));
  expect(agenda(local).sort()).toEqual(onServer);
});

const invited = (partstat = 'NEEDS-ACTION') =>
  ['ORGANIZER;CN=Alice:mailto:alice@example.org', `ATTENDEE;PARTSTAT=${partstat}:mailto:me@example.org`];

describe('answering and completing', () => {
  it('still follows the organizer after an answer', async () => {
    const [event] = await store(vcalendar(series(...invited())));
    await runAction(() => useRespondToEvent(account), { event, ownAddress: 'me@example.org', response: 'ACCEPTED' as const });
    expect(server.ics(href())).toContain('ATTENDEE;PARTSTAT=ACCEPTED:mailto:me@example.org');

    server.put(href(), server.ics(href()).replace('T100000', 'T150000').replace('T110000', 'T160000'));
    await syncCalendarDelta(account, personal);
    expect(agenda(await localEvents())).toEqual(['12-28 15:00-16:00 Standup']);
  });

  it('keeps the answer given for one occurrence when the series is accepted', async () => {
    const [event] = await store(vcalendar(
      series('RRULE:FREQ=DAILY;COUNT=3', ...invited()),
      changedOccurrence('20261229T100000', '20261229T170000', '20261229T180000', 'SUMMARY:Moved', ...invited('DECLINED')),
    ));
    await runAction(() => useRespondToEvent(account), { event, ownAddress: 'me@example.org', response: 'ACCEPTED' as const });
    expect(server.ics(href()).match(/PARTSTAT=\w+/g)).toEqual(['PARTSTAT=ACCEPTED', 'PARTSTAT=DECLINED']);
    expect((await localEvents()).map(({ attendees }) => attendees[0].partstat)).toEqual(['accepted', 'declined', 'accepted']);
  });

  it('puts the previous answers back when the server refuses', async () => {
    const [event] = await store(vcalendar(series(...invited())));
    server.refuses = (method) => method === 'PUT';
    await runAction(() => useRespondToEvent(account), { event, ownAddress: 'me@example.org', response: 'ACCEPTED' as const });
    expect(alerts).toHaveLength(1);
    expect((await localEvents())[0].attendees[0].partstat).toBe('needs-action');
  });

  it('answers on top of a change made meanwhile', async () => {
    const [event] = await store(vcalendar(series(...invited())));
    server.put(href(), server.ics(href()).replace('SUMMARY:Standup', 'SUMMARY:Daily'));
    await runAction(() => useRespondToEvent(account), { event, ownAddress: 'me@example.org', response: 'TENTATIVE' as const });
    expect(server.ics(href())).toContain('SUMMARY:Daily');
    expect(server.ics(href())).toContain('PARTSTAT=TENTATIVE');
  });

  it('still follows a task after it was completed', async () => {
    const [task] = await store(vcalendar(component('VTODO', 'UID:task', 'SUMMARY:Pay', `DUE${at('20261228T100000')}`)), personal, 'task');
    await runAction(() => useToggleTask(account), task);
    expect(server.ics(href('task'))).toContain('STATUS:COMPLETED');
  });
});

describe('editing a whole series', () => {
  const COMPLETE = () => vcalendar(
    series('RRULE:FREQ=DAILY;COUNT=5', `EXDATE${at('20261229T100000')}`),
    changedOccurrence('20261230T100000', '20261230T170000', '20261230T180000', 'SUMMARY:Farewell', 'LOCATION:Bar'),
  );

  it('keeps deleted and changed occurrences when the title changes', async () => {
    const [event] = await store(COMPLETE());
    expect(await update(event, { summary: 'Daily' })).toBe('saved');
    expect(agendaOf(server.ics(href()))).toEqual([
      '12-28 10:00-11:00 Daily', '12-30 17:00-18:00 Farewell', '12-31 10:00-11:00 Daily', '01-01 10:00-11:00 Daily',
    ]);
  });

  it.each([['dragged', true], ['edited in the form', false]])('keeps them when the series is %s to another time', async (_how, datesOnly) => {
    const [event] = await store(COMPLETE());
    await update(event, { dtstart: paris('2026-12-28T11:30'), dtend: paris('2026-12-28T12:30') }, 'all', datesOnly);
    expect(agendaOf(server.ics(href()))).toEqual([
      '12-28 11:30-12:30 Standup', '12-30 17:00-18:00 Farewell', '12-31 11:30-12:30 Standup', '01-01 11:30-12:30 Standup',
    ]);
  });

  it('keeps deleted occurrences when the series becomes all-day', async () => {
    const [event] = await store(vcalendar(series('RRULE:FREQ=DAILY;COUNT=4', `EXDATE${at('20261229T100000')}`)));
    await update(event, { allDay: true });
    expect(agendaOf(server.ics(href()))).toEqual(['12-28 Standup', '12-30 Standup', '12-31 Standup']);
  });

  it('gives an all-day series a time', async () => {
    const [event] = await store(vcalendar(component(
      'VEVENT', 'UID:series', 'SUMMARY:Leave', 'DTSTART;VALUE=DATE:20261228', 'DTEND;VALUE=DATE:20261229',
      'RRULE:FREQ=DAILY;UNTIL=20261231', 'EXDATE;VALUE=DATE:20261229',
    )));
    await update(event, { allDay: false, dtstart: paris('2026-12-28T09:00'), dtend: paris('2026-12-28T10:00') });
    expect(agendaOf(server.ics(href()))).toEqual(['12-28 09:00-10:00 Leave', '12-30 09:00-10:00 Leave', '12-31 09:00-10:00 Leave']);
  });

  it('keeps the last day when a series with an end date becomes all-day', async () => {
    const [event] = await store(vcalendar(series('RRULE:FREQ=DAILY;UNTIL=20261230T090000Z')));
    await update(event, { allDay: true });
    expect(agendaOf(server.ics(href()))).toEqual(['12-28 Standup', '12-29 Standup', '12-30 Standup']);
  });

  it('leaves the fields it was not given alone', async () => {
    const [event] = await store(vcalendar(series('RRULE:FREQ=DAILY;COUNT=2', 'LOCATION:Room 1', 'DESCRIPTION:Notes')));
    await update(event, { summary: 'Daily', location: undefined, description: undefined });
    expect(server.ics(href())).toContain('LOCATION:Room 1');
    expect(server.ics(href())).toContain('DESCRIPTION:Notes');
  });

  it('does not spread the content of a changed occurrence to the series', async () => {
    const events = await store(COMPLETE());
    await update(events.find(({ summary }) => summary === 'Farewell')!, { alarms: [5] });
    expect(server.ics(href()).match(/SUMMARY:.*/g)).toEqual(['SUMMARY:Standup', 'SUMMARY:Farewell']);
    expect(server.ics(href()).match(/LOCATION:.*/g)).toEqual(['LOCATION:Bar']);
    expect(server.ics(href()).match(/TRIGGER:.*/g)).toHaveLength(2);
  });

  it('changes the occurrences that still had the title of the series', async () => {
    const [event] = await store(vcalendar(
      series('RRULE:FREQ=DAILY;COUNT=2'),
      changedOccurrence('20261229T100000', '20261229T170000', '20261229T180000', 'SUMMARY:Standup'),
    ));
    await update(event, { summary: 'Daily' });
    expect(agendaOf(server.ics(href()))).toEqual(['12-28 10:00-11:00 Daily', '12-29 17:00-18:00 Daily']);
  });

  it('moves a weekly series to another weekday', async () => {
    const events = await store(vcalendar(series('RRULE:FREQ=WEEKLY;BYDAY=MO,WE;COUNT=4')));
    await update(events[2], { dtstart: paris('2027-01-05T10:00'), dtend: paris('2027-01-05T11:00') }, 'all', true);
    expect(server.ics(href())).toMatch(/RRULE:.*BYDAY=TU,TH/);
    expect(agendaOf(server.ics(href())).map((line) => line.slice(0, 5))).toEqual(['12-29', '12-31', '01-05', '01-07']);
  });

  const monthly = (rule: string, start: string) => vcalendar(component(
    'VEVENT', 'UID:series', 'SUMMARY:Review', `DTSTART${at(`${start}T100000`)}`, `DTEND${at(`${start}T110000`)}`, `RRULE:FREQ=MONTHLY;${rule}`,
  ));
  const daysOf = (ics: string) => agendaOf(ics, '2026-12-01', '2027-08-01').map((line) => line.slice(0, 5));

  it.each([
    ['another weekday of the same week', 'BYDAY=4TH;COUNT=5', '20270128', 4, '2027-05-28', ['01-22', '02-26', '03-26', '04-23', '05-28']],
    ['the last days of the month', 'BYDAY=4TH;COUNT=3', '20270128', 0, '2027-01-29', ['01-29', '02-26', '03-26']],
    ['another day number', 'BYMONTHDAY=15;COUNT=3', '20270115', 1, '2027-02-18', ['01-18', '02-18', '03-18']],
    ['the next month', 'COUNT=3', '20270130', 1, '2027-04-01', ['02-01', '03-01', '04-01']],
  ])('moves every month of a monthly series to %s', async (_target, rule, start, index, day, expected) => {
    const events = await store(monthly(rule, start));
    const offset = day > '2027-03-28' ? '+02:00' : '+01:00';
    await update(events[index], { dtstart: new Date(`${day}T10:00:00${offset}`), dtend: new Date(`${day}T11:00:00${offset}`) }, 'all', true);
    expect(daysOf(server.ics(href()))).toEqual(expected);
  });

  it.each([
    ['15', '20270115', 0, '2027-01-30', ['01-30', '03-30', '04-30']],
    ['30', '20270430', 1, '2027-05-31', ['05-31', '07-31', '08-31']],
  ])('moves a monthly series from day %s to a day some months lack', async (_day, start, index, day, expected) => {
    const events = await store(monthly('COUNT=3', start));
    const offset = day > '2027-03-28' ? '+02:00' : '+01:00';
    await update(events[index], { dtstart: new Date(`${day}T12:00:00${offset}`), dtend: new Date(`${day}T13:00:00${offset}`) }, 'all', true);
    expect(agendaOf(server.ics(href()), '2026-12-01', '2027-12-01').map((line) => line.slice(0, 5))).toEqual(expected);
    expect(alerts).toEqual([]);
  });

  it.each([
    ['a monthly series moved to the 30th', () => monthly('COUNT=3', '20270115'), '2027-01-30'],
    ['a series without time zone', () => vcalendar(component(
      'VEVENT', 'UID:series', 'SUMMARY:Local', 'DTSTART:20270115T100000', 'DTEND:20270115T110000', 'RRULE:FREQ=WEEKLY;UNTIL=20270201T120000Z',
    )), '2027-01-16'],
  ])('still offers to edit all the events of %s', async (_name, ics, day) => {
    const [event] = await store(ics());
    await update(event, { dtstart: new Date(`${day}T10:00:00`), dtend: new Date(`${day}T11:00:00`) }, 'all', true);
    await syncCalendarDelta(account, personal);
    const [moved] = await localEvents();
    expect(decideMoveEventScope(moved)).toEqual({ kind: 'prompt' });
  });

  it('keeps the days when the series would end before the moved occurrence', async () => {
    await store(monthly('INTERVAL=2;BYMONTHDAY=31;COUNT=5', '20270131'));
    const original = daysOf(server.ics(href()));
    const events = await localEvents();
    const last = events.at(-1)!;
    const day = new Date(last.dtstart.getTime() + 86_400_000);
    await update(last, { dtstart: day, dtend: new Date(day.getTime() + 3_600_000) }, 'all', true);
    expect(daysOf(server.ics(href()))).toEqual(original);
    expect(alerts).toHaveLength(1);
  });

  it('keeps the rule of a monthly series moved from an extra occurrence', async () => {
    const events = await store(monthly(`BYDAY=2TU;COUNT=2\r\nRDATE${at('20270120T100000')}`, '20270112'));
    await update(events[1], { dtstart: paris('2027-01-21T10:00'), dtend: paris('2027-01-21T11:00') }, 'all', true);
    expect(server.ics(href())).toContain('BYDAY=2TU');
    expect(alerts).toHaveLength(1);
  });

  it('moves a fortnightly series by whole fortnights', async () => {
    const events = await store(vcalendar(component(
      'VEVENT', 'UID:series', 'SUMMARY:Shift', `DTSTART${at('20270108T100000')}`, `DTEND${at('20270108T110000')}`, 'RRULE:FREQ=WEEKLY;INTERVAL=2;BYDAY=FR,SU;COUNT=2',
    )));
    await update(events[0], { dtstart: paris('2027-01-22T10:00'), dtend: paris('2027-01-22T11:00') }, 'all', true);
    expect(daysOf(server.ics(href()))).toEqual(['01-22', '01-24']);
  });

  it('keeps the days of a fortnightly series that would spread over two weeks', async () => {
    const events = await store(vcalendar(component(
      'VEVENT', 'UID:series', 'SUMMARY:Shift', `DTSTART${at('20270108T100000')}`, `DTEND${at('20270108T110000')}`, 'RRULE:FREQ=WEEKLY;INTERVAL=2;BYDAY=FR,SU;COUNT=4',
    )));
    const original = daysOf(server.ics(href()));
    await update(events[0], { dtstart: paris('2027-01-09T10:00'), dtend: paris('2027-01-09T11:00') }, 'all', true);
    expect(daysOf(server.ics(href()))).toEqual(original);
    expect(alerts).toHaveLength(1);
  });

  it('moves the end of the series with it', async () => {
    const events = await store(monthly('BYDAY=4TH;UNTIL=20270401T000000Z', '20270128'));
    await update(events[2], { dtstart: paris('2027-03-26T10:00'), dtend: paris('2027-03-26T11:00') }, 'all', true);
    expect(daysOf(server.ics(href()))).toEqual(['01-22', '02-26', '03-26']);
  });

  it('takes the date and the rule changed together', async () => {
    const [event] = await store(vcalendar(series('RRULE:FREQ=DAILY;BYDAY=MO,TU,WE,TH,FR;COUNT=3')));
    await update(event, { dtstart: paris('2026-12-30T10:00'), dtend: paris('2026-12-30T11:00'), rrule: { freq: 'WEEKLY', count: 2 } });
    expect(agendaOf(server.ics(href()))).toEqual(['12-30 10:00-11:00 Standup', '01-06 10:00-11:00 Standup']);
  });

  it('removes a guest from the changed occurrences too', async () => {
    const [bob, carol] = ['ATTENDEE:mailto:bob@example.org', 'ATTENDEE:mailto:carol@example.org'];
    const [event] = await store(vcalendar(
      series('RRULE:FREQ=DAILY;COUNT=3', 'ORGANIZER:mailto:me@example.org', bob, carol),
      changedOccurrence('20261229T100000', '20261229T170000', '20261229T180000', 'SUMMARY:Moved', 'ORGANIZER:mailto:me@example.org', bob, carol, 'ATTENDEE:mailto:dan@example.org'),
    ));
    await update(event, { attendees: event.attendees.filter(({ email }) => !email.startsWith('carol')) });
    expect(server.ics(href())).not.toContain('carol');
    expect(server.ics(href())).toContain('dan@example.org');
  });

  it('keeps the answer of a guest who was already on a changed occurrence', async () => {
    const [event] = await store(vcalendar(
      series('RRULE:FREQ=DAILY;COUNT=2', 'ORGANIZER:mailto:me@example.org', 'ATTENDEE:mailto:bob@example.org'),
      changedOccurrence('20261229T100000', '20261229T170000', '20261229T180000', 'SUMMARY:Moved', 'ORGANIZER:mailto:me@example.org', 'ATTENDEE;PARTSTAT=ACCEPTED:mailto:dan@example.org'),
    ));
    await update(event, { attendees: [...event.attendees, { email: 'dan@example.org' }] });
    expect(server.ics(href())).toContain('ATTENDEE;PARTSTAT=ACCEPTED:mailto:dan@example.org');
  });

  it('raises the revision of a changed occurrence it resizes', async () => {
    const [event] = await store(vcalendar(
      series('RRULE:FREQ=DAILY;COUNT=2', 'SEQUENCE:1'),
      changedOccurrence('20261229T100000', '20261229T100000', '20261229T110000', 'SUMMARY:Farewell', 'SEQUENCE:1'),
    ));
    await update(event, { dtend: paris('2026-12-28T12:00') }, 'all', true);
    expect(server.ics(href()).match(/SEQUENCE:\d/g)).toEqual(['SEQUENCE:2', 'SEQUENCE:2']);
  });

  it('works on a series in an unknown zone that has an end date', async () => {
    const events = await store(vcalendar(component(
      'VEVENT', 'UID:series', 'SUMMARY:Outlook', `DTSTART${at('20261228T100000', 'Mars Standard Time')}`, `DTEND${at('20261228T110000', 'Mars Standard Time')}`, 'RRULE:FREQ=DAILY;UNTIL=20261231T120000Z',
    )));
    await remove(events[2], 'thisAndFollowing');
    expect(alerts).toEqual([]);
    expect(agendaOf(server.ics(href()))).toHaveLength(2);
  });

  it('leaves the changed occurrences it did not touch at their revision', async () => {
    const [event] = await store(vcalendar(
      series('RRULE:FREQ=DAILY;COUNT=3', 'SEQUENCE:1'),
      changedOccurrence('20261229T100000', '20261229T170000', '20261229T180000', 'SUMMARY:Farewell', 'SEQUENCE:1'),
    ));
    await update(event, { summary: 'Daily' });
    expect(server.ics(href()).match(/SEQUENCE:\d/g)).toEqual(['SEQUENCE:2', 'SEQUENCE:1']);
  });

  it('keeps its days when the rule cannot follow, and takes the new time', async () => {
    const [event] = await store(vcalendar(series('RRULE:FREQ=DAILY;BYDAY=MO,TU,WE,TH,FR;COUNT=2')));
    await update(event, { dtstart: paris('2026-12-29T12:00'), dtend: paris('2026-12-29T13:00') }, 'all', true);
    expect(agendaOf(server.ics(href()))).toEqual(['12-28 12:00-13:00 Standup', '12-29 12:00-13:00 Standup']);
  });

  it('keeps the wall clock time across a daylight saving change', async () => {
    const events = await store(vcalendar(component(
      'VEVENT', 'UID:series', 'SUMMARY:Standup', `DTSTART${at('20270102T100000')}`, `DTEND${at('20270102T110000')}`, 'RRULE:FREQ=WEEKLY;COUNT=15',
    )));
    const beforeChange = events.find(({ dtstart }) => dtstart.getTime() === paris('2027-03-27T10:00').getTime())!;
    await update(beforeChange, { dtstart: new Date('2027-03-29T10:00:00+02:00'), dtend: new Date('2027-03-29T11:00:00+02:00') }, 'all', true);
    expect(agendaOf(server.ics(href()))[0]).toBe('01-04 10:00-11:00 Standup');
  });

  it('keeps the edited date when the event stops repeating', async () => {
    const events = await store(vcalendar(series('RRULE:FREQ=DAILY;COUNT=5')));
    await update(events[3], { rrule: undefined });
    expect(agendaOf(server.ics(href()))).toEqual(['12-31 10:00-11:00 Standup']);
  });

  it('drops the changed occurrences a new rule no longer has', async () => {
    const [event] = await store(COMPLETE());
    await update(event, { rrule: { freq: 'WEEKLY', count: 2 } });
    expect(agendaOf(server.ics(href()))).toEqual(['12-28 10:00-11:00 Standup', '01-04 10:00-11:00 Standup']);
  });

  it('keeps a zone the device does not know', async () => {
    const zone = [
      'BEGIN:VTIMEZONE', 'TZID:Office', 'BEGIN:STANDARD', 'DTSTART:19701025T030000', 'TZOFFSETFROM:+0200', 'TZOFFSETTO:+0100',
      'RRULE:FREQ=YEARLY;BYDAY=-1SU;BYMONTH=10', 'END:STANDARD', 'BEGIN:DAYLIGHT', 'DTSTART:19700329T020000',
      'TZOFFSETFROM:+0100', 'TZOFFSETTO:+0200', 'RRULE:FREQ=YEARLY;BYDAY=-1SU;BYMONTH=3', 'END:DAYLIGHT', 'END:VTIMEZONE',
    ];
    const [event] = await store(vcalendar(zone, component(
      'VEVENT', 'UID:series', 'SUMMARY:Office', `DTSTART${at('20261228T100000', 'Office')}`, `DTEND${at('20261228T110000', 'Office')}`,
      'RRULE:FREQ=DAILY;COUNT=2', `EXDATE${at('20261229T100000', 'Office')}`,
    )));
    await update(event, { dtstart: paris('2026-12-28T12:00'), dtend: paris('2026-12-28T13:00') }, 'all', true);
    expect(server.ics(href())).toContain('TZID:Office');
    expect(server.ics(href())).toContain('EXDATE;TZID=Office:20261229T120000');
    expect(agendaOf(server.ics(href()))).toEqual(['12-28 12:00-13:00 Office']);
  });
});

describe('editing one occurrence', () => {
  it.each([
    ['another time zone', [`DTSTART${at('20261228T090000', 'America/New_York')}`, `DTEND${at('20261228T100000', 'America/New_York')}`], '15:00-16:00'],
    ['UTC', ['DTSTART:20261228T090000Z', 'DTEND:20261228T100000Z'], '10:00-11:00'],
  ])('does not double it in a series written in %s', async (_name, dates, hours) => {
    const events = await store(vcalendar(component('VEVENT', 'UID:series', 'SUMMARY:Call', ...dates, 'RRULE:FREQ=DAILY;COUNT=3')));
    await update(events[1], { summary: 'Edited' }, 'this');
    expect(agendaOf(server.ics(href()))).toEqual([`12-28 ${hours} Call`, `12-29 ${hours} Edited`, `12-30 ${hours} Call`]);
  });

  it('replaces a change made elsewhere, whatever zone it was written in', async () => {
    const events = await store(vcalendar(
      series('RRULE:FREQ=DAILY;COUNT=3', `EXDATE${at('20261230T100000')}`, 'URL:https://series.example'),
      component('VEVENT', 'UID:series', 'SUMMARY:Web edit', 'RECURRENCE-ID:20261229T090000Z', `DTSTART${at('20261229T170000')}`,
        `DTEND${at('20261229T180000')}`, 'URL:https://occurrence.example', 'ATTACH:https://file.example'),
    ));
    await update(events[1], { summary: 'App edit' }, 'this');
    const edited = server.ics(href());
    expect(agendaOf(edited)).toEqual(['12-28 10:00-11:00 Standup', '12-29 17:00-18:00 App edit']);
    expect(edited.match(/RECURRENCE-ID/g)).toHaveLength(1);
    expect(edited).toContain('URL:https://occurrence.example');
    expect(edited).toContain('ATTACH:https://file.example');
    expect(edited.match(/EXDATE/g)).toHaveLength(1);
  });

  it('does not double it when it becomes all-day', async () => {
    const events = await store(vcalendar(series('RRULE:FREQ=DAILY;COUNT=3')));
    await update(events[1], { allDay: true, summary: 'Off' }, 'this');
    expect(agendaOf(server.ics(href()))).toEqual(['12-28 10:00-11:00 Standup', '12-29 Off', '12-30 10:00-11:00 Standup']);
  });

  it('does not double it when an all-day one gets a time', async () => {
    const events = await store(vcalendar(component(
      'VEVENT', 'UID:series', 'SUMMARY:Leave', 'DTSTART;VALUE=DATE:20261228', 'DTEND;VALUE=DATE:20261229', 'RRULE:FREQ=DAILY;COUNT=3',
    )));
    await update(events[1], { allDay: false, dtstart: paris('2026-12-29T09:00'), dtend: paris('2026-12-29T10:00') }, 'this');
    expect(agendaOf(server.ics(href()))).toEqual(['12-28 Leave', '12-29 09:00-10:00 Leave', '12-30 Leave']);
  });

  it('removes the text the user emptied instead of showing that of the series', async () => {
    const events = await store(vcalendar(series('RRULE:FREQ=DAILY;COUNT=2', 'LOCATION:Room 1')));
    await update(events[1], { location: '' }, 'this');
    await syncCalendarDelta(account, personal);
    expect((await localEvents()).map(({ location }) => location ?? '')).toEqual(['Room 1', '']);
  });
});

describe('editing this occurrence and the following ones', () => {
  const COMPLETE = () => vcalendar(
    series('RRULE:FREQ=DAILY;COUNT=6', `EXDATE${at('20270101T100000')}`),
    changedOccurrence('20261231T100000', '20261231T170000', '20261231T180000', 'SUMMARY:Moved'),
  );
  const newSeries = () => server.ics([...server.resources.keys()].find((resource) => resource !== href())!);

  it('shares the occurrences between both series, without loss or double', async () => {
    const events = await store(COMPLETE());
    expect(await update(events[2], { summary: 'New' }, 'thisAndFollowing')).toBe('saved');
    expect(agendaOf(server.ics(href()))).toEqual(['12-28 10:00-11:00 Standup', '12-29 10:00-11:00 Standup']);
    expect(agendaOf(newSeries())).toEqual(['12-30 10:00-11:00 New', '12-31 17:00-18:00 Moved', '01-02 10:00-11:00 New']);
    expect(newSeries()).not.toContain('UID:series');
  });

  it.each(['the new series', 'the end of the old one'])('loses nothing when the server refuses %s', async (refused) => {
    const events = await store(COMPLETE());
    const original = agendaOf(server.ics(href()));
    server.refuses = (method, url) => method === 'PUT' && (url === href()) === (refused !== 'the new series');
    expect(await update(events[2], { summary: 'New' }, 'thisAndFollowing')).toBe('failed');
    expect(server.resources.size).toBe(1);
    expect(agendaOf(server.ics(href()))).toEqual(original);
    expect(agenda(await localEvents())).toEqual(original);
  });

  it('does not double the end of the series when saved again after a cut', async () => {
    const events = await store(COMPLETE());
    let cut = true;
    server.losesReplyTo = (method) => cut && method === 'PUT' && server.resources.size === 2;
    const { result } = renderHook(() => useUpdateEvent(account, [personal]));
    const edit = { event: events[2], input: { ...eventToInput(events[2], account), summary: 'New' }, scope: 'thisAndFollowing' as const };
    await act(async () => { expect(await result.current.mutateAsync(edit)).toBe('failed'); });
    cut = false;
    await act(async () => { await result.current.mutateAsync(edit); });
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 30)); });
    expect(server.resources.size).toBe(2);
  }, 20000);

  it('does not invent occurrences from an extra one after the end', async () => {
    const events = await store(vcalendar(series('RRULE:FREQ=DAILY;COUNT=3', `RDATE${at('20270105T100000')}`, `RDATE${at('20270108T100000')}`)));
    await update(events[3], { summary: 'New' }, 'thisAndFollowing');
    expect(agendaOf(newSeries())).toEqual(['01-05 10:00-11:00 New', '01-08 10:00-11:00 New']);
    expect(agendaOf(server.ics(href()))).toHaveLength(3);
  });

  it('keeps a changed occurrence that is the last one', async () => {
    const events = await store(vcalendar(
      series(`RDATE${at('20261230T100000')}`),
      changedOccurrence('20261230T100000', '20261230T170000', '20261230T180000', 'SUMMARY:Last'),
    ));
    await update(events[1], { summary: 'New' }, 'thisAndFollowing');
    expect(agendaOf(newSeries())).toEqual(['12-30 17:00-18:00 New']);
  });

  it('does not bring a deleted occurrence back when it starts at an extra one', async () => {
    const events = await store(vcalendar(series('RRULE:FREQ=WEEKLY;COUNT=3', `RDATE${at('20261230T150000')}`, `EXDATE${at('20270104T100000')}`)));
    await update(events[1], { summary: 'New' }, 'thisAndFollowing');
    expect(agendaOf(newSeries())).toEqual(['12-30 15:00-16:00 New', '01-11 10:00-11:00 New']);
  });

  it('keeps the days of the rule when it starts at an extra occurrence', async () => {
    const events = await store(vcalendar(series('RRULE:FREQ=WEEKLY;COUNT=3', `RDATE${at('20261230T150000')}`)));
    await update(events[1], { summary: 'New' }, 'thisAndFollowing');
    expect(agendaOf(newSeries())).toEqual(['12-30 15:00-16:00 New', '01-04 10:00-11:00 New', '01-11 10:00-11:00 New']);
  });

  it('edits the whole series when it starts at its first occurrence', async () => {
    const [event] = await store(vcalendar(series('RRULE:FREQ=DAILY;COUNT=2')));
    await update(event, { summary: 'New' }, 'thisAndFollowing');
    expect(server.resources.size).toBe(1);
    expect(agendaOf(server.ics(href()))).toEqual(['12-28 10:00-11:00 New', '12-29 10:00-11:00 New']);
  });

  it('keeps the days of a series written in another time zone', async () => {
    const events = await store(vcalendar(component('VEVENT', 'UID:series', 'SUMMARY:Call', ...NEW_YORK_MONDAY, 'RRULE:FREQ=WEEKLY;BYDAY=MO;COUNT=3')));
    await update(events[1], { summary: 'New' }, 'thisAndFollowing');
    expect(agendaOf(newSeries())).toEqual(['01-12 02:00-03:00 New', '01-19 02:00-03:00 New']);
  });
});

describe('deleting', () => {
  it('removes the changed version of the deleted occurrence too', async () => {
    const events = await store(vcalendar(
      series('RRULE:FREQ=DAILY;COUNT=3'),
      changedOccurrence('20261229T100000', '20261229T170000', '20261229T180000', 'SUMMARY:Moved'),
    ));
    await remove(events[1], 'this');
    expect(server.ics(href())).not.toContain('SUMMARY:Moved');
    expect(agendaOf(server.ics(href()))).toEqual(['12-28 10:00-11:00 Standup', '12-30 10:00-11:00 Standup']);
  });

  it('removes changed and extra occurrences with the following ones', async () => {
    const events = await store(vcalendar(
      series('RRULE:FREQ=DAILY;COUNT=6', `RDATE${at('20270110T100000')}`),
      changedOccurrence('20261231T100000', '20261231T170000', '20261231T180000', 'SUMMARY:Moved'),
    ));
    await remove(events[2], 'thisAndFollowing');
    const left = ['12-28 10:00-11:00 Standup', '12-29 10:00-11:00 Standup'];
    expect(agenda(await localEvents())).toEqual(left);
    expect(agendaOf(server.ics(href()))).toEqual(left);
  });

  it('ends a series that is a list of dates', async () => {
    const events = await store(vcalendar(series(`RDATE${at('20261230T100000')}`, `RDATE${at('20270105T100000')}`)));
    expect(agenda(events)).toEqual(['12-28 10:00-11:00 Standup', '12-30 10:00-11:00 Standup', '01-05 10:00-11:00 Standup']);
    await remove(events[1], 'thisAndFollowing');
    expect(agendaOf(server.ics(href()))).toEqual(['12-28 10:00-11:00 Standup']);
  });

  it('does not extend the series when the deletion starts after its end', async () => {
    const events = await store(vcalendar(series('RRULE:FREQ=DAILY;COUNT=3', `RDATE${at('20270108T100000')}`)));
    await remove(events[3], 'thisAndFollowing');
    expect(agendaOf(server.ics(href()))).toHaveLength(3);
  });

  it('says so when the occurrence is no longer in the series', async () => {
    const events = await store(vcalendar(series('RRULE:FREQ=DAILY;COUNT=3')));
    server.put(href(), vcalendar(series('RRULE:FREQ=DAILY;COUNT=2')));
    await remove(events[2], 'this');
    expect(alerts).toHaveLength(1);
    expect(server.ics(href())).not.toContain('EXDATE');
  });

  it('deletes the event when nothing comes before', async () => {
    const [event] = await store(vcalendar(series('RRULE:FREQ=DAILY;COUNT=3')));
    await remove(event, 'thisAndFollowing');
    expect(server.resources.size).toBe(0);
  });

  it('writes dates, not times, in an all-day series', async () => {
    const allDay = vcalendar(component(
      'VEVENT', 'UID:series', 'SUMMARY:Leave', 'DTSTART;VALUE=DATE:20261228', 'DTEND;VALUE=DATE:20261229', 'RRULE:FREQ=DAILY;COUNT=6',
    ));
    await remove((await store(allDay))[3], 'this');
    expect(server.ics(href())).toContain('EXDATE;VALUE=DATE:20261231');
    await remove((await localEvents())[2], 'thisAndFollowing');
    expect(server.ics(href())).toMatch(/UNTIL=20261229(;|\r)/);
    expect(agendaOf(server.ics(href()))).toEqual(['12-28 Leave', '12-29 Leave']);
  });

  it('cuts a rule folded over two lines', async () => {
    const events = await store(vcalendar(series('RRULE:FREQ=WEEKLY;WKST=SU;UNTIL=20270331T215959Z;INTERVAL=1;BYDAY=MO,TU,WE,TH', ' ,FR')));
    await remove(events[5], 'thisAndFollowing');
    expect(agendaOf(server.ics(href()))).toHaveLength(5);
  });
});

describe('writing a single event', () => {
  it('leaves everything the user did not change as it was', async () => {
    const alarm = ['BEGIN:VALARM', 'ACTION:EMAIL', 'TRIGGER;RELATED=END:-PT15M', 'SUMMARY:mail', 'DESCRIPTION:body', 'ATTENDEE:mailto:me@example.org', 'END:VALARM'];
    const organizer = 'ORGANIZER;CN=Alice;SENT-BY="mailto:office@example.org":mailto:alice@example.org';
    const [event] = await store(vcalendar(component(
      'VEVENT', 'UID:series', 'SUMMARY:Call', `DTSTART${at('20261228T100000', 'America/New_York')}`, `DTEND${at('20261228T190000')}`,
      organizer, 'ATTENDEE;PARTSTAT=ACCEPTED:mailto:bob@example.org', 'X-CUSTOM:kept', ...alarm,
    )));
    await update(event, { summary: 'Renamed' });
    const edited = server.ics(href());
    for (const line of [organizer, 'X-CUSTOM:kept', `DTSTART${at('20261228T100000', 'America/New_York')}`, `DTEND${at('20261228T190000')}`, ...alarm]) {
      expect(edited).toContain(line);
    }
    expect(edited).toContain('SUMMARY:Renamed');
  });

  it('keeps the attachments', async () => {
    const attachments = ['ATTACH;FMTTYPE=application/pdf;FILENAME=agenda.pdf;SIZE=10240:https://cloud.example.com/agenda.pdf', 'ATTACH;FMTTYPE=text/plain;ENCODING=BASE64;VALUE=BINARY:aGVsbG8gd29ybGQ='];
    const [event] = await store(vcalendar(series(...attachments)));
    await update(event, { summary: 'Renamed' });
    for (const attachment of attachments) expect(server.ics(href())).toContain(attachment);
  });

  it('drops the formatted description that no longer matches', async () => {
    const [event] = await store(vcalendar(series('DESCRIPTION:old', 'X-ALT-DESC;FMTTYPE=text/html:<b>old</b>')));
    await update(event, { description: 'new' });
    expect(server.ics(href())).toContain('DESCRIPTION:new');
    expect(server.ics(href())).not.toContain('X-ALT-DESC');
  });

  it('resizes an event that has a duration', async () => {
    const [event] = await store(vcalendar(component('VEVENT', 'UID:series', 'SUMMARY:Call', MORNING[0], 'DURATION:PT1H')));
    await update(event, { dtend: paris('2026-12-28T13:00') }, 'all', true);
    expect(agendaOf(server.ics(href()))).toEqual(['12-28 10:00-13:00 Call']);
    expect(server.ics(href())).not.toContain('DURATION');
  });

  it('keeps a long identifier folded over two lines', async () => {
    const start = '040000008200E00074C5B7101A82E00800000000C0C5F0F0A1B2DC01000000000000000';
    const [event] = await store(vcalendar(component('VEVENT', `UID:${start}`, ' 0100AABB', 'SUMMARY:Outlook', ...MORNING)));
    await update(event, { dtstart: paris('2026-12-28T15:00'), dtend: paris('2026-12-28T16:00') }, 'all', true);
    expect(server.ics(href())).toContain(`UID:${start}0100AABB`);
  });

  it('moves an alarm set at a fixed date with the event', async () => {
    const alarm = ['BEGIN:VALARM', 'ACTION:DISPLAY', 'TRIGGER;VALUE=DATE-TIME:20261228T083000Z', 'END:VALARM'];
    const [event] = await store(vcalendar(series(...alarm)));
    await update(event, { dtstart: paris('2026-12-30T10:00'), dtend: paris('2026-12-30T11:00') }, 'all', true);
    expect(server.ics(href())).toContain('TRIGGER;VALUE=DATE-TIME:20261230T083000Z');
  });

  it('starts repeating at the same local time', async () => {
    const [event] = await store(vcalendar(component('VEVENT', 'UID:series', 'SUMMARY:Call', 'DTSTART:20261228T090000Z', 'DTEND:20261228T100000Z')));
    await update(event, { rrule: { freq: 'WEEKLY', count: 2 } });
    expect(server.ics(href())).toContain(MORNING[0]);
    expect(agendaOf(server.ics(href()))).toEqual(['12-28 10:00-11:00 Call', '01-04 10:00-11:00 Call']);
  });

  it('invites and removes guests without touching the others', async () => {
    const bob = 'ATTENDEE;PARTSTAT=ACCEPTED;X-NOTE=kept:mailto:bob@example.org';
    const [event] = await store(vcalendar(series('ORGANIZER:mailto:me@example.org', bob, 'ATTENDEE:mailto:carol@example.org')));
    await update(event, { attendees: [event.attendees[0], { email: 'dan@example.org' }] });
    const edited = server.ics(href());
    expect(edited).toContain(bob);
    expect(edited).toContain('mailto:dan@example.org');
    expect(edited).not.toContain('carol');
  });
});

describe('when something goes wrong', () => {
  it('returns to the position the server has after two moves offline', async () => {
    const [event] = await store(vcalendar(series()));
    server.offline = true;
    const moved = { ...event, dtstart: paris('2026-12-28T12:00'), dtend: paris('2026-12-28T13:00') };
    const { result } = renderHook(() => useUpdateEvent(account, [personal]));
    await act(async () => {
      const first = result.current.mutateAsync({ event, input: eventToInput(moved, account), datesOnly: true });
      await new Promise((resolve) => setTimeout(resolve, 50));
      const second = result.current.mutateAsync({
        event: moved, input: { ...eventToInput(moved, account), dtstart: paris('2026-12-28T15:00'), dtend: paris('2026-12-28T16:00') }, datesOnly: true,
      });
      expect(await Promise.all([first, second])).toEqual(['failed', 'failed']);
    });
    expect(agenda(await localEvents())).toEqual(['12-28 10:00-11:00 Standup']);
  }, 30000);

  it('shows the written version when only the reply was lost', async () => {
    const [event] = await store(vcalendar(series()));
    server.losesReplyTo = (method) => method === 'PUT';
    expect(await update(event, { summary: 'Written' })).toBe('failed');
    server.losesReplyTo = () => false;
    await syncCalendarDelta(account, personal);
    expect(agenda(await localEvents())).toEqual(['12-28 10:00-11:00 Written']);
  }, 20000);

  it('corrects a change that never reached the server once the calendar is read again', async () => {
    const [event] = await store(vcalendar(series()));
    releasePending(await patchEvent(event, { dtstart: paris('2026-12-28T15:00'), dtend: paris('2026-12-28T16:00') }));
    requestFullReread(account.id, personal.id);
    await syncCalendarDelta(account, personal);
    expect(agenda(await localEvents())).toEqual(['12-28 10:00-11:00 Standup']);
  });

  it('shows a change made elsewhere during a write that succeeded', async () => {
    const [event] = await store(vcalendar(series(...invited())));
    const install = global.fetch;
    server.put(href(), server.ics(href()).replace('T100000', 'T150000').replace('T110000', 'T160000'));
    global.fetch = (async (url: string, init: RequestInit) => {
      const response = await install(url, init);
      if (init?.method === 'PUT') {
        global.fetch = install;
        await syncCalendarDelta(account, personal);
      }
      return response;
    }) as typeof fetch;
    await runAction(() => useRespondToEvent(account), { event, ownAddress: 'me@example.org', response: 'ACCEPTED' as const });
    await syncCalendarDelta(account, personal);
    expect(agenda(await localEvents())).toEqual(['12-28 15:00-16:00 Standup']);
  });

  it('shows a change made elsewhere during a write that failed', async () => {
    const [event] = await store(vcalendar(series()));
    server.refuses = (method) => method === 'DELETE';
    const install = global.fetch;
    global.fetch = (async (url: string, init: RequestInit) => {
      if (init?.method === 'DELETE') {
        global.fetch = install;
        server.put(href(), server.ics(href()).replace('T100000', 'T150000').replace('T110000', 'T160000'));
        await syncCalendarDelta(account, personal);
      }
      return install(url, init);
    }) as typeof fetch;
    await remove(event);
    await syncCalendarDelta(account, personal);
    expect(agenda(await localEvents())).toEqual(['12-28 15:00-16:00 Standup']);
  }, 20000);

  it('creates the event once when saved again after a lost reply', async () => {
    const { result } = renderHook(() => useCreateEvent(account, [personal]));
    const input = {
      summary: 'Typed', calendarId: personal.id, dtstart: paris('2026-12-28T10:00'), dtend: paris('2026-12-28T11:00'),
      allDay: false, attendees: [], withTalkRoom: false, organizerEmail: 'me@example.org', organizerName: 'Me',
    };
    server.losesReplyTo = (method) => method === 'PUT';
    await act(async () => { expect(await result.current.mutateAsync(input)).toBe('failed'); });
    server.losesReplyTo = () => false;
    await act(async () => { expect(await result.current.mutateAsync(input)).toBe('saved'); });
    expect(server.resources.size).toBe(1);
    await act(async () => { await result.current.mutateAsync({ ...input, summary: 'Another' }); });
    expect(server.resources.size).toBe(2);
  }, 20000);

  it('keeps the form open and the calendar unchanged when a creation fails', async () => {
    server.offline = true;
    const outcome = await runAction(() => useCreateEvent(account, [personal]), {
      summary: 'Typed', calendarId: personal.id, dtstart: paris('2026-12-28T10:00'), dtend: paris('2026-12-28T11:00'),
      allDay: false, attendees: [], withTalkRoom: false, organizerEmail: 'me@example.org', organizerName: 'Me',
    });
    expect(outcome).toBe('failed');
    expect(await localEvents()).toEqual([]);
  }, 20000);
});

describe('the same event in two calendars', () => {
  const copy = (summary: string) => vcalendar(component('VEVENT', 'UID:series', `SUMMARY:${summary}`, ...MORNING));

  async function storeBoth() {
    await store(copy('Mine'));
    const events = await store(copy('Colleague'), shared);
    return { mine: events.find(({ summary }) => summary === 'Mine')!, colleague: events.find(({ summary }) => summary === 'Colleague')! };
  }

  it('opens the copy that was pressed', async () => {
    await storeBoth();
    for (const [calendar, summary] of [[personal, 'Mine'], [shared, 'Colleague']] as const) {
      const { result } = renderHook(() => useEventByUid(account.id, 'series', calendar.id));
      await act(async () => { await new Promise((resolve) => setTimeout(resolve, 30)); });
      expect(result.current?.summary).toBe(summary);
    }
  });

  it('moves and deletes only that copy', async () => {
    const { mine, colleague } = await storeBoth();
    await update(mine, { dtstart: paris('2026-12-28T15:00'), dtend: paris('2026-12-28T16:00') }, 'all', true);
    expect(agenda(await localEvents())).toEqual(['12-28 10:00-11:00 Colleague', '12-28 15:00-16:00 Mine']);
    await remove(colleague);
    expect(agenda(await localEvents())).toEqual(['12-28 15:00-16:00 Mine']);
  });

  it('does not overwrite the other copy when changing calendar', async () => {
    const { mine } = await storeBoth();
    expect(await update(mine, { calendarId: shared.id })).toBe('failed');
    expect(server.ics(href('series', shared))).toContain('SUMMARY:Colleague');
    expect(server.ics(href())).toContain('SUMMARY:Mine');
  });
});

describe('changing calendar', () => {
  it('moves the event with its changes', async () => {
    const [event] = await store(vcalendar(series()));
    expect(await update(event, { calendarId: shared.id, summary: 'Renamed' })).toBe('saved');
    expect([...server.resources.keys()]).toEqual([href('series', shared)]);
    expect((await localEvents()).map(({ calendarId, summary }) => [calendarId, summary])).toEqual([[shared.id, 'Renamed']]);
  });

  it('keeps the changes, and can be saved again, when the server refuses the move', async () => {
    const [event] = await store(vcalendar(series()));
    server.refuses = (method) => method === 'MOVE';
    expect(await update(event, { calendarId: shared.id, summary: 'Renamed' })).toBe('failed');
    server.refuses = () => false;
    await syncCalendarDelta(account, personal);
    const [current] = await localEvents();
    expect(current.summary).toBe('Renamed');
    expect(await update(current, { calendarId: shared.id })).toBe('saved');
    expect([...server.resources.keys()]).toEqual([href('series', shared)]);
  });
});

describe('importing through the form', () => {
  const FILE = vcalendar(
    component('VEVENT', 'UID:series', 'SUMMARY:Call', ...NEW_YORK_MONDAY, 'RRULE:FREQ=WEEKLY;BYDAY=MO;COUNT=3', 'STATUS:TENTATIVE', 'TRANSP:TRANSPARENT'),
    component('VEVENT', 'UID:series', 'SUMMARY:Moved', `RECURRENCE-ID${at('20270111T200000', 'America/New_York')}`,
      `DTSTART${at('20270112T200000', 'America/New_York')}`, `DTEND${at('20270112T210000', 'America/New_York')}`),
  );
  const importFile = (ics: string, changes: Partial<CreateEventInput> = {}) => {
    const values = eventToFormValues(parseIcsToEvents(ics)[0], ics);
    return runAction(() => useCreateEvent(account, [personal]), {
      ...values, calendarId: personal.id, withTalkRoom: false, organizerEmail: 'me@example.org', organizerName: 'Me', ...changes,
    } as CreateEventInput);
  };

  it('keeps the zone, the changed occurrences and the status of the file', async () => {
    expect(await importFile(FILE)).toBe('saved');
    expect(agendaOf(server.ics(href()))).toEqual(agendaOf(FILE));
    expect(server.ics(href())).toContain('STATUS:TENTATIVE');
    expect(server.ics(href())).toContain('TRANSP:TRANSPARENT');
    expect(agenda(await localEvents())).toEqual(agendaOf(FILE));
  });

  it('applies what was changed in the form', async () => {
    await importFile(FILE, { summary: 'Weekly call' });
    expect(agendaOf(server.ics(href())).map((line) => line.slice(18))).toEqual(['Weekly call', 'Moved', 'Weekly call']);
  });

  it('shows the event when only the reply was lost', async () => {
    server.losesReplyTo = (method) => method === 'PUT';
    expect(await importFile(FILE)).toBe('failed');
    expect(agenda(await localEvents())).toEqual(agendaOf(FILE));
  }, 20000);

  it.each(['private', 'public'] as const)('creates a %s Talk room that can be joined, and keeps the typed place', async (talkRoomType) => {
    (createTalkRoom as jest.Mock).mockResolvedValue({ url: 'https://cloud.example.com/call/abc' });
    await runAction(() => useCreateEvent(account, [personal]), {
      uid: 'meeting', summary: 'Meeting', calendarId: personal.id, dtstart: paris('2026-12-28T10:00'), dtend: paris('2026-12-28T11:00'),
      allDay: false, attendees: [], location: 'Room 1', description: 'Agenda', withTalkRoom: true, talkRoomType,
      organizerEmail: 'me@example.org', organizerName: 'Me',
    });
    expect(createTalkRoom).toHaveBeenLastCalledWith(account, 'Meeting', talkRoomType);
    const [event] = await localEvents();
    expect(event.talkUrl).toBe('https://cloud.example.com/call/abc');
    expect(event.location).toBe('https://cloud.example.com/call/abc');
    for (const text of ['Agenda', 'Room 1', 'Talk: https://cloud.example.com/call/abc']) expect(event.description).toContain(text);
  });

  it('does not give an event the Talk room of another one', async () => {
    const rooms: string[] = [];
    (createTalkRoom as jest.Mock).mockImplementation(async (_account, name) => {
      rooms.push(name);
      return { url: `https://cloud.example.com/call/${rooms.length}` };
    });
    const { result } = renderHook(() => useCreateEvent(account, [personal]));
    const input = (uid: string) => ({
      uid, summary: uid, calendarId: personal.id, dtstart: paris('2026-12-28T10:00'), dtend: paris('2026-12-28T11:00'),
      allDay: false, attendees: [], withTalkRoom: true, organizerEmail: 'me@example.org', organizerName: 'Me',
    });
    server.refuses = (method) => method === 'PUT';
    await act(async () => { await result.current.mutateAsync(input('first')); });
    server.refuses = () => false;
    await act(async () => { await result.current.mutateAsync(input('second')); });
    await act(async () => { await result.current.mutateAsync(input('first')); });
    expect(rooms).toEqual(['first', 'second']);
    expect(server.ics(href('first'))).toContain('/call/1');
    expect(server.ics(href('second'))).toContain('/call/2');
  }, 20000);

  it('does not overwrite an event the app had not seen', async () => {
    server.put(href(), vcalendar(series()));
    expect(await importFile(FILE)).toBe('failed');
    expect(server.ics(href())).toContain('SUMMARY:Standup');
  });

  it('puts the existing event back when overwriting fails', async () => {
    const [event] = await store(vcalendar(series()));
    server.refuses = (method) => method === 'PUT';
    const values = eventToFormValues(parseIcsToEvents(FILE)[0], FILE);
    expect(await importFile(FILE, { imported: { ...values.imported!, overwrite: true } })).toBe('failed');
    expect(await localEvents()).toEqual([expect.objectContaining({ summary: event.summary })]);
  }, 20000);
});
