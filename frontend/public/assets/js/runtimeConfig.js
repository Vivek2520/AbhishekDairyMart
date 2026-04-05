(function configureApiBase() {
  const normalize = (value) => String(value || '').trim().replace(/\/+$/, '');
  const FALLBACK_REMOTE_API_BASE = 'https://api-abhishekdairymart.onrender.com/api';
  const DEFAULT_REMOTE_API_BASE = normalize(window.APP_CONFIG?.apiBaseUrl || FALLBACK_REMOTE_API_BASE)
    || FALLBACK_REMOTE_API_BASE;
  const hasCapacitorBridge = () => {
    try {
      return !!window.Capacitor && typeof window.Capacitor === 'object';
    } catch (_) {
      return false;
    }
  };
  const isNativeAppRuntime = () => {
    const locationInfo = window.location || {};
    const protocol = String(locationInfo.protocol || '').toLowerCase();
    const hostname = String(locationInfo.hostname || '').toLowerCase();
    const port = String(locationInfo.port || '').trim();

    return protocol === 'file:'
      || hasCapacitorBridge()
      || ((protocol === 'http:' || protocol === 'https:') && hostname === 'localhost' && !port);
  };
  const readStoredApiBase = () => {
    const storages = [];

    try {
      if (window.localStorage) storages.push(window.localStorage);
    } catch (_) {
      // Ignore blocked storage access.
    }

    try {
      if (window.sessionStorage && !storages.includes(window.sessionStorage)) {
        storages.push(window.sessionStorage);
      }
    } catch (_) {
      // Ignore blocked storage access.
    }

    for (const storage of storages) {
      try {
        const value = storage.getItem('api_base_url');
        if (value) {
          return value;
        }
      } catch (_) {
        // Continue to the next available storage.
      }
    }

    return '';
  };
  const buildApiBaseCandidates = (defaultBaseUrl = '/api') => {
    const candidates = [];
    const add = (value) => {
      const normalized = normalize(value);
      if (normalized && !candidates.includes(normalized)) {
        candidates.push(normalized);
      }
    };

    const explicit = normalize(window.API_BASE_URL || '');
    if (explicit) {
      add(explicit);
      return candidates;
    }

    const stored = normalize(readStoredApiBase());
    if (stored) {
      add(stored);
      return candidates;
    }

    if (isNativeAppRuntime()) {
      add(DEFAULT_REMOTE_API_BASE);
      return candidates;
    }

    add(defaultBaseUrl);

    const { hostname } = window.location || {};

    if (/\.netlify\.app$/i.test(String(hostname || ''))) {
      add(DEFAULT_REMOTE_API_BASE);
    }

    return candidates;
  };

  window.appRuntimeConfig = {
    defaultRemoteApiBase: DEFAULT_REMOTE_API_BASE,
    normalizeBaseUrl: normalize,
    isNativeAppRuntime,
    buildApiBaseCandidates
  };

  const existing = normalize(window.API_BASE_URL);
  if (existing) {
    window.API_BASE_URL = existing;
    return;
  }

  const stored = normalize(readStoredApiBase());
  if (stored) {
    window.API_BASE_URL = stored;
    return;
  }

  if (isNativeAppRuntime() || /\.netlify\.app$/i.test(window.location?.hostname || '')) {
    window.API_BASE_URL = DEFAULT_REMOTE_API_BASE;
  }
})();
