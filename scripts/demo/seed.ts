/// <reference types="node" />

export type DemoCalendar = { slug: string; name: string; color: string; component: 'VEVENT' | 'VTODO' };
export type DemoAttendee = { name: string; email: string; partstat: 'ACCEPTED' | 'TENTATIVE' | 'NEEDS-ACTION' | 'DECLINED' };
export type DemoItem = {
  uid: string;
  calendar: string;
  summary: string;
  start: Date;
  end: Date;
  allDay: boolean;
  rrule?: string;
  status?: 'TENTATIVE' | 'CANCELLED';
  transparent?: boolean;
  location?: string;
  description?: string;
  attendees?: DemoAttendee[];
  attachment?: { url: string; filename: string; mime: string; size: number };
  task?: { completed: boolean };
};

export const DEMO_CALENDARS: DemoCalendar[] = [
  { slug: 'work', name: 'Work', color: '#0082C9', component: 'VEVENT' },
  { slug: 'personal', name: 'Personal', color: '#46BA61', component: 'VEVENT' },
  { slug: 'family', name: 'Family', color: '#E9322D', component: 'VEVENT' },
  { slug: 'sport', name: 'Sport', color: '#F1A33C', component: 'VEVENT' },
  { slug: 'travel', name: 'Travel', color: '#7C4DFF', component: 'VEVENT' },
  { slug: 'tasks', name: 'Tasks', color: '#607D8B', component: 'VTODO' },
];

export const TALK_URL = 'https://cloud.example.com/call/q7x2kd9m';

const ORGANIZER = { name: 'Alex Morgan', email: 'alex@example.com' };
const REPORT_FILENAME = 'q4-report.pdf';

export function mondayOf(day: Date): Date {
  const daysSinceMonday = (day.getDay() + 6) % 7;
  return new Date(day.getFullYear(), day.getMonth(), day.getDate() - daysSinceMonday);
}

function reportPdf(): string {
  const stream = 'BT /F1 24 Tf 72 720 Td (Q4 report) Tj ET';
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ];
  let body = '%PDF-1.4\n';
  const offsets = objects.map((object, index) => {
    const offset = body.length;
    body += `${index + 1} 0 obj\n${object}\nendobj\n`;
    return offset;
  });
  const xrefOffset = body.length;
  body += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  body += offsets.map((offset) => `${String(offset).padStart(10, '0')} 00000 n \n`).join('');
  body += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;
  return body;
}

const REPORT_PDF = reportPdf();

function uidOf(summary: string): string {
  return `demo-${summary.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')}`;
}

export function demoItems(monday: Date, baseUrl: string, user: string): DemoItem[] {
  const at = (dayOffset: number, hour = 0, minute = 0) =>
    new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() + dayOffset, hour, minute);
  const timed = (calendar: string, summary: string, dayOffset: number, from: [number, number], to: [number, number], extra: Partial<DemoItem> = {}): DemoItem => ({
    uid: uidOf(summary),
    calendar,
    summary,
    start: at(dayOffset, ...from),
    end: at(dayOffset, ...to),
    allDay: false,
    ...extra,
  });
  const allDay = (calendar: string, summary: string, firstDay: number, lastDay: number, extra: Partial<DemoItem> = {}): DemoItem => ({
    uid: uidOf(summary),
    calendar,
    summary,
    start: at(firstDay),
    end: at(lastDay + 1),
    allDay: true,
    ...extra,
  });
  const task = (summary: string, dayOffset: number, completed: boolean): DemoItem =>
    allDay('tasks', summary, dayOffset, dayOffset, { task: { completed } });

  return [
    timed('work', 'Daily standup', -28, [9, 30], [9, 45], { rrule: 'FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR' }),
    timed('work', 'Sprint planning', 0, [11, 0], [12, 30]),
    timed('work', 'Design review', 1, [10, 0], [11, 0], {
      location: TALK_URL,
      description: `Walk through the new onboarding screens.\n\nTalk: ${TALK_URL}`,
      attendees: [
        { name: 'Sam Lee', email: 'sam.lee@example.com', partstat: 'ACCEPTED' },
        { name: 'Priya Shah', email: 'priya.shah@example.com', partstat: 'TENTATIVE' },
        { name: 'Jonas Weber', email: 'jonas.weber@example.com', partstat: 'NEEDS-ACTION' },
      ],
    }),
    timed('work', 'Quarterly report review', 2, [14, 0], [15, 0], {
      attachment: {
        url: `${baseUrl}/remote.php/dav/files/${user}/Demo/${REPORT_FILENAME}`,
        filename: REPORT_FILENAME,
        mime: 'application/pdf',
        size: REPORT_PDF.length,
      },
    }),
    timed('work', 'Customer call: Halden & Co', 2, [16, 0], [16, 45], { status: 'TENTATIVE' }),
    timed('work', '1:1 with Priya', 3, [14, 0], [14, 30]),
    timed('work', 'Candidate interview', 3, [16, 0], [17, 0], { status: 'CANCELLED' }),
    timed('work', 'Team lunch', 4, [12, 30], [13, 30], { location: 'Canteen, 3rd floor' }),
    allDay('work', 'Working from home', 4, 4, { transparent: true }),
    timed('work', 'All-hands', -11, [16, 0], [17, 0]),
    timed('work', 'Roadmap workshop', 18, [10, 0], [12, 0]),
    timed('personal', 'Dentist', 2, [8, 0], [8, 45]),
    timed('personal', 'Haircut', 5, [10, 0], [10, 45]),
    timed('personal', 'Coffee with Maya', 6, [11, 0], [12, 0]),
    timed('personal', 'Physio', -9, [18, 0], [18, 45]),
    timed('personal', 'City orchestra concert', 10, [19, 30], [22, 0]),
    timed('family', 'School concert', 1, [18, 0], [19, 30]),
    timed('family', "Dinner at Mum and Dad's", 6, [19, 0], [21, 30]),
    allDay('family', "Grandma's birthday", -6, -6),
    timed('family', "Parents' evening", 17, [18, 0], [19, 0]),
    timed('sport', 'Swim lesson', -27, [7, 0], [7, 45], { rrule: 'FREQ=WEEKLY;BYDAY=TU,TH' }),
    timed('sport', 'Climbing', 0, [18, 30], [20, 0]),
    timed('sport', 'Run club', 5, [8, 30], [9, 30]),
    timed('sport', 'Half marathon', 12, [8, 0], [11, 0]),
    timed('travel', 'Train to Edinburgh', 4, [17, 30], [21, 50]),
    allDay('travel', 'Edinburgh', 5, 6),
    allDay('travel', 'Lisbon', 14, 16),
    task('Send slides to Priya', 1, false),
    task('Renew passport', 4, false),
    task('Book Lisbon hotel', 0, true),
  ];
}

function escapeText(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\n/g, '\\n');
}

const pad = (value: number) => String(value).padStart(2, '0');
const dateValue = (date: Date) => `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}`;
const floatingDateTime = (date: Date) => `${dateValue(date)}T${pad(date.getHours())}${pad(date.getMinutes())}00`;
const utcStamp = (date: Date) => date.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');

export function toIcs(item: DemoItem): string {
  const component = item.task ? 'VTODO' : 'VEVENT';
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Soluce Technologies//Nextcloud Calendar demo//EN', `BEGIN:${component}`];
  lines.push(`UID:${item.uid}`, `DTSTAMP:${utcStamp(new Date())}`, `SUMMARY:${escapeText(item.summary)}`);
  const endProperty = item.task ? 'DUE' : 'DTEND';
  if (item.allDay) {
    lines.push(`DTSTART;VALUE=DATE:${dateValue(item.start)}`, `${endProperty};VALUE=DATE:${dateValue(item.end)}`);
  } else {
    lines.push(`DTSTART:${floatingDateTime(item.start)}`, `${endProperty}:${floatingDateTime(item.end)}`);
  }
  if (item.rrule) lines.push(`RRULE:${item.rrule}`);
  if (item.status) lines.push(`STATUS:${item.status}`);
  if (item.transparent) lines.push('TRANSP:TRANSPARENT');
  if (item.location) lines.push(`LOCATION:${escapeText(item.location)}`);
  if (item.description) lines.push(`DESCRIPTION:${escapeText(item.description)}`);
  if (item.attendees) {
    lines.push(`ORGANIZER;CN=${ORGANIZER.name}:mailto:${ORGANIZER.email}`);
    item.attendees.forEach((attendee) =>
      lines.push(`ATTENDEE;CN=${attendee.name};PARTSTAT=${attendee.partstat};ROLE=REQ-PARTICIPANT:mailto:${attendee.email}`),
    );
  }
  if (item.attachment) {
    const { mime, filename, size, url } = item.attachment;
    lines.push(`ATTACH;FMTTYPE=${mime};FILENAME=${filename};SIZE=${size}:${url}`);
  }
  if (item.task?.completed) {
    lines.push('STATUS:COMPLETED', `COMPLETED:${utcStamp(item.start)}`, 'PERCENT-COMPLETE:100');
  } else if (item.task) {
    lines.push('STATUS:NEEDS-ACTION');
  }
  lines.push(`END:${component}`, 'END:VCALENDAR');
  return `${lines.join('\r\n')}\r\n`;
}

function proppatchBody(calendar: DemoCalendar): string {
  return `<?xml version="1.0" encoding="utf-8"?>
<d:propertyupdate xmlns:d="DAV:" xmlns:x1="http://apple.com/ns/ical/">
  <d:set><d:prop>
    <d:displayname>${calendar.name}</d:displayname>
    <x1:calendar-color>${calendar.color}</x1:calendar-color>
  </d:prop></d:set>
</d:propertyupdate>`;
}

function mkcalendarBody(calendar: DemoCalendar): string {
  return `<?xml version="1.0" encoding="utf-8"?>
<c:mkcalendar xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav" xmlns:x1="http://apple.com/ns/ical/">
  <d:set><d:prop>
    <d:displayname>${calendar.name}</d:displayname>
    <x1:calendar-color>${calendar.color}</x1:calendar-color>
    <c:supported-calendar-component-set><c:comp name="${calendar.component}"/></c:supported-calendar-component-set>
  </d:prop></d:set>
</c:mkcalendar>`;
}

export async function seed(baseUrl: string, user: string, password: string): Promise<void> {
  const authorization = `Basic ${Buffer.from(`${user}:${password}`).toString('base64')}`;
  const send = async (method: string, url: string, accepted: number[], body?: string, contentType?: string) => {
    const headers: Record<string, string> = { Authorization: authorization };
    if (contentType) headers['Content-Type'] = contentType;
    const response = await fetch(url, { method, headers, body });
    if (!response.ok && !accepted.includes(response.status)) {
      throw new Error(`${method} ${url} → ${response.status} ${await response.text()}`);
    }
  };
  const calendarHome = `${baseUrl}/remote.php/dav/calendars/${user}`;
  const demoFolder = `${baseUrl}/remote.php/dav/files/${user}/Demo`;

  for (const calendar of DEMO_CALENDARS) {
    await send('MKCALENDAR', `${calendarHome}/${calendar.slug}/`, [405], mkcalendarBody(calendar), 'application/xml; charset=utf-8');
    await send('PROPPATCH', `${calendarHome}/${calendar.slug}/`, [], proppatchBody(calendar), 'application/xml; charset=utf-8');
  }
  await send('MKCOL', demoFolder, [405]);
  await send('PUT', `${demoFolder}/${REPORT_FILENAME}`, [], REPORT_PDF, 'application/pdf');

  const items = demoItems(mondayOf(new Date()), baseUrl, user);
  for (const item of items) {
    await send('PUT', `${calendarHome}/${item.calendar}/${item.uid}.ics`, [], toIcs(item), 'text/calendar; charset=utf-8');
  }
  console.log(`Seeded ${items.length} items in ${DEMO_CALENDARS.length} calendars for ${user} at ${baseUrl}`);
}

if (process.argv[1]?.endsWith('seed.ts')) {
  const { DEMO_URL, DEMO_USER, DEMO_PASSWORD } = process.env;
  if (!DEMO_URL || !DEMO_USER || !DEMO_PASSWORD) throw new Error('DEMO_URL, DEMO_USER and DEMO_PASSWORD must be set (run through just demo)');
  seed(DEMO_URL, DEMO_USER, DEMO_PASSWORD).catch((error: unknown) => {
    console.error(error);
    process.exitCode = 1;
  });
}
