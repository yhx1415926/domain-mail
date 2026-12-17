-- 回收站：大邮件的分块（本平台新增，不属于上游项目）
-- raw_mail_chunks 会随 raw_mails 级联删除，所以移入回收站时分块要单独保存。
-- Worker 首次使用回收站时会自动建表，一般不需要手动执行。
CREATE TABLE IF NOT EXISTS trash_mail_chunks (
    chunk_key TEXT NOT NULL,
    seq INTEGER NOT NULL,
    data BLOB NOT NULL,
    PRIMARY KEY (chunk_key, seq)
);
