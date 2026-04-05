const RECOVERY_PROBE_INTERVAL_MS = 15000;
const TRANSIENT_DB_ERROR_CODES = new Set([
  'etimedout',
  'econnrefused',
  'ehostunreach',
  'enotfound',
  'er_no_such_table',
  'er_bad_db_error',
  'econnreset',
  'econnaborted',
  'epipe',
  'protocol_connection_lost',
  'pool_closed'
]);

let lastRecoveryProbeAt = 0;

function isDbUnavailable(error) {
  const message = String(error?.message || '').toLowerCase();
  const code = String(error?.code || '').toLowerCase();

  return (
    TRANSIENT_DB_ERROR_CODES.has(code) ||
    message.includes('timeout') ||
    message.includes('connection') ||
    message.includes('pool is closed') ||
    message.includes('too many connections') ||
    message.includes("doesn't exist") ||
    message.includes('socket hang up') ||
    message.includes('read econnreset') ||
    message.includes('server has gone away') ||
    message.includes('closed state')
  );
}

async function ensureDatabaseAvailability(dbClient) {
  if (!dbClient || typeof dbClient.isDatabaseAvailable !== 'function') {
    return true;
  }

  if (dbClient.isDatabaseAvailable()) {
    return true;
  }

  const now = Date.now();
  if (now - lastRecoveryProbeAt < RECOVERY_PROBE_INTERVAL_MS) {
    return false;
  }

  lastRecoveryProbeAt = now;

  if (typeof dbClient.checkDatabaseHealth !== 'function') {
    return false;
  }

  try {
    return await dbClient.checkDatabaseHealth();
  } catch (_) {
    return false;
  }
}

module.exports = {
  ensureDatabaseAvailability,
  isDbUnavailable
};
