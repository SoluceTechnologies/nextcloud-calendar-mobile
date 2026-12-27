import ICAL from 'ical.js';

import { parseRrule } from '@/features/calendar/utils/parseRrule';
import { occurrenceSlot } from '@/features/event/occurrenceTarget';
import { NO_ALARM_PROP } from '@/features/notifications/alerts';
import type { Attendee, CalendarEvent, CreateEventInput, RecurrenceRule } from '@/types';
import { alarmMinutesList, alignUntilWithStart, parseIcsToJcal, resolveInstant, wallTimeIn } from '@/utils/caldav-parse';
import {
  alarmLines, attendeeLines, organizerLine, rruleLine, type ParticipationResponse,
} from '@/utils/ics';
import { isValidTimeZone } from '@/utils/timezone';

export interface EventEdit {
  before: CalendarEvent;
  after: CreateEventInput;
  timezone: string;
  datesOnly?: boolean;
  onDaysKept?: () => void;
}

interface Zone {
  tzid?: string;
  wall: (instant: Date) => ICAL.Time;
  instant: (wall: ICAL.Time) => Date;
}

interface Dates {
  start: ICAL.Time;
  end: ICAL.Time;
  zone: Zone;
}

interface FieldEdit {
  appliesTo?: (override: ICAL.Component) => boolean;
  read: (component: ICAL.Component) => string;
  write: (component: ICAL.Component) => void;
}

const DAY_SECONDS = 86_400;
const MAX_SLOTS = 50_000;
const WEEKDAYS = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'];
const SERIES_ONLY_PROPS = ['rrule', 'exrule', 'rdate', 'exdate'];
const LOCATION_BOUND_PROPS = ['geo', 'x-apple-structured-location', 'x-apple-ab-traveltime', 'x-apple-ablabel'];

function openCalendar(ics: string): ICAL.Component {
  return new ICAL.Component(parseIcsToJcal(ics));
}

function serialize(calendar: ICAL.Component): string {
  return `${calendar.toString()}\r\n`;
}

function masterOf(calendar: ICAL.Component): ICAL.Component {
  const master = calendar.getAllSubcomponents('vevent').find((component) => !component.hasProperty('recurrence-id'));
  if (!master) throw new Error('The event has no main definition to edit');
  return master;
}

function overridesOf(calendar: ICAL.Component): ICAL.Component[] {
  return calendar.getAllSubcomponents('vevent').filter((component) => component.hasProperty('recurrence-id'));
}

function dayOf({ year, month, day }: { year: number; month: number; day: number }): ICAL.Time {
  return new ICAL.Time({ year, month, day, isDate: true }, ICAL.Timezone.localTimezone);
}

function localDay(date: Date): ICAL.Time {
  return dayOf({ year: date.getFullYear(), month: date.getMonth() + 1, day: date.getDate() });
}

function secondsBetween(from: ICAL.Time, to: ICAL.Time): number {
  return to.subtractDate(from).toSeconds();
}

function daysBetween(from: ICAL.Time, to: ICAL.Time): number {
  return secondsBetween(dayOf(from), dayOf(to)) / DAY_SECONDS;
}

function plusSeconds(time: ICAL.Time, seconds: number): ICAL.Time {
  const moved = time.clone();
  moved.addDuration(ICAL.Duration.fromSeconds(seconds));
  return moved;
}

function plusDays(time: ICAL.Time, days: number): ICAL.Time {
  return plusSeconds(time, days * DAY_SECONDS);
}

function namedZone(tzid: string): Zone {
  return {
    tzid,
    wall: (instant) => wallTimeIn(tzid, instant),
    instant: (wall) => resolveInstant(wall, tzid),
  };
}

function zoneOf(property: ICAL.Property): Zone {
  const tzid = property.getParameter('tzid');
  if (typeof tzid === 'string' && isValidTimeZone(tzid)) return namedZone(tzid);
  const { zone } = property.getFirstValue() as ICAL.Time;
  return {
    tzid: typeof tzid === 'string' ? tzid : undefined,
    wall: (instant) => zone === ICAL.Timezone.localTimezone
      ? ICAL.Time.fromJSDate(instant, false)
      : ICAL.Time.fromJSDate(instant, true).convertToZone(zone),
    instant: (wall) => wall.toJSDate(),
  };
}

function instantOf(value: ICAL.Time, property: ICAL.Property, fallback: Zone): Date {
  if (value.isDate || value.zone === ICAL.Timezone.utcTimezone) return resolveInstant(value, undefined);
  return (property.getParameter('tzid') ? zoneOf(property) : fallback).instant(value);
}

function place(instant: Date, allDay: boolean, zone: Zone): ICAL.Time {
  return allDay ? localDay(instant) : zone.wall(instant);
}

function readDates(component: ICAL.Component): Dates {
  const startProperty = component.getFirstProperty('dtstart');
  const start = startProperty?.getFirstValue();
  if (!startProperty || !(start instanceof ICAL.Time)) throw new Error('The event has no start to edit');
  const zone = zoneOf(startProperty);
  const endProperty = component.getFirstProperty('dtend');
  const end = endProperty?.getFirstValue();
  if (endProperty && end instanceof ICAL.Time) {
    return { start, end: start.isDate || end.isDate ? end : zone.wall(instantOf(end, endProperty, zone)), zone };
  }
  const duration = component.getFirstPropertyValue('duration');
  if (duration instanceof ICAL.Duration) return { start, end: plusSeconds(start, duration.toSeconds()), zone };
  return { start, end: start.isDate ? plusDays(start, 1) : start, zone };
}

function slotIn(series: Dates, value: ICAL.Time, property: ICAL.Property): ICAL.Time {
  if (series.start.isDate && value.isDate) return value;
  return place(instantOf(value, property, series.zone), series.start.isDate, series.zone);
}

function slotsIn(series: Dates, component: ICAL.Component, name: string): ICAL.Time[] {
  return component.getAllProperties(name).flatMap((property) =>
    property.getValues()
      .filter((value): value is ICAL.Time => value instanceof ICAL.Time)
      .map((value) => slotIn(series, value, property)));
}

function overrideSlot(series: Dates, override: ICAL.Component): ICAL.Time {
  const property = override.getFirstProperty('recurrence-id')!;
  return slotIn(series, property.getFirstValue() as ICAL.Time, property);
}

function overrideAt(calendar: ICAL.Component, series: Dates, slot: ICAL.Time): ICAL.Component | undefined {
  return overridesOf(calendar).find((override) => overrideSlot(series, override).compare(slot) === 0);
}

function writeTime(property: ICAL.Property, time: ICAL.Time, zone: Zone): void {
  property.setValue(time);
  if (!time.isDate && zone.tzid) property.setParameter('tzid', zone.tzid);
  else property.removeParameter('tzid');
}

function setTime(component: ICAL.Component, name: string, time: ICAL.Time, zone: Zone): void {
  const property = component.getFirstProperty(name) ?? component.addProperty(new ICAL.Property(name));
  writeTime(property, time, zone);
}

function lengthOf({ start, end }: Dates): number {
  return secondsBetween(start, end);
}

function moveFixedAlarms(component: ICAL.Component, seconds: number): void {
  for (const alarm of component.getAllSubcomponents('valarm')) {
    const trigger = alarm.getFirstPropertyValue('trigger');
    if (trigger instanceof ICAL.Time) alarm.updatePropertyWithValue('trigger', plusSeconds(trigger, seconds));
  }
}

function setDates(component: ICAL.Component, { start, end, zone }: Dates): void {
  const previous = readDates(component);
  const startInstant = (time: ICAL.Time, ownZone: Zone) => (time.isDate ? resolveInstant(time, undefined) : ownZone.instant(time)).getTime();
  moveFixedAlarms(component, (startInstant(start, zone) - startInstant(previous.start, previous.zone)) / 1000);
  component.removeAllProperties('duration');
  setTime(component, 'dtstart', start, zone);
  setTime(component, 'dtend', end, zone);
}

function setSlots(component: ICAL.Component, name: string, slots: ICAL.Time[], zone: Zone): void {
  for (const property of component.getAllProperties(name)) {
    if (property.getFirstValue() instanceof ICAL.Time) component.removeProperty(property);
  }
  for (const slot of slots) writeTime(component.addProperty(new ICAL.Property(name)), slot, zone);
}

function datesFromInput(
  { dtstart, dtend, allDay }: Pick<CreateEventInput, 'dtstart' | 'dtend' | 'allDay'>,
  zone: Zone,
): Dates {
  const end = place(dtend, allDay, zone);
  return { start: place(dtstart, allDay, zone), end: allDay ? plusDays(end, 1) : end, zone };
}

function markEdited(component: ICAL.Component): void {
  const now = ICAL.Time.fromJSDate(new Date(), true);
  const sequence = Number(component.getFirstPropertyValue('sequence')) || 0;
  component.updatePropertyWithValue('sequence', sequence + 1);
  component.updatePropertyWithValue('dtstamp', now);
  if (component.hasProperty('last-modified')) component.updatePropertyWithValue('last-modified', now.clone());
}

const normalizedText = (value?: string) => (value ?? '').replace(/\r\n?/g, '\n');

function textEdit(name: string, before: string | undefined, after: string | undefined, alsoRemoved: string[] = []): FieldEdit[] {
  const value = normalizedText(after);
  if (after == null || normalizedText(before).trim() === value.trim()) return [];
  return [{
    read: (component) => normalizedText(component.getFirstPropertyValue(name) as string).trim(),
    write: (component) => {
      for (const removed of alsoRemoved) component.removeAllProperties(removed);
      if (value || component.hasProperty('recurrence-id')) component.updatePropertyWithValue(name, value);
      else component.removeAllProperties(name);
    },
  }];
}

function choiceEdit(name: string, initial: string, before: string | undefined, after: string | undefined): FieldEdit[] {
  if (after == null || (before ?? initial) === after) return [];
  return [{
    read: (component) => String(component.getFirstPropertyValue(name) ?? initial).toLowerCase(),
    write: (component) => { component.updatePropertyWithValue(name, after.toUpperCase()); },
  }];
}

function alarmsEdit(before: number[] | undefined, after: number[] | undefined): FieldEdit[] {
  const describe = (alarms?: number[]) => (alarms ? [...alarms].sort().join(',') : undefined);
  if (after == null || describe(before) === describe(after)) return [];
  return [{
    read: (component) => String(describe(alarmMinutesList(component))),
    write: (component) => {
      component.removeAllSubcomponents('valarm');
      component.removeAllProperties(NO_ALARM_PROP.toLowerCase());
      if (after.length === 0) component.addPropertyWithValue(NO_ALARM_PROP.toLowerCase(), 'TRUE');
      const [, , alarms] = ICAL.parse(['BEGIN:VEVENT', ...alarmLines(after), 'END:VEVENT'].join('\r\n')) as [string, unknown[], unknown[]];
      if (after.length > 0) for (const alarm of alarms) component.addSubcomponent(new ICAL.Component(alarm as never));
    },
  }];
}

const addressOf = (value: string) => value.replace(/^mailto:/i, '').toLowerCase();

function attendeeAddress(property: ICAL.Property): string {
  return addressOf(String(property.getFirstValue() ?? ''));
}

function attendeesEdit(before: Attendee[], input: CreateEventInput): FieldEdit[] {
  const previous = new Map(before.map((attendee) => [addressOf(attendee.email), JSON.stringify(attendee)]));
  const kept = new Set(input.attendees.map(({ email }) => addressOf(email)));
  const written = input.attendees.filter((attendee) => previous.get(addressOf(attendee.email)) !== JSON.stringify(attendee));
  if (written.length === 0 && [...previous.keys()].every((address) => kept.has(address))) return [];
  const replaced = new Set(written.map(({ email }) => addressOf(email)).filter((address) => previous.has(address)));
  const removed = new Set([...previous.keys()].filter((address) => !kept.has(address)));
  return [{
    read: () => '',
    appliesTo: (override) => override.hasProperty('attendee'),
    write: (component) => {
      for (const property of component.getAllProperties('attendee')) {
        const address = attendeeAddress(property);
        if (removed.has(address) || replaced.has(address)) component.removeProperty(property);
      }
      const present = new Set(component.getAllProperties('attendee').map(attendeeAddress));
      const missing = written.filter(({ email }) => !present.has(addressOf(email)));
      for (const line of attendeeLines(missing)) component.addProperty(ICAL.Property.fromString(line));
      if (!component.hasProperty('attendee')) component.removeAllProperties('organizer');
      else if (!component.hasProperty('organizer')) {
        component.addProperty(ICAL.Property.fromString(organizerLine(input.organizerName, input.organizerEmail)));
      }
    },
  }];
}

function fieldEditsOf({ before, after, datesOnly }: EventEdit): FieldEdit[] {
  if (datesOnly) return [];
  const { geo } = after;
  return [
    ...textEdit('summary', before.summary, after.summary),
    ...textEdit('description', before.description, after.description, ['x-alt-desc']),
    ...textEdit('location', before.location, after.location, LOCATION_BOUND_PROPS),
    ...(geo ? [{
      read: () => '',
      write: (component: ICAL.Component) => {
        component.removeAllProperties('geo');
        component.addProperty(ICAL.Property.fromString(`GEO:${geo.lat};${geo.lon}`));
      },
    }] : []),
    ...choiceEdit('status', 'confirmed', before.status, after.status),
    ...choiceEdit('transp', 'opaque', before.transp, after.transp),
    ...alarmsEdit(before.alarms, after.alarms),
    ...attendeesEdit(before.attendees, after),
  ];
}

const sameRule = (first?: RecurrenceRule, second?: RecurrenceRule) => JSON.stringify(first) === JSON.stringify(second);

function ruleOf(component: ICAL.Component): ICAL.Recur | undefined {
  const rule = component.getFirstPropertyValue('rrule');
  return rule instanceof ICAL.Recur ? rule : undefined;
}

function setRule(component: ICAL.Component, rule: ICAL.Recur): void {
  component.updatePropertyWithValue('rrule', rule);
}

function dayInMonth(slot: ICAL.Time, monthsLater: number, dayOfMonth: (firstDay: ICAL.Time) => number): ICAL.Time {
  const months = slot.year * 12 + slot.month - 1 + monthsLater;
  const firstDay = dayOf({ year: Math.floor(months / 12), month: (months % 12) + 1, day: 1 });
  return dayOf({ year: firstDay.year, month: firstDay.month, day: dayOfMonth(firstDay) });
}

function moveRuleDays(rule: ICAL.Recur, from: ICAL.Time, to: ICAL.Time): ((slot: ICAL.Time) => ICAL.Time) | undefined {
  const days = daysBetween(from, to);
  const shift = (slot: ICAL.Time) => plusDays(dayOf(slot), days);
  const parts = rule.parts as Record<string, (string | number)[]>;
  const limits = Object.keys(parts);
  const only = (...names: string[]) => limits.every((name) => names.includes(name));
  const weekdays = (rule.parts.BYDAY ?? []) as string[];
  if (days === 0 || (rule.freq === 'DAILY' && limits.length === 0)) return shift;

  if (rule.freq === 'WEEKLY' && only('BYDAY')) {
    const daysIntoWeek = weekdays.map((weekday) => (WEEKDAYS.indexOf(weekday.slice(-2)) + 8 - rule.wkst) % 7);
    const splitsWeek = daysIntoWeek.some((day) => day + days < 0 || day + days > 6);
    if (days % (7 * rule.interval) === 0) return shift;
    if (rule.interval > 1 && weekdays.length > 1 && splitsWeek) return undefined;
    if (weekdays.length > 0) {
      rule.setComponent('BYDAY', weekdays.map((weekday) =>
        WEEKDAYS[(((WEEKDAYS.indexOf(weekday.slice(-2)) + days) % 7) + 7) % 7]));
    }
    return shift;
  }

  if (rule.freq !== 'MONTHLY' && rule.freq !== 'YEARLY') return undefined;
  if (!only('BYMONTH', 'BYMONTHDAY', 'BYDAY') || limits.some((name) => parts[name].length !== 1)) return undefined;
  const monthsLater = (to.year - from.year) * 12 + to.month - from.month;

  if (weekdays.length > 0) {
    const position = Number(weekdays[0].slice(0, -2));
    if (!position || rule.parts.BYMONTHDAY || (rule.freq === 'YEARLY' && !rule.parts.BYMONTH)) return undefined;
    const week = Math.ceil(to.day / 7);
    const isLast = to.day + 7 > ICAL.Time.daysInMonth(to.month, to.year);
    const nextPosition = isLast && (position < 0 || week > 4) ? -1 : week;
    rule.setComponent('BYDAY', [`${nextPosition}${WEEKDAYS[to.dayOfWeek() - 1]}`]);
    if (rule.parts.BYMONTH) rule.setComponent('BYMONTH', [to.month]);
    return (slot) => dayInMonth(slot, monthsLater, (firstDay) => firstDay.nthWeekDay(to.dayOfWeek(), nextPosition));
  }

  if (rule.freq === 'YEARLY' && to.month === 2 && to.day === 29) return undefined;
  if (rule.parts.BYMONTHDAY || (rule.freq === 'MONTHLY' && to.day > 28)) rule.setComponent('BYMONTHDAY', [to.day]);
  if (rule.parts.BYMONTH) rule.setComponent('BYMONTH', [to.month]);
  return (slot) => dayInMonth(slot, monthsLater, ({ month, year }) => Math.min(to.day, ICAL.Time.daysInMonth(month, year)));
}

function toUtc(instant: Date): ICAL.Time {
  return ICAL.Time.fromJSDate(instant, true);
}

function lastInstant(slot: ICAL.Time, zone: Zone): ICAL.Time {
  return slot.isDate ? slot : toUtc(zone.instant(slot));
}

function slotsOf(rule: ICAL.Recur, { start, zone }: Dates, until?: ICAL.Time): ICAL.Time[] {
  const aligned = rule.clone();
  alignUntilWithStart(aligned, start, zone.tzid);
  const iterator = aligned.iterator(start);
  const slots: ICAL.Time[] = [];
  for (let slot = iterator.next(); slot && slots.length < MAX_SLOTS; slot = iterator.next()) {
    if (until && slot.compare(until) > 0) break;
    slots.push(slot.clone());
  }
  return slots;
}

function firstSlotFrom(rule: ICAL.Recur, { start, zone }: Dates, earliest: ICAL.Time): ICAL.Time | undefined {
  const aligned = rule.clone();
  alignUntilWithStart(aligned, start, zone.tzid);
  const iterator = aligned.iterator(start);
  let slot = iterator.next();
  for (let steps = 0; slot && steps < MAX_SLOTS && slot.compare(earliest) < 0; steps++) slot = iterator.next();
  return slot?.clone();
}

function moveSeries(
  calendar: ICAL.Component,
  { before, after, timezone, onDaysKept }: EventEdit,
  opened: ICAL.Component | undefined,
  { startsRepeating, keepsRule }: { startsRepeating: boolean; keepsRule: boolean },
): void {
  const master = masterOf(calendar);
  const from = readDates(master);
  const retyped = before.allDay !== after.allDay;
  const allDay = retyped ? after.allDay : from.start.isDate;
  const anchored = startsRepeating && !allDay && !from.zone.tzid;
  const zone = !allDay && (from.start.isDate || anchored) ? namedZone(timezone) : from.zone;

  const next = datesFromInput(after, zone);
  const previous = datesFromInput(before, zone);
  const startShift = secondsBetween(previous.start, next.start);
  const endShift = secondsBetween(previous.end, next.end);
  if (!retyped && !anchored && startShift === 0 && endShift === 0) return;

  const rebase = (time: ICAL.Time) => (anchored && !time.isDate ? zone.wall(from.zone.instant(time)) : time);
  const openedSlot = rebase(place(occurrenceSlot(before), from.start.isDate, from.zone));
  const movedSlot = retyped
    ? plusDays(dayOf(openedSlot), daysBetween(place(before.dtstart, before.allDay, from.zone), next.start))
    : plusSeconds(openedSlot, startShift);

  const timeShift = retyped ? 0 : secondsBetween(dayOf(movedSlot), movedSlot) - secondsBetween(dayOf(openedSlot), openedSlot);
  const slotMover = (moveDay: (slot: ICAL.Time) => ICAL.Time) => (original: ICAL.Time) => {
    const slot = rebase(original);
    const { year, month, day } = moveDay(slot);
    if (allDay) return dayOf({ year, month, day });
    const { hour, minute, second } = retyped ? next.start : slot;
    return plusSeconds(new ICAL.Time({ year, month, day, hour, minute, second, isDate: false }, next.start.zone), timeShift);
  };

  const originalRule = ruleOf(master);
  const lastSlot = originalRule?.until && slotsOf(originalRule, from).at(-1);
  const ruleMovedWith = (moveSlot: (slot: ICAL.Time) => ICAL.Time, rule: ICAL.Recur) => {
    if (lastSlot) rule.until = lastInstant(moveSlot(lastSlot), zone);
    return { moveSlot, rule, start: moveSlot(from.start) };
  };
  const followRule = () => {
    if (!originalRule || firstSlotFrom(originalRule, from, openedSlot)?.compare(openedSlot) !== 0) return undefined;
    const rule = originalRule.clone();
    const moveDay = moveRuleDays(rule, openedSlot, movedSlot);
    if (!moveDay) return undefined;
    const moved = ruleMovedWith(slotMover(moveDay), rule);
    const target = moved.moveSlot(openedSlot);
    const start = firstSlotFrom(rule, { ...moved, end: moved.start, zone }, moved.start);
    if (!start || firstSlotFrom(rule, { start, end: start, zone }, target)?.compare(target) !== 0) return undefined;
    if (!originalRule.parts.BYMONTHDAY) delete rule.parts.BYMONTHDAY;
    return { ...moved, start };
  };
  const keepDays = (rule: ICAL.Recur) => {
    if (daysBetween(openedSlot, movedSlot) !== 0) onDaysKept?.();
    return ruleMovedWith(slotMover(dayOf), rule);
  };
  const shiftDays = () => {
    const moveSlot = slotMover((slot) => plusDays(dayOf(slot), daysBetween(openedSlot, movedSlot)));
    return { moveSlot, rule: undefined, start: moveSlot(from.start) };
  };
  const { moveSlot, rule, start } = originalRule && keepsRule ? followRule() ?? keepDays(originalRule) : shiftDays();

  const length = retyped ? secondsBetween(next.start, next.end) : lengthOf(from) + endShift - startShift;
  const withLength = (start: ICAL.Time, seconds: number): Dates => ({ start, end: plusSeconds(start, seconds), zone });

  if (rule) setRule(master, rule);
  for (const name of ['exdate', 'rdate']) {
    const slots = slotsIn(from, master, name);
    if (slots.length > 0) setSlots(master, name, slots.map(moveSlot), zone);
  }
  for (const override of overridesOf(calendar)) {
    const own = readDates(override);
    const slot = overrideSlot(from, override);
    const nextSlot = moveSlot(slot);
    const ownStart = own.start.isDate ? own.start : from.zone.wall(own.zone.instant(own.start));
    const followsSlot = own.start.isDate === from.start.isDate && ownStart.compare(slot) === 0;
    if (override === opened) setDates(override, next);
    else if (followsSlot) {
      setDates(override, withLength(nextSlot, retyped || lengthOf(own) === lengthOf(from) ? length : lengthOf(own)));
    }
    setTime(override, 'recurrence-id', nextSlot, zone);
    if (override === opened || followsSlot || nextSlot.toString() !== slot.toString()) markEdited(override);
  }
  setDates(master, withLength(start, length));
}

function stopRepeating(calendar: ICAL.Component, edit: EventEdit, opened: ICAL.Component | undefined): void {
  const kept = opened ?? masterOf(calendar);
  const { zone } = readDates(kept);
  for (const component of calendar.getAllSubcomponents('vevent')) {
    if (component !== kept) calendar.removeSubcomponent(component);
  }
  for (const name of ['recurrence-id', ...SERIES_ONLY_PROPS]) kept.removeAllProperties(name);
  for (const field of fieldEditsOf(edit)) field.write(kept);
  setDates(kept, datesFromInput(edit.after, edit.before.allDay ? namedZone(edit.timezone) : zone));
  markEdited(kept);
}

function applyToSeries(calendar: ICAL.Component, edit: EventEdit): void {
  const { before, after } = edit;
  const master = masterOf(calendar);
  const series = readDates(master);
  const opened = overrideAt(calendar, series, place(occurrenceSlot(before), series.start.isDate, series.zone));
  const ruleChanged = !edit.datesOnly && !sameRule(parseRrule(before.rrule), after.rrule);
  if (ruleChanged && !after.rrule) {
    stopRepeating(calendar, edit, opened);
    return;
  }

  const fields = fieldEditsOf(edit);
  const inherited = fields.map((field) => field.read(master));
  for (const override of overridesOf(calendar)) {
    const followed = fields.filter((field, index) =>
      override === opened || (field.appliesTo?.(override) ?? field.read(override) === inherited[index]));
    if (followed.length === 0) continue;
    for (const field of followed) field.write(override);
    markEdited(override);
  }
  for (const field of fields) field.write(master);

  moveSeries(calendar, edit, opened, {
    startsRepeating: ruleChanged && !master.hasProperty('rrule'), keepsRule: !ruleChanged,
  });

  if (ruleChanged && after.rrule) {
    const moved = readDates(master);
    const rule = ICAL.Recur.fromString(rruleLine(after.rrule, moved.start.isDate).slice('RRULE:'.length));
    setRule(master, rule);
    const overrides = overridesOf(calendar).map((override) => ({ override, slot: overrideSlot(moved, override) }));
    const latest = overrides.reduce<ICAL.Time | undefined>((last, { slot }) => (last && last.compare(slot) > 0 ? last : slot), undefined);
    const slots = new Set(latest && slotsOf(rule, moved, latest).map(String));
    for (const { override, slot } of overrides) {
      if (!slots.has(slot.toString())) calendar.removeSubcomponent(override);
    }
  }
  markEdited(master);
}

export function editWholeEvent(ics: string, edit: EventEdit): string {
  const calendar = openCalendar(ics);
  applyToSeries(calendar, edit);
  return serialize(calendar);
}

export function editOccurrence(ics: string, edit: EventEdit): string {
  const calendar = openCalendar(ics);
  const master = masterOf(calendar);
  const series = readDates(master);
  const slot = place(occurrenceSlot(edit.before), series.start.isDate, series.zone);
  const { before, after } = edit;

  let occurrence = overrideAt(calendar, series, slot);
  const isNew = !occurrence;
  if (!occurrence) {
    occurrence = new ICAL.Component(JSON.parse(JSON.stringify(master.toJSON())));
    for (const name of SERIES_ONLY_PROPS) occurrence.removeAllProperties(name);
    calendar.addSubcomponent(occurrence);
    setTime(occurrence, 'recurrence-id', slot, series.zone);
  }
  for (const field of fieldEditsOf(edit)) field.write(occurrence);

  const own = readDates(occurrence);
  const zone = own.start.isDate ? (series.start.isDate ? namedZone(edit.timezone) : series.zone) : own.zone;
  const next = datesFromInput(after, zone);
  const previous = datesFromInput(before, zone);
  const datesChanged = before.allDay !== after.allDay
    || next.start.compare(previous.start) !== 0 || next.end.compare(previous.end) !== 0;
  if (isNew || datesChanged) setDates(occurrence, next);
  markEdited(occurrence);
  return serialize(calendar);
}

function endBefore(calendar: ICAL.Component, slotInstant: Date): number {
  const master = masterOf(calendar);
  const series = readDates(master);
  const rule = ruleOf(master);
  const slot = place(slotInstant, series.start.isDate, series.zone);
  const slots = rule ? slotsOf(rule, series, slot) : [series.start];
  const kept = slots.filter((time) => time.compare(slot) < 0).length;
  if (kept === 0) return 0;

  if (rule && (slots.length > kept || !rule.isFinite() || slotsOf(rule, series).length > kept)) {
    rule.count = null as unknown as number;
    rule.until = series.start.isDate ? plusDays(slot, -1) : lastInstant(plusSeconds(slot, -1), series.zone);
    setRule(master, rule);
  }
  for (const name of ['exdate', 'rdate']) {
    setSlots(master, name, slotsIn(series, master, name).filter((time) => time.compare(slot) < 0), series.zone);
  }
  for (const override of overridesOf(calendar)) {
    if (overrideSlot(series, override).compare(slot) >= 0) calendar.removeSubcomponent(override);
  }
  markEdited(master);
  return kept;
}

function startFrom(calendar: ICAL.Component, slotInstant: Date, slotsBefore: number): void {
  const master = masterOf(calendar);
  const series = readDates(master);
  const rule = ruleOf(master);
  const slot = place(slotInstant, series.start.isDate, series.zone);
  const nextSlot = rule && firstSlotFrom(rule, series, slot);
  if (!nextSlot) master.removeAllProperties('rrule');
  else if (rule.count) {
    rule.count -= slotsBefore;
    setRule(master, rule);
  }
  const firstSlot = nextSlot ?? slot;
  const remaining = (name: string) => slotsIn(series, master, name).filter((time) => time.compare(slot) >= 0);
  setSlots(master, 'exdate', remaining('exdate'), series.zone);
  setSlots(master, 'rdate', nextSlot ? remaining('rdate').filter((time) => time.compare(nextSlot) !== 0)
    : [slot, ...remaining('rdate').filter((time) => time.compare(slot) !== 0)], series.zone);
  for (const override of overridesOf(calendar)) {
    if (overrideSlot(series, override).compare(slot) < 0) calendar.removeSubcomponent(override);
  }
  setDates(master, { start: firstSlot, end: plusSeconds(firstSlot, lengthOf(series)), zone: series.zone });
}

export function splitSeries(
  ics: string,
  edit: EventEdit,
  followingUid: string,
): { ended: string; following: string } | undefined {
  const slot = occurrenceSlot(edit.before);
  const ended = openCalendar(ics);
  const slotsBefore = endBefore(ended, slot);
  if (slotsBefore === 0) return undefined;

  const following = openCalendar(ics);
  startFrom(following, slot, slotsBefore);
  const { rrule } = edit.after;
  const openedRule = parseRrule(edit.before.rrule);
  const keepsCount = rrule?.count !== undefined && rrule.count === openedRule?.count && !sameRule(rrule, openedRule);
  applyToSeries(following, keepsCount
    ? { ...edit, after: { ...edit.after, rrule: { ...rrule, count: Math.max(1, rrule.count! - slotsBefore) } } }
    : edit);
  for (const component of following.getAllSubcomponents('vevent')) {
    component.updatePropertyWithValue('uid', followingUid);
    component.updatePropertyWithValue('sequence', 0);
  }
  return { ended: serialize(ended), following: serialize(following) };
}

export function endSeriesBefore(ics: string, event: CalendarEvent): string | null {
  const calendar = openCalendar(ics);
  return endBefore(calendar, occurrenceSlot(event)) > 0 ? serialize(calendar) : null;
}

export function removeOccurrence(ics: string, event: CalendarEvent): string {
  const calendar = openCalendar(ics);
  const master = masterOf(calendar);
  const series = readDates(master);
  const slot = place(occurrenceSlot(event), series.start.isDate, series.zone);
  const override = overrideAt(calendar, series, slot);
  if (override) calendar.removeSubcomponent(override);
  if (!slotsIn(series, master, 'exdate').some((excluded) => excluded.compare(slot) === 0)) {
    writeTime(master.addProperty(new ICAL.Property('exdate')), slot, series.zone);
  }
  markEdited(master);
  return serialize(calendar);
}

export function answerInvitation(
  ics: string,
  event: CalendarEvent,
  address: string,
  response: ParticipationResponse,
): string | undefined {
  const calendar = openCalendar(ics);
  const components = calendar.getAllSubcomponents('vevent');
  const ownIn = (component?: ICAL.Component) =>
    component?.getAllProperties('attendee').find((property) => attendeeAddress(property) === address.toLowerCase());
  const answerIn = (component?: ICAL.Component) =>
    String(ownIn(component)?.getParameter('partstat') ?? 'NEEDS-ACTION').toUpperCase();

  const master = components.find((component) => !component.hasProperty('recurrence-id'));
  const series = master && readDates(master);
  const opened = series && overrideAt(calendar, series, place(occurrenceSlot(event), series.start.isDate, series.zone));
  const previous = answerIn(master);
  const answered = components.filter((component) =>
    component === master || component === opened || !master
    || [previous, 'NEEDS-ACTION'].includes(answerIn(component)));

  const properties = answered.map(ownIn).filter((property): property is ICAL.Property => !!property);
  if (properties.length === 0) return undefined;
  for (const property of properties) property.setParameter('partstat', response);
  return serialize(calendar);
}
