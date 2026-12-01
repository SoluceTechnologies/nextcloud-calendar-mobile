import { Database } from '@nozbe/watermelondb';
import SQLiteAdapter from '@nozbe/watermelondb/adapters/sqlite';

import Calendar from '@/database/models/Calendar';
import Event from '@/database/models/Event';
import PendingDeletion from '@/database/models/PendingDeletion';

import { mySchema } from './schema';
import { migrations } from './migrations';

const adapter = new SQLiteAdapter({
  schema: mySchema,
  migrations,
});

export const database = new Database({
  adapter,
  modelClasses: [Event, Calendar, PendingDeletion],
});
