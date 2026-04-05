(function mobileAppBootstrap() {
    const APP_STATE_EVENT = 'mobileapp:installstate';
    let deferredInstallPrompt = null;
    let isInstalled = false;

    function isNativeAppRuntime() {
        const runtimeDetector = window.appRuntimeConfig?.isNativeAppRuntime;
        if (typeof runtimeDetector === 'function') {
            return !!runtimeDetector();
        }

        const locationInfo = window.location || {};
        const protocol = String(locationInfo.protocol || '').toLowerCase();
        const hostname = String(locationInfo.hostname || '').toLowerCase();
        const port = String(locationInfo.port || '').trim();

        return protocol === 'file:'
            || !!window.Capacitor
            || ((protocol === 'http:' || protocol === 'https:') && hostname === 'localhost' && !port);
    }

    function isCustomerPwaSurface() {
        const pathname = window.location?.pathname || '/';
        return !pathname.startsWith('/admin');
    }

    function detectStandaloneMode() {
        return window.matchMedia?.('(display-mode: standalone)')?.matches || window.navigator.standalone === true;
    }

    function updateViewportHeight() {
        const viewportUnit = window.innerHeight * 0.01;
        document.documentElement.style.setProperty('--app-vh', `${viewportUnit}px`);
    }

    function bindKeyboardAssist() {
        document.addEventListener('focusin', (event) => {
            if (window.innerWidth > 768) {
                return;
            }

            const target = event.target;
            if (!(target instanceof HTMLElement)) {
                return;
            }

            if (!/^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName)) {
                return;
            }

            const scrollHost = target.closest('.modal-content, .form-card, .auth-shell__card, .reset-shell__card, main');
            window.setTimeout(() => {
                target.scrollIntoView({
                    block: 'center',
                    inline: 'nearest',
                    behavior: 'smooth'
                });

                if (scrollHost instanceof HTMLElement) {
                    scrollHost.scrollTop = Math.max(0, scrollHost.scrollTop - 12);
                }
            }, 180);
        }, { passive: true });
    }

    function updateInstallButtons() {
        const canUsePwaInstall = isCustomerPwaSurface();
        isInstalled = detectStandaloneMode();
        const canInstall = canUsePwaInstall && !isNativeAppRuntime() && !!deferredInstallPrompt && !isInstalled;

        document.documentElement.classList.toggle('is-standalone', isInstalled);
        document.documentElement.classList.toggle('can-install-app', canInstall);

        document.querySelectorAll('[data-install-app]').forEach((button) => {
            const control = button;
            control.hidden = !canInstall;
            control.disabled = !canInstall;
        });

        window.dispatchEvent(new CustomEvent(APP_STATE_EVENT, {
            detail: {
                canInstall,
                installed: isInstalled
            }
        }));
    }

    async function promptInstall() {
        if (!deferredInstallPrompt) {
            return false;
        }

        try {
            deferredInstallPrompt.prompt();
            await deferredInstallPrompt.userChoice;
        } catch (_) {
            return false;
        } finally {
            deferredInstallPrompt = null;
            updateInstallButtons();
        }

        return true;
    }

    function bindInstallButtons(root = document) {
        root.querySelectorAll('[data-install-app]').forEach((button) => {
            const control = button;
            if (control.dataset.installBound === 'true') {
                return;
            }

            control.dataset.installBound = 'true';
            control.addEventListener('click', (event) => {
                event.preventDefault();
                promptInstall();
            });
        });

        updateInstallButtons();
    }

    async function openExternalUrl(url) {
        const targetUrl = String(url || '').trim();
        if (!targetUrl) {
            return false;
        }

        const isHttpUrl = /^https?:\/\//i.test(targetUrl);
        const browserPlugin = window.Capacitor?.Plugins?.Browser;

        if (isNativeAppRuntime() && browserPlugin && isHttpUrl) {
            try {
                await browserPlugin.open({ url: targetUrl });
                return true;
            } catch (error) {
                console.warn('[Mobile App] Browser plugin open failed:', error);
            }
        }

        try {
            const opened = isHttpUrl ? window.open(targetUrl, '_blank', 'noopener,noreferrer') : null;
            if (opened || !isHttpUrl) {
                if (!isHttpUrl) {
                    window.location.href = targetUrl;
                }
                return true;
            }
        } catch (_) {
            // Fall back to assigning the location.
        }

        window.location.href = targetUrl;
        return true;
    }

    function bindExternalLinkHandling() {
        document.addEventListener('click', (event) => {
            if (!isNativeAppRuntime()) {
                return;
            }

            const link = event.target.closest('a[href]');
            if (!(link instanceof HTMLAnchorElement)) {
                return;
            }

            const rawHref = String(link.getAttribute('href') || '').trim();
            if (!rawHref || rawHref.startsWith('#')) {
                return;
            }

            const isIntentLink = /^(tel:|mailto:|sms:|geo:)/i.test(rawHref);
            const isHttpLink = /^https?:\/\//i.test(rawHref);
            if (!isIntentLink && !isHttpLink) {
                return;
            }

            let resolvedHref = rawHref;
            if (isHttpLink) {
                try {
                    const absoluteUrl = new URL(rawHref, window.location.href);
                    if (absoluteUrl.origin === window.location.origin) {
                        return;
                    }
                    resolvedHref = absoluteUrl.toString();
                } catch (_) {
                    return;
                }
            }

            event.preventDefault();
            openExternalUrl(resolvedHref).catch((error) => {
                console.warn('[Mobile App] External link open failed:', error);
            });
        }, true);
    }

    function registerServiceWorker() {
        if (!isCustomerPwaSurface() || isNativeAppRuntime() || !('serviceWorker' in navigator) || window.location.protocol === 'file:') {
            return;
        }

        window.addEventListener('load', () => {
            navigator.serviceWorker.register('/sw.js', { scope: '/' }).catch((error) => {
                console.warn('[PWA] Service worker registration failed:', error);
            });
        }, { once: true });
    }

    function init() {
        updateViewportHeight();
        bindInstallButtons();
        bindKeyboardAssist();
        bindExternalLinkHandling();
        registerServiceWorker();

        window.addEventListener('resize', updateViewportHeight, { passive: true });
        window.addEventListener('orientationchange', updateViewportHeight);
        window.visualViewport?.addEventListener('resize', updateViewportHeight, { passive: true });
        window.visualViewport?.addEventListener('scroll', updateViewportHeight, { passive: true });

        window.addEventListener('beforeinstallprompt', (event) => {
            if (!isCustomerPwaSurface()) {
                return;
            }

            event.preventDefault();
            deferredInstallPrompt = event;
            updateInstallButtons();
        });

        window.addEventListener('appinstalled', () => {
            deferredInstallPrompt = null;
            isInstalled = true;
            updateInstallButtons();
        });
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', init, { once: true });
    } else {
        init();
    }

    window.mobileAppShell = {
        bindInstallButtons,
        openExternalUrl,
        promptInstall,
        refreshInstallButtons: updateInstallButtons
    };
})();
