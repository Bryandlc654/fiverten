// ============================================================================
// Retención de datos operativos: npm run db:retention
// En el servidor la lanza cada día deploy/aws/backup.sh, tras la copia.
// ============================================================================
import 'dotenv/config';
import { PrismaClient } from '@prisma/client';
import { applyRetention } from '../src/maintenance/retention';

const prisma = new PrismaClient();

void prisma
  .$transaction((tx) => applyRetention(tx))
  .then((result) => console.log(`Retención aplicada: ${JSON.stringify(result)}`))
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
