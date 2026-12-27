import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { requireEnv } from "../env";
import * as schema from "./schema";

export type Database = PgDatabase<PgQueryResultHKT, typeof schema>;

const cache = globalThis as typeof globalThis & { ndrDatabase?: Database };
let injected: Database | undefined;

export function setDbForTests(db?: Database) {
  injected = db;
}

export function getDb(): Database {
  if (injected) return injected;
  return cache.ndrDatabase ??= drizzle(postgres(requireEnv("DATABASE_URL"), {
    prepare: false,
    max: 5,
    idle_timeout: 20,
    connect_timeout: 10,
  }), { schema });
}
