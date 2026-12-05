import { useEffect, useState } from "react";
import { createFileRoute } from "@tanstack/react-router";
import { toast } from "sonner";
import { CalendarClock, Loader2, LogOut, ShieldCheck, UserCog } from "lucide-react";
import PageHeader from "@/components/fund/PageHeader";
import SectionHeading from "@/components/fund/SectionHeading";
import Field from "@/components/fund/Field";
import StatusPill from "@/components/fund/StatusPill";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { useFund } from "@/lib/FundContext";
import { useAuth } from "@/lib/AuthContext";
import { addDays, formatDate, inr, isoDate, parseDay } from "@/lib/format";
import { closeCycle, saveFundSettings, startCycle, updateCycleDates } from "@/lib/server-fns";
import { cn } from "@/lib/utils";
import { useLang } from "@/lib/LangContext";

export const Route = createFileRoute("/_authed/settings")({
  component: SettingsPage,
});

function SettingsPage() {
  const { t, lang } = useLang();
  const fund = useFund();
  const { settings, isAdmin, cycle, summary, handovers, members, myMember } = fund;
  const { user, logout } = useAuth();
  const [form, setForm] = useState(null);
  const [busy, setBusy] = useState(false);
  const [cycleOpen, setCycleOpen] = useState(false);
  const [datesOpen, setDatesOpen] = useState(false);

  useEffect(() => {
    if (!settings || form) return;
    setForm({
      weekly_amount: String(settings.weekly_amount ?? 250),
      week_start_day: String(settings.week_start_day ?? 1),
      late_interest_per_week: String(settings.late_interest_per_week ?? 10),
      late_interest_grace_weeks: String(settings.late_interest_grace_weeks ?? 2),
      borrowing_interest_percent: String(settings.borrowing_interest_percent ?? 1),
      borrowing_interest_mode: settings.borrowing_interest_mode || "flat",
      emergency_requires_all: settings.emergency_requires_all !== false,
    });
  }, [settings, form]);

  const cashHandler = members.find((m) => m.fund_role === "cash_handler" && m.status === "active");

  const save = async () => {
    if (!form) return;
    setBusy(true);
    try {
      await saveFundSettings({
        data: {
          weekly_amount: Number(form.weekly_amount),
          week_start_day: cycle?.start_date ? parseDay(cycle.start_date).getDay() : Number(form.week_start_day),
          late_interest_per_week: Number(form.late_interest_per_week),
          late_interest_grace_weeks: Number(form.late_interest_grace_weeks),
          borrowing_interest_percent: Number(form.borrowing_interest_percent),
          borrowing_interest_mode: form.borrowing_interest_mode,
          emergency_requires_all: form.emergency_requires_all,
        },
      });
      toast.success(t("ക്രമീകരണങ്ങൾ സേവ് ചെയ്തു", "Settings saved"));
      fund.reload();
    } catch (error) {
      toast.error(error?.message || t("സേവ് ചെയ്യാനായില്ല", "Couldn't save"));
    } finally {
      setBusy(false);
    }
  };

  const closeCurrent = async () => {
    setBusy(true);
    try {
      const result = await closeCycle({ data: {} });
      toast.success(t(`സൈക്കിൾ അവസാനിപ്പിച്ചു · അവസാന ബാലൻസ് ${inr(result.balance)}`, `Cycle closed · final balance ${inr(result.balance)}`));
      fund.reload();
    } catch (error) {
      toast.error(error?.message || t("അവസാനിപ്പിക്കാനായില്ല", "Couldn't close the cycle"));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="page-enter space-y-6">
      <PageHeader
        ml="ക്രമീകരണങ്ങൾ"
        en="Settings"
        description={t(
          "ഫണ്ട് നിയമങ്ങളുടെ സംഖ്യകൾ, സൈക്കിൾ, ക്യാഷ് ഹാൻഡ്ലർ എന്നിവ ഇവിടെ നിയന്ത്രിക്കാം.",
          "Control the fund amounts, the cycle and the cash handler here."
        )}
      />

      <section className="rounded-[1.4rem] border border-border bg-card p-5">
        <SectionHeading ml="ഫണ്ട് ക്രമീകരണങ്ങൾ" en="Fund settings" />
        {!form ? (
          <p className="font-mal text-[13.5px] text-muted-foreground">{t("ലോഡ് ചെയ്യുന്നു…", "Loading…")}</p>
        ) : (
          <div className="space-y-4">
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label={t("ആഴ്ച സംഭാവന (₹)", "Weekly contribution (₹)")}>
                <Input
                  type="number"
                  value={form.weekly_amount}
                  disabled={!isAdmin}
                  onChange={(event) => setForm((p) => ({ ...p, weekly_amount: event.target.value }))}
                />
              </Field>
              <Field
                label={t("ആഴ്ച ആരംഭിക്കുന്ന ദിവസം", "Week starts on")}
                hint={
                  cycle?.start_date
                    ? t("ഫണ്ട് ആരംഭ തീയതിയെ പിന്തുടരുന്നു (മാറ്റാൻ 'തീയതികൾ മാറ്റുക')", "Follows the fund start date (change it with 'Edit dates')")
                    : t("സംഭാവന ആഴ്ച ഈ ദിവസം മുതൽ 7 ദിവസം", "Each contribution week runs 7 days from this day")
                }
              >
                <select
                  value={cycle?.start_date ? String(parseDay(cycle.start_date).getDay()) : form.week_start_day}
                  disabled={!isAdmin || Boolean(cycle?.start_date)}
                  onChange={(event) => setForm((p) => ({ ...p, week_start_day: event.target.value }))}
                  className="flex h-10 w-full rounded-md border border-input bg-background px-3 text-[14px] outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {[1, 2, 3, 4, 5, 6, 0].map((day) => (
                    <option key={day} value={String(day)}>
                      {/* 4 Jan 1970 was a Sunday, so 4 + day gives that weekday. */}
                      {new Intl.DateTimeFormat(lang === "en" ? "en-IN" : "ml-IN", { weekday: "long" }).format(new Date(1970, 0, 4 + day))}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label={t("കാലതാമസ പലിശ / ആഴ്ച (₹)", "Late interest / week (₹)")}>
                <Input
                  type="number"
                  value={form.late_interest_per_week}
                  disabled={!isAdmin}
                  onChange={(event) => setForm((p) => ({ ...p, late_interest_per_week: event.target.value }))}
                />
              </Field>
              <Field
                label={t("പലിശ ഇല്ലാത്ത ആഴ്ചകൾ", "Interest-free weeks")}
                hint={t("ആദ്യത്തെ എത്ര ആഴ്ച പലിശയില്ല", "How many weeks pass without interest")}
              >
                <Input
                  type="number"
                  value={form.late_interest_grace_weeks}
                  disabled={!isAdmin}
                  onChange={(event) => setForm((p) => ({ ...p, late_interest_grace_weeks: event.target.value }))}
                />
              </Field>
              <Field label={t("വായ്പ പലിശ (%)", "Borrowing interest (%)")}>
                <Input
                  type="number"
                  step="0.1"
                  value={form.borrowing_interest_percent}
                  disabled={!isAdmin}
                  onChange={(event) => setForm((p) => ({ ...p, borrowing_interest_percent: event.target.value }))}
                />
              </Field>
            </div>

            <div>
              <span className="mb-1.5 block font-mal text-[13px] text-muted-foreground">
                {t("വായ്പ പലിശ കണക്കാക്കുന്ന രീതി", "How borrowing interest is calculated")}
              </span>
              <div className="grid gap-2 sm:grid-cols-2">
                {[
                  {
                    value: "flat",
                    label: t("ഒരു തവണ മാത്രം", "Once only"),
                    hint: t("₹10,000 വായ്പയ്ക്ക് ₹100 പലിശ (ഒരിക്കൽ)", "₹100 interest on a ₹10,000 loan (one time)"),
                  },
                  {
                    value: "weekly",
                    label: t("ആഴ്ചതോറും", "Every week"),
                    hint: t("ഓരോ ആഴ്ചയും 1% വീതം കൂടും", "Adds 1% for each week it stays open"),
                  },
                ].map((option) => (
                  <button
                    key={option.value}
                    type="button"
                    disabled={!isAdmin}
                    onClick={() => setForm((p) => ({ ...p, borrowing_interest_mode: option.value }))}
                    className={cn(
                      "rounded-xl border px-3 py-2.5 text-left transition-colors",
                      form.borrowing_interest_mode === option.value
                        ? "border-primary/40 bg-primary/10"
                        : "border-border bg-background/60"
                    )}
                  >
                    <span className="block font-mal text-[13.5px]">{option.label}</span>
                    <span className="mt-0.5 block font-mal text-[12px] text-muted-foreground">{option.hint}</span>
                  </button>
                ))}
              </div>
            </div>

            {isAdmin && (
              <Button onClick={save} disabled={busy} className="rounded-full bg-primary px-5 py-2.5 text-[13.5px] text-primary-foreground">
                {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : t("സേവ് ചെയ്യുക", "Save")}
              </Button>
            )}
            {!isAdmin && (
              <p className="font-mal text-[12.5px] text-muted-foreground">
                {t("മാറ്റങ്ങൾ വരുത്താൻ സൂപ്പർ അഡ്മിന് മാത്രമേ കഴിയൂ.", "Only the super admin can make changes.")}
              </p>
            )}
          </div>
        )}
      </section>

      <section className="rounded-[1.4rem] border border-border bg-card p-5">
        <SectionHeading ml="ഫണ്ട് സൈക്കിൾ" en="Fund cycle" />
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <p className="font-mal text-[14.5px]">{cycle?.name || "—"}</p>
            <p className="mt-1 text-[12px] text-muted-foreground">
              {t("ആരംഭം", "Starts")} {formatDate(cycle?.start_date)} →{" "}
              {cycle?.proposed_close_date ? formatDate(cycle.proposed_close_date) : t("അവസാന തീയതി നിശ്ചയിച്ചിട്ടില്ല", "no end date")}
            </p>
          </div>
          <StatusPill tone={cycle?.status === "active" ? "paid" : "neutral"}>
            {cycle?.status === "active" ? t("നടന്നുകൊണ്ടിരിക്കുന്നു", "Active") : t("അവസാനിച്ചു", "Closed")}
          </StatusPill>
        </div>

        <dl className="mt-4 grid grid-cols-1 gap-3 border-t border-border/70 pt-4 min-[430px]:grid-cols-2 sm:grid-cols-4">
          {[
            [t("സംഭാവന", "Contributions"), inr(summary.contributionsTotal)],
            [t("പലിശ", "Interest"), inr(summary.interestCollected)],
            [t("വായ്പ ബാക്കി", "Loan outstanding"), inr(summary.outstanding)],
            [t("ബാലൻസ്", "Balance"), inr(summary.balance)],
          ].map(([label, value]) => (
            <div key={label}>
              <dt className="font-mal text-[11.5px] uppercase tracking-[0.1em] text-muted-foreground">{label}</dt>
              <dd className="tnum mt-0.5 text-[13.5px]">{value}</dd>
            </div>
          ))}
        </dl>

        {isAdmin && (
          <div className="mt-4 flex flex-wrap gap-2">
            {cycle?.status === "active" && (
              <button
                onClick={() => setDatesOpen(true)}
                className="flex items-center gap-1.5 rounded-full border border-border px-4 py-2 text-[13px] text-foreground/80"
              >
                <CalendarClock className="h-3.5 w-3.5" strokeWidth={1.8} /> {t("തീയതികൾ മാറ്റുക", "Edit dates")}
              </button>
            )}
            {cycle?.status === "active" ? (
              <button
                onClick={closeCurrent}
                disabled={busy}
                className="flex items-center gap-1.5 rounded-full border border-border px-4 py-2 text-[13px] text-foreground/80 disabled:opacity-50"
              >
                <CalendarClock className="h-3.5 w-3.5" strokeWidth={1.8} /> {t("സൈക്കിൾ അവസാനിപ്പിക്കുക", "Close this cycle")}
              </button>
            ) : (
              <button
                onClick={() => setCycleOpen(true)}
                className="rounded-full bg-primary px-4 py-2 text-[13px] text-primary-foreground"
              >
                {t("പുതിയ സൈക്കിൾ ആരംഭിക്കുക", "Start a new cycle")}
              </button>
            )}
          </div>
        )}
        <p className="mt-2 font-mal text-[12px] leading-relaxed text-muted-foreground">
          {t("ഓണം / വിഷു / ന്യൂ ഇയർ സമയത്ത് ഫണ്ട് പിരിഞ്ഞ് പുനരാരംഭിക്കുന്നു (നിയമം 15). പഴയ രേഖകൾ ഒരിക്കലും നീക്കം ചെയ്യില്ല.", "The fund is settled and restarted at Onam / Vishu / New Year (rule 15). Old records are never deleted.")}
        </p>
      </section>

      <section className="rounded-[1.4rem] border border-border bg-card p-5">
        <SectionHeading ml="ക്യാഷ് ഹാൻഡ്ലർ" en="Cash handler" />
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <span className="grid h-10 w-10 place-items-center rounded-full bg-secondary text-[14.5px]">
              {(cashHandler?.full_name || "—").charAt(0)}
            </span>
            <div>
              <p className="font-mal text-[14px]">{cashHandler?.full_name || t("നിയോഗിച്ചിട്ടില്ല", "Not assigned")}</p>
              <p className="mt-0.5 text-[12px] uppercase tracking-[0.14em] text-muted-foreground">Current handler</p>
            </div>
          </div>
          <div className="text-right">
            <p className="text-[11.5px] uppercase tracking-[0.14em] text-muted-foreground">Cash balance</p>
            <p className="tnum text-[14.5px]">{inr(summary.cashBalance)}</p>
          </div>
        </div>

        {handovers.length > 0 && (
          <div className="mt-4 space-y-2 border-t border-border/70 pt-3">
            <p className="text-[11px] uppercase tracking-[0.14em] text-muted-foreground">Handover history</p>
            {handovers.map((item) => (
              <div key={item.id} className="flex flex-wrap items-center justify-between gap-2 text-[12.5px]">
                <span className="font-mal">
                  {item.from_member_name} → {item.to_member_name}
                </span>
                <span className="tnum text-muted-foreground">
                  {inr(item.cash_balance)} · {formatDate(item.handover_date)}
                </span>
              </div>
            ))}
          </div>
        )}
        {isAdmin && (
          <p className="mt-3 flex items-center gap-1.5 font-mal text-[12px] text-muted-foreground">
            <UserCog className="h-3.5 w-3.5" strokeWidth={1.8} />{" "}
            {t("ഹാൻഡ്ലർ മാറ്റാൻ അംഗങ്ങൾ പേജ് ഉപയോഗിക്കുക.", "Use the members page to change the handler.")}
          </p>
        )}
      </section>

      <section className="rounded-[1.4rem] border border-border bg-card p-5">
        <SectionHeading ml="എന്റെ അക്കൗണ്ട്" en="My account" />
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="font-mal text-[14px]">{myMember?.full_name || user?.full_name}</p>
            <p className="mt-0.5 text-[12px] text-muted-foreground">{user?.email}</p>
          </div>
          <button
            onClick={() => logout()}
            className="flex items-center gap-1.5 rounded-full border border-border px-4 py-2 text-[13px] text-foreground/80"
          >
            <LogOut className="h-3.5 w-3.5" strokeWidth={1.8} /> {t("പുറത്ത് കടക്കുക", "Sign out")}
          </button>
        </div>
        <div className="mt-4 flex items-start gap-2 rounded-xl border border-dashed border-border bg-background/60 px-3 py-2.5">
          <ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0 text-muted-foreground" strokeWidth={1.8} />
          <p className="font-mal text-[12px] leading-relaxed text-muted-foreground">
            {t("ഈ ആപ്പ് അംഗങ്ങൾക്ക് മാത്രമുള്ളതാണ് (നിയമം 8). ഫണ്ട് വിവരങ്ങൾ പുറത്ത് പങ്കുവയ്ക്കരുത്. എല്ലാ സാമ്പത്തിക മാറ്റങ്ങളും ഓഡിറ്റ് ലോഗിൽ രേഖപ്പെടുത്തുന്നു.", "This app is for members only (rule 8). Don't share fund details outside the group. Every financial change is written to the audit log.")}
          </p>
        </div>
      </section>

      <StartCycleDialog open={cycleOpen} onOpenChange={setCycleOpen} onDone={() => fund.reload()} />
      <CycleDatesDialog open={datesOpen} onOpenChange={setDatesOpen} cycle={cycle} onDone={() => fund.reload()} />
    </div>
  );
}

function checkDates({ start_date, proposed_close_date }, t) {
  if (!start_date) return t("ആരംഭ തീയതി നൽകുക", "Pick a start date");
  if (proposed_close_date && proposed_close_date <= start_date) {
    return t("അവസാന തീയതി ആരംഭ തീയതിക്ക് ശേഷമായിരിക്കണം", "The close date must be after the start date");
  }
  return null;
}

// End date is optional — empty means the cycle stays open until the admin closes it.
function CloseDateField({ value, onChange }) {
  const { t } = useLang();
  return (
    <Field label={t("അവസാനിക്കേണ്ട തീയതി (ഐച്ഛികം)", "Expected close date (optional)")}>
      <div className="flex items-center gap-2">
        <Input type="date" value={value} onChange={(event) => onChange(event.target.value)} />
        {value && (
          <button
            type="button"
            onClick={() => onChange("")}
            className="shrink-0 rounded-full border border-border px-3 py-1.5 text-[12px] text-foreground/80"
          >
            {t("മായ്ക്കുക", "Clear")}
          </button>
        )}
      </div>
    </Field>
  );
}

function CycleDatesDialog({ open, onOpenChange, cycle, onDone }) {
  const { t } = useLang();
  const [form, setForm] = useState({ start_date: "", proposed_close_date: "" });
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open) return;
    setForm({
      start_date: cycle?.start_date || isoDate(new Date()),
      proposed_close_date: cycle?.proposed_close_date || "",
    });
  }, [open, cycle]);

  const submit = async () => {
    const error = checkDates(form, t);
    if (error) return toast.error(error);
    setBusy(true);
    try {
      await updateCycleDates({ data: { start_date: form.start_date, proposed_close_date: form.proposed_close_date || null } });
      toast.success(t("ഫണ്ട് തീയതികൾ പുതുക്കി", "Fund dates updated"));
      onOpenChange(false);
      onDone?.();
    } catch (error) {
      toast.error(error?.message || t("പുതുക്കാനായില്ല", "Couldn't update the dates"));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="rounded-[1.4rem] border-border bg-background sm:max-w-sm">
        <DialogHeader>
          <DialogTitle className="font-mal text-[1.05rem] font-normal">{t("ഫണ്ട് തീയതികൾ", "Fund dates")}</DialogTitle>
        </DialogHeader>
        <div className="space-y-3.5">
          <Field label={t("ഫണ്ട് ആരംഭ തീയതി", "Fund start date")}>
            <Input type="date" value={form.start_date} onChange={(event) => setForm((p) => ({ ...p, start_date: event.target.value }))} />
          </Field>
          <CloseDateField value={form.proposed_close_date} onChange={(v) => setForm((p) => ({ ...p, proposed_close_date: v }))} />
          <p className="font-mal text-[12px] leading-relaxed text-muted-foreground">
            {t(
              "ആരംഭ തീയതിക്ക് മുമ്പുള്ള ആഴ്ചകൾക്ക് സംഭാവന സൃഷ്ടിക്കാൻ കഴിയില്ല.",
              "Contribution weeks can't be generated before the start date."
            )}
          </p>
          <Button onClick={submit} disabled={busy} className="w-full rounded-full bg-primary py-5 text-[14px] text-primary-foreground">
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : t("സേവ് ചെയ്യുക", "Save")}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function StartCycleDialog({ open, onOpenChange, onDone }) {
  const { t } = useLang();
  const [form, setForm] = useState({
    name: "",
    start_date: isoDate(new Date()),
    proposed_close_date: "",
  });
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    if (form.name.trim().length < 2) return toast.error(t("സൈക്കിളിന് പേര് നൽകുക", "Give the cycle a name"));
    const error = checkDates(form, t);
    if (error) return toast.error(error);
    setBusy(true);
    try {
      await startCycle({
        data: {
          name: form.name.trim(),
          start_date: form.start_date,
          proposed_close_date: form.proposed_close_date || null,
        },
      });
      toast.success(t("പുതിയ സൈക്കിൾ ആരംഭിച്ചു", "New cycle started"));
      onOpenChange(false);
      onDone?.();
    } catch (error) {
      toast.error(error?.message || t("ആരംഭിക്കാനായില്ല", "Couldn't start the cycle"));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="rounded-[1.4rem] border-border bg-background sm:max-w-sm">
        <DialogHeader>
          <DialogTitle className="font-mal text-[1.05rem] font-normal">{t("പുതിയ ഫണ്ട് സൈക്കിൾ", "New fund cycle")}</DialogTitle>
        </DialogHeader>
        <div className="space-y-3.5">
          <Field label={t("സൈക്കിളിന്റെ പേര്", "Cycle name")}>
            <Input
              value={form.name}
              onChange={(event) => setForm((p) => ({ ...p, name: event.target.value }))}
              placeholder={t("ഉദാ: ഓണം 2026", "e.g. Onam 2026")}
            />
          </Field>
          <Field label={t("ആരംഭ തീയതി", "Start date")}>
            <Input type="date" value={form.start_date} onChange={(event) => setForm((p) => ({ ...p, start_date: event.target.value }))} />
          </Field>
          <CloseDateField value={form.proposed_close_date} onChange={(v) => setForm((p) => ({ ...p, proposed_close_date: v }))} />
          <Button onClick={submit} disabled={busy} className="w-full rounded-full bg-primary py-5 text-[14px] text-primary-foreground">
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : t("ആരംഭിക്കുക", "Start")}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}