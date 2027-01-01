import { ApiRequestError } from "@goal-app/api-client";
import * as Notifications from "expo-notifications";
import { router } from "expo-router";
import { useEffect, useMemo, useRef } from "react";
import { AppState, Platform } from "react-native";

import { goalApi } from "@/lib/api";
import { useAuth } from "@/lib/auth/auth-context";
import { openNotification } from "@/lib/route-ids";

const backoff = [5_000, 15_000, 60_000];

// Keep only notification IDs in memory, bound to one resolved auth session owner.
export function useNotificationReads(onRead?: (id: string, readAt: string) => void) {
  const { session, loading } = useAuth();
  const owner = !loading ? session?.user.id : undefined;
  const queue = useMemo(() => new Set<string>(), [owner]);
  const submit = useRef<(id: string) => Promise<void>>(async () => undefined);
  const callback = useRef(onRead);
  callback.current = onRead;

  useEffect(() => {
    if (!owner || !session?.access_token) return;
    const authorization = `Bearer ${session.access_token}`;
    let active = true;
    let foreground = AppState.currentState !== "background";
    const timers = new Map<string, ReturnType<typeof setTimeout>>();
    const requests = new Map<string, AbortController>();
    async function send(id: string, attempt = 0): Promise<void> {
      if (!active || requests.has(id)) return;
      clearTimeout(timers.get(id));
      timers.delete(id);
      queue.add(id);
      if (!foreground) return;
      const controller = new AbortController();
      requests.set(id, controller);
      const timeout = setTimeout(() => controller.abort(), 15_000);
      try {
        const cancelled = new Promise<never>((_, reject) => {
          controller.signal.addEventListener(
            "abort",
            () => reject(new Error("Read request cancelled")),
            { once: true },
          );
        });
        const result = await Promise.race([
          goalApi.markMyNotificationRead(id, {
            signal: controller.signal,
            headers: { Authorization: authorization },
          }),
          cancelled,
        ]);
        if (!active) return;
        queue.delete(id);
        callback.current?.(id, result.readAt);
      } catch (error) {
        if (!active) return;
        const status = error instanceof ApiRequestError ? error.status : null;
        if (status !== null && status >= 400 && status < 500 && ![401, 408, 429].includes(status)) {
          queue.delete(id);
        } else if (status !== 401 && attempt < backoff.length) {
          timers.set(
            id,
            setTimeout(() => void send(id, attempt + 1).catch(() => undefined), backoff[attempt]),
          );
        }
        throw error;
      } finally {
        clearTimeout(timeout);
        requests.delete(id);
      }
    }
    submit.current = send;
    function flush() {
      for (const id of queue) void send(id).catch(() => undefined);
    }
    flush();
    const listener = AppState.addEventListener("change", (state) => {
      foreground = state === "active";
      if (foreground) flush();
    });
    return () => {
      active = false;
      submit.current = async () => undefined;
      listener.remove();
      for (const timer of timers.values()) clearTimeout(timer);
      for (const request of requests.values()) request.abort();
    };
  }, [owner, queue, session]);
  return submit;
}

export function NotificationLifecycle() {
  const handledNotification = useRef<string | null>(null);
  const { loading, session } = useAuth();
  const owner = useRef(session?.user.id);
  owner.current = session?.user.id;
  const reads = useNotificationReads();
  useEffect(() => {
    if (Platform.OS === "web" || loading) return;
    let active = true;
    const initialOwner = owner.current;
    let liveResponse = false;
    const open = (response: Notifications.NotificationResponse | null) => {
      if (!active || !response) return;
      const request = response.notification.request;
      if (handledNotification.current === request.identifier) return;
      handledNotification.current = request.identifier;
      router.push(openNotification(request.content.data, reads.current));
      void Notifications.clearLastNotificationResponseAsync().catch(() => undefined);
    };
    const subscription = Notifications.addNotificationResponseReceivedListener((response) => {
      liveResponse = true;
      open(response);
    });
    void Notifications.getLastNotificationResponseAsync()
      .then((response) => {
        if (!active || liveResponse || !response) return;
        if (initialOwner !== owner.current) {
          void Notifications.clearLastNotificationResponseAsync().catch(() => undefined);
          return;
        }
        open(response);
      })
      .catch(() => undefined);
    return () => {
      active = false;
      subscription.remove();
    };
  }, [loading, reads]);
  return null;
}
