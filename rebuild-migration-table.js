const { Client } = require('pg');
const { utcPostgresConfig } = require('./src/lib/db/utc-postgres.cjs');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

function computeFileHash(filePath) {
  const content = fs.readFileSync(filePath, 'utf8');
  const normalized = content
    .replace(/\r\n/g, '\n')
    .replace(/\s+/g, ' ')
    .trim();
  return crypto.createHash('sha256').update(normalized).digest('hex');
}

async function rebuildMigrations(connectionString, label) {
  if (!connectionString) {
    console.log(`\nSkipping ${label}: connection string env var is not set.`);
    return;
  }
  const client = new Client({
    ...utcPostgresConfig(connectionString),
    ssl: connectionString.includes('railway') ? { rejectUnauthorized: false } : undefined
  });

  try {
    await client.connect();
    console.log(`\n=== ${label} ===`);

    // Get current migration files sorted by name
    const migrationDir = path.join(__dirname, 'drizzle');
    const migrationFiles = fs.readdirSync(migrationDir)
      .filter(f => f.endsWith('.sql') && !f.includes('rls_comprehensive') && !f.includes('triggers'))
      .sort();

    console.log(`Found ${migrationFiles.length} migration files`);

    // Compute hashes in order
    const migrations = [];
    for (const file of migrationFiles) {
      const filePath = path.join(migrationDir, file);
      const hash = computeFileHash(filePath);
      migrations.push({ file, hash });
      console.log(`  ${file}: ${hash}`);
    }

    // Delete existing rows and insert new ones
    await client.query('BEGIN');

    // Delete all rows
    const deleteResult = await client.query('DELETE FROM drizzle.__drizzle_migrations');
    console.log(`Deleted ${deleteResult.rowCount} rows`);

    // Insert new rows with sequential IDs
    const now = Date.now();
    for (let i = 0; i < migrations.length; i++) {
      const mig = migrations[i];
      await client.query(
        'INSERT INTO drizzle.__drizzle_migrations (id, hash, created_at) VALUES ($1, $2, $3)',
        [i + 1, mig.hash, now + i]
      );
    }

    await client.query('COMMIT');
    console.log(`Inserted ${migrations.length} rows`);
    console.log('✅ Migration table rebuilt successfully.');

  } catch (error) {
    console.error(`Error:`, error.message);
    try {
      await client.query('ROLLBACK');
    } catch {}
    throw error;
  } finally {
    await client.end();
  }
}

async function main() {
  if (!process.env.DATABASE_URL && !process.env.DATABASE_URL_ADMIN) {
    console.error('Set DATABASE_URL (local) and/or DATABASE_URL_ADMIN (remote) first.');
    process.exit(1);
  }
  // Every migration file present on disk is recorded as applied, so a migration
  // that has not actually run would be skipped by every later `db:migrate`.
  if (!process.argv.slice(2).includes('--i-know')) {
    console.error('Refusing to run: this rewrites drizzle.__drizzle_migrations and marks every');
    console.error('migration file on disk as applied. Re-run with --i-know only after confirming');
    console.error('that `npm run db:migrate` has applied all of them to every target database.');
    process.exit(1);
  }
  console.log('Rebuilding drizzle.__drizzle_migrations table');
  console.log('This will DELETE and REINSERT all migration records.');
  console.log('Make sure all migrations have been applied successfully.');

  // Rebuild local
  await rebuildMigrations(
    process.env.DATABASE_URL,
    'Local Database (DATABASE_URL)'
  );

  // Rebuild remote
  await rebuildMigrations(
    process.env.DATABASE_URL_ADMIN,
    'Remote Database (DATABASE_URL_ADMIN)'
  );

  console.log('\nFinished. Targets without a connection string were skipped (see above).');
  console.log('\nNext steps:');
  console.log('1. Run: npm run db:migrate to verify migrations are recognized');
  console.log('2. Start dev server to verify application works');
}

main().catch(console.error);
