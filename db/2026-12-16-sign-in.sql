-- 登录记录与输错锁定（本平台新增，不属于上游项目）
-- Worker 首次使用时会自动建表，一般不需要手动执行。
CREATE TABLE IF NOT EXISTS login_logs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    account TEXT NOT NULL,
    success INTEGER NOT NULL,
    status INTEGER,
    ip TEXT,
    country TEXT,
    city TEXT,
    user_agent TEXT,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    role TEXT,
    attempt INTEGER,
    region TEXT,
    network TEXT
);

CREATE INDEX IF NOT EXISTS idx_login_logs_created_at ON login_logs(created_at);

CREATE TABLE IF NOT EXISTS sign_in_failures (
    client TEXT PRIMARY KEY,
    failures INTEGER NOT NULL,
    last_at DATETIME NOT NULL
);
