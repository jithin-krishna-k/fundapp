import { Lock, Mail } from "lucide-react";
import { useState } from "react";
import { AuthLayout } from "@/components/auth/AuthLayout";
import { AuthError, AuthLink, GoogleButton, OrDivider, rememberSignupEmail, SubmitButton } from "@/components/auth/parts";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { MfaFlow } from "@/components/auth/MfaFlow";
import { MfaScreen } from "@/components/auth/MfaParts";
import { loginWithMfa } from "@/lib/authMfa";
import { sanitizeReturnTo } from "@/lib/authReturnTo";
import { useLang } from "@/lib/LangContext";

// Neon Auth sends a refused Google sign-in back here as ?error=<code> (errorCallbackURL in base44Client).
function googleErrorMessage(t) {
  if (typeof window === "undefined") return "";
  const code = new URLSearchParams(window.location.search).get("error");
  if (!code) return "";
  if (/account.?not.?linked|unable.?to.?link/i.test(code)) {
    return t(
      "ഈ ഇമെയിലിന് ഇതിനകം പാസ്‌വേഡ് ഉള്ള ഒരു അക്കൗണ്ട് ഉണ്ട്. താഴെ ഇമെയിലും പാസ്‌വേഡും ഉപയോഗിച്ച് പ്രവേശിക്കുക (പാസ്‌വേഡ് മറന്നെങ്കിൽ 'പാസ്‌വേഡ് മറന്നോ?' ഉപയോഗിക്കുക).",
      "This email already has an account with a password, so Google can't be used for it yet. Log in with your email and password below (use \"Forgot password?\" if you don't remember it).",
    );
  }
  return t("Google ഉപയോഗിച്ച് പ്രവേശിക്കാനായില്ല. വീണ്ടും ശ്രമിക്കുക.", `Google sign-in didn't complete (${code}). Please try again.`);
}

// The /login page. ?returnTo= (or the platform's ?from_url=) is where the visitor
// goes after signing in — the login gate and the MCP consent page send people here with it.
export function LoginPage() {
  const { t } = useLang();
  const rawReturnTo = sanitizeReturnTo(
    new URLSearchParams(typeof window !== "undefined" ? window.location.search : "").get("returnTo") ||
      new URLSearchParams(typeof window !== "undefined" ? window.location.search : "").get("from_url")
  );
  const returnTo = rawReturnTo === "/" ? "/dashboard" : rawReturnTo;
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState(() => googleErrorMessage(t));
  const [busy, setBusy] = useState(false);
  const [mfaChallenge, setMfaChallenge] = useState(null);
  const [needsAccount, setNeedsAccount] = useState(false);

  async function submit(e) {
    e.preventDefault();
    setError("");
    setNeedsAccount(false);
    setBusy(true);
    try {
      const result = await loginWithMfa(email, password);
      if (result.mfa_required) {
        setMfaChallenge(result);
        return;
      }
      // A hard redirect: the app re-initializes with the new session.
      window.location.href = returnTo;
    } catch (err) {
      if (err?.code === "EMAIL_NOT_REGISTERED") {
        rememberSignupEmail(email);
        setNeedsAccount(true);
        setError(
          err.invited
            ? t(
                "നിങ്ങളെ ഫണ്ടിലേക്ക് ക്ഷണിച്ചിട്ടുണ്ട്. ചേരാൻ ഈ ഇമെയിൽ ഉപയോഗിച്ച് ആദ്യം ഒരു അക്കൗണ്ട് സൃഷ്ടിക്കുക (അല്ലെങ്കിൽ Google ഉപയോഗിക്കുക).",
                "You've been invited to the fund. Create your account with this email first to join (or use Google above)."
              )
            : t("ഈ ഇമെയിൽ രജിസ്റ്റർ ചെയ്തിട്ടില്ല. ദയവായി ഒരു അക്കൗണ്ട് സൃഷ്ടിക്കുക.", "This email is not registered. Please create an account.")
        );
      } else if (err?.code === "NO_PASSWORD") {
        setError(t(
          "നിങ്ങൾ മുമ്പ് Google ഉപയോഗിച്ചാണ് പ്രവേശിച്ചത്. മുകളിലുള്ള Google ബട്ടൺ ടാപ്പ് ചെയ്യുക.",
          "You signed up with Google. Tap the Google button above to log in.",
        ));
      } else if (err?.code === "INVALID_CREDENTIALS" || !err?.message) {
        setError(t("ഇമെയിലോ പാസ്‌വേഡോ തെറ്റാണ്", "Invalid email or password"));
      } else {
        setError(err.message);
      }
      setBusy(false);
    }
  }

  // The second sign-in step (authenticator app or text message) replaces the whole page.
  if (mfaChallenge) return <MfaScreen><MfaFlow challenge={mfaChallenge} returnTo={returnTo} /></MfaScreen>;

  return (
    <AuthLayout title={t("വീണ്ടും സ്വാഗതം", "Welcome back")} subtitle={t("നിങ്ങളുടെ അക്കൗണ്ടിലേക്ക് പ്രവേശിക്കുക", "Log in to your account")}>
      <GoogleButton returnTo={returnTo} onError={setError} />
      <OrDivider />
      <AuthError>{error}</AuthError>
      {needsAccount && (
        <AuthLink
          to="/register"
          returnTo={returnTo}
          className="mb-4 flex h-11 w-full items-center justify-center rounded-md bg-primary text-sm font-medium text-primary-foreground hover:bg-primary/90"
        >
          {t("അക്കൗണ്ട് സൃഷ്ടിക്കുക", "Create your account")}
        </AuthLink>
      )}
      <form onSubmit={submit} className="space-y-4">
        <div className="space-y-2">
          <Label htmlFor="login-email">{t("ഇമെയിൽ", "Email")}</Label>
          <div className="relative">
            <Mail className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
            <Input id="login-email" type="email" autoComplete="email" autoFocus placeholder="you@example.com" value={email} onChange={(e) => setEmail(e.target.value)} className="h-12 pl-10" required />
          </div>
        </div>
        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <Label htmlFor="login-password">{t("പാസ്‌വേഡ്", "Password")}</Label>
            <AuthLink to="/forgot-password" returnTo={returnTo} className="text-xs text-primary hover:underline">
              {t("പാസ്‌വേഡ് മറന്നോ?", "Forgot password?")}
            </AuthLink>
          </div>
          <div className="relative">
            <Lock className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
            <Input id="login-password" type="password" autoComplete="current-password" placeholder="••••••••" value={password} onChange={(e) => setPassword(e.target.value)} className="h-12 pl-10" required />
          </div>
        </div>
        <SubmitButton busy={busy} busyLabel={t("പ്രവേശിക്കുന്നു…", "Logging in…")}>
          {t("പ്രവേശിക്കുക", "Log in")}
        </SubmitButton>
      </form>
      <p className="mt-6 text-center text-sm text-muted-foreground">
        {t("അക്കൗണ്ട് ഇല്ലേ?", "Don't have an account?")}{" "}
        <AuthLink to="/register" returnTo={returnTo}>
          {t("പുതിയത് സൃഷ്ടിക്കുക", "Create one")}
        </AuthLink>
      </p>
    </AuthLayout>
  );
}
