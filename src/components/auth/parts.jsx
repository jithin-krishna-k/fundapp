import { Link } from "@tanstack/react-router";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { GoogleIcon } from "./GoogleIcon";
import { signInWithProvider } from "@/lib/authMfaFlow";
import { returnToSearch } from "@/lib/authReturnTo";
import { useLang } from "@/lib/LangContext";

// Small pieces the auth pages share.

export function AuthError({ children }) {
  if (!children) return null;
  return (
    <div role="alert" className="mb-4 rounded-lg bg-destructive/10 p-3 text-sm text-destructive">
      {children}
    </div>
  );
}

export function SubmitButton({ busy, busyLabel, children, ...props }) {
  return (
    <Button type="submit" className="h-12 w-full font-medium" disabled={busy} {...props}>
      {busy ? (
        <>
          <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />
          {busyLabel}
        </>
      ) : (
        children
      )}
    </Button>
  );
}

export function GoogleButton({ returnTo, onError }) {
  const { t } = useLang();
  return (
    <Button
      type="button"
      variant="outline"
      className="mb-6 h-12 w-full text-sm font-medium"
      onClick={async () => {
        try {
          await signInWithProvider("google", returnTo);
        } catch (err) {
          onError(err.message || "Unable to sign in with Google");
        }
      }}
    >
      <GoogleIcon className="mr-2 h-5 w-5" />
      {t("Google ഉപയോഗിച്ച് തുടരുക", "Continue with Google")}
    </Button>
  );
}

export function OrDivider() {
  const { t } = useLang();
  return (
    <div className="relative mb-6">
      <div className="absolute inset-0 flex items-center">
        <div className="w-full border-t border-border" />
      </div>
      <div className="relative flex justify-center text-xs uppercase">
        <span className="bg-card px-3 text-muted-foreground">{t("അല്ലെങ്കിൽ", "or")}</span>
      </div>
    </div>
  );
}

// A link between auth screens that carries the way back (?returnTo=) along.
// Hands the email typed on /login over to /register so an invitee doesn't retype it.
const SIGNUP_EMAIL_KEY = "fund:signup-email";
export function rememberSignupEmail(email) {
  try {
    sessionStorage.setItem(SIGNUP_EMAIL_KEY, String(email || "").trim());
  } catch {
    /* storage unavailable — the field just starts empty */
  }
}
// Read without clearing: React may run a state initializer twice in development, and the value is
// tab-scoped (sessionStorage) and overwritten on the next failed login anyway.
export function takeSignupEmail() {
  try {
    return sessionStorage.getItem(SIGNUP_EMAIL_KEY) || "";
  } catch {
    return "";
  }
}

export function AuthLink({ to, returnTo, className = "font-medium text-primary hover:underline", children }) {
  return (
    <Link to={to} search={returnToSearch(returnTo)} className={className}>
      {children}
    </Link>
  );
}
