import { neon, type NeonQueryFunction } from '@neondatabase/serverless';

/** One HTTP request per query. Null when there is no database, which puts the office in demo mode. */
export function database(): NeonQueryFunction<false, false> | null {
  // Vercel's Neon integration may set either name.
  const url = process.env.DATABASE_URL || process.env.POSTGRES_URL;
  return url ? neon(url) : null;
}
