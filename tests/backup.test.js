import test from "node:test";
import assert from "node:assert/strict";
import {
  applyBackup,
  BACKUP_SCHEMA_VERSION,
  createBackup,
  GOALS_STORAGE_KEY,
  parseAndValidateBackup,
} from "../src/utils/backup.js";
import { LOGS_STORAGE_KEY, TASKS_STORAGE_KEY } from "../src/utils/taskState.js";

function createMemoryStorage(initial = {}) {
  const store = new Map(Object.entries(initial));
  return {
    getItem: (key) => (store.has(key) ? store.get(key) : null),
    setItem: (key, value) => {
      store.set(key, String(value));
    },
    removeItem: (key) => {
      store.delete(key);
    },
  };
}

test("backup export includes schema version, tasks, goals, and productivity logs", () => {
  const storage = createMemoryStorage({
    [TASKS_STORAGE_KEY]: JSON.stringify([
      { id: "task-1", subject: "Math", minutes: 40, date: "2026-12-20" },
    ]),
    [LOGS_STORAGE_KEY]: JSON.stringify([
      { subject: "Math", minutes: 40, date: "2026-12-20" },
    ]),
    [GOALS_STORAGE_KEY]: JSON.stringify([
      { id: "goal-1", title: "Finish chapter", targetDate: "2026-12-31", isCompleted: false },
    ]),
  });

  const backup = createBackup(storage);
  assert.equal(backup.schemaVersion, BACKUP_SCHEMA_VERSION);
  assert.equal(backup.data.tasks.length, 1);
  assert.equal(backup.data.logs.length, 1);
  assert.equal(backup.data.goals.length, 1);
  assert.equal(typeof backup.exportedAt, "string");
});

test("backup parser rejects malformed JSON and unsupported schema versions", () => {
  assert.throws(() => parseAndValidateBackup("{broken"), /valid JSON/);
  assert.throws(
    () =>
      parseAndValidateBackup(
        JSON.stringify({ schemaVersion: 999, data: { tasks: [], goals: [], logs: [] } })
      ),
    /Unsupported/
  );
});

test("backup parser rejects malformed data and validates all imported records", () => {
  assert.throws(
    () =>
      parseAndValidateBackup(
        JSON.stringify({
          schemaVersion: BACKUP_SCHEMA_VERSION,
          data: { tasks: "not-an-array", goals: [], logs: [] },
        })
      ),
    /invalid/
  );

  assert.throws(
    () =>
      parseAndValidateBackup(
        JSON.stringify({
          schemaVersion: BACKUP_SCHEMA_VERSION,
          data: {
            tasks: [{ subject: "Math", minutes: -1, date: "2026-12-20" }],
            goals: [],
            logs: [],
          },
        })
      ),
    /invalid/
  );

  assert.throws(
    () =>
      parseAndValidateBackup(
        JSON.stringify({
          schemaVersion: BACKUP_SCHEMA_VERSION,
          data: {
            tasks: [],
            goals: [{ title: "Goal", targetDate: "", isCompleted: false }],
            logs: [],
          },
        })
      ),
    /invalid/
  );
});

test("valid backup replaces all three storage areas atomically", () => {
  const storage = createMemoryStorage({
    [TASKS_STORAGE_KEY]: JSON.stringify([{ id: "old", subject: "Old", minutes: 10, date: "2026-12-01" }]),
    [LOGS_STORAGE_KEY]: JSON.stringify([{ subject: "Old", minutes: 10, date: "2026-12-01" }]),
    [GOALS_STORAGE_KEY]: JSON.stringify([{ id: "old", title: "Old", targetDate: "2026-12-01", isCompleted: false }]),
  });
  const backup = parseAndValidateBackup(
    JSON.stringify({
      schemaVersion: BACKUP_SCHEMA_VERSION,
      data: {
        tasks: [{ id: "new", subject: "New", minutes: 25, date: "2026-12-20" }],
        goals: [{ id: "new", title: "New", targetDate: "2026-12-31", isCompleted: true }],
        logs: [{ subject: "New", minutes: 25, date: "2026-12-20" }],
      },
    })
  );

  applyBackup(storage, backup);
  assert.deepEqual(JSON.parse(storage.getItem(TASKS_STORAGE_KEY)), backup.data.tasks);
  assert.deepEqual(JSON.parse(storage.getItem(LOGS_STORAGE_KEY)), backup.data.logs);
  assert.deepEqual(JSON.parse(storage.getItem(GOALS_STORAGE_KEY)), backup.data.goals);
});

test("failed storage writes roll back existing backup data", () => {
  const storage = createMemoryStorage({
    [TASKS_STORAGE_KEY]: JSON.stringify([{ id: "old", subject: "Old", minutes: 10, date: "2026-12-01" }]),
    [LOGS_STORAGE_KEY]: JSON.stringify([{ subject: "Old", minutes: 10, date: "2026-12-01" }]),
    [GOALS_STORAGE_KEY]: JSON.stringify([{ id: "old", title: "Old", targetDate: "2026-12-01", isCompleted: false }]),
  });
  const originalTasks = storage.getItem(TASKS_STORAGE_KEY);
  const originalLogs = storage.getItem(LOGS_STORAGE_KEY);
  const originalGoals = storage.getItem(GOALS_STORAGE_KEY);

  const backup = {
    schemaVersion: BACKUP_SCHEMA_VERSION,
    data: {
      tasks: [{ id: "new", subject: "New", minutes: 25, date: "2026-12-20" }],
      logs: [{ subject: "New", minutes: 25, date: "2026-12-20" }],
      goals: [{ id: "new", title: "New", targetDate: "2026-12-31", isCompleted: true }],
    },
  };

  const realSetItem = storage.setItem;
  let writes = 0;
  storage.setItem = (key, value) => {
    writes += 1;
    if (writes === 2) throw new Error("quota");
    realSetItem(key, value);
  };

  assert.throws(() => applyBackup(storage, backup), /preserved/);
  assert.equal(storage.getItem(TASKS_STORAGE_KEY), originalTasks);
  assert.equal(storage.getItem(LOGS_STORAGE_KEY), originalLogs);
  assert.equal(storage.getItem(GOALS_STORAGE_KEY), originalGoals);
});
