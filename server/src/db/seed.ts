import { db, schema } from './index.js';
import { eq } from 'drizzle-orm';
import bcrypt from 'bcryptjs';
import { env } from '../utils/env.js';
import { randomUUID } from 'crypto';

async function seed() {
  console.log('🌱 Starting database seed...');

  // Create demo match
  const existingMatch = await db.select().from(schema.matches).where(eq(schema.matches.id, 'demo')).limit(1);
  if (existingMatch.length === 0) {
    await db.insert(schema.matches).values({
      id: 'demo',
      name: 'Demo Match',
      status: 'live',
    });
    console.log('✅ Created demo match');
  } else {
    console.log('ℹ️ Demo match already exists');
  }

  // Create seed admin
  const existingAdmin = await db.select().from(schema.users).where(eq(schema.users.email, 'admin@krikbuzz.dev')).limit(1);
  if (existingAdmin.length === 0) {
    const passwordHash = await bcrypt.hash(env.SEED_ADMIN_PASSWORD, 12);
    await db.insert(schema.users).values({
      id: randomUUID(),
      email: 'admin@krikbuzz.dev',
      passwordHash,
      name: 'Admin',
      role: 'admin',
    });
    console.log('✅ Created seed admin (admin@krikbuzz.dev)');
  } else {
    console.log('ℹ️ Seed admin already exists');
  }

  console.log('✅ Seed complete');
  process.exit(0);
}

seed().catch((err) => {
  console.error('❌ Seed failed:', err);
  process.exit(1);
});