/// <reference path="../.astro/types.d.ts" />

interface Env {
  DB: D1Database;
  EVIDENCE_BUCKET?: R2Bucket;
  ACCESS_AUDIENCE?: string;
  ACCESS_TEAM_DOMAIN?: string;
  APP_BASE_URL?: string;
  R2_MAX_EVIDENCE_BYTES?: string;
  SESSION_SECRET?: string;
  META_WA_ACCESS_TOKEN?: string;
  META_WA_PHONE_NUMBER_ID?: string;
  SMS_GATEWAY_URL?: string;
  SMS_API_KEY?: string;
  DEV_OTP_ENABLED?: string;
  EMAIL?: SendEmail;
  EMAIL_FROM?: string;
  PUBLIC_SITE_URL?: string;
  RESEND_API_KEY?: string;
}

declare namespace App {
  interface Locals {
    runtime: {
      env: Env;
      cf: Request['cf'];
    };
  }
}
