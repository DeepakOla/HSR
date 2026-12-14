-- Preserve direct contact details and historical booking snapshots.
UPDATE stations SET district = 'Rewari', updated_at = datetime('now')
WHERE lower(trim(district)) IN ('gurugram','gurgaon')
  AND (id IN ('axn-motors-garhi-alawalpur-dharuhera', 'sugam-technical-services-llp-rewari-pataudi', 'ganika-service-station-qutubpur-mola-rewari')
       OR city_or_hub LIKE '%Rewari%' OR pincode IN ('123401','123106'));

UPDATE stations
SET onboarding_status = 'PARTNER_ACTIVE', booking_consent = 'BOOKING_ENABLED',
    partner_booking_mode = 'QUOTA_SLOTS', booking_capacity_mode = 'PREALLOCATED_HSR_QUOTA',
    default_car_platform_fee_inr = 0, default_truck_platform_fee_per_cyl_inr = 0,
    default_truck_flat_platform_fee_inr = 0,
    supports_cars = 1, supports_heavy_trucks_buses = 1,
    pricing_display_mode = 'FIXED', price_visibility = 'CONFIRMED', price_display_mode = 'ROUNDED_100',
    car_base_inr = 2500, car_gst_mode = 'EXCL_GST', car_exact_total_inr = 2950,
    truck_base_inr = 2500, truck_gst_mode = 'EXCL_GST', truck_exact_total_inr = 2950,
    bus_base_inr = 2500, bus_gst_mode = 'EXCL_GST', bus_exact_total_inr = 2950,
    car_station_tariff_inr = 2950, truck_station_tariff_per_cyl_inr = 2950,
    car_price_inr_min = 2950, car_price_inr_max = 2950, commercial_price_note = NULL,
    updated_at = datetime('now')
WHERE id = 'axn-motors-garhi-alawalpur-dharuhera';

UPDATE stations
SET supports_cars = 1, supports_heavy_trucks_buses = 1,
    pricing_display_mode = 'FIXED', price_visibility = 'CONFIRMED', price_display_mode = 'ROUNDED_100',
    car_base_inr = 1600, car_gst_mode = 'EXCL_GST', car_exact_total_inr = 1888,
    truck_base_inr = 2200, truck_gst_mode = 'INCL_GST', truck_exact_total_inr = 2200,
    bus_base_inr = 3000, bus_gst_mode = 'INCL_GST', bus_exact_total_inr = 3000,
    car_station_tariff_inr = 1888, truck_station_tariff_per_cyl_inr = 2200,
    car_price_inr_min = 1888, car_price_inr_max = 1888, commercial_price_note = NULL,
    updated_at = datetime('now')
WHERE id = 'sugam-technical-services-llp-rewari-pataudi';

UPDATE stations
SET supports_cars = 1, supports_heavy_trucks_buses = 1,
    pricing_display_mode = 'FIXED', price_visibility = 'CONFIRMED', price_display_mode = 'ROUNDED_100',
    car_base_inr = 2000, car_gst_mode = 'INCL_GST', car_exact_total_inr = 2000,
    truck_base_inr = 2500, truck_gst_mode = 'INCL_GST', truck_exact_total_inr = 2500,
    bus_base_inr = 2500, bus_gst_mode = 'EXCL_GST', bus_exact_total_inr = 2950,
    car_station_tariff_inr = 2000, truck_station_tariff_per_cyl_inr = 2500,
    car_price_inr_min = 2000, car_price_inr_max = 2000, commercial_price_note = NULL,
    updated_at = datetime('now')
WHERE id = 'ganika-service-station-qutubpur-mola-rewari';

UPDATE stations
SET supports_cars = 1, supports_heavy_trucks_buses = 1,
    pricing_display_mode = 'FIXED', price_visibility = 'CONFIRMED', price_display_mode = 'ROUNDED_100',
    car_base_inr = 2500, car_gst_mode = 'INCL_GST', car_exact_total_inr = 2500,
    truck_base_inr = 3000, truck_gst_mode = 'INCL_GST', truck_exact_total_inr = 3000,
    bus_base_inr = 3000, bus_gst_mode = 'INCL_GST', bus_exact_total_inr = 3000,
    car_station_tariff_inr = 2500, truck_station_tariff_per_cyl_inr = 3000,
    car_price_inr_min = 2500, car_price_inr_max = 2500, commercial_price_note = NULL,
    updated_at = datetime('now')
WHERE id = 'new-tech-fuels-rathiwas-manesar';

-- Match buildHourlyQuotaSeeds(true).
WITH days(d) AS (VALUES (1),(2),(3),(4),(5)),
     hours(h) AS (VALUES (9),(10),(11),(12),(13),(14),(15))
INSERT INTO station_weekday_quotas
    (station_id, day_of_week, slot_code, slot_start_time, slot_end_time,
     vehicle_class, max_vehicles, max_cylinders, is_enabled, updated_at)
SELECT id, d, printf('HR_%02d00', h), printf('%02d:00', h), printf('%02d:00', h+1),
       'ANY', 1, 12, 1, datetime('now')
FROM stations CROSS JOIN days CROSS JOIN hours
WHERE id = 'axn-motors-garhi-alawalpur-dharuhera'
ON CONFLICT(station_id, day_of_week, slot_code) DO UPDATE SET
    slot_start_time = excluded.slot_start_time, slot_end_time = excluded.slot_end_time,
    vehicle_class = 'ANY', max_vehicles = 1, max_cylinders = 12, is_enabled = 1,
    updated_at = excluded.updated_at;
