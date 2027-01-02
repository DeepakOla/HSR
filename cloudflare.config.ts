import { bindings, defineConfig, triggers } from 'cf/config';
import * as entrypoint from './src/worker.ts' with { type: 'cf-worker' };

const PREVIEW_APP_BASE_URL =
  'https://copilot-build-cng-cylinder-hydro-testing-website-hsr.kumardeepakola.workers.dev';
const PREVIEW_ACCESS_AUDIENCE =
  '8570c653dcea3b2b1f6dcc30fef4f6de08c96307beafe577b76d4b84096036bf';

// Telegram embeds credentials in outbound URLs. Disable subrequest tracing
// when the owner opts in via the production build environment.
const telegramEnabled = process.env.HSR_TELEGRAM_ENABLED === '1';

export default defineConfig(({ isPreview }) => ({
  worker: {
    name: 'hsr',
    entrypoint,
    compatibilityDate: '2026-11-12',
    compatibilityFlags: ['nodejs_compat', 'global_fetch_strictly_public'],
    // Only branch previews should have an alternate public origin.
    workersDev: isPreview,
    previewUrls: isPreview,
    placement: { mode: 'smart' },
    observability: {
      enabled: true,
      headSamplingRate: 0.1,
      redactQueryString: true,
      logs: {
        enabled: true,
        invocationLogs: false,
      },
      traces: telegramEnabled && !isPreview ? { enabled: false } : {
        enabled: true,
      },
      issues: {
        enabled: true,
      },
    },
    domains: isPreview ? [] : ['hsrcng.app'],
    triggers: isPreview
      ? []
      : [
          triggers.scheduled({ schedule: '35 18 * * *' }),
          triggers.scheduled({ schedule: '*/5 * * * *' }),
        ],
    env: {
      ...(!isPreview && telegramEnabled ? {
        HSR_TELEGRAM_ENABLED: bindings.text('1'),
        TELEGRAM_BOT_TOKEN: bindings.secret(),
        TELEGRAM_WEBHOOK_SECRET: bindings.secret(),
        TELEGRAM_ALLOWED_CHAT_IDS: bindings.secret(),
      } : {}),
      MCP_LIMIT: bindings.rateLimit({ namespace: isPreview ? '7002' : '7001', simple: { limit: 30, period: 60 } }),
      ACCESS_AUDIENCE: bindings.text(isPreview ? PREVIEW_ACCESS_AUDIENCE : 'SETUP_REQUIRED'),
      ACCESS_TEAM_DOMAIN: bindings.text('kumardeepakola.cloudflareaccess.com'),
      APP_BASE_URL: bindings.text(isPreview ? PREVIEW_APP_BASE_URL : 'https://hsrcng.app'),
      EMAIL_FROM: bindings.text('HSR CNG Network <noreply@hsrcng.app>'),
      HSR_ENVIRONMENT: bindings.text(isPreview ? 'preview' : 'production'),
      PUBLIC_SITE_URL: bindings.text('https://hsrcng.app'),
      R2_MAX_EVIDENCE_BYTES: bindings.text('1048576'),
      DB: bindings.d1({
        id: isPreview
          ? '3220c6e5-64ff-4874-9d5d-0e237f5af9ad'
          : '2167157a-4c00-4063-b183-c0a5bd12ed5d',
      }),
      EVIDENCE_BUCKET: bindings.r2({
        name: isPreview ? 'hsr-preview' : 'hsr-prod',
      }),
      ...(isPreview ? {} : { EMAIL: bindings.sendEmail() }),
      RESEND_API_KEY: bindings.secret(),
      SESSION_SECRET: bindings.secret(),
      ZOHO_CLIENT_ID: bindings.secret(),
      ZOHO_CLIENT_SECRET: bindings.secret(),
      ZOHO_REFRESH_TOKEN: bindings.secret(),
    },
  },
}));
