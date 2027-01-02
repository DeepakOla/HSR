import { isValidIsoDate } from './expiry';

// Ask the same schedule service used at checkout. Never infer weekends or capacity.
export async function nextReportingDate(after: string, expiry: string | null,
  available: (date: string) => Promise<boolean>, signal: AbortSignal) {
  if (!expiry || !isValidIsoDate(after) || !isValidIsoDate(expiry)) return null;
  const day = new Date(after + 'T00:00:00Z');
  for (let offset = 1; offset <= 14; offset++) {
    signal.throwIfAborted();
    day.setUTCDate(day.getUTCDate() + 1);
    const date = day.toISOString().slice(0, 10);
    if (date > expiry) break;
    if (await available(date)) return date;
  }
  return null;
}
