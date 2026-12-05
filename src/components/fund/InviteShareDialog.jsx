import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Check, Copy, Loader2, MessageCircle } from "lucide-react";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { getInviteLink } from "@/lib/server-fns";
import { useLang } from "@/lib/LangContext";

export const inviteUrl = (token) => `${window.location.origin}/register?invite=${token}`;

/**
 * Shows a member's personal sign-up link with WhatsApp / copy actions.
 * Pass `invite` ({ token, email, full_name }) when it is already known (right after inviting),
 * or `memberId` to fetch it.
 */
export default function InviteShareDialog({ open, onOpenChange, invite: given, memberId }) {
  const { t } = useLang();
  const [invite, setInvite] = useState(given || null);
  const [error, setError] = useState("");
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!open) return;
    setCopied(false);
    setError("");
    if (given) return setInvite(given);
    setInvite(null);
    if (!memberId) return;
    getInviteLink({ data: { member_id: memberId } })
      .then((r) => setInvite({ token: r.invite_token, email: r.email, full_name: r.full_name }))
      .catch((e) => setError(e?.message || t("ലിങ്ക് ലഭിച്ചില്ല", "Couldn't get the link")));
    // `t` is left out on purpose: it may be a new function each render and would refetch in a loop.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, given, memberId]);

  const url = invite ? inviteUrl(invite.token) : "";
  const message = invite
    ? t(
        `നമസ്കാരം ${invite.full_name}, നിങ്ങളെ FUND ഗ്രൂപ്പിലേക്ക് ക്ഷണിച്ചിരിക്കുന്നു. ഈ ലിങ്ക് തുറന്ന് ${invite.email} ഉപയോഗിച്ച് അക്കൗണ്ട് സൃഷ്ടിക്കുക: ${url}`,
        `Hi ${invite.full_name}, you're invited to join our FUND group. Open this link and create your account with ${invite.email}: ${url}`
      )
    : "";

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(message);
      setCopied(true);
      toast.success(t("പകർത്തി", "Copied"));
    } catch {
      toast.error(t("പകർത്താനായില്ല — ലിങ്ക് തിരഞ്ഞെടുത്ത് പകർത്തുക", "Couldn't copy — select the link and copy it"));
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto rounded-[1.4rem] border-border bg-background sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="text-[1.05rem] font-normal">{t("ക്ഷണ ലിങ്ക് പങ്കിടുക", "Share invite link")}</DialogTitle>
        </DialogHeader>
        {error ? (
          <p className="text-[13.5px] text-destructive">{error}</p>
        ) : !invite ? (
          <div className="grid place-items-center py-6">
            <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
          </div>
        ) : (
          <div className="space-y-4">
            <p className="text-[13.5px] leading-relaxed text-muted-foreground">
              {t(
                `${invite.full_name} ന് ഈ ലിങ്ക് അയയ്ക്കുക. അത് തുറന്ന് ${invite.email} ഉപയോഗിച്ച് അക്കൗണ്ട് സൃഷ്ടിച്ചാൽ അവർ ഗ്രൂപ്പിൽ എത്തും.`,
                `Send this link to ${invite.full_name}. When they open it and create their account with ${invite.email}, they're in the group.`
              )}
            </p>
            <Input readOnly value={url} onFocus={(e) => e.target.select()} className="text-[12.5px]" />
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <a
                href={`https://wa.me/?text=${encodeURIComponent(message)}`}
                target="_blank"
                rel="noreferrer"
                className="flex items-center justify-center gap-1.5 rounded-full bg-[#25D366] px-4 py-2.5 text-[13.5px] font-medium text-white hover:brightness-95"
              >
                <MessageCircle className="h-4 w-4" strokeWidth={2} /> {t("WhatsApp-ൽ അയയ്ക്കുക", "Share on WhatsApp")}
              </a>
              <button
                type="button"
                onClick={copy}
                className="flex items-center justify-center gap-1.5 rounded-full border border-border px-4 py-2.5 text-[13.5px] text-foreground/80 hover:bg-secondary"
              >
                {copied ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />} {t("സന്ദേശം പകർത്തുക", "Copy message")}
              </button>
            </div>
            <p className="text-[12px] text-muted-foreground">
              {t("ഈ ലിങ്ക് വ്യക്തിഗതമാണ് — ക്ഷണിച്ച ആൾക്ക് മാത്രം അയയ്ക്കുക.", "This link is personal — send it only to the person you invited.")}
            </p>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
