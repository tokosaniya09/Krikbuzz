import { drizzle } from 'drizzle-orm/node-postgres';
import pg from 'pg';
import * as schema from './schema';
import { env } from '../utils/env';

const { Pool } = pg;

let pool: pg.Pool | null = null;
let dbInstance: ReturnType<typeof drizzle> | null = null;

export function getDb() {
  if (!dbInstance) {
    if (!pool) {
      pool = new Pool({
        connectionString: env.DATABASE_URL,
      });
    }
    dbInstance = drizzle(pool, { schema });
  }
  return dbInstance;
}

export const db = getDb();
export { schema };