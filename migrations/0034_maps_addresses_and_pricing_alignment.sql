-- Keep the registered address and historical booking snapshots intact.
ALTER TABLE stations ADD COLUMN display_address TEXT;
ALTER TABLE stations ADD COLUMN maps_embed_url TEXT CHECK (
  maps_embed_url IS NULL OR maps_embed_url GLOB 'https://www.google.com/maps/embed[?]pb=?*'
);
ALTER TABLE station_bookings ADD COLUMN pricing_class TEXT CHECK (pricing_class IN ('CAR','TRUCK','BUS'));
ALTER TABLE station_bookings ADD COLUMN driver_name TEXT;
ALTER TABLE station_bookings ADD COLUMN driver_mobile TEXT;

UPDATE stations SET latitude = 28.2322017, longitude = 76.8260449,
    display_address = '75-Metre Road, Opp. RPS School, Dharuhera-Bhiwadi Bypass, Kapriwas, Dharuhera, Rewari, Haryana 123106',
    maps_embed_url = 'https://www.google.com/maps/embed?pb=!1m18!1m12!1m3!1d899885.6772730766!2d75.6065368652344!3d28.232263572361518!2m3!1f0!2f0!3f0!3m2!1i1024!2i768!4f13.1!3m3!1m2!1s0x390d47353c8dabcd%3A0xfaeab563db3073c0!2saxn%20motors%20cng%20cylinder%20testing!5e0!3m2!1sen!2sin!4v1797263130392!5m2!1sen!2sin',
    updated_at = datetime('now')
WHERE id = 'axn-motors-garhi-alawalpur-dharuhera';
