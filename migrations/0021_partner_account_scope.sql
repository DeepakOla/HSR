ALTER TABLE staff_users ADD COLUMN account_scope TEXT NOT NULL DEFAULT 'INTERNAL'
  CHECK (account_scope IN ('INTERNAL', 'PARTNER'));
