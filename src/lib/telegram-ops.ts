import { timingSafeEqual } from 'node:crypto';
import { isIsolatedTestMode } from './runtime-env';
import { todayInIndia } from './expiry';
import { enquiryScope, networkStation, scheduledBooking } from './operations-scope';
import { boundedRequest } from './request-limits';

type Config = { token: string; secret: string; chats: Set<string> };
type Background = Pick<ExecutionContext,'waitUntil'>;
const messages = {
  booking: 'New marketplace booking. Review the Network queue.',
  enquiry: 'New marketplace enquiry. Review open enquiries.',
  evidence: 'Payment evidence received. Verification is pending.',
};

function config(env: Env): Config | null {
  if (env.HSR_ENVIRONMENT !== 'production' || env.HSR_TELEGRAM_ENABLED !== '1' || isIsolatedTestMode(env)) return null;
  const token = env.TELEGRAM_BOT_TOKEN;
  const secret = env.TELEGRAM_WEBHOOK_SECRET;
  const ids = env.TELEGRAM_ALLOWED_CHAT_IDS?.split(',').map(id => id.trim());
  if (!token || !/^\d+:[\w-]{20,}$/.test(token) || !secret || !/^[\w-]{16,256}$/.test(secret) ||
      !ids?.length || ids.length > 10 || !ids.every(id => /^[1-9]\d{0,15}$/.test(id) && Number.isSafeInteger(Number(id)))) return null;
  return { token, secret, chats: new Set(ids) };
}

async function send(bot: Config, chat: string, text: string) {
  // Never log the request URL, Telegram response or exception (the token is in the path).
  const response = await fetch('https://api.telegram.org/bot' + bot.token + '/sendMessage', {
    method: 'POST', redirect: 'error', signal: AbortSignal.timeout(4000),
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      chat_id: chat, text, protect_content: true,
      reply_markup: { inline_keyboard: [[{ text: 'Open HSR Admin', web_app: { url: 'https://hsrcng.app/admin/' } }]] },
    }),
  });
  await response.body?.cancel();
  if (!response.ok) throw new Error('Delivery unavailable');
}

function background(ctx: Background | undefined, job: () => Promise<unknown>) {
  if (!ctx) return;
  try {
    ctx.waitUntil(job().catch(() => console.warn('Ops delivery unavailable')));
  } catch { /* A closed execution context must not invalidate an accepted write. */ }
}

export function alertOps(env: Env, ctx: Background | undefined, event: keyof typeof messages, stationId?: string | null, bookingId?: string) {
  const bot = config(env);
  if (!bot || stationId === 'hsr-primary' || stationId?.toLowerCase().startsWith('e2e-')) return;
  background(ctx, async () => {
    if (bookingId && !await env.DB.prepare(`SELECT 1 FROM station_bookings b WHERE b.id=? AND ${networkStation}`)
      .bind(bookingId).first()) return;
    await Promise.all([...bot.chats].map(id => send(bot, id, messages[event])));
  });
}

async function reply(db: D1Database, command: string) {
  if (command === '/today') {
    const day = todayInIndia();
    const counts = await db.prepare(`SELECT COUNT(*) AS total, COUNT(CASE WHEN b.status='PENDING' THEN 1 END) AS pending
      FROM station_bookings b WHERE b.slot_date=? AND ${scheduledBooking}`).bind(day).first<{total:number; pending:number}>();
    if (!counts) throw new Error();
    return 'Network · ' + day + ' IST · ' + counts.total + ' scheduled, ' + counts.pending + ' pending.';
  }
  if (command === '/enquiries') {
    const row = await db.prepare(`SELECT COUNT(*) AS total FROM enquiries e
      WHERE e.status IN ('NEW','CONTACTED') AND ${enquiryScope(false, false)}`).first<{total:number}>();
    if (!row) throw new Error();
    return 'Network · Open enquiries: ' + row.total;
  }
  if (command.startsWith('/status ')) {
    const ref = command.slice(8).trim();
    if (!/^sb_[a-f0-9]{16}$/.test(ref)) return 'Use /status with a marketplace booking reference.';
    const row = await db.prepare(`SELECT b.status, b.payment_state FROM station_bookings b
      WHERE b.id=? AND ${networkStation}`).bind(ref).first<{status:string; payment_state:string}>();
    return row ? 'Booking: ' + row.status + ' · Payment: ' + row.payment_state : 'Booking unavailable.';
  }
  return command === '/admin' ? 'Sign in to HSR Admin to review records.' : '/today · /enquiries · /status <booking reference> · /admin';
}

// Local replay suppression only. Telegram can retry on a different isolate.
const recent = new Map<number, number>();
function duplicate(id: number) {
  const now = Date.now();
  if ((recent.get(id) ?? 0) > now) return true;
  if (recent.size >= 1024) recent.delete(recent.keys().next().value!);
  recent.set(id, now + 600_000);
  return false;
}

export async function telegramWebhook(request: Request, env: Env, ctx: Background) {
  if (request.method !== 'POST') return new Response(null, { status: 405, headers: { Allow: 'POST' } });
  const bot = config(env);
  const header = request.headers.get('X-Telegram-Bot-Api-Secret-Token') || '';
  if (!bot || !/^[\w-]{16,256}$/.test(header) || header.length !== bot.secret.length ||
      !timingSafeEqual(Buffer.from(header), Buffer.from(bot.secret))) return new Response(null, { status: 403 });
  const checked = await boundedRequest(request);
  if (checked instanceof Response) return checked;
  const update = await checked.json().catch(() => null) as {
    update_id: number; message?: { text?: string; chat?: { id: number; type: string }; from?: {id:number; is_bot?:boolean} }
  } | null;
  if (!update || !Number.isSafeInteger(update.update_id) || update.update_id < 0) return new Response(null, { status: 400 });
  const msg = update.message;
  if (!msg) return new Response(null);
  const chat = msg.chat;
  if (!chat || chat.type !== 'private' || !Number.isSafeInteger(chat.id) || chat.id !== msg.from?.id ||
      msg.from.is_bot || !bot.chats.has(String(chat.id))) return new Response(null, { status: 403 });
  if (typeof msg.text === 'string' && msg.text.length <= 96 && msg.text.startsWith('/') && !duplicate(update.update_id)) {
    const command = msg.text.trim();
    background(ctx, async () => {
      const text = await reply(env.DB, command).catch(() => 'Network summary unavailable. Check the dashboard.');
      await send(bot, String(chat.id), text);
    });
  }
  return new Response(null, { headers: { 'Cache-Control': 'no-store' } });
}
