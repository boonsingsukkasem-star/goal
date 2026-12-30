import "reflect-metadata";

import type { INestApplication } from "@nestjs/common";
import { aiAnalysisJobSchema } from "@goal-app/jobs";
import { QueueClient } from "@vercel/queue";

import { AI_MAX_DELIVERIES, AiAnalysisService } from "../src/ai/ai-analysis.service";
import { sanitizeAiJobError } from "../src/ai/ai-job-error";
import { createApplication } from "../src/app-factory";

let applicationPromise: Promise<INestApplication> | undefined;

async function getApplication(): Promise<INestApplication> {
  applicationPromise ??= createApplication().then(async (application) => {
    await application.init();
    return application;
  });
  return applicationPromise;
}

const queue = new QueueClient();

export default queue.handleNodeCallback(
  async (payload, metadata) => {
    const application = await getApplication();
    const service = application.get(AiAnalysisService);
    const parsed = aiAnalysisJobSchema.safeParse(payload);
    if (!parsed.success) {
      await service.recordDeadLetter(payload, metadata, parsed.error);
      return;
    }
    try {
      await service.process(parsed.data, metadata);
    } catch (error) {
      const failure = sanitizeAiJobError(error);
      if (failure.retryable && metadata.deliveryCount < AI_MAX_DELIVERIES) throw failure;
      await service.recordDeadLetter(payload, metadata, failure);
    }
  },
  {
    retry: (_error, metadata) => ({
      afterSeconds: Math.min(900, 2 ** metadata.deliveryCount * 15),
    }),
    visibilityTimeoutSeconds: 360,
  },
);
