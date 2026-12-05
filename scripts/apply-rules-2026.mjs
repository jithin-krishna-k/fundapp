// One-off, idempotent: bring existing data in line with the 2026 rules document
// ("90s ക്ലബ്ബ് ഫണ്ട് draft.pdf"). Safe to run again — every step checks before it writes.
//   node scripts/apply-rules-2026.mjs
import fs from "node:fs";
import pg from "pg";

for (const f of [".env.local", ".env"]) if (fs.existsSync(f)) process.loadEnvFile(f);
const url = process.env.DATABASE_URL_UNPOOLED || process.env.DATABASE_URL;
const client = new pg.Client({ connectionString: url.replace("sslmode=require", "sslmode=verify-full") });
await client.connect();

const RULES = {
  late_interest_per_week: 25, //        4(d)
  late_interest_grace_weeks: 1, //      4(d)
  loan_interest_week_percent: 1, //     4(a)
  loan_interest_month_percent: 5, //    4(a)
  loan_max_pool_percent: 65, //         3(b)
  loan_max_days: 100, //                4(c)
  due_weekday: 0, //                    2(a) Sunday
  due_hour_ist: 21, //                  2(a) 9:00 PM
};

const NEW_RULES = [
  {
    code: "4(e)",
    number: 19,
    section: 4,
    text_ml:
      "ഒരു മാസത്തെ മുഴുവൻ പ്രതിവാര വിഹിതവും ആ മാസത്തിന്റെ ആദ്യ ആഴ്ച തന്നെ ഒരുമിച്ച് അടയ്ക്കുകയാണെങ്കിൽ പിഴ ഈടാക്കുന്നതല്ല. എന്നാൽ ആദ്യ ആഴ്ചയ്ക്ക് ശേഷമുള്ള ദിവസങ്ങളിലോ ആഴ്ചകളിലോ ആണ് തുക അടയ്ക്കുന്നതെങ്കിൽ, അതുവരെ പിന്നിട്ട ആഴ്ചകളിലെ കുടിശ്ശികയ്ക്ക് കൃത്യമായി പിഴ ഈടാക്കുന്നതാണ്.",
    text_en:
      "If a whole month's weekly contributions are paid together in the first week of that month, no fine is charged. If the amount is paid on later days or weeks, the fine is charged on the arrears of the weeks already passed.",
  },
  {
    code: "5(d)",
    number: 24,
    section: 5,
    text_ml:
      "ഏതെങ്കിലും അംഗം ഫണ്ട് ഇടയ്ക്ക് വെച്ച് നിർത്തി പിന്മാറുന്ന പക്ഷം, അതുവരെ അടച്ച തുക യാതൊരു കാരണവശാലും ഉടനെ തിരികെ നൽകുന്നതല്ല. ഓണത്തിന് ഫണ്ട് പിരിയുമ്പോൾ മാത്രമേ അയാൾ അടച്ച ആകെ തുകയോടൊപ്പം, ഫണ്ട് നിർത്തിയ തീയതി വരെ ഗ്രൂപ്പിന് ലഭിച്ച പലിശയുടെയും പിഴയുടെയും അർഹമായ വിഹിതം കൂടി ചേർത്ത് നൽകുകയുള്ളൂ.",
    text_en:
      "If a member stops and leaves the fund midway, the amount paid so far is not returned immediately for any reason. Only when the fund is settled at Onam are they paid their total paid amount, together with their rightful share of the interest and fines the group received up to the date they left.",
  },
];
// Document order: 4(e) slots in after 4(d) (number 18), so 4(f) and 5(a)–5(c) move down one.
const RENUMBER = { "4(f)": 20, "5(a)": 21, "5(b)": 22, "5(c)": 23 };

const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const sundayIn = (weekStart) => {
  const [y, m, d] = weekStart.split("-").map(Number);
  const start = new Date(y, m - 1, d);
  start.setDate(start.getDate() + ((7 - start.getDay()) % 7));
  return iso(start);
};

try {
  await client.query("BEGIN");

  // 1. Fund settings → rule values; drop the old flat/weekly interest keys.
  const s = await client.query(
    `UPDATE app_records SET data = (data - 'borrowing_interest_mode' - 'borrowing_interest_percent') || $1::jsonb, updated_date = now()
      WHERE entity = 'FundSettings' RETURNING id`,
    [JSON.stringify(RULES)],
  );
  console.log(`settings updated: ${s.rowCount}`);

  // 2. Contribution due dates → the Sunday inside each week (2(a)).
  const rows = await client.query(`SELECT id, data->>'week_start' ws, data->>'due_date' due FROM app_records WHERE entity = 'Contribution'`);
  let moved = 0;
  for (const r of rows.rows) {
    const due = sundayIn(r.ws);
    if (due !== r.due) {
      await client.query(`UPDATE app_records SET data = data || jsonb_build_object('due_date', $2::text), updated_date = now() WHERE id = $1`, [r.id, due]);
      moved++;
    }
  }
  console.log(`contribution due dates moved: ${moved} of ${rows.rowCount}`);

  // 3. Open loans → freeze the 4(a) rates on them; drop the old keys.
  const w = await client.query(
    `UPDATE app_records SET data = (data - 'interest_mode' - 'interest_percent') || $1::jsonb, updated_date = now()
      WHERE entity = 'Withdrawal' AND NOT (data ? 'interest_week_percent') AND data->>'status' IN ('submitted','under_review','approved','disbursed')
      RETURNING id`,
    [JSON.stringify({ interest_week_percent: RULES.loan_interest_week_percent, interest_month_percent: RULES.loan_interest_month_percent })],
  );
  console.log(`loans given rule rates: ${w.rowCount}`);

  // 4. Rules. The original import labelled the handler rule (really 4(f), "changed every 3 months")
  // as 4(e) and skipped the real 4(e). Fix the label by its text, renumber, then add what's missing.
  const fixed = await client.query(
    `UPDATE app_records SET data = data || '{"code":"4(f)"}'::jsonb, updated_date = now()
      WHERE entity = 'FundRule' AND data->>'code' = '4(e)' AND data->>'text_en' ILIKE '%every 3 months%' RETURNING id`,
  );
  if (fixed.rowCount) console.log("relabelled handler rule 4(e) → 4(f)");
  for (const [code, number] of Object.entries(RENUMBER)) {
    await client.query(
      `UPDATE app_records SET data = data || jsonb_build_object('number', $2::int, 'position', $2::int), updated_date = now()
        WHERE entity = 'FundRule' AND data->>'code' = $1 AND (data->>'number')::int <> $2`,
      [code, number],
    );
  }
  for (const rule of NEW_RULES) {
    const exists = await client.query(`SELECT 1 FROM app_records WHERE entity = 'FundRule' AND data->>'code' = $1`, [rule.code]);
    if (exists.rowCount) continue;
    const id = (crypto.randomUUID() + "").replace(/-/g, "").slice(0, 24);
    await client.query(`INSERT INTO app_records (id, entity, data, created_by) VALUES ($1, 'FundRule', $2::jsonb, 'system')`, [
      id,
      JSON.stringify({ ...rule, position: rule.number, active: true, version: 1, source: "pdf-2026" }),
    ]);
    console.log(`rule added: ${rule.code}`);
  }

  await client.query(
    `INSERT INTO app_records (id, entity, data, created_by) VALUES ($1, 'AuditLog', $2::jsonb, 'system')`,
    [
      (crypto.randomUUID() + "").replace(/-/g, "").slice(0, 24),
      JSON.stringify({ actor: "system (apply-rules-2026)", action: "rules_applied", entity: "FundSettings", details: "Settings, due dates, loan rates and rules 4(e)/5(d) aligned with the 2026 rules document" }),
    ],
  );
  await client.query("COMMIT");

  const check = await client.query(`SELECT data->>'code' code, (data->>'number')::int n FROM app_records WHERE entity = 'FundRule' AND (data->>'active')::boolean ORDER BY 2`);
  console.log("rules now:", check.rows.map((r) => `${r.n}:${r.code}`).join(" "));
} catch (err) {
  await client.query("ROLLBACK");
  throw err;
} finally {
  await client.end();
}
