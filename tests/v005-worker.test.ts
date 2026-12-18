import { it, expect, vi } from 'vitest';
import worker from '../src/worker';
vi.mock('@astrojs/cloudflare/handler',()=>({handle:vi.fn()}));
vi.mock('cloudflare:workers',()=>({env:{}}));

it('never trusts inbound email content as verified payment evidence',async()=>{
  const reject=vi.fn();
  const prepare=vi.fn();
  const message={raw:'Subject: Credit\r\n\r\nINR 500 credited UTR 123456789012',setReject:reject};
  await worker.email(message,
    {HSR_ENVIRONMENT:'production',DB:{prepare}} as unknown as Env);
  expect(reject).toHaveBeenCalledOnce();
  expect(prepare).not.toHaveBeenCalled();
});
it.each(['preview',undefined])('does not schedule on %s',async environment=>{
  const prepare=vi.fn();
  await worker.scheduled({cron:'* * * * *'} as ScheduledController,{HSR_ENVIRONMENT:environment,DB:{prepare}} as unknown as Env);
  expect(prepare).not.toHaveBeenCalled();
});

it('keeps database and provider exceptions out of app logs and client errors',async()=>{
  const {globSync,readFileSync}=await import('node:fs');
  for(const file of globSync('src/**/*.{ts,astro,tsx}')){
    const source=readFileSync(file,'utf8');
    expect(source.match(/console\.(?:warn|error|log)\([^\n]*, (?:e|err|error|syncErr|errData)\)/g),file).toBeNull();
    expect(source.match(/(?:errorResponse|errWithCors)\(\s*(?:msg \|\||err\?\.message \|\||err instanceof Error \? err\.message)/g),file).toBeNull();
  }
});
