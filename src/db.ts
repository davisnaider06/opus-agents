import pg from "pg";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";

export type Db = pg.Pool;
export type Tx = pg.PoolClient;

export function createPool(connectionString: string): Db {
  return new pg.Pool({ connectionString, max: 10 });
}

export async function withTx<T>(db: Db, fn: (tx: Tx) => Promise<T>): Promise<T> {
  const client = await db.connect();
  try {
    await client.query("BEGIN");
    const result = await fn(client);
    await client.query("COMMIT");
    return result;
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
}

// Roda a partir da raiz do repositorio (npm run ..., Render), tanto em src/ quanto em dist/.
const migrationsDir = path.resolve(process.cwd(), "migrations");

/** Aplica, em ordem, os arquivos .sql de migrations/ que ainda nao rodaram. */
export async function migrate(db: Db, dir = migrationsDir): Promise<string[]> {
  await db.query(
    "CREATE TABLE IF NOT EXISTS schema_migration (name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())",
  );
  const files = (await readdir(dir)).filter((f) => f.endsWith(".sql")).sort();
  const applied: string[] = [];
  for (const file of files) {
    const done = await db.query("SELECT 1 FROM schema_migration WHERE name = $1", [file]);
    if (done.rowCount) continue;
    const sql = await readFile(path.join(dir, file), "utf8");
    await withTx(db, async (tx) => {
      await tx.query(sql);
      await tx.query("INSERT INTO schema_migration (name) VALUES ($1)", [file]);
    });
    applied.push(file);
  }
  return applied;
}
