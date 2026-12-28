export function databaseProvider() {
  const { Database } = require('@nozbe/watermelondb');
  const LokiJSAdapter = require('@nozbe/watermelondb/adapters/lokijs').default;
  const adapter = new LokiJSAdapter({
    schema: require('@/database/schema').mySchema, useWebWorker: false, useIncrementalIndexedDB: false, dbName: 'memory',
    extraLokiOptions: { autosave: false },
  });
  const database = new Database({
    adapter,
    modelClasses: [require('@/database/models/Event').default, require('@/database/models/Calendar').default],
  });
  return { getDatabaseInstance: () => database, useDatabase: () => database };
}
