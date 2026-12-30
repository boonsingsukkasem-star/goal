import "reflect-metadata";

import { ConfigService } from "@nestjs/config";
import { NestFactory } from "@nestjs/core";

import { AiAnalysisService } from "./ai/ai-analysis.service";
import { AppModule } from "./app.module";
import { configureApplication, nestApplicationOptions } from "./app-factory";
import type { Environment } from "./config/environment";
import { FootballLocalSyncService } from "./football/football-local-sync.service";
import { FootballSyncService } from "./football/football-sync.service";
import { NewsIngestionService } from "./news/news-ingestion.service";
import { NotificationsService } from "./notifications/notifications.service";
import { VercelQueuePublisher } from "./platform/queue/vercel-queue.publisher";

async function bootstrap() {
  const app = configureApplication(await NestFactory.create(AppModule, nestApplicationOptions));
  const config = app.get<ConfigService<Environment, true>>(ConfigService);
  app
    .get(VercelQueuePublisher)
    .configureLocalWorkers(
      config.get("NODE_ENV", { infer: true }),
      config.get("APP_ENV", { infer: true }),
      () => ({
        "ai-analysis": app.get(AiAnalysisService),
        "football-sync": {
          // FootballSyncService handles permanent failures and dead letters itself.
          process: (job, metadata) => app.get(FootballSyncService).process(job, metadata),
        },
        "news-ingestion": app.get(NewsIngestionService),
        notifications: app.get(NotificationsService),
      }),
    );
  await app.listen(config.get("PORT", { infer: true }), "0.0.0.0");
  app.get(FootballLocalSyncService).start();
}

void bootstrap();
