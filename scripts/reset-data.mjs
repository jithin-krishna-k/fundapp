// Wipes all app data except fund rules (records, files, invites, prefs) and the test logins,
// and marks the developer account as admin. Dry run by default; --apply runs in one transaction.
import fs from "node:fs";
import pg from "pg";

for (const f of [".env.local", ".env"]) if (fs.existsSync(f)) process.loadEnvFile(f);
const url = process.env.DATABASE_URL_UNPOOLED || process.env.DATABASE_URL;
if (!url) throw new Error("DATABASE_URL is not set");
const apply = process.argv.includes("--apply");
const DEV = "jithinkrishna526@gmail.com";

const c = new pg.Client({ connectionString: url.replace("sslmode=require", "sslmode=verify-full") });
await c.connect();
try {
  for (const t of ["app_records", "app_files", "app_invites", "app_user_prefs"])
    console.log(t.padEnd(16), (await c.query(`SELECT count(*) FROM ${t}`)).rows[0].count);
  console.log((await c.query(`SELECT entity, count(*) FROM app_records GROUP BY 1 ORDER BY 1`)).rows);
  const users = (await c.query(`SELECT id, email, role FROM neon_auth."user" ORDER BY email`)).rows;
  console.log("logins:", users);
  if (!apply) { console.log("dry run — pass --apply"); process.exit(0); }
  await c.query("BEGIN");
  await c.query("DELETE FROM app_records WHERE entity <> 'FundRule'");
  await c.query("TRUNCATE app_files, app_invites, app_user_prefs");
  await c.query(`DELETE FROM neon_auth."user" WHERE lower(email) LIKE '%@example.com'`);
  await c.query(`UPDATE neon_auth."user" SET role = 'admin' WHERE lower(email) = $1`, [DEV]);
  await c.query("COMMIT");
  console.log("done");
} catch (e) { await c.query("ROLLBACK").catch(() => {}); throw e; } finally { await c.end(); }
