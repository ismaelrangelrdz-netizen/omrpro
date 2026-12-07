CREATE TABLE IF NOT EXISTS rooms (
  room_code TEXT PRIMARY KEY,
  password_hash TEXT NOT NULL,
  account_expires_at INTEGER NOT NULL,
  reauth_minutes INTEGER NOT NULL DEFAULT 10080,
  is_active INTEGER NOT NULL DEFAULT 1,
  exams_json TEXT NOT NULL DEFAULT '[]',
  students_json TEXT NOT NULL DEFAULT '[]',
  results_json TEXT NOT NULL DEFAULT '[]',
  deleted_json TEXT NOT NULL DEFAULT '{"exams":{},"students":{},"results":{}}',
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS audit_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  room_code TEXT NOT NULL,
  actor TEXT NOT NULL,
  action TEXT NOT NULL,
  details TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_audit_room ON audit_logs(room_code, created_at DESC);
