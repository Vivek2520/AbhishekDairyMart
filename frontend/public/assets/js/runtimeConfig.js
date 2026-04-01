(function configureApiBase() {
  const DEFAULT_REMOTE_API_BASE = 'https://api-abhishekdairymart.onrender.com/api';

  const normalize = (value) => String(value || '').trim().replace(/\/+$/, '');
  const existing = normalize(window.API_BASE_URL);
  if (existing) {
    window.API_BASE_URL = existing;
    return;
  }

  const stored = normalize(
    window.localStorage?.getItem('api_base_url')
    || window.sessionStorage?.getItem('api_base_url')
  );
  if (stored) {
    window.API_BASE_URL = stored;
    return;
  }

  if (window.location?.protocol === 'file:') {
    return;
  }

  if (/\.netlify\.app$/i.test(window.location?.hostname || '')) {
    window.API_BASE_URL = DEFAULT_REMOTE_API_BASE;
  }
})();
