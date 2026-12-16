-- Keep the PESO registered address intact and respect staff edits.
UPDATE stations SET display_address = 'Near New Railway Bridge, Mahendergarh Road, Rewari, Haryana 123401'
WHERE id = 'ganika-service-station-qutubpur-mola-rewari' AND trim(coalesce(display_address,'')) = '';

UPDATE stations SET display_address = 'Near Bhairon Mandir, Rewari–Pataudi Road, Gheelnawas, Rewari, Haryana 123401'
WHERE id = 'sugam-technical-services-llp-rewari-pataudi' AND trim(coalesce(display_address,'')) = '';
