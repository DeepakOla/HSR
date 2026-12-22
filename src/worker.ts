import { telegramWebhook } from './lib/telegram-ops';
import { mcpEndpoint } from './lib/mcp-endpoint';
import { boundedRequest } from './lib/request-limits';
import { handle } from '@astrojs/cloudflare/handler';
import { extendFutureSnapshots } from './lib/booking-engine';
import { handleMultiplexedCron } from './lib/cron-multiplexer';

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const path = new URL(request.url).pathname;
    if (path === '/mcp' || path === '/mcp/') return mcpEndpoint(request, env, ctx);
    if (path === '/api/webhooks/telegram' || path === '/api/webhooks/telegram/') {
      return telegramWebhook(request, env, ctx);
    }
    const checked = await boundedRequest(request);
    return checked instanceof Response ? checked : handle(checked, env, ctx);
  },

  async scheduled(controller: ScheduledController, env: Env): Promise<void> {
    if (env.HSR_ENVIRONMENT !== 'production') return;
    if (controller.cron === '35 18 * * *') {
      const createdCount = await extendFutureSnapshots(env.DB);
      console.log(`HSR availability horizon extended; new daily slot snapshots: ${createdCount}`);
    }

    const { expiredHolds, expiredStationHolds, reconciledCredits, zohoConsolidated } = await handleMultiplexedCron(env.DB);
    console.log(
      `HSR multiplexed cron: expiredHolds=${expiredHolds}, expiredStationHolds=${expiredStationHolds}, reconciledCredits=${reconciledCredits}, zohoConsolidated=${zohoConsolidated}`
    );
  },

  async email(message: { setReject: (reason: string) => void }, env: Env): Promise<void> {
    if (env.HSR_ENVIRONMENT !== 'production') return;
    // Email text alone is not proof of settlement. Use verified staff reconciliation
    // until a bank-authenticated, replay-protected source is provisioned.
    message.setReject('Automated payment verification by email is unavailable.');
  }
} satisfies ExportedHandler<Env>;
