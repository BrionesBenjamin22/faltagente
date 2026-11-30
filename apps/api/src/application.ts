import { NestFactory } from '@nestjs/core';
import type { INestApplication } from '@nestjs/common';
import { AppModule } from './app.module.js';
import { configureApplication } from './configure-app.js';

let application: Promise<INestApplication> | undefined;

export function getApplication(): Promise<INestApplication> {
  if (!application) {
    application = (async () => {
      let app: INestApplication | undefined;
      try {
        app = await NestFactory.create(AppModule, { abortOnError: false });
        app.enableShutdownHooks();
        configureApplication(app);
        await app.init();
        return app;
      } catch (error) {
        if (app) await app.close().catch(() => undefined);
        throw error;
      }
    })().catch((error: unknown) => {
      application = undefined;
      throw error;
    });
  }
  return application;
}
