import { act, renderHook } from '@testing-library/react-native';

import { getDatabaseInstance } from '@/database/DatabaseProvider';
import { mapEventToShared } from '@/database/mappers/event';
import type Event from '@/database/models/Event';
import { parseIcsObjects } from '@/utils/caldav-parse';
import type { Account, CalendarEvent, CalendarMeta } from '@/types';

const BASE_URL = 'https://cloud.example.com';
const HOME = '/remote.php/dav/calendars/me/';

export const account = {
  id: 'account', baseUrl: BASE_URL, username: 'me', appPassword: 'secret', davUserId: 'me',
  email: 'me@example.org', displayName: 'Me', timezone: 'Europe/Paris',
} as Account;

export function calendarNamed(slug: string): CalendarMeta {
  const url = `${BASE_URL}${HOME}${slug}/`;
  return {
    id: url, url, slug, accountId: account.id, displayName: slug, color: '#111111', ctag: '',
    supportsTasks: true, supportsEvents: true,
  } as unknown as CalendarMeta;
}

interface Resource { ics: string; version: number }
interface RequestInitLike { method?: string; headers?: Record<string, string>; body?: string }

const escapeXml = (text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;');

function reply(status: number, text = '', headers: Record<string, string> = {}) {
  return { status, ok: status < 300, text: async () => text, headers: new Map(Object.entries(headers)) };
}

export class CalendarServer {
  resources = new Map<string, Resource>();
  deleted = new Map<string, number>();
  requests: string[] = [];
  offline = false;
  refuses: (method: string, url: string) => boolean = () => false;
  losesReplyTo: (method: string) => boolean = () => false;
  private version = 1;

  href(calendar: CalendarMeta, uid: string): string {
    return `${calendar.url}${uid}.ics`;
  }

  put(href: string, ics: string): void {
    this.resources.set(href, { ics, version: ++this.version });
  }

  ics(href: string): string {
    return this.resources.get(href)!.ics.replace(/\r\n[ \t]/g, '');
  }

  install(): void {
    global.fetch = (async (url: string, init: RequestInitLike = {}) => {
      const method = init.method ?? 'GET';
      this.requests.push(method);
      if (this.offline) throw new Error('Network request failed');
      if (this.refuses(method, url)) return reply(507);
      const response = this.answer(method, url, init.headers ?? {}, init.body ?? '');
      if (this.losesReplyTo(method)) throw new Error('timeout');
      return response;
    }) as unknown as typeof fetch;
  }

  private answer(method: string, url: string, headers: Record<string, string>, body: string) {
    const resource = this.resources.get(url);
    if (method === 'GET') return resource ? reply(200, resource.ics, { etag: `"${resource.version}"` }) : reply(404);
    if (method === 'PUT') {
      if (headers['If-Match'] && headers['If-Match'] !== `"${resource?.version}"`) return reply(412);
      if (headers['If-None-Match'] === '*' && resource) return reply(412);
      this.put(url, body);
      return reply(204);
    }
    if (method === 'DELETE') {
      this.remove(url);
      return reply(204);
    }
    if (method === 'MOVE') {
      if (!resource) return reply(404);
      if (headers.Overwrite === 'F' && this.resources.has(headers.Destination)) return reply(412);
      this.remove(url);
      this.put(headers.Destination, resource.ics);
      return reply(201);
    }
    return this.report(url, body);
  }

  private remove(href: string): void {
    this.resources.delete(href);
    this.deleted.set(href, ++this.version);
  }

  private report(url: string, body: string) {
    const path = (href: string) => href.replace(BASE_URL, '');
    const members = [...this.resources].filter(([href]) => href.startsWith(url));
    if (body.includes('sync-collection')) {
      const since = Number(/<d:sync-token>([^<]*)</.exec(body)?.[1] || 0);
      const changed = members.filter(([, { version }]) => version > since)
        .map(([href]) => `<d:response><d:href>${path(href)}</d:href><d:propstat/></d:response>`);
      const removed = since === 0 ? [] : [...this.deleted]
        .filter(([href, version]) => href.startsWith(url) && version > since && !this.resources.has(href))
        .map(([href]) => `<d:response><d:href>${path(href)}</d:href><d:status>HTTP/1.1 404 Not Found</d:status></d:response>`);
      return reply(207, `${changed.join('')}${removed.join('')}<d:sync-token>${this.version}</d:sync-token>`);
    }
    const component = body.includes('"VTODO"') ? 'BEGIN:VTODO' : 'BEGIN:VEVENT';
    const wanted = members.filter(([href, { ics }]) =>
      (body.includes('multiget') ? body.includes(`<d:href>${path(href)}</d:href>`) : ics.includes(component)));
    return reply(207, wanted.map(([href, { ics }]) =>
      `<d:response><d:href>${path(href)}</d:href><cal:calendar-data>${escapeXml(ics)}</cal:calendar-data></d:response>`).join(''));
  }
}

export function component(name: string, ...lines: string[]): string[] {
  return [`BEGIN:${name}`, 'DTSTAMP:20261201T000000Z', ...lines, `END:${name}`];
}

export function vcalendar(...components: string[][]): string {
  return ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:test', ...components.flat(), 'END:VCALENDAR', ''].join('\r\n');
}

export async function clearDatabase(): Promise<void> {
  const database = getDatabaseInstance();
  await database.write(async () => {
    for (const table of ['events', 'calendars']) await database.get(table).query().destroyAllPermanently();
  });
}

export async function localEvents(): Promise<CalendarEvent[]> {
  const rows = await getDatabaseInstance().get<Event>('events').query().fetch();
  return rows.map(mapEventToShared).sort((first, second) => first.dtstart.getTime() - second.dtstart.getTime());
}

function wallTime(date: Date, timeZone = account.timezone): string {
  return new Intl.DateTimeFormat('sv', { dateStyle: 'short', timeStyle: 'short', timeZone }).format(date);
}

const deviceTimeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;

export function agenda(events: CalendarEvent[]): string[] {
  return events
    .map(({ summary, dtstart, dtend, allDay }) => (allDay
      ? `${wallTime(dtstart, deviceTimeZone).slice(5, 10)} ${summary}`
      : `${wallTime(dtstart).slice(5)}-${wallTime(dtend).slice(11)} ${summary}`));
}

export function agendaOf(ics: string, from = '2026-12-01', to = '2027-04-15'): string[] {
  return agenda(parseIcsObjects(
    [{ ics, href: 'x' }], { calendarId: 'x', accountId: 'x', color: '#111111' }, new Date(from), new Date(to),
  ).sort((first, second) => first.dtstart.getTime() - second.dtstart.getTime()));
}

export async function runAction<Value, Outcome>(
  useHook: () => { mutateAsync: (value: Value) => Promise<Outcome> },
  value: Value,
): Promise<Outcome> {
  const { result } = renderHook(useHook);
  let outcome!: Outcome;
  await act(async () => { outcome = await result.current.mutateAsync(value); });
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 30)); });
  return outcome;
}
