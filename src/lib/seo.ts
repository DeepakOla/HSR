import type { BusinessSettings } from './types';
import type { Locale } from './constants';

export interface LocalBusinessSchemaInput {
  settings: BusinessSettings;
  locale: Locale;
  currentUrl: string;
}

export function buildLocalBusinessSchema(input: LocalBusinessSchemaInput): Record<string, unknown> {
  const { settings, locale, currentUrl } = input;
  const businessName = locale === 'hi' ? settings.business_name_hi : settings.business_name_en;
  const description = locale === 'hi' ? settings.seo_desc_hi : settings.seo_desc_en;

  const isGbpActive =
    Boolean(settings.google_place_id && settings.google_place_id !== 'SETUP_REQUIRED') ||
    Boolean(settings.google_maps_url && settings.google_maps_url !== 'SETUP_REQUIRED' && settings.google_maps_url.startsWith('https://')) ||
    Boolean(settings.map_url && settings.map_url !== 'SETUP_REQUIRED' && settings.map_url.startsWith('https://'));

  const isCityValid = settings.city && settings.city !== 'SETUP_REQUIRED';
  const street = settings.facility_street || (settings.address_line !== 'SETUP_REQUIRED' ? settings.address_line : undefined);
  const pincode = settings.facility_pincode || '123401';

  const schema: Record<string, unknown> = {
    '@context': 'https://schema.org',
    '@type': 'AutomotiveBusiness',
    additionalType: 'https://schema.org/AutoRepair',
    name: businessName || 'HSR CNG Hydrotesting Platform',
    url: currentUrl,
    image: new URL(settings.brand_logo_url || '/images/hsr-gauge-logo.jpg', currentUrl).toString(),
    description: description || 'Authorized CNG Cylinder Hydro Testing Appointment & Station Discovery Platform',
    priceRange: '₹₹',
    currenciesAccepted: 'INR',
    paymentAccepted: 'UPI, Cash',
    areaServed: {
      '@type': 'City',
      name: isCityValid ? settings.city : 'Rewari',
    },
    address: {
      '@type': 'PostalAddress',
      addressLocality: isCityValid ? settings.city : 'Rewari',
      addressRegion: 'Haryana',
      postalCode: pincode,
      addressCountry: 'IN',
      ...(isGbpActive && street ? { streetAddress: street } : {}),
    },
  };

  if (settings.contact_phone && settings.contact_phone !== 'SETUP_REQUIRED') {
    schema.telephone = settings.contact_phone;
  }

  const effectiveMapUrl =
    settings.google_maps_url && settings.google_maps_url !== 'SETUP_REQUIRED' && settings.google_maps_url.startsWith('https://')
      ? settings.google_maps_url
      : settings.map_url && settings.map_url !== 'SETUP_REQUIRED' && settings.map_url.startsWith('https://')
        ? settings.map_url
        : null;

  if (effectiveMapUrl) {
    schema.hasMap = effectiveMapUrl;
  }

  if (isGbpActive && settings.geo_latitude != null && settings.geo_longitude != null) {
    schema.geo = {
      '@type': 'GeoCoordinates',
      latitude: settings.geo_latitude,
      longitude: settings.geo_longitude,
    };
  }

  if (settings.google_place_id && settings.google_place_id !== 'SETUP_REQUIRED') {
    schema.identifier = {
      '@type': 'PropertyValue',
      propertyID: 'GooglePlaceID',
      value: settings.google_place_id,
    };
  }

  const sameAsLinks = [
    settings.google_maps_url,
    settings.social_facebook,
    settings.social_instagram,
    settings.social_youtube,
    settings.social_twitter,
  ].filter((u): u is string => Boolean(u && u !== 'SETUP_REQUIRED' && u.startsWith('https://')));

  if (sameAsLinks.length > 0) {
    schema.sameAs = sameAsLinks;
  }

  const origin = new URL(currentUrl).origin;
  schema.potentialAction = {
    '@type': 'ReserveAction',
    target: {
      '@type': 'EntryPoint',
      urlTemplate: `${origin}/${locale === 'hi' ? 'book/?lang=hi&' : 'book/?'}utm_source=google_business_profile&utm_medium=organic&utm_campaign=gbp_booking`,
      actionPlatform: [
        'http://schema.org/DesktopWebPlatform',
        'http://schema.org/MobileWebPlatform',
      ],
    },
    result: {
      '@type': 'Reservation',
      name: locale === 'hi' ? 'CNG सिलेंडर हाइड्रो टेस्टिंग स्लॉट' : 'CNG Cylinder Hydrotesting Slot',
    },
  };

  return schema;
}

export function buildBreadcrumbSchema(items: { name: string; url: string }[]): Record<string, unknown> {
  return {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: items.map((item, index) => ({
      '@type': 'ListItem',
      position: index + 1,
      name: item.name,
      item: item.url,
    })),
  };
}
