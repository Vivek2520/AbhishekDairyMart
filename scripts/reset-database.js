const fs = require('fs').promises;
const path = require('path');
const mysql = require('mysql2/promise');

require('dotenv').config({
  path: path.resolve(__dirname, '../backend/.env'),
  override: true
});

const PROJECT_ROOT = path.resolve(__dirname, '..');
const SEEDS_DIR = path.join(PROJECT_ROOT, 'database', 'seeds');
const ROOT_DATA_DIR = path.join(PROJECT_ROOT, 'data');
const BACKEND_DATA_DIR = path.join(PROJECT_ROOT, 'backend', 'data');

const BACKEND_DATA_SEEDS = {
  'admins.json': 'admins.json',
  'users.json': [],
  'emailVerifications.json': [],
  'carts.json': [],
  'orders.json': 'orders.json',
  'products.json': 'products.json',
  'categories.json': 'categories.json'
};

function getDatabaseConfig() {
  return {
    host: process.env.DB_HOST || 'localhost',
    port: Number(process.env.DB_PORT || 3306),
    user: process.env.DB_USER || 'root',
    password: process.env.DB_PASSWORD || '',
    database: process.env.DB_NAME || 'mywebsite_db'
  };
}

function quoteIdentifier(identifier) {
  if (!/^[A-Za-z0-9_]+$/.test(identifier)) {
    throw new Error(`Unsafe database identifier: ${identifier}`);
  }

  return `\`${identifier}\``;
}

async function readJson(filePath, fallbackValue) {
  try {
    const raw = await fs.readFile(filePath, 'utf8');
    return JSON.parse(raw);
  } catch {
    return fallbackValue;
  }
}

async function writeJson(filePath, data) {
  await fs.mkdir(path.dirname(filePath), { recursive: true });
  await fs.writeFile(filePath, JSON.stringify(data, null, 2), 'utf8');
}

async function restoreRootSeedData() {
  await fs.mkdir(ROOT_DATA_DIR, { recursive: true });
  const entries = await fs.readdir(SEEDS_DIR, { withFileTypes: true });
  const jsonFiles = entries.filter((entry) => entry.isFile() && entry.name.endsWith('.json'));

  for (const entry of jsonFiles) {
    const sourcePath = path.join(SEEDS_DIR, entry.name);
    const targetPath = path.join(ROOT_DATA_DIR, entry.name);
    const content = await fs.readFile(sourcePath, 'utf8');
    await fs.writeFile(targetPath, content, 'utf8');
  }

  console.log(`[RESET] Restored ${jsonFiles.length} root JSON seed files`);
}

async function resetBackendFallbackData() {
  await fs.mkdir(BACKEND_DATA_DIR, { recursive: true });

  for (const [targetFile, seedSource] of Object.entries(BACKEND_DATA_SEEDS)) {
    const targetPath = path.join(BACKEND_DATA_DIR, targetFile);

    if (typeof seedSource === 'string') {
      const seedData = await readJson(path.join(SEEDS_DIR, seedSource), []);
      await writeJson(targetPath, seedData);
      continue;
    }

    await writeJson(targetPath, seedSource);
  }

  console.log('[RESET] Refreshed backend JSON fallback data');
}

async function recreateMysqlDatabase() {
  const config = getDatabaseConfig();
  const connection = await mysql.createConnection({
    host: config.host,
    port: config.port,
    user: config.user,
    password: config.password,
    multipleStatements: false
  });

  try {
    const dbName = quoteIdentifier(config.database);
    console.log(`[RESET] Dropping database ${config.database}...`);
    await connection.query(`DROP DATABASE IF EXISTS ${dbName}`);

    console.log(`[RESET] Creating database ${config.database}...`);
    await connection.query(
      `CREATE DATABASE ${dbName} CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`
    );
  } finally {
    await connection.end();
  }
}

async function initializeApplicationDatabase() {
  const db = require(path.join(PROJECT_ROOT, 'backend', 'src', 'config', 'db'));
  const { initializeDatabase } = require(path.join(
    PROJECT_ROOT,
    'backend',
    'src',
    'config',
    'initDb'
  ));

  await db.testDatabaseConnection();
  await initializeDatabase();

  const [[userStats]] = await db.execute(
    'SELECT COUNT(*) AS total_users, SUM(role = "admin") AS total_admins FROM users'
  );
  const [[productStats]] = await db.execute(
    'SELECT COUNT(*) AS total_products, SUM(status = "active") AS active_products FROM products'
  );
  const [[categoryStats]] = await db.execute('SELECT COUNT(*) AS total_categories FROM categories');

  console.log(
    `[RESET] MySQL ready: ${userStats.total_users} users, ${productStats.total_products} products, ${categoryStats.total_categories} categories`
  );

  await db.end();
}

async function main() {
  console.log('[RESET] Starting full database reset...');
  await recreateMysqlDatabase();
  await initializeApplicationDatabase();
  await restoreRootSeedData();
  await resetBackendFallbackData();
  console.log('[RESET] Database and fallback stores recreated successfully');
}

main().catch((error) => {
  console.error('[RESET] Failed:', error.message);
  process.exitCode = 1;
});
