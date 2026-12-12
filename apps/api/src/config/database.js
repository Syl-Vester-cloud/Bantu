import { PrismaClient } from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';
import { env } from './env.js';

const globalForPrisma = globalThis;

const adapter = new PrismaPg({
  connectionString: env.DATABASE_URL
});

export const prisma =
  globalForPrisma.__bebantuPrisma ??
  new PrismaClient({
    adapter,
    log: env.NODE_ENV === 'development'
      ? ['warn', 'error']
      : ['error']
  });

if (env.NODE_ENV !== 'production') {
  globalForPrisma.__bebantuPrisma = prisma;
}