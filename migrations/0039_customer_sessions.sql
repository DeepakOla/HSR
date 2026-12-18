-- Reuse auth_sessions (0008). No legacy bearer token is enrolled automatically.
CREATE INDEX IF NOT EXISTS idx_customer_session_expiry ON auth_sessions(expires_at)
  WHERE actor_type='CUSTOMER';
CREATE INDEX IF NOT EXISTS idx_customer_session_party ON auth_sessions(party_id)
  WHERE actor_type='CUSTOMER';

-- Enforce licensing even for imports and future alternate write paths.
CREATE TRIGGER IF NOT EXISTS hsr_primary_private_insert BEFORE INSERT ON stations
WHEN NEW.id='hsr-primary' AND (NEW.onboarding_status IS NOT 'DRAFT' OR NEW.booking_consent IS NOT 'LISTED_ONLY')
BEGIN
  SELECT RAISE(ABORT, 'HSR_PRIMARY_NOT_LICENSED');
END;
CREATE TRIGGER IF NOT EXISTS hsr_primary_private_update BEFORE UPDATE ON stations
WHEN (OLD.id='hsr-primary' OR NEW.id='hsr-primary') AND
     (NEW.id IS NOT OLD.id OR NEW.onboarding_status IS NOT 'DRAFT' OR NEW.booking_consent IS NOT 'LISTED_ONLY')
BEGIN
  SELECT RAISE(ABORT, 'HSR_PRIMARY_NOT_LICENSED');
END;
