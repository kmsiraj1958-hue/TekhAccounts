import { PrismaClient } from '@prisma/client';
const p = new PrismaClient();
const tables = await p.$queryRawUnsafe("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name");
console.log('TABLES', tables);
const cols = await p.$queryRawUnsafe('PRAGMA table_info(Product)');
console.log('PRODUCT COLS', cols);
await p.$disconnect();
