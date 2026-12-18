-- Extend the 0016 advance policy only to the two newly eligible standard tiers.
-- No changes to prior bookings, station quotas, custom prices or disabled tiers.
UPDATE vehicle_categories
SET advance_paise = (SELECT flat_advance_paise FROM business_settings WHERE id=1),
    updated_at = datetime('now')
WHERE ((code='CYL_07' AND cylinder_count=7) OR (code='CYL_08' AND cylinder_count=8))
  AND is_active=1 AND advance_paise IS NULL
  AND EXISTS (SELECT 1 FROM business_settings WHERE id=1 AND flat_advance_paise IS NOT NULL);
