import dotenv from 'dotenv';
import pg from 'pg';
import { utcPostgresConfig } from '../src/lib/db/utc-postgres.cjs';
import bcrypt from 'bcryptjs';

// Load .env.local first, then .env as fallback
dotenv.config({ path: '.env.local' });
dotenv.config();

const { Pool } = pg;

const MIN_PASSWORD_LENGTH = 12;

function readRequiredEnv(name: string): string {
  const value = process.env[name];
  if (!value) {
    console.error(`Error: ${name} must be set.`);
    process.exit(1);
  }
  return value;
}

async function createSuperAdmin() {
  const databaseUrl = process.env.DATABASE_PRIVILEGED_URL || readRequiredEnv('DATABASE_URL');
  const email = readRequiredEnv('SUPER_ADMIN_EMAIL').trim().toLowerCase();
  const password = readRequiredEnv('SUPER_ADMIN_PASSWORD');
  const fullName = process.env.SUPER_ADMIN_NAME || 'Super Admin';

  if (password.length < MIN_PASSWORD_LENGTH) {
    console.error(`Error: SUPER_ADMIN_PASSWORD must be at least ${MIN_PASSWORD_LENGTH} characters.`);
    process.exit(1);
  }

  const pool = new Pool(utcPostgresConfig(databaseUrl));
  console.log('Creating super admin...');

  try {
    const passwordHash = await bcrypt.hash(password, 10);

    const result = await pool.query(`
      INSERT INTO super_admins (email, password_hash, full_name, is_active)
      VALUES ($1, $2, $3, true)
      ON CONFLICT (email) DO NOTHING
      RETURNING id
    `, [email, passwordHash, fullName]);

    if (result.rowCount && result.rowCount > 0) {
      console.log(`Super admin created: ${email}`);
    } else {
      console.log('Super admin already exists, skipping.');
    }
  } finally {
    await pool.end();
  }
}

createSuperAdmin().catch(e => {
  console.error('Error:', e);
  process.exit(1);
});
