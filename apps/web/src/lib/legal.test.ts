import { afterEach, beforeEach, expect, it, vi } from "vitest";

beforeEach(() => {
  vi.resetModules();
  vi.stubEnv("NEXT_PUBLIC_APP_ENV", "prod");
  vi.stubEnv("LEGAL_ENTITY_NAME", "MOCK ONLY Goal");
  vi.stubEnv("LEGAL_ENTITY_ADDRESS", "MOCK ONLY Bangkok");
  vi.stubEnv("LEGAL_PRIVACY_EFFECTIVE_DATE", "2099-01-01");
  vi.stubEnv("LEGAL_PRIVACY_REVIEW_DATE", "2099-01-01");
});

afterEach(() => vi.unstubAllEnvs());

it("renders configured mock deployments as drafts", async () => {
  const { legalIdentity } = await import("./legal");
  expect(legalIdentity).toMatchObject({ isMock: true, isReviewed: false });
});

it("keeps the production guard for missing legal settings", async () => {
  vi.stubEnv("LEGAL_ENTITY_ADDRESS", " ");
  await expect(import("./legal")).rejects.toThrow("LEGAL_ENTITY_ADDRESS");
});
