import { useEffect, useState } from "react";
import { createFileRoute, Link } from "@tanstack/react-router";
import {
  ArrowRight,
  ArrowUpRight,
  CalendarDays,
  ClipboardCheck,
  HandCoins,
  ShieldCheck,
  Siren,
} from "lucide-react";
import StatCard from "@/components/fund/StatCard";
import WeeklyCard from "@/components/dashboard/WeeklyCard";
import QuickActions from "@/components/dashboard/QuickActions";
import ActivityFeed from "@/components/dashboard/ActivityFeed";
import EmptyState from "@/components/fund/EmptyState";
import { useFund } from "@/lib/FundContext";
import { useLang } from "@/lib/LangContext";
import { cn } from "@/lib/utils";
import { addDays, formatDate, formatDateTime, fundWeekStart, inr } from "@/lib/format";

export const Route = createFileRoute("/_authed/dashboard")({
  component: DashboardPage,
});

const ACTIVITY_TYPE = {
  weekly_contribution: "contribution",
  fund_withdrawal: "withdrawal",
  loan_repayment: "repayment",
  late_interest: "interest",
  borrowing_interest: "interest",
  fund_expense: "withdrawal",
  interest_distribution: "interest",
  other: "request",
};

const ACTIVITY_LABEL = {
  weekly_contribution: { ml: "ആഴ്ച വരവ്", en: "Weekly contribution" },
  fund_withdrawal: { ml: "ഫണ്ട് വായ്പ", en: "Fund lent out" },
  loan_repayment: { ml: "വായ്പ തിരിച്ചടവ്", en: "Loan repayment" },
  late_interest: { ml: "വൈകിയ പലിശ", en: "Late interest" },
  borrowing_interest: { ml: "വായ്പ പലിശ", en: "Borrowing interest" },
  fund_expense: { ml: "ഫണ്ട് ചെലവ്", en: "Fund expense" },
  interest_distribution: { ml: "പലിശ വിതരണം", en: "Interest distribution" },
  other: { ml: "മറ്റ് ഇടപാട്", en: "Other transaction" },
};

function localKey(date) {
  const d = new Date(date);
  const pad = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function txnDayKey(row) {
  const raw = row.txn_date || row.created_date;
  if (!raw) return "";
  if (/^\d{4}-\d{2}-\d{2}$/.test(String(raw))) return String(raw);
  return localKey(raw);
}

function DashboardPage() {
  const fund = useFund();
  const { lang, t } = useLang();
  const { settings, summary, myMember, transactions, withdrawals, weekContributions, cycle } = fund;
  const [now, setNow] = useState(null);

  useEffect(() => setNow(new Date()), []);

  const locale = lang === "en" ? "en-IN" : "ml-IN";
  const monday = fundWeekStart(now || new Date(), settings?.week_start_day ?? 1, cycle?.start_date);
  const sunday = addDays(monday, 6);
  const range = `${formatDate(monday, locale)} - ${formatDate(sunday, locale)}`;
  const paid = weekContributions.filter((c) => c.status === "paid");
  const firstName = (myMember?.full_name || "").split(" ")[0];
  const weekCollected = weekContributions.reduce((sum, c) => sum + Number(c.amount_paid || 0), 0);

  const todayKey = localKey(now || new Date());
  const notStarted = Boolean(now && cycle?.start_date && todayKey < cycle.start_date);
  const days = Array.from({ length: 7 }, (_, i) => {
    const date = addDays(monday, i);
    const key = localKey(date);
    const value = transactions
      .filter((row) => row.category === "weekly_contribution" && row.status !== "rejected" && txnDayKey(row) === key)
      .reduce((sum, row) => sum + (Number(row.amount) || 0), 0);
    return {
      key,
      value,
      today: key === todayKey,
      label: new Intl.DateTimeFormat(locale, { weekday: "short" }).format(date),
      date: new Intl.DateTimeFormat(locale, { day: "numeric", month: "short" }).format(date),
    };
  });

  const pendingVerification = transactions.filter((row) => row.status === "pending").length;
  const pendingRequests = withdrawals.filter((w) => ["submitted", "under_review"].includes(w.status)).length;

  const activities = transactions.slice(0, 5).map((row) => {
    const label = ACTIVITY_LABEL[row.category];
    const status =
      row.status === "verified" ? t("പരിശോധിച്ചു", "Verified") : row.status === "pending" ? t("തീർച്ചപ്പെടുത്താനുണ്ട്", "Pending") : t("നിരസിച്ചു", "Rejected");
    return {
      type: ACTIVITY_TYPE[row.category] || "request",
      title: `${row.member_name || "FUND"} - ${label ? t(label.ml, label.en) : t("മറ്റ് ഇടപാട്", "Other transaction")}`,
      meta: `${row.method === "cash" ? t("പണം", "Cash") : t("ഓൺലൈൻ", "Online")} · ${status}`,
      amount: Number(row.amount) || 0,
      when: formatDateTime(row.created_date || row.txn_date),
    };
  });

  const leadFont = lang === "en" ? "" : "font-mal";

  return (
    <div className="page-enter space-y-6">
      <header className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-start sm:justify-between sm:gap-4">
        <div className="min-w-0 flex-1">
          <p className="text-[14.5px] text-foreground/80">{now ? formatDate(now, locale) : "—"}</p>
          <h1 className={cn("mt-1 max-w-full break-words text-[1.6rem] font-bold leading-snug tracking-tight sm:text-[2.2rem] sm:leading-tight", leadFont)}>
            {t("സ്വാഗതം", "Welcome")}
            {firstName ? `, ${firstName}` : ""}
          </h1>
          <p className={cn("mt-1 max-w-full break-words text-[14px] leading-relaxed text-muted-foreground sm:text-[15px]", leadFont)}>
            {t("ഈ ആഴ്ചയിലെ ഫണ്ട് സംഗ്രഹം", "Here's your fund summary for this week")}
          </p>
          {notStarted && (
            <p className="mt-2 inline-flex rounded-full bg-primary/10 px-3 py-1 text-[13px] font-medium text-primary">
              {t(`ഫണ്ട് ${formatDate(cycle.start_date, locale)} ന് ആരംഭിക്കും`, `Fund starts on ${formatDate(cycle.start_date, locale)}`)}
            </p>
          )}
        </div>
        <span className="card-soft inline-flex w-full max-w-full items-center gap-2.5 self-start rounded-xl border border-border bg-card px-4 py-2.5 text-[14px] font-medium sm:w-auto sm:max-w-none sm:shrink-0">
          <CalendarDays className="h-[18px] w-[18px] shrink-0 text-muted-foreground" strokeWidth={1.8} />
          <span className="tnum min-w-0 break-words">{range}</span>
        </span>
      </header>

      <section className="grid gap-4 md:grid-cols-2 xl:grid-cols-[1.35fr_1fr_1fr]">
        <StatCard
          labelMl="മൊത്തം ഫണ്ട് ബാലൻസ്"
          labelEn="Total fund balance"
          value={summary.balance}
          className="md:col-span-2 xl:col-span-1"
          details={[
            { label: t("പണം", "Cash"), value: inr(summary.cashBalance) },
            { label: t("അംഗങ്ങൾ", "Members"), value: String(summary.members) },
          ]}
        />
        <StatCard labelMl="മൊത്തം വരവ്" labelEn="Total contributions" value={summary.contributionsTotal} />
        <StatCard labelMl="വായ്പ നൽകിയ തുക" labelEn="Total money lent" value={summary.lent} />
      </section>

      <section className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard size="sm" labelMl="ബാക്കിയുള്ള തുക" labelEn="Total outstanding" value={summary.outstanding} />
        <StatCard size="sm" labelMl="ലഭിച്ച പലിശ" labelEn="Interest collected" value={summary.interestCollected} />
        <StatCard size="sm" labelMl="ഈ ആഴ്ചയിലെ വരവ്" labelEn="Collected this week" value={weekCollected} />
        <StatCard size="sm" labelMl="മൊത്തം അംഗങ്ങൾ" labelEn="Total members" value={summary.members} prefix="" />
      </section>

      {(pendingVerification > 0 || pendingRequests > 0) && (fund.isHandler || fund.isAdmin) && (
        <section className="grid gap-4 sm:grid-cols-2">
          {pendingVerification > 0 && (
            <AttentionLink
              to="/transactions"
              icon={ClipboardCheck}
              title={t("പരിശോധിക്കേണ്ട പേയ്‌മെന്റുകൾ", "Payments to verify")}
              detail={`${pendingVerification} ${t("പരിശോധന കാത്തിരിക്കുന്നു", "pending verification")}`}
              font={leadFont}
              tone="amber"
            />
          )}
          {pendingRequests > 0 && (
            <AttentionLink
              to="/request-fund"
              icon={HandCoins}
              title={t("അംഗീകാരത്തിനായുള്ള ഫണ്ട് അഭ്യർത്ഥനകൾ", "Fund requests awaiting approval")}
              detail={`${pendingRequests} ${t("തീരുമാനം കാത്തിരിക്കുന്നു", "awaiting decision")}`}
              font={leadFont}
              tone="blue"
            />
          )}
        </section>
      )}

      <section className="grid items-stretch gap-4 xl:grid-cols-[1.75fr_1fr]">
        {weekContributions.length === 0 ? (
          <div className="card-soft h-full rounded-2xl border border-border bg-card p-6">
            <EmptyState
              icon={HandCoins}
              ml="ഈ ആഴ്ചയിലെ വരവ് ഇതുവരെ സൃഷ്ടിച്ചിട്ടില്ല"
              en="This week's contributions are not generated yet"
              action={
                <Link to="/contributions" className="rounded-lg bg-primary px-4 py-2 text-[14px] font-medium text-primary-foreground">
                  {t("വരവുകളിലേക്ക് പോകുക", "Go to contributions")}
                </Link>
              }
            />
          </div>
        ) : (
          <WeeklyCard
            week={{
              amount: settings?.weekly_amount || 250,
              paid: paid.length,
              total: weekContributions.length,
              collected: weekCollected,
              range,
              days,
            }}
          />
        )}
        <QuickActions />
      </section>

      <section className="grid items-stretch gap-4 xl:grid-cols-[1.75fr_1fr]">
        {activities.length === 0 ? (
          <div className="card-soft rounded-2xl border border-border bg-card p-6">
            <EmptyState
              icon={Siren}
              ml="ഇതുവരെ ഇടപാടുകൾ രേഖപ്പെടുത്തിയിട്ടില്ല"
              en="No transactions recorded yet"
              action={
                <Link to="/contributions" className="rounded-lg bg-primary px-4 py-2 text-[14px] font-medium text-primary-foreground">
                  {t("ആദ്യ വരവ് രേഖപ്പെടുത്തുക", "Record the first contribution")}
                </Link>
              }
            />
          </div>
        ) : (
          <ActivityFeed items={activities} />
        )}

        <article className="card-soft relative flex flex-col justify-center overflow-hidden rounded-2xl border border-border bg-gradient-to-br from-accent to-card p-7">
          <span className="grid h-14 w-14 place-items-center rounded-2xl bg-emerald-500/10 text-emerald-600">
            <ShieldCheck className="h-8 w-8" strokeWidth={1.8} />
          </span>
          <h2 className={cn("mt-5 text-[18px] font-semibold", leadFont)}>{t("നിങ്ങളുടെ ഫണ്ട് സുരക്ഷിതമാണ്", "Your fund is secure")}</h2>
          <p className={cn("mt-1.5 text-[14.5px] text-muted-foreground", leadFont)}>
            {t(
              "ഓരോ ഇടപാടും പരിശോധിക്കുകയും സ്ഥിരമായി രേഖപ്പെടുത്തുകയും ചെയ്യുന്നു.",
              "Every transaction is verified and permanently recorded."
            )}
          </p>
          <Link
            to="/rules"
            className={cn(
              "mt-5 inline-flex w-fit items-center gap-2 rounded-lg bg-primary px-4 py-2.5 text-[14px] font-medium text-primary-foreground transition-colors hover:bg-primary/90",
              leadFont
            )}
          >
            {t("ഫണ്ട് നിയമങ്ങൾ കാണുക", "View fund rules")}
            <ArrowRight className="h-4 w-4" strokeWidth={2} />
          </Link>
          <div aria-hidden="true" className="pointer-events-none absolute -bottom-16 -right-16 h-48 w-48 rounded-full bg-primary/[0.06]" />
        </article>
      </section>
    </div>
  );
}

function AttentionLink({ to, icon: Icon, title, detail, font, tone }) {
  const tones = {
    amber: { box: "border-amber-200 bg-amber-50/70 hover:border-amber-300", chip: "bg-amber-100 text-amber-700" },
    blue: { box: "border-border bg-card hover:border-primary/40", chip: "bg-accent text-primary" },
  };
  const style = tones[tone] || tones.blue;
  return (
    <Link to={to} className={cn("card-soft flex items-center gap-4 rounded-2xl border px-5 py-4 transition-colors", style.box)}>
      <span className={cn("grid h-11 w-11 shrink-0 place-items-center rounded-full", style.chip)}>
        <Icon className="h-5 w-5" strokeWidth={1.9} />
      </span>
      <span className="min-w-0 flex-1">
        <span className={cn("block text-[15px] font-medium break-words", font)}>{title}</span>
        <span className={cn("block text-[13px] text-muted-foreground break-words", font)}>{detail}</span>
      </span>
      <ArrowUpRight className="h-5 w-5 shrink-0 text-muted-foreground" strokeWidth={1.8} />
    </Link>
  );
}
