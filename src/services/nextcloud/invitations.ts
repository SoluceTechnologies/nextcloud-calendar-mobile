import ICAL from 'ical.js';

import type { Account, Attendee, CalendarEvent, CalendarInvitation, CalendarMeta, InvitationResponse } from '@/types';
import { parseIcsToJcal, parseIcsItem, resolveInstant, extractDtstartTzid } from '@/utils/caldav-parse';
import { davFetch, splitResponses, decodeXmlEntities, updateEvent, fetchEventObject, buildEventHref } from '@/services/nextcloud/caldav';
import { HttpError, httpErrorFrom } from '@/services/shared/errors';

function uidQueryBody(uid: string): string {
  return `<?xml version="1.0" encoding="utf-8" ?>
<C:calendar-query xmlns:D="DAV:" xmlns:C="urn:ietf:params:xml:ns:caldav">
  <D:prop>
    <D:getetag/>
    <C:calendar-data/>
  </D:prop>
  <C:filter>
    <C:comp-filter name="VCALENDAR">
      <C:comp-filter name="VEVENT">
        <C:prop-filter name="UID">
          <C:text-match collation="i;octet">${uid.replace(/&/g, '&amp;').replace(/</g, '&lt;')}</C:text-match>
        </C:prop-filter>
      </C:comp-filter>
    </C:comp-filter>
  </C:filter>
</C:calendar-query>`;
}

export interface ExistingEventCopy {
  href: string;
  etag?: string;
  ics: string;
  calendar: CalendarMeta;
}

function veventUidOf(ics: string): string | undefined {
  try {
    const comp = new ICAL.Component(parseIcsToJcal(ics));
    const vevent = comp.getAllSubcomponents('vevent')
      .find((v: ICAL.Component) => !v.getFirstPropertyValue('recurrence-id'))
      ?? comp.getAllSubcomponents('vevent')[0];
    const uid = vevent?.getFirstPropertyValue('uid');
    return typeof uid === 'string' && uid ? uid : undefined;
  } catch {
    return undefined;
  }
}

async function findExistingEventInCalendar(
  account: Account,
  calendar: CalendarMeta,
  uid: string,
): Promise<ExistingEventCopy | undefined> {
  const res = await davFetch(calendar.url, account, {
    method: 'REPORT',
    headers: { Depth: '1', 'Content-Type': 'application/xml' },
    body: uidQueryBody(uid),
  });
  // A failed lookup is NOT an empty result: treating it as one would let the reply flow
  // create a duplicate while the real copy lives in the calendar that failed to answer.
  if (!res.ok && res.status !== 207) {
    throw httpErrorFrom(res, 'findExistingEventInCalendar');
  }
  const xml = await res.text();
  const calendarSlug = calendar.url.replace(/\/$/, '').split('/').pop() ?? '';
  for (const chunk of splitResponses(xml)) {
    const hrefMatch = chunk.match(/<d:href>([^<]+)<\/d:href>/);
    if (!hrefMatch?.[1]) continue;
    // Skip the collection itself, which some servers echo back in the response.
    if (hrefMatch[1].replace(/\/$/, '').endsWith(calendarSlug)) continue;
    // SabreDAV's text-match is substring containment: a UID like "meeting-2026"
    // also matches "meeting-2026-copy". Verify the candidate's real UID exactly
    // before selecting it — updating a partial match would overwrite another event.
    const dataMatch = chunk.match(/<cal:calendar-data[^>]*>([\s\S]*?)<\/cal:calendar-data>/);
    if (!dataMatch?.[1]) continue;
    const ics = decodeXmlEntities(dataMatch[1].trim());
    if (veventUidOf(ics) !== uid) continue;
    const etagMatch = chunk.match(/<d:getetag>([^<]+)<\/d:getetag>/);
    return {
      href: absUrl(account, hrefMatch[1]),
      // The entity-tag is unescaped but otherwise kept verbatim (including the quotes
      // themselves): If-Match expects exactly that form.
      etag: etagMatch?.[1] ? decodeXmlEntities(etagMatch[1]) : undefined,
      ics,
      calendar,
    };
  }
  return undefined;
}

// Nextcloud files incoming invitations into a calendar of its own choosing, which may
// differ from the calendar the user targets here. Searching every writable calendar
// avoids both a duplicate copy (the original stays pending elsewhere) and a reply that
// never reaches the organizer because no copy was found.
interface ExistingEventSearch {
  match?: ExistingEventCopy;
  failures: number;
}

async function findExistingEvent(
  account: Account,
  calendars: CalendarMeta[],
  uid: string,
  preferCalendar?: CalendarMeta,
): Promise<ExistingEventSearch> {
  const ordered = preferCalendar
    ? [preferCalendar, ...calendars.filter((c) => c.id !== preferCalendar.id)]
    : calendars;
  const settled = await Promise.allSettled(
    ordered.map((cal) => findExistingEventInCalendar(account, cal, uid)),
  );
  let failures = 0;
  for (const result of settled) {
    if (result.status === 'rejected') failures += 1;
  }
  const match = settled
    .filter((r): r is PromiseFulfilledResult<ExistingEventCopy | undefined> => r.status === 'fulfilled')
    .map((r) => r.value)
    .find((v) => v !== undefined);
  return { match, failures };
}

function inboxUrl(account: Account): string {
  return `${account.baseUrl}/remote.php/dav/calendars/${encodeURIComponent(account.davUserId)}/inbox/`;
}

function absUrl(account: Pick<Account, 'baseUrl'>, pathOrHref: string): string {
  return /^https?:\/\//i.test(pathOrHref) ? pathOrHref : new URL(pathOrHref, account.baseUrl).href;
}

function calendarQueryBody(): string {
  return `<?xml version="1.0" encoding="utf-8" ?>
<C:calendar-query xmlns:D="DAV:" xmlns:C="urn:ietf:params:xml:ns:caldav">
  <D:prop>
    <D:getetag/>
    <C:calendar-data/>
  </D:prop>
  <C:filter>
    <C:comp-filter name="VCALENDAR"/>
  </C:filter>
</C:calendar-query>`;
}

function organizerNameOf(vevent: ICAL.Component): string | undefined {
  const prop = vevent.getFirstProperty('organizer');
  if (!prop) return undefined;
  const cn = prop.getParameter('cn');
  if (typeof cn === 'string' && cn) return cn;
  const value = prop.getFirstValue() as string | null;
  if (!value) return undefined;
  return value.replace(/^mailto:/i, '');
}

function findTargetAttendee(
  vevent: ICAL.Component,
  account: Account,
): { email: string; displayName?: string } | undefined {
  const props = vevent.getAllProperties('attendee');
  const accountEmail = account.email?.toLowerCase();
  const accountUsername = account.username.toLowerCase();
  let fallbackMatch: { email: string; displayName?: string } | undefined;
  let fallbackCount = 0;

  for (const prop of props) {
    const value = (prop.getFirstValue() as string | null) ?? '';
    const email = value.replace(/^mailto:/i, '').toLowerCase();
    if (!email) continue;

    if (accountEmail && email === accountEmail) {
      const displayName = (prop.getParameter('cn') as string | undefined) ?? undefined;
      return { email: value.replace(/^mailto:/i, ''), displayName };
    }
    if (!accountEmail && (email.startsWith(`${accountUsername}@`) || email === accountUsername)) {
      fallbackCount += 1;
      if (!fallbackMatch) {
        const displayName = (prop.getParameter('cn') as string | undefined) ?? undefined;
        fallbackMatch = { email: value.replace(/^mailto:/i, ''), displayName };
      }
    }
  }
  // Without a configured account email, only trust the username@ heuristic when it is
  // unambiguous — bob@a.com vs bob@b.com must not pick the wrong attendee.
  return fallbackCount === 1 ? fallbackMatch : undefined;
}

function partstatOf(vevent: ICAL.Component, targetEmail: string): string {
  const props = vevent.getAllProperties('attendee');
  const needle = targetEmail.toLowerCase();
  for (const prop of props) {
    const value = (prop.getFirstValue() as string | null) ?? '';
    const email = value.replace(/^mailto:/i, '').toLowerCase();
    if (email === needle) {
      return (prop.getParameter('partstat') as string | undefined) ?? 'needs-action';
    }
  }
  return 'needs-action';
}

function normalizePartstat(raw: string): CalendarInvitation['partstat'] {
  switch (raw.toLowerCase()) {
    case 'accepted':
      return 'accepted';
    case 'declined':
      return 'declined';
    case 'tentative':
      return 'tentative';
    default:
      return 'needs-action';
  }
}

function eventTzid(vevent: ICAL.Component): string | undefined {
  const raw = vevent.getFirstProperty('dtstart')?.getParameter('tzid');
  return typeof raw === 'string' && raw ? raw : undefined;
}

function talkUrlOf(location: string | undefined): string | undefined {
  if (!location) return undefined;
  return /\/call\//.test(location) ? location : undefined;
}

export function parseInvitation(
  item: { ics: string; href: string },
  account: Account,
): CalendarInvitation | undefined {
  const { ics, href } = item;
  try {
    const jcal = parseIcsToJcal(ics);
    const comp = new ICAL.Component(jcal);
    const method = (comp.getFirstPropertyValue('method') as string | undefined) ?? '';

    const vevents = comp.getAllSubcomponents('vevent');
    const master = vevents.find((v: ICAL.Component) => !v.getFirstPropertyValue('recurrence-id'));
    const vevent = master ?? vevents[0];
    if (!vevent) return undefined;

    const targetAttendee = findTargetAttendee(vevent, account);
    if (!targetAttendee) return undefined;

    const rawPartstat = partstatOf(vevent, targetAttendee.email);
    const partstat = normalizePartstat(rawPartstat);
    if (method.toUpperCase() !== 'REQUEST') {
      return undefined;
    }

    const icalEvent = new ICAL.Event(vevent, { strictExceptions: false });
    const tzid = eventTzid(vevent);

    const location = icalEvent.location ?? undefined;
    const rruleProp = vevent.getFirstProperty('rrule');
    const isRecurring = !!rruleProp;
    const rruleStr: string | undefined = rruleProp ? rruleProp.toICALString() : undefined;

    return {
      uid: icalEvent.uid,
      href,
      accountId: account.id,
      summary: icalEvent.summary,
      description: icalEvent.description ?? undefined,
      location,
      dtstart: resolveInstant(icalEvent.startDate, tzid),
      dtend: resolveInstant(icalEvent.endDate, tzid, true),
      allDay: icalEvent.startDate.isDate,
      organizerEmail: (() => {
        const prop = vevent.getFirstProperty('organizer');
        if (!prop) return undefined;
        const value = prop.getFirstValue() as string | null;
        return value ? value.replace(/^mailto:/i, '') : undefined;
      })(),
      organizerName: organizerNameOf(vevent),
      attendeeEmail: targetAttendee.email,
      attendeeDisplayName: targetAttendee.displayName,
      partstat,
      method: method.toUpperCase(),
      ics,
      talkUrl: talkUrlOf(location),
      isRecurring,
      rrule: rruleStr,
      timezone: extractDtstartTzid(ics),
    };
  } catch (error) {
    console.warn('[parseInvitation] failed to parse ICS:', error);
    return undefined;
  }
}

export async function fetchInvitations(account: Account): Promise<CalendarInvitation[]> {
  const res = await davFetch(inboxUrl(account), account, {
    method: 'REPORT',
    headers: { Depth: '1', 'Content-Type': 'application/xml' },
    body: calendarQueryBody(),
  });
  if (res.status !== 207) {
    throw new Error(`fetchInvitations HTTP ${res.status}`);
  }
  const xml = await res.text();

  const items: { ics: string; href: string }[] = [];
  for (const chunk of splitResponses(xml)) {
    const hrefMatch = chunk.match(/<d:href>([^<]+)<\/d:href>/);
    const dataMatch = chunk.match(/<cal:calendar-data[^>]*>([\s\S]*?)<\/cal:calendar-data>/);
    if (dataMatch?.[1] && hrefMatch?.[1]) {
      const href = absUrl(account, hrefMatch[1]);
      items.push({ ics: decodeXmlEntities(dataMatch[1].trim()), href });
    }
  }

  const out: CalendarInvitation[] = [];
  for (const item of items) {
    const parsed = parseInvitation(item, account);
    if (parsed) out.push(parsed);
  }
  return out;
}

function masterVevent(comp: ICAL.Component): ICAL.Component | undefined {
  const vevents = comp.getAllSubcomponents('vevent');
  return vevents.find((v: ICAL.Component) => !v.getFirstPropertyValue('recurrence-id')) ?? vevents[0];
}

// Recurrence instances are matched lexically — value type, wall time and TZID — rather
// than by resolved instant. ICAL.js only resolves a TZID when the object embeds its
// VTIMEZONE, so two copies of the SAME recurrence id can resolve to different instants
// when only one object carries the definition; a resolved-instant comparison would then
// miss the existing override and duplicate it. The lexical form is stable because a
// recurrence-id echoes the series master's dtstart representation, which never changes.
function recurrenceIdKey(vevent: ICAL.Component): string | undefined {
  const prop = vevent.getFirstProperty('recurrence-id');
  if (!prop) return undefined;
  const value = prop.getFirstValue();
  if (!(value instanceof ICAL.Time)) return undefined;
  const tzidParam = prop.getParameter('tzid');
  const tz = typeof tzidParam === 'string' && tzidParam ? tzidParam : '';
  return `${value.isDate ? 'date' : 'datetime'}|${value.toString()}|${tz}`;
}

// iTIP scope rule: a REQUEST carrying a series master invites the whole series, but a
// masterless REQUEST (typically a moved occurrence) covers only the listed recurrence
// instances. Replying must not change participation on instances the invitation never
// covered — the reply scope is derived here and applied to every patched resource.
function requestRecurrenceScope(rawIcs: string): string[] | undefined {
  try {
    const comp = new ICAL.Component(parseIcsToJcal(rawIcs));
    const vevents = comp.getAllSubcomponents('vevent');
    const hasMaster = vevents.some((v: ICAL.Component) => !v.getFirstPropertyValue('recurrence-id'));
    if (hasMaster) return undefined;
    const keys = vevents
      .map((v: ICAL.Component) => recurrenceIdKey(v))
      .filter((k): k is string => typeof k === 'string');
    return keys.length > 0 ? keys : undefined;
  } catch {
    return undefined;
  }
}

function updateAttendeePartstat(vevent: ICAL.Component, targetEmail: string, response: InvitationResponse): void {
  const props = vevent.getAllProperties('attendee');
  const needle = targetEmail.toLowerCase();
  for (const prop of props) {
    const value = (prop.getFirstValue() as string | null) ?? '';
    const email = value.replace(/^mailto:/i, '').toLowerCase();
    if (email === needle) {
      prop.setParameter('partstat', response.toUpperCase());
      prop.setParameter('rsvp', 'FALSE');
    }
  }
}

function removeMethod(comp: ICAL.Component): void {
  const method = comp.getFirstProperty('method');
  if (method) comp.removeProperty(method);
}

function updateDtstamp(vevent: ICAL.Component): void {
  const now = ICAL.Time.now();
  const dtstamp = vevent.getFirstProperty('dtstamp');
  if (dtstamp) {
    dtstamp.setValue(now);
  } else {
    vevent.addPropertyWithValue('dtstamp', now);
  }
}

function updateProdid(comp: ICAL.Component): void {
  const prodid = comp.getFirstProperty('prodid');
  if (prodid) {
    prodid.setValue('-//Nextcloud Calendar Mobile//EN');
  } else {
    comp.addPropertyWithValue('prodid', '-//Nextcloud Calendar Mobile//EN');
  }
}

function referencedTzids(vevent: ICAL.Component): string[] {
  const tzids = new Set<string>();
  for (const prop of vevent.getAllProperties()) {
    const tzid = prop.getParameter('tzid');
    if (typeof tzid === 'string' && tzid) tzids.add(tzid);
  }
  return [...tzids];
}

// An imported override can reference a timezone defined only in the source REQUEST.
// Without the definition, readers treat its wall times as floating and can display the
// occurrence hours away from the intended instant — the referenced VTIMEZONE components
// are merged into the destination unless it already defines the same TZID.
function mergeReferencedTimezones(
  destComp: ICAL.Component,
  sourceComp: ICAL.Component,
  imported: ICAL.Component,
): void {
  const needed = referencedTzids(imported);
  if (needed.length === 0) return;
  const present = new Set(
    destComp.getAllSubcomponents('vtimezone').map((v: ICAL.Component) => v.getFirstPropertyValue('tzid')),
  );
  for (const vtz of sourceComp.getAllSubcomponents('vtimezone')) {
    const tzid = vtz.getFirstPropertyValue('tzid');
    if (typeof tzid !== 'string' || !needed.includes(tzid) || present.has(tzid)) continue;
    destComp.addSubcomponent(new ICAL.Component(vtz.jCal));
    present.add(tzid);
  }
}

function buildUpdatedCalendarIcs(
  rawIcs: string,
  targetEmail: string,
  response: InvitationResponse,
  scope?: { recurrenceIds: string[]; importFromIcs: string },
): string {
  const jcal = parseIcsToJcal(rawIcs);
  const comp = new ICAL.Component(jcal);
  let vevents = comp.getAllSubcomponents('vevent');
  if (!vevents.length) throw new Error('No VEVENT found in ICS');

  removeMethod(comp);
  // Series replies patch the master AND every override: all instances share the same
  // ATTENDEE set, and a series-level reply must be consistent everywhere. When the
  // REQUEST covers only specific recurrence instances (masterless), patching is limited
  // to the matching overrides so the rest of the series keeps its participation state.
  // SEQUENCE is deliberately left untouched — per RFC 5546 §3.2.3 a REPLY carries the
  // SEQUENCE of the REQUEST it answers (unlike organizer updates in useMutateEvent).
  const inScope = (vevent: ICAL.Component): boolean => {
    if (!scope) return true;
    const key = recurrenceIdKey(vevent);
    return key !== undefined && scope.recurrenceIds.includes(key);
  };
  const coveredKeys = new Set<string>();
  for (const vevent of vevents) {
    if (!inScope(vevent)) continue;
    const key = recurrenceIdKey(vevent);
    if (key !== undefined) coveredKeys.add(key);
    updateAttendeePartstat(vevent, targetEmail, response);
    updateDtstamp(vevent);
  }

  if (scope) {
    // The server normally reflects a moved-occurrence REQUEST into the attendee's copy,
    // but when the override never landed the instance is imported from the invitation so
    // the reply still has something to attach to.
    const missing = scope.recurrenceIds.filter((k) => !coveredKeys.has(k));
    if (missing.length > 0) {
      const requestComp = new ICAL.Component(parseIcsToJcal(scope.importFromIcs));
      for (const candidate of requestComp.getAllSubcomponents('vevent')) {
        const key = recurrenceIdKey(candidate);
        if (key === undefined || !missing.includes(key)) continue;
        const clone = new ICAL.Component(candidate.jCal);
        updateAttendeePartstat(clone, targetEmail, response);
        updateDtstamp(clone);
        mergeReferencedTimezones(comp, requestComp, clone);
        comp.addSubcomponent(clone);
      }
    }
  }

  updateProdid(comp);

  return ICAL.stringify(comp.jCal);
}

function buildAcceptedEventIcs(
  invitation: CalendarInvitation,
  response: InvitationResponse,
): string {
  return buildUpdatedCalendarIcs(invitation.ics, invitation.attendeeEmail, response);
}

// Patch only the attendee response on the server's CURRENT copy of the event. Building
// the replacement from the inbox message instead would silently drop anything the copy
// carries beyond the invitation — the attendee's own reminders (VALARM) and any organizer
// update that landed after the invitation was delivered.
async function patchAttendeeWithRetry(
  account: Account,
  href: string,
  initial: { ics: string; etag?: string },
  targetEmail: string,
  response: InvitationResponse,
  scope?: { recurrenceIds: string[]; importFromIcs: string },
): Promise<string> {
  let current = initial;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const updatedIcs = buildUpdatedCalendarIcs(current.ics, targetEmail, response, scope);
    try {
      // If-Match turns the read-modify-write into a compare-and-swap: a concurrent
      // organizer update can no longer be silently overwritten by this reply.
      await updateEvent(account, href, updatedIcs, current.etag);
      return updatedIcs;
    } catch (error) {
      const status = error instanceof HttpError ? error.status : undefined;
      if (status !== 412 || attempt === 1) throw error;
      // Precondition failed: the resource changed under us. Re-read once and reapply
      // the response on the fresh copy rather than clobbering the newer version.
      current = await fetchEventObject(account, href);
    }
  }
  throw new Error('patchAttendeeWithRetry: unreachable');
}

export async function respondToInvitation(
  account: Account,
  invitation: CalendarInvitation,
  response: InvitationResponse,
  targetCalendar: CalendarMeta | undefined,
  calendars?: CalendarMeta[],
): Promise<void> {
  // Only the attendee's OWN calendars can hold their copy: Nextcloud's scheduling
  // delivery never writes into shared calendars, and a UID match in one is the owner's
  // resource — patching it would edit the organizer's (or another sharee's) event
  // instead of sending an attendee reply.
  const own = (c: CalendarMeta) => c.isShared !== true;
  const searchCalendars = (calendars ?? (targetCalendar ? [targetCalendar] : [])).filter(own);
  const scopeIds = requestRecurrenceScope(invitation.ics);
  const scope = scopeIds ? { recurrenceIds: scopeIds, importFromIcs: invitation.ics } : undefined;

  const search = await findExistingEvent(
    account,
    searchCalendars,
    invitation.uid,
    targetCalendar && own(targetCalendar) ? targetCalendar : undefined,
  );

  if (search.match) {
    await patchAttendeeWithRetry(
      account, search.match.href, search.match, invitation.attendeeEmail, response, scope,
    );
  } else {
    // Creation is only safe when absence is verified: a lookup that failed (transport or
    // HTTP) leaves doubt about a copy in that calendar, and creating here would duplicate
    // the meeting while the pending original stays behind.
    if (search.failures > 0) {
      throw new Error('respondToInvitation: could not verify every calendar, response not sent');
    }
    // No copy anywhere: create one with the reply state already set. The server's iTIP
    // broker generates the REPLY to the organizer on attendee writes — this is the only
    // server-supported path (the scheduling outbox rejects client REPLY posts), and it
    // applies uniformly to accept, tentative and decline.
    if (!targetCalendar) throw new Error('respondToInvitation: no target calendar available');
    if (!own(targetCalendar)) {
      throw new Error('respondToInvitation: cannot file the reply copy into a shared calendar');
    }
    const eventIcs = buildAcceptedEventIcs(invitation, response);
    const url = buildEventHref(targetCalendar, invitation.uid);
    const putRes = await davFetch(url, account, {
      method: 'PUT',
      headers: {
        'Content-Type': 'text/calendar; charset=utf-8',
        // Create-only: never replace a resource that already exists at the generated URL.
        'If-None-Match': '*',
      },
      body: eventIcs,
    });
    if (!putRes.ok) {
      throw httpErrorFrom(putRes, 'respondToInvitation PUT');
    }
  }

  // The inbox message is deleted only after the response actually reached the server —
  // otherwise a failure would silently drop the reply the organizer never receives.
  const delRes = await davFetch(invitation.href, account, { method: 'DELETE' });
  if (!delRes.ok && delRes.status !== 404) {
    console.warn(`[respondToInvitation] inbox DELETE HTTP ${delRes.status}`);
  }
}

export async function updateAttendeeStatus(
  account: Account,
  event: CalendarEvent,
  response: InvitationResponse,
): Promise<Attendee[] | undefined> {
  const current = await fetchEventObject(account, event.href);
  const comp = new ICAL.Component(parseIcsToJcal(current.ics));
  const vevent = masterVevent(comp);
  if (!vevent) throw new Error('No VEVENT found in event');

  const targetAttendee = findTargetAttendee(vevent, account);
  if (!targetAttendee) throw new Error('Current account is not an attendee of this event');

  // Declining writes PARTSTAT=DECLINED like any other reply: the resource is kept so the
  // response can still change later (web parity), and the server schedules the REPLY.
  const updatedIcs = await patchAttendeeWithRetry(
    account, event.href, current, targetAttendee.email, response,
  );

  const parsed = parseIcsItem(
    { ics: updatedIcs, href: event.href },
    { calendarId: event.calendarId, accountId: event.accountId, color: event.color },
  );
  const nextAttendees = parsed[0]?.attendees ?? event.attendees.map((att) =>
    att.email.toLowerCase() === targetAttendee.email.toLowerCase()
      ? { ...att, partstat: response }
      : att
  );
  return nextAttendees;
}

export async function deleteInvitation(account: Account, href: string): Promise<void> {
  const res = await davFetch(href, account, { method: 'DELETE' });
  if (!res.ok && res.status !== 404) {
    throw new Error(`deleteInvitation HTTP ${res.status}`);
  }
}
