import { all, getDb, one, run, tx } from './db/index.ts';
import { DEFAULT_TEMPLATES } from './templates.ts';

export interface Business {
	id: number;
	name: string;
	is_demo: number;
	role: 'owner' | 'planner' | 'employee' | 'subcontractor';
	worker_id: number | null;
}

/** Create the real workspace of a user (idempotent). Used by provisioning only. */
export function ensureRealWorkspace(userId: string, displayName: string): number {
	const existing = one<{ business_id: number }>(
		`SELECT m.business_id FROM membership m JOIN business b ON b.id = m.business_id WHERE m.user_id = ? AND b.is_demo = 0 ORDER BY b.id LIMIT 1`,
		userId
	);
	if (existing) return existing.business_id;
	return tx(() => {
		const b = run(`INSERT INTO business (name, is_demo) VALUES (?, 0)`, displayName || 'Mon activité').lastInsertRowid as number;
		run(`INSERT INTO membership (user_id, business_id, role) VALUES (?, ?, 'owner')`, userId, b);
		run(`INSERT INTO worker (business_id, name, user_id, is_owner) VALUES (?, ?, ?, 1)`, b, displayName || 'Moi', userId);
		run(`INSERT INTO settings (business_id) VALUES (?)`, b);
		seedTemplates(b);
		return b;
	});
}

export function seedTemplates(businessId: number) {
	for (const t of DEFAULT_TEMPLATES) {
		run(`INSERT INTO email_template (business_id, name, subject, body) VALUES (?, ?, ?, ?)`, businessId, t.name, t.subject, t.body);
	}
}

export function userBusinesses(userId: string): Business[] {
	return all<Business>(
		`SELECT b.id, b.name, b.is_demo, m.role, m.worker_id FROM membership m JOIN business b ON b.id = m.business_id WHERE m.user_id = ? AND m.revoked_at IS NULL ORDER BY b.is_demo, b.id`,
		userId
	);
}

export function canAccess(userId: string, businessId: number): boolean {
	return !!one(`SELECT 1 FROM membership WHERE user_id = ? AND business_id = ?`, userId, businessId);
}

export function ownerWorker(businessId: number): { id: number; name: string } {
	const w = one<{ id: number; name: string }>(`SELECT id, name FROM worker WHERE business_id = ? AND is_owner = 1 ORDER BY id LIMIT 1`, businessId);
	if (w) return w;
	const id = run(`INSERT INTO worker (business_id, name, is_owner) VALUES (?, 'Moi', 1)`, businessId).lastInsertRowid as number;
	return { id, name: 'Moi' };
}

export function deleteBusiness(businessId: number) {
	getDb().prepare(`DELETE FROM business WHERE id = ?`).run(businessId);
}
