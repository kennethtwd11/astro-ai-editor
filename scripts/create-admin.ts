import { randomUUID } from 'node:crypto';
import db from '../src/lib/server/db';
import { hashPassword } from '../src/lib/server/auth';

const email = process.env.INITIAL_ADMIN_EMAIL?.trim().toLowerCase();
const password = process.env.INITIAL_ADMIN_PASSWORD;
if (!email || !password) {
  console.error('Set INITIAL_ADMIN_EMAIL and INITIAL_ADMIN_PASSWORD in the server environment first.');
  process.exit(1);
}
if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
  console.error('INITIAL_ADMIN_EMAIL is not a valid email address.');
  process.exit(1);
}
if (password.length < 12) {
  console.error('INITIAL_ADMIN_PASSWORD must be at least 12 characters.');
  process.exit(1);
}
const exists = db.prepare('SELECT id FROM users WHERE email = ?').get(email);
if (exists) {
  console.error('A user with this email already exists. No changes were made.');
  process.exit(1);
}
const now = Math.floor(Date.now() / 1000);
const passwordHash = await hashPassword(password);
db.prepare('INSERT INTO users (id, email, password_hash, role, created_at, updated_at) VALUES (?, ?, ?, 'admin', ?, ?)')
  .run(randomUUID(), email, passwordHash, now, now);
console.log(`Created initial customer account for ${email}.`);
