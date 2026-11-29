// @ts-nocheck

import { Model } from '@nozbe/watermelondb';
import { field } from '@nozbe/watermelondb/decorators';

export default class Event extends Model {
  static table = 'events';

  static associations = {
    calendars: { type: 'belongs_to', key: 'calendar_id' },
  };

  @field('account_id') accountId: string;
  @field('calendar_id') calendarId: string;
  @field('uid') uid: string;
  @field('href') href: string;
  @field('summary') summary: string;
  @field('description') description?: string;
  @field('location') location?: string;
  @field('start') start: number;
  @field('end') end: number;
  @field('all_day') allDay?: boolean;
  @field('color') color: string;
  @field('attendees') attendees?: string;
  @field('organizer_email') organizerEmail?: string;
  @field('talk_url') talkUrl?: string;
  @field('geo') geo?: string;
  @field('is_recurring') isRecurring?: boolean;
  @field('rrule') rrule?: string;
  @field('recurrence_id') recurrenceId?: number;
  @field('alarm_minutes') alarmMinutes?: number;
  @field('alarms') alarms?: string;
  @field('is_task') isTask?: boolean;
  @field('transp') transp?: string;
  @field('status') status?: string;
  @field('event_color') eventColor?: string;
  @field('task_status') taskStatus?: string;
  @field('task_completed_at') taskCompletedAt?: number;
  @field('task_percent') taskPercent?: number;
  @field('attachments') attachments?: string;
  @field('timezone') timezone?: string;
}
