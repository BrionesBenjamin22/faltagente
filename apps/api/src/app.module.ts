import { WaitlistModule } from './waitlist/waitlist.module.js';
import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { validateEnvironment } from './config/environment.js';
import { HealthController } from './health/health.controller.js';
import { PrismaModule } from './prisma/prisma.module.js';
import { AuthModule } from './auth/auth.module.js';
import { LocationsModule } from './locations/locations.module.js';
import { ReservationsModule } from './matches/reservations.module.js';
import { MatchesModule } from './matches/matches.module.js';
import { SportsModule } from './sports/sports.module.js';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { APP_GUARD } from '@nestjs/core';
import { NotificationsModule } from './notifications/notifications.module.js';
import { PostgresThrottlerStorage } from './common/http/postgres-throttler.storage.js';
import { PrismaService } from './prisma/prisma.module.js';

@Module({
  imports: [
    PrismaModule,
    AuthModule,
    LocationsModule,
    MatchesModule,
    ReservationsModule,
    SportsModule,
    NotificationsModule,
    WaitlistModule,
    ThrottlerModule.forRootAsync({
      inject: [PrismaService],
      useFactory: (prisma: PrismaService) => ({
        throttlers: [{ name: 'default', ttl: 60000, limit: 100 }],
        storage: new PostgresThrottlerStorage(prisma),
      }),
    }),
    ConfigModule.forRoot({
      cache: true,
      isGlobal: true,
      validate: validateEnvironment,
    }),
  ],
  controllers: [HealthController],
  providers: [{ provide: APP_GUARD, useClass: ThrottlerGuard }],
})
export class AppModule {}
