// Lakebase Postgres on Neon. The app runs as a long-lived Node server, so it uses node-postgres (`pg`)
// with one shared pool over the pooled connection string (DATABASE_URL, the `-pooler` host).
import pg from "pg";
import { requireEnv } from "@/lib/env.server";

let pool;

export function getPool() {
  if (!pool) {
    pool = new pg.Pool({
      // Neon URLs say sslmode=require; verify-full keeps the same checks without pg's warning.
      connectionString: requireEnv("DATABASE_URL").replace("sslmode=require", "sslmode=verify-full"),
      max: 10,
      // Fail fast on an unreachable network instead of hanging ~20s per request.
      // 10s still leaves room for a scaled-to-zero compute to wake up.
      connectionTimeoutMillis: 10_000,
      // Drop idle sockets before NATs / Wi-Fi changes / compute suspend silently kill them.
      idleTimeoutMillis: 30_000,
      keepAlive: true,
    });
    // An idle connection dropping (e.g. compute scaled to zero) must not crash the server.
    pool.on("error", (error) => console.error("[pg] idle client error", error.message));
  }
  return pool;
}

const TRANSIENT_CONNECT_CODES = new Set([
  "ETIMEDOUT", "ECONNREFUSED", "ECONNRESET", "EHOSTUNREACH", "ENETUNREACH", "ENOTFOUND", "EAI_AGAIN", "EPIPE",
]);

function isTransientConnectError(error) {
  if (!error) return false;
  if (TRANSIENT_CONNECT_CODES.has(error.code)) return true;
  if (error.errors?.some?.((e) => TRANSIENT_CONNECT_CODES.has(e.code))) return true; // AggregateError (multi-IP)
  return /timeout exceeded when trying to connect|connection terminated|connection timeout/i.test(error.message || "");
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// Only the connect step is retried: nothing has been sent to the database yet, so a retry can never
// run a write twice. Errors raised by the query itself are passed straight through.
async function connectWithRetry(attempts = 3) {
  for (let attempt = 1; ; attempt++) {
    try {
      return await getPool().connect();
    } catch (error) {
      if (attempt >= attempts || !isTransientConnectError(error)) throw error;
      console.warn(`[pg] connect failed (${error.code || error.message}), retry ${attempt}/${attempts - 1}`);
      await sleep(500 * attempt);
    }
  }
}

export async function query(text, params) {
  const client = await connectWithRetry();
  let broken = false;
  try {
    return await client.query(text, params);
  } catch (error) {
    // A socket-level failure means this client is dead — don't hand it back to the pool.
    broken = isTransientConnectError(error);
    throw error;
  } finally {
    client.release(broken);
  }
}

export function databaseName() {
  return new URL(requireEnv("DATABASE_URL")).pathname.replace(/^\//, "") || "neondb";
}
