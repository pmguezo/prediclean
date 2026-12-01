// Tester account management (server-side only; there is no sign-up anywhere).
//
//   node --env-file=.env scripts/tester.ts provision       create once, or reuse if it exists
//   node --env-file=.env scripts/tester.ts reset-password  new random password, all sessions revoked
//   node --env-file=.env scripts/tester.ts reset-password --stdin   read the new password from stdin
//   node --env-file=.env scripts/tester.ts status
//
// The identifier comes from TESTER_EMAIL in the private .env (never from shell arguments).
// A generated password is written to $DATA_DIR/secrets/tester-credentials.txt (mode 600)
// and never printed to the terminal or logs.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { hashPassword } from 'better-auth/crypto';
import { dataDir, openDb, setDb } from '../src/lib/server/db/index.ts';
import { ensureRealWorkspace } from '../src/lib/server/workspace.ts';

const cmd = process.argv[2];
const email = (process.env.TESTER_EMAIL ?? '').trim().toLowerCase();
const name = (process.env.TESTER_NAME ?? 'Testeur').trim();

function fail(msg: string): never {
	console.error(msg);
	process.exit(1);
}

function maskEmail(e: string) {
	const [u, d] = e.split('@');
	return `${u.slice(0, 2)}***@${d ?? ''}`;
}

function generatePassword(): string {
	// 4 groups of 5 unambiguous characters ≈ 100 bits
	const alphabet = 'abcdefghjkmnpqrstuvwxyzABCDEFGHJKMNPQRSTUVWXYZ23456789';
	const groups: string[] = [];
	for (let g = 0; g < 4; g++) {
		let s = '';
		for (let i = 0; i < 5; i++) s += alphabet[crypto.randomInt(alphabet.length)];
		groups.push(s);
	}
	return groups.join('-');
}

function writeCredentialFile(password: string, action: string) {
	const dir = path.join(dataDir(), 'secrets');
	fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
	const file = path.join(dir, 'tester-credentials.txt');
	const body = `# Prediclean — identifiants du testeur (${action} le ${new Date().toISOString()})\n# Fichier privé : ne pas copier dans Git, un ticket ou une capture.\nidentifiant=${email}\nmot_de_passe=${password}\n`;
	fs.writeFileSync(file, body, { mode: 0o600 });
	fs.chmodSync(file, 0o600);
	return file;
}

async function readStdin(): Promise<string> {
	const chunks: Buffer[] = [];
	for await (const c of process.stdin) chunks.push(c as Buffer);
	return Buffer.concat(chunks).toString('utf8').trim();
}

async function main() {
	if (!['provision', 'reset-password', 'status'].includes(cmd)) fail('Commande : provision | reset-password [--stdin] | status');
	if (!email || !email.includes('@')) fail('TESTER_EMAIL manquant dans le fichier .env privé.');
	const db = openDb();
	setDb(db);
	const user = db.prepare(`SELECT id, name FROM "user" WHERE email = ?`).get(email) as { id: string; name: string } | undefined;

	if (cmd === 'status') {
		const sessions = user ? (db.prepare(`SELECT count(*) n FROM session WHERE userId = ? AND expiresAt > ?`).get(user.id, new Date().toISOString()) as { n: number }).n : 0;
		const users = (db.prepare(`SELECT count(*) n FROM "user"`).get() as { n: number }).n;
		console.log(`compte testeur ${maskEmail(email)} : ${user ? 'présent' : 'absent'} ; sessions actives : ${sessions} ; comptes au total : ${users}`);
		return;
	}

	if (cmd === 'provision') {
		if (user) {
			ensureRealWorkspace(user.id, user.name);
			console.log(`Compte ${maskEmail(email)} déjà présent : réutilisé, mot de passe et données inchangés.`);
			return;
		}
		const others = (db.prepare(`SELECT count(*) n FROM "user"`).get() as { n: number }).n;
		if (others > 0) fail('Un autre compte existe déjà : provisionnement refusé (un seul testeur prévu).');
		const password = generatePassword();
		const hash = await hashPassword(password);
		const id = crypto.randomUUID();
		const now = new Date().toISOString();
		db.transaction(() => {
			db.prepare(`INSERT INTO "user" (id, name, email, emailVerified, createdAt, updatedAt) VALUES (?, ?, ?, 1, ?, ?)`).run(id, name, email, now, now);
			db.prepare(
				`INSERT INTO account (id, accountId, providerId, userId, password, createdAt, updatedAt) VALUES (?, ?, 'credential', ?, ?, ?, ?)`
			).run(crypto.randomUUID(), id, id, hash, now, now);
		})();
		ensureRealWorkspace(id, name);
		const file = writeCredentialFile(password, 'créé');
		console.log(`Compte ${maskEmail(email)} créé. Mot de passe initial enregistré dans ${file} (lecture réservée au propriétaire).`);
		return;
	}

	if (cmd === 'reset-password') {
		if (!user) fail('Compte testeur absent : lancez d’abord « provision ».');
		let password: string;
		if (process.argv.includes('--stdin')) {
			password = await readStdin();
			if (password.length < 12) fail('Mot de passe trop court (12 caractères minimum).');
		} else {
			password = generatePassword();
		}
		const hash = await hashPassword(password);
		db.transaction(() => {
			const r = db.prepare(`UPDATE account SET password = ?, updatedAt = ? WHERE userId = ? AND providerId = 'credential'`).run(hash, new Date().toISOString(), user.id);
			if (r.changes === 0) {
				const now = new Date().toISOString();
				db.prepare(`INSERT INTO account (id, accountId, providerId, userId, password, createdAt, updatedAt) VALUES (?, ?, 'credential', ?, ?, ?, ?)`).run(
					crypto.randomUUID(), user.id, user.id, hash, now, now
				);
			}
			db.prepare(`DELETE FROM session WHERE userId = ?`).run(user.id);
		})();
		if (process.argv.includes('--stdin')) {
			console.log('Mot de passe mis à jour ; toutes les sessions ont été fermées.');
		} else {
			const file = writeCredentialFile(password, 'réinitialisé');
			console.log(`Mot de passe réinitialisé ; sessions fermées. Nouveau mot de passe dans ${file}.`);
		}
	}
}

main().catch((e) => fail((e as Error).message));
