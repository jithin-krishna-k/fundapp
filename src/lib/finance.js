import { addDays, isoDate, parseDay } from "@/lib/format";

// The group's rules (90's Club Fund, 2026 draft). Every number below is a FundSettings default the
// super admin can change; the rule codes refer to that document.
export const RULE_DEFAULTS = {
  weekly_amount: 250, //                    2(a)
  due_weekday: 0, //                        2(a) Sunday …
  due_hour_ist: 21, //                           … before 9:00 PM
  late_interest_per_week: 25, //            4(d) ₹25 fine per week …
  late_interest_grace_weeks: 1, //               … the first overdue week is free
  loan_interest_week_percent: 1, //         4(a) repaid within 7 days → 1%
  loan_interest_month_percent: 5, //             from the second week → 5% per month
  loan_max_pool_percent: 65, //             3(b) max 65% of the available pool
  loan_max_days: 100, //                    4(c) settle within 100 days
};

const s = (settings, key) => {
  const v = Number(settings?.[key]);
  return Number.isFinite(v) && settings?.[key] !== null && settings?.[key] !== "" ? v : RULE_DEFAULTS[key];
};
export const ruleSetting = s;

const DAY = 86_400_000;
const money = (v) => Math.round((Number(v) || 0) * 100) / 100;
/** Whole calendar days from a to b (YYYY-MM-DD or Date); negative if b is earlier. */
export function dayDiff(a, b) {
  return Math.round((parseDay(isoDate(b)) - parseDay(isoDate(a))) / DAY);
}

/** 2(a): a week's payment is due on the Sunday inside that 7-day week (whatever weekday the fund
 *  started on, every 7-day block holds exactly one Sunday), before 9:00 PM. */
export function weekDueDate(weekStart, settings) {
  const start = parseDay(weekStart);
  const offset = (s(settings, "due_weekday") - start.getDay() + 7) % 7;
  return isoDate(addDays(start, offset));
}

/** The exact deadline (9:00 PM India time on the due date). */
export function dueMoment(dueDate, settings) {
  const hour = String(s(settings, "due_hour_ist")).padStart(2, "0");
  return new Date(`${isoDate(dueDate)}T${hour}:00:00+05:30`);
}

/**
 * 4(d) late fine. The first overdue week is free; from the second week ₹25 for every week the
 * contribution stays unpaid. A paid week's fine is frozen at the day it was paid. `fine_paid` on
 * the row is what has been collected for it (see recordFinePayment).
 * Returns `interest` too (older name, same value as `fine`).
 */
export function lateInterest(contribution, settings, asOf = new Date()) {
  const zero = { lateDays: 0, lateWeeks: 0, chargeableWeeks: 0, fine: 0, interest: 0, finePaid: 0, fineDue: 0 };
  if (!contribution?.due_date) return zero;
  let lateDays;
  if (contribution.status === "paid") {
    if (!contribution.paid_date) return { ...zero, finePaid: money(contribution.fine_paid) };
    lateDays = Math.max(0, dayDiff(contribution.due_date, contribution.paid_date));
  } else {
    const over = asOf - dueMoment(contribution.due_date, settings);
    lateDays = over > 0 ? Math.ceil(over / DAY) : 0;
  }
  const lateWeeks = Math.ceil(lateDays / 7);
  const chargeableWeeks = Math.max(0, lateWeeks - s(settings, "late_interest_grace_weeks"));
  const fine = chargeableWeeks * s(settings, "late_interest_per_week");
  const finePaid = money(contribution.fine_paid);
  return { lateDays, lateWeeks, chargeableWeeks, fine, interest: fine, finePaid, fineDue: Math.max(0, money(fine - finePaid)) };
}

/**
 * 4(a) loan interest: repaid within 7 days → 1% of the amount; from the second week → 5% of the
 * amount for every month (30 days, part-months count) the loan has been out.
 * Rates are frozen on the loan when it is requested (interest_week_percent / interest_month_percent).
 */
export function borrowingInterest(withdrawal, settings, asOf = new Date()) {
  const principal = Number(withdrawal?.amount || 0);
  const weekPercent = Number(withdrawal?.interest_week_percent ?? s(settings, "loan_interest_week_percent"));
  const monthPercent = Number(withdrawal?.interest_month_percent ?? s(settings, "loan_interest_month_percent"));
  if (!withdrawal) return { days: 0, weeks: 0, months: 0, interest: 0, total: principal, weekPercent, monthPercent };
  const start = withdrawal.disbursed_date || withdrawal.approved_date || withdrawal.request_date;
  const end = withdrawal.repaid_date || asOf;
  const days = Math.max(0, dayDiff(start, end));
  const months = days > 7 ? Math.ceil(days / 30) : 0;
  const rate = days > 7 ? monthPercent * months : weekPercent;
  const interest = money((principal * rate) / 100);
  return { days, weeks: Math.floor(days / 7), months, rate, interest, total: money(principal + interest), weekPercent, monthPercent };
}

/** 4(c): the last day a loan may run (100 days from disbursement). */
export function loanDeadline(withdrawal, settings) {
  const start = withdrawal?.disbursed_date || withdrawal?.approved_date || withdrawal?.request_date;
  return start ? isoDate(addDays(start, s(settings, "loan_max_days"))) : null;
}

export function loanSummary(withdrawal, settings) {
  const info = borrowingInterest(withdrawal, settings);
  const paid = Number(withdrawal?.amount_paid || 0);
  const deadline = loanDeadline(withdrawal, settings);
  const due = withdrawal?.expected_repayment_date && deadline
    ? (withdrawal.expected_repayment_date < deadline ? withdrawal.expected_repayment_date : deadline)
    : deadline || withdrawal?.expected_repayment_date || null;
  const open = ["approved", "disbursed"].includes(withdrawal?.status);
  return {
    principal: Number(withdrawal?.amount || 0),
    interest: info.interest,
    total: info.total,
    paid,
    remaining: Math.max(0, money(info.total - paid)),
    rate: info.rate,
    days: info.days,
    deadline,
    dueDate: due,
    overdue: open && !!due && isoDate(new Date()) > due,
  };
}

export const CONTRIBUTION_STATUS = {
  paid: { ml: "അടച്ചു", en: "Paid" },
  pending: { ml: "ബാക്കി", en: "Pending" },
  overdue: { ml: "കാലതാമസം", en: "Overdue" },
  partial: { ml: "ഭാഗികം", en: "Partially paid" },
};

export const CATEGORY = {
  weekly_contribution: { ml: "ആഴ്ച സംഭാവന", en: "Weekly contribution" },
  fund_withdrawal: { ml: "ഫണ്ട് വായ്പ", en: "Fund withdrawal" },
  loan_repayment: { ml: "വായ്പ തിരിച്ചടവ്", en: "Loan repayment" },
  late_interest: { ml: "കാലതാമസ പലിശ", en: "Late payment interest" },
  borrowing_interest: { ml: "വായ്പ പലിശ", en: "Borrowing interest" },
  fund_expense: { ml: "ഫണ്ട് ചെലവ്", en: "Fund expense" },
  interest_distribution: { ml: "പലിശ വിതരണം", en: "Interest distribution" },
  other: { ml: "മറ്റുള്ളവ", en: "Other approved" },
};

export const REQUEST_STATUS = {
  submitted: { ml: "സമർപ്പിച്ചു", en: "Submitted" },
  under_review: { ml: "പരിശോധനയിൽ", en: "Under review" },
  approved: { ml: "അനുമതി", en: "Approved" },
  rejected: { ml: "നിരസിച്ചു", en: "Rejected" },
  disbursed: { ml: "നൽകി", en: "Disbursed" },
  repaid: { ml: "തിരിച്ചടച്ചു", en: "Repaid" },
};