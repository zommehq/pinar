import { type FormEvent, type MouseEvent, useState } from "react";
import {
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  Input,
  ScrollArea,
} from "@pinar/ui";
import { currentLegalAcceptance, LegalActionNotice } from "@/components/LegalActionNotice";
import { FairSourceSupportCard } from "@/components/ServerFooter";
import { ServerShell } from "@/components/ServerShell";
import { isRecord } from "@/lib/api-data";
import { useServerI18n } from "@/lib/i18n";
import { requestEmailCodeErrorKey, verifyEmailCodeErrorKey } from "@/lib/sign-in-errors";
import MailIcon from "~icons/lucide/mail";

interface SignInPageProps {
  error?: SignInError;
  returnTo: string;
  step?: Step;
}

type Step = "request" | "verify";
export type SignInError = "request_failed" | "delivery_failed" | "unavailable" | "rate_limited" | "invalid_code" | "code_expired" | "too_many_attempts" | "legal_required" | "registration_required";

export function signInError(value: unknown): SignInError | undefined {
  switch (value) {
    case "request_failed": case "delivery_failed": case "unavailable": case "rate_limited":
    case "invalid_code": case "code_expired": case "too_many_attempts":
    case "legal_required": case "registration_required": return value;
    default: return undefined;
  }
}

const errorKeys = {
  code_expired: "signIn.codeExpired",
  delivery_failed: "signIn.deliveryFailed",
  invalid_code: "signIn.codeInvalid",
  legal_required: "signIn.legalRequired",
  rate_limited: "signIn.rateLimited",
  registration_required: "signIn.registrationRequired",
  request_failed: "signIn.requestFailed",
  too_many_attempts: "signIn.tooManyAttempts",
  unavailable: "signIn.unavailable",
} satisfies Record<SignInError, `signIn.${string}`>;

export function SignInPage({ error: initialError, returnTo, step: initialStep = "request" }: SignInPageProps) {
  const { language, t } = useServerI18n();
  const [email, setEmail] = useState("");
  const [emailCode, setEmailCode] = useState("");
  const [error, setError] = useState(initialError ? t(errorKeys[initialError]) : "");
  const [loading, setLoading] = useState(false);
  const [step, setStep] = useState<Step>(initialStep);

  const legalAcceptance = currentLegalAcceptance(language === "pt" ? "pt" : "en");
  const requestHref = "/sign-in?" + new URLSearchParams({ returnTo });

  async function requestEmailCode(event: FormEvent) {
    event.preventDefault();
    setLoading(true);
    setError("");
    try {
      const response = await fetch("/api/auth/email-codes", {
        body: JSON.stringify({ email }),
        headers: { "Content-Type": "application/json" },
        method: "POST",
      });
      const data: unknown = await response.json().catch(() => ({}));
      if (!response.ok) {
        setError(t(requestEmailCodeErrorKey(data)));
        return;
      }
      setStep("verify");
    } catch {
      // A network failure is not a server answer: no raw browser text either.
      setError(t("signIn.requestFailed"));
    } finally {
      setLoading(false);
    }
  }

  async function verifyEmailCode(event: FormEvent) {
    // A server-rendered verification step keeps using the HttpOnly form cookie.
    if (!email) return;
    event.preventDefault();
    setLoading(true);
    setError("");
    try {
      const response = await fetch("/api/auth/email-codes/verify", {
        body: JSON.stringify({
          code: emailCode,
          email,
          legalAcceptance: currentLegalAcceptance(language === "pt" ? "pt" : "en"),
          returnTo,
        }),
        headers: { "Content-Type": "application/json" },
        method: "POST",
      });
      const data: unknown = await response.json().catch(() => ({}));
      if (!response.ok) {
        setError(t(verifyEmailCodeErrorKey(data)));
        return;
      }
      window.location.href = isRecord(data) && typeof data.redirectTo === "string" ? data.redirectTo : returnTo;
    } catch {
      setError(t("signIn.verifyFailed"));
    } finally {
      setLoading(false);
    }
  }

  function changeEmail(event: MouseEvent) {
    event.preventDefault();
    setEmail("");
    setEmailCode("");
    setError("");
    setStep("request");
  }

  return (
    <ServerShell activePage="signIn" className="bg-muted/30">
      <ScrollArea className="min-h-0 flex-1">
        <main className="mx-auto flex min-h-full w-full max-w-5xl flex-col px-5 py-10">
          <div className="mx-auto flex w-full max-w-sm flex-1 flex-col justify-center">
            <Card>
                  <CardHeader>
                    <div className="flex items-center gap-2 text-card-foreground" data-testid="account-sign-in-heading">
                      <MailIcon className="size-4 shrink-0 text-current" />
                      <CardTitle>{t("signIn.accountTitle")}</CardTitle>
                    </div>
                    <CardDescription>{t(step === "request"
                      ? "signIn.accountDescription"
                      : "signIn.emailSent")}</CardDescription>
                  </CardHeader>
                  <CardContent>
                    {step === "request" ? (
                      <form action="/api/auth/email-codes" className="flex flex-col gap-3" method="post" onSubmit={requestEmailCode}>
                        <input name="returnTo" type="hidden" value={returnTo} />
                        <Input autoComplete="email" name="email" placeholder="you@example.com" required type="email" value={email} onChange={(event) => {
                          setEmail(event.target.value);
                          setError("");
                        }} />
                        <Button className="w-full" disabled={loading} type="submit">{loading ? t("signIn.sending") : t("signIn.sendCode")}</Button>
                      </form>
                    ) : (
                      <form action="/api/auth/email-codes/verify" className="flex flex-col gap-3" method="post" onSubmit={verifyEmailCode}>
                        <input name="returnTo" type="hidden" value={returnTo} />
                        {Object.entries(legalAcceptance).map(([key, value]) => (
                          <input key={key} name={`legalAcceptance[${key}]`} type="hidden" value={String(value)} />
                        ))}
                        <Input autoComplete="one-time-code" inputMode="numeric" maxLength={6} name="code" pattern="[0-9]{6}" placeholder="000000" required value={emailCode} onChange={(event) => {
                          setEmailCode(event.target.value.replace(/\D/g, ""));
                          setError("");
                        }} />
                        <Button className="w-full" disabled={loading} type="submit">{loading ? t("signIn.entering") : t("signIn.verifyCode")}</Button>
                        <LegalActionNotice showVersion={false} />
                        <Button className="w-full" render={<a href={requestHref} />} variant="outline" onClick={changeEmail}>{t("signIn.changeEmail")}</Button>
                      </form>
                    )}
                  </CardContent>
                {error && (
                  <CardContent>
                    <p className="rounded-lg border border-destructive/30 bg-destructive/10 p-3 text-sm text-destructive" role="alert">{error}</p>
                  </CardContent>
                )}
              </Card>
          </div>
          <FairSourceSupportCard className="mt-auto" />
        </main>
      </ScrollArea>
    </ServerShell>
  );
}
