import { useMemo, useState } from "react";
import { createFileRoute } from "@tanstack/react-router";
import { toast } from "sonner";
import { Loader2, Percent, Split, Upload } from "lucide-react";
import PageHeader from "@/components/fund/PageHeader";
import SectionHeading from "@/components/fund/SectionHeading";
import EmptyState from "@/components/fund/EmptyState";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import Field from "@/components/fund/Field";
import { useFund } from "@/lib/FundContext";
import { formatDate, inr, isoDate } from "@/lib/format";
import { lateInterest, ruleSetting } from "@/lib/finance";
import { distributeInterest, recordFinePayment } from "@/lib/server-fns";
import { uploadPrivate } from "@/lib/uploads";
import { useLang } from "@/lib/LangContext";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/_authed/interest")({
  component: InterestPage,
});

function InterestPage() {
  const { t } = useLang();
  const fund = useFund();
  const { summary, distributions, contributions, settings, isAdmin, isHandler, members, cycle } = fund;
  const [open, setOpen] = useState(false);
  const [notes, setNotes] = useState("");
  const [busy, setBusy] = useState(false);
  const [fineFor, setFineFor] = useState(null); // { member_id, name, amount } while collecting a fine

  const available = Math.max(0, summary.interestCollected - summary.distributed);
  const activeCount = members.filter((m) => m.status === "active").length || 1;
  const perWeek = ruleSetting(settings, "late_interest_per_week");
  const grace = ruleSetting(settings, "late_interest_grace_weeks");

  // Rule 4(d): unpaid fines per member — on weeks still unpaid (growing) and on weeks paid late
  // (frozen at the day they were paid), minus what has already been collected.
  const fineRows = useMemo(() => {
    const byMember = new Map();
    for (const row of contributions) {
      if (cycle?.id && row.cycle_id !== cycle.id) continue;
      const late = lateInterest(row, settings);
      if (late.fineDue <= 0) continue;
      const current = byMember.get(row.member_id) || { member_id: row.member_id, name: row.member_name, amount: 0, weeks: 0, unpaidWeeks: 0 };
      current.amount += late.fineDue;
      current.weeks += 1;
      if (row.status !== "paid") current.unpaidWeeks += 1;
      byMember.set(row.member_id, current);
    }
    return Array.from(byMember.values()).sort((a, b) => b.amount - a.amount);
  }, [contributions, settings, cycle]);

  const distribute = async () => {
    setBusy(true);
    try {
      await distributeInterest({ data: { notes: notes || undefined } });
      toast.success(t("പലിശയും പിഴയും വിതരണം ചെയ്തു", "Interest and fines shared out"));
      setOpen(false);
      setNotes("");
      fund.reload();
    } catch (error) {
      toast.error(error?.message || t("വിതരണം നടത്താനായില്ല", "Couldn't distribute interest"));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="page-enter space-y-6">
      <PageHeader
        ml="പലിശയും പിഴയും"
        en="Interest & fines"
        description={t(
          "വർഷം മുഴുവൻ ലഭിച്ച പലിശയും പിഴയും അംഗങ്ങൾക്ക് തുല്യമായി വിതരണം ചെയ്യും (നിയമം 5(b)). വർഷത്തിനിടെ ഒഴിവായവർക്ക് ഒഴിവായ തീയതി വരെയുള്ള വിഹിതം (5(d)).",
          "Interest and fines collected during the year are shared equally among the members (rule 5(b)). Anyone who left mid-year gets their share up to the day they left (5(d))."
        )}
        action={
          isAdmin ? (
            <button
              onClick={() => setOpen(true)}
              disabled={available <= 0}
              className="flex items-center gap-1.5 rounded-full bg-primary px-4 py-2 text-[13px] text-primary-foreground disabled:opacity-40"
            >
              <Split className="h-3.5 w-3.5" strokeWidth={1.8} /> {t("വിതരണം ചെയ്യുക", "Share out")}
            </button>
          ) : null
        }
      />

      <div className="grid gap-3 sm:grid-cols-3">
        <div className="rounded-[1.2rem] border border-border bg-card px-4 py-3.5">
          <p className="text-[11.5px] uppercase tracking-[0.16em] text-muted-foreground">{t("ലഭിച്ചത്", "Collected")}</p>
          <p className="tnum mt-1 font-display text-[1.35rem] leading-none">{inr(summary.interestCollected)}</p>
        </div>
        <div className="rounded-[1.2rem] border border-border bg-card px-4 py-3.5">
          <p className="text-[11.5px] uppercase tracking-[0.16em] text-muted-foreground">{t("വിതരണം ചെയ്തത്", "Shared out")}</p>
          <p className="tnum mt-1 font-display text-[1.35rem] leading-none">{inr(summary.distributed)}</p>
        </div>
        <div className="rounded-[1.2rem] border border-primary/20 bg-primary/[0.06] px-4 py-3.5">
          <p className="text-[11.5px] uppercase tracking-[0.16em] text-primary/80">{t("ബാക്കി · ഏകദേശം / അംഗം", "Waiting · about / member")}</p>
          <p className="tnum mt-1 font-display text-[1.35rem] leading-none text-primary">
            {inr(available)} · {inr(Math.floor(available / activeCount))}
          </p>
        </div>
      </div>

      <section>
        <SectionHeading ml="അടയ്ക്കാനുള്ള പിഴ" en="Fines outstanding" />
        {fineRows.length === 0 ? (
          <EmptyState icon={Percent} ml="പിഴ ബാക്കിയില്ല" en="No fines outstanding" />
        ) : (
          <div className="overflow-hidden rounded-[1.2rem] border border-border bg-card">
            {fineRows.map((row, index) => (
              <div key={row.member_id} className={cn("flex flex-wrap items-center justify-between gap-3 px-4 py-3", index && "border-t border-border/70")}>
                <div>
                  <p className="font-mal text-[14px]">{row.name}</p>
                  <p className="mt-0.5 text-[12px] text-muted-foreground">
                    {row.weeks} {t("ആഴ്ചയ്ക്ക് പിഴ", row.weeks === 1 ? "week fined" : "weeks fined")}
                    {row.unpaidWeeks > 0 ? ` · ${row.unpaidWeeks} ${t("ഇപ്പോഴും അടച്ചിട്ടില്ല", "still unpaid")}` : ""}
                  </p>
                </div>
                <div className="flex items-center gap-3">
                  <p className="tnum text-[14px] text-red-700">{inr(row.amount)}</p>
                  {isHandler && (
                    <button
                      onClick={() => setFineFor(row)}
                      className="rounded-full bg-primary/10 px-3 py-1.5 text-[12.5px] text-primary"
                    >
                      {t("പിഴ വാങ്ങുക", "Collect fine")}
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
        <p className="mt-2 font-mal text-[12px] leading-relaxed text-muted-foreground">
          {t(
            `നിയമം 4(d) — ആഴ്ച അടവ് മുടങ്ങിയാൽ ആദ്യ ${grace} ആഴ്ച പിഴയില്ല; അതിനുശേഷം ആഴ്ചയിൽ ₹${perWeek}. അടവ് ഞായറാഴ്ച രാത്രി 9 മണിക്ക് മുമ്പ് (2(a)). ഒരു മാസത്തെ തുക ആദ്യ ആഴ്ച തന്നെ അടച്ചാൽ പിഴയില്ല (4(e)).`,
            `Rule 4(d) — after a missed weekly payment the first ${grace} week${grace === 1 ? " is" : "s are"} free; then ₹${perWeek} for every week it stays unpaid. Payments are due before 9:00 PM on Sunday (2(a)). Paying a month ahead in its first week means no fine (4(e)).`
          )}
        </p>
      </section>

      <section>
        <SectionHeading ml="വിതരണ ചരിത്രം" en="Distribution history" />
        {distributions.length === 0 ? (
          <EmptyState icon={Split} ml="ഇതുവരെ വിതരണം നടത്തിയിട്ടില്ല" en="No distributions yet" />
        ) : (
          <div className="space-y-2">
            {distributions.map((item) => (
              <article key={item.id} className="rounded-[1.2rem] border border-border bg-card px-4 py-3.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <p className="font-mal text-[14px]">{formatDate(item.distributed_date)}</p>
                    <p className="mt-0.5 text-[12px] text-muted-foreground">
                      {item.member_count} {t("അംഗങ്ങൾ", "members")} ·{" "}
                      {item.per_member != null
                        ? `${inr(item.per_member)} ${t("വീതം", "each")}`
                        : t("അംഗത്വ കാലയളവ് അനുസരിച്ച്", "by time in the fund")}{" "}
                      · {item.initiated_by}
                    </p>
                  </div>
                  <p className="tnum font-display text-[1.15rem] leading-none">{inr(item.total_amount)}</p>
                </div>
                {item.per_member == null && Array.isArray(item.allocations) && (
                  <p className="mt-2 text-[12px] text-muted-foreground">
                    {item.allocations.map((a) => `${a.member_name} ${inr(a.amount)}${a.left ? ` (${t("ഒഴിവായി", "left")})` : ""}`).join(" · ")}
                  </p>
                )}
                {item.notes && <p className="mt-2 font-mal text-[12.5px] text-muted-foreground">{item.notes}</p>}
              </article>
            ))}
          </div>
        )}
      </section>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="rounded-[1.4rem] border-border bg-background sm:max-w-sm">
          <DialogHeader>
            <DialogTitle className="font-mal text-[1.05rem] font-normal">{t("പലിശയും പിഴയും വിതരണം", "Share out interest & fines")}</DialogTitle>
          </DialogHeader>
          <div className="space-y-3.5">
            <div className="rounded-xl border border-border bg-card px-4 py-3">
              <p className="text-[11.5px] uppercase tracking-[0.14em] text-muted-foreground">{t("ആകെ", "Total")}</p>
              <p className="tnum mt-1 font-display text-[1.4rem] leading-none">{inr(available)}</p>
              <p className="mt-1 font-mal text-[12.5px] leading-relaxed text-muted-foreground">
                {t(
                  "ഓരോ തുകയും അത് ലഭിച്ച ദിവസം അംഗങ്ങളായിരുന്നവർക്കിടയിൽ തുല്യമായി വിഭജിക്കും. പൈസ വരെ കൃത്യം.",
                  "Each receipt is split equally among the people who were members on the day it came in — exact to the paisa."
                )}
              </p>
            </div>
            <Field label={t("കുറിപ്പ്", "Note")}>
              <Input value={notes} onChange={(event) => setNotes(event.target.value)} placeholder={t("ഓപ്ഷണൽ", "Optional")} />
            </Field>
            <Button onClick={distribute} disabled={busy} className="w-full rounded-full bg-primary py-5 text-[14px] text-primary-foreground">
              {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : t("വിതരണം സ്ഥിരീകരിക്കുക", "Confirm")}
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      <FineDialog target={fineFor} onClose={() => setFineFor(null)} onDone={() => fund.reload()} />
    </div>
  );
}

// Cash handler / admin records a fine payment (rule 4(d)); it goes to the oldest unpaid fines.
function FineDialog({ target, onClose, onDone }) {
  const { t } = useLang();
  const [amount, setAmount] = useState("");
  const [method, setMethod] = useState("cash");
  const [date, setDate] = useState(isoDate(new Date()));
  const [reference, setReference] = useState("");
  const [file, setFile] = useState(null);
  const [busy, setBusy] = useState(false);
  const [lastTarget, setLastTarget] = useState(null);

  if (target && target !== lastTarget) {
    setLastTarget(target);
    setAmount(String(target.amount));
    setMethod("cash");
    setDate(isoDate(new Date()));
    setReference("");
    setFile(null);
  }

  const submit = async () => {
    const value = Number(amount);
    if (!(value > 0)) return toast.error(t("തുക നൽകുക", "Enter an amount"));
    if (method === "online" && !file) return toast.error(t("ഓൺലൈൻ പേയ്‌മെന്റിന് തെളിവ് അപ്‌ലോഡ് ചെയ്യുക", "Upload the payment proof for online payments"));
    setBusy(true);
    try {
      const screenshot_uri = method === "online" && file ? await uploadPrivate(file) : undefined;
      await recordFinePayment({
        data: { member_id: target.member_id, amount: value, method, payment_date: date, reference: reference.trim() || undefined, screenshot_uri },
      });
      toast.success(t("പിഴ രേഖപ്പെടുത്തി", "Fine recorded"));
      onClose();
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
    <Dialog open={!!target} onOpenChange={(next) => !next && onClose()}>
      <DialogContent className="max-h-[90vh] overflow-y-auto rounded-[1.4rem] border-border bg-background sm:max-w-sm">
        <DialogHeader>
          <DialogTitle className="font-mal text-[1.05rem] font-normal">{t("പിഴ വാങ്ങുക", "Collect fine")}</DialogTitle>
        </DialogHeader>
        {target && (
          <div className="space-y-3.5">
            <div className="rounded-xl border border-border bg-card px-4 py-3">
              <p className="font-mal text-[14px]">{target.name}</p>
              <p className="tnum mt-1 text-[12.5px] text-muted-foreground">
                {t("ആകെ പിഴ", "Fines owed")} {inr(target.amount)}
              </p>
            </div>
            <Field label={t("തുക (₹)", "Amount (₹)")}>
              <Input type="number" min="1" max={target.amount} value={amount} onChange={(e) => setAmount(e.target.value)} />
            </Field>
            <div className="grid grid-cols-2 gap-3">
              <Field label={t("തീയതി", "Date")}>
                <Input type="date" value={date} max={isoDate(new Date())} onChange={(e) => setDate(e.target.value)} />
              </Field>
              <Field label={t("രീതി", "Method")}>
                <select value={method} onChange={(e) => setMethod(e.target.value)} className={selectClass}>
                  <option value="cash">{t("പണം", "Cash")}</option>
                  <option value="online">{t("ഓൺലൈൻ", "Online")}</option>
                </select>
              </Field>
            </div>
            {method === "online" && (
              <Field label={t("പേയ്‌മെന്റ് തെളിവ്", "Payment proof")}>
                <label className="flex cursor-pointer items-center gap-2 rounded-xl border border-dashed border-border bg-card px-3 py-2.5 text-[13px] text-muted-foreground hover:border-primary/40">
                  <Upload className="h-3.5 w-3.5 shrink-0" strokeWidth={1.8} />
                  <span className="min-w-0 truncate">{file ? file.name : t("ഫയൽ തിരഞ്ഞെടുക്കുക", "Choose a file")}</span>
                  <input type="file" accept="image/*,application/pdf" className="hidden" onChange={(e) => setFile(e.target.files?.[0] || null)} />
                </label>
              </Field>
            )}
            <Field label={t("റഫറൻസ്", "Reference")}>
              <Input value={reference} onChange={(e) => setReference(e.target.value)} maxLength={100} placeholder={t("ഐച്ഛികം", "Optional")} />
            </Field>
            <Button onClick={submit} disabled={busy} className="w-full rounded-full bg-primary py-5 text-[14px] text-primary-foreground">
              {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : t(`${inr(Number(amount) || 0)} രേഖപ്പെടുത്തുക`, `Record ${inr(Number(amount) || 0)}`)}
            </Button>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
