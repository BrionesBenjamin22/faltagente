process.env.FALTA_GENTE_RUNTIME = 'azure-functions';
await import('../azure-functions.js');
await import('./waitlist-timer.js');
