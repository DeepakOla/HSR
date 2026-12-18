-- Only classify the original independently verified 0034 pin. No coordinate writes.
UPDATE stations SET geocode_status='VERIFIED_STATION_GPS'
WHERE id='axn-motors-garhi-alawalpur-dharuhera'
 AND latitude=28.2322017 AND longitude=76.8260449
 AND geocode_status='PENDING_VERIFICATION'
 AND display_address LIKE '75-Metre Road, Opp. RPS School,%';

-- A listing plus code is not evidence of the hydrotesting drop-off.
UPDATE stations SET geocode_status='PENDING_VERIFICATION'
WHERE id='ganika-service-station-qutubpur-mola-rewari'
 AND geocode_status='PLUS_CODE_LISTING_ONLY' AND plus_code='6H2M+5F3'
 AND latitude IS NULL AND longitude IS NULL AND google_maps_url IS NULL
 AND display_address='Near New Railway Bridge, Mahendergarh Road, Rewari, Haryana 123401';

-- A location source is not evidence of operating status. Do not replace staff edits.
UPDATE stations SET operating_hours_notes='Temporary closure reported. Call before travel.'
WHERE id='sai-cylinder-testing-station-jakhoda-bahadurgarh'
 AND operating_hours_notes='Daylight testing hours (confirm active status and schedule by phone).'
 AND onboarding_status='LISTED_UNCLAIMED';
