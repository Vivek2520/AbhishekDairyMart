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
const AUTH_SYNC_KEY = 'auth_session_sync';
const AUTH_REDIRECT_FLAG = 'authRedirect';

let logoutTimer = null;
let authMenuEventsBound = false;
let authSyncEventsBound = false;

function normalizePath(pathname = '/') {
    const lowered = String(pathname || '/').trim().toLowerCase();
    if (!lowered || lowered === '/') return '/';
    return lowered.replace(/\/+$/, '') || '/';
}

function getPathname() {
    return normalizePath(window.location.pathname || '/');
}

function getCurrentLocationPath() {
    return `${window.location.pathname}${window.location.search}${window.location.hash}`;
}

function isAuthPath(pathname = '/') {
    const normalized = normalizePath(pathname);
    return AUTH_PAGES.has(normalized)
        || /\/(?:login|signup|forgot-password|reset-password)(?:\.html)?$/i.test(normalized);
}

function resolvePublicPageUrl(page = 'home') {
    const normalized = String(page || 'home').trim().toLowerCase();
    const fileName = (!normalized || normalized === 'home' || normalized === 'index' || normalized === 'index.html')
        ? 'index.html'
        : `${normalized.replace(/\.html$/, '')}.html`;

    if (window.location.protocol === 'file:') {
        return fileName;
    }

    try {
        return new URL(fileName, window.location.href).pathname;
    } catch (_) {
        return fileName;
    }
}

function isAuthPage() {
    return isAuthPath(getPathname());
}

function hasAuthRedirectHint() {
    return new URLSearchParams(window.location.search).get(AUTH_REDIRECT_FLAG) === '1';
}

function clearAuthRedirectHint() {
    if (!hasAuthRedirectHint() || typeof window.history?.replaceState !== 'function') {
        return;
    }

    try {
        const nextUrl = new URL(window.location.href);
        nextUrl.searchParams.delete(AUTH_REDIRECT_FLAG);
        window.history.replaceState(
            window.history.state,
            document.title,
            `${nextUrl.pathname}${nextUrl.search}${nextUrl.hash}`
        );
    } catch (_) {
        // Ignore URL rewrite issues and keep the current page state.
    }
}

function isAuthReferrer() {
    if (!document.referrer) return false;

    try {
        const referrerUrl = new URL(document.referrer, window.location.href);
        return isAuthPath(referrerUrl.pathname);
    } catch (_) {
        return false;
    }
}

function shouldRecoverMissingSession() {
    return hasAuthRedirectHint() || isAuthReferrer();
}

function getFallbackExpiresAt(hours = 24) {
    return new Date(Date.now() + hours * 60 * 60 * 1000).toISOString();
}

function syncBodyModalState() {
    const hasOpenModal = !!document.querySelector('.modal.active');
    document.body.style.overflow = hasOpenModal ? 'hidden' : '';
}

function normalizeRole(role = 'user') {
    const normalized = String(role || 'user').trim().toLowerCase();
    return normalized || 'user';
}

function isEmailVerified(user = {}) {
    return Number(user?.is_email_verified) === 1 || user?.is_email_verified === true;
}

function getUserDisplayName(user = {}) {
    const emailName = String(user?.email || '').trim().split('@')[0];
    return String(user?.name || user?.username || emailName || 'My Account').trim();
}

function getUserSupportText(user = {}) {
    const email = String(user?.email || '').trim();
    if (email) return email;

    const username = String(user?.username || '').trim();
    if (username) return `@${username}`;

    return 'Signed in customer';
}

function getUserRoleLabel(user = {}) {
    const role = normalizeRole(user?.role);
    if (role === 'super_admin') return 'Super Admin';
    if (role === 'admin') return 'Admin';
    return 'Customer';
}

function getUserInitials(user = {}) {
    const parts = getUserDisplayName(user)
        .split(/\s+/)
        .map((part) => part.trim())
        .filter(Boolean);

    if (parts.length === 0) {
        return 'AC';
    }

    if (parts.length === 1) {
        return parts[0].slice(0, 2).toUpperCase();
    }

    return `${parts[0][0] || ''}${parts[parts.length - 1][0] || ''}`.toUpperCase();
}

function createIcon(className) {
    const icon = document.createElement('i');
    icon.className = className;
    icon.setAttribute('aria-hidden', 'true');
    return icon;
}

function createAvatar(user = {}, large = false) {
    const avatar = document.createElement('span');
    avatar.className = `auth-avatar${large ? ' auth-avatar--large' : ''}`;
    avatar.textContent = getUserInitials(user);
    avatar.setAttribute('aria-hidden', 'true');
    return avatar;
}

function createGuestAvatar(large = false) {
    const avatar = document.createElement('span');
    avatar.className = `auth-avatar auth-avatar--guest${large ? ' auth-avatar--large' : ''}`;
    avatar.appendChild(createIcon('fa-regular fa-user'));
    avatar.setAttribute('aria-hidden', 'true');
    return avatar;
}

function createStatusPill(label, tone = 'neutral') {
    const pill = document.createElement('span');
    pill.className = `auth-status-pill auth-status-pill--${tone}`;
    pill.textContent = label;
    return pill;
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

function createHomeActionButton(label, action, variant = 'secondary', iconClass = 'fa-regular fa-circle-user', fullWidth = false) {
    const button = document.createElement('button');
    button.type = 'button';
    button.dataset.authAction = action;
    button.className = [
        'auth-home-cta',
        `auth-home-cta--${variant}`,
        fullWidth ? 'auth-home-cta--block' : ''
    ].join(' ').trim();

    const iconWrap = document.createElement('span');
    iconWrap.className = 'auth-home-cta__icon';
    iconWrap.appendChild(createIcon(iconClass));

    const labelNode = document.createElement('span');
    labelNode.textContent = label;

    button.append(iconWrap, labelNode);
    return button;
}

function createHomeMenuItem(label, action, iconClass, tone = 'neutral', fullWidth = false) {
    const button = document.createElement('button');
    button.type = 'button';
    button.dataset.authAction = action;
    if (!fullWidth) {
        button.setAttribute('role', 'menuitem');
    }
    button.className = [
        'auth-menu-item',
        tone === 'danger' ? 'auth-menu-item--danger' : '',
        fullWidth ? 'auth-menu-item--block' : ''
    ].join(' ').trim();

    const content = document.createElement('span');
    content.className = 'auth-menu-item__content';
    content.appendChild(createIcon(iconClass));

    const text = document.createElement('span');
    text.textContent = label;
    content.appendChild(text);

    button.appendChild(content);
    button.appendChild(createIcon('fa-solid fa-chevron-right auth-menu-item__arrow'));
    return button;
}

function createMenuBadges(user = {}) {
    const badges = document.createElement('div');
    badges.className = 'auth-menu-badges';
    badges.appendChild(createStatusPill(getUserRoleLabel(user), normalizeRole(user?.role) === 'user' ? 'neutral' : 'accent'));
    badges.appendChild(createStatusPill(isEmailVerified(user) ? 'Verified' : 'Email Pending', isEmailVerified(user) ? 'success' : 'warning'));
    return badges;
}

function createMenuSummary(user = {}, compact = false) {
    const summary = document.createElement('div');
    summary.className = compact ? 'auth-menu-summary auth-menu-summary--compact' : 'auth-menu-summary';

    summary.appendChild(createAvatar(user, true));

    const meta = document.createElement('div');
    meta.className = 'auth-menu-summary__meta';

    const title = document.createElement('p');
    title.className = compact ? 'auth-menu-summary__title auth-menu-summary__title--compact' : 'auth-menu-summary__title';
    title.textContent = getUserDisplayName(user);

    const support = document.createElement('p');
    support.className = 'auth-menu-summary__support';
    support.textContent = getUserSupportText(user);

    meta.append(title, support, createMenuBadges(user));
    summary.appendChild(meta);
    return summary;
}

function createMenuDetailRow(iconClass, label, value) {
    const row = document.createElement('div');
    row.className = 'auth-menu-detail';

    const icon = createIcon(iconClass);
    icon.classList.add('auth-menu-detail__icon');

    const meta = document.createElement('div');
    meta.className = 'auth-menu-detail__meta';

    const labelNode = document.createElement('p');
    labelNode.className = 'auth-menu-detail__label';
    labelNode.textContent = label;

    const valueNode = document.createElement('p');
    valueNode.className = 'auth-menu-detail__value';
    valueNode.textContent = value;

    meta.append(labelNode, valueNode);
    row.append(icon, meta);
    return row;
}

function createUserDetailRows(user = {}) {
    const details = document.createElement('div');
    details.className = 'auth-menu-details';

    const email = String(user?.email || '').trim();
    const phone = String(user?.phone || '').trim();

    if (email) {
        details.appendChild(createMenuDetailRow('fa-regular fa-envelope', 'Email', email));
    }

    if (phone) {
        details.appendChild(createMenuDetailRow('fa-solid fa-phone', 'Phone', phone));
    }

    return details;
}

function createGuestMenuIntro() {
    const intro = document.createElement('div');
    intro.className = 'auth-menu-intro';

    const meta = document.createElement('div');
    meta.className = 'auth-menu-intro__meta';

    const title = document.createElement('p');
    title.className = 'auth-menu-intro__title';
    title.textContent = 'Guest account';

    const copy = document.createElement('p');
    copy.className = 'auth-menu-intro__copy';
    copy.textContent = 'Sign in to view your profile details, order history, and faster checkout options.';

    meta.append(title, copy);
    intro.append(createGuestAvatar(true), meta);
    return intro;
}

function createGuestMenuActions() {
    const actions = document.createElement('div');
    actions.className = 'auth-menu-actions';
    const loginButton = createActionButton('Sign In', 'open-login', 'primary', true);
    const signupButton = createActionButton('Create Account', 'open-register', 'neutral', true);
    loginButton.setAttribute('role', 'menuitem');
    signupButton.setAttribute('role', 'menuitem');
    actions.append(loginButton, signupButton);
    return actions;
}

function createHomeGuestUi(isMobile) {
    const wrapper = document.createElement('div');
    wrapper.className = isMobile ? 'auth-home-shell auth-home-shell--mobile' : 'auth-home-shell';

    if (isMobile) {
        const card = document.createElement('div');
        card.className = 'auth-mobile-card';

        const eyebrow = document.createElement('p');
        eyebrow.className = 'auth-mobile-card__eyebrow';
        eyebrow.textContent = 'Guest account';

        const message = document.createElement('p');
        message.className = 'auth-mobile-card__message';
        message.textContent = 'Sign in to manage your profile, track recent orders, and speed up checkout.';

        const actions = document.createElement('div');
        actions.className = 'auth-mobile-card__actions';
        actions.appendChild(createHomeActionButton('Sign In', 'open-login', 'secondary', 'fa-regular fa-circle-user', true));
        actions.appendChild(createHomeActionButton('Create Account', 'open-register', 'primary', 'fa-solid fa-user-plus', true));

        card.append(eyebrow, message, actions);
        wrapper.appendChild(card);
        return wrapper;
    }

    wrapper.appendChild(createHomeActionButton('Sign In', 'open-login', 'secondary', 'fa-regular fa-circle-user'));
    wrapper.appendChild(createHomeActionButton('Create Account', 'open-register', 'primary', 'fa-solid fa-user-plus'));
    return wrapper;
}

function createDesktopUserMenu(user = {}) {
    const menu = document.createElement('div');
    menu.className = 'auth-user-menu';
    menu.dataset.authMenu = 'desktop';

    const panelId = 'authDesktopMenuPanel';
    const trigger = document.createElement('button');
    trigger.type = 'button';
    trigger.className = 'auth-menu-trigger';
    trigger.dataset.authMenuToggle = panelId;
    trigger.setAttribute('aria-expanded', 'false');
    trigger.setAttribute('aria-haspopup', 'menu');
    trigger.setAttribute('aria-controls', panelId);

    const meta = document.createElement('span');
    meta.className = 'auth-trigger-meta';

    const eyebrow = document.createElement('span');
    eyebrow.className = 'auth-trigger-meta__eyebrow';
    eyebrow.textContent = 'My Account';

    const name = document.createElement('span');
    name.className = 'auth-trigger-meta__name';
    name.textContent = getUserDisplayName(user);

    meta.append(eyebrow, name);
    trigger.append(createAvatar(user), meta, createIcon('fa-solid fa-chevron-down auth-trigger-chevron'));

    const panel = document.createElement('div');
    panel.id = panelId;
    panel.hidden = true;
    panel.dataset.authMenuPanel = panelId;
    panel.className = 'auth-menu-panel';
    panel.setAttribute('role', 'menu');
    panel.setAttribute('aria-label', 'Account menu');

    const items = document.createElement('div');
    items.className = 'auth-menu-items';
    items.appendChild(createHomeMenuItem('My Profile', 'open-profile', 'fa-regular fa-id-card'));
    items.appendChild(createHomeMenuItem('My Orders', 'open-orders', 'fa-solid fa-bag-shopping'));
    items.appendChild(createHomeMenuItem('Logout', 'logout', 'fa-solid fa-right-from-bracket', 'danger'));

    const footer = document.createElement('p');
    footer.className = 'auth-menu-footer';
    footer.textContent = 'Your account stays synced after refresh using the active session.';

    panel.append(createMenuSummary(user), items, footer);
    menu.append(trigger, panel);
    return menu;
}

function createHeaderProfileMenu(user = null) {
    const menu = document.createElement('div');
    menu.className = 'auth-user-menu auth-user-menu--header';
    menu.dataset.authMenu = 'home-header';

    const panelId = user ? 'authHeaderProfilePanel' : 'authHeaderGuestPanel';
    const trigger = document.createElement('button');
    trigger.type = 'button';
    trigger.className = [
        'auth-menu-trigger',
        'auth-menu-trigger--icon',
        user ? 'auth-menu-trigger--logged' : 'auth-menu-trigger--guest'
    ].join(' ').trim();
    trigger.dataset.authMenuToggle = panelId;
    trigger.setAttribute('aria-expanded', 'false');
    trigger.setAttribute('aria-haspopup', 'menu');
    trigger.setAttribute('aria-controls', panelId);
    trigger.setAttribute('aria-label', user ? `${getUserDisplayName(user)} account menu` : 'Open account menu');
    trigger.title = user ? `${getUserDisplayName(user)} account menu` : 'Open account menu';
    trigger.appendChild(user ? createAvatar(user) : createGuestAvatar());

    const panel = document.createElement('div');
    panel.id = panelId;
    panel.hidden = true;
    panel.dataset.authMenuPanel = panelId;
    panel.className = 'auth-menu-panel';
    panel.setAttribute('role', 'menu');
    panel.setAttribute('aria-label', user ? 'User account menu' : 'Guest account menu');

    if (user) {
        panel.appendChild(createMenuSummary(user));

        const details = createUserDetailRows(user);
        if (details.childElementCount > 0) {
            panel.appendChild(details);
        }

        const items = document.createElement('div');
        items.className = 'auth-menu-items';
        items.appendChild(createHomeMenuItem('My Profile', 'open-profile', 'fa-regular fa-id-card'));
        items.appendChild(createHomeMenuItem('My Orders', 'open-orders', 'fa-solid fa-bag-shopping'));
        items.appendChild(createHomeMenuItem('Logout', 'logout', 'fa-solid fa-right-from-bracket', 'danger'));
        panel.appendChild(items);

        const footer = document.createElement('p');
        footer.className = 'auth-menu-footer';
        footer.textContent = 'Your account stays synced after refresh using the active session.';
        panel.appendChild(footer);
    } else {
        panel.append(createGuestMenuIntro(), createGuestMenuActions());
    }

    menu.append(trigger, panel);
    return menu;
}

function createMobileUserPanel(user = {}) {
    const wrapper = document.createElement('div');
    wrapper.className = 'auth-home-shell auth-home-shell--mobile';

    const card = document.createElement('div');
    card.className = 'auth-mobile-card auth-mobile-card--user';

    const headline = document.createElement('p');
    headline.className = 'auth-mobile-card__eyebrow';
    headline.textContent = 'Signed in';

    const message = document.createElement('p');
    message.className = 'auth-mobile-card__message';
    message.textContent = 'Open your account to review profile details, recent orders, and session controls.';

    const actions = document.createElement('div');
    actions.className = 'auth-mobile-card__actions';
    actions.appendChild(createHomeMenuItem('My Profile', 'open-profile', 'fa-regular fa-id-card', 'neutral', true));
    actions.appendChild(createHomeMenuItem('My Orders', 'open-orders', 'fa-solid fa-bag-shopping', 'neutral', true));
    actions.appendChild(createHomeMenuItem('Logout', 'logout', 'fa-solid fa-right-from-bracket', 'danger', true));

    card.append(headline, createMenuSummary(user, true), message, actions);
    wrapper.appendChild(card);
    return wrapper;
}

function setAuthMenuState(menu, isOpen) {
    if (!menu) return;

    const toggle = menu.querySelector('[data-auth-menu-toggle]');
    const panel = menu.querySelector('[data-auth-menu-panel]');

    if (toggle) {
        toggle.setAttribute('aria-expanded', isOpen ? 'true' : 'false');
    }

    if (panel) {
        panel.hidden = !isOpen;
    }
}

function closeAuthMenus(exceptMenu = null) {
    document.querySelectorAll('[data-auth-menu]').forEach((menu) => {
        if (menu === exceptMenu) return;
        setAuthMenuState(menu, false);
    });
}

function bindAuthMenuInteractions() {
    if (authMenuEventsBound) return;
    authMenuEventsBound = true;

    document.addEventListener('click', (event) => {
        const toggle = event.target.closest('[data-auth-menu-toggle]');
        if (toggle) {
            const menu = toggle.closest('[data-auth-menu]');
            const isOpen = toggle.getAttribute('aria-expanded') === 'true';
            closeAuthMenus(menu);
            setAuthMenuState(menu, !isOpen);
            return;
        }

        const clickedMenuAction = event.target.closest('[data-auth-menu-panel] [data-auth-action]');
        if (clickedMenuAction) {
            closeAuthMenus();
            return;
        }

        if (!event.target.closest('[data-auth-menu]')) {
            closeAuthMenus();
        }
    });

    document.addEventListener('keydown', (event) => {
        if (event.key === 'Escape') {
            closeAuthMenus();
        }
    });

    window.addEventListener('resize', () => {
        if (window.innerWidth < 768) {
            closeAuthMenus();
        }
    });
}

function renderHomeAuthState(container, isMobile, user = null) {
    container.innerHTML = '';

    if (isMobile) {
        container.className = 'block';
        container.hidden = false;
        container.appendChild(user ? createMobileUserPanel(user) : createHomeGuestUi(true));
        return;
    }

    container.className = 'flex items-center';
    container.hidden = false;
    container.appendChild(createHeaderProfileMenu(user));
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
        const response = await userApi.validateToken({ suppressErrorLog: true });
        const nextSession = {
            token: currentSession?.token || null,
            expiresAt: response?.session?.expiresAt || currentSession?.expiresAt || getFallbackExpiresAt(24),
            user: response?.data || currentSession?.user || null,
            rememberMe: currentSession?.rememberMe ?? true
        };

        saveAuthSession(nextSession);
        scheduleAutoLogout({ redirectAfterExpire: !isHomePage() && !isAuthPage() });
        return nextSession;
    } catch (error) {
        const message = String(error?.message || '').toLowerCase();
        const isRecoverableNetworkIssue = (
            message.includes('network') ||
            message.includes('timeout') ||
            message.includes('unable to connect') ||
            message.includes('failed to fetch') ||
            message.includes('load failed')
        );

        if (isRecoverableNetworkIssue && currentSession) {
            scheduleAutoLogout({ redirectAfterExpire: !isHomePage() && !isAuthPage() });
            return currentSession;
        }

        clearAuthSession();
        return null;
    }
}

function normalizeReturnToPath(returnTo, fallback = '/') {
    const candidate = String(returnTo || '').trim();
    if (!candidate || !candidate.startsWith('/')) return fallback;

    try {
        const url = new URL(candidate, window.location.origin);
        return isAuthPath(url.pathname)
            ? fallback
            : `${url.pathname}${url.search}${url.hash}`;
    } catch (_) {
        return fallback;
    }
}

function buildAuthPageUrl(page = 'login', options = {}) {
    const config = typeof options === 'string'
        ? { returnTo: options }
        : (options || {});
    const returnTo = normalizeReturnToPath(
        config.returnTo || getCurrentLocationPath(),
        '/'
    );
    const params = new URLSearchParams({ returnTo });

    if (config.reason) {
        params.set('reason', String(config.reason));
    }

    return `${resolvePublicPageUrl(page)}?${params.toString()}`;
}

function notifyAuthStateChanged(state, session = getAuthSession()) {
    const detail = {
        state,
        session,
        timestamp: Date.now()
    };

    try {
        window.dispatchEvent(new CustomEvent('auth:changed', { detail }));
    } catch (_) {
        // Ignore custom event errors in older browsers.
    }

    try {
        localStorage.setItem(AUTH_SYNC_KEY, JSON.stringify(detail));
    } catch (_) {
        // Ignore storage quota/private mode errors.
    }
}

function bindAuthSyncEvents() {
    if (authSyncEventsBound) return;
    authSyncEventsBound = true;

    window.addEventListener('auth:changed', () => {
        updateAuthUI({ validateSession: true }).catch(() => {
            // Keep the current auth UI if a background refresh fails.
        });
    });

    window.addEventListener('storage', (event) => {
        if (event.key !== AUTH_SYNC_KEY && event.key !== 'auth_session') {
            return;
        }

        updateAuthUI({ validateSession: true }).catch(() => {
            // Keep the current auth UI if a background refresh fails.
        });
    });

    window.addEventListener('pageshow', () => {
        if (!document.getElementById('authArea') && !document.getElementById('authAreaMobile')) {
            return;
        }

        updateAuthUI({ validateSession: true }).catch(() => {
            // Ignore transient sync issues during page restoration.
        });
    });
}

function renderAuthContainers(session = null) {
    const containers = [
        document.getElementById('authArea'),
        document.getElementById('authAreaMobile')
    ];

    containers.forEach((container) => {
        if (!container) return;

        const isMobile = container.id === 'authAreaMobile';
        container.innerHTML = '';
        container.hidden = false;

        if (isHomePage()) {
            renderHomeAuthState(container, isMobile, session?.user || null);
            return;
        }

        container.className = isMobile ? 'flex flex-col py-4 px-4 space-y-2' : 'flex items-center gap-3';

        if (session?.user) {
            const profileName = session.user.name || session.user.username || 'Profile';
            container.appendChild(createPageLink(profileName, resolvePublicPageUrl('profile')));
            const logoutButton = createActionButton('Logout', 'logout', 'danger', isMobile);
            logoutButton.addEventListener('click', () => {
                logoutUser({ redirectAfterLogout: true });
            });
            container.appendChild(logoutButton);
        } else {
            container.appendChild(createPageLink('Login', resolvePublicPageUrl('login')));
            container.appendChild(createPageLink('Register', resolvePublicPageUrl('signup')));
        }
    });

    bindAuthMenuInteractions();
}

export function redirectToLogin(options = {}) {
    window.location.href = buildAuthPageUrl('login', options);
}

export function redirectToSignup(options = {}) {
    window.location.href = buildAuthPageUrl('signup', options);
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
        return normalizeReturnToPath(decodeURIComponent(raw), defaultUrl);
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
        notifyAuthStateChanged('signed_out', null);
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
    notifyAuthStateChanged('token_updated', getAuthSession());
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
    notifyAuthStateChanged('signed_in', getAuthSession());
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
    notifyAuthStateChanged('signed_out', null);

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
        window.location.href = resolvePublicPageUrl('home');
    }
}

export async function ensureAuthenticated({ redirectIfMissing = true } = {}) {
    if (!isAuthenticatedSession()) {
        try {
            const response = await userApi.validateToken({ suppressErrorLog: true });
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

export async function updateAuthUI({ validateSession = true } = {}) {
    bindAuthSyncEvents();

    const cachedSession = getAuthSession();
    renderAuthContainers(cachedSession);

    if (!validateSession) {
        clearAuthRedirectHint();
        return cachedSession;
    }

    if (!cachedSession && !shouldRecoverMissingSession()) {
        clearAuthRedirectHint();
        return cachedSession;
    }

    const validatedSession = await validateStoredSession();
    renderAuthContainers(validatedSession);
    clearAuthRedirectHint();
    return validatedSession;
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
