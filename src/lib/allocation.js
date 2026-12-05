// Advance payment allocation, shared by the server (which applies it) and the payment dialog (which
// previews it), so what the admin sees is exactly what gets saved.
//
// Rule: a payment fills the member's fund weeks oldest-first — arrears, then the current week, then
// future weeks (advance). A week can be part-filled; the next payment tops it up before moving on.
import { addDays, isoDate } from "@/lib/format";

export const MAX_ADVANCE_WEEKS = 104; // safety cap on how far ahead one payment may reach

const money = (v) => Math.round((Number(v) || 0) * 100) / 100;

/**
 * @param {object}   p
 * @param {Array}    p.rows          the member's Contribution rows for the active cycle
 * @param {string}   p.startDate     fund start date, YYYY-MM-DD (weeks are 7-day blocks from it)
 * @param {string}  [p.closeDate]    optional cycle end date — no weeks are allocated past it
 * @param {number}   p.weeklyAmount  amount due per week for weeks that have no row yet
 * @param {number}   p.amount        payment amount
 * @param {string}  [p.joinDate]     member's join date — weeks that ended before it are skipped
 *                                   unless a contribution row already exists for them
 * @returns {{ allocations: Array<{week_start, week_end, contribution_id, amount_due, amount_before, amount, settles}>,
 *             leftover: number, weeksCovered: number, fullWeeks: number }}
 */
export function planAllocation({ rows, startDate, closeDate, weeklyAmount, amount, joinDate }) {
  const byWeek = new Map();
  for (const row of rows || []) if (row?.week_start) byWeek.set(row.week_start, row);

  let left = money(amount);
  const allocations = [];
  let newWeeks = 0;
  for (let k = 0; left > 0 && k < 2000; k++) {
    const weekStart = isoDate(addDays(startDate, k * 7));
    const weekEnd = isoDate(addDays(weekStart, 6));
    if (closeDate && weekStart > closeDate) break;
    const row = byWeek.get(weekStart);
    if (!row && joinDate && weekEnd < joinDate) continue;
    const due = money(row ? row.amount_due : weeklyAmount);
    const before = money(row?.amount_paid);
    const open = money(due - before);
    if (open <= 0) continue;
    if (!row && ++newWeeks > MAX_ADVANCE_WEEKS) break;
    const take = Math.min(open, left);
    allocations.push({
      week_start: weekStart,
      week_end: weekEnd,
      contribution_id: row?.id || null,
      amount_due: due,
      amount_before: before,
      amount: money(take),
      settles: money(before + take) >= due,
    });
    left = money(left - take);
  }
  return {
    allocations,
    leftover: left,
    weeksCovered: allocations.length,
    fullWeeks: allocations.filter((a) => a.settles).length,
  };
}

/** Last fund week this member has fully paid without a gap, or null. */
export function paidThrough({ rows, startDate }) {
  const byWeek = new Map((rows || []).map((r) => [r.week_start, r]));
  let last = null;
  for (let k = 0; k < 1000; k++) {
    const weekStart = isoDate(addDays(startDate, k * 7));
    const row = byWeek.get(weekStart);
    if (!row || row.status !== "paid") break;
    last = row;
  }
  return last;
}
