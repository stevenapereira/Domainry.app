import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import { z } from "zod";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { lovable } from "@/integrations/lovable/index";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { SiteHeader } from "@/components/site/SiteHeader";
import { SiteFooter } from "@/components/site/SiteFooter";
import { Gavel } from "lucide-react";
import { useSession } from "@/lib/session";
import { useEffect, useCallback } from "react";
import { useServerFn } from "@tanstack/react-start";
import { guardPublicForm } from "@/lib/security.functions";
import { TurnstileWidget } from "@/components/TurnstileWidget";
import { retryWithBackoff, isTransientError } from "@/lib/retry";
import { isPreviewHost } from "@/lib/preview-host";
import { Info, Loader2 } from "lucide-react";
import { seedPreviewAccount } from "@/lib/preview-seed.functions";
import { getFeatureFlags } from "@/lib/feature-flags.functions";
import { useQuery } from "@tanstack/react-query";

const searchSchema = z.object({
  mode: z.enum(["signin", "signup", "forgot"]).optional(),
  redirect: z.string().optional(),
});

export const Route = createFileRoute("/auth")({
  validateSearch: (s) => searchSchema.parse(s),
  component: Auth,
});

function Auth() {
  const search = Route.useSearch();
  const navigate = useNavigate();
  const { user } = useSession();
  const [mode, setMode] = useState<"signin" | "signup" | "forgot">(search.mode ?? "signin");
  const { data: flags } = useQuery({
    queryKey: ["feature-flags"],
    queryFn: () => getFeatureFlags(),
    staleTime: 30_000,
  });
  const signupsEnabled = flags?.signups_enabled !== false;
  useEffect(() => {
    if (!signupsEnabled && mode === "signup") setMode("signin");
  }, [signupsEnabled, mode]);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [loading, setLoading] = useState(false);
  const [captchaToken, setCaptchaToken] = useState<string | null>(null);
  const [honeypot, setHoneypot] = useState(""); // hidden bot trap
  const [isPreview, setIsPreview] = useState(false);
  const [seeding, setSeeding] = useState(false);
  const [seedStage, setSeedStage] = useState<
    | { kind: "idle" }
    | { kind: "seeding" }
    | { kind: "signing-in" }
    | { kind: "success"; message: string }
    | { kind: "error"; message: string }
  >({ kind: "idle" });
  const seedFn = useServerFn(seedPreviewAccount);
  const guard = useServerFn(guardPublicForm);
  const handleToken = useCallback((t: string | null) => setCaptchaToken(t), []);

  useEffect(() => {
    setIsPreview(isPreviewHost(window.location.hostname));
  }, []);

  useEffect(() => {
    if (user) {
      const target = search.redirect && search.redirect.startsWith("/") ? search.redirect : "/dashboard";
      navigate({ to: target });
    }
  }, [user, search.redirect, navigate]);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);
    try {
      if (honeypot) throw new Error("Blocked."); // silent bot trap
      const action = mode === "signup" ? "auth_signup" : mode === "signin" ? "auth_signin" : "auth_reset";
      const guardResult = await guard({ data: { action, captchaToken, identifierHint: email.toLowerCase() } });
      if (!guardResult.ok) {
        throw new Error(
          guardResult.reason === "captcha_failed"
            ? "Please complete the anti-bot check."
            : "Too many attempts — please wait a few minutes and try again.",
        );
      }
      const notify = (attempt: number) => {
        toast.info(`Connection hiccup — retrying (attempt ${attempt})…`);
      };
      if (mode === "signup") {
        if (!signupsEnabled) {
          throw new Error("New account sign-ups are temporarily disabled.");
        }
        const parsed = z.object({
          email: z.string().email().max(255),
          password: z.string().min(8, "Password must be at least 8 characters").max(128),
          displayName: z.string().min(1).max(80),
        }).parse({ email, password, displayName });
        const { error } = await retryWithBackoff(
          () => supabase.auth.signUp({
            email: parsed.email,
            password: parsed.password,
            options: {
              emailRedirectTo: window.location.origin,
              data: { display_name: parsed.displayName },
            },
          }),
          { onAttempt: notify },
        );
        if (error) throw error;
        toast.success("Account created — check your email to confirm.");
        setMode("signin");
      } else if (mode === "signin") {
        const parsed = z.object({
          email: z.string().email().max(255),
          password: z.string().min(1).max(128),
        }).parse({ email, password });
        const { error } = await retryWithBackoff(
          () => supabase.auth.signInWithPassword({ email: parsed.email, password: parsed.password }),
          { onAttempt: notify },
        );
        if (error) throw error;
        toast.success("Welcome back");
        const target = search.redirect && search.redirect.startsWith("/") ? search.redirect : "/dashboard";
        navigate({ to: target });
      } else {
        const parsed = z.string().email().max(255).parse(email);
        const { error } = await retryWithBackoff(
          () => supabase.auth.resetPasswordForEmail(parsed, {
            redirectTo: `${window.location.origin}/reset-password`,
          }),
          { onAttempt: notify },
        );
        if (error) throw error;
        toast.success("Reset link sent — check your inbox.");
        setMode("signin");
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : "Something went wrong";
      toast.error(
        isTransientError(err)
          ? "We couldn't reach the sign-in service after several tries. Please try again in a moment."
          : message,
      );
    } finally {
      setLoading(false);
    }
  }

  async function oauth(provider: "google" | "apple") {
    setLoading(true);
    const result = await retryWithBackoff(
      () => lovable.auth.signInWithOAuth(provider, { redirect_uri: window.location.origin }),
      { onAttempt: (a) => toast.info(`Connection hiccup — retrying (attempt ${a})…`) },
    ).catch((err) => ({ error: err instanceof Error ? err : new Error(String(err)) }));
    if ("error" in result && result.error) {
      toast.error(
        isTransientError(result.error)
          ? "We couldn't reach the sign-in service. Please try again."
          : result.error.message ?? "Sign-in failed",
      );
      setLoading(false);
      return;
    }
    if ("redirected" in result && result.redirected) return;
    const target = search.redirect && search.redirect.startsWith("/") ? search.redirect : "/dashboard";
    navigate({ to: target });
  }

  return (
    <div className="min-h-screen">
      <SiteHeader />
      <div className="mx-auto grid max-w-6xl gap-16 px-4 py-16 md:grid-cols-2 md:px-8 md:py-24">
        <div className="hidden md:block">
          <p className="font-mono text-xs uppercase tracking-[0.35em] text-brass">Members' floor</p>
          <h1 className="mt-6 font-serif text-6xl leading-[1.05]">
            The vault<br/>is <span className="italic text-brass">private.</span>
          </h1>
          <p className="mt-6 max-w-md text-muted-foreground">
            Sign in to bid, make offers, and list your inventory. Free — you only pay when you sell.
          </p>
          <div className="mt-12 flex items-center gap-3 text-xs font-mono uppercase tracking-widest text-muted-foreground">
            <Gavel className="h-4 w-4 text-brass" /> Est. 2026 · Domainry
          </div>
        </div>

        <div className="rounded-lg border border-hairline bg-surface p-8">
          {isPreview && (
            <div
              role="note"
              className="mb-6 flex gap-3 rounded-md border border-brass/40 bg-brass/5 p-4 text-xs leading-relaxed text-foreground"
            >
              <Info className="mt-0.5 h-4 w-4 shrink-0 text-brass" aria-hidden="true" />
              <div>
                <p className="font-mono uppercase tracking-[0.2em] text-brass text-[10px] mb-1.5">
                  Preview environment
                </p>
                <p className="text-muted-foreground">
                  This editor preview runs against a <strong className="text-foreground">separate dev database</strong> from the live site.
                  Your production account doesn't exist here — that's why the same password reads as "incorrect."
                </p>
                <p className="mt-2 text-muted-foreground">
                  Either <strong className="text-foreground">create a fresh test account</strong> below, or sign in on the
                  live site at{" "}
                  <a
                    href="https://domainry.app/auth"
                    target="_blank"
                    rel="noreferrer"
                    className="underline hover:text-brass"
                  >
                    domainry.app
                  </a>
                  .
                </p>
                <div className="mt-3 border-t border-brass/30 pt-3">
                  <p className="text-muted-foreground mb-2">
                    Or reuse your live credentials: fill in the email & password below, then click:
                  </p>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={seeding || !email || password.length < 8}
                    aria-live="polite"
                    onClick={async () => {
                      setSeeding(true);
                      setSeedStage({ kind: "seeding" });
                      try {
                        const res = await seedFn({
                          data: { email, password, displayName: displayName || undefined },
                        });
                        const seededMsg = res.created
                          ? "Preview account created."
                          : "Preview password updated.";
                        toast.success(`${seededMsg} Signing you in…`);
                        setSeedStage({ kind: "signing-in" });
                        const { error } = await supabase.auth.signInWithPassword({ email, password });
                        if (error) throw error;
                        setSeedStage({ kind: "success", message: `${seededMsg} Redirecting…` });
                        setIsPreview(false);
                        toast.success("Signed in to preview.");
                        const target = search.redirect?.startsWith("/") ? search.redirect : "/dashboard";
                        navigate({ to: target });
                      } catch (err) {
                        const message = err instanceof Error ? err.message : "Could not seed preview account";
                        setSeedStage({ kind: "error", message });
                        toast.error(message);
                      } finally {
                        setSeeding(false);
                      }
                    }}
                  >
                    {seedStage.kind === "seeding" ? (
                      <><Loader2 className="mr-1.5 h-3 w-3 animate-spin" /> Creating preview user…</>
                    ) : seedStage.kind === "signing-in" ? (
                      <><Loader2 className="mr-1.5 h-3 w-3 animate-spin" /> Signing in…</>
                    ) : (
                      "Seed my account into preview"
                    )}
                  </Button>
                  {seedStage.kind === "success" && (
                    <p
                      role="status"
                      className="mt-2 rounded border border-emerald-500/40 bg-emerald-500/10 px-2 py-1.5 text-[11px] text-emerald-300"
                    >
                      ✓ {seedStage.message}
                    </p>
                  )}
                  {seedStage.kind === "error" && (
                    <p
                      role="alert"
                      className="mt-2 rounded border border-destructive/50 bg-destructive/10 px-2 py-1.5 text-[11px] text-destructive"
                    >
                      ✗ {seedStage.message}
                    </p>
                  )}
                  {(seedStage.kind === "seeding" || seedStage.kind === "signing-in") && (
                    <p role="status" className="mt-2 text-[11px] text-muted-foreground">
                      {seedStage.kind === "seeding"
                        ? "Contacting the preview database…"
                        : "Establishing your preview session…"}
                    </p>
                  )}
                  <p className="mt-1.5 text-[10px] text-muted-foreground/70">
                    Creates or updates a matching dev user with the password you typed. Preview-only — never touches the live database.
                  </p>
                </div>
              </div>
            </div>
          )}
          <div className="flex gap-1 rounded-md border border-hairline p-1">

            {(["signin", "signup"] as const)
              .filter((m) => m !== "signup" || signupsEnabled)
              .map((m) => (
              <button
                key={m}
                onClick={() => setMode(m)}
                className={`flex-1 rounded px-3 py-2 text-sm transition-colors ${mode === m ? "bg-brass text-brass-foreground" : "text-muted-foreground hover:text-foreground"}`}
              >
                {m === "signin" ? "Sign in" : "Create account"}
              </button>
            ))}
          </div>
          {!signupsEnabled && (
            <p className="mt-3 text-xs text-muted-foreground">
              New account sign-ups are paused while we launch. Existing users can still sign in.
            </p>
          )}

          <form onSubmit={submit} className="mt-6 space-y-4">
            {mode === "signup" && (
              <div>
                <Label>Display name</Label>
                <Input value={displayName} onChange={(e) => setDisplayName(e.target.value)} required maxLength={80} className="mt-1.5" />
              </div>
            )}
            <div>
              <Label>Email</Label>
              <Input type="email" value={email} onChange={(e) => setEmail(e.target.value)} required maxLength={255} className="mt-1.5" />
            </div>
            {mode !== "forgot" && (
              <div>
                <div className="flex items-center justify-between">
                  <Label>Password</Label>
                  {mode === "signin" && (
                    <button type="button" onClick={() => setMode("forgot")} className="text-xs text-muted-foreground hover:text-brass">
                      Forgot?
                    </button>
                  )}
                </div>
                <Input type="password" value={password} onChange={(e) => setPassword(e.target.value)} required minLength={mode === "signup" ? 8 : 1} maxLength={128} className="mt-1.5" />
              </div>
            )}
            {/* Honeypot: real users leave this empty; bots fill it. */}
            <input
              type="text"
              name="company_website"
              tabIndex={-1}
              autoComplete="off"
              value={honeypot}
              onChange={(e) => setHoneypot(e.target.value)}
              style={{ position: "absolute", left: "-10000px", width: 1, height: 1, opacity: 0 }}
              aria-hidden="true"
            />
            <TurnstileWidget onToken={handleToken} />
            <Button type="submit" className="w-full" size="lg" disabled={loading}>
              {loading ? "…" : mode === "signup" ? "Create account" : mode === "signin" ? "Sign in" : "Send reset link"}
            </Button>
            {mode === "forgot" && (
              <button type="button" onClick={() => setMode("signin")} className="w-full text-center text-xs text-muted-foreground hover:text-foreground">
                Back to sign in
              </button>
            )}
          </form>

          <div className="my-6 flex items-center gap-3">
            <div className="h-px flex-1 bg-hairline" />
            <span className="text-[10px] font-mono uppercase tracking-[0.2em] text-muted-foreground">or continue with</span>
            <div className="h-px flex-1 bg-hairline" />
          </div>

          <div className="grid gap-2">
            <Button type="button" variant="outline" onClick={() => oauth("google")} disabled={loading}>
              <GoogleIcon /> Continue with Google
            </Button>
            <Button type="button" variant="outline" onClick={() => oauth("apple")} disabled={loading}>
              <AppleIcon /> Continue with Apple
            </Button>
          </div>

          <p className="mt-6 text-center text-xs text-muted-foreground">
            By signing in you agree to Domainry's <Link to="/how-it-works" className="underline">terms</Link>.
          </p>
        </div>
      </div>
      <SiteFooter />
    </div>
  );
}

function GoogleIcon() {
  return (
    <svg className="h-4 w-4" viewBox="0 0 24 24" aria-hidden="true">
      <path fill="#EA4335" d="M12 10.2v3.9h5.5c-.2 1.4-1.7 4-5.5 4a6 6 0 1 1 0-12 5.5 5.5 0 0 1 3.9 1.5l2.7-2.6A9.4 9.4 0 0 0 12 2a10 10 0 1 0 0 20c5.8 0 9.6-4 9.6-9.7 0-.7-.1-1.4-.2-2H12z" />
    </svg>
  );
}
function AppleIcon() {
  return (
    <svg className="h-4 w-4 fill-current" viewBox="0 0 24 24" aria-hidden="true">
      <path d="M16.4 12.5c0-2.3 1.9-3.4 2-3.5-1.1-1.6-2.8-1.8-3.4-1.8-1.4-.1-2.8.9-3.5.9-.7 0-1.9-.9-3.1-.9-1.6 0-3.1.9-3.9 2.4-1.7 2.9-.4 7.1 1.2 9.4.8 1.1 1.7 2.4 3 2.4 1.2 0 1.6-.8 3-.8 1.4 0 1.8.8 3 .8 1.3 0 2.1-1.1 2.9-2.3.9-1.3 1.3-2.6 1.3-2.7 0 0-2.5-1-2.5-3.9zM14.2 5.3c.6-.8 1.1-2 1-3.2-1 0-2.1.7-2.8 1.5-.6.7-1.1 1.9-1 3 1.1.1 2.2-.6 2.8-1.3z" />
    </svg>
  );
}
