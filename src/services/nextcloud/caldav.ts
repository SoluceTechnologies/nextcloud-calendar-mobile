import type { Account, CalendarMeta, CalendarEvent } from '@/types';
import { parseIcsObjectsAsync } from '@/utils/caldav-parse';
import { settleAll } from '@/utils/settle';
import { HttpError, httpErrorFrom } from '../shared/errors';
import { trustedFetch, type TrustedResponse } from '../shared/trustedFetch';
import { basicAuth } from '../shared/basicAuth';
import {
  deleteSubscriptionFeedCache,
  readSubscriptionFeedCache,
  subscriptionFeedCacheKey,
  writeSubscriptionFeedCache,
} from './subscriptionFeedCache';


function calUrl(account: Account, path = ''): string {
  return `${account.baseUrl}/remote.php/dav/calendars/${encodeURIComponent(account.davUserId)}/${path}`;
}

function absUrl(account: Pick<Account, 'baseUrl'>, pathOrHref: string): string {
  return /^https?:\/\//i.test(pathOrHref) ? pathOrHref : new URL(pathOrHref, account.baseUrl).href;
}

function extractSlug(url: string): string {
  const slug = url.replace(/\/$/, '').split('/').pop() ?? '';
  try {
    return decodeURIComponent(slug);
  } catch {
    return slug;
  }
}

const NAMED_XML_ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
};

export function decodeXmlEntities(input: string): string {
  if (!input.includes('&')) return input;
  return input.replace(/&(#x[0-9a-fA-F]+|#[0-9]+|[a-zA-Z]+);/g, (match, entity) => {
    if (entity[0] === '#') {
      const code =
        entity[1] === 'x' || entity[1] === 'X'
          ? parseInt(entity.slice(2), 16)
          : parseInt(entity.slice(1), 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : match;
    }
    return NAMED_XML_ENTITIES[entity] ?? match;
  });
}

function extractPropHref(xml: string, localName: string): string | undefined {
  const prop = new RegExp(
    `<[A-Za-z0-9_.-]*:?${localName}(?:\\s[^>]*)?>([\\s\\S]*?)</[A-Za-z0-9_.-]*:?${localName}\\s*>`,
    'i',
  ).exec(xml)?.[1];
  const href = prop && /<[A-Za-z0-9_.-]*:?href(?:\s[^>]*)?>([\s\S]*?)</i.exec(prop)?.[1];
  return href ? decodeXmlEntities(href).trim() : undefined;
}

function splitResponses(xml: string): string[] {
  const chunks: string[] = [];
  const re = /<d:response[^>]*>([\s\S]*?)<\/d:response>/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(xml)) !== null) chunks.push(m[0]);
  return chunks;
}

async function davFetch(
  url: string,
  account: Pick<Account, 'username' | 'appPassword'>,
  options: { method?: string; headers?: Record<string, string>; body?: string; maxRetries?: number }
): Promise<TrustedResponse> {
  return trustedFetch(url, {
    method: options.method,
    headers: { Authorization: basicAuth(account.username, account.appPassword), ...(options.headers ?? {}) },
    body: options.body,
    timeoutMs: 20000,
    maxRetries: options.maxRetries ?? 2,
  });
}

export async function validateCredentials(params: {
  baseUrl: string;
  username: string;
  appPassword: string;
}): Promise<{ davUserId: string }> {
  const res = await davFetch(`${params.baseUrl}/remote.php/dav/`, params, {
    method: 'PROPFIND',
    headers: { Depth: '0', 'Content-Type': 'application/xml' },
    body: '<?xml version="1.0" encoding="utf-8"?>' +
    '<d:propfind xmlns:d="DAV:"><d:prop><d:current-user-principal/></d:prop></d:propfind>',
    maxRetries: 0,
  });
  if (res.status !== 207 && !res.ok) throw httpErrorFrom(res, 'validateCredentials');

  const principalPath = extractPropHref(await res.text(), 'current-user-principal');

  if (!principalPath) {
    const principalUrl = `${params.baseUrl}/remote.php/dav/principals/users/${encodeURIComponent(params.username)}/`;
    const fallback = await davFetch(principalUrl, params, { method: 'PROPFIND', headers: { Depth: '0', 'Content-Type': 'application/xml' }, maxRetries: 0 });
    if (fallback.status !== 207 && !fallback.ok) throw httpErrorFrom(fallback, 'validateCredentials');
    return { davUserId: params.username };
  }

  const principalUrl = new URL(principalPath, new URL(params.baseUrl).origin).toString();
  const homeRes = await davFetch(principalUrl, params, {
    method: 'PROPFIND',
    headers: { Depth: '0', 'Content-Type': 'application/xml' },
    body: '<?xml version="1.0" encoding="utf-8"?>' +
    '<d:propfind xmlns:d="DAV:" xmlns:cal="urn:ietf:params:xml:ns:caldav"><d:prop><cal:calendar-home-set/></d:prop></d:propfind>',
    maxRetries: 0,
  });
  if (homeRes.status !== 207 && !homeRes.ok) {
    return { davUserId: extractSlug(principalPath) || params.username };
  }

  const homePath = extractPropHref(await homeRes.text(), 'calendar-home-set');
  return { davUserId: extractSlug(homePath ?? principalPath) || params.username };
}

export interface SyncCollectionResult {
  changed: string[];
  deleted: string[];
  newToken: string | undefined;
  reset: boolean;
}

export async function syncCollection(
  account: Account,
  calendar: CalendarMeta,
  token?: string,
): Promise<SyncCollectionResult> {
  const body = `<?xml version="1.0"?>
<d:sync-collection xmlns:d="DAV:">
  <d:sync-token>${token ?? ''}</d:sync-token>
  <d:sync-level>1</d:sync-level>
  <d:prop><d:getetag/></d:prop>
</d:sync-collection>`;

  const res = await davFetch(calendar.url, account, {
    method: 'REPORT',
    headers: { Depth: '1', 'Content-Type': 'application/xml' },
    body,
  });

  if (res.status === 507 || res.status === 403 || res.status === 409) {
    return { changed: [], deleted: [], newToken: undefined, reset: true };
  }
  if (res.status !== 207) throw new Error(`syncCollection HTTP ${res.status}`);

  const xml = await res.text();
  const changed: string[] = [];
  const deleted: string[] = [];

  for (const chunk of splitResponses(xml)) {
    const hrefMatch = chunk.match(/<d:href>([^<]+)<\/d:href>/);
    if (!hrefMatch) continue;
    const abs = absUrl(account, hrefMatch[1]);
    if (/<d:status>[^<]*\b404\b/.test(chunk)) deleted.push(abs);
    else changed.push(abs);
  }

  const tokenMatch = xml.match(/<d:sync-token>([^<]*)<\/d:sync-token>/);
  const newToken = tokenMatch?.[1]?.trim() || undefined;
  return { changed, deleted, newToken, reset: false };
}

export async function fetchCalendars(account: Account): Promise<CalendarMeta[]> {
  const url = calUrl(account);
  const body = `<?xml version="1.0"?>
<d:propfind xmlns:d="DAV:" xmlns:cs="http://calendarserver.org/ns/"
            xmlns:c="urn:ietf:params:xml:ns:caldav"
            xmlns:nc="http://nextcloud.org/ns"
            xmlns:oc="http://owncloud.org/ns"
            xmlns:ical="http://apple.com/ns/ical/">
  <d:prop>
    <d:resourcetype/>
    <d:displayname/>
    <d:current-user-privilege-set/>
    <nc:calendar-color/>
    <ical:calendar-color/>
    <ical:calendar-order/>
    <oc:owner-principal/>
    <cs:getctag/>
    <cs:source/>
    <c:supported-calendar-component-set/>
  </d:prop>
</d:propfind>`;

  const res = await davFetch(url, account, {
    method: 'PROPFIND',
    headers: { Depth: '1', 'Content-Type': 'application/xml' },
    body,
  });
  if (res.status !== 207) throw new Error(`fetchCalendars HTTP ${res.status}`);
  const xml = await res.text();

  const calendars: CalendarMeta[] = [];
  for (const chunk of splitResponses(xml)) {
    const resourceType = chunk.match(/<\w+:resourcetype\s*>([\s\S]*?)<\/\w+:resourcetype>/)?.[1] ?? '';
    const hasResourceType = (name: string) => new RegExp(`<(\\w+:)?${name}[\\s/>]`).test(resourceType);
    const isCalendar = hasResourceType('calendar');
    const isSubscribed = hasResourceType('subscribed') || hasResourceType('subscribed-calendar');
    if (!isCalendar && !isSubscribed) continue;

    if (hasResourceType('deleted-calendar') || hasResourceType('trash-bin')) continue;

    const hrefMatch = chunk.match(/<d:href>([^<]+)<\/d:href>/);
    if (!hrefMatch) continue;
    const path = hrefMatch[1];
    const calFullUrl = absUrl(account, path);
    const slug = extractSlug(path);

    const displayNameMatch = chunk.match(/<d:displayname>([^<]*)<\/d:displayname>/);
    const displayName = decodeXmlEntities(displayNameMatch?.[1] ?? '').trim() || slug;

    const colorMatch = chunk.match(/<\w+:calendar-color[^>]*>([^<]+)<\/\w+:calendar-color>/);
    const rawColor = colorMatch?.[1]?.trim() || '';
    const color = rawColor.startsWith('#') ? rawColor.slice(0, 7) : '#1976d2';

    const orderMatch = chunk.match(/<\w+:calendar-order[^>]*>([^<]*)<\/\w+:calendar-order>/);
    const order = Number(orderMatch?.[1]) || 0;

    const ownerMatch = chunk.match(/<\w+:owner-principal[^>]*>\s*(?:<d:href>)?([^<]+)/);
    const isShared = !!ownerMatch && extractSlug(ownerMatch[1].trim()) !== account.davUserId;

    const ctagMatch = chunk.match(/<cs:getctag>([^<]*)<\/cs:getctag>/);
    const ctag = ctagMatch?.[1]?.trim() || '';

    const sourceMatch = chunk.match(/<cs:source[^>]*>[\s\S]*?<d:href>([^<]+)<\/d:href>[\s\S]*?<\/cs:source>/);
    const sourceUrl = sourceMatch ? decodeXmlEntities(sourceMatch[1]).trim() : undefined;

    const hasPrivilegeSet = chunk.includes('current-user-privilege-set');
    const hasAll = /<d:all[\s/>]/.test(chunk);
    const hasWrite = /<d:write[\s/>]/.test(chunk);
    const hasBind = /<d:bind[\s/>]/.test(chunk);
    const isReadOnly = hasPrivilegeSet && !hasAll && !hasWrite && !hasBind;

    const compSetMatch = chunk.match(
      /<\w+:supported-calendar-component-set[^>]*>([\s\S]*?)<\/\w+:supported-calendar-component-set>/,
    );

    const isDeckBoard = /\/app-generated--deck--board-[^/]+\/?$/.test(path);
    const supportsEvents = isDeckBoard
      ? false
      : compSetMatch
        ? /name="VEVENT"/i.test(compSetMatch[1])
        : undefined;
    const supportsTasks = isDeckBoard
      ? true
      : compSetMatch
        ? /name="VTODO"/i.test(compSetMatch[1])
        : undefined;

    calendars.push({
      id: calFullUrl,
      accountId: account.id,
      displayName,
      color,
      ctag,
      url: calFullUrl,
      slug,
      isSubscribed: isSubscribed && !isCalendar,
      isReadOnly,
      sourceUrl,
      supportsEvents,
      supportsTasks,
      order,
      isShared,
    });
  }
  return calendars;
}

export const BIRTHDAY_CALENDAR_SLUG = 'contact_birthdays';

function caldavStamp(d: Date): string {
  return `${d.toISOString().replace(/[-:]/g, '').split('.')[0]}Z`;
}

function calendarQueryBody(comp: 'VEVENT' | 'VTODO', start: Date, end: Date, bounded = true): string {
  const timeRange = bounded
    ? `<c:time-range start="${caldavStamp(start)}" end="${caldavStamp(end)}"/>`
    : '';
  return `<?xml version="1.0"?>
<c:calendar-query xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav">
  <d:prop>
    <d:getetag/>
    <c:calendar-data/>
  </d:prop>
  <c:filter>
    <c:comp-filter name="VCALENDAR">
      <c:comp-filter name="${comp}">${timeRange}
      </c:comp-filter>
    </c:comp-filter>
  </c:filter>
</c:calendar-query>`;
}

async function reportCalendarObjects(
  account: Account,
  calendar: CalendarMeta,
  comp: 'VEVENT' | 'VTODO',
  start: Date,
  end: Date,
  required: boolean,
  bounded = true,
): Promise<CalendarEvent[]> {
  const res = await davFetch(calendar.url, account, {
    method: 'REPORT',
    headers: { Depth: '1', 'Content-Type': 'application/xml' },
    body: calendarQueryBody(comp, start, end, bounded),
  });
  if (res.status !== 207) {
    if (required) throw new Error(`fetchEvents HTTP ${res.status}`);
    return [];
  }
  const xml = await res.text();

  const items: { ics: string; href: string }[] = [];
  for (const chunk of splitResponses(xml)) {
    const hrefMatch = chunk.match(/<d:href>([^<]+)<\/d:href>/);
    const dataMatch = chunk.match(/<[\w]+:calendar-data[^>]*>([\s\S]*?)<\/[\w]+:calendar-data>/);
    if (dataMatch?.[1] && hrefMatch?.[1]) {
      const href = absUrl(account, hrefMatch[1]);
      items.push({ ics: decodeXmlEntities(dataMatch[1].trim()), href });
    }
  }

  const parsed = await parseIcsObjectsAsync(items, {
    calendarId: calendar.id,
    accountId: account.id,
    color: calendar.color,
  }, start, end);

  if (items.length > 0 && parsed.length === 0) {
    console.warn(
      `[fetchEvents] ${calendar.slug}: extracted ${items.length} ICS items but parsed 0 events`,
    );
  }

  return parsed;
}

function hasNoStore(cacheControl: string | null): boolean {
    return cacheControl
        ?.split(',')
        .some((directive) => directive.trim().split('=', 1)[0].toLowerCase() === 'no-store') ?? false;
}

function stableSubscriptionUid(e: CalendarEvent): string {
    const seed = [
        e.calendarId, e.dtstart.getTime(), e.dtend.getTime(), e.allDay ? 'd' : 't',
        e.recurrenceId?.getTime() ?? '', e.summary, e.location ?? '',
    ].join('\u0000');

    let lo = 0x811c9dc5;
    let hi = 0x01000193;
    for (let i = 0; i < seed.length; i++) {
        const c = seed.charCodeAt(i);
        lo = Math.imul(lo ^ c, 0x01000193);
        hi = Math.imul(hi ^ c, 0x85ebca6b);
    }
    const hex = (n: number) => (n >>> 0).toString(16).padStart(8, '0');
    return `sub-${hex(lo)}${hex(hi)}`;
}

export async function fetchEvents(
    account: Account,
    calendar: CalendarMeta,
    start: Date,
    end: Date
): Promise<CalendarEvent[]> {
    if (calendar.isSubscribed && calendar.sourceUrl) {
        const sourceUrl = calendar.sourceUrl.replace(/^webcals?:\/\//i, 'https://');
        let sameOrigin = false;
        try {
            sameOrigin = new URL(sourceUrl).origin === new URL(account.baseUrl).origin;
        } catch { /* unparseable URL: anonymous fetch */ }
        const cacheKey = subscriptionFeedCacheKey(account.id, sourceUrl, sameOrigin);
        const cached = readSubscriptionFeedCache(cacheKey);
        const headers: Record<string, string> = {};
        if (sameOrigin) headers.Authorization = basicAuth(account.username, account.appPassword);
        if (cached?.etag) headers['If-None-Match'] = cached.etag;
        if (cached?.lastModified) headers['If-Modified-Since'] = cached.lastModified;
        const r = await trustedFetch(sourceUrl, {
            timeoutMs: 20000,
            headers: Object.keys(headers).length > 0 ? headers : undefined,
        });
        let icsText: string;
        let freshResponse = false;
        let validators: { etag?: string; lastModified?: string } | undefined;
        if (r.status === 304 && cached) {
            icsText = cached.body;
            if (hasNoStore(r.headers.get('cache-control'))) deleteSubscriptionFeedCache(cacheKey);
        } else {
            freshResponse = true;
            if (!r.ok) throw new Error(`fetchSubscribed HTTP ${r.status}`);
            icsText = await r.text();
            const etag = r.headers.get('etag') ?? undefined;
            const lastModified = r.headers.get('last-modified') ?? undefined;
            if (!hasNoStore(r.headers.get('cache-control')) && (etag || lastModified)) {
                validators = { etag, lastModified };
            }
        }
        if (!icsText.replace(/^\uFEFF/, '').trimStart().toUpperCase().startsWith('BEGIN:VCALENDAR')) {
            if (freshResponse) deleteSubscriptionFeedCache(cacheKey);
            throw new Error(`fetchSubscribed ${calendar.slug}: source is not an ICS feed`);
        }
        if (freshResponse) {
            if (validators && /END:VCALENDAR\s*$/i.test(icsText)) writeSubscriptionFeedCache(cacheKey, icsText, validators);
            else deleteSubscriptionFeedCache(cacheKey);
        }
        const parsed = await parseIcsObjectsAsync(
            [{ ics: icsText, href: calendar.sourceUrl }],
            { calendarId: calendar.id, accountId: account.id, color: calendar.color },
            start, end,
        );
        return parsed
            .filter((e) => e.dtend > start && e.dtstart < end)
            .map((e) => ({ ...e, uid: stableSubscriptionUid(e) }));
    }

    const skipVevents = calendar.supportsEvents === false && calendar.supportsTasks !== false;
    const skipVtodos = calendar.supportsTasks === false && calendar.supportsEvents !== false;
    const [vevents, vtodos] = await Promise.all([
        skipVevents
            ? []
            : reportCalendarObjects(
                  account,
                  calendar,
                  'VEVENT',
                  start,
                  end,
                  true,
                  calendar.slug !== BIRTHDAY_CALENDAR_SLUG,
              ),
        skipVtodos
            ? []
            : reportCalendarObjects(
                  account,
                  calendar,
                  'VTODO',
                  start,
                  end,
                  skipVevents || calendar.supportsTasks === true,
              ),
    ]);
    return [...vevents, ...vtodos];
}

export interface CalendarFetchOutcome {
  events: CalendarEvent[];
  syncedCalendarIds: string[];
  failures: unknown[];
}

export async function fetchEventsForCalendars(
  account: Account,
  calendars: CalendarMeta[],
  start: Date,
  end: Date,
): Promise<CalendarFetchOutcome> {
  const { values, failures, fulfilledIndexes } = await settleAll(
    calendars.map((cal) => () => fetchEvents(account, cal, start, end)),
    3,
  );
  return {
    events: values,
    syncedCalendarIds: fulfilledIndexes.map((i) => calendars[i].id),
    failures,
  };
}

export async function fetchEventResource(
  account: Account,
  href: string,
): Promise<{ ics: string; etag?: string }> {
  const res = await davFetch(href, account, {
    method: 'GET',
    headers: { Accept: 'text/calendar', 'Accept-Encoding': 'identity' },
  });
  if (!res.ok) throw httpErrorFrom(res, 'fetchEventResource');
  const etag = res.headers.get('etag');
  return { ics: await res.text(), etag: etag?.startsWith('"') ? etag : undefined };
}

export async function fetchEventIcs(account: Account, href: string): Promise<string> {
  return (await fetchEventResource(account, href)).ics;
}

export async function findFileHrefById(
  account: Pick<Account, 'baseUrl' | 'username' | 'appPassword' | 'davUserId'>,
  fileId: string,
): Promise<string | undefined> {
  const res = await davFetch(`${account.baseUrl}/remote.php/dav/`, account, {
    method: 'SEARCH',
    headers: { 'Content-Type': 'text/xml' },
    body: `<?xml version="1.0" encoding="UTF-8"?>
<d:searchrequest xmlns:d="DAV:" xmlns:oc="http://owncloud.org/ns">
  <d:basicsearch>
    <d:select><d:prop><oc:fileid/></d:prop></d:select>
    <d:from><d:scope><d:href>/files/${account.davUserId}</d:href><d:depth>infinity</d:depth></d:scope></d:from>
    <d:where><d:eq><d:prop><oc:fileid/></d:prop><d:literal>${fileId}</d:literal></d:eq></d:where>
  </d:basicsearch>
</d:searchrequest>`,
  });
  if (!res.ok) throw new Error(`findFileHrefById HTTP ${res.status}`);
  const href = /<[A-Za-z0-9_.-]*:?href(?:\s[^>]*)?>([\s\S]*?)</i.exec(await res.text())?.[1];
  return href ? absUrl(account, decodeXmlEntities(href).trim()) : undefined;
}

export function buildEventHref(calendar: CalendarMeta, uid: string): string {
  return `${calendar.url}${encodeURIComponent(uid)}.ics`;
}

export async function putEvent(
  account: Account,
  calendar: CalendarMeta,
  uid: string,
  ics: string,
  { onlyIfNew = false } = {},
): Promise<void> {
  const url = buildEventHref(calendar, uid);
  const res = await davFetch(url, account, {
    method: 'PUT',
    headers: { 'Content-Type': 'text/calendar; charset=utf-8', ...(onlyIfNew && { 'If-None-Match': '*' }) },
    body: ics,
  });
  if (!res.ok) {
    const body = await res.text().catch(() => '');
    console.error('[putEvent] error body:', body.slice(0, 300));
    throw httpErrorFrom(res, 'putEvent');
  }
}

export async function updateEvent(
  account: Account,
  href: string,
  ics: string,
  etag?: string,
): Promise<void> {
  const res = await davFetch(href, account, {
    method: 'PUT',
    headers: { 'Content-Type': 'text/calendar; charset=utf-8', ...(etag && { 'If-Match': etag }) },
    body: ics,
  });
  if (!res.ok) {
    const body = await res.text().catch(() => '');
    console.error('[updateEvent] error body:', body.slice(0, 300));
    throw httpErrorFrom(res, 'updateEvent');
  }
}

export async function moveEvent(
  account: Account,
  fromHref: string,
  targetCalendar: CalendarMeta,
  uid: string
): Promise<void> {
  const destination = buildEventHref(targetCalendar, uid);
  const res = await davFetch(fromHref, account, {
    method: 'MOVE',
    headers: { Destination: destination, Overwrite: 'F' },
  });
  if (res.status === 412) throw new HttpError(409, 'moveEvent');
  if (!res.ok && res.status !== 404) {
    const body = await res.text().catch(() => '');
    console.error('[moveEvent] error body:', body.slice(0, 300));
    throw httpErrorFrom(res, 'moveEvent');
  }
}

export async function deleteEvent(
  account: Account,
  href: string
): Promise<void> {
  const res = await davFetch(href, account, { method: 'DELETE' });
  if (res.status === 404) console.warn('[deleteEvent] 404, nothing deleted at', href);
  if (!res.ok && res.status !== 404) throw httpErrorFrom(res, 'deleteEvent');
}

export const MULTIGET_BATCH = 50;
const MULTIGET_CONCURRENCY = 3;

function toPath(absHref: string): string {
  try {
    return new URL(absHref).pathname;
  } catch {
    return absHref;
  }
}

export interface MultigetResult {
  events: CalendarEvent[];
  returnedHrefs: Set<string>;
}

export async function fetchEventsByHrefs(
  account: Account,
  calendar: CalendarMeta,
  hrefs: string[],
  rangeStart: Date,
  rangeEnd: Date,
): Promise<MultigetResult> {
  const returnedHrefs = new Set<string>();
  if (hrefs.length === 0) return { events: [], returnedHrefs };

  const out: CalendarEvent[] = [];

  const fetchBatch = async (batch: string[]): Promise<CalendarEvent[]> => {
    const hrefEls = batch.map((h) => `<d:href>${toPath(h)}</d:href>`).join('');
    const body = `<?xml version="1.0"?>
<c:calendar-multiget xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav">
  <d:prop><d:getetag/><c:calendar-data/></d:prop>
  ${hrefEls}
</c:calendar-multiget>`;

    const res = await davFetch(calendar.url, account, {
      method: 'REPORT',
      headers: { Depth: '1', 'Content-Type': 'application/xml' },
      body,
    });
    if (res.status !== 207) throw new Error(`fetchEventsByHrefs HTTP ${res.status}`);
    const xml = await res.text();

    const items: { ics: string; href: string }[] = [];
    for (const chunk of splitResponses(xml)) {
      const hrefMatch = chunk.match(/<d:href>([^<]+)<\/d:href>/);
      if (hrefMatch?.[1]) returnedHrefs.add(absUrl(account, hrefMatch[1]));
      const dataMatch = chunk.match(/<cal:calendar-data[^>]*>([\s\S]*?)<\/cal:calendar-data>/);
      if (dataMatch?.[1] && hrefMatch?.[1]) {
        items.push({ ics: decodeXmlEntities(dataMatch[1].trim()), href: absUrl(account, hrefMatch[1]) });
      }
    }

    return parseIcsObjectsAsync(
      items,
      { calendarId: calendar.id, accountId: account.id, color: calendar.color },
      rangeStart, rangeEnd,
    );
  };

  for (let i = 0; i < hrefs.length; i += MULTIGET_BATCH * MULTIGET_CONCURRENCY) {
    const windowTasks: Promise<CalendarEvent[]>[] = [];
    for (let j = 0; j < MULTIGET_CONCURRENCY; j++) {
      const start = i + j * MULTIGET_BATCH;
      if (start >= hrefs.length) break;
      windowTasks.push(fetchBatch(hrefs.slice(start, start + MULTIGET_BATCH)));
    }
    const results = await Promise.all(windowTasks);
    for (const r of results) out.push(...r);
  }
  return { events: out, returnedHrefs };
}
