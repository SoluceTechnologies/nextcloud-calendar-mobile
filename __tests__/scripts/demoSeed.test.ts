import { DEMO_CALENDARS, TALK_URL, demoItems, mondayOf, seed, toIcs } from '../../scripts/demo/seed';

const monday = new Date(2026, 10, 23);
const items = demoItems(monday, 'http://localhost:8080', 'alex');
const bySummary = (summary: string) => items.find((item) => item.summary === summary)!;

test('mondayOf goes back to the Monday of the same ISO week', () => {
  expect(mondayOf(new Date(2026, 10, 29, 22))).toEqual(monday);
  expect(mondayOf(new Date(2026, 10, 23, 8))).toEqual(monday);
  expect(mondayOf(new Date(2026, 11, 2))).toEqual(new Date(2026, 10, 30));
});

test('every item has a unique uid and a known calendar', () => {
  const slugs = DEMO_CALENDARS.map((calendar) => calendar.slug);
  expect(new Set(items.map((item) => item.uid)).size).toBe(items.length);
  items.forEach((item) => expect(slugs).toContain(item.calendar));
});

test('design review carries the Talk link and three attendees', () => {
  const review = bySummary('Design review');
  expect(review.start).toEqual(new Date(2026, 10, 24, 10, 0));
  expect(review.location).toBe(TALK_URL);
  expect(review.description).toContain(`Talk: ${TALK_URL}`);
  expect(review.attendees).toHaveLength(3);
});

test('ics uses floating times, exclusive all-day ends and escaped text', () => {
  const review = toIcs(bySummary('Design review'));
  expect(review).toContain('DTSTART:20261124T100000\r\n');
  expect(review).not.toMatch(/DTSTART[^\r]*(Z|TZID)/);
  expect(toIcs(bySummary('Working from home'))).toMatch(/DTSTART;VALUE=DATE:20261127\r\nDTEND;VALUE=DATE:20261128\r\n/);
  expect(toIcs(bySummary('Team lunch'))).toContain('LOCATION:Canteen\\, 3rd floor\r\n');
});

test('status, availability, attachment and tasks reach the ics', () => {
  expect(toIcs(bySummary('Candidate interview'))).toContain('STATUS:CANCELLED');
  expect(toIcs(bySummary('Customer call: Halden & Co'))).toContain('STATUS:TENTATIVE');
  expect(toIcs(bySummary('Working from home'))).toContain('TRANSP:TRANSPARENT');
  expect(toIcs(bySummary('Quarterly report review'))).toContain(
    'ATTACH;FMTTYPE=application/pdf;FILENAME=q4-report.pdf;SIZE=',
  );
  const tasks = items.filter((item) => item.task);
  expect(tasks).toHaveLength(3);
  tasks.forEach((task) => expect(toIcs(task)).toMatch(/BEGIN:VTODO[\s\S]*DTSTART/));
  expect(toIcs(bySummary('Book Lisbon hotel'))).toContain('STATUS:COMPLETED');
});

test('seed keeps existing calendars so their sync tokens only grow', async () => {
  const requests: { method: string; url: string }[] = [];
  const originalFetch = global.fetch;
  global.fetch = jest.fn(async (url: string, init: { method: string }) => {
    requests.push({ method: init.method, url });
    const status = init.method === 'MKCALENDAR' ? 405 : 201;
    return { ok: status < 300, status, text: async () => '' } as Response;
  }) as unknown as typeof fetch;
  try {
    await seed('http://localhost:8080', 'alex', 'secret');
  } finally {
    global.fetch = originalFetch;
  }
  const calendarUrls = DEMO_CALENDARS.map((calendar) => `http://localhost:8080/remote.php/dav/calendars/alex/${calendar.slug}/`);
  expect(requests.filter((request) => request.method === 'DELETE' && calendarUrls.includes(request.url))).toHaveLength(0);
  expect(requests.filter((request) => request.method === 'PROPPATCH').map((request) => request.url)).toEqual(calendarUrls);
});
