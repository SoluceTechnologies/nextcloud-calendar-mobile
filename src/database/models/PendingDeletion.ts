// @ts-nocheck

import { Model } from '@nozbe/watermelondb';
import { field } from '@nozbe/watermelondb/decorators';

export default class PendingDeletion extends Model {
  static table = 'pending_deletions';

  @field('account_id') accountId: string;
  @field('calendar_id') calendarId: string;
  @field('href') href: string;
  @field('base_uid') baseUid: string;
  @field('scope') scope: string;
  @field('occurrence_start') occurrenceStart?: number;
  @field('cutoff_date') cutoffDate?: string;
  @field('event_keys') eventKeys: string;
  @field('is_recurring') isRecurring: boolean;
  @field('created_at') createdAt: number;
}
