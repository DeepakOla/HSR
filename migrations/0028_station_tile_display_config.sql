-- Additive migration: Admin-configurable closed station tile visibility toggles
-- D1 manages transactions automatically (no BEGIN/COMMIT).

ALTER TABLE platform_settings ADD COLUMN tile_show_price INTEGER NOT NULL DEFAULT 1;
ALTER TABLE platform_settings ADD COLUMN tile_show_vehicle_tag INTEGER NOT NULL DEFAULT 1;
ALTER TABLE platform_settings ADD COLUMN tile_show_licence_code INTEGER NOT NULL DEFAULT 0;
ALTER TABLE platform_settings ADD COLUMN tile_show_landmark INTEGER NOT NULL DEFAULT 0;
