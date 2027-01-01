import { ApiRequestError, MemberChangedError } from "@goal-app/api-client";
import { defaultTimeZone } from "@goal-app/config";
import { useFocusEffect } from "expo-router";
import { useCallback, useEffect, useRef, useState } from "react";
import { AppState } from "react-native";

type Result = {
  status: "queued" | "running" | "completed" | "failed" | null;
  failureReason?: "service_unavailable" | "generation_failed";
};

export type AiIssue =
  | "profile-missing"
  | "expired"
  | "missing"
  | "quota"
  | "unavailable"
  | "failed"
  | "timeout"
  | "read"
  | "request";

export function aiIssue(error: unknown, submitting = false): AiIssue {
  if (error instanceof MemberChangedError) return "expired";
  if (error instanceof ApiRequestError) {
    if (error.status === 401 || error.status === 403) return "expired";
    if (error.status === 404) return "missing";
    if (submitting && error.status === 429) return "quota";
    if (submitting && error.status === 503) return "unavailable";
  }
  return submitting ? "request" : "read";
}

export function aiTimestamp(iso: string, en: boolean) {
  return (
    new Date(iso).toLocaleString(en ? "en-GB" : "th-TH", {
      timeZone: defaultTimeZone,
      dateStyle: "medium",
      timeStyle: "short",
    }) + (en ? " (Bangkok)" : " น. (เวลาไทย)")
  );
}

// A timed-out POST may already have reserved a job. Never retry one automatically.
export function useAiSubmission(resultIssue: AiIssue | null) {
  const active = useRef<AbortController | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [issue, setIssue] = useState<AiIssue | null>(null);
  const [quota, setQuota] = useState<number | null>(null);
  useEffect(() => {
    // A provider refusal may return the reservation. Its provisional balance is no longer reliable.
    if (resultIssue === "expired" || resultIssue === "unavailable" || resultIssue === "failed")
      setQuota(null);
  }, [resultIssue]);
  useEffect(
    () => () => {
      active.current?.abort();
      active.current = null;
    },
    [],
  );
  async function submit<T extends { quotaRemaining: number }>(
    post: (signal: AbortSignal) => Promise<T>,
    accepted: (job: T) => void,
  ) {
    if (active.current) return;
    const controller = new AbortController();
    active.current = controller;
    setSubmitting(true);
    setIssue(null);
    setQuota(null);
    const timer = setTimeout(() => controller.abort(), 30_000);
    try {
      const cancelled = new Promise<never>((_, reject) => {
        controller.signal.addEventListener(
          "abort",
          () => reject(new Error("Request interrupted")),
          { once: true },
        );
      });
      const job = await Promise.race([post(controller.signal), cancelled]);
      if (active.current !== controller) return;
      setQuota(job.quotaRemaining);
      accepted(job);
    } catch (error) {
      if (active.current === controller) setIssue(aiIssue(error, true));
    } finally {
      clearTimeout(timer);
      if (active.current === controller) {
        active.current = null;
        setSubmitting(false);
      }
    }
  }
  return { submit, submitting, issue, quota, clearIssue: () => setIssue(null) };
}

export function useAiResult<T extends Result>(read: ((signal: AbortSignal) => Promise<T>) | null) {
  const [revision, setRevision] = useState(0);
  const [result, setResult] = useState<T | null>(null);
  const [lastCompleted, setLastCompleted] = useState<T | null>(null);
  const [issue, setIssue] = useState<AiIssue | null>(null);
  const [pending, setPending] = useState(Boolean(read));
  const [foreground, setForeground] = useState(AppState.currentState !== "background");
  useEffect(() => {
    const subscription = AppState.addEventListener("change", (state) =>
      setForeground(state === "active"),
    );
    return () => subscription.remove();
  }, []);
  useFocusEffect(
    useCallback(() => {
      if (!read) {
        setResult(null);
        setLastCompleted(null);
        setIssue(null);
        setPending(false);
        return;
      }
      if (!foreground) return;
      const controller = new AbortController();
      const { signal } = controller;
      let timer: ReturnType<typeof setTimeout>;
      function stop() {
        controller.abort();
        clearTimeout(timer);
        clearTimeout(deadline);
      }
      const deadline = setTimeout(() => {
        stop();
        setPending(false);
        setIssue("timeout");
      }, 180_000);
      setIssue(null);
      setPending(true);
      const poll = async () => {
        try {
          const response = await read(signal);
          if (signal.aborted) return;
          setResult(response);
          if (response.status === "queued" || response.status === "running") {
            timer = setTimeout(poll, 5_000);
            return;
          }
          if (response.status === "completed") setLastCompleted(response);
          if (response.status === "failed")
            setIssue(response.failureReason === "service_unavailable" ? "unavailable" : "failed");
        } catch (error) {
          if (signal.aborted) return;
          const kind = aiIssue(error);
          setIssue(kind);
          if (kind === "missing" || kind === "expired") {
            setResult(null);
            setLastCompleted(null);
          }
        }
        clearTimeout(deadline);
        setPending(false);
      };
      void poll();
      return stop;
    }, [read, revision, foreground]),
  );
  const refresh = () => {
    setPending(true);
    setRevision((value) => value + 1);
  };
  return { result, lastCompleted, pending, issue, refresh };
}
