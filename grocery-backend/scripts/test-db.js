import 'dotenv/config';
import { prisma, testDatabaseConnection } from '../src/config/db.js';

async function main() {
  if (!process.env.DATABASE_URL || process.env.DATABASE_URL.includes('[PROJECT-REF]')) {
    console.error('ERROR: DATABASE_URL is not configured with a real Supabase PostgreSQL connection string.');
    process.exit(1);
  }
  console.log('Testing Supabase PostgreSQL connectivity via Prisma...');
  const info = await testDatabaseConnection();
  console.log('Connected successfully:', info);
}

main()
  .catch((err) => {
    console.error('Database connection failed:', err.message);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
