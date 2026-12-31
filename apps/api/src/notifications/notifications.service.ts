import { createHash, randomUUID, timingSafeEqual } from "node:crypto";

import {
  BadRequestException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
  UnauthorizedException,
} from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import {
  notificationHistoryResponseSchema,
  notificationReadResponseSchema,
  notificationPreferencesSchema,
  pushDeviceRegistrationResponseSchema,
  pushDeviceRemovalResponseSchema,
  type NotificationPreferences,
} from "@goal-app/contracts";
import { notificationJobSchema, queueNames, type QueueJobData } from "@goal-app/jobs";
import { z } from "zod";

import type { AuthPrincipal } from "../auth/auth-principal";
import { SupabaseAdminService } from "../auth/supabase-admin.service";
import { SupabaseUserService } from "../auth/supabase-user.service";
import type { Environment } from "../config/environment";
import { VercelQueuePublisher } from "../platform/queue/vercel-queue.publisher";

type NotificationJob = QueueJobData[typeof queueNames.notifications];
type DataRow = Record<string, unknown>;
type QueueMetadata = { deliveryCount: number; messageId: string; topicName?: string };
type OutboxRow = {
  event_key: string;
  outbox_id: string;
  payload: unknown;
  publish_attempts: number;
};

const preferencePatchSchema = notificationPreferencesSchema.partial();
const retryableTicketErrors = new Set(["MessageRateExceeded", "MISSING_TICKET", "EXPO_ERROR"]);
const preferenceColumns = {
  aiContext: "ai_context",
  allowLiveDuringQuietHours: "allow_live_during_quiet_hours",
  goal: "goal",
  halftimeFulltime: "halftime_fulltime",
  kickoffReminder: "kickoff_reminder",
  lineup: "lineup",
  newsBreaking: "news_breaking",
  quietHoursEnabled: "quiet_hours_enabled",
  quietHoursEnd: "quiet_hours_end",
  quietHoursStart: "quiet_hours_start",
  redCard: "red_card",
  substitution: "substitution",
  timezone: "timezone",
  trendingNews: "trending_news",
  yellowCard: "yellow_card",
} satisfies Record<keyof NotificationPreferences, string>;

const expoTicketSchema = z.object({
  data: z.array(
    z.union([
      z.object({ id: z.string(), status: z.literal("ok") }),
      z.object({
        details: z.object({ error: z.string().optional() }).optional(),
        message: z.string(),
        status: z.literal("error"),
      }),
    ]),
  ),
});

const expoReceiptSchema = z.object({
  data: z.record(
    z.string(),
    z.union([
      z.object({ status: z.literal("ok") }),
      z.object({
        details: z.object({ error: z.string().optional() }).optional(),
        message: z.string(),
        status: z.literal("error"),
      }),
    ]),
  ),
});

function secureEqual(actual: string, expected: string): boolean {
  return timingSafeEqual(
    createHash("sha256").update(actual).digest(),
    createHash("sha256").update(expected).digest(),
  );
}

@Injectable()
export class NotificationsService {
  private readonly logger = new Logger("Notifications");

  constructor(
    @Inject(ConfigService) private readonly config: ConfigService<Environment, true>,
    @Inject(SupabaseAdminService) private readonly supabase: SupabaseAdminService,
    @Inject(SupabaseUserService) private readonly userData: SupabaseUserService,
    @Inject(VercelQueuePublisher) private readonly queue: VercelQueuePublisher,
  ) {}

  async getPreferences(principal: AuthPrincipal) {
    const { data, error } = await this.userData
      .getClient(principal)
      .from("notification_preferences")
      .select("*")
      .eq("user_id", principal.userId)
      .maybeSingle();
    if (error || !data) this.unavailable();
    return notificationPreferencesSchema.parse(this.mapPreferences(data));
  }

  async updatePreferences(input: Partial<NotificationPreferences>, principal: AuthPrincipal) {
    const parsed = preferencePatchSchema.safeParse(input);
    if (!parsed.success) throw new BadRequestException("Invalid notification preferences");
    if (parsed.data.timezone) this.assertTimezone(parsed.data.timezone);
    // Transformed DTOs can have own keys with undefined values for omitted fields.
    const patch: Record<string, boolean | string> = {};
    for (const key of Object.keys(preferenceColumns) as (keyof NotificationPreferences)[]) {
      const value = parsed.data[key];
      if (value !== undefined) patch[preferenceColumns[key]] = value;
    }
    if (!Object.keys(patch).length) return this.getPreferences(principal);
    // The preference patch and its pending deliveries must commit together.
    const { data, error } = await this.userData
      .getClient(principal)
      .rpc("update_my_notification_preferences", { p_patch: patch });
    if (error?.code === "22023") throw new BadRequestException("Invalid notification preferences");
    if (error || !data?.preferences) this.unavailable();
    if (data.rescheduled > 0) await this.dispatchPendingSafely();
    return notificationPreferencesSchema.parse(this.mapPreferences(data.preferences));
  }

  async registerDevice(
    input: {
      expoPushToken: string;
      platform: "ios" | "android";
      timezone: string;
      registrationId?: string;
    },
    principal: AuthPrincipal,
  ) {
    this.assertTimezone(input.timezone);
    const client = this.userData.getClient(principal);
    const { data, error } = await client.rpc(
      input.registrationId ? "register_my_push_device_attempt" : "register_my_push_device",
      {
        ...(input.registrationId ? { p_registration_id: input.registrationId } : {}),
        p_expo_push_token: input.expoPushToken,
        p_platform: input.platform,
        p_timezone: input.timezone,
      },
    );
    if (error) this.unavailable();
    const device = ((data ?? []) as DataRow[])[0];
    if (!device) this.unavailable();
    if (device.wake_dispatcher === true) await this.dispatchPendingSafely();

    return pushDeviceRegistrationResponseSchema.parse({
      deliveryConfigured: Boolean(this.config.get("EXPO_PUSH_ACCESS_TOKEN", { infer: true })),
      device: {
        enabled: device.device_enabled,
        id: device.device_id,
        lastSeenAt: new Date(String(device.device_last_seen_at)).toISOString(),
        platform: device.device_platform,
      },
    });
  }

  async disableMyPushToken(registrationId: string, principal: AuthPrincipal) {
    const { data, error } = await this.userData
      .getClient(principal)
      .rpc("cancel_my_push_registration", { p_registration_id: registrationId });
    if (error || data !== true) this.unavailable();
    return pushDeviceRemovalResponseSchema.parse({ disabled: true });
  }

  async removeDevice(deviceId: string, principal: AuthPrincipal) {
    const { data, error } = await this.userData
      .getClient(principal)
      .rpc("disable_my_push_device", { p_device_id: deviceId });
    if (error?.code === "P0002") throw new NotFoundException("Push device not found");
    if (error) this.unavailable();
    if (!data) throw new NotFoundException("Push device not found");
    return pushDeviceRemovalResponseSchema.parse({ disabled: true });
  }

  async markRead(id: string, principal: AuthPrincipal) {
    const { data, error } = await this.userData
      .getClient(principal)
      .rpc("mark_my_notification_read", { p_notification_id: id });
    if (error) this.unavailable();
    if (data == null) throw new NotFoundException("Notification not found");
    return notificationReadResponseSchema.parse({
      id,
      readAt: new Date(String(data)).toISOString(),
    });
  }

  async listHistory(input: { cursor?: string; limit?: number }, principal: AuthPrincipal) {
    const limit = input.limit ?? 20;
    const client = this.userData.getClient(principal);
    const olderThan = (time: string, id: string) =>
      `inbox_at.lt.${time},and(inbox_at.eq.${time},id.lt.${id})`;
    let query = client
      .from("notifications")
      .select(
        "id,category,fixture_id,title,body,status,read_at,inbox_at,article_id:data->>articleId,analysis_id:data->>analysisId,language:data->>language",
      )
      .eq("user_id", principal.userId)
      .order("inbox_at", { ascending: false })
      .order("id", { ascending: false })
      .limit(limit + 1);
    if (input.cursor) {
      const cursor = this.decodeCursor(input.cursor);
      query = query.or(olderThan(cursor.createdAt, cursor.id));
    }
    const { data, error } = await query;
    if (error) this.unavailable();
    const rows = (data ?? []) as DataRow[];
    const hasMore = rows.length > limit;
    const page = rows.slice(0, limit);
    const last = page.at(-1);
    let unreadCount: number | undefined;
    if (!input.cursor) {
      unreadCount = page.filter((row) => !row.read_at).length;
      if (hasMore && last) {
        // Only count rows outside this page, under the same owner and RLS policies.
        const tail = await client
          .from("notifications")
          .select("id", { head: true, count: "exact" })
          .eq("user_id", principal.userId)
          .is("read_at", null)
          .or(olderThan(String(last.inbox_at), String(last.id)))
          .abortSignal(AbortSignal.timeout(1500))
          .retry(false);
        if (tail.error || tail.count == null) {
          this.logger.warn({ event: "notification_unread_count_unavailable" });
          unreadCount = undefined;
        } else unreadCount += tail.count;
      }
    }
    return notificationHistoryResponseSchema.parse({
      ...(unreadCount !== undefined && { unreadCount }),
      data: page.map((row) => ({
        analysisId:
          row.category === "ai_context" ? z.uuid().safeParse(row.analysis_id).data : undefined,
        articleId: z.uuid().safeParse(row.article_id).data,
        language: row.language === "th" || row.language === "en" ? row.language : undefined,
        body: row.body,
        category: row.category,
        createdAt: new Date(String(row.inbox_at)).toISOString(),
        fixtureId: row.fixture_id,
        id: row.id,
        readAt: row.read_at ? new Date(String(row.read_at)).toISOString() : null,
        status: row.status,
        title: row.title,
      })),
      nextCursor:
        hasMore && last ? this.encodeCursor(String(last.inbox_at), String(last.id)) : null,
    });
  }

  async stageFixtureNotifications(fixtureId: number): Promise<void> {
    await this.publishFixtureFanout(
      fixtureId,
      `fixture:${fixtureId}:sync:${Math.floor(Date.now() / 10_000)}`,
    );
  }

  async stageAiContextNotifications(
    fixtureId: number,
    analysisId: string,
    body: string,
    confidence: number,
  ): Promise<void> {
    if (confidence < 0.75 || body.trim().length === 0) return;
    const fanoutId = randomUUID();
    await this.queue.publish(
      queueNames.notifications,
      {
        analysisId,
        body: body.trim().slice(0, 500),
        confidence,
        correlationId: fanoutId,
        fanoutId,
        fixtureId,
        requestedAt: new Date().toISOString(),
        schemaVersion: 1,
        type: "fanout-ai-context-notifications",
      },
      {
        idempotencyKey: `notification-fanout:ai:${analysisId}`,
        retentionSeconds: 24 * 60 * 60,
      },
    );
  }

  async stageNewsNotifications(articleId: string): Promise<void> {
    const fanoutId = randomUUID();
    await this.queue.publish(
      queueNames.notifications,
      {
        articleId,
        correlationId: fanoutId,
        fanoutId,
        requestedAt: new Date().toISOString(),
        schemaVersion: 1,
        type: "fanout-news-notifications",
      },
      {
        idempotencyKey: `notification-fanout:news:${articleId}`,
        retentionSeconds: 24 * 60 * 60,
      },
    );
  }

  async runCron(authorization?: string) {
    this.authorizeCron(authorization);
    const client = this.supabase.getClient();
    const ownerToken = randomUUID();
    const { data: acquired, error: lockError } = await client.rpc("try_acquire_cron_lock", {
      p_lock_key: "notifications:reconcile",
      p_owner_token: ownerToken,
      p_ttl_seconds: 50,
    });
    if (lockError) this.unavailable();
    if (!acquired) return { skipped: true };
    try {
      const { data: reconciliation, error } = await client.rpc("reconcile_due_notifications");
      if (error) this.unavailable();
      const fanoutsQueued = await this.queueDueFixtureFanouts();
      const outbox = await this.dispatchPending();
      const receiptsQueued = await this.queueReceiptCheck();
      return { fanoutsQueued, outbox, receiptsQueued, reconciliation, skipped: false };
    } finally {
      const { error } = await client.rpc("release_cron_lock", {
        p_lock_key: "notifications:reconcile",
        p_owner_token: ownerToken,
      });
      if (error) this.logger.error({ error: error.message, ownerToken });
    }
  }

  async dispatchPending(limit = 100) {
    const client = this.supabase.getClient();
    const ownerToken = randomUUID();
    const { data: acquired, error: lockError } = await client.rpc("try_acquire_cron_lock", {
      p_lock_key: "dispatcher:notification-outbox",
      p_owner_token: ownerToken,
      p_ttl_seconds: 50,
    });
    if (lockError) this.unavailable();
    if (!acquired) {
      await this.scheduleNextDispatch(15);
      return { attempted: 0, failed: 0, published: 0, skipped: true };
    }
    let attempted = 0;
    let failed = 0;
    let published = 0;
    try {
      const { data, error } = await client.rpc("get_pending_notification_outbox", {
        p_limit: limit,
      });
      if (error) this.unavailable();
      for (const row of (data ?? []) as OutboxRow[]) {
        attempted += 1;
        try {
          const payload = notificationJobSchema.parse(row.payload);
          const result = await this.queue.publish(queueNames.notifications, payload, {
            idempotencyKey: row.event_key,
            retentionSeconds: 24 * 60 * 60,
          });
          const { error: markError } = await client.rpc("mark_notification_outbox_published", {
            p_message_id: result.messageId ?? "accepted-without-message-id",
            p_outbox_id: row.outbox_id,
          });
          if (markError) throw new Error("Notification outbox acknowledgement failed");
          published += 1;
        } catch (cause) {
          failed += 1;
          const message = cause instanceof Error ? cause.message : "Unknown outbox error";
          await client.rpc("record_notification_outbox_failure", {
            p_error_message: message,
            p_outbox_id: row.outbox_id,
          });
          this.logger.warn({
            attempt: row.publish_attempts + 1,
            error: message,
            outboxId: row.outbox_id,
          });
        }
      }
      return { attempted, failed, published, skipped: false };
    } finally {
      await client.rpc("release_cron_lock", {
        p_lock_key: "dispatcher:notification-outbox",
        p_owner_token: ownerToken,
      });
      await this.scheduleNextDispatch();
    }
  }

  // Re-read the earliest due time after each batch. Preferences can move work
  // in either direction, so delayed messages only wake the dispatcher.
  private async scheduleNextDispatch(minimumDelay = 2) {
    const { data, error } = await this.supabase.getClient().rpc("next_notification_dispatch_at");
    if (error) this.unavailable();
    if (typeof data !== "string") return;
    const now = Date.now();
    const delaySeconds = Math.min(
      48 * 3600,
      Math.max(minimumDelay, Math.ceil((Date.parse(data) - now) / 1000)),
    );
    const wakeAt = Math.floor(now / 1000) + delaySeconds;
    await this.queue.publish(
      queueNames.notifications,
      {
        type: "dispatch-notifications",
        correlationId: randomUUID(),
        requestedAt: new Date(now).toISOString(),
        schemaVersion: 1,
      },
      {
        delaySeconds,
        retentionSeconds: delaySeconds + 3600,
        idempotencyKey: `notification-dispatch:${wakeAt}`,
      },
    );
  }

  async process(job: NotificationJob): Promise<void> {
    if (job.type === "dispatch-notifications") {
      await this.dispatchPending();
      return;
    }
    if (job.type === "fanout-news-notifications") {
      await this.processNewsFanout(job);
      return;
    }
    if (
      job.type === "fanout-fixture-notifications" ||
      job.type === "fanout-ai-context-notifications"
    ) {
      await this.processNotificationFanout(job);
      return;
    }
    if (job.type === "check-push-receipts") {
      await this.processReceipts(job.receiptIds);
      return;
    }
    const client = this.supabase.getClient();
    const { data, error } = await client.rpc("claim_notification", {
      p_generation_id: job.generationId,
      p_notification_id: job.notificationId,
    });
    if (error) this.unavailable();
    const notification = ((data ?? []) as DataRow[])[0];
    if (!notification) {
      // A previous worker may have lost the response after claiming this job.
      // Never acknowledge its retry until that lease has expired or been settled.
      const { data: current, error: statusError } = await client
        .from("notifications")
        .select("status")
        .eq("id", job.notificationId)
        .eq("generation_id", job.generationId)
        .maybeSingle();
      if (statusError) this.unavailable();
      if (current?.status === "sending")
        throw new ServiceUnavailableException("Push delivery in progress");
      return;
    }

    try {
      // If the worker failed after recording Expo's tickets, repair the parent
      // without sending the same notification to every device a second time.
      const { data: previous, error: acceptedError } = await client
        .from("notification_deliveries")
        .select("device_id,ticket_status,expo_ticket_id,receipt_checked_at,error_code")
        .eq("notification_id", job.notificationId)
        .limit(100);
      if (acceptedError) this.unavailable();
      const accepted = (previous ?? []).filter((row) => row.ticket_status === "ok");
      const pendingIds = accepted.flatMap((row) =>
        row.expo_ticket_id && !row.receipt_checked_at ? [row.expo_ticket_id] : [],
      );
      const retryIds = new Set(
        (previous ?? [])
          .filter(
            (row) => row.ticket_status === "error" && retryableTicketErrors.has(row.error_code),
          )
          .map((row) => row.device_id),
      );
      if (previous?.length && !retryIds.size) {
        if (accepted.length) await this.markAccepted(job, pendingIds);
        else await this.markRejected(job);
        return;
      }
      const [{ data: preference, error: preferenceError }, { data: follow, error: followError }] =
        await Promise.all([
          client
            .from("notification_preferences")
            .select("*")
            .eq("user_id", notification.user_id)
            .maybeSingle(),
          notification.fixture_id
            ? client
                .from("match_follows")
                .select("fixture_id,notifications_enabled")
                .eq("user_id", notification.user_id)
                .eq("fixture_id", notification.fixture_id)
                .maybeSingle()
            : Promise.resolve({ data: null, error: null }),
        ]);
      if (preferenceError || followError || !preference) this.unavailable();
      // Quiet hours can hold a story after its retraction or the last matching unfollow.
      let newsEligible = true;
      if (notification.category === "breaking_news" || notification.category === "trending_news") {
        const check = await client.rpc("can_deliver_news_notification", {
          p_notification_id: job.notificationId,
          p_generation_id: job.generationId,
        });
        if (check.error || typeof check.data !== "boolean") this.unavailable();
        newsEligible = check.data;
      }
      if (
        !newsEligible ||
        !this.categoryEnabled(String(notification.category), preference as DataRow) ||
        (notification.fixture_id && (!follow || !follow.notifications_enabled))
      ) {
        if (accepted.length) {
          await this.markAccepted(job, pendingIds);
          return;
        }
        const { error: suppressError } = await client
          .from("notifications")
          .update({
            error_code: newsEligible ? "PREFERENCE_DISABLED" : "NEWS_OBSOLETE",
            status: "suppressed",
          })
          .eq("id", job.notificationId)
          .eq("generation_id", job.generationId);
        if (suppressError) this.unavailable();
        return;
      }

      const { data: eligible, error: deviceError } = await client
        .from("push_devices")
        .select("id,expo_push_token,last_seen_at,platform")
        .eq("user_id", notification.user_id)
        .eq("enabled", true)
        .is("invalidated_at", null)
        .order("last_seen_at", { ascending: false })
        .limit(10);
      if (deviceError) this.unavailable();
      const devices = (eligible ?? []).filter(
        (device) => !previous?.length || retryIds.has(device.id),
      );
      // A missing delivery credential is an inbox-only installation. Do not
      // retry new alerts until they are stale or rewrite earlier Expo attempts.
      const inboxOnly =
        !previous?.length && !this.config.get("EXPO_PUSH_ACCESS_TOKEN", { infer: true });
      if (devices.length === 0 || inboxOnly) {
        if (accepted.length) {
          await this.markAccepted(job, pendingIds);
          return;
        }
        const { error: suppressError } = await client
          .from("notifications")
          .update({
            status: "suppressed",
            error_code: devices.length ? "PUSH_NOT_CONFIGURED" : "NO_DEVICE",
          })
          .eq("id", job.notificationId)
          .eq("generation_id", job.generationId)
          .eq("status", "sending");
        if (suppressError) this.unavailable();
        if (devices.length)
          this.logger.warn({ status: "push_not_configured", notificationId: job.notificationId });
        return;
      }

      const response = await this.expoRequest(
        "/push/send",
        devices.map((device) => ({
          body: notification.body,
          ...(device.platform === "android" ? { channelId: "match-updates" } : {}),
          data: {
            ...(notification.data as object),
            category: notification.category,
            notificationId: job.notificationId,
          },
          sound: "default",
          title: notification.title,
          to: device.expo_push_token,
        })),
      );
      const tickets = expoTicketSchema.parse(response).data;
      const deliveryRows = devices.map((device, index) => {
        const ticket = tickets[index];
        return {
          device_id: device.id,
          device_last_seen_at: device.last_seen_at,
          created_at: new Date().toISOString(),
          receipt_status: null,
          receipt_checked_at: null,
          error_code: !ticket
            ? "MISSING_TICKET"
            : ticket.status === "error"
              ? (ticket.details?.error ?? "EXPO_ERROR")
              : null,
          error_message: ticket?.status === "error" ? ticket.message : null,
          expo_ticket_id: ticket?.status === "ok" ? ticket.id : null,
          notification_id: job.notificationId,
          ticket_status: ticket?.status ?? "error",
        };
      });
      const { error: deliveryError } = await client
        .from("notification_deliveries")
        .upsert(deliveryRows, { onConflict: "notification_id,device_id" });
      if (deliveryError) this.unavailable();
      const ids = deliveryRows.flatMap((row) => (row.expo_ticket_id ? [row.expo_ticket_id] : []));
      const unchecked = [...pendingIds, ...ids];
      if (deliveryRows.some((row) => row.error_code && retryableTicketErrors.has(row.error_code))) {
        await this.scheduleReceiptsSafely(job.notificationId, unchecked);
        throw new ServiceUnavailableException("Some Expo tickets need a retry");
      }
      if (!ids.length && !accepted.length) await this.markRejected(job);
      else await this.markAccepted(job, unchecked);
    } catch (cause) {
      await client
        .from("notifications")
        .update({ error_code: "DELIVERY_FAILED", status: "failed" })
        .eq("id", job.notificationId)
        .eq("generation_id", job.generationId)
        .eq("status", "sending");
      throw cause;
    }
  }

  private async markRejected(job: Extract<NotificationJob, { type: "send-notification" }>) {
    const { error } = await this.supabase
      .getClient()
      .from("notifications")
      .update({ status: "failed", error_code: "EXPO_REJECTED" })
      .eq("id", job.notificationId)
      .eq("generation_id", job.generationId);
    if (error) this.unavailable();
    this.logger.warn({ status: "expo_rejected", notificationId: job.notificationId });
  }

  private async markAccepted(
    job: Extract<NotificationJob, { type: "send-notification" }>,
    ids: string[],
  ): Promise<void> {
    const { error } = await this.supabase
      .getClient()
      .from("notifications")
      .update({ error_code: null, sent_at: new Date().toISOString(), status: "sent" })
      .eq("id", job.notificationId)
      .eq("generation_id", job.generationId);
    if (error) this.unavailable();
    await this.scheduleReceiptsSafely(job.notificationId, ids);
  }

  private async scheduleReceiptsSafely(notificationId: string, ids: string[]): Promise<void> {
    if (!ids.length) return;
    // Persisted tickets are also picked up by reconciliation if the queue is down.
    try {
      await this.publishReceiptCheck(ids, 15 * 60);
    } catch {
      this.logger.warn({ status: "receipt_check_pending", notificationId });
    }
  }

  async recordDeadLetter(payload: unknown, metadata: QueueMetadata, cause: unknown): Promise<void> {
    const parsed = notificationJobSchema.safeParse(payload);
    let key = `invalid:${metadata.messageId}`;
    if (parsed.success) {
      if (parsed.data.type === "send-notification") {
        key = `notification:${parsed.data.notificationId}:${parsed.data.generationId}`;
      } else if (parsed.data.type === "dispatch-notifications") {
        key = `notification-dispatch:${parsed.data.correlationId}`;
      } else if (parsed.data.type === "check-push-receipts") {
        key = `notification-receipts:${createHash("sha256").update(parsed.data.receiptIds.join(",")).digest("hex")}`;
      } else {
        key = `notification-fanout:${parsed.data.fanoutId}:${parsed.data.afterUserId ?? "start"}`;
      }
    }
    const { error } = await this.supabase.getClient().rpc("record_notification_dead_letter", {
      p_delivery_count: metadata.deliveryCount,
      p_error_message: cause instanceof Error ? cause.message : "Unknown notification error",
      p_idempotency_key: key,
      p_message_id: metadata.messageId,
      p_payload: payload,
    });
    if (error) this.unavailable();
  }

  private async publishFixtureFanout(
    fixtureId: number,
    idempotencyKey: string,
    delaySeconds = 0,
  ): Promise<void> {
    const fanoutId = randomUUID();
    await this.queue.publish(
      queueNames.notifications,
      {
        correlationId: fanoutId,
        fanoutId,
        fixtureId,
        requestedAt: new Date().toISOString(),
        schemaVersion: 1,
        type: "fanout-fixture-notifications",
      },
      {
        idempotencyKey: `notification-fanout:${idempotencyKey}`,
        delaySeconds,
        retentionSeconds: delaySeconds + 3600,
      },
    );
  }

  async scheduleFollowReminder(fixtureId: number): Promise<void> {
    try {
      await this.queueDueFixtureFanouts(fixtureId);
    } catch {
      // Saving the follow has committed. Keep the user's selection even if
      // the queue is temporarily down and let reconciliation recover it.
      this.logger.warn({ status: "kickoff_schedule_pending", fixtureId });
    }
  }

  private async queueDueFixtureFanouts(followedId?: number): Promise<number> {
    const { data, error } = await this.supabase
      .getClient()
      .rpc("notification_fixture_schedule", { p_fixture_id: followedId ?? null });
    if (error) this.unavailable();
    const rows = (data ?? []) as DataRow[];
    for (let offset = 0; offset < rows.length; offset += 10) {
      await Promise.all(
        rows.slice(offset, offset + 10).map(async (row) => {
          const fixtureId = Number(row.fixture_id);
          const startsAt = Date.parse(String(row.starts_at));
          const now = Date.now();
          if (row.state_code === "NS" && startsAt > now) {
            const delay = Math.max(0, Math.ceil((startsAt - now) / 1000) - 15 * 60);
            // A new follower in the last few minutes may arrive after the first
            // fan-out. The database also deduplicates per user and kickoff.
            const key =
              delay > 0
                ? `kickoff:${fixtureId}:${startsAt}`
                : `kickoff:${fixtureId}:${startsAt}:${randomUUID()}`;
            await this.publishFixtureFanout(fixtureId, key, delay);
          } else if (followedId === undefined) {
            await this.publishFixtureFanout(
              fixtureId,
              `fixture:${fixtureId}:cron:${Math.floor(now / 60000)}`,
            );
          }
        }),
      );
    }
    return rows.length;
  }

  private async processNotificationFanout(
    job: Extract<
      NotificationJob,
      { type: "fanout-ai-context-notifications" | "fanout-fixture-notifications" }
    >,
  ): Promise<void> {
    const client = this.supabase.getClient();
    let query = client
      .from("match_follows")
      .select("user_id")
      .eq("fixture_id", job.fixtureId)
      .eq("notifications_enabled", true)
      .order("user_id", { ascending: true })
      .limit(251);
    if (job.afterUserId) query = query.gt("user_id", job.afterUserId);
    const { data, error } = await query;
    if (error) this.unavailable();
    const userIds = (data ?? []).slice(0, 250).map((row) => row.user_id);
    if (userIds.length === 0) return;

    const { error: stageError } =
      job.type === "fanout-fixture-notifications"
        ? await client.rpc("stage_fixture_notifications", {
            p_fixture_id: job.fixtureId,
            p_user_ids: userIds,
          })
        : await client.rpc("stage_ai_context_notifications", {
            p_analysis_id: job.analysisId,
            p_body: job.body,
            p_confidence: job.confidence,
            p_fixture_id: job.fixtureId,
            p_user_ids: userIds,
          });
    if (stageError) this.unavailable();
    await this.dispatchPending();

    if ((data ?? []).length > 250) {
      const afterUserId = userIds.at(-1);
      if (!afterUserId) return;
      const continuation = { ...job, afterUserId, requestedAt: new Date().toISOString() };
      await this.queue.publish(queueNames.notifications, continuation, {
        idempotencyKey: `notification-fanout:${job.fanoutId}:${afterUserId}`,
        retentionSeconds: 24 * 60 * 60,
      });
    }
  }

  private async processNewsFanout(
    job: Extract<NotificationJob, { type: "fanout-news-notifications" }>,
  ): Promise<void> {
    const client = this.supabase.getClient();
    const { data, error } = await client.rpc("get_news_notification_user_ids", {
      p_after_user_id: job.afterUserId ?? null,
      p_article_id: job.articleId,
      p_limit: 251,
    });
    if (error) this.unavailable();
    const userIds = ((data ?? []) as DataRow[]).slice(0, 250).map((row) => String(row.user_id));
    if (userIds.length === 0) return;
    const { error: stageError } = await client.rpc("stage_news_notifications", {
      p_article_id: job.articleId,
      p_user_ids: userIds,
    });
    if (stageError) this.unavailable();
    await this.dispatchPending();

    if ((data ?? []).length > 250) {
      const afterUserId = userIds.at(-1);
      if (!afterUserId) return;
      await this.queue.publish(
        queueNames.notifications,
        { ...job, afterUserId, requestedAt: new Date().toISOString() },
        {
          idempotencyKey: `notification-fanout:${job.fanoutId}:${afterUserId}`,
          retentionSeconds: 24 * 60 * 60,
        },
      );
    }
  }

  private async queueReceiptCheck(): Promise<number> {
    const now = Date.now();
    const { data, error } = await this.supabase
      .getClient()
      .from("notification_deliveries")
      .select("expo_ticket_id")
      .not("expo_ticket_id", "is", null)
      .eq("ticket_status", "ok")
      .is("receipt_checked_at", null)
      .gte("created_at", new Date(now - 24 * 60 * 60_000).toISOString())
      .lte("created_at", new Date(now - 15 * 60_000).toISOString())
      .order("created_at", { ascending: true })
      .limit(1000);
    if (error) this.unavailable();
    const receiptIds = (data ?? []).flatMap((row) =>
      row.expo_ticket_id ? [row.expo_ticket_id] : [],
    );
    for (let i = 0; i < receiptIds.length; i += 100) {
      await this.publishReceiptCheck(receiptIds.slice(i, i + 100), 0);
    }
    return receiptIds.length;
  }

  private async publishReceiptCheck(receiptIds: string[], delaySeconds: number): Promise<void> {
    const fingerprint = createHash("sha256")
      .update([...receiptIds].sort().join(","))
      .digest("hex");
    await this.queue.publish(
      queueNames.notifications,
      {
        correlationId: randomUUID(),
        receiptIds,
        requestedAt: new Date().toISOString(),
        schemaVersion: 1,
        type: "check-push-receipts",
      },
      {
        idempotencyKey: `notification-receipts:${fingerprint}`,
        delaySeconds,
        retentionSeconds: delaySeconds + 2 * 60 * 60,
      },
    );
  }

  private async processReceipts(receiptIds: string[]): Promise<void> {
    const client = this.supabase.getClient();
    // Queue retries may include already-acknowledged tickets or registrations
    // removed since the job was created. Expo only keeps receipts for 24 hours.
    const { data, error: readError } = await client
      .from("notification_deliveries")
      .select("expo_ticket_id")
      .eq("ticket_status", "ok")
      .is("receipt_checked_at", null)
      .gte("created_at", new Date(Date.now() - 24 * 60 * 60_000).toISOString())
      .in("expo_ticket_id", receiptIds);
    if (readError) this.unavailable();
    const ids = (data ?? []).flatMap((row) => (row.expo_ticket_id ? [row.expo_ticket_id] : []));
    if (!ids.length) return;
    const receipts = expoReceiptSchema.parse(
      await this.expoRequest("/push/getReceipts", { ids }),
    ).data;
    let pending = 0;
    for (const ticketId of ids) {
      const receipt = Object.hasOwn(receipts, ticketId) ? receipts[ticketId] : undefined;
      if (!receipt) {
        pending++;
        continue;
      }
      const { error } = await client
        .from("notification_deliveries")
        .update({
          error_code: receipt.status === "error" ? (receipt.details?.error ?? "EXPO_ERROR") : null,
          error_message: receipt.status === "error" ? receipt.message : null,
          receipt_checked_at: new Date().toISOString(),
          receipt_status: receipt.status,
        })
        .eq("expo_ticket_id", ticketId)
        .eq("ticket_status", "ok")
        .is("receipt_checked_at", null);
      if (error) this.unavailable();
    }
    if (pending)
      throw new ServiceUnavailableException(`Expo receipts pending for ${pending} tickets`);
  }

  private async expoRequest(path: string, body: unknown): Promise<unknown> {
    const accessToken = this.config.get("EXPO_PUSH_ACCESS_TOKEN", { infer: true });
    if (!accessToken) throw new ServiceUnavailableException("Expo push is not configured");
    let response: Response;
    try {
      response = await fetch(`${this.config.get("EXPO_PUSH_BASE_URL", { infer: true })}${path}`, {
        body: JSON.stringify(body),
        headers: {
          accept: "application/json",
          authorization: `Bearer ${accessToken}`,
          "content-type": "application/json",
        },
        method: "POST",
        signal: AbortSignal.timeout(this.config.get("EXPO_PUSH_TIMEOUT_MS", { infer: true })),
      });
    } catch (cause) {
      throw new ServiceUnavailableException(
        cause instanceof Error
          ? `Expo push request failed: ${cause.message}`
          : "Expo push request failed",
      );
    }
    if (!response.ok)
      throw new ServiceUnavailableException(`Expo push returned ${response.status}`);
    return response.json();
  }

  private mapPreferences(row: DataRow) {
    return {
      ...Object.fromEntries(
        Object.entries(preferenceColumns).map(([key, column]) => [key, row[column]]),
      ),
      quietHoursEnd: String(row.quiet_hours_end).slice(0, 5),
      quietHoursStart: String(row.quiet_hours_start).slice(0, 5),
    };
  }

  private categoryEnabled(category: string, row: DataRow): boolean {
    const preferenceByCategory: Record<string, keyof DataRow> = {
      ai_context: "ai_context",
      breaking_news: "news_breaking",
      fulltime: "halftime_fulltime",
      goal: "goal",
      halftime: "halftime_fulltime",
      kickoff_reminder: "kickoff_reminder",
      lineup: "lineup",
      red_card: "red_card",
      score_correction: "goal",
      substitution: "substitution",
      trending_news: "trending_news",
      yellow_card: "yellow_card",
    };
    const key = preferenceByCategory[category];
    return key ? Boolean(row[key]) : false;
  }

  private assertTimezone(value: string): void {
    try {
      new Intl.DateTimeFormat("en", { timeZone: value }).format();
    } catch {
      throw new BadRequestException("Timezone is not recognized");
    }
  }

  private authorizeCron(authorization?: string): void {
    const secret = this.config.get("CRON_SECRET", { infer: true });
    if (!secret || !authorization || !secureEqual(authorization, `Bearer ${secret}`)) {
      throw new UnauthorizedException("Invalid cron authorization");
    }
  }

  private async dispatchPendingSafely(): Promise<void> {
    try {
      await this.dispatchPending();
    } catch (cause) {
      this.logger.warn({
        error: cause instanceof Error ? cause.message : "Unknown notification outbox error",
        status: "outbox_pending",
      });
    }
  }

  private encodeCursor(createdAt: string, id: string): string {
    return Buffer.from(JSON.stringify({ createdAt, id })).toString("base64url");
  }

  private decodeCursor(value: string): { createdAt: string; id: string } {
    try {
      return z
        .object({ createdAt: z.iso.datetime({ offset: true }), id: z.uuid() })
        .parse(JSON.parse(Buffer.from(value, "base64url").toString("utf8")));
    } catch {
      throw new BadRequestException("Notification cursor is invalid");
    }
  }

  private unavailable(): never {
    throw new ServiceUnavailableException("Notification service is unavailable");
  }
}
