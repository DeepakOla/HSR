export interface BusinessSettings {
  business_name_en: string;
  business_name_hi: string;
  city: string;
  address_line: string;
  map_url: string;
  contact_phone: string;
  whatsapp_number: string;
  contact_email: string;
  vpa_id: string;
  vpa_payee_name: string;
  hold_minutes: number;
  flat_advance_paise: number;
  enable_public_reminders?: number;
  whatsapp_mode?: 'STANDARD' | 'CLOUD_API';
  whatsapp_api_key?: string;
  whatsapp_phone_number_id?: string;
  whatsapp_template_name?: string;
  promo_code?: string;
  promo_discount_type?: 'FLAT' | 'PERCENT';
  promo_discount_value?: number;
  promo_banner_text?: string;
  promo_banner_active?: number;
  promo_auto_apply?: number;
  show_floating_whatsapp?: number;
  social_facebook?: string;
  social_instagram?: string;
  social_youtube?: string;
  social_twitter?: string;
  social_whatsapp?: string;
  show_social_media?: number;
  voucher_amount_paise?: number;
  voucher_enabled?: number;
  brand_logo_url?: string;
  google_place_id?: string | null;
  google_maps_url?: string | null;
  google_review_url?: string | null;
  facility_street?: string | null;
  facility_pincode?: string | null;
  geo_latitude?: number | null;
  geo_longitude?: number | null;
  grievance_officer_name?: string | null;
  grievance_officer_email?: string | null;
  grievance_officer_phone?: string | null;
  r2_enabled: number;
  evidence_budget_bytes: number;
  timezone: string;
  seo_title_en: string;
  seo_title_hi: string;
  seo_desc_en: string;
  seo_desc_hi: string;
}

export interface SlotAvailability {
  slotSnapshotId: number;
  serviceDate: string;
  slotLabel: string;
  startTime: string;
  endTime: string;
  slotCapacity: number;
  slotReserved: number;
  slotRemaining: number;
  dayCapacity: number;
  dayReserved: number;
  dayRemaining: number;
  isClosed: boolean;
  isPublic: boolean;
  canStartBooking: boolean;
  bookingEndTime: string | null;
}

export interface VehicleCategory {
  id: number;
  code: string;
  name: string;
  cylinderCount: number;
  basePricePaise: number;
  gstRateBps: number;
  gstPaise: number;
  totalPaise: number;
  advancePaise: number | null;
}

export type { BookingPriceBreakdown } from './pricing';
export { calculateBookingPrice } from './pricing';

