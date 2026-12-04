import { stripOccurrencesFromGroupIcs } from '../../../src/features/event/utils/icsImport';

// Series master + two orphan overrides — the shape splitIcsByUid groups.
const GROUP_ICS = [
  'BEGIN:VCALENDAR',
  'VERSION:2.0',
  'BEGIN:VEVENT',
  'UID:series-x_occ_1785331800',
  'RECURRENCE-ID:20260805T150000Z',
  'DTSTART:20260805T150000Z',
  'DTEND:20260805T160000Z',
  'SUMMARY:Monday override',
  'END:VEVENT',
  'BEGIN:VEVENT',
  'UID:series-x_occ_1785936600',
  'RECURRENCE-ID:20260812T150000Z',
  'DTSTART:20260812T150000Z',
  'DTEND:20260812T160000Z',
  'SUMMARY:Tuesday override',
  'END:VEVENT',
  'END:VCALENDAR',
].join('\r\n');

// 1785331800 = 2026-08-05T15:00:00Z, 1785936600 = 2026-08-12T15:00:00Z
describe('stripOccurrencesFromGroupIcs', () => {
  it('removes only the already-saved occurrence', () => {
    const monday = new Date('2026-08-05T15:00:00Z').getTime() / 1000;
    const out = stripOccurrencesFromGroupIcs(GROUP_ICS, new Set([monday]));
    expect(out).not.toBeNull();
    expect(out).not.toContain('Monday override');
    expect(out).toContain('Tuesday override');
  });

  it('returns the ics unchanged when no slots are given', () => {
    expect(stripOccurrencesFromGroupIcs(GROUP_ICS, new Set())).toBe(GROUP_ICS);
  });

  it('returns null when every occurrence has been saved', () => {
    const monday = new Date('2026-08-05T15:00:00Z').getTime() / 1000;
    const tuesday = new Date('2026-08-12T15:00:00Z').getTime() / 1000;
    expect(stripOccurrencesFromGroupIcs(GROUP_ICS, new Set([monday, tuesday]))).toBeNull();
  });
});
