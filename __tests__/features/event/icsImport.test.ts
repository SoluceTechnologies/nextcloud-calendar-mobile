jest.mock('expo-file-system/legacy', () => ({
  cacheDirectory: 'file:///cache/',
  copyAsync: jest.fn(),
  readAsStringAsync: jest.fn(),
  deleteAsync: jest.fn(),
  getInfoAsync: jest.fn(() => Promise.reject(new Error('unmocked'))),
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

const { copyAsync, readAsStringAsync, deleteAsync, getInfoAsync } = FileSystem as unknown as {
  copyAsync: jest.Mock;
  readAsStringAsync: jest.Mock;
  deleteAsync: jest.Mock;
  getInfoAsync: jest.Mock;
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

describe('readIcsUri — hostile size surface', () => {
  const MAX = 10 * 1024 * 1024;

  beforeEach(() => {
    jest.clearAllMocks();
    getInfoAsync.mockRejectedValue(new Error('no metadata'));
  });

  it('rejects an oversized file reported by metadata without reading it in full', async () => {
    getInfoAsync.mockResolvedValue({ exists: true, size: MAX + 1 });

    await expect(readIcsUri('file:///huge.ics')).rejects.toMatchObject({ code: 'tooLarge' });
    expect(readAsStringAsync).not.toHaveBeenCalled();
  });

  it('rejects an oversized content:// share BEFORE copying it to cache', async () => {
    // disk exhaustion vector: the size check on the content resolver metadata
    // must run before copyAsync writes anything
    getInfoAsync.mockResolvedValue({ exists: true, size: MAX + 1 });

    await expect(readIcsUri('content://evil/huge.ics')).rejects.toMatchObject({ code: 'tooLarge' });
    expect(copyAsync).not.toHaveBeenCalled();
    expect(readAsStringAsync).not.toHaveBeenCalled();
  });

  it('rejects via cache-copy metadata when the content resolver hides the size', async () => {
    getInfoAsync.mockImplementation((target: string) =>
      target.startsWith('file:///cache/')
        ? Promise.resolve({ exists: true, size: MAX + 1 })
        : Promise.reject(new Error('no metadata')),
    );
    copyAsync.mockResolvedValue(undefined);

    await expect(readIcsUri('content://evil/huge.ics')).rejects.toMatchObject({ code: 'tooLarge' });
    expect(readAsStringAsync).not.toHaveBeenCalled();
  });

  it('still enforces the cap through the bounded read when metadata is missing', async () => {
    // a filesystem that cannot report sizes must not be a bypass: the read
    // itself is bounded and the oversized truncated content is rejected
    readAsStringAsync.mockImplementation((_p: string, opts: any) => {
      const big = 'X'.repeat(MAX + 5);
      return Promise.resolve(big.slice(0, opts?.length ?? big.length));
    });

    await expect(readIcsUri('file:///huge.ics')).rejects.toMatchObject({ code: 'tooLarge' });
    // the read was bounded — never a full buffering
    expect(readAsStringAsync.mock.calls[0][1].length).toBe(MAX + 1);
  });

  it('accepts a file exactly at the limit', async () => {
    readAsStringAsync.mockImplementation((_p: string, opts: any) => {
      const big = 'X'.repeat(MAX);
      return Promise.resolve(big.slice(0, opts?.length ?? big.length));
    });

    await expect(readIcsUri('file:///exact.ics')).resolves.toHaveLength(MAX);
  });
});

describe('parseIcsToEvents — hostile input fuzzing', () => {
  const cases: [string, string][] = [
    ['empty input', ''],
    ['unterminated VEVENT', 'BEGIN:VCALENDAR\r\nBEGIN:VEVENT\r\nUID:x\r\nSUMMARY:y'],
    ['binary blob noise', '\x00\x01\x02BEGIN:VCALENDAR\r\n\xff\xfeEND:VCALENDAR'],
    ['unclosed quotes', 'BEGIN:VCALENDAR\r\nBEGIN:VEVENT\r\nUID:x\r\nSUMMARY:unclosed "quote\r\nEND:VEVENT\r\nEND:VCALENDAR'],
    ['lone backslashes', 'BEGIN:VCALENDAR\r\nBEGIN:VEVENT\r\nUID:x\r\nSUMMARY:trail\\\r\nEND:VEVENT\r\nEND:VCALENDAR'],
    ['no calendar wrapper at all', 'UID:x\r\nSUMMARY:orphan'],
  ];

  it.each(cases)('does not hang or crash uncontrolled: %s', (_name, input) => {
    // malformed input may parse partially or throw a parse error — both are
    // acceptable; hanging or an uncaught non-Error crash is not
    const start = Date.now();
    try {
      parseIcsToEvents(input);
    } catch (error) {
      expect(error).toBeInstanceOf(Error);
    }
    expect(Date.now() - start).toBeLessThan(5000);
  });

  it('handles thousands of attendee lines without excessive time', () => {
    const attendees = Array.from({ length: 5000 }, (_, i) => `ATTENDEE;CN=User ${i}:mailto:u${i}@x.com`).join('\r\n');
    const input = `BEGIN:VCALENDAR\r\nBEGIN:VEVENT\r\nUID:many\r\nSUMMARY:x\r\nDTSTART:20260601T100000Z\r\nDTEND:20260601T110000Z\r\n${attendees}\r\nEND:VEVENT\r\nEND:VCALENDAR`;
    const start = Date.now();
    const events = parseIcsToEvents(input);
    expect(Date.now() - start).toBeLessThan(5000);
    expect(events.length).toBeGreaterThanOrEqual(0);
  });

  it('handles a single megabyte-long line', () => {
    const longSummary = 'A'.repeat(1024 * 1024);
    const input = `BEGIN:VCALENDAR\r\nBEGIN:VEVENT\r\nUID:long\r\nSUMMARY:${longSummary}\r\nDTSTART:20260601T100000Z\r\nDTEND:20260601T110000Z\r\nEND:VEVENT\r\nEND:VCALENDAR`;
    const start = Date.now();
    try {
      parseIcsToEvents(input);
    } catch {
      // acceptable — must simply not hang
    }
    expect(Date.now() - start).toBeLessThan(5000);
  });
});
