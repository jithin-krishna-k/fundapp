import { useMemo } from "react";
import { AlertTriangle } from "lucide-react";
import { useFund } from "@/lib/FundContext";
import { useLang } from "@/lib/LangContext";
import { planAllocation } from "@/lib/allocation";
import { formatDate, inr } from "@/lib/format";
import { cn } from "@/lib/utils";

/** Plans how `amount` would be spread over this member's weeks — the same rule the server applies. */
export function useAllocationPlan(member, amount) {
  const { contributions, cycle, settings } = useFund();
  return useMemo(() => {
    if (!member || !cycle?.start_date || !(Number(amount) > 0)) return null;
    return planAllocation({
      rows: contributions.filter((c) => c.member_id === member.id && c.cycle_id === cycle.id),
      startDate: cycle.start_date,
      closeDate: cycle.proposed_close_date,
      weeklyAmount: Number(settings?.weekly_amount) || 250,
      amount: Number(amount),
      joinDate: member.join_date,
    });
  }, [member, amount, contributions, cycle, settings]);
}

export default function AllocationPreview({ plan, amount }) {
  const { lang, t } = useLang();
  const { cycle } = useFund();
  const locale = lang === "en" ? "en-IN" : "ml-IN";

  if (!cycle?.start_date) {
    return <Note warn>{t("ആദ്യം ഫണ്ട് ആരംഭ തീയതി സജ്ജമാക്കുക (ക്രമീകരണങ്ങൾ).", "Set the fund start date first (Settings).")}</Note>;
  }
  if (!plan) return null;
  if (plan.leftover > 0) {
    return (
      <Note warn>
        {t(
          `പരമാവധി ${inr(Number(amount) - plan.leftover)} മാത്രമേ മുൻകൂറായി അടയ്ക്കാൻ കഴിയൂ.`,
          `At most ${inr(Number(amount) - plan.leftover)} can be paid ahead for this member.`
        )}
      </Note>
    );
  }

  const partial = plan.allocations.find((a) => !a.settles);
  return (
    <div className="rounded-xl border border-border bg-card px-4 py-3">
      <p className="text-[13.5px] font-medium">
        {t(
          `${plan.weeksCovered} ആഴ്ചയിലേക്ക് വിഭജിക്കും`,
          `Covers ${plan.fullWeeks} full week${plan.fullWeeks === 1 ? "" : "s"}${partial ? " + 1 partial" : ""}`
        )}
      </p>
      <ul className="mt-2 max-h-44 space-y-1 overflow-y-auto pr-1">
        {plan.allocations.map((a) => (
          <li key={a.week_start} className="flex items-center justify-between gap-3 text-[12.5px]">
            <span className="text-muted-foreground">
              {formatDate(a.week_start, locale)} – {formatDate(a.week_end, locale)}
            </span>
            <span className={cn("tnum", a.settles ? "text-foreground" : "text-amber-600 dark:text-amber-400")}>
              {inr(a.amount)}
              {a.amount_before > 0 ? ` (+${inr(a.amount_before)})` : ""}
              {a.settles ? "" : ` · ${t("ഭാഗികം", "partial")}`}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

function Note({ children, warn }) {
  return (
    <p
      className={cn(
        "flex items-start gap-2 rounded-xl border px-3 py-2.5 text-[12.5px]",
        warn ? "border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300" : "border-border bg-card"
      )}
    >
      {warn && <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" strokeWidth={1.8} />}
      <span>{children}</span>
    </p>
  );
}
