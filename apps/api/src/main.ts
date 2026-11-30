import { ConfigService } from '@nestjs/config';
import type { Environment } from './config/environment.js';
import { getApplication } from './application.js';

if (!process.env.PORT) throw new Error('PORT es obligatorio para el servidor HTTP tradicional.');
const app = await getApplication();
const config = app.get(ConfigService<Environment, true>);
await app.listen(config.get('PORT', { infer: true }));
