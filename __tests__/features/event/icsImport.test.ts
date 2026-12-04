jest.mock('expo-file-system/legacy', () => ({
  cacheDirectory: 'file:///cache/',
  copyAsync: jest.fn(),
  readAsStringAsync: jest.fn(),
  deleteAsync: jest.fn(),
}));

import * as FileSystem from 'expo-file-system/legacy';

import {
  IcsImportError,
  sanitizeIcs,
  parseIcsToEvents,
  extractOrganizerName,
  eventToFormValues,
  readIcsUri,
  splitIcsByUid,
  assignMissingUids,
  uploadIcsEvents,
} from '@/features/event/utils/icsImport';

const sampleIcs = `BEGIN:VCALENDAR\r\nVERSION:2.0\r\nPRODID:-//Test//EN\r\nBEGIN:VEVENT\r\nUID:event-abc-123\r\nSUMMARY:Team Meeting\r\nDTSTART:20260601T140000Z\r\nDTEND:20260601T150000Z\r\nDESCRIPTION:Weekly sync\r\nLOCATION:Room A\r\nORGANIZER;CN=John Doe:mailto:john@example.com\r\nATTENDEE;CN=Alice;RSVP=TRUE:mailto:alice@example.com\r\nCATEGORIES:meeting\r\nEXDATE:20260608T140000Z\r\nEND:VEVENT\r\nEND:VCALENDAR`;

const multiEventIcs = `BEGIN:VCALENDAR\r\nVERSION:2.0\r\nBEGIN:VEVENT\r\nUID:first-uid\r\nSUMMARY:First Event\r\nDTSTART:20260601T100000Z\r\nDTEND:20260601T110000Z\r\nEND:VEVENT\r\nBEGIN:VEVENT\r\nUID:second-uid\r\nSUMMARY:Second Event\r\nDTSTART:20260602T100000Z\r\nDTEND:20260602T110000Z\r\nEND:VEVENT\r\nEND:VCALENDAR`;

const todoIcs = `BEGIN:VCALENDAR\r\nVERSION:2.0\r\nBEGIN:VTODO\r\nUID:todo-1\r\nSUMMARY:A task\r\nDUE:20260601T120000Z\r\nEND:VTODO\r\nEND:VCALENDAR`;

const { copyAsync, readAsStringAsync, deleteAsync } = FileSystem as unknown as {
  copyAsync: jest.Mock;
  readAsStringAsync: jest.Mock;
  deleteAsync: jest.Mock;
};

describe('sanitizeIcs', () => {
  it('removes a UTF-8 BOM', () => {
    const withBom = `\uFEFF${sampleIcs}`;
    expect(sanitizeIcs(withBom)).not.toMatch(/^\uFEFF/);
  });

  it('normalizes mixed line endings to CRLF', () => {
    const lfOnly = sampleIcs.replace(/\r\n/g, '\n');
    const sanitized = sanitizeIcs(lfOnly);
    expect(sanitized).toContain('BEGIN:VEVENT\r\n');
    expect(sanitized).not.toMatch(/[^\r]\n/);
  });

  it('trims leading and trailing whitespace', () => {
    const padded = `\n\n${sampleIcs}\n\n`;
    expect(sanitizeIcs(padded)).toMatch(/^BEGIN:VCALENDAR/);
    expect(sanitizeIcs(padded)).toMatch(/END:VCALENDAR$/);
  });
});

describe('parseIcsToEvents', () => {
  it('parses a single VEVENT into a CalendarEvent', () => {
    const [event] = parseIcsToEvents(sampleIcs);
    expect(event.uid).toBe('event-abc-123');
    expect(event.summary).toBe('Team Meeting');
    expect(event.allDay).toBe(false);
    expect(event.attendees).toHaveLength(1);
    expect(event.attendees[0].email).toBe('alice@example.com');
  });

  it('returns multiple master VEVENTs from one file', () => {
    const events = parseIcsToEvents(multiEventIcs);
    expect(events).toHaveLength(2);
    expect(events.map((e) => e.uid)).toEqual(['first-uid', 'second-uid']);
  });

  it('ignores VTODOs', () => {
    const events = parseIcsToEvents(todoIcs);
    expect(events).toHaveLength(0);
  });
});

describe('extractOrganizerName', () => {
  it('returns the ORGANIZER CN parameter for the matching UID', () => {
    expect(extractOrganizerName(sampleIcs, 'event-abc-123')).toBe('John Doe');
  });

  it('returns undefined when the event has no organizer', () => {
    expect(extractOrganizerName(multiEventIcs, 'first-uid')).toBeUndefined();
  });
});

describe('eventToFormValues', () => {
  it('carries the UID and parsed extra lines', () => {
    const [event] = parseIcsToEvents(sampleIcs);
    const form = eventToFormValues(event, sampleIcs);
    expect(form.uid).toBe('event-abc-123');
    expect(form.extraLines).toContain('CATEGORIES:meeting');
    expect(form.extraLines).toContain('EXDATE:20260608T140000Z');
    expect(form.summary).toBe('Team Meeting');
    expect(form.rrule).toBeUndefined();
  });

  it('keeps the raw RRULE line when parseRrule cannot represent it', () => {
    const byMonthDayIcs = `BEGIN:VCALENDAR\r\nVERSION:2.0\r\nBEGIN:VEVENT\r\nUID:monthly-uid\r\nSUMMARY:Monthly\r\nDTSTART:20260615T100000Z\r\nDTEND:20260615T110000Z\r\nRRULE:FREQ=MONTHLY;BYMONTHDAY=15\r\nEND:VEVENT\r\nEND:VCALENDAR`;
    const [event] = parseIcsToEvents(byMonthDayIcs);
    const form = eventToFormValues(event, byMonthDayIcs);
    expect(form.rrule).toBeUndefined();
    expect(form.extraLines).toContain('RRULE:FREQ=MONTHLY;BYMONTHDAY=15');
  });

  it('parses a supported RRULE instead of duplicating it in extraLines', () => {
    const weeklyIcs = `BEGIN:VCALENDAR\r\nVERSION:2.0\r\nBEGIN:VEVENT\r\nUID:weekly-uid\r\nSUMMARY:Weekly\r\nDTSTART:20260601T100000Z\r\nDTEND:20260601T110000Z\r\nRRULE:FREQ=WEEKLY;BYDAY=MO\r\nEND:VEVENT\r\nEND:VCALENDAR`;
    const [event] = parseIcsToEvents(weeklyIcs);
    const form = eventToFormValues(event, weeklyIcs);
    expect(form.rrule).toEqual({ freq: 'WEEKLY', byDay: ['MO'] });
    expect(form.extraLines.some((l) => /^RRULE:/i.test(l))).toBe(false);
  });
});

describe('readIcsUri', () => {
  beforeEach(() => {
    copyAsync.mockReset();
    readAsStringAsync.mockReset();
    deleteAsync.mockReset();
  });

  it('rejects a crafted deep link with a non-file/content scheme', async () => {
    await expect(readIcsUri('https://evil.test/x.ics')).rejects.toBeInstanceOf(IcsImportError);
    await expect(readIcsUri('nextcloud-calendar://event/import')).rejects.toBeInstanceOf(IcsImportError);
    expect(readAsStringAsync).not.toHaveBeenCalled();
  });

  it('rejects file:// URIs that do not name an .ics file', async () => {
    // the private-storage read a hostile deep link would attempt
    await expect(readIcsUri('file:///data/data/com.soluce.nextcloudcalendar/databases/db')).rejects.toBeInstanceOf(IcsImportError);
    await expect(readIcsUri('file:///sdcard/Documents/notes.txt')).rejects.toBeInstanceOf(IcsImportError);
    expect(readAsStringAsync).not.toHaveBeenCalled();
  });

  it('accepts file:// URIs ending in .ics (case-insensitive)', async () => {
    readAsStringAsync.mockResolvedValue(sampleIcs);
    await expect(readIcsUri('file:///sdcard/Download/CALENDAR.ICS')).resolves.toBe(sampleIcs);
  });

  it('copies a content:// URI to cache, reads, and cleans up', async () => {
    copyAsync.mockResolvedValue(undefined);
    readAsStringAsync.mockResolvedValue(sampleIcs);
    deleteAsync.mockResolvedValue(undefined);

    const result = await readIcsUri('content://com.example/files/test.ics');
    expect(result).toBe(sampleIcs);
    expect(copyAsync).toHaveBeenCalledWith(
      expect.objectContaining({ from: 'content://com.example/files/test.ics' }),
    );
    expect(deleteAsync).toHaveBeenCalled();
  });

  it('throws an IcsImportError when reading fails', async () => {
    copyAsync.mockResolvedValue(undefined);
    readAsStringAsync.mockRejectedValue(new Error('permission denied'));

    await expect(readIcsUri('content://com.example/files/test.ics')).rejects.toBeInstanceOf(
      IcsImportError,
    );
  });

  it('reads a file:// URI directly', async () => {
    readAsStringAsync.mockResolvedValue(sampleIcs);

    const result = await readIcsUri('file:///data/data/test.ics');
    expect(result).toBe(sampleIcs);
    expect(copyAsync).not.toHaveBeenCalled();
  });
});

describe('splitIcsByUid', () => {
  it('emits one standalone calendar per UID with its overrides and no METHOD', () => {
    const invite = multiEventIcs
      .replace('VERSION:2.0\r\n', 'VERSION:2.0\r\nMETHOD:REQUEST\r\n')
      .replace(
        'END:VCALENDAR',
        'BEGIN:VEVENT\r\nUID:first-uid\r\nRECURRENCE-ID:20260601T100000Z\r\nSUMMARY:Moved\r\nDTSTART:20260601T120000Z\r\nDTEND:20260601T130000Z\r\nEND:VEVENT\r\nEND:VCALENDAR',
      );
    const byUid = splitIcsByUid(invite);
    expect([...byUid.keys()]).toEqual(['first-uid', 'second-uid']);
    const first = byUid.get('first-uid')!;
    expect(first.match(/BEGIN:VEVENT/g)).toHaveLength(2);
    expect(first).not.toContain('second-uid');
    expect(first).not.toContain('METHOD');
    expect(parseIcsToEvents(byUid.get('second-uid')!).map((event) => event.summary)).toEqual(['Second Event']);
  });
});

describe('assignMissingUids', () => {
  const withoutUid = multiEventIcs.replace('UID:second-uid\r\n', '');

  it('gives a VEVENT without UID one that the list and the bulk import agree on', () => {
    const fixed = assignMissingUids(withoutUid, () => 'generated-uid');
    expect(parseIcsToEvents(fixed).map((event) => event.uid)).toEqual(['first-uid', 'generated-uid']);
    expect([...splitIcsByUid(fixed).keys()]).toEqual(['first-uid', 'generated-uid']);
  });

  it('leaves a file whose events all have a UID untouched', () => {
    expect(assignMissingUids(multiEventIcs, () => 'unused')).toBe(multiEventIcs);
  });
});

describe('uploadIcsEvents', () => {
  it('uploads one event at a time so SQLite-backed servers never see concurrent writes', async () => {
    let inFlight = 0;
    let maxInFlight = 0;
    const uploaded: string[] = [];
    const uids = Array.from({ length: 10 }, (_, index) => `uid-${index}`);
    const failedCount = await uploadIcsEvents(uids, async (uid) => {
      inFlight += 1;
      maxInFlight = Math.max(maxInFlight, inFlight);
      await new Promise((resolve) => setTimeout(resolve, 5));
      inFlight -= 1;
      uploaded.push(uid);
    });
    expect(failedCount).toBe(0);
    expect(uploaded.sort()).toEqual([...uids].sort());
    expect(maxInFlight).toBe(1);
  });

  it('keeps going after a failure and reports how many failed', async () => {
    const failedCount = await uploadIcsEvents(['ok-1', 'bad', 'ok-2'], async (uid) => {
      if (uid === 'bad') throw new Error('412');
    });
    expect(failedCount).toBe(1);
  });
});
