import {
  LOGS_STORAGE_KEY,
  TASKS_STORAGE_KEY,
  isValidTaskId,
  migrateTaskState,
  readStoredArray,
} from "./taskState.js";

export const BACKUP_SCHEMA_VERSION = 1;
export const GOALS_STORAGE_KEY = "planner_goals";

function isPlainObject(value) {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function isValidDateString(value) {
  return typeof value === "string" && value.length > 0;
}

function validateTasks(tasks) {
  if (!Array.isArray(tasks)) return false;
  return tasks.every((task) => {
    if (!isPlainObject(task)) return false;
    if (typeof task.subject !== "string") return false;
    if (
      typeof task.minutes !== "number" ||
      !Number.isFinite(task.minutes) ||
      task.minutes < 0
    ) return false;
    if (!isValidDateString(task.date)) return false;
    return task.id === undefined || isValidTaskId(task.id);
  });
}

function validateLogs(logs) {
  if (!Array.isArray(logs)) return false;
  return logs.every((log) => {
    if (!isPlainObject(log)) return false;
    if (typeof log.subject !== "string") return false;
    if (
      typeof log.minutes !== "number" ||
      !Number.isFinite(log.minutes) ||
      log.minutes < 0
    ) return false;
    if (log.date !== undefined && !isValidDateString(log.date)) return false;
    if (log.scheduledDate !== undefined && !isValidDateString(log.scheduledDate)) return false;
    return log.taskId === undefined || isValidTaskId(log.taskId);
  });
}

function validateGoals(goals) {
  if (!Array.isArray(goals)) return false;
  return goals.every((goal) => {
    if (!isPlainObject(goal)) return false;
    if (typeof goal.title !== "string") return false;
    if (!isValidDateString(goal.targetDate)) return false;
    if (typeof goal.isCompleted !== "boolean") return false;
    return goal.id === undefined || (typeof goal.id === "string" || typeof goal.id === "number");
  });
}

export function parseAndValidateBackup(text) {
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error("The selected file is not valid JSON.");
  }

  if (!isPlainObject(parsed)) {
    throw new Error("Malformed backup file.");
  }
  if (parsed.schemaVersion !== BACKUP_SCHEMA_VERSION) {
    throw new Error("Unsupported backup schema version.");
  }
  if (!isPlainObject(parsed.data)) {
    throw new Error("Malformed backup file: missing data.");
  }

  const { tasks, goals, logs } = parsed.data;
  if (!validateTasks(tasks) || !validateGoals(goals) || !validateLogs(logs)) {
    throw new Error("The backup file contains invalid tasks, goals, or productivity logs.");
  }

  return {
    schemaVersion: BACKUP_SCHEMA_VERSION,
    data: {
      tasks,
      goals,
      logs,
    },
  };
}

export function createBackup(storage = typeof window !== "undefined" ? window.localStorage : undefined) {
  const rawTasks = readStoredArray(storage, TASKS_STORAGE_KEY);
  const rawLogs = readStoredArray(storage, LOGS_STORAGE_KEY);
  const migrated = migrateTaskState(rawTasks, rawLogs);

  let goals = [];
  try {
    const raw = storage?.getItem(GOALS_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) goals = parsed;
    }
  } catch {
    goals = [];
  }

  return {
    schemaVersion: BACKUP_SCHEMA_VERSION,
    exportedAt: new Date().toISOString(),
    data: {
      tasks: migrated.tasks,
      goals,
      logs: migrated.logs,
    },
  };
}

export function applyBackup(storage, backup) {
  if (!storage || typeof storage.setItem !== "function") {
    throw new Error("Local storage is unavailable.");
  }

  const entries = [
    [TASKS_STORAGE_KEY, backup.data.tasks],
    [LOGS_STORAGE_KEY, backup.data.logs],
    [GOALS_STORAGE_KEY, backup.data.goals],
  ];
  const original = entries.map(([key]) => {
    try {
      return { key, exists: true, value: storage.getItem(key) };
    } catch {
      return { key, exists: false, value: null };
    }
  });

  try {
    entries.forEach(([key, value]) => {
      storage.setItem(key, JSON.stringify(value));
    });
  } catch {
    original.forEach(({ key, exists, value }) => {
      try {
        if (exists && value !== null) storage.setItem(key, value);
        else if (typeof storage.removeItem === "function") storage.removeItem(key);
      } catch {
        // Best-effort rollback for storage implementations that also fail writes.
      }
    });
    throw new Error("Import failed. Existing data was preserved.");
  }

  return backup.data;
}

export function downloadBackup(storage = typeof window !== "undefined" ? window.localStorage : undefined) {
  const backup = createBackup(storage);
  const blob = new Blob([JSON.stringify(backup, null, 2)], {
    type: "application/json",
  });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  const date = new Date().toISOString().slice(0, 10);
  link.href = url;
  link.download = `study-sphere-backup-${date}.json`;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

export async function importBackupFile(file, storage, replaceState) {
  try{
    if (!file) return false;
    const text = await file.text();
    const backup = parseAndValidateBackup(text);

    const confirmed = window.confirm(
      "Replace all existing tasks, goals, and productivity logs with this backup?"
    );
    if (!confirmed) return false;

    const imported = applyBackup(storage, backup);
    replaceState(imported.tasks, imported.logs);
    window.dispatchEvent(new Event("study-sphere-data-updated"));
    window.alert("Study data imported successfully");
    return true;
  }catch(error){
    window.alert(error.message || "Failed to import backup");
    return false;
  }
}
