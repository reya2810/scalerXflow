import { PrismaClient } from '@prisma/client';

const globalForPrisma = globalThis;

export const prisma =
  globalForPrisma.__groceryPrisma ??
  new PrismaClient({
    log: process.env.NODE_ENV === 'development' ? ['warn', 'error'] : ['error'],
  });

if (process.env.NODE_ENV !== 'production') {
  globalForPrisma.__groceryPrisma = prisma;
}

export async function testDatabaseConnection() {
  const result = await prisma.$queryRaw`SELECT current_database() AS db, current_user AS db_user, NOW() AS server_time`;
  return Array.isArray(result) ? result[0] : result;
}
