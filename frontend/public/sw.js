const SHELL_CACHE = 'abhishek-dairy-shell-v3';
const PAGE_CACHE = 'abhishek-dairy-pages-v3';
const ASSET_CACHE = 'abhishek-dairy-assets-v3';

const CUSTOMER_SHELL_ASSETS = [
    '/',
    '/index.html',
    '/login.html',
    '/signup.html',
    '/forgot-password.html',
    '/reset-password.html',
    '/profile.html',
    '/offline.html',
    '/assets/css/fonts.css',
    '/assets/css/tailwind.css',
    '/manifest.json',
    '/assets/css/customer-mobile.css',
    '/assets/icons/fontawesome/css/all.min.css',
    '/assets/icons/fontawesome/webfonts/fa-brands-400.woff2',
    '/assets/icons/fontawesome/webfonts/fa-regular-400.woff2',
    '/assets/icons/fontawesome/webfonts/fa-solid-900.woff2',
    '/assets/icons/fontawesome/webfonts/fa-v4compatibility.woff2',
    '/assets/fonts/inter/inter-latin-300-normal.woff2',
    '/assets/fonts/inter/inter-latin-400-normal.woff2',
    '/assets/fonts/inter/inter-latin-500-normal.woff2',
    '/assets/fonts/inter/inter-latin-600-normal.woff2',
    '/assets/fonts/inter/inter-latin-700-normal.woff2',
    '/assets/fonts/inter/inter-latin-800-normal.woff2',
    '/assets/fonts/outfit/outfit-latin-400-normal.woff2',
    '/assets/fonts/outfit/outfit-latin-500-normal.woff2',
    '/assets/fonts/outfit/outfit-latin-600-normal.woff2',
    '/assets/fonts/outfit/outfit-latin-700-normal.woff2',
    '/assets/fonts/outfit/outfit-latin-800-normal.woff2',
    '/assets/images/placeholder-product.svg',
    '/assets/js/appConfig.js',
    '/assets/js/mobileApp.js',
    '/assets/js/runtimeConfig.js',
    '/assets/js/init.js',
    '/assets/js/homePageController.js',
    '/assets/js/authHelpers.js',
    '/assets/js/authPages.js',
    '/assets/js/appState.js',
    '/assets/js/uiManager.js',
    '/assets/js/services/api.js',
    '/assets/js/services/authSession.js',
    '/assets/js/services/cart.js',
    '/assets/js/components/productCard.js',
    '/assets/pwa/icon-192.png',
    '/assets/pwa/icon-512.png',
    '/assets/pwa/apple-touch-icon.png'
];

const CUSTOMER_NAVIGATION_FALLBACKS = {
    '/': '/index.html',
    '/index.html': '/index.html',
    '/login': '/login.html',
    '/login.html': '/login.html',
    '/signup': '/signup.html',
    '/signup.html': '/signup.html',
    '/forgot-password': '/forgot-password.html',
    '/forgot-password.html': '/forgot-password.html',
    '/reset-password': '/reset-password.html',
    '/reset-password.html': '/reset-password.html',
    '/profile': '/profile.html',
    '/profile.html': '/profile.html'
};

function isAdminPath(pathname = '/') {
    return pathname === '/admin' || pathname.startsWith('/admin/');
}

function isApiRequest(url) {
    return url.pathname.startsWith('/api/');
}

function getCustomerNavigationFallback(pathname = '/') {
    return CUSTOMER_NAVIGATION_FALLBACKS[pathname] || null;
}

function isCacheableResponse(response) {
    return !!response && (response.ok || response.type === 'opaque');
}

async function cacheResponse(cacheName, cacheKey, response) {
    if (!isCacheableResponse(response)) {
        return;
    }

    const cache = await caches.open(cacheName);
    await cache.put(cacheKey, response.clone());
}

function isLocalStaticAssetRequest(url, request) {
    if (url.origin !== self.location.origin) {
        return false;
    }

    if (request.mode === 'navigate' || isAdminPath(url.pathname) || isApiRequest(url)) {
        return false;
    }

    return url.pathname === '/manifest.json'
        || url.pathname === '/offline.html'
        || url.pathname.startsWith('/assets/');
}

self.addEventListener('install', (event) => {
    event.waitUntil((async () => {
        const cache = await caches.open(SHELL_CACHE);

        await Promise.all(CUSTOMER_SHELL_ASSETS.map(async (assetUrl) => {
            try {
                await cache.add(new Request(assetUrl, { cache: 'reload' }));
            } catch (_) {
                // Keep install resilient if a non-critical asset is temporarily unavailable.
            }
        }));

        await self.skipWaiting();
    })());
});

self.addEventListener('activate', (event) => {
    event.waitUntil((async () => {
        const validCaches = new Set([SHELL_CACHE, PAGE_CACHE, ASSET_CACHE]);
        const cacheKeys = await caches.keys();

        await Promise.all(cacheKeys
            .filter((key) => !validCaches.has(key))
            .map((key) => caches.delete(key)));

        if (self.registration.navigationPreload) {
            await self.registration.navigationPreload.enable().catch(() => {
                // Ignore browsers that reject navigation preload.
            });
        }

        await self.clients.claim();
    })());
});

async function handleCustomerNavigation(event) {
    const { request } = event;
    const requestUrl = new URL(request.url);
    const fallbackUrl = getCustomerNavigationFallback(requestUrl.pathname);
    const preloadResponse = await event.preloadResponse;

    try {
        const networkResponse = preloadResponse || await fetch(request);

        if (networkResponse?.ok && fallbackUrl) {
            await cacheResponse(PAGE_CACHE, fallbackUrl, networkResponse);
        }

        return networkResponse;
    } catch (_) {
        if (fallbackUrl) {
            const cachedPage = await caches.match(fallbackUrl);
            if (cachedPage) {
                return cachedPage;
            }
        }

        return (await caches.match('/offline.html')) || Response.error();
    }
}

async function handleLocalStaticAsset(request) {
    const cachedResponse = await caches.match(request);

    const networkFetch = fetch(request).then(async (networkResponse) => {
        if (isCacheableResponse(networkResponse)) {
            await cacheResponse(ASSET_CACHE, request, networkResponse);
        }

        return networkResponse;
    }).catch(() => null);

    return cachedResponse || (await networkFetch) || Response.error();
}

self.addEventListener('fetch', (event) => {
    const { request } = event;

    if (request.method !== 'GET') {
        return;
    }

    const requestUrl = new URL(request.url);

    if (isApiRequest(requestUrl) || isAdminPath(requestUrl.pathname)) {
        return;
    }

    if (request.mode === 'navigate' && requestUrl.origin === self.location.origin) {
        const fallbackUrl = getCustomerNavigationFallback(requestUrl.pathname);
        if (fallbackUrl) {
            event.respondWith(handleCustomerNavigation(event));
        }
        return;
    }

    if (isLocalStaticAssetRequest(requestUrl, request)) {
        event.respondWith(handleLocalStaticAsset(request));
        return;
    }
});
