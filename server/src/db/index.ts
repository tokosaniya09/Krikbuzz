import { drizzle } from 'drizzle-orm/libsql';
import { createClient } from '@libsql/client';
import * as schema from './schema';
import { env } from '../utils/env';

let dbInstance: ReturnType<typeof drizzle> | null = null;

export function getDb() {
  if (!dbInstance) {
    const client = createClient({
      url: env.DATABASE_URL,
    });
    dbInstance = drizzle(client, { schema });
  }
  return dbInstance;
}

export const db = getDb();
export { schema };