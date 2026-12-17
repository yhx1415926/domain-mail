-- 回收站（本平台新增，不属于上游项目）
-- 被删除的邮件整行移到这里（保留 raw / raw_blob / raw_chunk_key 等存储列），可恢复或彻底删除。
CREATE TABLE IF NOT EXISTS trash_mails (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    mail_id INTEGER,
    message_id TEXT,
    source TEXT,
    address TEXT,
    raw TEXT,
    raw_blob BLOB,
    raw_chunk_key TEXT,
    metadata TEXT,
    is_unread INTEGER,
    created_at DATETIME,
    deleted_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    deleted_by TEXT
);

CREATE INDEX IF NOT EXISTS idx_trash_mails_deleted_at ON trash_mails(deleted_at);
CREATE INDEX IF NOT EXISTS idx_trash_mails_address ON trash_mails(address);
