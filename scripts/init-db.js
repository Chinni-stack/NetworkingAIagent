require('dotenv').config();
const fs = require('fs');
const path = require('path');
const { Client } = require('pg');

(async () => {
  const client = new Client({
    connectionString: process.env.DATABASE_URL,
    ssl: /localhost|127\.0\.0\.1/.test(process.env.DATABASE_URL)
      ? false
      : { rejectUnauthorized: false },
  });

  await client.connect();

  const sql = fs.readFileSync(
    path.join(__dirname, '..', 'schema.sql'),
    'utf8'
  );

  try {
    await client.query(sql);
    console.log('✅ schema.sql applied successfully.');
  } catch (err) {
    console.error('❌ Failed to apply schema.sql:', err.message);
    process.exitCode = 1;
  } finally {
    await client.end();
  }
})();