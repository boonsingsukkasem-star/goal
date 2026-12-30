import { Inject, Injectable, UnauthorizedException } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { z } from "zod";

import type { Environment } from "../config/environment";
import type { AuthPrincipal } from "./auth-principal";
import { writeStructuredLog } from "../common/http/structured-log";
import { SupabasePublicService } from "./supabase-public.service";

const claimsSchema = z.object({
  app_metadata: z
    .object({ providers: z.array(z.enum(["email", "facebook", "google", "apple"])).optional() })
    .optional(),
  email: z.email(),
  aud: z.union([
    z.literal("authenticated"),
    z.array(z.string()).refine((aud) => aud.includes("authenticated")),
  ]),
  iss: z.string(),
  nbf: z.number().optional(),
  exp: z.number().int().positive(),
  role: z.literal("authenticated"),
  sub: z.uuid(),
});

@Injectable()
export class SupabaseJwtService {
  private readonly issuer: string | null;
  constructor(
    @Inject(ConfigService) config: ConfigService<Environment, true>,
    @Inject(SupabasePublicService) private readonly supabase: SupabasePublicService,
  ) {
    const url = config.get("SUPABASE_URL", { infer: true });
    this.issuer = url ? `${url.replace(/\/$/, "")}/auth/v1` : null;
  }

  async verify(token: string): Promise<AuthPrincipal> {
    if (!this.issuer) {
      throw new UnauthorizedException("Authentication is not configured");
    }

    try {
      // The Supabase SDK verifies the signature using the project's cached JWKS.
      const { data, error } = await this.supabase.getClient().auth.getClaims(token);
      if (error || !data) throw error ?? new Error("Missing verified claims");
      const claims = claimsSchema.parse(data.claims);
      const now = Math.floor(Date.now() / 1000);
      if (
        claims.iss !== this.issuer ||
        claims.exp <= now ||
        (claims.nbf !== undefined && claims.nbf > now)
      ) {
        throw new Error("Invalid token scope or lifetime");
      }
      return {
        accessToken: token,
        email: claims.email,
        expiresAt: claims.exp,
        providers: claims.app_metadata?.providers ?? ["email"],
        userId: claims.sub,
      };
    } catch (cause) {
      // Classify verification failures without logging JWTs, claims or provider bodies.
      writeStructuredLog("warn", "SupabaseAuth", {
        event: "token_verification_failed",
        reason: cause instanceof Error ? cause.name : "UnknownError",
      });
      throw new UnauthorizedException("Invalid or expired access token");
    }
  }
}
