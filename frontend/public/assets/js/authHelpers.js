import { api, orderApi, userApi } from './services/api.js';
import {
    clearAuthSession,
    getAuthSession,
    isAuthenticatedSession,
    saveAuthSession,
    withAutoLogout
} from './services/authSession.js';

const AUTH_PAGES = new Set([
    '/login',
    '/login.html',
    '/signup',
    '/signup.html',
    '/forgot-password',
    '/forgot-password.html',
    '/reset-password',
    '/reset-password.html'
]);

let logoutTimer = null;

function normalizePath(pathname = '/') {
    const lowered = String(pathname || '/').trim().toLowerCase();
    if (!lowered || lowered === '/') return '/';
    return lowered.replace(/\/+$/, '') || '/';
}

function getPathname() {
    return normalizePath(window.location.pathname || '/');
}

function isAuthPage() {
    return AUTH_PAGES.has(getPathname());
}

function getFallbackExpiresAt(hours = 24) {
    return new Date(Date.now() + hours * 60 * 60 * 1000).toISOString();
}

function syncBodyModalState() {
    const hasOpenModal = !!document.querySelector('.modal.active');
    document.body.style.overflow = hasOpenModal ? 'hidden' : '';
}

function createPageLink(text, href) {
    const link = document.createElement('a');
    link.textContent = text;
    link.href = href;
    link.className = 'inline-flex items-center justify-center rounded-full border border-slate-200 bg-white px-4 py-2.5 text-sm font-semibold text-slate-700 shadow-sm transition hover:-translate-y-0.5 hover:border-emerald-200 hover:text-emerald-700 hover:shadow-md';
    return link;
}

function createActionButton(text, action, variant = 'neutral', fullWidth = false) {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = text;
    button.dataset.authAction = action;
    button.className = [
        'inline-flex items-center justify-center rounded-full px-4 py-2.5 text-sm font-semibold transition',
        fullWidth ? 'w-full text-center' : '',
        variant === 'primary'
            ? 'bg-emerald-600 text-white shadow-sm shadow-emerald-600/20 hover:-translate-y-0.5 hover:bg-emerald-700 hover:shadow-lg hover:shadow-emerald-600/25'
            : variant === 'danger'
                ? 'border border-rose-200 bg-white text-rose-700 shadow-sm hover:-translate-y-0.5 hover:bg-rose-50 hover:shadow-md'
                : 'border border-slate-200 bg-white text-slate-700 shadow-sm hover:-translate-y-0.5 hover:border-emerald-200 hover:text-emerald-700 hover:shadow-md'
    ].join(' ').trim();
    return button;
}

function setFieldValueOrText(element, value) {
    if (!element) return;
    const nextValue = value ?? '';

    if ('value' in element) {
        element.value = nextValue;
        return;
    }

    element.textContent = nextValue || '-';
}

async function validateStoredSession() {
    const currentSession = getAuthSession();

    try {
        const response = await userApi.validateToken();
        const nextSession = {
            token: currentSession?.token || null,
            expiresAt: response?.session?.expiresAt || currentSession?.expiresAt || getFallbackExpiresAt(24),
            user: response?.data || currentSession?.user || null,
            rememberMe: currentSession?.rememberMe ?? true
        };

        saveAuthSession(nextSession);
        scheduleAutoLogout({ redirectAfterExpire: !isHomePage() && !isAuthPage() });
        return nextSession;
    } catch (_) {
        clearAuthSession();
        return null;
    }
}

function normalizeReturnToPath(returnTo, fallback = '/') {
    const candidate = String(returnTo || '').trim();
    if (!candidate) return fallback;
    return candidate.startsWith('/') ? candidate : fallback;
}

export function redirectToLogin(options = {}) {
    const config = typeof options === 'string'
        ? { returnTo: options }
        : (options || {});
    const returnTo = normalizeReturnToPath(
        config.returnTo || `${window.location.pathname}${window.location.search}${window.location.hash}`,
        '/'
    );
    const params = new URLSearchParams({ returnTo });

    if (config.reason) {
        params.set('reason', String(config.reason));
    }

    window.location.href = `/login?${params.toString()}`;
}

function scheduleAutoLogout({ redirectAfterExpire = true } = {}) {
    if (logoutTimer) {
        clearTimeout(logoutTimer);
        logoutTimer = null;
    }

    logoutTimer = withAutoLogout(async () => {
        try {
            await api.post('/users/logout', {});
        } catch (_) {
            // Ignore logout network errors during expiry.
        }

        await updateAuthUI();
        if (redirectAfterExpire && !isAuthPage()) {
            redirectToLogin();
        }
    });
}

export function isHomePage() {
    const path = getPathname();
    return document.body?.dataset?.page === 'home' || path === '/' || path === '/index.html';
}

export function isLoggedIn() {
    return isAuthenticatedSession();
}

export function getCurrentUser() {
    return getAuthSession()?.user || null;
}

export function getReturnUrl(defaultUrl = '/') {
    const params = new URLSearchParams(window.location.search);
    const raw = params.get('returnTo');

    if (!raw) return defaultUrl;

    try {
        const decoded = decodeURIComponent(raw);
        return decoded.startsWith('/') ? decoded : defaultUrl;
    } catch (_) {
        return defaultUrl;
    }
}

export function setAuthToken(token) {
    if (!token) {
        if (logoutTimer) {
            clearTimeout(logoutTimer);
            logoutTimer = null;
        }
        clearAuthSession();
        return;
    }

    const current = getAuthSession() || {};
    saveAuthSession({
        token,
        expiresAt: current.expiresAt || getFallbackExpiresAt(24),
        user: current.user || null,
        rememberMe: !!current.rememberMe
    });

    scheduleAutoLogout({ redirectAfterExpire: !isHomePage() && !isAuthPage() });
}

export function applyLoginSession(authResponse, rememberMeOverride) {
    const rememberMe = rememberMeOverride ?? authResponse?.session?.rememberMe ?? false;
    const expiresAt = authResponse?.session?.expiresAt || getFallbackExpiresAt(rememberMe ? 24 * 30 : 24);

    saveAuthSession({
        token: authResponse?.token || null,
        expiresAt,
        user: authResponse?.data || null,
        rememberMe
    });

    scheduleAutoLogout({ redirectAfterExpire: !isHomePage() && !isAuthPage() });
}

export async function refreshAuthSession() {
    if (!getAuthSession()) return null;
    return validateStoredSession();
}

export async function logoutUser({ redirectAfterLogout } = {}) {
    if (logoutTimer) {
        clearTimeout(logoutTimer);
        logoutTimer = null;
    }
    clearAuthSession();

    try {
        await api.post('/users/logout', {});
    } catch (_) {
        // Ignore logout network errors and still clear local session.
    }

    await updateAuthUI();

    const shouldRedirect = typeof redirectAfterLogout === 'boolean'
        ? redirectAfterLogout
        : (!isHomePage() && !isAuthPage());

    if (shouldRedirect) {
        redirectToLogin();
    }
}

export async function ensureAuthenticated({ redirectIfMissing = true } = {}) {
    if (!isAuthenticatedSession()) {
        try {
            const response = await userApi.validateToken();
            saveAuthSession({
                token: null,
                expiresAt: response?.session?.expiresAt || getFallbackExpiresAt(1),
                user: response?.data || null,
                rememberMe: true
            });
            scheduleAutoLogout({ redirectAfterExpire: !isHomePage() && !isAuthPage() });
            return true;
        } catch (_) {
            if (redirectIfMissing && !isAuthPage() && !isHomePage()) {
                redirectToLogin();
            }
            return false;
        }
    }

    const refreshedSession = await validateStoredSession();
    if (refreshedSession) return true;

    if (redirectIfMissing && !isAuthPage() && !isHomePage()) {
        redirectToLogin();
    }

    return false;
}

export async function updateAuthUI() {
    const containers = [
        document.getElementById('authArea'),
        document.getElementById('authAreaMobile')
    ];

    let session = getAuthSession();
    if (session) {
        session = await validateStoredSession();
    }

    containers.forEach((container) => {
        if (!container) return;

        const isMobile = container.id === 'authAreaMobile';
        container.innerHTML = '';

        if (isHomePage()) {
            container.className = isMobile ? 'flex flex-col gap-3 px-4 pb-4' : 'flex items-center gap-2';

            if (session?.user) {
                const profileLabel = session.user.name || session.user.username || 'My Profile';
                container.appendChild(createActionButton(profileLabel, 'open-profile', 'neutral', isMobile));
                container.appendChild(createActionButton('Logout', 'logout', 'danger', isMobile));
            } else {
                container.appendChild(createActionButton('Login', 'open-login', 'neutral', isMobile));
                container.appendChild(createActionButton('Create Account', 'open-register', 'primary', isMobile));
            }
            return;
        }

        container.className = isMobile ? 'flex flex-col py-4 px-4 space-y-2' : 'flex items-center gap-3';

        if (session?.user) {
            const profileName = session.user.name || session.user.username || 'Profile';
            container.appendChild(createPageLink(profileName, '/profile'));
            const logoutButton = createActionButton('Logout', 'logout', 'danger', isMobile);
            logoutButton.addEventListener('click', () => {
                logoutUser({ redirectAfterLogout: true });
            });
            container.appendChild(logoutButton);
        } else {
            container.appendChild(createPageLink('Login', '/login'));
            container.appendChild(createPageLink('Register', '/signup'));
        }
    });

    return session;
}

export function showModal(id) {
    document.getElementById(id)?.classList.add('active');
    syncBodyModalState();
}

export function hideModal(id) {
    document.getElementById(id)?.classList.remove('active');
    syncBodyModalState();
}

export async function loadProfileIntoModal() {
    const profileNameInput = document.getElementById('profileName');
    const profileEmailInput = document.getElementById('profileEmail');
    const profilePhoneInput = document.getElementById('profilePhone');
    const profileUsernameInput = document.getElementById('profileUsername');
    const profileVerified = document.getElementById('profileVerified');
    const verifyEmailAction = document.getElementById('verifyEmailAction');
    const ordersList = document.getElementById('ordersList');

    const profileResponse = await userApi.getProfile();
    const user = profileResponse.data || {};

    setFieldValueOrText(profileNameInput, user.name || '');
    setFieldValueOrText(profileEmailInput, user.email || '');
    setFieldValueOrText(profilePhoneInput, user.phone || '');
    setFieldValueOrText(profileUsernameInput, user.username || '');

    if (profileVerified) {
        const isVerified = Number(user?.is_email_verified) === 1 || user?.is_email_verified === true;
        profileVerified.textContent = isVerified ? 'Verified' : 'Pending verification';
        profileVerified.className = isVerified ? 'text-emerald-600 font-semibold' : 'text-amber-600 font-semibold';
        if (verifyEmailAction) {
            verifyEmailAction.classList.toggle('hidden', isVerified);
        }
    }

    if (ordersList) {
        const ordersResponse = await orderApi.getMy();
        const orders = Array.isArray(ordersResponse?.data) ? ordersResponse.data : [];

        ordersList.innerHTML = '';
        if (orders.length === 0) {
            const emptyItem = document.createElement('li');
            emptyItem.className = 'rounded-xl bg-slate-50 p-3 text-slate-500';
            emptyItem.textContent = 'No orders yet.';
            ordersList.appendChild(emptyItem);
            return user;
        }

        orders.slice(0, 10).forEach((order) => {
            const item = document.createElement('li');
            item.className = 'rounded-xl border border-slate-200 bg-white p-3';
            item.textContent = `${order.order_id || order.orderId} - Rs.${order.total_amount || order.totalAmount} - ${order.order_status || order.status}`;
            ordersList.appendChild(item);
        });
    }

    return user;
}
