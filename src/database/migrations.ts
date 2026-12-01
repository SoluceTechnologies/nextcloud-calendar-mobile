import { schemaMigrations, addColumns, createTable, unsafeExecuteSql } from '@nozbe/watermelondb/Schema/migrations';

export const migrations = schemaMigrations({
  migrations: [
    {
      toVersion: 16,
      steps: [
        createTable({
          name: 'pending_deletions',
          columns: [
            { name: 'account_id', type: 'string', isIndexed: true },
            { name: 'calendar_id', type: 'string', isIndexed: true },
            { name: 'href', type: 'string', isIndexed: true },
            { name: 'base_uid', type: 'string', isIndexed: true },
            { name: 'scope', type: 'string' },
            { name: 'occurrence_start', type: 'number', isOptional: true },
            { name: 'cutoff_date', type: 'string', isOptional: true },
            { name: 'event_keys', type: 'string' },
            { name: 'is_recurring', type: 'boolean' },
            { name: 'created_at', type: 'number' },
          ],
        }),
      ],
    },
    {
      toVersion: 15,
      steps: [
        addColumns({
          table: 'events',
          columns: [{ name: 'attachments', type: 'string', isOptional: true }],
        }),
      ],
    },
    {
      toVersion: 14,
      steps: [
        addColumns({
          table: 'events',
          columns: [
            { name: 'task_status', type: 'string', isOptional: true },
            { name: 'task_completed_at', type: 'number', isOptional: true },
            { name: 'task_percent', type: 'number', isOptional: true },
          ],
        }),
      ],
    },
    {
      toVersion: 13,
      steps: [
        addColumns({
          table: 'events',
          columns: [{ name: 'geo', type: 'string', isOptional: true }],
        }),
      ],
    },
    {
      toVersion: 12,
      steps: [
        addColumns({
          table: 'events',
          columns: [{ name: 'event_color', type: 'string', isOptional: true }],
        }),
      ],
    },
    {
      toVersion: 11,
      steps: [
        addColumns({
          table: 'events',
          columns: [
            { name: 'transp', type: 'string', isOptional: true },
            { name: 'status', type: 'string', isOptional: true },
          ],
        }),
      ],
    },
    {
      toVersion: 10,
      steps: [
        unsafeExecuteSql(
          'CREATE INDEX IF NOT EXISTS "events_href" ON "events" ("href");' +
          'CREATE INDEX IF NOT EXISTS "events_end" ON "events" ("end");',
        ),
      ],
    },
    {
      toVersion: 9,
      steps: [
        addColumns({
          table: 'calendars',
          columns: [{ name: 'is_shared', type: 'boolean', isOptional: true }],
        }),
      ],
    },
    {
      toVersion: 8,
      steps: [
        addColumns({
          table: 'calendars',
          columns: [{ name: 'calendar_order', type: 'number', isOptional: true }],
        }),
      ],
    },
    {
      toVersion: 7,
      steps: [
        addColumns({
          table: 'events',
          columns: [{ name: 'alarms', type: 'string', isOptional: true }],
        }),
        unsafeExecuteSql(
          `UPDATE events SET alarms = '[' || alarm_minutes || ']' WHERE alarm_minutes IS NOT NULL;`,
        ),
      ],
    },
    {
      toVersion: 6,
      steps: [
        addColumns({
          table: 'events',
          columns: [{ name: 'recurrence_id', type: 'number', isOptional: true }],
        }),
      ],
    },
    {
      toVersion: 5,
      steps: [
        addColumns({
          table: 'calendars',
          columns: [{ name: 'supports_events', type: 'boolean', isOptional: true }],
        }),
      ],
    },
    {
      toVersion: 4,
      steps: [
        addColumns({
          table: 'events',
          columns: [{ name: 'is_task', type: 'boolean', isOptional: true }],
        }),
      ],
    },
    {
      toVersion: 3,
      steps: [
        addColumns({
          table: 'events',
          columns: [{ name: 'alarm_minutes', type: 'number', isOptional: true }],
        }),
      ],
    },
    {
      toVersion: 2,
      steps: [
        addColumns({
          table: 'calendars',
          columns: [
            { name: 'sync_token', type: 'string', isOptional: true },
            { name: 'expanded_center', type: 'number', isOptional: true },
          ],
        }),
      ],
    },
  ],
});
