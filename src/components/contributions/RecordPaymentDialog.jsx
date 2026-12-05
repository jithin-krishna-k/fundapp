import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { Loader2, Upload } from "lucide-react";
import { uploadPrivate } from "@/lib/uploads";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Button } from "@/components/ui/button";
import Field from "@/components/fund/Field";
import AllocationPreview, { useAllocationPlan } from "@/components/contributions/AllocationPreview";
import { recordPayment } from "@/lib/server-fns";
import { useFund } from "@/lib/FundContext";
import { useLang } from "@/lib/LangContext";
import { inr, isoDate } from "@/lib/format";
import { cn } from "@/lib/utils";

// Admin / cash handler: record any amount for a member. Exact, partial and advance payments all go
// through the same allocation (oldest open week first, then ahead).
export default function RecordPaymentDialog({ open, onOpenChange, memberId, onDone }) {
  const { lang, t } = useLang();
  const { members, settings } = useFund();
  const weekly = Number(settings?.weekly_amount) || 250;
  const active = useMemo(
    () => members.filter((m) => m.status === "active").sort((a, b) => (a.full_name || "").localeCompare(b.full_name || "")),
    [members]
  );

  const blank = () => ({
    member_id: memberId || "",
    amount: String(weekly),
    payment_date: isoDate(new Date()),
    method: "cash",
    reference: "",
    note: "",
  });
  const [form, setForm] = useState(blank);
  const [file, setFile] = useState(null); // payment proof (screenshot / receipt) for online payments
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (open) {
      setForm(blank());
      setFile(null);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, memberId]);

  const set = (key) => (event) => setForm((p) => ({ ...p, [key]: event.target.value }));
  const member = active.find((m) => m.id === form.member_id) || null;
  const amount = Number(form.amount);
  const plan = useAllocationPlan(member, amount);
  const online = form.method === "online";
  const canSubmit = member && amount > 0 && plan && plan.leftover === 0 && (!online || file) && !busy;

  const submit = async () => {
    if (!member) return toast.error(t("അംഗത്തെ തിരഞ്ഞെടുക്കുക", "Choose a member"));
    if (!(amount > 0)) return toast.error(t("തുക നൽകുക", "Enter an amount"));
    if (online && !file) return toast.error(t("ഓൺലൈൻ പേയ്‌മെന്റിന് തെളിവ് അപ്‌ലോഡ് ചെയ്യുക", "Upload the payment proof for online payments"));
    setBusy(true);
    try {
      const screenshot_uri = online && file ? await uploadPrivate(file) : undefined;
      const result = await recordPayment({
        data: {
          member_id: member.id,
          amount,
          method: form.method,
          payment_date: form.payment_date,
          reference: form.reference.trim() || undefined,
          screenshot_uri,
          note: form.note.trim() || undefined,
        },
      });
      toast.success(
        t(
          `${inr(amount)} രേഖപ്പെടുത്തി · ${result.weeksCovered} ആഴ്ച`,
          `${inr(amount)} recorded · ${result.weeksCovered} week${result.weeksCovered === 1 ? "" : "s"}`
        )
      );
      onOpenChange(false);
      onDone?.();
    } catch (error) {
      toast.error(error?.message || t("രേഖപ്പെടുത്താനായില്ല", "Could not record"));
    } finally {
      setBusy(false);
    }
  };

  const selectClass =
    "flex h-10 w-full rounded-md border border-input bg-background px-3 text-[14px] outline-none focus-visible:ring-2 focus-visible:ring-ring";

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto rounded-[1.4rem] border-border bg-background sm:max-w-md">
        <DialogHeader>
          <DialogTitle className={cn("text-[1.05rem] font-normal", lang === "en" ? "" : "font-mal")}>
            {t("പേയ്‌മെന്റ് രേഖപ്പെടുത്തുക", "Record payment")}
          </DialogTitle>
        </DialogHeader>

        <div className="space-y-3.5">
          <Field label={t("അംഗം", "Member")}>
            <select value={form.member_id} onChange={set("member_id")} className={selectClass}>
              <option value="">{t("തിരഞ്ഞെടുക്കുക…", "Choose…")}</option>
              {active.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.full_name}
                </option>
              ))}
            </select>
          </Field>

          <Field label={t("തുക (₹)", "Amount (₹)")}>
            <Input type="number" inputMode="decimal" min="1" step="1" value={form.amount} onChange={set("amount")} />
            <div className="mt-2 flex flex-wrap gap-1.5">
              {[1, 2, 4, 8, 12].map((n) => (
                <button
                  key={n}
                  type="button"
                  onClick={() => setForm((p) => ({ ...p, amount: String(weekly * n) }))}
                  className={cn(
                    "rounded-full border px-2.5 py-1 text-[12px]",
                    amount === weekly * n ? "border-primary/50 bg-primary/10 text-primary" : "border-border text-foreground/70"
                  )}
                >
                  {n} {t("ആഴ്ച", n === 1 ? "week" : "weeks")}
                </button>
              ))}
            </div>
          </Field>

          <AllocationPreview plan={member ? plan : null} amount={amount} />

          <div className="grid grid-cols-1 gap-3 min-[420px]:grid-cols-2">
            <Field label={t("തീയതി", "Payment date")}>
              <Input type="date" value={form.payment_date} max={isoDate(new Date())} onChange={set("payment_date")} />
            </Field>
            <Field label={t("രീതി", "Method")}>
              <select value={form.method} onChange={set("method")} className={selectClass}>
                <option value="cash">{t("പണം", "Cash")}</option>
                <option value="online">{t("ഓൺലൈൻ (UPI / ബാങ്ക്)", "Online (UPI / bank)")}</option>
              </select>
            </Field>
          </div>

          {online && (
            <Field label={t("പേയ്‌മെന്റ് തെളിവ് (സ്ക്രീൻഷോട്ട് / രസീത്)", "Payment proof (screenshot / receipt)")}>
              <label
                className={cn(
                  "flex cursor-pointer items-center gap-2 rounded-xl border border-dashed px-3 py-2.5 text-[13px] transition-colors hover:border-primary/40",
                  file ? "border-primary/40 bg-primary/5 text-foreground" : "border-border bg-card text-muted-foreground"
                )}
              >
                <Upload className="h-3.5 w-3.5 shrink-0" strokeWidth={1.8} />
                <span className="min-w-0 truncate">{file ? file.name : t("ഫയൽ തിരഞ്ഞെടുക്കുക (ചിത്രം / PDF)", "Choose a file (image or PDF)")}</span>
                <input
                  type="file"
                  accept="image/*,application/pdf"
                  className="hidden"
                  onChange={(event) => setFile(event.target.files?.[0] || null)}
                />
              </label>
            </Field>
          )}

          <Field label={t("ഇടപാട് റഫറൻസ്", "Transaction reference")}>
            <Input value={form.reference} onChange={set("reference")} maxLength={100} placeholder={t("UPI / ബാങ്ക് റഫ. (ഐച്ഛികം)", "UPI / bank ref (optional)")} />
          </Field>

          <Field label={t("കുറിപ്പ്", "Note")}>
            <Textarea value={form.note} onChange={set("note")} rows={2} maxLength={400} placeholder={t("ഐച്ഛികം", "Optional")} />
          </Field>

          <Button onClick={submit} disabled={!canSubmit} className="w-full rounded-full bg-primary py-5 text-[14px] text-primary-foreground">
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : t(`${inr(amount || 0)} രേഖപ്പെടുത്തുക`, `Record ${inr(amount || 0)}`)}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
