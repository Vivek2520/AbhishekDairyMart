/**
 * Canonical production entrypoint wrapper.
 *
 * The project has historically kept both `server.js` and `server-safe.js`.
 * To avoid route drift and startup bugs, this file now delegates to the
 * canonical server implementation.
 */

require('./server');
