/// <reference path="../.astro/types.d.ts" />

interface Env {
  MCP_LIMIT?: { limit(input: { key: string }): Promise<{ success: boolean }> };
  HSR_TELEGRAM_ENABLED?: string;
  TELEGRAM_BOT_TOKEN?: string;
  TELEGRAM_WEBHOOK_SECRET?: string;
  TELEGRAM_ALLOWED_CHAT_IDS?: string;
  HSR_ENVIRONMENT?: string;
  DB: D1Database;
  EVIDENCE_BUCKET?: R2Bucket;
  ACCESS_AUDIENCE?: string;
  ACCESS_TEAM_DOMAIN?: string;
  APP_BASE_URL?: string;
  R2_MAX_EVIDENCE_BYTES?: string;
  SESSION_SECRET?: string;
  WHATSAPP_VERIFY_TOKEN?: string;
  WHATSAPP_APP_SECRET?: string;
  WHATSAPP_ACCESS_TOKEN?: string;
  WHATSAPP_PHONE_NUMBER_ID?: string;
  WHATSAPP_TEMPLATE_NAME?: string;
  META_WA_PHONE_NUMBER_ID?: string;
  SMS_GATEWAY_URL?: string;
  SMS_API_KEY?: string;
  DEV_OTP_ENABLED?: string;
  EMAIL?: SendEmail;
  EMAIL_FROM?: string;
  PUBLIC_SITE_URL?: string;
  RESEND_API_KEY?: string;
  ADMIN_ALERT_EMAIL?: string;
  TURNSTILE_SECRET_KEY?: string;
  PUBLIC_TURNSTILE_SITE_KEY?: string;
  TURNSTILE_HOSTNAMES?: string;
  // Zoho CRM India DC — set via `wrangler secret put`
  ZOHO_CLIENT_ID?: string;
  ZOHO_CLIENT_SECRET?: string;
  ZOHO_REFRESH_TOKEN?: string;
}

declare namespace App {
  interface Locals {
    runtime: {
      env: Env;
      cf: Request['cf'];
    };
  }
}
