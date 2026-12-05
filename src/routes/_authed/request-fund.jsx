import { useState } from "react";
import { createFileRoute } from "@tanstack/react-router";
import { toast } from "sonner";
import { Banknote, Check, Clock, Loader2, Send, Undo2, Wallet } from "lucide-react";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import { Button } from "@/components/ui/button";
import Field from "@/components/fund/Field";
import PageHeader from "@/components/fund/PageHeader";
import SectionHeading from "@/components/fund/SectionHeading";
import StatusPill from "@/components/fund/StatusPill";
import EmptyState from "@/components/fund/EmptyState";
import NewRequestDialog from "@/components/withdrawals/NewRequestDialog";
import RepayDialog from "@/components/withdrawals/RepayDialog";
import { useFund } from "@/lib/FundContext";
import { formatDate, inr } from "@/lib/format";
import { loanSummary, ruleSetting } from "@/lib/finance";
import { decideWithdrawal } from "@/lib/server-fns";
import { useLang } from "@/lib/LangContext";

export const Route = createFileRoute("/_authed/request-fund")({
  component: RequestFundPage,
});

const STATUS_TONE = {
  submitted: "pending",
  under_review: "partial",
  approved: "accent",
  rejected: "overdue",
  disbursed: "neutral",
  repaid: "paid",
};

const STATUS_LABEL = {
  submitted: { ml: "സമർപ്പിച്ചു", en: "Submitted" },
  under_review: { ml: "പരിശോധനയിൽ", en: "Under review" },
  approved: { ml: "അനുമതി", en: "Approved" },
  rejected: { ml: "നിരസിച്ചു", en: "Rejected" },
  disbursed: { ml: "നൽകി", en: "Disbursed" },
  repaid: { ml: "തിരിച്ചടച്ചു", en: "Repaid" },
};

function RequestFundPage() {
  const { t } = useLang();
  const fund = useFund();
  const { withdrawals, settings, summary, myMember, isAdmin, isHandler, members } = fund;
  // Rule 3(b): one member may borrow at most 65% of the available pool at a time.
  const capPct = ruleSetting(settings, "loan_max_pool_percent");
  const capAmount = Math.floor((Math.max(0, summary.balance) * capPct) / 100);
  const [open, setOpen] = useState(false);
  const [repay, setRepay] = useState(null);
  const [busy, setBusy] = useState(null);
  const [reasonFor, setReasonFor] = useState(null); // { id, action: "reject" | "reason", current }

  const openLoans = withdrawals.filter((w) => ["approved", "disbursed"].includes(w.status));
  const awaiting = withdrawals.filter((w) => ["submitted", "under_review"].includes(w.status));

  const outstandingFor = (email) =>
    withdrawals
      .filter((w) => w.member_email === email && ["approved", "disbursed"].includes(w.status))
      .reduce((sum, w) => sum + loanSummary(w, settings).remaining, 0);

  const act = async (id, action, note) => {
    // Rejecting needs a reason: open the reason dialog first.
    if ((action === "reject" || action === "reason") && note === undefined) {
      const w = withdrawals.find((x) => x.id === id);
      setReasonFor({ id, action, current: w?.decision_note || "" });
      return;
    }
    setBusy(id + action);
    try {
      await decideWithdrawal({ data: { id, action, note } });
      setReasonFor(null);
      toast.success(action === "disburse" ? t("തുക നൽകി രേഖപ്പെടുത്തി", "Payout recorded") : action === "approve" ? t("അനുമതി നൽകി", "Approved") : action === "reject" ? t("നിരസിച്ചു", "Rejected") : action === "reason" ? t("കാരണം ചേർത്തു", "Reason saved") : t("പരിശോധനയിലേക്ക് മാറ്റി", "Moved to review"));
      fund.reload();
    } catch (error) {
      toast.error(error?.message || t("നടപടി പരാജയപ്പെട്ടു", "Action failed"));
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="page-enter space-y-6">
      <PageHeader
        ml="ഫണ്ട് അഭ്യർത്ഥന"
        en="Request fund · borrowing"
        description={t(
          "ഗ്രൂപ്പ് ഫണ്ടിൽ നിന്ന് വായ്പ ആവശ്യപ്പെടാം. സൂപ്പർ അഡ്മിൻ പരിശോധിച്ച് അനുമതി നൽകും.",
          "Request a loan from the group fund. The super admin reviews and approves it."
        )}
        action={
          <button
            onClick={() => setOpen(true)}
            className="flex items-center gap-1.5 rounded-full bg-primary px-4 py-2 text-[13px] text-primary-foreground"
          >
            <Send className="h-3.5 w-3.5" strokeWidth={1.8} /> {t("പുതിയ അഭ്യർത്ഥന", "New request")}
          </button>
        }
      />

      <div className="grid gap-3 sm:grid-cols-3">
        <div className="rounded-[1.2rem] border border-border bg-card px-4 py-3.5">
          <p className="text-[11.5px] uppercase tracking-[0.16em] text-muted-foreground">Available balance</p>
          <p className="tnum mt-1 font-display text-[1.3rem] leading-none">{inr(summary.balance)}</p>
        </div>
        <div className="rounded-[1.2rem] border border-border bg-card px-4 py-3.5">
          <p className="text-[11.5px] uppercase tracking-[0.16em] text-muted-foreground">Open loans</p>
          <p className="tnum mt-1 font-display text-[1.3rem] leading-none">{openLoans.length}</p>
        </div>
        <div className="rounded-[1.2rem] border border-border bg-card px-4 py-3.5">
          <p className="text-[11.5px] uppercase tracking-[0.16em] text-muted-foreground">My outstanding</p>
          <p className="tnum mt-1 font-display text-[1.3rem] leading-none">{inr(outstandingFor(myMember?.user_email))}</p>
        </div>
      </div>

      <section className="rounded-[1.2rem] border border-dashed border-primary/25 bg-primary/[0.04] px-4 py-3">
        <p className="font-mal text-[13px] leading-relaxed text-primary/90">
          {t(
            `നിയമം 4(a): 7 ദിവസത്തിനകം തിരിച്ചടച്ചാൽ ${ruleSetting(settings, "loan_interest_week_percent")}% പലിശ; രണ്ടാമത്തെ ആഴ്ച മുതൽ പ്രതിമാസം ${ruleSetting(settings, "loan_interest_month_percent")}%. പരമാവധി പൂളിന്റെ ${ruleSetting(settings, "loan_max_pool_percent")}% (3(b)), ${ruleSetting(settings, "loan_max_days")} ദിവസത്തിനകം തീർക്കണം (4(c)).`,
            `Rule 4(a): ${ruleSetting(settings, "loan_interest_week_percent")}% interest if repaid within 7 days; from the second week ${ruleSetting(settings, "loan_interest_month_percent")}% per month. Max ${ruleSetting(settings, "loan_max_pool_percent")}% of the pool (3(b)); settle within ${ruleSetting(settings, "loan_max_days")} days (4(c)).`
          )}
        </p>
      </section>

      {isAdmin && awaiting.length > 0 && (
        <section>
          <SectionHeading ml="അനുമതിക്കായി കാത്തിരിക്കുന്നു" en="Awaiting your decision" />
          <div className="space-y-3">
            {awaiting.map((w) => {
              const memberOutstanding = outstandingFor(w.member_email);
              const repaidCount = withdrawals.filter((x) => x.member_email === w.member_email && x.status === "repaid").length;
              return (
                <article key={w.id} className="rounded-[1.3rem] border border-border bg-card p-4">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <p className="font-mal text-[15px]">{w.member_name}</p>
                      <p className="mt-1 font-mal text-[13px] text-muted-foreground">{w.purpose}</p>
                    </div>
                    <p className="tnum font-display text-[1.25rem] leading-none">{inr(w.amount)}</p>
                  </div>

                      <dl className="mt-3 grid grid-cols-1 gap-2 border-t border-border/70 pt-3 min-[430px]:grid-cols-2 sm:grid-cols-4">
                    <div>
                      <dt className="text-[11.5px] uppercase tracking-[0.12em] text-muted-foreground">Fund balance</dt>
                      <dd className="tnum mt-0.5 text-[13.5px]">{inr(summary.balance)}</dd>
                    </div>
                    <div>
                      <dt className="text-[11.5px] uppercase tracking-[0.12em] text-muted-foreground">Their loans</dt>
                      <dd className="tnum mt-0.5 text-[13.5px]">{inr(memberOutstanding)}</dd>
                    </div>
                    <div>
                      <dt className="text-[11.5px] uppercase tracking-[0.12em] text-muted-foreground">Repaid before</dt>
                      <dd className="tnum mt-0.5 text-[13.5px]">{repaidCount}</dd>
                    </div>
                    <div>
                      <dt className="text-[11.5px] uppercase tracking-[0.12em] text-muted-foreground">Repay by</dt>
                      <dd className="mt-0.5 text-[13.5px]">{formatDate(w.expected_repayment_date)}</dd>
                    </div>
                  </dl>

                  <div className="mt-3 flex flex-wrap gap-2">
                    <button
                      onClick={() => act(w.id, "approve")}
                      disabled={busy === w.id + "approve" || Number(w.amount) > capAmount}
                      className="flex items-center gap-1 rounded-full bg-emerald-600/12 px-3 py-1.5 text-[12.5px] text-emerald-800 disabled:opacity-40"
                    >
                      <Check className="h-3.5 w-3.5" strokeWidth={2} /> {t("അനുമതി", "Approve")}
                    </button>
                    <button
                      onClick={() => act(w.id, "review")}
                      disabled={busy === w.id + "review"}
                      className="flex items-center gap-1 rounded-full border border-border px-3 py-1.5 text-[12.5px] text-muted-foreground"
                    >
                      <Clock className="h-3.5 w-3.5" strokeWidth={1.8} /> {t("പരിശോധനയിൽ", "Review")}
                    </button>
                    <button
                      onClick={() => act(w.id, "reject")}
                      disabled={busy === w.id + "reject"}
                      className="flex items-center gap-1 rounded-full bg-red-600/10 px-3 py-1.5 text-[12.5px] text-red-800"
                    >
                      <Undo2 className="h-3.5 w-3.5" strokeWidth={1.8} /> {t("നിരസിക്കുക", "Reject")}
                    </button>
                    {Number(w.amount) > summary.balance ? (
                      <span className="self-center font-mal text-[12px] text-red-700">
                        {t("ബാലൻസ് മതിയാകില്ല", "Not enough balance")}
                      </span>
                    ) : Number(w.amount) > capAmount ? (
                      <span className="self-center font-mal text-[12px] text-red-700">
                        {t(`പൂളിന്റെ ${capPct}% (${inr(capAmount)}) കവിയുന്നു — നിയമം 3(b)`, `Over ${capPct}% of the pool (${inr(capAmount)}) — rule 3(b)`)}
                      </span>
                    ) : null}
                  </div>
                </article>
              );
            })}
          </div>
        </section>
      )}

      <section>
        <SectionHeading ml="വായ്പകൾ" en="Loans & requests" />
        {withdrawals.length === 0 ? (
          <EmptyState
            icon={Banknote}
            ml="ഇതുവരെ ഫണ്ട് അഭ്യർത്ഥനകൾ ഇല്ല"
            en="No fund requests yet"
            action={
              <button onClick={() => setOpen(true)} className="rounded-full bg-primary px-4 py-2 text-[13px] text-primary-foreground">
                {t("ആദ്യ അഭ്യർത്ഥന സമർപ്പിക്കുക", "Submit the first request")}
              </button>
            }
          />
        ) : (
          <div className="space-y-3">
            {withdrawals.map((w) => {
              const schedule = loanSummary(w, settings);
              return (
                <article key={w.id} className="rounded-[1.3rem] border border-border bg-card p-4">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="font-mal text-[14.5px]">{w.member_name}</p>
                      <p className="mt-1 font-mal text-[13px] text-muted-foreground">
                        {w.purpose} · {formatDate(w.request_date)}
                      </p>
                      {w.status === "rejected" && (
                        <div className="mt-1.5 flex flex-wrap items-center gap-2">
                          <p className={w.decision_note ? "text-[12.5px] text-red-700 dark:text-red-400" : "text-[12.5px] italic text-muted-foreground"}>
                            {w.decision_note
                              ? `${t("കാരണം", "Reason")}: ${w.decision_note}`
                              : t("കാരണം രേഖപ്പെടുത്തിയിട്ടില്ല", "No reason recorded")}
                          </p>
                          {isAdmin && (
                            <button onClick={() => act(w.id, "reason")} className="text-[12px] text-primary hover:underline">
                              {w.decision_note ? t("മാറ്റുക", "Edit") : t("കാരണം ചേർക്കുക", "Add reason")}
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                    <div className="flex items-center gap-2">
                      {w.priority === "emergency" && <StatusPill tone="overdue">{t("അടിയന്തിരം", "Emergency")}</StatusPill>}
                      {schedule.overdue && <StatusPill tone="overdue">{t("കാലാവധി കഴിഞ്ഞു", "Overdue")}</StatusPill>}
                      <StatusPill tone={STATUS_TONE[w.status]}>
                        {t(STATUS_LABEL[w.status].ml, STATUS_LABEL[w.status].en)}
                      </StatusPill>
                      <p className="tnum font-display text-[1.15rem] leading-none">{inr(w.amount)}</p>
                    </div>
                  </div>

                  {["approved", "disbursed", "repaid"].includes(w.status) && (
                    <>
                  <dl className="mt-3 grid grid-cols-1 gap-2 border-t border-border/70 pt-3 min-[430px]:grid-cols-2 sm:grid-cols-4">
                        <div>
                          <dt className="text-[11.5px] uppercase tracking-[0.12em] text-muted-foreground">Principal</dt>
                          <dd className="tnum mt-0.5 text-[13.5px]">{inr(schedule.principal)}</dd>
                        </div>
                        <div>
                          <dt className="text-[11.5px] uppercase tracking-[0.12em] text-muted-foreground">
                            Interest · {schedule.rate}% · {schedule.days}d
                          </dt>
                          <dd className="tnum mt-0.5 text-[13.5px]">{inr(schedule.interest)}</dd>
                        </div>
                        <div>
                          <dt className="text-[11.5px] uppercase tracking-[0.12em] text-muted-foreground">Total paid</dt>
                          <dd className="tnum mt-0.5 text-[13.5px]">{inr(schedule.paid)}</dd>
                        </div>
                        <div>
                          <dt className="text-[11.5px] uppercase tracking-[0.12em] text-muted-foreground">Remaining</dt>
                          <dd className="tnum mt-0.5 text-[13.5px]">{inr(schedule.remaining)}</dd>
                        </div>
                      </dl>
                      <div className="mt-3 flex flex-wrap items-center gap-2">
                        {isAdmin && w.status === "approved" && (
                          <button
                            onClick={() => act(w.id, "disburse")}
                            disabled={busy === w.id + "disburse"}
                            className="flex items-center gap-1 rounded-full bg-primary px-3 py-1.5 text-[12.5px] text-primary-foreground"
                          >
                            <Wallet className="h-3.5 w-3.5" strokeWidth={1.8} /> {t("തുക നൽകുക", "Disburse")}
                          </button>
                        )}
                        {isHandler && w.status !== "repaid" && (
                          <button
                            onClick={() => setRepay(w)}
                            className="rounded-full border border-border px-3 py-1.5 text-[12.5px] text-foreground/80"
                          >
                            {t("തിരിച്ചടവ് രേഖപ്പെടുത്തുക", "Record repayment")}
                          </button>
                        )}
                        {w.status === "repaid" && (
                          <span className="font-mal text-[12px] text-emerald-700">
                            {t("തീർത്തു", "Settled")} · {formatDate(w.repaid_date)}
                          </span>
                        )}
                      </div>
                    </>
                  )}
                </article>
              );
            })}
          </div>
        )}
      </section>

      <NewRequestDialog
        open={open}
        onOpenChange={setOpen}
        availableBalance={summary.balance}
        onDone={() => fund.reload()}
      />

      <ReasonDialog
        target={reasonFor}
        busy={!!reasonFor && busy === reasonFor.id + reasonFor.action}
        onClose={() => setReasonFor(null)}
        onSubmit={(note) => act(reasonFor.id, reasonFor.action, note)}
      />

      {repay && (
        <RepayDialog
          loan={repay}
          remaining={loanSummary(repay, settings).remaining}
          open={!!repay}
          onOpenChange={(next) => !next && setRepay(null)}
          onDone={() => fund.reload()}
        />
      )}
    </div>
  );
}

// Asks for the reason when rejecting a request (or adding one to an old rejection).
function ReasonDialog({ target, busy, onClose, onSubmit }) {
  const { t } = useLang();
  const [note, setNote] = useState("");
  const [lastTarget, setLastTarget] = useState(null);
  if (target && target !== lastTarget) {
    setLastTarget(target);
    setNote(target.current || "");
  }
  const valid = note.trim().length >= 3;

  return (
    <Dialog open={!!target} onOpenChange={(next) => !next && onClose()}>
      <DialogContent className="rounded-[1.4rem] border-border bg-background sm:max-w-sm">
        <DialogHeader>
          <DialogTitle className="font-mal text-[1.05rem] font-normal">
            {target?.action === "reject" ? t("അഭ്യർത്ഥന നിരസിക്കുക", "Reject request") : t("നിരസിച്ചതിന്റെ കാരണം", "Reason for rejection")}
          </DialogTitle>
        </DialogHeader>
        <div className="space-y-3.5">
          <Field label={t("കാരണം", "Reason")} hint={t("അംഗത്തിന് ഇത് കാണാനും അറിയിപ്പായി ലഭിക്കാനും കഴിയും", "The member sees this and is notified")}>
            <Textarea
              rows={3}
              maxLength={400}
              value={note}
              autoFocus
              onChange={(e) => setNote(e.target.value)}
              placeholder={t("ഉദാ: പൂളിന്റെ 65% കവിയുന്നു (നിയമം 3(b))", "e.g. Over 65% of the pool (rule 3(b))")}
            />
          </Field>
          <Button
            onClick={() => onSubmit(note.trim())}
            disabled={!valid || busy}
            className="w-full rounded-full bg-red-600 py-5 text-[14px] text-white hover:bg-red-700"
          >
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : target?.action === "reject" ? t("നിരസിക്കുക", "Reject") : t("സേവ് ചെയ്യുക", "Save")}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
