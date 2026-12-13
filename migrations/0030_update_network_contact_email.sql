-- Additive migration: migrate legacy contact@hsrgreenenergy.com network & grievance emails to contact@hsrcng.app
-- Keeps hsr-primary in DRAFT and runs inside D1's implicit migration transaction.

UPDATE business_settings
SET contact_email = CASE
      WHEN lower(trim(contact_email)) = 'contact@hsrgreenenergy.com' THEN 'contact@hsrcng.app'
      ELSE contact_email
    END,
    grievance_officer_email = CASE
      WHEN lower(trim(grievance_officer_email)) = 'contact@hsrgreenenergy.com' THEN 'contact@hsrcng.app'
      ELSE grievance_officer_email
    END,
    updated_at = datetime('now')
WHERE lower(trim(COALESCE(contact_email, ''))) = 'contact@hsrgreenenergy.com'
   OR lower(trim(COALESCE(grievance_officer_email, ''))) = 'contact@hsrgreenenergy.com';

UPDATE platform_settings
SET grievance_officer_email = 'contact@hsrcng.app',
    updated_at = datetime('now')
WHERE lower(trim(COALESCE(grievance_officer_email, ''))) = 'contact@hsrgreenenergy.com';

UPDATE localized_content
SET body = REPLACE(body, 'contact@hsrgreenenergy.com', 'contact@hsrcng.app'),
    updated_at = datetime('now')
WHERE body LIKE '%contact@hsrgreenenergy.com%';
