// backend/src/config/db.js
// MySQL connection management using mysql2/promise.
// Loads credentials from backend/.env explicitly so import order does not matter.

const path = require('path');
require('dotenv').config({
  path: path.resolve(__dirname, '../../.env')
});

const mysql = require('mysql2/promise');
const { isDbUnavailable } = require('../utils/dbAvailability');

const DEFAULT_DB_PORT = 3306;
const DEFAULT_CONNECT_TIMEOUT_MS = 10000;
const DEFAULT_HEALTH_TIMEOUT_MS = 5000;
const DEFAULT_CONNECT_RETRIES = 3;
const DEFAULT_CONNECT_RETRY_DELAY_MS = 1500;
const DEFAULT_POOL_SIZE = 10;

let databaseAvailable = null;
let activePool = null;
let activeHost = null;
const strictDatabaseRequirement = ['1', 'true', 'yes'].includes(String(process.env.DB_REQUIRED || '').trim().toLowerCase());

function toPositiveInteger(value, fallback) {
  const numeric = Number.parseInt(value, 10);
  return Number.isFinite(numeric) && numeric > 0 ? numeric : fallback;
}

const dbPort = toPositiveInteger(process.env.DB_PORT, DEFAULT_DB_PORT);
const connectTimeoutMs = toPositiveInteger(process.env.DB_CONNECT_TIMEOUT_MS, DEFAULT_CONNECT_TIMEOUT_MS);
const healthTimeoutMs = toPositiveInteger(process.env.DB_HEALTH_TIMEOUT_MS, DEFAULT_HEALTH_TIMEOUT_MS);
const connectRetries = toPositiveInteger(process.env.DB_CONNECT_RETRIES, DEFAULT_CONNECT_RETRIES);
const connectRetryDelayMs = toPositiveInteger(process.env.DB_CONNECT_RETRY_DELAY_MS, DEFAULT_CONNECT_RETRY_DELAY_MS);
const connectionLimit = toPositiveInteger(process.env.DB_POOL_SIZE, DEFAULT_POOL_SIZE);

const basePoolConfig = {
  user: process.env.DB_USER || 'root',
  password: process.env.DB_PASSWORD || '',
  database: process.env.DB_NAME || 'mywebsite_db',
  port: dbPort,
  connectTimeout: connectTimeoutMs,
  waitForConnections: true,
  connectionLimit,
  queueLimit: 0,
  enableKeepAlive: true,
  keepAliveInitialDelay: 0
};

function normalizeHost(host) {
  return String(host || '').trim();
}

function buildHostCandidates() {
  const configuredHost = normalizeHost(process.env.DB_HOST || 'localhost') || 'localhost';
  const candidates = [];
  const add = (host) => {
    const normalized = normalizeHost(host);
    if (normalized && !candidates.includes(normalized)) {
      candidates.push(normalized);
    }
  };

  add(configuredHost);

  if (configuredHost === 'localhost') {
    add('127.0.0.1');
    add('::1');
  } else if (configuredHost === '127.0.0.1') {
    add('localhost');
    add('::1');
  } else if (configuredHost === '::1') {
    add('127.0.0.1');
    add('localhost');
  }

  return candidates;
}

function describeConnection(host = activeHost || buildHostCandidates()[0]) {
  return `${host}:${basePoolConfig.port}/${basePoolConfig.database}`;
}

function formatError(error) {
  const code = String(error?.code || '').trim();
  const message = String(error?.message || 'Unknown database error').trim();
  return code ? `${code} ${message}` : message;
}

function createTimeoutError(timeoutMs, host) {
  const error = new Error(`Database connection timeout (${timeoutMs}ms) while reaching ${describeConnection(host)}`);
  error.code = 'ETIMEDOUT';
  return error;
}

function attachPoolListeners(pool) {
  if (typeof pool?.on !== 'function') {
    return pool;
  }

  pool.on('error', (err) => {
    console.error(`[DB] Pool error on ${describeConnection(activeHost)}:`, err.message);
    databaseAvailable = false;
  });

  return pool;
}

function createPool(host) {
  return attachPoolListeners(mysql.createPool({
    ...basePoolConfig,
    host
  }));
}

async function swapPool(host) {
  const nextHost = normalizeHost(host) || buildHostCandidates()[0];
  const nextPool = createPool(nextHost);
  const previousPool = activePool;

  activePool = nextPool;
  activeHost = nextHost;

  if (previousPool && previousPool !== nextPool) {
    try {
      await previousPool.end();
    } catch (_) {
      // Ignore close errors from the stale pool.
    }
  }

  return nextPool;
}

function ensurePool() {
  if (!activePool) {
    activeHost = activeHost || buildHostCandidates()[0];
    activePool = createPool(activeHost);
  }
  return activePool;
}

async function withDbCall(method, args) {
  try {
    const result = await ensurePool()[method](...args);
    databaseAvailable = true;
    return result;
  } catch (error) {
    if (isDbUnavailable(error)) {
      databaseAvailable = false;
    }
    throw error;
  }
}

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function probeHost(host, timeoutMs) {
  const probePool = createPool(host);
  const timeoutPromise = new Promise((_, reject) => {
    setTimeout(() => reject(createTimeoutError(timeoutMs, host)), timeoutMs);
  });

  try {
    await Promise.race([
      probePool.query('SELECT 1 AS ok'),
      timeoutPromise
    ]);
    return true;
  } finally {
    try {
      await probePool.end();
    } catch (_) {
      // Ignore close errors from short-lived probe pools.
    }
  }
}

async function resolveHealthyConnection(options = {}) {
  const {
    attempts = connectRetries,
    logFailures = true
  } = options;

  const hosts = buildHostCandidates();
  let lastError = null;

  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    for (const host of hosts) {
      try {
        await probeHost(host, connectTimeoutMs);
        await swapPool(host);
        databaseAvailable = true;
        return { host, attempt };
      } catch (error) {
        lastError = error;
        if (logFailures) {
          console.warn(`[DB] Connection attempt ${attempt}/${attempts} failed for ${describeConnection(host)}: ${formatError(error)}`);
        }
      }
    }

    if (attempt < attempts && connectRetryDelayMs > 0) {
      await delay(connectRetryDelayMs);
    }
  }

  throw lastError || new Error('Database connection could not be established.');
}

async function testDatabaseConnection() {
  try {
    const { host, attempt } = await resolveHealthyConnection();
    const retrySuffix = attempt > 1 ? ` after ${attempt} attempt(s)` : '';
    console.log(`[DB] ✅ Database connection successful (${describeConnection(host)})${retrySuffix}`);
    return true;
  } catch (error) {
    databaseAvailable = false;
    console.error('[DB] ❌ Database connection failed:', formatError(error));
    console.error(`[DB] Checked hosts: ${buildHostCandidates().join(', ')} on port ${basePoolConfig.port}`);
    if (strictDatabaseRequirement) {
      console.error('[DB] Strict database mode enabled: terminating server due to DB failure');
      process.exit(1);
    }
    console.warn('[DB] Continuing in fallback mode without MySQL. Set DB_REQUIRED=true to fail fast instead.');
    return false;
  }
}

async function checkDatabaseHealth() {
  try {
    const timeoutPromise = new Promise((_, reject) => {
      setTimeout(() => reject(createTimeoutError(healthTimeoutMs, activeHost || buildHostCandidates()[0])), healthTimeoutMs);
    });

    await Promise.race([
      ensurePool().query('SELECT 1 AS ok'),
      timeoutPromise
    ]);
    databaseAvailable = true;
    return true;
  } catch (error) {
    if (isDbUnavailable(error)) {
      databaseAvailable = false;
    }

    try {
      await resolveHealthyConnection({ attempts: 1, logFailures: false });
      return true;
    } catch (_) {
      databaseAvailable = false;
      return false;
    }
  }
}

function isDatabaseAvailable() {
  return databaseAvailable === true;
}

function getConnectionInfo() {
  return {
    host: activeHost || buildHostCandidates()[0],
    port: basePoolConfig.port,
    database: basePoolConfig.database,
    user: basePoolConfig.user
  };
}

const db = {
  query: async (...args) => withDbCall('query', args),
  execute: async (...args) => withDbCall('execute', args),
  getConnection: async () => {
    try {
      const connection = await ensurePool().getConnection();
      databaseAvailable = true;
      return connection;
    } catch (error) {
      if (isDbUnavailable(error)) {
        databaseAvailable = false;
      }
      throw error;
    }
  },
  end: async () => {
    if (!activePool) {
      return;
    }

    const poolToClose = activePool;
    activePool = null;
    activeHost = null;

    await poolToClose.end();
  },
  testDatabaseConnection,
  checkDatabaseHealth,
  isDatabaseAvailable,
  getConnectionInfo
};

module.exports = db;
