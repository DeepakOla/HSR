-- Additive C-06 staff session revocation token version
ALTER TABLE staff_users ADD COLUMN token_version INTEGER NOT NULL DEFAULT 1;
