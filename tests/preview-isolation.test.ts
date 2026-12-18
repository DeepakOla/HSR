import { expect, it, vi } from 'vitest';
import { getSessionSecret } from '../src/lib/auth';
import { limitKey } from '../src/lib/rate-limit';
import { dispatchOtpChallenge, sendMetaFreeServiceReply, sendTransactionalEmail } from '../src/lib/zero-cost-messaging';
import { syncToZohoCrm } from '../src/lib/zoho-crm';

it('fails closed on missing preview signing material and prevents outbound delivery', async () => {
  const send = vi.fn();
  const network = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('Unexpected delivery'));
  const env = {
    HSR_ENVIRONMENT: 'preview', SESSION_SECRET: 'SETUP_REQUIRED',
    EMAIL: { send }, RESEND_API_KEY: 'fake', SMS_GATEWAY_URL: 'https://sms.example',
    WHATSAPP_ACCESS_TOKEN: 'fake', WHATSAPP_PHONE_NUMBER_ID: '123',
    ZOHO_CLIENT_ID: 'test', ZOHO_CLIENT_SECRET: 'test', ZOHO_REFRESH_TOKEN: 'test',
  } as unknown as Env;
  try {
    expect(() => getSessionSecret(env)).toThrow();
    expect((await sendTransactionalEmail(env, {to:'user@example.org', subject:'test', text:'test'})).dispatched).toBe(false);
    expect((await dispatchOtpChallenge(env, {identifier:'9876543210', channel:'SMS_OTP', code:'123456'})).dispatched).toBe(false);
    expect(await sendMetaFreeServiceReply(env, '9876543210', 'test')).toBe(false);
    expect(await syncToZohoCrm(env as any, 'FLEET_ENQUIRY', 'test', null, {} as any)).toMatchObject({success:false, queued:false});
    expect(send).not.toHaveBeenCalled();
    expect(network).not.toHaveBeenCalled();
  } finally {
    network.mockRestore();
  }
});

it('uses ephemeral session secret only in non-prod isolated E2E/dev and fails closed in production or preview', () => {
  try {
    vi.stubEnv('E2E_TEST_MODE', '1');
    expect(() => getSessionSecret({ HSR_ENVIRONMENT: 'production' } as Env)).toThrow();
    expect(getSessionSecret({} as Env)).toBe('hsr_dev_test_ephemeral_session_secret_2026');
    expect(() => getSessionSecret({ HSR_ENVIRONMENT: 'preview' } as Env)).toThrow();

    vi.stubEnv('NODE_ENV', 'production');
    expect(() => getSessionSecret({ HSR_ENVIRONMENT: 'production' } as Env)).toThrow();
  } finally {
    vi.unstubAllEnvs();
  }
});

it('scopes E2E rate-limit keys only on loopback when E2E_TEST_MODE=1 and ignores spoofed headers otherwise', () => {
  const prodReq = new Request('https://hsrcng.app/api/admin/auth/session/', {
    headers: { 'cf-connecting-ip': '203.0.113.5', 'x-hsr-e2e-client': 'spoof-e2e' },
  });
  const localReq = new Request('http://127.0.0.1:4321/api/admin/auth/session/', {
    headers: { 'cf-connecting-ip': '127.0.0.1', 'x-hsr-e2e-client': 'worker-e2e-1' },
  });
  try {
    expect(limitKey(prodReq, 'staff-session')).toBe('staff-session:203.0.113.5');
    expect(limitKey(localReq, 'staff-session')).toBe('staff-session:127.0.0.1');

    vi.stubEnv('E2E_TEST_MODE', '1');
    expect(limitKey(prodReq, 'staff-session')).toBe('staff-session:203.0.113.5');
    expect(limitKey(localReq, 'staff-session')).toBe('staff-session:worker-e2e-1');
  } finally {
    vi.unstubAllEnvs();
  }
});
