/**
 * API Service
 * Handles all HTTP requests to the backend server
 *
 * @module services/api
 */

const API_BASE_URL = '/api';
const FALLBACK_REMOTE_API_BASE = 'https://api-abhishekdairymart.onrender.com/api';
const AUTH_SESSION_KEY = 'auth_session';
const CSRF_TOKEN_KEY = 'csrf_token';

function normalizeBaseUrl(baseUrl) {
    return String(baseUrl || '').trim().replace(/\/+$/, '');
}

function getRuntimeApiBase() {
    if (typeof window === 'undefined') return '';
    return normalizeBaseUrl(window.API_BASE_URL || '');
}

function getDefaultRemoteApiBase() {
    if (typeof window === 'undefined') {
        return FALLBACK_REMOTE_API_BASE;
    }

    return normalizeBaseUrl(
        window.appRuntimeConfig?.defaultRemoteApiBase
        || window.APP_CONFIG?.apiBaseUrl
        || FALLBACK_REMOTE_API_BASE
    ) || FALLBACK_REMOTE_API_BASE;
}

function isNativeAppRuntimeFallback() {
    if (typeof window === 'undefined') return false;

    const locationInfo = window.location || {};
    const protocol = String(locationInfo.protocol || '').toLowerCase();
    const hostname = String(locationInfo.hostname || '').toLowerCase();
    const port = String(locationInfo.port || '').trim();

    return protocol === 'file:'
        || !!window.Capacitor
        || ((protocol === 'http:' || protocol === 'https:') && hostname === 'localhost' && !port);
}

function buildApiBaseCandidates(defaultBaseUrl = API_BASE_URL) {
    if (typeof window === 'undefined') {
        return [normalizeBaseUrl(defaultBaseUrl)];
    }

    const runtimeCandidateBuilder = window.appRuntimeConfig?.buildApiBaseCandidates;
    if (typeof runtimeCandidateBuilder === 'function') {
        const runtimeCandidates = runtimeCandidateBuilder(defaultBaseUrl);
        if (Array.isArray(runtimeCandidates) && runtimeCandidates.length) {
            return runtimeCandidates.map((candidate) => normalizeBaseUrl(candidate)).filter(Boolean);
        }
    }

    const candidates = [];
    const add = (value) => {
        const normalized = normalizeBaseUrl(value);
        if (normalized && !candidates.includes(normalized)) {
            candidates.push(normalized);
        }
    };

    const explicit = getRuntimeApiBase();
    if (explicit) {
        add(explicit);
        return candidates;
    }

    const { hostname } = window.location;
    const defaultRemoteApiBase = getDefaultRemoteApiBase();

    if (isNativeAppRuntimeFallback()) {
        add(defaultRemoteApiBase);
        return candidates;
    }

    add(defaultBaseUrl);

    if (/\.netlify\.app$/i.test(hostname)) {
        add(defaultRemoteApiBase);
    }

    return candidates;
}

function buildRequestUrl(baseUrl, endpoint) {
    const normalizedEndpoint = String(endpoint || '').startsWith('/')
        ? endpoint
        : `/${endpoint}`;
    return `${normalizeBaseUrl(baseUrl)}${normalizedEndpoint}`;
}

function getStoredAuthToken() {
    try {
        const raw = localStorage.getItem(AUTH_SESSION_KEY) || sessionStorage.getItem(AUTH_SESSION_KEY);
        if (!raw) return null;
        const parsed = JSON.parse(raw);
        return parsed && parsed.token ? parsed.token : null;
    } catch (_) {
        return null;
    }
}

function getStoredCsrfToken() {
    return sessionStorage.getItem(CSRF_TOKEN_KEY) || localStorage.getItem(CSRF_TOKEN_KEY) || null;
}

function storeCsrfToken(token) {
    if (!token) return;
    sessionStorage.setItem(CSRF_TOKEN_KEY, token);
}

function isRetriableNetworkError(error) {
    const message = String(error?.message || '').toLowerCase();
    return (
        error?.name === 'AbortError' ||
        (error?.name === 'TypeError' && message.includes('failed to fetch')) ||
        message.includes('networkerror') ||
        message.includes('load failed')
    );
}

class RetryableApiError extends Error {
    constructor(message) {
        super(message);
        this.name = 'RetryableApiError';
    }
}

/**
 * API Service class for making HTTP requests
 */
class ApiService {
    constructor(baseUrl = API_BASE_URL) {
        this.baseUrl = baseUrl;
        this.timeout = 10000;
    }

    async request(endpoint, options = {}) {
        const authToken = getStoredAuthToken();
        const csrfToken = getStoredCsrfToken();
        const baseCandidates = buildApiBaseCandidates(this.baseUrl);
        const { suppressErrorLog = false, ...fetchOptions } = options;
        let lastError = null;

        for (const baseUrl of baseCandidates) {
            const controller = new AbortController();
            const timeoutId = setTimeout(() => controller.abort(), this.timeout);

            try {
                const response = await fetch(buildRequestUrl(baseUrl, endpoint), {
                    ...fetchOptions,
                    signal: controller.signal,
                    credentials: 'same-origin',
                    headers: {
                        'Content-Type': 'application/json',
                        ...(authToken ? { Authorization: `Bearer ${authToken}` } : {}),
                        ...(csrfToken ? { 'X-CSRF-Token': csrfToken } : {}),
                        ...fetchOptions.headers
                    }
                });

                clearTimeout(timeoutId);

                const nextCsrfToken = response.headers.get('x-csrf-token');
                if (nextCsrfToken) {
                    storeCsrfToken(nextCsrfToken);
                }

                const contentType = String(response.headers.get('content-type') || '').toLowerCase();
                const rawText = await response.text();
                let payload = null;

                if (rawText) {
                    try {
                        payload = JSON.parse(rawText);
                    } catch (_) {
                        payload = null;
                    }
                }

                if (!response.ok) {
                    const errorMessage = payload?.message
                        || payload?.error
                        || (response.status === 405
                            ? 'Server error: Method not allowed'
                            : response.status === 404
                                ? 'Resource not found'
                                : response.status === 401
                                    ? 'Authentication required'
                                    : response.status === 403
                                        ? 'Access denied'
                                        : response.status >= 500
                                            ? 'Server error. Please try again later'
                                            : `Server error: ${response.status} ${response.statusText}`);

                    if ([404, 405, 502, 503, 504].includes(response.status)) {
                        throw new RetryableApiError(errorMessage);
                    }

                    throw new Error(errorMessage);
                }

                if (!contentType.includes('application/json') || !payload) {
                    throw new RetryableApiError('Invalid server response format');
                }

                return payload;
            } catch (error) {
                clearTimeout(timeoutId);
                lastError = error;

                if (error instanceof RetryableApiError || isRetriableNetworkError(error)) {
                    continue;
                }

                let displayMessage = error.message;
                if (error.name === 'AbortError') {
                    displayMessage = 'Request timeout. Please try again';
                } else if (error.name === 'SyntaxError') {
                    displayMessage = 'Server response error: Invalid data format';
                } else if (String(error.message || '').includes('JSON')) {
                    displayMessage = 'Server error: Invalid response format';
                }

                if (!suppressErrorLog) {
                    console.error('[API Error]:', error);
                }
                throw new Error(displayMessage);
            }
        }

        let displayMessage = lastError?.message || 'Network error: Unable to connect to server';
        if (lastError?.name === 'AbortError') {
            displayMessage = 'Request timeout. Please try again';
        } else if (lastError instanceof RetryableApiError || isRetriableNetworkError(lastError)) {
            displayMessage = 'Network error: Unable to connect to server';
        }

        if (!suppressErrorLog) {
            console.error('[API Error]:', lastError);
        }
        throw new Error(displayMessage);
    }

    async get(endpoint, params = {}, requestOptions = {}) {
        const queryString = new URLSearchParams(params).toString();
        const url = `${endpoint}${queryString ? `?${queryString}` : ''}`;
        return this.request(url, { method: 'GET', ...requestOptions });
    }

    async post(endpoint, data) {
        return this.request(endpoint, {
            method: 'POST',
            body: JSON.stringify(data)
        });
    }

    async put(endpoint, data) {
        return this.request(endpoint, {
            method: 'PUT',
            body: JSON.stringify(data)
        });
    }

    async delete(endpoint) {
        return this.request(endpoint, {
            method: 'DELETE'
        });
    }
}

const api = new ApiService();

const productApi = {
    getAll: async (filters = {}) => api.get('/products', filters),
    getById: async (id) => api.get(`/products/${id}`),
    getByCategory: async (category) => api.get(`/categories/${category}`),
    getCategories: async () => api.get('/categories'),
    getStats: async () => api.get('/products/stats')
};

const orderApi = {
    create: async (orderData) => api.post('/orders', orderData),
    getAll: async () => api.get('/orders'),
    getMy: async () => api.get('/orders/my/orders'),
    getById: async (orderId) => api.get(`/orders/${orderId}`),
    getStats: async () => api.get('/orders/stats')
};

const couponApi = {
    getActive: async () => api.get('/coupons'),
    validate: async (payload) => api.post('/coupons/validate', payload)
};

const storeApi = {
    getSettings: async () => api.get('/store/settings')
};

const userApi = {
    register: async (userData) => api.post('/users/register', userData),
    checkEmail: async (email) => api.post('/users/check-email', { email }),
    login: async (credentials) => api.post('/users/login', credentials),
    authConfig: async () => api.get('/users/auth-config'),
    googleLogin: async (payload) => api.post('/users/google-login', payload),
    logout: async () => api.post('/users/logout', {}),
    requestEmailOtp: async (email) => api.post('/users/request-email-otp', { email }),
    verifyEmailOtp: async (payload) => api.post('/users/verify-email-otp', payload),
    forgotPassword: async (email) => api.post('/users/forgot-password', { email }),
    resetPassword: async (payload) => api.post('/users/reset-password', payload),
    validateToken: async (requestOptions = {}) => api.get('/users/validate', {}, requestOptions),
    getProfile: async () => api.get('/users/profile'),
    updateProfile: async (profileData) => api.put('/users/profile', profileData),
    changePassword: async (passwordData) => api.put('/users/password', passwordData),
    getAddresses: async () => api.get('/users/addresses'),
    addAddress: async (address) => api.post('/users/addresses', address),
    removeAddress: async (addressId) => api.delete(`/users/addresses/${addressId}`),
    getWishlist: async () => api.get('/users/wishlist'),
    addToWishlist: async (productId) => api.post('/users/wishlist', { productId }),
    removeFromWishlist: async (productId) => api.delete(`/users/wishlist/${productId}`)
};

const cartApi = {
    getCart: async () => api.get('/cart'),
    addItem: async (productId, quantity = 1) => api.post('/cart/items', { productId, quantity }),
    updateItem: async (productId, quantity) => api.put(`/cart/items/${productId}`, { quantity }),
    removeItem: async (productId) => api.delete(`/cart/items/${productId}`),
    clearCart: async () => api.delete('/cart'),
    mergeCart: async (localItems) => api.post('/cart/merge', { localItems })
};

class AuthManager {
    constructor() {
        this.currentUser = null;
        this.isAuthenticated = false;
        this.listeners = [];
    }

    async init() {
        try {
            const result = await userApi.validateToken({ suppressErrorLog: true });
            if (result.success) {
                this.currentUser = result.data;
                this.isAuthenticated = true;
                this.notifyListeners();
            }
        } catch (_) {
            this.currentUser = null;
            this.isAuthenticated = false;
        }
    }

    async login(emailOrUsername, password, rememberMe = false) {
        const result = await userApi.login({ emailOrUsername, password, rememberMe });
        if (result.success) {
            this.currentUser = result.data;
            this.isAuthenticated = true;
            this.notifyListeners();
            return result;
        }
        throw new Error(result.message);
    }

    async register(userData) {
        return userApi.register(userData);
    }

    async logout() {
        try {
            await userApi.logout();
        } catch (error) {
            console.log('[Auth] Logout API error:', error);
        }
        this.currentUser = null;
        this.isAuthenticated = false;
        this.notifyListeners();
    }

    subscribe(callback) {
        this.listeners.push(callback);
    }

    notifyListeners() {
        this.listeners.forEach((callback) => callback({
            user: this.currentUser,
            isAuthenticated: this.isAuthenticated
        }));
    }
}

const authManager = new AuthManager();

export { api, productApi, orderApi, couponApi, storeApi, userApi, cartApi, authManager, AuthManager };

window.ApiService = ApiService;
window.api = api;
window.productApi = productApi;
window.couponApi = couponApi;
window.storeApi = storeApi;
window.orderApi = orderApi;
window.userApi = userApi;
window.cartApi = cartApi;
window.authManager = authManager;
