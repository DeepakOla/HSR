import { publishedProfiles } from './social-profiles';
import type { BusinessSettings } from './types';
import type { Locale } from './constants';

export interface OrganizationSchemaInput {
  settings?: Partial<BusinessSettings>;
  siteOrigin: string;
  locale: Locale;
  contactPhone?: string | null;
  contactEmail?: string | null;
}

export function buildOrganizationSchema(input: OrganizationSchemaInput): Record<string, unknown> {
  const origin = new URL(input.siteOrigin).origin;
  const sameAs = Object.values(publishedProfiles(input.settings));
  const email =
    input.contactEmail && input.contactEmail !== 'SETUP_REQUIRED'
      ? input.contactEmail
      : 'contact@hsrcng.app';
  const phone =
    input.contactPhone && input.contactPhone !== 'SETUP_REQUIRED'
      ? input.contactPhone
      : null;

  return {
    '@context': 'https://schema.org',
    '@type': 'Organization',
    ...(sameAs.length ? { sameAs } : {}),
    '@id': `${origin}/#org`,
    name: 'HSR — CNG Testing Network',
    url: `${origin}/`,
    logo: {
      '@type': 'ImageObject',
      url: `${origin}/images/hydro-test-rig.webp`,
    },
    areaServed: ['Delhi NCR', 'Gurugram', 'IMT Manesar', 'Dharuhera', 'Rewari', 'Bhiwadi', 'Faridabad', 'Haryana'],
    contactPoint: {
      '@type': 'ContactPoint',
      contactType: 'customer support',
      email,
      ...(phone ? { telephone: phone } : {}),
      areaServed: 'IN',
      availableLanguage: ['en-IN', 'hi-IN'],
    },
  };
}

export function buildWebsiteSchema(input: { siteOrigin: string; locale: Locale }): Record<string, unknown> {
  const origin = new URL(input.siteOrigin).origin;
  return {
    '@context': 'https://schema.org',
    '@type': 'WebSite',
    '@id': `${origin}/#website`,
    name: 'HSR — CNG Testing Network',
    url: `${origin}/`,
    inLanguage: input.locale === 'hi' ? 'hi-IN' : 'en-IN',
    publisher: { '@id': `${origin}/#org` },
    potentialAction: {
      '@type': 'SearchAction',
      target: {
        '@type': 'EntryPoint',
        urlTemplate: `${origin}/stations/?q={search_term_string}`,
      },
      'query-input': 'required name=search_term_string',
    },
  };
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

export interface StationSchemaInput {
  siteOrigin: string;
  station: {
    id: string;
    name: string;
    legalEntityName?: string | null;
    addressLine?: string | null;
    district?: string | null;
    state?: string | null;
    pincode?: string | null;
    latitude?: number | null;
    longitude?: number | null;
    contactPhone?: string | null;
    pesoLicense?: string | null;
    googleMapsUrl?: string | null;
  };
  avgRating?: number | null;
  reviewCount?: number;
}

export function roundGeoCoord5(val: number): number {
  return Number(val.toFixed(5));
}

export function buildStationSchemas(input: StationSchemaInput): Record<string, unknown>[] {
  const origin = new URL(input.siteOrigin).origin;
  const st = input.station;
  const stationUrl = `${origin}/stations/${st.id}/`;
  const stationId = `${stationUrl}#station`;
  const lat = st.latitude != null && !Number.isNaN(Number(st.latitude)) ? roundGeoCoord5(Number(st.latitude)) : null;
  const lng = st.longitude != null && !Number.isNaN(Number(st.longitude)) ? roundGeoCoord5(Number(st.longitude)) : null;
  const reviewCount = Number(input.reviewCount ?? 0);

  const localBusiness: Record<string, unknown> = {
    '@context': 'https://schema.org',
    '@type': 'LocalBusiness',
    '@id': stationId,
    name: st.name,
    url: stationUrl,
    image: `${origin}/images/hydro-test-rig.webp`,
    address: {
      '@type': 'PostalAddress',
      streetAddress: st.addressLine || undefined,
      addressLocality: st.district || 'Gurugram',
      addressRegion: st.state || 'Haryana',
      postalCode: st.pincode || undefined,
      addressCountry: 'IN',
    },
  };

  if (st.contactPhone && st.contactPhone !== 'SETUP_REQUIRED') {
    localBusiness.telephone = st.contactPhone;
  }
  if (lat != null && lng != null) {
    localBusiness.geo = {
      '@type': 'GeoCoordinates',
      latitude: lat,
      longitude: lng,
    };
  }
  if (st.googleMapsUrl && st.googleMapsUrl.startsWith('https://')) {
    localBusiness.hasMap = st.googleMapsUrl;
  }
  if (st.pesoLicense && st.pesoLicense !== 'PENDING_VERIFICATION') {
    localBusiness.identifier = {
      '@type': 'PropertyValue',
      propertyID: 'PESO Form GCT',
      value: st.pesoLicense,
    };
  }
  if (reviewCount >= 3 && input.avgRating != null && Number(input.avgRating) > 0) {
    localBusiness.aggregateRating = {
      '@type': 'AggregateRating',
      ratingValue: Number(Number(input.avgRating).toFixed(2)),
      reviewCount,
      bestRating: 5,
      worstRating: 1,
    };
  }

  const service: Record<string, unknown> = {
    '@context': 'https://schema.org',
    '@type': 'Service',
    name: `${st.name} — CNG Cylinder Hydrostatic Testing`,
    serviceType: 'CNG Cylinder Hydrostatic Testing',
    provider: { '@id': stationId },
    areaServed: st.district || 'Delhi NCR',
  };

  const breadcrumbs = buildBreadcrumbSchema([
    { name: 'Home', url: `${origin}/` },
    { name: 'Hydrotesting Centres', url: `${origin}/stations/` },
    { name: st.name, url: stationUrl },
  ]);

  return [localBusiness, service, breadcrumbs];
}

export function buildItemListSchema(input: {
  name: string;
  url: string;
  items: Array<{ name: string; url: string }>;
}): Record<string, unknown> {
  return {
    '@context': 'https://schema.org',
    '@type': 'ItemList',
    name: input.name,
    url: input.url,
    numberOfItems: input.items.length,
    itemListElement: input.items.map((item, idx) => ({
      '@type': 'ListItem',
      position: idx + 1,
      name: item.name,
      url: item.url,
    })),
  };
}

export function buildWebAppSchema(input: {
  url: string;
  name: string;
  description: string;
}): Record<string, unknown> {
  return {
    '@context': 'https://schema.org',
    '@type': 'WebApplication',
    name: input.name,
    url: input.url,
    description: input.description,
    applicationCategory: 'UtilitiesApplication',
    operatingSystem: 'All',
    browserRequirements: 'Requires JavaScript',
    offers: {
      '@type': 'Offer',
      price: '0',
      priceCurrency: 'INR',
    },
  };
}

// Preserved helper for station-level / legacy unit callers where explicit BusinessSettings are supplied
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
    '@type': 'LocalBusiness',
    name: businessName || 'HSR — CNG Testing Network',
    url: currentUrl,
    image: new URL('/images/hydro-test-rig.webp', currentUrl).toString(),
    description: description || 'PESO Form GCT CNG Cylinder Hydrostatic Testing Network across Delhi NCR & NH-48',
    priceRange: '₹₹',
    currenciesAccepted: 'INR',
    paymentAccepted: 'UPI, Cash',
    areaServed: {
      '@type': 'City',
      name: isCityValid ? settings.city : 'Delhi NCR',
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
      latitude: roundGeoCoord5(Number(settings.geo_latitude)),
      longitude: roundGeoCoord5(Number(settings.geo_longitude)),
    };
  }

  return schema;
}
