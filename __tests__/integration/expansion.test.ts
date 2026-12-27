import { syncCalendarDelta } from '@/database/sync';
import { storage } from '@/storage';

import { account, CalendarServer, calendarNamed, clearDatabase, component, localEvents, vcalendar } from '../helpers/calendarServer';

jest.mock('@/database/DatabaseProvider', () => require('../helpers/memoryDatabase').databaseProvider());

const personal = calendarNamed('personal');
const REAL_TIMERS = [
  'hrtime', 'nextTick', 'performance', 'queueMicrotask', 'requestAnimationFrame', 'cancelAnimationFrame', 'requestIdleCallback',
  'cancelIdleCallback', 'setImmediate', 'clearImmediate', 'setInterval', 'clearInterval', 'setTimeout', 'clearTimeout',
] as const;

let server: CalendarServer;

async function syncOn(day: string): Promise<void> {
  jest.useFakeTimers({ now: new Date(`${day}T12:00:00Z`), doNotFake: [...REAL_TIMERS] });
  server.requests = [];
  await syncCalendarDelta(account, personal);
}

async function lastDay(): Promise<string | undefined> {
  return (await localEvents()).at(-1)?.dtstart.toISOString().slice(0, 7);
}

describe('occurrences kept on the device', () => {
  beforeEach(async () => {
    server = new CalendarServer();
    server.install();
    jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    await clearDatabase();
    server.put(server.href(personal, 'gym'), vcalendar(component(
      'VEVENT', 'UID:gym', 'SUMMARY:Gym', 'DTSTART:20260105T180000Z', 'DTEND:20260105T190000Z', 'RRULE:FREQ=WEEKLY',
    )));
  });

  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  it('reach further as time passes, even when the calendar is synced often', async () => {
    await syncOn('2026-01-10');
    expect(await lastDay()).toBe('2027-07');
    for (const day of ['2026-03-10', '2026-05-10', '2026-07-05']) await syncOn(day);
    expect(await lastDay()).toBe('2027-07');
    await syncOn('2026-07-20');
    expect(await lastDay()).toBe('2028-01');
  });

  it('are computed again after an update from a version that never did', async () => {
    await syncOn('2026-01-10');
    storage.clearAll();
    await syncOn('2026-06-10');
    expect(await lastDay()).toBe('2027-12');
  });

  it('are computed again when the device changes time zone', async () => {
    const zone = jest.spyOn(Intl.DateTimeFormat.prototype, 'resolvedOptions');
    const inZone = (timeZone: string) => zone.mockReturnValue({ timeZone } as Intl.ResolvedDateTimeFormatOptions);

    inZone('Europe/Paris');
    await syncOn('2026-01-10');
    await syncOn('2026-01-11');
    const requestsWithoutChange = server.requests.length;
    inZone('Asia/Tokyo');
    await syncOn('2026-01-12');
    expect(server.requests.length).toBeGreaterThan(requestsWithoutChange);
    await syncOn('2026-01-13');
    expect(server.requests).toHaveLength(requestsWithoutChange);
  });
});
