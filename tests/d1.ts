// A stand-in for Cloudflare D1 in tests, built on Node's own SQLite. It runs
// the real migrations, so tests exercise the same SQL as production.
//
// It copies the parts of D1 that Wallspace uses: prepare().bind(), first(),
// all(), run() and batch(). Where the two differ, it behaves like D1:
// first() gives null for no row, a batch is one transaction, and binding
// `undefined` is an error. Only ever test `meta.changes > 0`, never an exact
// number (SQLite and D1 may count cascaded deletes differently).
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

type Value = string | number | bigint | null | Uint8Array;
interface Result { results: Record<string, unknown>[]; success: true; meta: { changes: number } }

const WRITES = /^\s*(insert|update|delete|replace)\b/i;

class Statement {
  constructor(private db: DatabaseSync, private sql: string, private params: Value[] = []) {}

  bind(...values: unknown[]): Statement {
    if (values.length > 100) throw new Error('D1 allows at most 100 bound values in one statement.');
    const params = values.map((v, i) => {
      if (v === undefined) throw new Error(`D1_TYPE_ERROR: value ${i + 1} is undefined in: ${this.sql}`);
      return typeof v === 'boolean' ? (v ? 1 : 0) : (v as Value);
    });
    return new Statement(this.db, this.sql, params);
  }

  /** Runs the statement now. Used by the async methods and by batch(). */
  exec(): Result {
    if (/^\s*(begin|commit|rollback|savepoint)\b/i.test(this.sql)) throw new Error('D1 does not allow transaction statements; use db.batch().');
    const rows = this.db.prepare(this.sql).all(...this.params).map((r) => ({ ...r }));
    const changes = WRITES.test(this.sql) ? Number((this.db.prepare('SELECT changes() AS n').get() as { n: number }).n) : 0;
    return { results: rows, success: true, meta: { changes } };
  }

  async first<T = Record<string, unknown>>(column?: string): Promise<T | null> {
    await tick();
    const row = this.exec().results[0];
    if (!row) return null;
    return (column ? row[column] : row) as T;
  }

  async all<T = Record<string, unknown>>(): Promise<{ results: T[]; success: true; meta: { changes: number } }> {
    await tick();
    return this.exec() as { results: T[]; success: true; meta: { changes: number } };
  }

  async run(): Promise<Result> {
    await tick();
    return this.exec();
  }
}

// Each call gives way once, like a real network round trip, so code that
// runs two queries "at the same time" really does interleave them.
const tick = () => new Promise<void>((resolve) => setImmediate(resolve));

export class FakeD1 {
  readonly sqlite = new DatabaseSync(':memory:');

  constructor(migrationsDir = 'migrations') {
    this.sqlite.exec('PRAGMA foreign_keys = ON');
    for (const file of fs.readdirSync(migrationsDir).filter((f) => f.endsWith('.sql')).sort()) {
      this.sqlite.exec(fs.readFileSync(path.join(migrationsDir, file), 'utf8'));
    }
  }

  prepare(sql: string): Statement {
    return new Statement(this.sqlite, sql);
  }

  async batch(statements: Statement[]): Promise<Result[]> {
    await tick();
    this.sqlite.exec('BEGIN IMMEDIATE');
    try {
      const out = statements.map((s) => s.exec());
      this.sqlite.exec('COMMIT');
      return out;
    } catch (error) {
      this.sqlite.exec('ROLLBACK');
      throw error;
    }
  }

  /** For tests: the query plan SQLite would use. */
  plan(sql: string, ...params: Value[]): string {
    return this.sqlite.prepare(`EXPLAIN QUERY PLAN ${sql}`).all(...params).map((r) => String((r as { detail: string }).detail)).join('\n');
  }
}

/** A fresh database with every migration applied. */
export const freshDb = () => new FakeD1() as unknown as D1Database & FakeD1;
