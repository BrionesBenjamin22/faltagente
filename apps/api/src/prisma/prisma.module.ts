import {
  Global,
  Injectable,
  Module,
  type OnModuleDestroy,
} from '@nestjs/common';
import { PrismaClient } from '@prisma/client';
import { functionsDatasourceUrl } from './functions-datasource.js';

@Injectable()
export class PrismaService extends PrismaClient implements OnModuleDestroy {
  constructor() {
    // Allow concurrent requests to acquire a transaction without extending its execution timeout.
    super({
      datasourceUrl: functionsDatasourceUrl(process.env),
      transactionOptions: { maxWait: 10_000 },
    });
  }

  async onModuleDestroy() {
    await this.$disconnect();
  }
}

@Global()
@Module({ providers: [PrismaService], exports: [PrismaService] })
export class PrismaModule {}
