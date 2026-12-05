import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireUser } from "@/lib/auth-middleware";
import { addDays, isFundWeekStart, isoDate, parseDay, weeksBetween } from "@/lib/format";
import { withEnglish } from "@/lib/notification-text";
import { borrowingInterest, lateInterest, RULE_DEFAULTS, ruleSetting, weekDueDate } from "@/lib/finance";
import { isDeveloperEmail } from "@/lib/developer";
import { planAllocation } from "@/lib/allocation";

/* ── helpers ─────────────────────────────────────────────────────────── */

const isoDay = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use a YYYY-MM-DD date");
// End date is optional: empty / null means the cycle is open-ended.
const optionalDay = z.union([isoDay, z.literal(""), z.null()]).optional().transform((v) => v || null);

function assertCloseAfterStart({ start_date, proposed_close_date }) {
  if (proposed_close_date && proposed_close_date <= start_date) {
    throw Object.assign(new Error("The close date must be after the start date."), { status: 400 });
  }
}

const asArray = (res) => (!res ? [] : Array.isArray(res) ? res : res.items || []);
const today = () => isoDate(new Date());

function deny(message = "Not allowed") {
  return Object.assign(new Error(message), { status: 403 });
}

// The unique index on Member emails is case-insensitive (lower(data->>'user_email')), so lookups
// must be too: otherwise a signed-in "Jithin@..." never matches a stored "jithin@..." and the
// create path hits app_records_member_email_uniq.
async function findMemberByEmail(b44, email) {
  const wanted = String(email || "").trim();
  if (!wanted) return null;
  const rows = asArray(await b44.entities.Member.filter({ user_email: wanted }));
  if (rows[0]) return rows[0];
  const all = asArray(await b44.entities.Member.list({ limit: 1000 }));
  const needle = wanted.toLowerCase();
  return all.find((m) => String(m.user_email || "").trim().toLowerCase() === needle) || null;
}

async function memberFor(b44, user) {
  return findMemberByEmail(b44, user?.email);
}

const isAdmin = (user, member) => user?.role === "admin" || member?.fund_role === "super_admin";
const isHandler = (user, member) => isAdmin(user, member) || member?.fund_role === "cash_handler";

async function firstSettings(b44) {
  return asArray(await b44.entities.FundSettings.list({ sort: "-created_date", limit: 1 }))[0] || null;
}

// The first page load fires several server fns at once. Without this, each one sees "no settings /
// no cycle" and creates its own copy (this is how duplicate active cycles appeared). One Node server
// process runs these, so an in-process single-flight is enough.
const inflight = new Map();
function once(key, fn) {
  if (!inflight.has(key)) inflight.set(key, Promise.resolve().then(fn).finally(() => inflight.delete(key)));
  return inflight.get(key);
}

// Run fn after any earlier fn queued under the same key (one at a time per key). Used so two payments
// for the same member can't both allocate against the same open week.
const chains = new Map();
function serial(key, fn) {
  const run = (chains.get(key) || Promise.resolve()).then(fn);
  const tail = run.catch(() => {});
  chains.set(key, tail);
  tail.then(() => chains.get(key) === tail && chains.delete(key));
  return run;
}

function ensureSettings(b44) {
  return once("settings", () => ensureSettingsUnlocked(b44));
}

async function ensureSettingsUnlocked(b44) {
  const existing = await firstSettings(b44);
  if (existing) return existing;
  return b44.entities.FundSettings.create({
    group_name: "FUND",
    currency: "INR",
    week_start_day: 1,
    ...RULE_DEFAULTS,
    emergency_requires_all: true,
  });
}

// Settings name the active cycle; if several rows say "active", that one wins.
async function currentCycle(b44) {
  const active = asArray(await b44.entities.FundCycle.filter({ status: "active" }));
  if (active.length <= 1) return active[0] || null;
  const settings = await firstSettings(b44);
  return active.find((c) => c.id === settings?.active_cycle_id) || active[0];
}

function ensureCycle(b44) {
  return once("cycle", () => ensureCycleUnlocked(b44));
}

async function ensureCycleUnlocked(b44) {
  const active = await currentCycle(b44);
  if (active) return active;
  const started = new Date();
  const created = await b44.entities.FundCycle.create({
    name: `FUND ${started.getFullYear()}`,
    start_date: today(),
    proposed_close_date: null,
    status: "active",
    opened_by: "System",
  });
  const settings = await ensureSettings(b44);
  await b44.entities.FundSettings.update(settings.id, { active_cycle_id: created.id });
  return created;
}

async function activeMembers(b44) {
  return asArray(await b44.entities.Member.filter({ status: "active" })).filter((m) => !isDeveloperEmail(m.user_email));
}

function ledger(txns) {
  let balance = 0;
  let interest = 0;
  let distributed = 0;
  for (const t of txns || []) {
    if (t.status !== "verified") continue;
    const amount = Number(t.amount) || 0;
    balance += t.direction === "out" ? -amount : amount;
    if (t.category === "late_interest" || t.category === "borrowing_interest") interest += amount;
    if (t.category === "interest_distribution") distributed += amount;
  }
  return { balance, interest, distributed };
}

async function verifiedTxns(b44) {
  return asArray(await b44.entities.Transaction.filter({ status: "verified" }));
}

async function nextRef(b44) {
  const count = await b44.entities.Transaction.count({});
  return `TXN-${new Date().getFullYear()}-${String((count || 0) + 1).padStart(4, "0")}`;
}

async function audit(b44, actor, action, entity, entity_id, details) {
  await b44.entities.AuditLog.create({ actor, action, entity, entity_id, details });
}

async function notifyAll(b44, members, payload) {
  const rows = (members || [])
    .filter((m) => m?.user_email)
    .map((m) => ({ ...withEnglish(payload), user_email: m.user_email, member_name: m.full_name, read: false }));
  if (rows.length) await b44.entities.Notification.bulkCreate(rows);
}

/* ── membership ──────────────────────────────────────────────────────── */

export const ensureMember = createServerFn({ method: "POST" })
  .middleware([requireUser])
  .handler(async ({ context }) => {
    const { user } = context;
    const b44 = context.getBase44().asServiceRole;
    const settings = await ensureSettings(b44);
    const cycle = await ensureCycle(b44);

    // Developer admin account: admin access without a Member record (hidden from members).
    if (isDeveloperEmail(user.email)) {
      const member = {
        id: "developer",
        user_email: user.email,
        user_id: user.id,
        full_name: user.full_name || "Developer",
        fund_role: "super_admin",
        status: "active",
        is_developer: true,
      };
      return { member, settings, cycle, isFirst: false };
    }

    const existing = await memberFor(b44, user);
    if (existing) {
      const basePatch = existing.user_id || !user.id ? {} : { user_id: user.id };
      if (existing.status === "inactive") {
        const reopened = await b44.entities.Member.update(existing.id, {
          ...basePatch,
          // Sign-up defaults the account name to the email prefix; don't let that replace a real name.
          full_name:
            (user.full_name && user.full_name !== String(user.email || "").split("@")[0] ? user.full_name : null) ||
            existing.full_name ||
            user.full_name ||
            user.email,
          status: "pending",
          fund_role: existing.fund_role === "super_admin" ? "member" : (existing.fund_role || "member"),
          removed_date: null,
          join_votes: [],
          join_result: null,
          requested_date: today(),
          requested_by: "Self",
        });
        await announceMembershipRequest(b44, reopened.full_name);
        return { member: reopened, settings, cycle, isFirst: false };
      }
      if (Object.keys(basePatch).length) {
        await b44.entities.Member.update(existing.id, basePatch);
      }
      return { member: { ...existing, ...basePatch }, settings, cycle, isFirst: false };
    }

    const count = await b44.entities.Member.count({});
    const bootstrap = count === 0 || user.role === "admin";
    let member;
    try {
      member = await b44.entities.Member.create({
        user_email: user.email,
        user_id: user.id,
        full_name: user.full_name || user.email,
        fund_role: bootstrap ? "super_admin" : "member",
        status: bootstrap ? "active" : "pending",
        join_date: today(),
        ...(bootstrap ? {} : { join_votes: [], requested_date: today(), requested_by: "Self" }),
      });
    } catch (err) {
      // A parallel first load already created this member (unique email index): use that one.
      if (err?.code !== "23505") throw err;
      const raced = await findMemberByEmail(b44, user.email);
      if (!raced) throw err;
      return { member: raced, settings, cycle, isFirst: false };
    }

    // Rule 1(d): every active member votes on the request (not just admins).
    if (!bootstrap) await announceMembershipRequest(b44, member.full_name);
    return { member, settings, cycle, isFirst: bootstrap };
  });

export const removeMember = createServerFn({ method: "POST" })
  .middleware([requireUser])
  .validator(z.object({ member_id: z.string().min(1) }))
  .handler(async ({ context, data }) => {
    const b44 = context.getBase44().asServiceRole;
    const user = context.user;
    const me = await memberFor(b44, user);
    if (!isAdmin(user, me)) throw deny("Only the super admin can remove members.");

    const target = await b44.entities.Member.get(data.member_id);
    if (!target) throw Object.assign(new Error("Member not found."), { status: 404 });
    if (target.user_email === user.email) throw Object.assign(new Error("You cannot remove yourself."), { status: 400 });

    if (target.fund_role === "super_admin") {
      throw Object.assign(new Error("Remove this member's admin role first, then remove them."), { status: 400 });
    }

    // 5(d): nothing is refunded now. removed_date is kept with join_date so the Onam settlement pays
    // back what they paid plus their share of interest and fines up to today.
    const removed = await b44.entities.Member.update(target.id, { status: "inactive", removed_date: today() });
    await notifyAll(b44, [target], {
      title: "ഫണ്ടിൽ നിന്ന് ഒഴിവാക്കി",
      title_en: "You've left the fund",
      body: "നിയമം 5(d): നിങ്ങൾ അടച്ച തുകയും ഇന്നുവരെയുള്ള പലിശ/പിഴ വിഹിതവും ഓണത്തിന് ഫണ്ട് പിരിയുമ്പോൾ നൽകും.",
      body_en: "Rule 5(d): what you paid in, plus your share of interest and fines up to today, is paid back at the Onam settlement.",
      type: "general",
      link: "/",
    });
    await audit(b44, user.email, "remove_member", "Member", target.id, target.full_name);
    return { ok: true, member: removed };
  });

/* ── membership voting (rule 1(d): no new member without everyone's consent) ── */

// Every active member must approve a pending member; a single rejection declines the request.
// Only votes from members who are active right now count, so the bar moves with the group.
function tallyMembership(votes, voters) {
  const activeIds = new Set(voters.map((m) => m.id));
  const counted = (votes || []).filter((v) => activeIds.has(v.member_id));
  const approvals = counted.filter((v) => v.decision === "approve").length;
  const rejected = counted.some((v) => v.decision === "reject");
  const required = voters.length;
  return { approvals, required, rejected, approved: !rejected && required > 0 && approvals >= required };
}

async function announceMembershipRequest(b44, name) {
  await notifyAll(b44, await activeMembers(b44), {
    title: "പുതിയ അംഗ അഭ്യർത്ഥന",
    body: `${name} അംഗത്വത്തിന് അപേക്ഷിച്ചു. എല്ലാ അംഗങ്ങളുടെയും അനുവാദം ആവശ്യമാണ്.`,
    type: "new_member",
    link: "/members",
  });
}

// Admin invites someone: a pending request that every active member then votes on.
export const inviteMember = createServerFn({ method: "POST" })
  .middleware([requireUser])
  .validator(z.object({ email: z.string().email(), full_name: z.string().trim().min(1).max(120) }))
  .handler(async ({ context, data }) => {
    const b44 = context.getBase44().asServiceRole;
    const user = context.user;
    const me = await memberFor(b44, user);
    if (!isAdmin(user, me)) throw deny("Only the super admin can invite members.");

    const email = data.email.trim().toLowerCase();
    if (isDeveloperEmail(email)) throw Object.assign(new Error("This is the developer admin account and cannot be a member."), { status: 400 });
    const existing = await findMemberByEmail(b44, email);
    if (existing?.status === "active") throw Object.assign(new Error("This email is already a member."), { status: 400 });

    const request = {
      full_name: data.full_name,
      invite_token: newInviteToken(),
      status: "pending",
      fund_role: "member",
      removed_date: null,
      join_votes: [],
      join_result: null,
      requested_date: today(),
      requested_by: me?.full_name || user.email,
    };
    // Re-open a removed/declined record rather than creating a second one (emails are unique).
    const member = existing
      ? await b44.entities.Member.update(existing.id, request)
      : await b44.entities.Member.create({ user_email: email, ...request });

    await announceMembershipRequest(b44, data.full_name);
    await audit(b44, user.email, "member_invited", "Member", member.id, `${data.full_name} <${email}>`);
    return { ok: true, member, invite_token: member.invite_token };
  });

// Unguessable token for the personal sign-up link (/register?invite=…). Web Crypto: no node import.
function newInviteToken() {
  return (crypto.randomUUID() + crypto.randomUUID()).replace(/-/g, "");
}

// Admin: the invite link for someone who hasn't created their login yet (made on demand for
// members invited before links existed).
export const getInviteLink = createServerFn({ method: "POST" })
  .middleware([requireUser])
  .validator(z.object({ member_id: z.string().min(1) }))
  .handler(async ({ context, data }) => {
    const b44 = context.getBase44().asServiceRole;
    const me = await memberFor(b44, context.user);
    if (!isAdmin(context.user, me)) throw deny("Only the super admin can share invite links.");
    const member = await b44.entities.Member.get(data.member_id);
    if (!member || !["active", "pending"].includes(member.status)) {
      throw Object.assign(new Error("This person has no open invite."), { status: 400 });
    }
    if (member.user_id) throw Object.assign(new Error(`${member.full_name} has already created their account.`), { status: 400 });
    let token = member.invite_token;
    if (!token) {
      token = newInviteToken();
      await b44.entities.Member.update(member.id, { invite_token: token });
    }
    return { invite_token: token, email: member.user_email, full_name: member.full_name };
  });

// One active member's vote on a pending membership request.
export const voteMembership = createServerFn({ method: "POST" })
  .middleware([requireUser])
  .validator(z.object({ member_id: z.string().min(1), decision: z.enum(["approve", "reject"]) }))
  .handler(async ({ context, data }) => {
    const b44 = context.getBase44().asServiceRole;
    const me = await memberFor(b44, context.user);
    if (!me || me.status !== "active") throw deny("Only active members can vote on new members.");

    const target = await b44.entities.Member.get(data.member_id);
    if (!target) throw Object.assign(new Error("Request not found."), { status: 404 });
    if (target.status !== "pending") throw Object.assign(new Error("This request is already decided."), { status: 400 });
    if (target.id === me.id) throw deny("You cannot vote on your own request.");

    const votes = (target.join_votes || []).filter((v) => v.member_id !== me.id);
    votes.push({ member_id: me.id, member_name: me.full_name, decision: data.decision, date: today() });

    const voters = await activeMembers(b44);
    const tally = tallyMembership(votes, voters);

    if (tally.rejected) {
      await b44.entities.Member.update(target.id, { join_votes: votes, status: "inactive", removed_date: today(), join_result: "declined" });
      await notifyAll(b44, [...voters, target], {
        title: "അംഗത്വ അഭ്യർത്ഥന നിരസിച്ചു",
        body: `${target.full_name} ന്റെ അംഗത്വ അഭ്യർത്ഥന നിരസിച്ചു.`,
        type: "new_member",
        link: "/members",
      });
    } else if (tally.approved) {
      await b44.entities.Member.update(target.id, {
        join_votes: votes,
        status: "active",
        join_date: today(),
        removed_date: null,
        join_result: "approved",
      });
      await notifyAll(b44, [target], {
        title: "അംഗത്വം അനുവദിച്ചു",
        body: "എല്ലാ അംഗങ്ങളുടെയും അനുമതിയോടെ നിങ്ങൾ ഗ്രൂപ്പിൽ ചേർന്നു.",
        type: "new_member",
        link: "/",
      });
      await notifyAll(b44, voters, {
        title: "പുതിയ അംഗം",
        body: `${target.full_name} എല്ലാവരുടെയും അനുമതിയോടെ ഗ്രൂപ്പിൽ ചേർന്നു.`,
        type: "new_member",
        link: "/members",
      });
    } else {
      await b44.entities.Member.update(target.id, { join_votes: votes });
    }

    await audit(b44, context.user.email, `membership_${data.decision}`, "Member", target.id, target.full_name);
    return { ok: true, ...tally };
  });

// Super admin override: activate a pending request without waiting for every vote (rule 1(d) voting
// stays the normal path). Recorded on the member and in the audit log so the group can see it.
export const adminActivateMember = createServerFn({ method: "POST" })
  .middleware([requireUser])
  .validator(z.object({ member_id: z.string().min(1) }))
  .handler(async ({ context, data }) => {
    const b44 = context.getBase44().asServiceRole;
    const user = context.user;
    const me = await memberFor(b44, user);
    if (!isAdmin(user, me)) throw deny("Only the super admin can activate a member directly.");

    const target = await b44.entities.Member.get(data.member_id);
    if (!target) throw Object.assign(new Error("Request not found."), { status: 404 });
    if (target.status !== "pending") throw Object.assign(new Error("This request is already decided."), { status: 400 });

    const by = user.full_name || user.email;
    await b44.entities.Member.update(target.id, {
      status: "active",
      join_date: today(),
      removed_date: null,
      join_result: "admin_approved",
      activated_by: by,
      activated_date: today(),
    });

    const voters = await activeMembers(b44);
    await notifyAll(b44, [target], {
      title: "അംഗത്വം അനുവദിച്ചു",
      title_en: "Membership approved",
      body: "അഡ്മിൻ നിങ്ങളുടെ അംഗത്വം നേരിട്ട് അനുവദിച്ചു.",
      body_en: "The admin approved your membership directly.",
      type: "new_member",
      link: "/",
    });
    await notifyAll(b44, voters.filter((m) => m.id !== target.id), {
      title: "പുതിയ അംഗം",
      title_en: "New member joined",
      body: `${target.full_name} നെ അഡ്മിൻ (${by}) നേരിട്ട് അംഗമാക്കി.`,
      body_en: `${target.full_name} was added directly by the admin (${by}).`,
      type: "new_member",
      link: "/members",
    });
    await audit(b44, user.email, "membership_admin_approved", "Member", target.id, `${target.full_name} · votes skipped`);
    return { ok: true };
  });

/* ── weekly contributions ────────────────────────────────────────────── */

export const generateWeek = createServerFn({ method: "POST" })
  .middleware([requireUser])
  .validator(z.object({ week_start: z.string().min(8) }))
  .handler(async ({ context, data }) => {
    const b44 = context.getBase44().asServiceRole;
    const me = await memberFor(b44, context.user);
    if (!isHandler(context.user, me)) throw deny("Only the cash handler or super admin can generate a week.");

    const settings = await ensureSettings(b44);
    const cycle = await ensureCycle(b44);
    const members = await activeMembers(b44);
    const start = parseDay(data.week_start);
    const end = addDays(start, 6);
    if (cycle.start_date && data.week_start < cycle.start_date) {
      throw Object.assign(new Error(`This week is before the fund start date (${cycle.start_date}).`), { status: 400 });
    }
    if (!isFundWeekStart(data.week_start, cycle.start_date)) {
      throw Object.assign(new Error(`Weeks run 7 days from the fund start date (${cycle.start_date}).`), { status: 400 });
    }
    const existing = asArray(await b44.entities.Contribution.filter({ week_start: data.week_start }));
    const known = new Set(existing.map((c) => c.member_id));

    const rows = members
      .filter((m) => !known.has(m.id))
      .map((m) => ({
        cycle_id: cycle.id,
        member_id: m.id,
        member_name: m.full_name,
        member_email: m.user_email,
        week_label: `${isoDate(start)} → ${isoDate(end)}`,
        week_start: data.week_start,
        week_end: isoDate(end),
        due_date: weekDueDate(data.week_start, settings),
        amount_due: Number(settings.weekly_amount) || 250,
        amount_paid: 0,
        status: "pending",
      }));

    if (rows.length) await b44.entities.Contribution.bulkCreate(rows);
    await audit(b44, context.user.email, "generate_week", "Contribution", data.week_start, `${rows.length} rows`);
    return { created: rows.length };
  });

/* ── advance payments: one amount spread over the member's weeks ─────── */

const fmtWeek = (iso) => {
  const [y, m, d] = iso.split("-");
  return `${d}/${m}/${y}`;
};

// Plans the allocation for `amount`, refuses if any of it would be left unallocated, then writes the
// Contribution rows (updating open weeks, creating future ones). Callers must hold serial(`pay:<id>`).
async function allocateToWeeks(b44, { member, cycle, settings, amount, method, paymentDate }) {
  if (!cycle?.start_date) throw Object.assign(new Error("Set the fund start date first."), { status: 400 });
  const rows = asArray(await b44.entities.Contribution.filter({ member_id: member.id, cycle_id: cycle.id }));
  const weeklyAmount = Number(settings.weekly_amount) || 250;
  const plan = planAllocation({
    rows,
    startDate: cycle.start_date,
    closeDate: cycle.proposed_close_date,
    weeklyAmount,
    amount,
    joinDate: member.join_date,
  });
  if (plan.leftover > 0) {
    const max = Number(amount) - plan.leftover;
    throw Object.assign(
      new Error(
        `₹${amount} is more than this member can pay ahead (max ₹${max}${cycle.proposed_close_date ? ` before the cycle ends ${cycle.proposed_close_date}` : ""}).`
      ),
      { status: 400 }
    );
  }

  const created = [];
  const saved = [];
  for (const a of plan.allocations) {
    const paid = a.amount_before + a.amount;
    const patch = {
      amount_paid: paid,
      status: a.settles ? "paid" : "partial",
      paid_date: paymentDate,
      method,
    };
    if (a.contribution_id) {
      await b44.entities.Contribution.update(a.contribution_id, patch);
      saved.push({ ...a });
    } else {
      created.push(a);
    }
  }
  if (created.length) {
    const newRows = await b44.entities.Contribution.bulkCreate(
      created.map((a) => ({
        cycle_id: cycle.id,
        member_id: member.id,
        member_name: member.full_name,
        member_email: member.user_email,
        week_label: `${a.week_start} → ${a.week_end}`,
        week_start: a.week_start,
        week_end: a.week_end,
        due_date: weekDueDate(a.week_start, settings),
        amount_due: a.amount_due,
        amount_paid: a.amount_before + a.amount,
        status: a.settles ? "paid" : "partial",
        paid_date: paymentDate,
        method,
      }))
    );
    asArray(newRows).forEach((row, i) => saved.push({ ...created[i], contribution_id: row?.id || null }));
  }
  saved.sort((x, y) => (x.week_start < y.week_start ? -1 : 1));
  return { ...plan, allocations: saved };
}

const allocationSummary = (allocations) =>
  allocations.map((a) => ({ contribution_id: a.contribution_id, week_start: a.week_start, amount: a.amount, settles: a.settles }));

async function notifyPaymentAllocated(b44, member, amount, plan) {
  if (!member?.user_email || !plan.allocations.length) return;
  const first = plan.allocations[0].week_start;
  const last = plan.allocations[plan.allocations.length - 1].week_end;
  await notifyAll(b44, [member], {
    title: "പേയ്‌മെന്റ് ലഭിച്ചു",
    title_en: "Payment received",
    body: `₹${amount} ലഭിച്ചു · ${plan.weeksCovered} ആഴ്ച (${fmtWeek(first)} – ${fmtWeek(last)}).`,
    body_en: `₹${amount} received · covers ${plan.weeksCovered} week${plan.weeksCovered === 1 ? "" : "s"} (${fmtWeek(first)} – ${fmtWeek(last)}).`,
    type: "payment",
    link: "/contributions",
  });
}

// Admin / cash handler records a payment of any amount; it is spread across the member's weeks.
export const recordPayment = createServerFn({ method: "POST" })
  .middleware([requireUser])
  .validator(
    z.object({
      member_id: z.string().min(1),
      amount: z.number().positive().max(1_000_000),
      method: z.enum(["cash", "online"]),
      payment_date: isoDay,
      reference: z.string().trim().max(100).optional(),
      screenshot_uri: z.string().max(200).optional(),
      note: z.string().trim().max(400).optional(),
    })
  )
  .handler(async ({ context, data }) => {
    const b44 = context.getBase44().asServiceRole;
    const user = context.user;
    const me = await memberFor(b44, user);
    if (!isHandler(user, me)) throw deny("Only the cash handler or super admin can record payments.");
    if (data.payment_date > today()) throw Object.assign(new Error("The payment date can't be in the future."), { status: 400 });
    if (data.method === "online" && !data.screenshot_uri) {
      throw Object.assign(new Error("Upload the payment proof for online payments."), { status: 400 });
    }

    const member = await b44.entities.Member.get(data.member_id);
    if (!member || member.status !== "active") throw Object.assign(new Error("That member isn't active."), { status: 400 });
    const settings = await ensureSettings(b44);
    const cycle = await ensureCycle(b44);
    const amount = Math.round(data.amount * 100) / 100;

    return serial(`pay:${member.id}`, async () => {
      const plan = await allocateToWeeks(b44, { member, cycle, settings, amount, method: data.method, paymentDate: data.payment_date });
      const recorder = user.full_name || user.email;
      const txn = await b44.entities.Transaction.create({
        ref: await nextRef(b44),
        cycle_id: cycle.id,
        member_id: member.id,
        member_name: member.full_name,
        category: "weekly_contribution",
        amount,
        direction: "in",
        method: data.method,
        status: "verified",
        txn_date: data.payment_date,
        reference: data.reference || undefined,
        screenshot_url: data.screenshot_uri || undefined,
        description:
          data.note ||
          `Weekly contribution · ${plan.weeksCovered} week${plan.weeksCovered === 1 ? "" : "s"} from ${plan.allocations[0]?.week_start}`,
        recorded_by: recorder,
        verified_by: recorder,
        verified_date: today(),
        allocations: allocationSummary(plan.allocations),
        weeks_covered: plan.weeksCovered,
      });
      await notifyPaymentAllocated(b44, member, amount, plan);
      await audit(b44, user.email, "contribution_payment", "Transaction", txn.id,
        `${data.method} ₹${amount} → ${plan.weeksCovered} week(s)${data.reference ? ` · ref ${data.reference}` : ""}`);
      return { transaction: txn, allocations: plan.allocations, weeksCovered: plan.weeksCovered, fullWeeks: plan.fullWeeks };
    });
  });

/* ── late fines (rule 4(d)) ──────────────────────────────────────────── */

// Outstanding fines on a member's weeks, oldest first.
async function memberFines(b44, memberId, cycle, settings) {
  const rows = asArray(await b44.entities.Contribution.filter({ member_id: memberId, cycle_id: cycle.id }));
  return rows
    .map((row) => ({ row, ...lateInterest(row, settings) }))
    .filter((f) => f.fineDue > 0)
    .sort((a, b) => (a.row.week_start < b.row.week_start ? -1 : 1));
}

// Cash handler / admin records a fine payment. It is applied to the member's oldest unpaid fines
// and enters the ledger as `late_interest`, so it is shared out at Onam with the interest (5(b)).
export const recordFinePayment = createServerFn({ method: "POST" })
  .middleware([requireUser])
  .validator(
    z.object({
      member_id: z.string().min(1),
      amount: z.number().positive().max(1_000_000),
      method: z.enum(["cash", "online"]),
      payment_date: isoDay,
      reference: z.string().trim().max(100).optional(),
      screenshot_uri: z.string().max(200).optional(),
    })
  )
  .handler(async ({ context, data }) => {
    const b44 = context.getBase44().asServiceRole;
    const user = context.user;
    const me = await memberFor(b44, user);
    if (!isHandler(user, me)) throw deny("Only the cash handler or super admin can record fines.");
    if (data.payment_date > today()) throw Object.assign(new Error("The payment date can't be in the future."), { status: 400 });
    if (data.method === "online" && !data.screenshot_uri) {
      throw Object.assign(new Error("Upload the payment proof for online payments."), { status: 400 });
    }
    const member = await b44.entities.Member.get(data.member_id);
    const settings = await ensureSettings(b44);
    const cycle = await ensureCycle(b44);
    const amount = Math.round(data.amount * 100) / 100;

    return serial(`pay:${member.id}`, async () => {
      const fines = await memberFines(b44, member.id, cycle, settings);
      const owed = Math.round(fines.reduce((sum, f) => sum + f.fineDue, 0) * 100) / 100;
      if (owed <= 0) throw Object.assign(new Error(`${member.full_name} has no fines to pay.`), { status: 400 });
      if (amount > owed) throw Object.assign(new Error(`${member.full_name} owes ₹${owed} in fines — enter at most that.`), { status: 400 });

      let left = amount;
      const allocations = [];
      for (const f of fines) {
        if (left <= 0) break;
        const take = Math.min(f.fineDue, left);
        await b44.entities.Contribution.update(f.row.id, { fine_paid: Math.round((f.finePaid + take) * 100) / 100 });
        allocations.push({ contribution_id: f.row.id, week_start: f.row.week_start, amount: take });
        left = Math.round((left - take) * 100) / 100;
      }

      const recorder = user.full_name || user.email;
      const txn = await b44.entities.Transaction.create({
        ref: await nextRef(b44),
        cycle_id: cycle.id,
        member_id: member.id,
        member_name: member.full_name,
        category: "late_interest",
        amount,
        direction: "in",
        method: data.method,
        status: "verified",
        txn_date: data.payment_date,
        reference: data.reference || undefined,
        screenshot_url: data.screenshot_uri || undefined,
        description: `Late fine (rule 4(d)) · ${allocations.length} week(s)`,
        recorded_by: recorder,
        verified_by: recorder,
        verified_date: today(),
        allocations,
      });
      await audit(b44, user.email, "fine_paid", "Transaction", txn.id, `${member.full_name} ₹${amount}`);
      return { transaction: txn, owedBefore: owed, remaining: Math.round((owed - amount) * 100) / 100 };
    });
  });

export const submitContributionPayment = createServerFn({ method: "POST" })
  .middleware([requireUser])
  .validator(
    z.object({
      contribution_id: z.string(),
      method: z.enum(["cash", "online"]),
      // Optional: more than the week's balance pays ahead; omitted = exactly the week's balance.
      amount: z.number().positive().max(1_000_000).optional(),
      reference: z.string().trim().max(100).optional(),
      screenshot_uri: z.string().optional(),
      note: z.string().max(400).optional(),
    })
  )
  .handler(async ({ context, data }) => {
    const b44 = context.getBase44().asServiceRole;
    const user = context.user;
    const me = await memberFor(b44, user);
    if (!me || me.status !== "active") throw deny("Membership not active.");

    const contribution = await b44.entities.Contribution.get(data.contribution_id);
    if (contribution.member_email !== user.email && !isHandler(user, me)) {
      throw deny("You can only pay your own contribution.");
    }
    if (contribution.status === "paid") throw Object.assign(new Error("This week is already settled."), { status: 400 });
    if (data.method === "cash" && !isHandler(user, me)) throw deny("Cash entries are recorded by the cash handler.");
    if (data.method === "online" && !data.screenshot_uri) {
      throw Object.assign(new Error("Payment screenshot is required for online payments."), { status: 400 });
    }

    const pending = asArray(
      await b44.entities.Transaction.filter({ related_id: contribution.id, status: "pending" })
    );
    if (pending.length) throw Object.assign(new Error("A payment for this week is already awaiting verification."), { status: 400 });

    const remaining = Math.max(0, Number(contribution.amount_due) - Number(contribution.amount_paid || 0));
    const amount = Math.round((data.amount ?? remaining) * 100) / 100;
    if (!(amount > 0)) throw Object.assign(new Error("Enter an amount to pay."), { status: 400 });

    // Cash recorded by the handler is final: allocate it straight away.
    if (data.method === "cash") {
      const member = await b44.entities.Member.get(contribution.member_id);
      const settings = await ensureSettings(b44);
      const cycle = await ensureCycle(b44);
      return serial(`pay:${member.id}`, async () => {
        const plan = await allocateToWeeks(b44, { member, cycle, settings, amount, method: "cash", paymentDate: today() });
        const recorder = user.full_name || user.email;
        const txn = await b44.entities.Transaction.create({
          ref: await nextRef(b44),
          cycle_id: cycle.id,
          member_id: member.id,
          member_name: member.full_name,
          category: "weekly_contribution",
          amount,
          direction: "in",
          method: "cash",
          status: "verified",
          txn_date: today(),
          reference: data.reference || undefined,
          description: data.note || `Weekly contribution · ${plan.weeksCovered} week(s) from ${plan.allocations[0]?.week_start}`,
          recorded_by: recorder,
          verified_by: recorder,
          verified_date: today(),
          related_id: contribution.id,
          allocations: allocationSummary(plan.allocations),
          weeks_covered: plan.weeksCovered,
        });
        await notifyPaymentAllocated(b44, member, amount, plan);
        await audit(b44, user.email, "contribution_payment", "Transaction", txn.id, `cash ₹${amount} → ${plan.weeksCovered} week(s)`);
        return txn;
      });
    }

    // Online: held as pending until verified; allocation happens in reviewTransaction.
    const txn = await b44.entities.Transaction.create({
      ref: await nextRef(b44),
      cycle_id: contribution.cycle_id,
      member_id: contribution.member_id,
      member_name: contribution.member_name,
      category: "weekly_contribution",
      amount,
      direction: "in",
      method: data.method,
      status: "pending",
      txn_date: today(),
      reference: data.reference || undefined,
      description: data.note || (amount > remaining ? `Advance payment · from ${contribution.week_start}` : `Weekly contribution · ${contribution.week_start}`),
      screenshot_url: data.screenshot_uri,
      recorded_by: user.full_name || user.email,
      related_id: contribution.id,
    });

    const handlers = asArray(await b44.entities.Member.filter({ fund_role: "cash_handler" }));
    const admins = asArray(await b44.entities.Member.filter({ fund_role: "super_admin" }));
    await notifyAll(b44, [...handlers, ...admins], {
      title: "പുതിയ ഓൺലൈൻ പേയ്‌മെന്റ്",
      body: `${contribution.member_name} ₹${amount} ഓൺലൈൻ ആയി അയച്ചു. സ്ക്രീൻഷോട്ട് പരിശോധിക്കുക.`,
      type: "verification",
      link: "/transactions",
    });

    await audit(b44, user.email, "contribution_payment", "Contribution", contribution.id, `${data.method} ₹${amount} (pending)`);
    return txn;
  });

export const reviewTransaction = createServerFn({ method: "POST" })
  .middleware([requireUser])
  .validator(z.object({ id: z.string(), action: z.enum(["verify", "reject"]), reason: z.string().max(300).optional() }))
  .handler(async ({ context, data }) => {
    const b44 = context.getBase44().asServiceRole;
    const user = context.user;
    const me = await memberFor(b44, user);
    if (!isHandler(user, me)) throw deny("Only the cash handler or super admin can verify payments.");

    const txn = await b44.entities.Transaction.get(data.id);
    if (txn.status !== "pending") throw Object.assign(new Error("This entry is already handled."), { status: 400 });

    if (data.action === "reject") {
      await b44.entities.Transaction.update(txn.id, {
        status: "rejected",
        verified_by: user.full_name || user.email,
        verified_date: today(),
        rejection_reason: data.reason || "Not verified",
      });
      await audit(b44, user.email, "transaction_rejected", "Transaction", txn.id, data.reason || "");
      return { ok: true };
    }

    // Contribution payments: spread the amount over the member's weeks (oldest open week first,
    // then ahead). Allocate before marking verified so a refused allocation leaves it pending.
    if (txn.category === "weekly_contribution" && txn.member_id) {
      const member = await b44.entities.Member.get(txn.member_id);
      const settings = await ensureSettings(b44);
      const cycle = await ensureCycle(b44);
      await serial(`pay:${member.id}`, async () => {
        const fresh = await b44.entities.Transaction.get(txn.id);
        if (fresh.status !== "pending") throw Object.assign(new Error("This entry is already handled."), { status: 400 });
        const amount = Number(txn.amount) || 0;
        const plan = await allocateToWeeks(b44, { member, cycle, settings, amount, method: txn.method, paymentDate: txn.txn_date || today() });
        await b44.entities.Transaction.update(txn.id, {
          status: "verified",
          verified_by: user.full_name || user.email,
          verified_date: today(),
          allocations: allocationSummary(plan.allocations),
          weeks_covered: plan.weeksCovered,
        });
        await notifyPaymentAllocated(b44, member, amount, plan);
      });
    } else {
      await b44.entities.Transaction.update(txn.id, {
        status: "verified",
        verified_by: user.full_name || user.email,
        verified_date: today(),
      });
    }

    if (txn.category === "other" && txn.related_id) {
      try {
        await b44.entities.Expense.update(txn.related_id, {
          status: "approved",
          approved_by: user.full_name || user.email,
          approved_date: today(),
        });
      } catch {
        /* related record optional */
      }
    }

    await audit(b44, user.email, "transaction_verified", "Transaction", txn.id, `₹${txn.amount}`);
    return { ok: true };
  });

/* ── withdrawals ─────────────────────────────────────────────────────── */

// 3(b): one member may borrow at most 65% of the available pool at a time.
function assertLoanWithinCap(amount, balance, settings) {
  if (Number(amount) > balance) {
    throw Object.assign(new Error("Requested amount is more than the available fund balance."), { status: 400 });
  }
  const pct = ruleSetting(settings, "loan_max_pool_percent");
  const max = Math.floor((balance * pct) / 100);
  if (Number(amount) > max) {
    throw Object.assign(new Error(`Rule 3(b): a member can borrow at most ${pct}% of the available pool (₹${max} of ₹${balance}).`), { status: 400 });
  }
}

// 4(c): a loan must be settled within 100 days.
function assertRepaymentWithinLimit(fromDate, expected, settings) {
  const maxDays = ruleSetting(settings, "loan_max_days");
  const last = isoDate(addDays(fromDate || today(), maxDays));
  if (!expected || expected < (fromDate || today())) {
    throw Object.assign(new Error("Pick an expected repayment date on or after the request date."), { status: 400 });
  }
  if (expected > last) {
    throw Object.assign(new Error(`Rule 4(c): a loan must be repaid within ${maxDays} days (by ${last}).`), { status: 400 });
  }
}

// 4(a): the rates a loan is charged, frozen on it when it is requested.
const loanRates = (settings) => ({
  interest_week_percent: ruleSetting(settings, "loan_interest_week_percent"),
  interest_month_percent: ruleSetting(settings, "loan_interest_month_percent"),
});

export const createWithdrawal = createServerFn({ method: "POST" })
  .middleware([requireUser])
  .validator(
    z.object({
      amount: z.number().positive(),
      purpose: z.string().min(2).max(200),
      request_date: z.string(),
      expected_repayment_date: z.string(),
      explanation: z.string().max(600).optional(),
    })
  )
  .handler(async ({ context, data }) => {
    const b44 = context.getBase44().asServiceRole;
    const user = context.user;
    const me = await memberFor(b44, user);
    if (!me || me.status !== "active") throw deny("Membership not active.");

    const settings = await ensureSettings(b44);
    const cycle = await ensureCycle(b44);
    const { balance } = ledger(await verifiedTxns(b44));
    assertLoanWithinCap(data.amount, balance, settings);
    assertRepaymentWithinLimit(data.request_date, data.expected_repayment_date, settings);

    const created = await b44.entities.Withdrawal.create({
      cycle_id: cycle.id,
      member_id: me.id,
      member_name: me.full_name,
      member_email: me.user_email,
      amount: data.amount,
      purpose: data.purpose,
      request_date: data.request_date,
      expected_repayment_date: data.expected_repayment_date,
      explanation: data.explanation,
      status: "submitted",
      ...loanRates(settings),
      amount_paid: 0,
      interest_paid: 0,
      available_balance_at_request: balance,
    });

    const admins = asArray(await b44.entities.Member.filter({ fund_role: "super_admin" }));
    await notifyAll(b44, admins, {
      title: "പുതിയ ഫണ്ട് അഭ്യർത്ഥന",
      body: `${me.full_name} ₹${data.amount} ആവശ്യപ്പെട്ടു — ${data.purpose}`,
      type: "request_status",
      link: "/request-fund",
    });
    await audit(b44, user.email, "withdrawal_requested", "Withdrawal", created.id, `₹${data.amount}`);
    return created;
  });

export const decideWithdrawal = createServerFn({ method: "POST" })
  .middleware([requireUser])
  .validator(
    z.object({
      id: z.string(),
      // "reason" adds / changes the reason on an already-rejected request.
      action: z.enum(["review", "approve", "reject", "reason", "disburse"]),
      note: z.string().trim().max(400).optional(),
      method: z.enum(["cash", "online"]).optional(),
    })
  )
  .handler(async ({ context, data }) => {
    const b44 = context.getBase44().asServiceRole;
    const user = context.user;
    const me = await memberFor(b44, user);
    if (!isAdmin(user, me)) throw deny("Only the super admin can decide fund requests.");

    const w = await b44.entities.Withdrawal.get(data.id);
    const { balance } = ledger(await verifiedTxns(b44));

    if (data.action === "review") {
      await b44.entities.Withdrawal.update(w.id, { status: "under_review" });
      return { ok: true };
    }

    if (data.action === "reject" || data.action === "reason") {
      if (!data.note || data.note.length < 3) {
        throw Object.assign(new Error("Give a reason for rejecting this request."), { status: 400 });
      }
      if (data.action === "reject" && !["submitted", "under_review"].includes(w.status)) {
        throw Object.assign(new Error("Only a request that hasn't been approved can be rejected."), { status: 400 });
      }
      if (data.action === "reason" && w.status !== "rejected") {
        throw Object.assign(new Error("This request isn't rejected."), { status: 400 });
      }
      const by = user.full_name || user.email;
      await b44.entities.Withdrawal.update(w.id, {
        status: "rejected",
        decision_note: data.note,
        ...(data.action === "reject" ? { approved_by: by, approved_date: today() } : { reason_added_by: by, reason_added_date: today() }),
      });
      const member = w.member_id ? await b44.entities.Member.get(w.member_id).catch(() => null) : null;
      if (member) {
        await notifyAll(b44, [member], {
          title: "ഫണ്ട് അഭ്യർത്ഥന നിരസിച്ചു",
          title_en: "Fund request rejected",
          body: `നിങ്ങളുടെ ₹${w.amount} അഭ്യർത്ഥന നിരസിച്ചു. കാരണം: ${data.note}`,
          body_en: `Your ₹${w.amount} request was rejected. Reason: ${data.note}`,
          type: "request_status",
          link: "/request-fund",
        });
      }
      await audit(b44, user.email, data.action === "reject" ? "withdrawal_rejected" : "withdrawal_reason_added", "Withdrawal", w.id, data.note);
      return { ok: true };
    }

    if (data.action === "approve") {
      const settings = await ensureSettings(b44);
      // The pool may have changed since the request; re-check the 65% cap (rule 3(b)).
      assertLoanWithinCap(w.amount, balance, settings);
      await b44.entities.Withdrawal.update(w.id, {
        status: "approved",
        approved_by: user.full_name || user.email,
        approved_date: today(),
        ...(w.interest_week_percent === undefined ? loanRates(settings) : {}),
        decision_note: data.note,
      });
      await audit(b44, user.email, "withdrawal_approved", "Withdrawal", w.id, `₹${w.amount}`);
      return { ok: true };
    }

    // disburse
    if (w.status !== "approved") throw Object.assign(new Error("Approve the request before disbursing."), { status: 400 });
    if (Number(w.amount) > balance) throw Object.assign(new Error("Available balance is not enough."), { status: 400 });

    const txn = await b44.entities.Transaction.create({
      ref: await nextRef(b44),
      cycle_id: w.cycle_id,
      member_id: w.member_id,
      member_name: w.member_name,
      category: "fund_withdrawal",
      amount: Number(w.amount),
      direction: "out",
      method: data.method || "cash",
      status: "verified",
      txn_date: today(),
      description: `Loan disbursed · ${w.purpose || ""}`,
      recorded_by: user.full_name || user.email,
      verified_by: user.full_name || user.email,
      verified_date: today(),
      related_id: w.id,
    });

    await b44.entities.Withdrawal.update(w.id, { status: "disbursed", disbursed_date: today() });
    await audit(b44, user.email, "withdrawal_disbursed", "Withdrawal", w.id, `₹${w.amount} (${txn.ref})`);
    return txn;
  });

export const recordRepayment = createServerFn({ method: "POST" })
  .middleware([requireUser])
  .validator(
    z.object({
      id: z.string(),
      amount: z.number().positive(),
      method: z.enum(["cash", "online"]),
      note: z.string().max(300).optional(),
    })
  )
  .handler(async ({ context, data }) => {
    const b44 = context.getBase44().asServiceRole;
    const user = context.user;
    const me = await memberFor(b44, user);
    if (!isHandler(user, me)) throw deny("Only the cash handler or super admin can record repayments.");

    const w = await b44.entities.Withdrawal.get(data.id);
    if (!["approved", "disbursed"].includes(w.status)) {
      throw Object.assign(new Error("This loan is not open for repayment."), { status: 400 });
    }

    const settings = await ensureSettings(b44);
    const { interest: totalInterest } = borrowingInterest(w, settings);
    const interestDue = Math.max(0, totalInterest - Number(w.interest_paid || 0));
    const interestPart = Math.min(data.amount, interestDue);
    const principalPart = Math.round((data.amount - interestPart) * 100) / 100;
    const stamp = user.full_name || user.email;

    if (interestPart > 0) {
      await b44.entities.Transaction.create({
        ref: await nextRef(b44),
        cycle_id: w.cycle_id,
        member_id: w.member_id,
        member_name: w.member_name,
        category: "borrowing_interest",
        amount: interestPart,
        direction: "in",
        method: data.method,
        status: "verified",
        txn_date: today(),
        description: `Borrowing interest · ${w.purpose || "loan"}`,
        recorded_by: stamp,
        verified_by: stamp,
        verified_date: today(),
        related_id: w.id,
      });
    }

    if (principalPart > 0) {
      await b44.entities.Transaction.create({
        ref: await nextRef(b44),
        cycle_id: w.cycle_id,
        member_id: w.member_id,
        member_name: w.member_name,
        category: "loan_repayment",
        amount: principalPart,
        direction: "in",
        method: data.method,
        status: "verified",
        txn_date: today(),
        description: data.note || `Loan repayment · ${w.purpose || ""}`,
        recorded_by: stamp,
        verified_by: stamp,
        verified_date: today(),
        related_id: w.id,
      });
    }

    const amountPaid = Number(w.amount_paid || 0) + data.amount;
    const total = Number(w.amount) + totalInterest;
    const settled = amountPaid >= total - 0.5;

    await b44.entities.Withdrawal.update(w.id, {
      amount_paid: amountPaid,
      interest_paid: Number(w.interest_paid || 0) + interestPart,
      status: settled ? "repaid" : w.status,
      repaid_date: settled ? today() : undefined,
    });

    await audit(b44, user.email, "loan_repayment", "Withdrawal", w.id, `₹${data.amount}`);
    return { ok: true, settled };
  });

/* ── emergency ───────────────────────────────────────────────────────── */

export const createEmergency = createServerFn({ method: "POST" })
  .middleware([requireUser])
  .validator(
    z.object({
      case_type: z.enum(["hospital", "medical", "urgent"]),
      amount: z.number().positive(),
      description: z.string().min(2).max(800),
      document_url: z.string().optional(),
    })
  )
  .handler(async ({ context, data }) => {
    const b44 = context.getBase44().asServiceRole;
    const me = await memberFor(b44, context.user);
    if (!me || me.status !== "active") throw deny("Membership not active.");
    const cycle = await ensureCycle(b44);
    const members = await activeMembers(b44);

    const created = await b44.entities.Emergency.create({
      cycle_id: cycle.id,
      member_id: me.id,
      member_name: me.full_name,
      member_email: me.user_email,
      case_type: data.case_type,
      amount: data.amount,
      description: data.description,
      document_url: data.document_url,
      status: "open",
      required_approvals: members.length,
      decisions: [],
    });

    await notifyAll(b44, members, {
      title: "അടിയന്തിര അഭ്യർത്ഥന",
      body: `${me.full_name} ₹${data.amount} അടിയന്തിര സഹായം അഭ്യർത്ഥിച്ചു. നിങ്ങളുടെ തീരുമാനം രേഖപ്പെടുത്തുക.`,
      type: "emergency",
      link: "/emergency",
    });
    await audit(b44, context.user.email, "emergency_created", "Emergency", created.id, `₹${data.amount}`);
    return created;
  });

export const voteEmergency = createServerFn({ method: "POST" })
  .middleware([requireUser])
  .validator(z.object({ id: z.string(), decision: z.enum(["approve", "reject"]), comment: z.string().max(300).optional() }))
  .handler(async ({ context, data }) => {
    const b44 = context.getBase44().asServiceRole;
    const me = await memberFor(b44, context.user);
    if (!me || me.status !== "active") throw deny("Membership not active.");

    const request = await b44.entities.Emergency.get(data.id);
    if (request.status !== "open") throw Object.assign(new Error("This request is already decided."), { status: 400 });

    const decisions = (request.decisions || []).filter((d) => d.member_id !== me.id);
    decisions.push({
      member_id: me.id,
      member_name: me.full_name,
      decision: data.decision,
      comment: data.comment,
      date: today(),
    });

    const members = await activeMembers(b44);
    const approvals = decisions.filter((d) => d.decision === "approve").length;
    const rejections = decisions.filter((d) => d.decision === "reject").length;
    const required = Number(request.required_approvals) || members.length;
    const rejected = rejections > 0;
    const approved = !rejected && approvals >= required;

    await b44.entities.Emergency.update(request.id, {
      decisions,
      status: rejected ? "rejected" : approved ? "approved" : "open",
      decided_date: approved || rejected ? today() : undefined,
    });

    if (rejected) {
      await notifyAll(b44, members, {
        title: "അടിയന്തിര അഭ്യർത്ഥന നിരസിച്ചു",
        body: `${request.member_name} ന്റെ ₹${request.amount} അഭ്യർത്ഥന ഗ്രൂപ്പിന്റെ തീരുമാനപ്രകാരം നിരസിച്ചു.`,
        type: "emergency",
        link: "/emergency",
      });
    }

    if (approved) {
      // Rule 3(c): an emergency approved by everyone gets priority — it becomes an approved loan
      // the admin can disburse straight away (repaid like any loan, rules 4(a) and 4(c)). The
      // group's unanimous decision stands in for the 65% cap.
      const settings = await ensureSettings(b44);
      const loan = await b44.entities.Withdrawal.create({
        cycle_id: request.cycle_id,
        member_id: request.member_id,
        member_name: request.member_name,
        member_email: request.member_email,
        amount: Number(request.amount),
        purpose: `Emergency (${request.case_type})`,
        explanation: request.description,
        request_date: today(),
        expected_repayment_date: isoDate(addDays(today(), ruleSetting(settings, "loan_max_days"))),
        status: "approved",
        priority: "emergency",
        emergency_id: request.id,
        approved_by: "Group (unanimous)",
        approved_date: today(),
        ...loanRates(settings),
        amount_paid: 0,
        interest_paid: 0,
      });
      await b44.entities.Emergency.update(request.id, { withdrawal_id: loan.id });
      await notifyAll(b44, members, {
        title: "അടിയന്തിര അഭ്യർത്ഥന അംഗീകരിച്ചു",
        body: `${request.member_name} ന്റെ ₹${request.amount} അടിയന്തിര അഭ്യർത്ഥന എല്ലാവരുടെയും അനുമതിയോടെ അംഗീകരിച്ചു.`,
        type: "emergency",
        link: "/emergency",
      });
      await audit(b44, context.user.email, "emergency_approved", "Emergency", request.id, `₹${request.amount} → loan ${loan.id}`);
    }
    return { ok: true, approvals, required };
  });

/* ── expenses ────────────────────────────────────────────────────────── */

export const createExpense = createServerFn({ method: "POST" })
  .middleware([requireUser])
  .validator(
    z.object({
      category: z.enum(["stationery", "printing", "travel", "refreshment", "other"]),
      amount: z.number().positive(),
      expense_date: z.string(),
      description: z.string().min(2).max(400),
      receipt_url: z.string().optional(),
    })
  )
  .handler(async ({ context, data }) => {
    const b44 = context.getBase44().asServiceRole;
    const me = await memberFor(b44, context.user);
    if (!isHandler(context.user, me)) throw deny("Only the cash handler or super admin can record expenses.");
    const cycle = await ensureCycle(b44);

    const created = await b44.entities.Expense.create({
      ...data,
      cycle_id: cycle.id,
      status: "pending",
      recorded_by: context.user.full_name || context.user.email,
    });

    const admins = asArray(await b44.entities.Member.filter({ fund_role: "super_admin" }));
    await notifyAll(b44, admins, {
      title: "പുതിയ ചെലവ് അനുമതിക്കായി",
      body: `${data.description} — ₹${data.amount}. അനുമതി നൽകുക.`,
      type: "general",
      link: "/expenses",
    });
    await audit(b44, context.user.email, "expense_created", "Expense", created.id, `₹${data.amount}`);
    return created;
  });

export const decideExpense = createServerFn({ method: "POST" })
  .middleware([requireUser])
  .validator(z.object({ id: z.string(), action: z.enum(["approve", "reject"]), reason: z.string().max(300).optional() }))
  .handler(async ({ context, data }) => {
    const b44 = context.getBase44().asServiceRole;
    const user = context.user;
    const me = await memberFor(b44, user);
    if (!isAdmin(user, me)) throw deny("Only the super admin can approve expenses.");

    const expense = await b44.entities.Expense.get(data.id);
    if (expense.status !== "pending") throw Object.assign(new Error("This expense is already decided."), { status: 400 });

    if (data.action === "reject") {
      await b44.entities.Expense.update(expense.id, {
        status: "rejected",
        approved_by: user.full_name || user.email,
        approved_date: today(),
      });
      return { ok: true };
    }

    const { balance } = ledger(await verifiedTxns(b44));
    if (Number(expense.amount) > balance) {
      throw Object.assign(new Error("Available balance is not enough for this expense."), { status: 400 });
    }

    const txn = await b44.entities.Transaction.create({
      ref: await nextRef(b44),
      cycle_id: expense.cycle_id,
      category: "fund_expense",
      amount: Number(expense.amount),
      direction: "out",
      method: "cash",
      status: "verified",
      txn_date: expense.expense_date || today(),
      description: expense.description,
      receipt_url: expense.receipt_url,
      recorded_by: expense.recorded_by,
      verified_by: user.full_name || user.email,
      verified_date: today(),
      related_id: expense.id,
    });

    await b44.entities.Expense.update(expense.id, {
      status: "approved",
      approved_by: user.full_name || user.email,
      approved_date: today(),
      transaction_id: txn.id,
    });
    await audit(b44, user.email, "expense_approved", "Expense", expense.id, `₹${expense.amount}`);
    return { ok: true };
  });

/* ── interest distribution ───────────────────────────────────────────── */

export const distributeInterest = createServerFn({ method: "POST" })
  .middleware([requireUser])
  .validator(z.object({ notes: z.string().max(300).optional() }))
  .handler(async ({ context, data }) => {
    const b44 = context.getBase44().asServiceRole;
    const user = context.user;
    const me = await memberFor(b44, user);
    if (!isAdmin(user, me)) throw deny("Only the super admin can distribute interest.");

    const cycle = await ensureCycle(b44);
    const distribution = await runDistribution(b44, { cycle, stamp: user.full_name || user.email, actor: user.email, notes: data.notes });
    if (!distribution) throw Object.assign(new Error("No interest or fines are waiting to be shared."), { status: 400 });
    return distribution;
  });

// Members who were in the fund on `day`: joined on or before it and still active, or left after it.
// (5(d): someone who leaves keeps their share of what came in while they were a member.)
function memberOnDay(m, day) {
  if (m.join_date && m.join_date > day) return false;
  if (m.status === "active") return true;
  return m.status === "inactive" && !!m.join_date && !!m.removed_date && m.removed_date >= day;
}

/**
 * 5(b) + 5(d): share every interest / fine receipt not yet shared. Each receipt is split equally
 * among the members on the day it came in (paise-exact: the few leftover paise go one each to
 * the first members by id, so every rupee is accounted for). Receipts are tagged with the
 * distribution id so they are never shared twice. Returns null when there is nothing to share.
 */
async function runDistribution(b44, { cycle, stamp, actor, notes }) {
  const everyone = asArray(await b44.entities.Member.list({ limit: 1000 })).filter((m) => !isDeveloperEmail(m.user_email));
  const receipts = (await verifiedTxns(b44)).filter(
    (t) => (t.category === "late_interest" || t.category === "borrowing_interest") && !t.distribution_id
  );
  const shares = new Map(); // member id → paise
  const used = [];
  for (const t of receipts) {
    const day = t.txn_date || today();
    const eligible = everyone.filter((m) => memberOnDay(m, day)).sort((a, b) => (a.id < b.id ? -1 : 1));
    if (!eligible.length) continue;
    const paise = Math.round(Number(t.amount) * 100);
    const base = Math.floor(paise / eligible.length);
    let extra = paise - base * eligible.length;
    for (const m of eligible) {
      shares.set(m.id, (shares.get(m.id) || 0) + base + (extra > 0 ? 1 : 0));
      if (extra > 0) extra--;
    }
    used.push(t);
  }
  if (!used.length) return null;

  const byId = new Map(everyone.map((m) => [m.id, m]));
  const allocations = [...shares]
    .filter(([, p]) => p > 0)
    .map(([id, p]) => ({ member_id: id, member_name: byId.get(id)?.full_name, amount: p / 100, left: byId.get(id)?.status !== "active" }));
  const total = allocations.reduce((sum, a) => sum + Math.round(a.amount * 100), 0) / 100;
  const amounts = new Set(allocations.map((a) => a.amount));

  const distribution = await b44.entities.InterestDistribution.create({
    cycle_id: cycle.id,
    total_amount: total,
    per_member: amounts.size === 1 ? allocations[0].amount : null,
    member_count: allocations.length,
    distributed_date: today(),
    status: "completed",
    notes,
    initiated_by: stamp,
    allocations,
    source_transaction_ids: used.map((t) => t.id),
  });
  for (const t of used) await b44.entities.Transaction.update(t.id, { distribution_id: distribution.id });

  await b44.entities.Transaction.bulkCreate(
    allocations.map((a) => ({
      ref: `INT-${distribution.id.slice(-6).toUpperCase()}`,
      cycle_id: cycle.id,
      member_id: a.member_id,
      member_name: a.member_name,
      category: "interest_distribution",
      amount: a.amount,
      direction: "out",
      method: "cash",
      status: "verified",
      txn_date: today(),
      description: "Interest & fines share (rule 5(b))",
      recorded_by: stamp,
      verified_by: stamp,
      verified_date: today(),
      related_id: distribution.id,
    }))
  );

  const recipients = allocations.map((a) => byId.get(a.member_id)).filter(Boolean);
  for (const a of allocations) {
    const m = byId.get(a.member_id);
    if (!m) continue;
    await notifyAll(b44, [m], {
      title: "പലിശ വിതരണം",
      body: `പലിശയിലും പിഴയിലും നിന്നുള്ള നിങ്ങളുടെ വിഹിതം: ₹${a.amount}.`,
      body_en: `Your share of the interest and fines: ₹${a.amount}.`,
      type: "interest_distribution",
      link: "/interest",
    });
  }
  await audit(b44, actor, "interest_distributed", "InterestDistribution", distribution.id, `₹${total} to ${recipients.length} member(s)`);
  return distribution;
}

/* ── rule amendments ─────────────────────────────────────────────────── */

export const proposeRuleChange = createServerFn({ method: "POST" })
  .middleware([requireUser])
  .validator(
    z.object({
      rule_number: z.number().int().min(1),
      proposed_text: z.string().min(4).max(800),
      reason: z.string().min(4).max(500),
    })
  )
  .handler(async ({ context, data }) => {
    const b44 = context.getBase44().asServiceRole;
    const user = context.user;
    const me = await memberFor(b44, user);
    if (!me || me.status !== "active") throw deny("Membership not active.");

    const rules = asArray(await b44.entities.FundRule.filter({ number: data.rule_number, active: true }));
    const current = rules[0] || null;
    const members = await activeMembers(b44);

    const proposal = await b44.entities.RuleProposal.create({
      rule_number: data.rule_number,
      current_text: current?.text_ml || "",
      proposed_text: data.proposed_text,
      reason: data.reason,
      status: "open",
      proposed_by: me.full_name,
      proposed_date: today(),
      required_approvals: members.length,
      votes: [
        {
          member_id: me.id,
          member_name: me.full_name,
          decision: "approve",
          date: today(),
        },
      ],
    });

    await notifyAll(b44, members, {
      title: "നിയമ ഭേദഗതി നിർദ്ദേശം",
      body: `നിയമം ${data.rule_number} മാറ്റാൻ നിർദ്ദേശം. അനുമതി നൽകുക.`,
      type: "rule_change",
      link: "/rules",
    });
    await audit(b44, user.email, "rule_proposed", "RuleProposal", proposal.id, `Rule ${data.rule_number}`);
    return proposal;
  });

export const voteRuleChange = createServerFn({ method: "POST" })
  .middleware([requireUser])
  .validator(z.object({ id: z.string(), decision: z.enum(["approve", "reject"]) }))
  .handler(async ({ context, data }) => {
    const b44 = context.getBase44().asServiceRole;
    const user = context.user;
    const me = await memberFor(b44, user);
    if (!me || me.status !== "active") throw deny("Membership not active.");

    const proposal = await b44.entities.RuleProposal.get(data.id);
    if (proposal.status !== "open") throw Object.assign(new Error("This proposal is already decided."), { status: 400 });

    const votes = (proposal.votes || []).filter((v) => v.member_id !== me.id);
    votes.push({ member_id: me.id, member_name: me.full_name, decision: data.decision, date: today() });

    const members = await activeMembers(b44);
    const approvals = votes.filter((v) => v.decision === "approve").length;
    const rejections = votes.filter((v) => v.decision === "reject").length;
    const required = Number(proposal.required_approvals) || members.length;

    if (rejections > 0) {
      await b44.entities.RuleProposal.update(proposal.id, { votes, status: "rejected", decided_date: today() });
      await notifyAll(b44, members, {
        title: "നിയമ ഭേദഗതി നിരസിച്ചു",
        body: `നിയമം ${proposal.rule_number} ഭേദഗതി നിരസിക്കപ്പെട്ടു.`,
        type: "rule_change",
        link: "/rules",
      });
      return { ok: true, status: "rejected" };
    }

    if (approvals < required) {
      await b44.entities.RuleProposal.update(proposal.id, { votes });
      return { ok: true, status: "open", approvals, required };
    }

    // unanimous — apply the amendment
    const previous = asArray(await b44.entities.FundRule.filter({ number: proposal.rule_number, active: true }));
    const version = Math.max(0, ...previous.map((r) => Number(r.version) || 1)) + 1;
    if (previous.length) {
      await b44.entities.FundRule.updateMany({ number: proposal.rule_number, active: true }, { $set: { active: false } });
    }
    await b44.entities.FundRule.create({
      number: proposal.rule_number,
      // Keep the document code / section / order; the English text is the old one until re-translated.
      code: previous[0]?.code,
      section: previous[0]?.section,
      position: previous[0]?.position,
      source: "amendment",
      text_ml: proposal.proposed_text,
      text_en: previous[0]?.text_en || "",
      version,
      active: true,
    });
    await b44.entities.RuleProposal.update(proposal.id, { votes, status: "approved", decided_date: today() });

    await notifyAll(b44, members, {
      title: "നിയമ ഭേദഗതി അംഗീകരിച്ചു",
      body: `നിയമം ${proposal.rule_number} പുതിയ രൂപത്തിൽ പ്രാബല്യത്തിൽ വന്നു.`,
      type: "rule_change",
      link: "/rules",
    });
    await audit(b44, user.email, "rule_amended", "FundRule", String(proposal.rule_number), `v${version}`);
    return { ok: true, status: "approved" };
  });

/* ── fund cycle & cash handler ───────────────────────────────────────── */

export const closeCycle = createServerFn({ method: "POST" })
  .middleware([requireUser])
  .validator(z.object({ notes: z.string().max(400).optional() }))
  .handler(async ({ context, data }) => {
    const b44 = context.getBase44().asServiceRole;
    const user = context.user;
    const me = await memberFor(b44, user);
    if (!isAdmin(user, me)) throw deny("Only the super admin can close a cycle.");

    const cycle = await currentCycle(b44);
    if (!cycle) throw Object.assign(new Error("There is no active cycle."), { status: 400 });

    const open = asArray(await b44.entities.Withdrawal.filter({ status: { $in: ["approved", "disbursed"] } }));
    if (open.length) {
      throw Object.assign(new Error("Settle outstanding loans before closing the cycle."), { status: 400 });
    }

    // 5(b): share any interest / fines still waiting before the books close.
    const stamp = user.full_name || user.email;
    await runDistribution(b44, { cycle, stamp, actor: user.email, notes: `Onam settlement · ${cycle.name}` });

    const txns = await verifiedTxns(b44);
    const { balance } = ledger(txns);
    const members = await activeMembers(b44);

    // 5(c) / 5(d): one settlement line per member — what they paid in this cycle plus their share
    // of interest and fines. Active members then choose to withdraw or carry forward; members who
    // left are paid out now (rule 5(d): only at Onam).
    const everyone = asArray(await b44.entities.Member.list({ limit: 1000 })).filter((m) => !isDeveloperEmail(m.user_email));
    const sum = (memberId, category) =>
      Math.round(
        txns
          .filter((t) => t.member_id === memberId && t.category === category && (!t.cycle_id || t.cycle_id === cycle.id))
          .reduce((s, t) => s + (Number(t.amount) || 0), 0) * 100
      ) / 100;
    const lines = everyone
      .filter((m) => m.status === "active" || (m.status === "inactive" && m.join_date && m.removed_date && m.removed_date >= cycle.start_date))
      .map((m) => {
        const base = sum(m.id, "weekly_contribution");
        const share = sum(m.id, "interest_distribution");
        return {
          cycle_id: cycle.id,
          member_id: m.id,
          member_name: m.full_name,
          member_email: m.user_email,
          left_date: m.status === "active" ? null : m.removed_date,
          base_amount: base,
          interest_share: share,
          total: Math.round((base + share) * 100) / 100,
          choice: m.status === "active" ? "undecided" : "withdraw",
        };
      })
      .filter((l) => l.base_amount > 0 || l.interest_share > 0);
    if (lines.length) await b44.entities.CycleSettlement.bulkCreate(lines);

    await b44.entities.FundCycle.update(cycle.id, {
      status: "closed",
      closed_date: today(),
      closing_balance: balance,
      member_count: members.length,
      settlement_count: lines.length,
      notes: data.notes,
    });

    await notifyAll(b44, members, {
      title: "ഫണ്ട് സൈക്കിൾ അവസാനിച്ചു",
      body: `${cycle.name} സൈക്കിൾ അവസാനിച്ചു. അവസാന ബാലൻസ് ₹${balance}.`,
      type: "cycle_closing",
      link: "/settings",
    });
    await audit(b44, user.email, "cycle_closed", "FundCycle", cycle.id, `₹${balance}`);
    return { ok: true, balance, settlements: lines.length };
  });

// 5(c): after the Onam settlement each member withdraws their base amount or keeps it in for next
// year. The member chooses for themselves; the super admin can record it for them.
export const setSettlementChoice = createServerFn({ method: "POST" })
  .middleware([requireUser])
  .validator(z.object({ id: z.string().min(1), choice: z.enum(["withdraw", "carry_forward"]) }))
  .handler(async ({ context, data }) => {
    const b44 = context.getBase44().asServiceRole;
    const user = context.user;
    const me = await memberFor(b44, user);
    const line = await b44.entities.CycleSettlement.get(data.id);
    if (!isAdmin(user, me) && line.member_id !== me?.id) throw deny("You can only choose for your own settlement.");
    if (line.left_date && data.choice === "carry_forward") {
      throw Object.assign(new Error("A member who left is paid out (rule 5(d))."), { status: 400 });
    }
    if (line.paid_out) throw Object.assign(new Error("This settlement is already paid out."), { status: 400 });
    const updated = await b44.entities.CycleSettlement.update(line.id, {
      choice: data.choice,
      decided_by: user.full_name || user.email,
      decided_date: today(),
    });
    await audit(b44, user.email, "settlement_choice", "CycleSettlement", line.id, `${line.member_name} → ${data.choice}`);
    return updated;
  });

export const startCycle = createServerFn({ method: "POST" })
  .middleware([requireUser])
  .validator(
    z.object({
      name: z.string().min(2).max(80),
      start_date: isoDay,
      proposed_close_date: optionalDay,
      opening_note: z.string().max(300).optional(),
    })
  )
  .handler(async ({ context, data }) => {
    const b44 = context.getBase44().asServiceRole;
    const user = context.user;
    const me = await memberFor(b44, user);
    if (!isAdmin(user, me)) throw deny("Only the super admin can start a cycle.");
    assertCloseAfterStart(data);

    const active = await currentCycle(b44);
    if (active) throw Object.assign(new Error("Close the current cycle first."), { status: 400 });

    const created = await b44.entities.FundCycle.create({
      name: data.name,
      start_date: data.start_date,
      proposed_close_date: data.proposed_close_date,
      status: "active",
      notes: data.opening_note,
      opened_by: user.full_name || user.email,
    });
    const settings = await ensureSettings(b44);
    await b44.entities.FundSettings.update(settings.id, {
      active_cycle_id: created.id,
      week_start_day: parseDay(data.start_date).getDay(),
    });

    const members = await activeMembers(b44);
    await notifyAll(b44, members, {
      title: "പുതിയ ഫണ്ട് സൈക്കിൾ",
      body: `${data.name} സൈക്കിൾ ആരംഭിച്ചു.`,
      type: "cycle_closing",
      link: "/settings",
    });
    await audit(b44, user.email, "cycle_started", "FundCycle", created.id, data.name);
    return created;
  });

// Set the fund start date (and expected close date) of the active cycle.
export const updateCycleDates = createServerFn({ method: "POST" })
  .middleware([requireUser])
  .validator(z.object({ start_date: isoDay, proposed_close_date: optionalDay }))
  .handler(async ({ context, data }) => {
    const b44 = context.getBase44().asServiceRole;
    const user = context.user;
    const me = await memberFor(b44, user);
    if (!isAdmin(user, me)) throw deny("Only the super admin can change the fund dates.");
    assertCloseAfterStart(data);

    const cycle = await currentCycle(b44);
    if (!cycle) throw Object.assign(new Error("There is no active cycle."), { status: 400 });

    const updated = await b44.entities.FundCycle.update(cycle.id, {
      start_date: data.start_date,
      proposed_close_date: data.proposed_close_date,
    });
    // Weeks run from the start date, so the week-start weekday follows it.
    const settings = await ensureSettings(b44);
    await b44.entities.FundSettings.update(settings.id, { week_start_day: parseDay(data.start_date).getDay() });
    await audit(
      b44,
      user.email,
      "cycle_dates_changed",
      "FundCycle",
      cycle.id,
      `${cycle.start_date || "—"} → ${data.start_date}; close ${cycle.proposed_close_date || "open"} → ${data.proposed_close_date || "open"}`
    );
    return updated;
  });

export const recordHandover = createServerFn({ method: "POST" })
  .middleware([requireUser])
  .validator(
    z.object({
      to_member_id: z.string(),
      cash_balance: z.number().min(0),
      notes: z.string().max(400).optional(),
    })
  )
  .handler(async ({ context, data }) => {
    const b44 = context.getBase44().asServiceRole;
    const user = context.user;
    const me = await memberFor(b44, user);
    if (!isAdmin(user, me)) throw deny("Only the super admin can assign the cash handler.");

    const members = await activeMembers(b44);
    const next = members.find((m) => m.id === data.to_member_id);
    if (!next) throw Object.assign(new Error("Choose an active member."), { status: 400 });
    const current = members.find((m) => m.fund_role === "cash_handler");

    for (const m of members) {
      if (m.fund_role === "cash_handler" && m.id !== next.id) {
        await b44.entities.Member.update(m.id, { fund_role: "member" });
      }
    }
    await b44.entities.Member.update(next.id, { fund_role: "cash_handler" });

    const handover = await b44.entities.CashHandover.create({
      from_member_name: current?.full_name || "—",
      to_member_id: next.id,
      to_member_name: next.full_name,
      handover_date: today(),
      cash_balance: data.cash_balance,
      notes: data.notes,
      recorded_by: user.full_name || user.email,
    });

    await notifyAll(b44, members, {
      title: "പുതിയ ക്യാഷ് ഹാൻഡ്ലർ",
      body: `${next.full_name} ഇനി ഫണ്ട് കൈകാര്യം ചെയ്യും.`,
      type: "general",
      link: "/settings",
    });
    await audit(b44, user.email, "handover", "CashHandover", handover.id, next.full_name);
    return handover;
  });

export const setMemberRole = createServerFn({ method: "POST" })
  .middleware([requireUser])
  .validator(
    z.object({
      member_id: z.string().min(1),
      fund_role: z.enum(["super_admin", "member"]),
    })
  )
  .handler(async ({ context, data }) => {
    const b44 = context.getBase44().asServiceRole;
    const user = context.user;
    const me = await memberFor(b44, user);
    if (!isAdmin(user, me)) throw deny("Only an admin can change member roles.");

    const target = await b44.entities.Member.get(data.member_id);
    if (!target) throw Object.assign(new Error("Member not found."), { status: 404 });
    if (target.status !== "active") throw Object.assign(new Error("Only active members can be made admin."), { status: 400 });
    if (target.id === me?.id || target.user_email === user.email) {
      throw Object.assign(new Error("You cannot change your own role."), { status: 400 });
    }
    if (target.fund_role === data.fund_role) return target;

    if (data.fund_role === "member" && target.fund_role === "super_admin") {
      const admins = asArray(await b44.entities.Member.filter({ fund_role: "super_admin", status: "active" }));
      if (admins.length <= 1) throw Object.assign(new Error("The last admin cannot be demoted."), { status: 400 });
    }

    const updated = await b44.entities.Member.update(target.id, { fund_role: data.fund_role });
    await audit(b44, user.email, "role_changed", "Member", target.id, `${target.full_name} → ${data.fund_role}`);
    await notifyAll(b44, [target], {
      title: data.fund_role === "super_admin" ? "നിങ്ങൾ ഇനി അഡ്മിൻ" : "അഡ്മിൻ പദവി മാറ്റി",
      body:
        data.fund_role === "super_admin"
          ? "ഗ്രൂപ്പ് അഡ്മിൻ നിങ്ങളെ അഡ്മിൻ ആക്കി."
          : "ഗ്രൂപ്പ് അഡ്മിൻ നിങ്ങളുടെ അഡ്മിൻ പദവി ഒഴിവാക്കി.",
      type: "general",
      link: "/members",
    });
    return updated;
  });

/* ── settings ────────────────────────────────────────────────────────── */

export const saveFundSettings = createServerFn({ method: "POST" })
  .middleware([requireUser])
  .validator(
    z.object({
      weekly_amount: z.number().positive(),
      week_start_day: z.number().int().min(0).max(6),
      late_interest_per_week: z.number().min(0),
      late_interest_grace_weeks: z.number().int().min(0).max(52),
      loan_interest_week_percent: z.number().min(0).max(100),
      loan_interest_month_percent: z.number().min(0).max(100),
      loan_max_pool_percent: z.number().min(1).max(100),
      loan_max_days: z.number().int().min(1).max(3650),
      emergency_requires_all: z.boolean(),
    })
  )
  .handler(async ({ context, data }) => {
    const b44 = context.getBase44().asServiceRole;
    const user = context.user;
    const me = await memberFor(b44, user);
    if (!isAdmin(user, me)) throw deny("Only the super admin can change fund settings.");

    const settings = await ensureSettings(b44);
    const updated = await b44.entities.FundSettings.update(settings.id, data);
    await audit(b44, user.email, "settings_updated", "FundSettings", settings.id, JSON.stringify(data));
    return updated;
  });

/* ── reminders ───────────────────────────────────────────────────────── */

export const sendContributionReminders = createServerFn({ method: "POST" })
  .middleware([requireUser])
  .validator(z.object({ week_start: z.string() }))
  .handler(async ({ context, data }) => {
    const b44 = context.getBase44().asServiceRole;
    const me = await memberFor(b44, context.user);
    if (!isHandler(context.user, me)) throw deny("Only the cash handler or super admin can send reminders.");

    const rows = asArray(await b44.entities.Contribution.filter({ week_start: data.week_start }));
    const pending = rows.filter((r) => r.status !== "paid");
    if (pending.length) {
      await b44.entities.Notification.bulkCreate(
        pending.map((r) => withEnglish({
          user_email: r.member_email,
          member_name: r.member_name,
          title: "ആഴ്ച സംഭാവന ബാക്കി",
          body: `${r.week_start} ലെ ₹${r.amount_due} സംഭാവന ഇതുവരെ അടച്ചിട്ടില്ല.`,
          type: "contribution_reminder",
          link: "/contributions",
          read: false,
        }))
      );
    }
    return { sent: pending.length };
  });