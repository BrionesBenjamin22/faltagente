import { app } from '@azure/functions';
import { getApplication } from '../application.js';
import { WaitlistService } from '../waitlist/waitlist.service.js';

app.timer('falta-gente-waitlist-expiration', {
  schedule: '*/30 * * * * *',
  useMonitor: true,
  handler: async (_timer, context) => {
    const nest = await getApplication();
    await nest.get(WaitlistService).expireDue();
    context.info('Waitlist expiration sweep completed.');
  },
});
