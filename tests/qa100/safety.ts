export const database = process.env.DATABASE_URL ?? '';
export function assertTestDatabase() {
  const name = new URL(database).pathname.slice(1);
  console.info(`QA database: ${name}`);
  if (name !== 'examai_qa100_test' || !name.endsWith('_test')) throw new Error('QA100 requires examai_qa100_test');
}
assertTestDatabase();
