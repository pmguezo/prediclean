import Database from 'better-sqlite3';
import fs from 'node:fs';
import path from 'node:path';
import { migrations } from './migrations.ts';

export type DB = Database.Database;

let instance: DB | null = null;

export function dataDir(): string {
	return path.resolve(process.env.DATA_DIR ?? './data');
}

export function dbPath(): string {
	return process.env.DATABASE_PATH ? path.resolve(process.env.DATABASE_PATH) : path.join(dataDir(), 'prediclean.db');
}

export function openDb(file = dbPath(), opts: { migrate?: boolean; backupBeforeMigrate?: boolean } = {}): DB {
	fs.mkdirSync(path.dirname(file), { recursive: true });
	const db = new Database(file);
	db.pragma('journal_mode = WAL');
	db.pragma('foreign_keys = ON');
	db.pragma('busy_timeout = 5000');
	db.pragma('synchronous = NORMAL');
	if (opts.migrate !== false) migrate(db, file, opts.backupBeforeMigrate !== false);
	return db;
}

export function getDb(): DB {
	if (!instance) instance = openDb();
	return instance;
}

/** For tests: swap the process-wide instance. */
export function setDb(db: DB | null) {
	instance = db;
}

export function pendingMigrations(db: DB) {
	db.exec(`CREATE TABLE IF NOT EXISTS schema_migrations (id INTEGER PRIMARY KEY, name TEXT NOT NULL, applied_at TEXT NOT NULL DEFAULT (datetime('now')))`);
	const done = new Set((db.prepare('SELECT id FROM schema_migrations').all() as { id: number }[]).map((r) => r.id));
	return migrations.filter((m) => !done.has(m.id));
}

export function migrate(db: DB, file?: string, backup = true) {
	const pending = pendingMigrations(db);
	if (pending.length === 0) return [];
	// Back up before a migration that can affect existing data.
	const hasData = (db.prepare(`SELECT count(*) n FROM sqlite_master WHERE type='table' AND name='business'`).get() as { n: number }).n > 0;
	if (backup && hasData && file && file !== ':memory:') {
		const dir = path.join(path.dirname(file), 'backups');
		fs.mkdirSync(dir, { recursive: true });
		const target = path.join(dir, `pre-migration-${pending[0].id}-${new Date().toISOString().replace(/[:.]/g, '-')}.db`);
		db.exec(`VACUUM INTO '${target.replace(/'/g, "''")}'`);
	}
	const insert = db.prepare('INSERT INTO schema_migrations (id, name) VALUES (?, ?)');
	for (const m of pending) {
		db.transaction(() => {
			db.exec(m.sql);
			insert.run(m.id, m.name);
		})();
	}
	return pending.map((m) => m.id);
}

/** Small helpers */
export function all<T>(sql: string, ...params: unknown[]): T[] {
	return getDb().prepare(sql).all(...params) as T[];
}
export function one<T>(sql: string, ...params: unknown[]): T | undefined {
	return getDb().prepare(sql).get(...params) as T | undefined;
}
export function run(sql: string, ...params: unknown[]) {
	return getDb().prepare(sql).run(...params);
}
export function tx<T>(fn: () => T): T {
	return getDb().transaction(fn)();
}
