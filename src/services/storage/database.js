import * as SQLite from "expo-sqlite";

const DB_NAME = "axisops-offline.db";

const MIGRATIONS = [
  {
    version: 1,
    statements: [
      `CREATE TABLE IF NOT EXISTS rdas (
        id TEXT PRIMARY KEY NOT NULL,
        server_id TEXT,
        payload TEXT NOT NULL,
        pending_sync INTEGER NOT NULL DEFAULT 0,
        synced_at TEXT,
        created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
        updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
      );`,
      `CREATE TABLE IF NOT EXISTS checklists (
        id TEXT PRIMARY KEY NOT NULL,
        server_id TEXT,
        payload TEXT NOT NULL,
        pending_sync INTEGER NOT NULL DEFAULT 0,
        synced_at TEXT,
        created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
        updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
      );`,
      `CREATE TABLE IF NOT EXISTS checklist_answers (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        checklist_id TEXT NOT NULL,
        question_id TEXT,
        server_id TEXT,
        payload TEXT NOT NULL,
        pending_sync INTEGER NOT NULL DEFAULT 0,
        synced_at TEXT,
        created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
        updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
        FOREIGN KEY (checklist_id) REFERENCES checklists(id) ON DELETE CASCADE
      );`,
      "CREATE INDEX IF NOT EXISTS idx_rdas_pending_sync ON rdas(pending_sync, created_at);",
      "CREATE INDEX IF NOT EXISTS idx_checklists_pending_sync ON checklists(pending_sync, created_at);",
      "CREATE INDEX IF NOT EXISTS idx_checklist_answers_pending_sync ON checklist_answers(pending_sync, created_at);",
    ],
  },
  {
    version: 2,
    statements: [
      {
        type: "addColumnIfMissing",
        table: "checklists",
        column: "sync_status",
        definition: "TEXT NOT NULL DEFAULT 'pending'",
      },
      {
        type: "addColumnIfMissing",
        table: "checklists",
        column: "sync_error",
        definition: "TEXT",
      },
      {
        type: "addColumnIfMissing",
        table: "checklist_answers",
        column: "sync_status",
        definition: "TEXT NOT NULL DEFAULT 'pending'",
      },
      {
        type: "addColumnIfMissing",
        table: "checklist_answers",
        column: "sync_error",
        definition: "TEXT",
      },
      `UPDATE checklists
         SET sync_status = CASE WHEN pending_sync = 0 THEN 'synced' ELSE 'pending' END
       WHERE sync_status IS NULL OR TRIM(sync_status) = '';`,
      `UPDATE checklist_answers
         SET sync_status = CASE WHEN pending_sync = 0 THEN 'synced' ELSE 'pending' END
       WHERE sync_status IS NULL OR TRIM(sync_status) = '';`,
      "CREATE INDEX IF NOT EXISTS idx_checklists_sync_status ON checklists(sync_status, created_at);",
      "CREATE INDEX IF NOT EXISTS idx_checklist_answers_sync_status ON checklist_answers(sync_status, checklist_id, created_at);",
    ],
  },
  {
    version: 3,
    statements: [
      `CREATE TABLE IF NOT EXISTS sync_queue (
        id TEXT PRIMARY KEY NOT NULL,
        payload TEXT NOT NULL,
        endpoint TEXT NOT NULL,
        method TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending', 'failed')),
        created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
        updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
        idempotency_key TEXT,
        attempts INTEGER NOT NULL DEFAULT 0,
        last_error TEXT
      );`,
      "CREATE INDEX IF NOT EXISTS idx_sync_queue_status_created_at ON sync_queue(status, created_at);",
      "CREATE INDEX IF NOT EXISTS idx_sync_queue_endpoint_method ON sync_queue(endpoint, method);",
      "CREATE INDEX IF NOT EXISTS idx_sync_queue_idempotency_key ON sync_queue(idempotency_key);",
    ],
  },
];

let databasePromise = null;

const runStatement = (db, statement) => {
  if (typeof db?.execAsync === "function") {
    return db.execAsync(statement);
  }
  if (typeof db?.runAsync === "function") {
    return db.runAsync(statement);
  }
  if (typeof db?.transaction === "function") {
    return new Promise((resolve, reject) => {
      db.transaction(
        (tx) => {
          tx.executeSql(
            statement,
            [],
            () => resolve(),
            (_, err) => {
              reject(err);
              return false;
            }
          );
        },
        reject
      );
    });
  }
  return Promise.reject(new Error("SQLite database does not support exec/run/transaction"));
};

const assertSqlIdentifier = (value) => {
  if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(String(value || ""))) {
    throw new Error(`Invalid SQLite identifier: ${value}`);
  }
};

const readRows = (db, statement) => {
  if (typeof db?.getAllAsync === "function") {
    return db.getAllAsync(statement);
  }
  if (typeof db?.transaction === "function") {
    return new Promise((resolve, reject) => {
      db.transaction(
        (tx) => {
          tx.executeSql(
            statement,
            [],
            (_, result) => {
              const rows = [];
              const length = result?.rows?.length || 0;
              for (let index = 0; index < length; index += 1) {
                rows.push(result.rows.item(index));
              }
              resolve(rows);
            },
            (_, error) => {
              reject(error);
              return false;
            }
          );
        },
        reject
      );
    });
  }
  return null;
};

const getTableColumnNames = async (db, table) => {
  assertSqlIdentifier(table);
  const rows = await readRows(db, `PRAGMA table_info(${table});`);
  if (!Array.isArray(rows)) {
    return null;
  }
  return new Set(rows.map((row) => row?.name).filter(Boolean));
};

const isDuplicateColumnError = (error) => {
  const message = String(error?.message || error || "").toLowerCase();
  return message.includes("duplicate column name");
};

const addColumnIfMissing = async (db, { table, column, definition }) => {
  assertSqlIdentifier(table);
  assertSqlIdentifier(column);

  const columns = await getTableColumnNames(db, table);
  if (columns?.has(column)) {
    return;
  }

  try {
    await runStatement(db, `ALTER TABLE ${table} ADD COLUMN ${column} ${definition};`);
  } catch (error) {
    if (isDuplicateColumnError(error)) {
      return;
    }
    throw error;
  }
};

const runMigrationStep = (db, step) => {
  if (typeof step === "string") {
    return runStatement(db, step);
  }
  if (step?.type === "addColumnIfMissing") {
    return addColumnIfMissing(db, step);
  }
  return Promise.reject(new Error("Unsupported SQLite migration step"));
};

const getUserVersion = async (db) => {
  if (typeof db?.getFirstAsync === "function") {
    const row = await db.getFirstAsync("PRAGMA user_version;");
    return row?.user_version || 0;
  }
  if (typeof db?.transaction === "function") {
    return new Promise((resolve, reject) => {
      db.transaction(
        (tx) => {
          tx.executeSql(
            "PRAGMA user_version;",
            [],
            (_, result) => {
              try {
                const row = result?.rows?.item?.(0) || result?.rows?.[0] || {};
                resolve(row.user_version || 0);
              } catch (error) {
                resolve(0);
              }
            },
            (_, error) => {
              reject(error);
              return false;
            }
          );
        },
        reject
      );
    });
  }
  return 0;
};

const runMigrations = async (db) => {
  const currentVersion = await getUserVersion(db);

  for (const migration of MIGRATIONS) {
    if (migration.version <= currentVersion) continue;

    for (const statement of migration.statements) {
      // eslint-disable-next-line no-await-in-loop
      await runMigrationStep(db, statement);
    }

    // eslint-disable-next-line no-await-in-loop
    await runStatement(db, `PRAGMA user_version = ${migration.version};`);
  }
};

export const getDatabase = async () => {
  if (!databasePromise) {
    databasePromise = (async () => {
      if (typeof SQLite.openDatabaseAsync === "function") {
        return SQLite.openDatabaseAsync(DB_NAME);
      }
      if (typeof SQLite.openDatabaseSync === "function") {
        return SQLite.openDatabaseSync(DB_NAME);
      }
      if (typeof SQLite.openDatabase === "function") {
        return SQLite.openDatabase(DB_NAME);
      }
      throw new Error("SQLite.openDatabase is not available");
    })();
  }
  const db = await databasePromise;
  await runMigrations(db);
  return db;
};

export const nowIso = () => new Date().toISOString();

export default {
  getDatabase,
  nowIso,
};
