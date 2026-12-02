import dotenv from 'dotenv';

// Load .env.local first, then .env as fallback
dotenv.config({ path: '.env.local' });
dotenv.config();

async function main() {
  if (!process.env.DATABASE_URL) {
    console.error('Error: DATABASE_URL must be set.');
    process.exit(1);
  }

  // Imported after dotenv so the shared pool sees DATABASE_URL.
  const { db, closeAllPools } = await import('../src/lib/db');
  const { seedSystemVehicleDefaults } = await import('../src/lib/setup/system-defaults');

  console.log('Seeding global vehicle types and inspection templates...');

  try {
    const { seeded } = await seedSystemVehicleDefaults(db);
    console.log(seeded ? 'System defaults seeded.' : 'System defaults already exist, skipping.');
  } finally {
    await closeAllPools();
  }
}

main().catch(e => {
  console.error('Error:', e);
  process.exit(1);
});
