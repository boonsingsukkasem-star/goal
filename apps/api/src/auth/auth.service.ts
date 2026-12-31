import { createHash } from "node:crypto";

import {
  updateProfileSchema,
  type DeleteAccountResponse,
  type UserProfile,
} from "@goal-app/contracts";
import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from "@nestjs/common";

import type { AuthPrincipal } from "./auth-principal";
import { AppleTokenRevocationService } from "./apple-token-revocation.service";
import { SupabaseAdminService } from "./supabase-admin.service";
import { SupabaseUserService } from "./supabase-user.service";

interface ProfileRow {
  avatar_url: string | null;
  created_at: string;
  display_name: string | null;
  locale: string;
  timezone: string;
  updated_at: string;
  user_id: string;
}

const profileColumns = "user_id,display_name,avatar_url,locale,timezone,created_at,updated_at";
const editableColumns = {
  displayName: "display_name",
  avatarUrl: "avatar_url",
  locale: "locale",
  timezone: "timezone",
} as const;

@Injectable()
export class AuthService {
  constructor(
    @Inject(SupabaseAdminService) private readonly supabase: SupabaseAdminService,
    @Inject(SupabaseUserService) private readonly userData: SupabaseUserService,
    @Inject(AppleTokenRevocationService) private readonly apple: AppleTokenRevocationService,
  ) {}

  async getProfile(principal: AuthPrincipal): Promise<UserProfile> {
    return this.toProfile(
      principal,
      await this.readProfile(principal, this.userData.getClient(principal)),
    );
  }

  private async readProfile(
    principal: AuthPrincipal,
    client: ReturnType<SupabaseUserService["getClient"]>,
  ) {
    const { data, error } = await client
      .from("profiles")
      .select(profileColumns)
      .eq("user_id", principal.userId)
      .maybeSingle<ProfileRow>();
    if (error) throw new ServiceUnavailableException("Unable to load account profile");
    if (!data) throw new NotFoundException("Account profile was not found");
    return data;
  }

  async updateProfile(principal: AuthPrincipal, input: unknown): Promise<UserProfile> {
    const parsed = updateProfileSchema.safeParse(input);
    if (!parsed.success) throw new BadRequestException("Invalid profile changes");
    if (parsed.data.ownerId !== principal.userId) throw new ConflictException("Account changed");
    const client = this.userData.getClient(principal);
    // Retry once only after a confirmed zero-row update. Re-check each field
    // against the new row before merging edits to unrelated fields.
    for (let attempt = 0; attempt < 2; attempt++) {
      const current = await this.readProfile(principal, client);
      const changes: Record<string, string | null> = {};
      for (const key of Object.keys(editableColumns) as (keyof typeof editableColumns)[]) {
        const field = parsed.data[key];
        const column = editableColumns[key];
        if (!field || field.after === current[column]) continue;
        if (field.before !== current[column]) throw new ConflictException("Profile changed");
        changes[column] = field.after;
      }
      if (!Object.keys(changes).length) return this.toProfile(principal, current);
      // Compare the exact Postgres timestamp, before conversion to JS milliseconds.
      const { data, error } = await client
        .from("profiles")
        .update(changes)
        .eq("user_id", principal.userId)
        .eq("updated_at", current.updated_at)
        .select(profileColumns)
        .maybeSingle<ProfileRow>();
      if (error) throw new ServiceUnavailableException("Unable to save profile");
      if (data) return this.toProfile(principal, data);
    }
    throw new ConflictException("Profile changed");
  }

  private toProfile(principal: AuthPrincipal, data: ProfileRow): UserProfile {
    return {
      avatarUrl: data.avatar_url,
      createdAt: new Date(data.created_at).toISOString(),
      displayName: data.display_name,
      email: principal.email,
      id: data.user_id,
      locale: data.locale,
      providers: principal.providers,
      timezone: data.timezone,
      updatedAt: new Date(data.updated_at).toISOString(),
    };
  }

  async deleteAccount(
    principal: AuthPrincipal,
    appleAuthorizationCode?: string,
  ): Promise<DeleteAccountResponse> {
    const client = this.supabase.getClient();
    let providerRevocation: DeleteAccountResponse["providerRevocation"] = "not_applicable";
    if (principal.providers.includes("apple")) {
      const { data } = await client.auth.admin.getUserById(principal.userId);
      const appleSubject = data.user?.identities?.find(
        (identity) => identity.provider === "apple",
      )?.identity_id;
      providerRevocation = await this.apple.revoke(appleAuthorizationCode, appleSubject);
    }
    const userReference = createHash("sha256").update(principal.userId).digest("hex");

    const { error } = await client.rpc("delete_authenticated_user", {
      hashed_user_reference: userReference,
      revocation_result: providerRevocation,
      target_user_id: principal.userId,
      token_expires_at: new Date(principal.expiresAt * 1000).toISOString(),
    });
    if (error) throw new ServiceUnavailableException("Unable to delete account");

    return { deleted: true, providerRevocation };
  }
}
