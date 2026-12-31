"use client";

import { createContext, useContext } from "react";
import type { MatchView } from "../match-ai-link";

// The fan panel and related stories follow the visible tab, including a newer
// analysis selected after the original server render.
export const MatchViewContext = createContext<MatchView>({ tab: "overview", language: "th" });
export function useMatchView() {
  return useContext(MatchViewContext);
}
