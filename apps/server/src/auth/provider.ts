/**
 * Authentication providers. Today: a single shared password. Later: OIDC/OAuth (e.g. Authentik, Pocket ID),
 * which only needs a new provider that ends in `createSession()` like the password one does.
 */
export interface AuthProvider {
  readonly kind: "password" | "none" | "oidc";
  /** Verify a sign-in attempt; true when the credentials are right. */
  verify(input: { password?: string }): Promise<boolean>;
}
