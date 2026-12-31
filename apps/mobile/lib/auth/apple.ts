import * as AppleAuthentication from "expo-apple-authentication";
import * as Crypto from "expo-crypto";

import { goalApi } from "@/lib/api";
import { getSupabaseClient } from "./supabase";

async function appleCredential() {
  const rawNonce = Crypto.randomUUID();
  const nonce = await Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, rawNonce);
  const credential = await AppleAuthentication.signInAsync({
    nonce,
    requestedScopes: [
      AppleAuthentication.AppleAuthenticationScope.FULL_NAME,
      AppleAuthentication.AppleAuthenticationScope.EMAIL,
    ],
  });
  return { credential, rawNonce };
}

export async function continueWithApple(): Promise<void> {
  const supabase = getSupabaseClient();
  if (!supabase) throw new Error("Authentication is not configured");
  const { credential, rawNonce } = await appleCredential();
  if (!credential.identityToken) throw new Error("Apple did not return an identity token");
  const { data, error } = await supabase.auth.signInWithIdToken({
    nonce: rawNonce,
    provider: "apple",
    token: credential.identityToken,
  });
  if (error) throw error;

  const displayName = [credential.fullName?.givenName, credential.fullName?.familyName]
    .filter(Boolean)
    .join(" ")
    .trim();
  // Apple supplies the full name only on initial consent. This optional
  // enrichment must not overwrite an existing name or undo a successful login.
  if (displayName && data.user?.id) {
    await goalApi
      .updateMyProfile({
        ownerId: data.user.id,
        displayName: { before: null, after: displayName },
      })
      .catch(() => undefined);
  }
}

export async function getAppleDeletionCode(): Promise<string | undefined> {
  // A linked account may also be used on Android. The server records that
  // revocation was unavailable unless this device can obtain a fresh code.
  if (!(await AppleAuthentication.isAvailableAsync())) return undefined;
  const credential = await AppleAuthentication.signInAsync();
  return credential.authorizationCode ?? undefined;
}
