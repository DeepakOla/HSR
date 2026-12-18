import { expect, it, vi } from 'vitest';
import { getSessionSecret } from '../src/lib/auth';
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
