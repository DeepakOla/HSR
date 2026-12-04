-- Marketplace booking capacity modes, lifecycle snapshots, and atomic quota guards.
-- D1 applies migrations transactionally; do not add BEGIN/COMMIT here.

PRAGMA foreign_keys = ON;

ALTER TABLE stations ADD COLUMN booking_capacity_mode TEXT NOT NULL DEFAULT 'PREALLOCATED_HSR_QUOTA'
  CHECK (booking_capacity_mode IN ('PREALLOCATED_HSR_QUOTA', 'LIVE_INVENTORY', 'MANUAL_APPROVAL'));

ALTER TABLE platform_settings ADD COLUMN partner_approval_timeout_minutes INTEGER NOT NULL DEFAULT 0
  CHECK (partner_approval_timeout_minutes BETWEEN 0 AND 10080);

ALTER TABLE station_bookings ADD COLUMN capacity_mode_snapshot TEXT NOT NULL DEFAULT 'PREALLOCATED_HSR_QUOTA'
  CHECK (capacity_mode_snapshot IN ('PREALLOCATED_HSR_QUOTA', 'LIVE_INVENTORY', 'MANUAL_APPROVAL', 'OFFLINE'));
ALTER TABLE station_bookings ADD COLUMN booking_state TEXT NOT NULL DEFAULT 'CAPACITY_HELD'
  CHECK (booking_state IN ('CAPACITY_HELD', 'PARTNER_PENDING', 'PAYMENT_PENDING', 'CONFIRMED', 'CHECKED_IN', 'COMPLETED', 'CANCELLED', 'NO_SHOW', 'EXPIRED'));
ALTER TABLE station_bookings ADD COLUMN partner_commitment_state TEXT NOT NULL DEFAULT 'PREALLOCATED'
  CHECK (partner_commitment_state IN ('PREALLOCATED', 'LIVE_INVENTORY', 'MANUAL_PENDING', 'MANUAL_ACCEPTED', 'MANUAL_DECLINED', 'NOT_REQUIRED'));
ALTER TABLE station_bookings ADD COLUMN payment_state TEXT NOT NULL DEFAULT 'NOT_REQUESTED'
  CHECK (payment_state IN ('NOT_REQUESTED', 'NOT_REQUIRED', 'PENDING', 'VERIFIED', 'FAILED', 'LATE_VERIFIED', 'REFUND_PENDING', 'REFUNDED'));
ALTER TABLE station_bookings ADD COLUMN hold_expires_at TEXT DEFAULT NULL;
ALTER TABLE station_bookings ADD COLUMN uses_hsr_allocation INTEGER NOT NULL DEFAULT 1
  CHECK (uses_hsr_allocation IN (0, 1));
ALTER TABLE station_bookings ADD COLUMN idempotency_key_hash TEXT DEFAULT NULL;
ALTER TABLE station_bookings ADD COLUMN request_fingerprint TEXT DEFAULT NULL;

UPDATE station_bookings
SET capacity_mode_snapshot = CASE
      WHEN intake_channel IN ('DIRECT_STATION_PHONE', 'WALK_IN') THEN 'OFFLINE'
      ELSE COALESCE(
        (SELECT booking_capacity_mode FROM stations WHERE stations.id = station_bookings.station_id),
        'PREALLOCATED_HSR_QUOTA'
      )
    END,
    uses_hsr_allocation = CASE
      WHEN intake_channel IN ('DIRECT_STATION_PHONE', 'WALK_IN') THEN 0
      ELSE 1
    END,
    partner_commitment_state = CASE
      WHEN intake_channel IN ('DIRECT_STATION_PHONE', 'WALK_IN') THEN 'NOT_REQUIRED'
      WHEN partner_status = 'PENDING_PARTNER' THEN 'MANUAL_PENDING'
      WHEN partner_status = 'DECLINED' THEN 'MANUAL_DECLINED'
      ELSE COALESCE(
        (SELECT CASE booking_capacity_mode
          WHEN 'LIVE_INVENTORY' THEN 'LIVE_INVENTORY'
          WHEN 'MANUAL_APPROVAL' THEN 'MANUAL_ACCEPTED'
          ELSE 'PREALLOCATED'
        END FROM stations WHERE stations.id = station_bookings.station_id),
        'PREALLOCATED'
      )
    END,
    payment_state = CASE
      WHEN platform_fee_inr = 0 THEN 'NOT_REQUIRED'
      WHEN status = 'CONFIRMED' THEN 'VERIFIED'
      WHEN status = 'PENDING' AND partner_status = 'PENDING_PARTNER' THEN 'NOT_REQUESTED'
      WHEN status = 'PENDING' THEN 'PENDING'
      WHEN status = 'EXPIRED' THEN 'FAILED'
      ELSE 'NOT_REQUESTED'
    END,
    hold_expires_at = CASE
      WHEN status = 'PENDING'
        AND (intake_channel IS NULL OR intake_channel NOT IN ('DIRECT_STATION_PHONE', 'WALK_IN'))
        AND partner_status = 'PENDING_PARTNER'
        THEN CASE
          WHEN (SELECT partner_approval_timeout_minutes FROM platform_settings WHERE id = 1) > 0
            THEN datetime(created_at, '+' || (SELECT partner_approval_timeout_minutes FROM platform_settings WHERE id = 1) || ' minutes')
          ELSE NULL
        END
      WHEN status = 'PENDING'
        AND (intake_channel IS NULL OR intake_channel NOT IN ('DIRECT_STATION_PHONE', 'WALK_IN'))
        THEN datetime(created_at, '+' || (SELECT pending_slot_expiry_minutes FROM platform_settings WHERE id = 1) || ' minutes')
      ELSE NULL
    END;

INSERT OR IGNORE INTO station_slot_allocations (
  station_id, slot_date, slot_code, booked_vehicles, booked_cylinders
)
SELECT station_id, slot_date, slot_code, COUNT(*), SUM(booked_cylinder_count)
FROM station_bookings
WHERE uses_hsr_allocation = 1
  AND status IN ('PENDING', 'CONFIRMED', 'CHECKED_IN', 'COMPLETED')
GROUP BY station_id, slot_date, slot_code;

UPDATE station_slot_allocations
SET booked_vehicles = COALESCE((
      SELECT COUNT(*) FROM station_bookings sb
      WHERE sb.station_id = station_slot_allocations.station_id
        AND sb.slot_date = station_slot_allocations.slot_date
        AND sb.slot_code = station_slot_allocations.slot_code
        AND sb.uses_hsr_allocation = 1
        AND sb.status IN ('PENDING', 'CONFIRMED', 'CHECKED_IN', 'COMPLETED')
    ), 0),
    booked_cylinders = COALESCE((
      SELECT SUM(sb.booked_cylinder_count) FROM station_bookings sb
      WHERE sb.station_id = station_slot_allocations.station_id
        AND sb.slot_date = station_slot_allocations.slot_date
        AND sb.slot_code = station_slot_allocations.slot_code
        AND sb.uses_hsr_allocation = 1
        AND sb.status IN ('PENDING', 'CONFIRMED', 'CHECKED_IN', 'COMPLETED')
    ), 0),
    updated_at = datetime('now');

UPDATE station_bookings
SET booking_state = CASE
  WHEN status = 'PENDING' AND partner_commitment_state = 'MANUAL_PENDING' THEN 'PARTNER_PENDING'
  WHEN status = 'PENDING' AND payment_state = 'PENDING' THEN 'PAYMENT_PENDING'
  WHEN status = 'PENDING' THEN 'CAPACITY_HELD'
  WHEN status = 'CONFIRMED' THEN 'CONFIRMED'
  WHEN status = 'CHECKED_IN' THEN 'CHECKED_IN'
  WHEN status = 'COMPLETED' THEN 'COMPLETED'
  WHEN status = 'CANCELLED' THEN 'CANCELLED'
  WHEN status = 'NO_SHOW' THEN 'NO_SHOW'
  ELSE 'EXPIRED'
END;

CREATE TABLE station_booking_events (
  id TEXT PRIMARY KEY DEFAULT (lower(hex(randomblob(16)))),
  booking_id TEXT NOT NULL REFERENCES station_bookings(id) ON DELETE CASCADE,
  event_type TEXT NOT NULL,
  actor_type TEXT NOT NULL CHECK (actor_type IN ('CUSTOMER', 'PARTNER', 'STAFF', 'SYSTEM', 'MIGRATION')),
  actor_id TEXT NOT NULL,
  event_payload_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
);

CREATE INDEX idx_station_booking_events_booking
  ON station_booking_events(booking_id, created_at);
CREATE INDEX idx_station_booking_expiry
  ON station_bookings(status, hold_expires_at)
  WHERE status = 'PENDING';
CREATE UNIQUE INDEX idx_station_booking_idempotency_active
  ON station_bookings(idempotency_key_hash)
  WHERE idempotency_key_hash IS NOT NULL
    AND status IN ('PENDING', 'CONFIRMED', 'CHECKED_IN');

INSERT INTO station_booking_events (booking_id, event_type, actor_type, actor_id, event_payload_json)
SELECT id, 'MIGRATION_BASELINE', 'MIGRATION', '0024',
       '{"status":"' || status || '","partnerStatus":"' || partner_status || '"}'
FROM station_bookings;

-- A reserved HSR slot is the partner's pre-agreed allocation, not all station capacity.
-- This guard keeps vehicle and cylinder limits independent and applies only to HSR bookings.
CREATE TRIGGER station_booking_capacity_insert_guard
BEFORE INSERT ON station_bookings
FOR EACH ROW
WHEN NEW.uses_hsr_allocation = 1
  AND NEW.status IN ('PENDING', 'CONFIRMED', 'CHECKED_IN', 'COMPLETED')
BEGIN
  SELECT RAISE(ABORT, 'SLOT_CAPACITY_EXCEEDED')
  WHERE NOT EXISTS (
    SELECT 1
    FROM stations s
    JOIN station_weekday_quotas q
      ON q.station_id = s.id
     AND q.day_of_week = CAST(strftime('%w', NEW.slot_date) AS INTEGER)
     AND q.slot_code = NEW.slot_code
     AND q.is_enabled = 1
    WHERE s.id = NEW.station_id
      AND s.onboarding_status = 'PARTNER_ACTIVE'
      AND s.booking_consent = 'BOOKING_ENABLED'
      AND s.peso_license_no IS NOT NULL
      AND s.peso_valid_until >= date('now', '+330 minutes')
      AND s.booking_capacity_mode = NEW.capacity_mode_snapshot
      AND NEW.slot_date >= date('now', '+330 minutes')
      AND NOT EXISTS (
        SELECT 1 FROM station_date_overrides ov
        WHERE ov.station_id = NEW.station_id
          AND ov.slot_date = NEW.slot_date
          AND ov.slot_code IN ('__ALL__', NEW.slot_code)
          AND ov.is_closed = 1
      )
      AND COALESCE((
        SELECT a.booked_vehicles FROM station_slot_allocations a
        WHERE a.station_id = NEW.station_id AND a.slot_date = NEW.slot_date AND a.slot_code = NEW.slot_code
      ), 0) + 1 <= COALESCE(
        (SELECT ov.override_max_vehicles FROM station_date_overrides ov
         WHERE ov.station_id = NEW.station_id AND ov.slot_date = NEW.slot_date AND ov.slot_code = NEW.slot_code),
        (SELECT ov.override_max_vehicles FROM station_date_overrides ov
         WHERE ov.station_id = NEW.station_id AND ov.slot_date = NEW.slot_date AND ov.slot_code = '__ALL__'),
        q.max_vehicles
      )
      AND COALESCE((
        SELECT a.booked_cylinders FROM station_slot_allocations a
        WHERE a.station_id = NEW.station_id AND a.slot_date = NEW.slot_date AND a.slot_code = NEW.slot_code
      ), 0) + NEW.booked_cylinder_count <= COALESCE(
        (SELECT ov.override_max_cylinders FROM station_date_overrides ov
         WHERE ov.station_id = NEW.station_id AND ov.slot_date = NEW.slot_date AND ov.slot_code = NEW.slot_code),
        (SELECT ov.override_max_cylinders FROM station_date_overrides ov
         WHERE ov.station_id = NEW.station_id AND ov.slot_date = NEW.slot_date AND ov.slot_code = '__ALL__'),
        q.max_cylinders
      )
  );
END;

CREATE TRIGGER station_booking_daily_capacity_insert_guard
BEFORE INSERT ON station_bookings
FOR EACH ROW
WHEN NEW.status IN ('PENDING', 'CONFIRMED', 'CHECKED_IN', 'COMPLETED')
BEGIN
  SELECT RAISE(ABORT, 'DAILY_CAPACITY_EXCEEDED')
  WHERE EXISTS (
    SELECT 1 FROM stations s
    WHERE s.id = NEW.station_id
      AND s.daily_peso_cap_confirmed = 1
      AND COALESCE((
       SELECT SUM(sb.booked_cylinder_count) FROM station_bookings sb
       WHERE sb.station_id = NEW.station_id
         AND sb.slot_date = NEW.slot_date
         AND sb.status IN ('PENDING', 'CONFIRMED', 'CHECKED_IN', 'COMPLETED')
      ), 0) + NEW.booked_cylinder_count > s.daily_peso_cap_cylinders
  );
END;

CREATE TRIGGER station_booking_capacity_insert_allocate
AFTER INSERT ON station_bookings
FOR EACH ROW
WHEN NEW.uses_hsr_allocation = 1
  AND NEW.status IN ('PENDING', 'CONFIRMED', 'CHECKED_IN', 'COMPLETED')
BEGIN
  INSERT INTO station_slot_allocations (
    station_id, slot_date, slot_code, booked_vehicles, booked_cylinders
  ) VALUES (
    NEW.station_id, NEW.slot_date, NEW.slot_code, 1, NEW.booked_cylinder_count
  )
  ON CONFLICT(station_id, slot_date, slot_code) DO UPDATE SET
    booked_vehicles = booked_vehicles + 1,
    booked_cylinders = booked_cylinders + NEW.booked_cylinder_count,
    updated_at = datetime('now');
END;

CREATE TRIGGER station_booking_capacity_reactivate_guard
BEFORE UPDATE OF status ON station_bookings
FOR EACH ROW
WHEN OLD.uses_hsr_allocation = 1
  AND OLD.status IN ('CANCELLED', 'EXPIRED')
  AND NEW.status IN ('PENDING', 'CONFIRMED', 'CHECKED_IN', 'COMPLETED')
BEGIN
  SELECT RAISE(ABORT, 'SLOT_CAPACITY_EXCEEDED')
  WHERE NOT EXISTS (
    SELECT 1
    FROM stations s
    JOIN station_weekday_quotas q
      ON q.station_id = s.id
     AND q.day_of_week = CAST(strftime('%w', NEW.slot_date) AS INTEGER)
     AND q.slot_code = NEW.slot_code
     AND q.is_enabled = 1
    WHERE s.id = NEW.station_id
      AND s.onboarding_status = 'PARTNER_ACTIVE'
      AND s.booking_consent = 'BOOKING_ENABLED'
      AND s.peso_license_no IS NOT NULL
      AND s.peso_valid_until >= date('now', '+330 minutes')
      AND s.booking_capacity_mode = NEW.capacity_mode_snapshot
      AND NEW.slot_date >= date('now', '+330 minutes')
      AND NOT EXISTS (
        SELECT 1 FROM station_date_overrides ov
        WHERE ov.station_id = NEW.station_id
          AND ov.slot_date = NEW.slot_date
          AND ov.slot_code IN ('__ALL__', NEW.slot_code)
          AND ov.is_closed = 1
      )
      AND COALESCE((
        SELECT a.booked_vehicles FROM station_slot_allocations a
        WHERE a.station_id = NEW.station_id AND a.slot_date = NEW.slot_date AND a.slot_code = NEW.slot_code
      ), 0) + 1 <= COALESCE(
        (SELECT ov.override_max_vehicles FROM station_date_overrides ov
         WHERE ov.station_id = NEW.station_id AND ov.slot_date = NEW.slot_date AND ov.slot_code = NEW.slot_code),
        (SELECT ov.override_max_vehicles FROM station_date_overrides ov
         WHERE ov.station_id = NEW.station_id AND ov.slot_date = NEW.slot_date AND ov.slot_code = '__ALL__'),
        q.max_vehicles
      )
      AND COALESCE((
        SELECT a.booked_cylinders FROM station_slot_allocations a
        WHERE a.station_id = NEW.station_id AND a.slot_date = NEW.slot_date AND a.slot_code = NEW.slot_code
      ), 0) + NEW.booked_cylinder_count <= COALESCE(
        (SELECT ov.override_max_cylinders FROM station_date_overrides ov
         WHERE ov.station_id = NEW.station_id AND ov.slot_date = NEW.slot_date AND ov.slot_code = NEW.slot_code),
        (SELECT ov.override_max_cylinders FROM station_date_overrides ov
         WHERE ov.station_id = NEW.station_id AND ov.slot_date = NEW.slot_date AND ov.slot_code = '__ALL__'),
        q.max_cylinders
      )
  );
END;

CREATE TRIGGER station_booking_daily_capacity_reactivate_guard
BEFORE UPDATE OF status ON station_bookings
FOR EACH ROW
WHEN OLD.status IN ('CANCELLED', 'EXPIRED')
  AND NEW.status IN ('PENDING', 'CONFIRMED', 'CHECKED_IN', 'COMPLETED')
BEGIN
  SELECT RAISE(ABORT, 'DAILY_CAPACITY_EXCEEDED')
  WHERE EXISTS (
    SELECT 1 FROM stations s
    WHERE s.id = NEW.station_id
      AND s.daily_peso_cap_confirmed = 1
      AND COALESCE((
       SELECT SUM(sb.booked_cylinder_count) FROM station_bookings sb
       WHERE sb.station_id = NEW.station_id
         AND sb.slot_date = NEW.slot_date
         AND sb.status IN ('PENDING', 'CONFIRMED', 'CHECKED_IN', 'COMPLETED')
      ), 0) + NEW.booked_cylinder_count > s.daily_peso_cap_cylinders
  );
END;

CREATE TRIGGER station_booking_capacity_reactivate_allocate
AFTER UPDATE OF status ON station_bookings
FOR EACH ROW
WHEN OLD.uses_hsr_allocation = 1
  AND OLD.status IN ('CANCELLED', 'EXPIRED')
  AND NEW.status IN ('PENDING', 'CONFIRMED', 'CHECKED_IN', 'COMPLETED')
BEGIN
  INSERT INTO station_slot_allocations (
    station_id, slot_date, slot_code, booked_vehicles, booked_cylinders
  ) VALUES (
    NEW.station_id, NEW.slot_date, NEW.slot_code, 1, NEW.booked_cylinder_count
  )
  ON CONFLICT(station_id, slot_date, slot_code) DO UPDATE SET
    booked_vehicles = booked_vehicles + 1,
    booked_cylinders = booked_cylinders + NEW.booked_cylinder_count,
    updated_at = datetime('now');
END;

CREATE TRIGGER station_booking_capacity_release
AFTER UPDATE OF status ON station_bookings
FOR EACH ROW
WHEN OLD.uses_hsr_allocation = 1
  AND OLD.status IN ('PENDING', 'CONFIRMED', 'CHECKED_IN')
  AND NEW.status IN ('CANCELLED', 'EXPIRED')
BEGIN
  UPDATE station_slot_allocations
  SET booked_vehicles = MAX(0, booked_vehicles - 1),
      booked_cylinders = MAX(0, booked_cylinders - OLD.booked_cylinder_count),
      updated_at = datetime('now')
  WHERE station_id = OLD.station_id
    AND slot_date = OLD.slot_date
    AND slot_code = OLD.slot_code;
END;

CREATE TRIGGER station_booking_payment_requires_commitment
BEFORE INSERT ON station_bookings
FOR EACH ROW
WHEN NEW.payment_state IN ('PENDING', 'VERIFIED', 'LATE_VERIFIED')
  AND NEW.partner_commitment_state IN ('MANUAL_PENDING', 'MANUAL_DECLINED')
BEGIN
  SELECT RAISE(ABORT, 'PARTNER_ACCEPTANCE_REQUIRED');
END;

CREATE TRIGGER station_booking_payment_update_requires_commitment
BEFORE UPDATE OF payment_state, partner_commitment_state ON station_bookings
FOR EACH ROW
WHEN NEW.payment_state IN ('PENDING', 'VERIFIED', 'LATE_VERIFIED')
  AND NEW.partner_commitment_state IN ('MANUAL_PENDING', 'MANUAL_DECLINED')
BEGIN
  SELECT RAISE(ABORT, 'PARTNER_ACCEPTANCE_REQUIRED');
END;

CREATE TRIGGER station_booking_confirm_requires_payment_and_commitment_insert
BEFORE INSERT ON station_bookings
FOR EACH ROW
WHEN NEW.status = 'CONFIRMED'
  AND (
    NEW.partner_commitment_state IN ('MANUAL_PENDING', 'MANUAL_DECLINED')
    OR (NEW.platform_fee_inr > 0 AND NEW.payment_state != 'VERIFIED')
  )
BEGIN
  SELECT RAISE(ABORT, 'BOOKING_CONFIRMATION_NOT_AUTHORIZED');
END;

CREATE TRIGGER station_booking_confirm_requires_payment_and_commitment_update
BEFORE UPDATE OF status, payment_state, partner_commitment_state ON station_bookings
FOR EACH ROW
WHEN NEW.status = 'CONFIRMED'
  AND (
    NEW.partner_commitment_state IN ('MANUAL_PENDING', 'MANUAL_DECLINED')
    OR (NEW.platform_fee_inr > 0 AND NEW.payment_state != 'VERIFIED')
  )
BEGIN
  SELECT RAISE(ABORT, 'BOOKING_CONFIRMATION_NOT_AUTHORIZED');
END;

CREATE TRIGGER station_booking_status_transition_guard
BEFORE UPDATE OF status ON station_bookings
FOR EACH ROW
WHEN OLD.status != NEW.status
  AND NOT (
    (OLD.status = 'PENDING' AND NEW.status IN ('CONFIRMED', 'CANCELLED', 'EXPIRED'))
    OR (OLD.status = 'CONFIRMED' AND NEW.status IN ('CHECKED_IN', 'COMPLETED', 'CANCELLED', 'NO_SHOW'))
    OR (OLD.status = 'CHECKED_IN' AND NEW.status IN ('COMPLETED', 'CANCELLED', 'NO_SHOW'))
    OR (OLD.status = 'EXPIRED' AND NEW.status = 'CONFIRMED')
  )
BEGIN
  SELECT RAISE(ABORT, 'INVALID_BOOKING_TRANSITION');
END;

CREATE TRIGGER station_booking_state_after_insert
AFTER INSERT ON station_bookings
FOR EACH ROW
BEGIN
  UPDATE station_bookings
  SET booking_state = CASE
    WHEN NEW.status = 'PENDING' AND NEW.partner_commitment_state = 'MANUAL_PENDING' THEN 'PARTNER_PENDING'
    WHEN NEW.status = 'PENDING' AND NEW.payment_state = 'PENDING' THEN 'PAYMENT_PENDING'
    WHEN NEW.status = 'PENDING' THEN 'CAPACITY_HELD'
    WHEN NEW.status = 'CONFIRMED' THEN 'CONFIRMED'
    WHEN NEW.status = 'CHECKED_IN' THEN 'CHECKED_IN'
    WHEN NEW.status = 'COMPLETED' THEN 'COMPLETED'
    WHEN NEW.status = 'CANCELLED' THEN 'CANCELLED'
    WHEN NEW.status = 'NO_SHOW' THEN 'NO_SHOW'
    ELSE 'EXPIRED'
  END
  WHERE id = NEW.id;
END;

CREATE TRIGGER station_booking_state_after_update
AFTER UPDATE OF status, partner_commitment_state, payment_state ON station_bookings
FOR EACH ROW
BEGIN
  UPDATE station_bookings
  SET booking_state = CASE
    WHEN NEW.status = 'PENDING' AND NEW.partner_commitment_state = 'MANUAL_PENDING' THEN 'PARTNER_PENDING'
    WHEN NEW.status = 'PENDING' AND NEW.payment_state = 'PENDING' THEN 'PAYMENT_PENDING'
    WHEN NEW.status = 'PENDING' THEN 'CAPACITY_HELD'
    WHEN NEW.status = 'CONFIRMED' THEN 'CONFIRMED'
    WHEN NEW.status = 'CHECKED_IN' THEN 'CHECKED_IN'
    WHEN NEW.status = 'COMPLETED' THEN 'COMPLETED'
    WHEN NEW.status = 'CANCELLED' THEN 'CANCELLED'
    WHEN NEW.status = 'NO_SHOW' THEN 'NO_SHOW'
    ELSE 'EXPIRED'
  END
  WHERE id = NEW.id;
END;

CREATE TRIGGER station_booking_status_audit
AFTER UPDATE OF status ON station_bookings
FOR EACH ROW
WHEN OLD.status != NEW.status
BEGIN
  INSERT INTO station_booking_events (booking_id, event_type, actor_type, actor_id, event_payload_json)
  VALUES (
    NEW.id,
    'STATUS_CHANGED',
    'SYSTEM',
    'database',
    '{"from":"' || OLD.status || '","to":"' || NEW.status || '"}'
  );
END;

CREATE TRIGGER station_booking_workflow_snapshot_immutable
BEFORE UPDATE OF station_id, slot_date, slot_code, booked_cylinder_count,
                 capacity_mode_snapshot, uses_hsr_allocation
ON station_bookings
FOR EACH ROW
WHEN OLD.station_id != NEW.station_id
  OR OLD.slot_date != NEW.slot_date
  OR OLD.slot_code != NEW.slot_code
  OR OLD.booked_cylinder_count != NEW.booked_cylinder_count
  OR OLD.capacity_mode_snapshot != NEW.capacity_mode_snapshot
  OR OLD.uses_hsr_allocation != NEW.uses_hsr_allocation
BEGIN
  SELECT RAISE(ABORT, 'BOOKING_CAPACITY_SNAPSHOT_IMMUTABLE');
END;

CREATE TRIGGER station_booking_created_audit
AFTER INSERT ON station_bookings
FOR EACH ROW
BEGIN
  INSERT INTO station_booking_events (booking_id, event_type, actor_type, actor_id, event_payload_json)
  VALUES (
    NEW.id,
    'BOOKING_CREATED',
    CASE WHEN NEW.booking_source = 'FLEET_DESK' THEN 'STAFF' ELSE 'CUSTOMER' END,
    NEW.booking_source,
    '{"capacityMode":"' || NEW.capacity_mode_snapshot || '","commitment":"' || NEW.partner_commitment_state || '"}'
  );
END;

CREATE TRIGGER station_booking_workflow_audit
AFTER UPDATE OF partner_commitment_state, payment_state ON station_bookings
FOR EACH ROW
WHEN OLD.partner_commitment_state != NEW.partner_commitment_state
  OR OLD.payment_state != NEW.payment_state
BEGIN
  INSERT INTO station_booking_events (booking_id, event_type, actor_type, actor_id, event_payload_json)
  VALUES (
    NEW.id,
    'WORKFLOW_STATE_CHANGED',
    'SYSTEM',
    'database',
    '{"partnerFrom":"' || OLD.partner_commitment_state ||
    '","partnerTo":"' || NEW.partner_commitment_state ||
    '","paymentFrom":"' || OLD.payment_state ||
    '","paymentTo":"' || NEW.payment_state || '"}'
  );
END;
