// backend/src/config/db.js
// MySQL connection pool setup using mysql2/promise
// Loads credentials from backend/.env explicitly so import order does not matter.

const path = require('path');
require('dotenv').config({
  path: path.resolve(__dirname, '../../.env'),
  override: true
});

const mysql = require('mysql2/promise');
let databaseAvailable = null;

const pool = mysql.createPool({
  host: process.env.DB_HOST || 'localhost',
  user: process.env.DB_USER || 'root',
  password: process.env.DB_PASSWORD || '',
  database: process.env.DB_NAME || 'mywebsite_db',
  connectTimeout: 5000,
  waitForConnections: true,
  connectionLimit: 10,
  queueLimit: 0
});

// Optional: pool error handler
pool.on('error', (err) => {
  console.error('MySQL pool error:', err);
  databaseAvailable = false;
});

// Test database connection on startup (with 5s timeout)
async function testDatabaseConnection() {
  const timeoutPromise = new Promise((_, reject) =>
    setTimeout(() => reject(new Error('Database connection timeout (5s)')), 5000)
  );

  try {
    await Promise.race([pool.query('SELECT 1'), timeoutPromise]);
    databaseAvailable = true;
    console.log('[DB] ✅ Database connection successful');
    return true;
  } catch (error) {
    databaseAvailable = false;
    console.error('[DB] ❌ Database connection failed:', error.message);
    if (process.env.NODE_ENV === 'production') {
      console.error('[DB] Production mode: Terminating server due to DB failure');
      process.exit(1);
    }
    return false;
  }
}

// Quick health check for /api/health
async function checkDatabaseHealth() {
  try {
    const timeoutPromise = new Promise((_, reject) =>
      setTimeout(() => reject(new Error('Database health check timeout (3s)')), 3000)
    );
    await Promise.race([pool.query('SELECT 1'), timeoutPromise]);
    databaseAvailable = true;
    return true;
  } catch {
    databaseAvailable = false;
    return false;
  }
}

function isDatabaseAvailable() {
  return databaseAvailable === true;
}

module.exports = pool;
module.exports.testDatabaseConnection = testDatabaseConnection;
module.exports.checkDatabaseHealth = checkDatabaseHealth;
module.exports.isDatabaseAvailable = isDatabaseAvailable;

