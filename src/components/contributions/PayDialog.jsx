import { useState } from "react";
import { toast } from "sonner";
import { Loader2, Upload } from "lucide-react";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import { Input } from "@/components/ui/input";
import AllocationPreview, { useAllocationPlan } from "@/components/contributions/AllocationPreview";
import { useFund } from "@/lib/FundContext";
import { Button } from "@/components/ui/button";
import Field from "@/components/fund/Field";
import { submitContributionPayment } from "@/lib/server-fns";
import { uploadPrivate } from "@/lib/uploads";
import { inr } from "@/lib/format";
import { useLang } from "@/lib/LangContext";
import { cn } from "@/lib/utils";

export default function PayDialog({ contribution, allowCash, onDone, open, onOpenChange }) {
  const { lang, t } = useLang();
  const [method, setMethod] = useState("online");
  const [file, setFile] = useState(null);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);

  const remaining = Math.max(0, Number(contribution?.amount_due || 0) - Number(contribution?.amount_paid || 0));
  const { members } = useFund();
  const member = members.find((m) => m.id === contribution?.member_id) || null;
  const [amountText, setAmountText] = useState(String(remaining));
  const [reference, setReference] = useState("");
  const amount = Number(amountText);
  const plan = useAllocationPlan(member, amount);
  const weekly = Number(contribution?.amount_due) || 250;

  const submit = async () => {
    if (!(amount > 0)) return toast.error(t("തുക നൽകുക", "Enter an amount"));
    if (plan && plan.leftover > 0) return toast.error(t("തുക വളരെ കൂടുതലാണ്", "That amount is more than can be paid ahead"));
    if (method === "online" && !file) {
      toast.error(t("ഓൺലൈൻ പേയ്‌മെന്റിന് സ്ക്രീൻഷോട്ട് വേണം", "A screenshot is required for online payments"));
      return;
    }
    setBusy(true);
    try {
      let screenshot_uri;
      if (file) screenshot_uri = await uploadPrivate(file);
      await submitContributionPayment({
        data: {
          contribution_id: contribution.id,
          method,
          amount,
          reference: reference.trim() || undefined,
          screenshot_uri,
          note: note || undefined,
        },
      });
      toast.success(
        method === "cash"
          ? t("പണമടവ് രേഖപ്പെടുത്തി", "Cash payment recorded")
          : t("പേയ്‌മെന്റ് പരിശോധിപ്പിക്കാൻ അയച്ചു", "Payment sent for verification")
      );
      setFile(null);
      setNote("");
      onOpenChange(false);
      onDone?.();
    } catch (error) {
      toast.error(error?.message || t("രേഖപ്പെടുത്താനായില്ല", "Could not record"));
    } finally {
      setBusy(false);
    }
  };

  const options = [
    { value: "online", label: t("ഓൺലൈൻ", "Online") },
    ...(allowCash ? [{ value: "cash", label: t("പണം", "Cash") }] : []),
  ];

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto rounded-[1.4rem] border-border bg-background sm:max-w-md">
        <DialogHeader>
          <DialogTitle className={cn("text-[1.05rem] font-normal", lang === "en" ? "" : "font-mal")}>
            {t("വരവ് അടയ്ക്കുക", "Pay contribution")}
          </DialogTitle>
        </DialogHeader>

        <div className="space-y-4">
          <div className="rounded-xl border border-border bg-card px-4 py-3">
            <p className="text-[11.5px] uppercase tracking-[0.16em] text-muted-foreground">
              {t("അടയ്‌ക്കേണ്ട തുക", "Amount due")}
            </p>
            <p className="mt-1 font-display tnum text-[1.5rem] leading-none">{inr(remaining)}</p>
            <p className="mt-1 break-words font-mal text-[12.5px] text-muted-foreground">
              {contribution?.member_name} · {contribution?.week_start}
            </p>
          </div>

          <Field label={t("അടയ്ക്കുന്ന തുക (₹) — മുൻകൂറായും അടയ്ക്കാം", "Amount to pay (₹) — you can pay ahead")}>
            <Input type="number" inputMode="decimal" min="1" step="1" value={amountText} onChange={(e) => setAmountText(e.target.value)} />
            <div className="mt-2 flex flex-wrap gap-1.5">
              {[1, 2, 4, 8].map((n) => (
                <button
                  key={n}
                  type="button"
                  onClick={() => setAmountText(String(n === 1 ? remaining : remaining + weekly * (n - 1)))}
                  className="rounded-full border border-border px-2.5 py-1 text-[12px] text-foreground/70"
                >
                  {n} {t("ആഴ്ച", n === 1 ? "week" : "weeks")}
                </button>
              ))}
            </div>
          </Field>

          <AllocationPreview plan={plan} amount={amount} />

          <div>
            <span className={cn("text-[13px] text-muted-foreground", lang === "en" ? "" : "font-mal")}>
              {t("പേയ്‌മെന്റ് രീതി", "Payment method")}
            </span>
            <div className="mt-1.5 grid grid-cols-1 gap-2 sm:grid-cols-2">
              {options.map((option) => (
                <button
                  key={option.value}
                  type="button"
                  onClick={() => setMethod(option.value)}
                  className={cn(
                    "rounded-xl border px-3 py-2.5 text-[13.5px] transition-colors",
                    lang === "en" ? "" : "font-mal",
                    method === option.value
                      ? "border-primary/50 bg-primary/10 text-primary"
                      : "border-border bg-card text-foreground/70 hover:border-primary/30"
                  )}
                >
                  {option.label}
                </button>
              ))}
            </div>
          </div>

          {method === "online" && (
            <Field label={t("പേയ്‌മെന്റ് സ്ക്രീൻഷോട്ട്", "Payment screenshot")}>
              <label className="flex cursor-pointer items-center gap-2 rounded-xl border border-dashed border-border bg-card px-3 py-2.5 text-[13px] text-muted-foreground transition-colors hover:border-primary/40">
                <Upload className="h-3.5 w-3.5 shrink-0" strokeWidth={1.8} />
                <span className="min-w-0 truncate">{file ? file.name : t("സ്ക്രീൻഷോട്ട് തിരഞ്ഞെടുക്കുക", "Choose a screenshot")}</span>
                <input
                  type="file"
                  accept="image/*"
                  className="hidden"
                  onChange={(event) => setFile(event.target.files?.[0] || null)}
                />
              </label>
            </Field>
          )}

          {method === "online" && (
            <Field label={t("ഇടപാട് റഫറൻസ്", "Transaction reference")}>
              <Input value={reference} onChange={(e) => setReference(e.target.value)} maxLength={100} placeholder={t("UPI റഫ. (ഐച്ഛികം)", "UPI ref (optional)")} />
            </Field>
          )}

          <Field label={t("കുറിപ്പ്", "Note")}>
            <Textarea
              value={note}
              onChange={(event) => setNote(event.target.value)}
              rows={2}
              placeholder={t("ഐച്ഛികം", "Optional")}
            />
          </Field>

          <Button
            onClick={submit}
            disabled={busy || !(amount > 0) || (plan && plan.leftover > 0)}
            className="w-full rounded-full bg-primary py-5 text-[14px] text-primary-foreground"
          >
            {busy ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : method === "cash" ? (
              t("പണം രേഖപ്പെടുത്തുക", "Record cash")
            ) : (
              t("പേയ്‌മെന്റ് അയയ്ക്കുക", "Send payment")
            )}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
