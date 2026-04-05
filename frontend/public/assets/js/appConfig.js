(function initAppConfig() {
  const existingConfig = window.APP_CONFIG && typeof window.APP_CONFIG === 'object'
    ? window.APP_CONFIG
    : {};

  window.APP_CONFIG = {
    apiBaseUrl: 'https://api-abhishekdairymart.onrender.com/api',
    ...existingConfig
  };
})();
