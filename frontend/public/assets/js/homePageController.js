import { cart } from './services/cart.js';
import { couponApi, orderApi, storeApi, userApi } from './services/api.js';
import {
    applyLoginSession,
    ensureAuthenticated,
    getCurrentUser,
    hideModal,
    loadProfileIntoModal,
    logoutUser,
    redirectToLogin,
    redirectToSignup,
    showModal,
    updateAuthUI
} from './authHelpers.js';

const DEFAULT_STORE_CONFIG = {
    whatsappPhone: '917879355368',
    shippingCharge: 50,
    freeShippingAbove: 299,
    storeName: 'Abhishek Dairy & General Store',
    storePhone: '7879355368'
};

const registerState = {
    otpEmail: '',
    otpRequested: false,
    otpVerified: false
};

let cartUnsubscribe = null;
let storeConfig = { ...DEFAULT_STORE_CONFIG };
let activeDockSection = 'home';

function byId(id) {
    return document.getElementById(id);
}

function ensureToastContainer() {
    let container = byId('homeToastContainer');
    if (container) return container;

    container = document.createElement('div');
    container.id = 'homeToastContainer';
    container.className = 'fixed right-4 top-4 z-[1200] flex w-[min(24rem,calc(100vw-2rem))] flex-col gap-3';
    document.body.appendChild(container);
    return container;
}

function showToast(message, type = 'info') {
    const container = ensureToastContainer();
    const toast = document.createElement('div');
    const tone = type === 'success'
        ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
        : type === 'error'
            ? 'border-rose-200 bg-rose-50 text-rose-700'
            : type === 'warning'
                ? 'border-amber-200 bg-amber-50 text-amber-800'
                : 'border-sky-200 bg-white text-slate-700';

    toast.className = `rounded-2xl border px-4 py-3 text-sm font-medium shadow-lg ${tone}`;
    toast.textContent = message;
    container.appendChild(toast);

    setTimeout(() => {
        toast.remove();
    }, 3200);
}

function setFormMessage(elementId, message = '', type = 'info') {
    const element = byId(elementId);
    if (!element) return;

    if (!message) {
        element.className = 'hidden rounded-2xl border px-3 py-2 text-sm';
        element.textContent = '';
        return;
    }

    const tone = type === 'success'
        ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
        : type === 'error'
            ? 'border-rose-200 bg-rose-50 text-rose-700'
            : type === 'warning'
                ? 'border-amber-200 bg-amber-50 text-amber-800'
                : 'border-sky-200 bg-sky-50 text-sky-800';

    element.className = `rounded-2xl border px-3 py-2 text-sm ${tone}`;
    element.textContent = message;
}

function getOtpDispatchState(result, sentFallbackMessage = 'OTP sent to your email.') {
    const delivery = result?.data?.delivery || {};
    const deliverySent = delivery?.sent === true;
    const debugOtp = String(result?.data?.debugOtp || '').trim();
    const reason = String(delivery?.reason || '').trim();

    if (deliverySent) {
        return {
            deliverySent: true,
            message: result?.message || sentFallbackMessage,
            toastType: 'success'
        };
    }

    const baseMessage = String(
        result?.message || 'OTP generated, but email delivery is not configured on this server.'
    ).trim();
    const parts = [baseMessage];

    if (reason && !baseMessage.toLowerCase().includes(reason.toLowerCase())) {
        parts.push(reason);
    }

    if (debugOtp) {
        parts.push(`Dev OTP: ${debugOtp}`);
    }

    return {
        deliverySent: false,
        message: parts.join(' '),
        toastType: 'warning'
    };
}

function parsePrice(value) {
    if (typeof value === 'number') return value;
    return parseFloat(String(value || '').replace('₹', '')) || 0;
}

function formatCurrency(value) {
    return `₹${Math.round(Number(value || 0))}`;
}

function normalizeStoreSettings(settings = {}) {
    return {
        whatsappPhone: String(settings.whatsappPhone || DEFAULT_STORE_CONFIG.whatsappPhone).replace(/\D/g, ''),
        shippingCharge: Number(settings.shippingCharge ?? DEFAULT_STORE_CONFIG.shippingCharge),
        freeShippingAbove: Number(settings.freeShippingAbove ?? DEFAULT_STORE_CONFIG.freeShippingAbove),
        storeName: String(settings.storeName || DEFAULT_STORE_CONFIG.storeName),
        storePhone: String(settings.storePhone || DEFAULT_STORE_CONFIG.storePhone)
    };
}

function updateStoreContactLinks() {
    const whatsappPhone = storeConfig.whatsappPhone || DEFAULT_STORE_CONFIG.whatsappPhone;
    document.querySelectorAll('a[href*="wa.me/"]').forEach((link) => {
        link.href = `https://wa.me/${whatsappPhone}`;
    });

    const phoneHref = `tel:${String(storeConfig.storePhone || DEFAULT_STORE_CONFIG.storePhone).replace(/\D/g, '')}`;
    document.querySelectorAll('a[href^="tel:"]').forEach((link) => {
        link.href = phoneHref;
    });
}

async function loadStoreSettings() {
    try {
        const response = await storeApi.getSettings();
        storeConfig = normalizeStoreSettings(response?.data || {});
    } catch (error) {
        storeConfig = { ...DEFAULT_STORE_CONFIG };
    }

    cart.setConfig({
        deliveryCharge: storeConfig.shippingCharge,
        minOrderAmount: storeConfig.freeShippingAbove
    });
    updateStoreContactLinks();
}

function closeModal(id) {
    hideModal(id);
}

function openModal(id) {
    showModal(id);
}

function toggleMobileMenu(forceOpen = null) {
    const menu = byId('mobileMenu');
    const toggle = byId('menuToggle');
    const backdrop = byId('mobileMenuBackdrop');
    if (!menu || !toggle) return;

    const willOpen = typeof forceOpen === 'boolean' ? forceOpen : menu.classList.contains('hidden');
    menu.classList.toggle('hidden', !willOpen);
    menu.classList.toggle('is-open', willOpen);
    toggle.setAttribute('aria-expanded', willOpen ? 'true' : 'false');
    menu.setAttribute('aria-hidden', willOpen ? 'false' : 'true');
    backdrop?.classList.toggle('active', willOpen);
    document.body.classList.toggle('app-menu-open', willOpen);
}

function prefillCustomerDetails() {
    const user = getCurrentUser();
    if (!user) return;

    const nameInput = byId('customerName');
    const phoneInput = byId('customerPhone');

    if (nameInput && !nameInput.value.trim()) {
        nameInput.value = user.name || '';
    }
    if (phoneInput && !phoneInput.value.trim()) {
        phoneInput.value = user.phone || '';
    }
}

function buildCheckoutReturnUrl() {
    const url = new URL(window.location.href);
    url.searchParams.set('openCart', '1');
    url.searchParams.set('checkout', '1');
    return `${url.pathname}${url.search}${url.hash}`;
}

function buildCurrentPageReturnUrl() {
    return `${window.location.pathname}${window.location.search}${window.location.hash}`;
}

function handlePostLoginCheckoutReturn() {
    const params = new URLSearchParams(window.location.search);
    const shouldResumeCheckout = params.get('openCart') === '1' || params.get('checkout') === '1';

    if (!shouldResumeCheckout) {
        return;
    }

    const nextParams = new URLSearchParams(window.location.search);
    nextParams.delete('openCart');
    nextParams.delete('checkout');
    const nextUrl = `${window.location.pathname}${nextParams.toString() ? `?${nextParams.toString()}` : ''}${window.location.hash}`;
    window.history.replaceState({}, document.title, nextUrl);

    if (!getCurrentUser()) {
        return;
    }

    openCart();
    prefillCustomerDetails();
    showToast(
        cart.isEmpty()
            ? 'Your account is ready. Add products to continue.'
            : 'Please continue your order.',
        cart.isEmpty() ? 'warning' : 'info'
    );
    byId('customerName')?.focus();
}

function resetRegisterVerificationState() {
    registerState.otpEmail = '';
    registerState.otpRequested = false;
    registerState.otpVerified = false;
    if (byId('regOtp')) {
        byId('regOtp').value = '';
    }
    syncRegisterVerificationUi();
}

function syncRegisterVerificationUi() {
    const otpRow = byId('emailOtpRow');
    const verifiedPill = byId('emailVerifiedPill');
    const verifyBtn = byId('verifyOtpBtn');

    if (otpRow) {
        otpRow.classList.toggle('hidden', !registerState.otpRequested || registerState.otpVerified);
    }

    if (verifiedPill) {
        verifiedPill.classList.toggle('hidden', !registerState.otpVerified);
    }

    if (verifyBtn) {
        verifyBtn.disabled = registerState.otpVerified;
    }
}

function closeAllAuthModals() {
    ['loginModal', 'registerModal', 'forgotModal', 'resetModal', 'profileModal'].forEach(closeModal);
}

async function syncAuthState() {
    await updateAuthUI();
    prefillCustomerDetails();
    syncMobileDock();
}

function setActiveDockSection(section = 'home') {
    activeDockSection = section;
    document.querySelectorAll('[data-dock-link]').forEach((link) => {
        const isActive = link.dataset.section === section;
        link.classList.toggle('is-active', isActive);
        if (isActive) {
            link.setAttribute('aria-current', 'page');
        } else {
            link.removeAttribute('aria-current');
        }
    });
}

function syncMobileDock() {
    const user = getCurrentUser();
    const accountButton = byId('mobileDockAccountBtn');
    const accountIcon = byId('mobileDockAccountIcon');
    const accountLabel = byId('mobileDockAccountLabel');

    if (accountButton) {
        accountButton.dataset.authAction = user ? 'open-profile' : 'open-login';
        accountButton.setAttribute('aria-label', user ? 'Open account details' : 'Sign in or create an account');
        accountButton.classList.toggle('is-logged-in', !!user);
    }

    if (accountIcon) {
        accountIcon.className = user
            ? 'fa-solid fa-user mobile-bottom-nav__icon'
            : 'fa-regular fa-user mobile-bottom-nav__icon';
    }

    if (accountLabel) {
        accountLabel.textContent = user ? 'You' : 'Login';
    }

    setActiveDockSection(activeDockSection);
}

function openCart() {
    toggleMobileMenu(false);
    openModal('cartModal');
    prefillCustomerDetails();
}

function focusProfileModalSection(section = 'top') {
    const modalContent = byId('profileModal')?.querySelector('.modal-content');
    const ordersSection = byId('profileOrders');
    if (!modalContent) return;

    window.setTimeout(() => {
        if (section === 'orders' && ordersSection) {
            const offset = Math.max(0, ordersSection.offsetTop - 24);
            modalContent.scrollTo({ top: offset, behavior: 'smooth' });
            return;
        }

        modalContent.scrollTo({ top: 0, behavior: 'auto' });
    }, 60);
}

async function openProfileModal(section = 'top') {
    setFormMessage('profileFormMessage');
    await loadProfileIntoModal();
    openModal('profileModal');
    focusProfileModalSection(section);
}

async function handleAuthAction(action) {
    switch (action) {
        case 'open-login':
            redirectToLogin({ returnTo: buildCurrentPageReturnUrl() });
            break;
        case 'open-register':
            redirectToSignup({ returnTo: buildCurrentPageReturnUrl() });
            break;
        case 'open-profile':
            try {
                await openProfileModal('top');
            } catch (error) {
                showToast(error.message || 'Please login again to view your profile.', 'error');
                await logoutUser({ redirectAfterLogout: false });
                redirectToLogin({ returnTo: buildCurrentPageReturnUrl() });
            }
            break;
        case 'open-orders':
            try {
                await openProfileModal('orders');
            } catch (error) {
                showToast(error.message || 'Please login again to view your profile.', 'error');
                await logoutUser({ redirectAfterLogout: false });
                redirectToLogin({ returnTo: buildCurrentPageReturnUrl() });
            }
            break;
        case 'logout':
            await logoutUser({ redirectAfterLogout: false });
            closeAllAuthModals();
            prefillCustomerDetails();
            syncMobileDock();
            showToast('You have been logged out.', 'info');
            break;
        default:
            break;
    }
}

function bindAuthTriggers() {
    [byId('authArea'), byId('authAreaMobile')].forEach((container) => {
        if (!container) return;
        container.addEventListener('click', async (event) => {
            const trigger = event.target.closest('[data-auth-action]');
            if (!trigger) return;
            event.preventDefault();
            if (container.id === 'authAreaMobile') {
                toggleMobileMenu(false);
            }
            await handleAuthAction(trigger.dataset.authAction);
        });
    });

    byId('showRegister')?.addEventListener('click', () => {
        closeModal('loginModal');
        openModal('registerModal');
    });
    byId('showLoginFromRegister')?.addEventListener('click', () => {
        closeModal('registerModal');
        openModal('loginModal');
    });
    byId('showForgot')?.addEventListener('click', () => {
        closeModal('loginModal');
        openModal('forgotModal');
    });
    byId('showReset')?.addEventListener('click', () => {
        closeModal('forgotModal');
        openModal('resetModal');
    });
}

function bindGlobalModalControls() {
    const closeMap = {
        closeCart: 'cartModal',
        closeLogin: 'loginModal',
        closeRegister: 'registerModal',
        closeForgot: 'forgotModal',
        closeReset: 'resetModal',
        closeProfile: 'profileModal'
    };

    Object.entries(closeMap).forEach(([buttonId, modalId]) => {
        byId(buttonId)?.addEventListener('click', () => closeModal(modalId));
    });

    document.querySelectorAll('.modal').forEach((modal) => {
        modal.addEventListener('click', (event) => {
            if (event.target === modal) {
                closeModal(modal.id);
            }
        });
    });

    document.addEventListener('keydown', (event) => {
        if (event.key === 'Escape') {
            document.querySelectorAll('.modal.active').forEach((modal) => {
                closeModal(modal.id);
            });
            toggleMobileMenu(false);
        }
    });
}

function bindNavigation() {
    const menuToggle = byId('menuToggle');
    if (menuToggle) {
        menuToggle.addEventListener('click', () => {
            toggleMobileMenu();
        });
    }

    document.querySelectorAll('#mobileMenu a[href^="#"]').forEach((link) => {
        link.addEventListener('click', () => toggleMobileMenu(false));
    });

    byId('mobileMenuBackdrop')?.addEventListener('click', () => toggleMobileMenu(false));

    window.addEventListener('resize', () => {
        if (window.innerWidth >= 768) {
            toggleMobileMenu(false);
        }
    });

    const backToTop = byId('backToTop');
    if (backToTop) {
        window.addEventListener('scroll', () => {
            backToTop.classList.toggle('hidden', window.scrollY < 320);
        });
        backToTop.addEventListener('click', () => {
            window.scrollTo({ top: 0, behavior: 'smooth' });
        });
    }

    document.querySelectorAll('[role="button"][onclick*="filterByCategory"]').forEach((card) => {
        card.addEventListener('keydown', (event) => {
            if (event.key === 'Enter' || event.key === ' ') {
                event.preventDefault();
                card.click();
            }
        });
    });

    byId('mobileDockCartBtn')?.addEventListener('click', () => {
        openCart();
    });

    byId('mobileDockAccountBtn')?.addEventListener('click', async (event) => {
        event.preventDefault();
        const action = event.currentTarget?.dataset?.authAction || 'open-login';
        await handleAuthAction(action);
    });

    document.querySelectorAll('[data-dock-link]').forEach((link) => {
        link.addEventListener('click', () => {
            const section = link.dataset.section || 'home';
            setActiveDockSection(section);
        });
    });

    if ('IntersectionObserver' in window) {
        const observer = new IntersectionObserver((entries) => {
            const visible = entries
                .filter((entry) => entry.isIntersecting)
                .sort((a, b) => b.intersectionRatio - a.intersectionRatio)[0];

            if (visible?.target?.id) {
                setActiveDockSection(visible.target.id);
            }
        }, {
            threshold: [0.35, 0.55, 0.75],
            rootMargin: '-20% 0px -45% 0px'
        });

        ['home', 'products', 'categories', 'contact'].forEach((sectionId) => {
            const section = byId(sectionId);
            if (section) {
                observer.observe(section);
            }
        });
    }
}

async function handleLoginSubmit(event) {
    event.preventDefault();
    setFormMessage('loginFormMessage');

    const identifier = String(byId('loginIdentifier')?.value || '').trim();
    const password = String(byId('loginPassword')?.value || '').trim();
    const rememberMe = !!byId('rememberMe')?.checked;

    if (!identifier || !password) {
        setFormMessage('loginFormMessage', 'Enter your email or username and password.', 'error');
        return;
    }

    const submitButton = byId('loginSubmitBtn');
    if (submitButton) submitButton.disabled = true;

    try {
        const result = await userApi.login({
            emailOrUsername: identifier,
            password,
            rememberMe
        });

        if (!result?.success || !(result.token || result.data?.token)) {
            throw new Error(result?.message || 'Login failed. Please try again.');
        }

        applyLoginSession(result, rememberMe);
        await syncAuthState();
        byId('loginForm')?.reset();
        closeModal('loginModal');
        showToast('Welcome back.', 'success');
    } catch (error) {
        setFormMessage('loginFormMessage', error.message || 'Login failed.', 'error');
    } finally {
        if (submitButton) submitButton.disabled = false;
    }
}

async function handleSendOtp() {
    const email = String(byId('regEmail')?.value || '').trim().toLowerCase();

    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        setFormMessage('registerFormMessage', 'Enter a valid email address first.', 'error');
        return;
    }

    const sendButton = byId('sendOtpBtn');
    if (sendButton) sendButton.disabled = true;

    try {
        const availability = await userApi.checkEmail(email);
        if (!availability?.success) {
            throw new Error(availability?.message || 'Email already registered.');
        }

        const result = await userApi.requestEmailOtp(email);
        const otpDispatch = getOtpDispatchState(result);
        registerState.otpEmail = email;
        registerState.otpRequested = true;
        registerState.otpVerified = false;
        syncRegisterVerificationUi();
        setFormMessage('registerFormMessage', otpDispatch.message, otpDispatch.deliverySent ? 'success' : 'warning');
    } catch (error) {
        setFormMessage('registerFormMessage', error.message || 'Unable to send OTP right now.', 'error');
    } finally {
        if (sendButton) sendButton.disabled = false;
    }
}

async function handleVerifyOtp() {
    const email = String(byId('regEmail')?.value || '').trim().toLowerCase();
    const otp = String(byId('regOtp')?.value || '').trim();

    if (!registerState.otpRequested || registerState.otpEmail !== email) {
        setFormMessage('registerFormMessage', 'Request a fresh OTP for this email first.', 'error');
        return;
    }

    if (!/^\d{6}$/.test(otp)) {
        setFormMessage('registerFormMessage', 'Enter the 6-digit OTP sent to your email.', 'error');
        return;
    }

    const verifyButton = byId('verifyOtpBtn');
    if (verifyButton) verifyButton.disabled = true;

    try {
        const result = await userApi.verifyEmailOtp({ email, otp });
        registerState.otpVerified = true;
        syncRegisterVerificationUi();
        setFormMessage('registerFormMessage', result?.message || 'Email verified successfully.', 'success');
    } catch (error) {
        setFormMessage('registerFormMessage', error.message || 'OTP verification failed.', 'error');
    } finally {
        if (verifyButton) verifyButton.disabled = false;
    }
}

async function handleRegisterSubmit(event) {
    event.preventDefault();
    setFormMessage('registerFormMessage');

    const name = String(byId('regName')?.value || '').trim();
    const email = String(byId('regEmail')?.value || '').trim().toLowerCase();
    const phone = String(byId('regPhone')?.value || '').trim();
    const password = String(byId('regPassword')?.value || '');
    const confirmPassword = String(byId('regConfirmPassword')?.value || '');

    if (name.length < 2) {
        setFormMessage('registerFormMessage', 'Enter your full name.', 'error');
        return;
    }

    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        setFormMessage('registerFormMessage', 'Enter a valid email address.', 'error');
        return;
    }

    if (!/^[6-9]\d{9}$/.test(phone.replace(/\D/g, ''))) {
        setFormMessage('registerFormMessage', 'Enter a valid 10-digit phone number.', 'error');
        return;
    }

    if (password.length < 8) {
        setFormMessage('registerFormMessage', 'Use a password with at least 8 characters.', 'error');
        return;
    }

    if (password !== confirmPassword) {
        setFormMessage('registerFormMessage', 'Passwords do not match.', 'error');
        return;
    }

    if (!registerState.otpVerified || registerState.otpEmail !== email) {
        setFormMessage('registerFormMessage', 'Verify your email with OTP before creating the account.', 'error');
        return;
    }

    const submitButton = byId('registerSubmitBtn');
    if (submitButton) submitButton.disabled = true;

    try {
        const result = await userApi.register({
            name,
            email,
            phone: phone.replace(/\D/g, ''),
            password,
            confirmPassword: password
        });

        if (!result?.success || !(result.token || result.data?.token)) {
            throw new Error(result?.message || 'Registration failed. Please try again.');
        }

        applyLoginSession(result, true);
        await syncAuthState();
        byId('registerForm')?.reset();
        resetRegisterVerificationState();
        closeModal('registerModal');
        showToast('Account created successfully.', 'success');
    } catch (error) {
        setFormMessage('registerFormMessage', error.message || 'Registration failed.', 'error');
    } finally {
        if (submitButton) submitButton.disabled = false;
    }
}

async function handleForgotSubmit(event) {
    event.preventDefault();
    setFormMessage('forgotFormMessage');

    const email = String(byId('forgotEmail')?.value || '').trim().toLowerCase();
    if (!email) {
        setFormMessage('forgotFormMessage', 'Enter your account email first.', 'error');
        return;
    }

    const submitButton = byId('forgotSubmitBtn');
    if (submitButton) submitButton.disabled = true;

    try {
        const result = await userApi.forgotPassword(email);
        const resetToken = result?.resetToken
            ? ` Reset token: ${result.resetToken}. Use it in the reset password form.`
            : '';
        setFormMessage('forgotFormMessage', `${result?.message || 'Reset instructions sent.'}${resetToken}`, 'success');
    } catch (error) {
        setFormMessage('forgotFormMessage', error.message || 'Unable to request a reset link.', 'error');
    } finally {
        if (submitButton) submitButton.disabled = false;
    }
}

async function handleResetSubmit(event) {
    event.preventDefault();
    setFormMessage('resetFormMessage');

    const resetToken = String(byId('resetTokenInput')?.value || '').trim();
    const newPassword = String(byId('resetNewPassword')?.value || '');
    const confirmPassword = String(byId('resetConfirmPassword')?.value || '');

    if (!resetToken || !newPassword || !confirmPassword) {
        setFormMessage('resetFormMessage', 'Enter the reset token and both password fields.', 'error');
        return;
    }

    if (newPassword !== confirmPassword) {
        setFormMessage('resetFormMessage', 'Passwords do not match.', 'error');
        return;
    }

    const submitButton = byId('resetSubmitBtn');
    if (submitButton) submitButton.disabled = true;

    try {
        const result = await userApi.resetPassword({ resetToken, newPassword, confirmPassword });
        setFormMessage('resetFormMessage', result?.message || 'Password updated successfully.', 'success');
        byId('resetForm')?.reset();
    } catch (error) {
        setFormMessage('resetFormMessage', error.message || 'Unable to reset your password.', 'error');
    } finally {
        if (submitButton) submitButton.disabled = false;
    }
}

async function handleProfileSubmit(event) {
    event.preventDefault();
    setFormMessage('profileFormMessage');

    const payload = {
        name: String(byId('profileName')?.value || '').trim(),
        email: String(byId('profileEmail')?.value || '').trim().toLowerCase(),
        phone: String(byId('profilePhone')?.value || '').trim()
    };

    if (payload.name.length < 2) {
        setFormMessage('profileFormMessage', 'Enter a valid name.', 'error');
        return;
    }

    const submitButton = byId('profileSubmitBtn');
    if (submitButton) submitButton.disabled = true;

    try {
        const result = await userApi.updateProfile(payload);
        setFormMessage('profileFormMessage', result?.message || 'Profile updated successfully.', 'success');
        await loadProfileIntoModal();
        await syncAuthState();
        prefillCustomerDetails();
    } catch (error) {
        setFormMessage('profileFormMessage', error.message || 'Unable to update your profile.', 'error');
    } finally {
        if (submitButton) submitButton.disabled = false;
    }
}

async function handleProfileEmailVerification() {
    const email = String(byId('profileEmail')?.value || getCurrentUser()?.email || '').trim().toLowerCase();
    if (!email) {
        showToast('No email found for verification.', 'error');
        return;
    }

    try {
        const result = await userApi.requestEmailOtp(email);
        const otpDispatch = getOtpDispatchState(result, 'Verification OTP sent to your email.');
        showToast(otpDispatch.message, otpDispatch.toastType);
    } catch (error) {
        showToast(error.message || 'Unable to send verification email.', 'error');
    }
}

function setCouponMessage(message = '', type = 'info') {
    const element = byId('couponMessage');
    if (!element) return;

    if (!message) {
        element.className = 'hidden text-xs';
        element.textContent = '';
        return;
    }

    element.className = `text-xs ${type === 'error' ? 'text-rose-600' : 'text-emerald-700'}`;
    element.textContent = message;
}

function syncCartUi() {
    const items = cart.getItems();
    const headerCartCount = byId('headerCartCount');
    const cartItemCount = byId('cartItemCount');
    const mobileDockCartCount = byId('mobileDockCartCount');
    const cartItemsList = byId('cartItemsList');
    const emptyCartMessage = byId('emptyCartMessage');
    const cartSummarySection = byId('cartSummarySection');
    const subtotal = byId('subtotal');
    const discountRow = byId('discountRow');
    const discountAmount = byId('discountAmount');
    const deliveryCharge = byId('deliveryCharge');
    const totalAmount = byId('totalAmount');
    const minimumOrderNote = byId('minimumOrderNote');

    const itemCount = cart.getItemCount();
    if (headerCartCount) {
        headerCartCount.textContent = String(itemCount);
        headerCartCount.classList.toggle('hidden', itemCount === 0);
    }

    if (cartItemCount) {
        cartItemCount.textContent = `${itemCount} item${itemCount === 1 ? '' : 's'}`;
    }

    if (mobileDockCartCount) {
        mobileDockCartCount.textContent = String(itemCount);
        mobileDockCartCount.classList.toggle('hidden', itemCount === 0);
    }

    if (!cartItemsList) return;

    if (items.length === 0) {
        cartItemsList.innerHTML = '';
        emptyCartMessage?.classList.remove('hidden');
        cartSummarySection?.classList.add('hidden');
        setCouponMessage();
        return;
    }

    emptyCartMessage?.classList.add('hidden');
    cartSummarySection?.classList.remove('hidden');

    cartItemsList.innerHTML = items.map((item) => {
        const price = parsePrice(item.price);
        return `
            <article class="rounded-3xl border border-slate-200 bg-white p-4 shadow-sm" data-cart-id="${item.id}">
                <div class="flex gap-4">
                    <img src="${item.image || '/assets/images/placeholder-product.svg'}" alt="${item.name}"
                        class="h-20 w-20 rounded-2xl object-cover"
                        onerror="this.src='/assets/images/placeholder-product.svg'">
                    <div class="flex min-w-0 flex-1 flex-col gap-3">
                        <div class="flex items-start justify-between gap-3">
                            <div>
                                <h4 class="line-clamp-2 text-base font-semibold text-slate-800">${item.name}</h4>
                                <p class="text-sm text-slate-500">${formatCurrency(price)} each</p>
                            </div>
                            <button type="button" class="rounded-full border border-slate-200 px-3 py-1 text-sm font-medium text-slate-500 hover:border-rose-200 hover:text-rose-600"
                                data-cart-action="remove" data-cart-id="${item.id}">
                                Remove
                            </button>
                        </div>
                        <div class="flex items-center justify-between gap-4">
                            <div class="flex items-center gap-2 rounded-full bg-slate-100 p-1">
                                <button type="button" class="qty-btn rounded-full bg-white text-slate-700 shadow-sm"
                                    data-cart-action="decrement" data-cart-id="${item.id}">-</button>
                                <span class="min-w-[2rem] text-center text-sm font-semibold text-slate-700">${item.quantity}</span>
                                <button type="button" class="qty-btn rounded-full bg-white text-slate-700 shadow-sm"
                                    data-cart-action="increment" data-cart-id="${item.id}">+</button>
                            </div>
                            <strong class="text-lg text-slate-900">${formatCurrency(price * item.quantity)}</strong>
                        </div>
                    </div>
                </div>
            </article>
        `;
    }).join('');

    const couponRule = cart.getCouponMeta();
    const subtotalValue = cart.getSubtotal();
    const expiryDate = couponRule?.expiry ? new Date(couponRule.expiry) : null;
    if (expiryDate && !Number.isNaN(expiryDate.getTime())) {
        expiryDate.setHours(23, 59, 59, 999);
    }

    if (couponRule && expiryDate && expiryDate.getTime() < Date.now()) {
        cart.clearCoupon();
        setCouponMessage('Coupon removed. It has expired.', 'error');
    } else if (couponRule && subtotalValue < Number(couponRule.minOrder || 0)) {
        cart.clearCoupon();
        setCouponMessage(`Coupon removed. Minimum subtotal is ${formatCurrency(couponRule.minOrder)}.`, 'error');
    }

    subtotal.textContent = formatCurrency(cart.getSubtotal());
    if (discountRow && discountAmount) {
        const hasDiscount = cart.getDiscount() > 0;
        discountRow.classList.toggle('hidden', !hasDiscount);
        discountAmount.textContent = `- ${formatCurrency(cart.getDiscount())}`;
    }

    if (deliveryCharge) {
        deliveryCharge.textContent = cart.getDeliveryCharge() > 0 ? formatCurrency(cart.getDeliveryCharge()) : 'FREE';
    }
    if (totalAmount) {
        totalAmount.textContent = formatCurrency(cart.getTotal());
    }
    if (minimumOrderNote) {
        minimumOrderNote.textContent = cart.meetsMinimumOrder()
            ? 'Free delivery unlocked on this cart.'
            : `Add ${formatCurrency(cart.getMinimumOrder() - cart.getSubtotal())} more for free delivery.`;
    }
}

function handleCartActions(event) {
    const button = event.target.closest('[data-cart-action]');
    if (!button) return;

    const itemId = Number(button.dataset.cartId);
    if (!itemId) return;

    const action = button.dataset.cartAction;
    if (action === 'increment') {
        cart.increment(itemId);
    } else if (action === 'decrement') {
        cart.decrement(itemId);
    } else if (action === 'remove') {
        cart.remove(itemId);
    }
}

async function handleCouponApply() {
    const input = byId('couponCode');
    if (!input) return;
    const applyButton = byId('applyCouponBtn');

    const code = String(input.value || '').trim().toUpperCase();
    if (!code) {
        cart.clearCoupon();
        setCouponMessage('Coupon cleared.', 'success');
        syncCartUi();
        return;
    }

    if (applyButton) applyButton.disabled = true;

    try {
        const result = await couponApi.validate({
            code,
            subtotal: cart.getSubtotal()
        });
        const coupon = result?.data || {};
        cart.applyCoupon(coupon.code, coupon.discountAmount, {
            minOrder: Number(coupon.min_order_amount || 0),
            expiry: coupon.expiry_date || null,
            type: coupon.type || 'fixed',
            value: Number(coupon.value || 0)
        });
        setCouponMessage(result?.message || `${coupon.code} applied successfully.`, 'success');
        syncCartUi();
    } catch (error) {
        setCouponMessage(error.message || 'Invalid coupon code.', 'error');
    } finally {
        if (applyButton) applyButton.disabled = false;
    }
}

async function handleWhatsAppOrder() {
    if (cart.isEmpty()) {
        showToast('Add products to your cart before placing the order.', 'error');
        return;
    }

    const authenticated = await ensureAuthenticated({ redirectIfMissing: false });
    if (!authenticated) {
        showToast('Please login to continue.', 'warning');
        redirectToLogin({
            returnTo: buildCheckoutReturnUrl(),
            reason: 'checkout'
        });
        return;
    }

    const name = String(byId('customerName')?.value || '').trim();
    const phone = String(byId('customerPhone')?.value || '').trim();
    const address = String(byId('deliveryAddress')?.value || '').trim();

    if (name.length < 2) {
        showToast('Enter your full name for delivery.', 'error');
        return;
    }

    if (!/^[6-9]\d{9}$/.test(phone.replace(/\D/g, ''))) {
        showToast('Enter a valid 10-digit phone number.', 'error');
        return;
    }

    if (address.length < 10) {
        showToast('Enter a complete delivery address with a landmark.', 'error');
        return;
    }

    const currentUser = getCurrentUser();
    const submitButton = byId('orderWhatsappBtn');
    if (submitButton) submitButton.disabled = true;

    try {
        const orderResponse = await orderApi.create(cart.createOrderPayload({
            name,
            phone: phone.replace(/\D/g, ''),
            address,
            email: currentUser?.email || ''
        }));
        const orderId = orderResponse?.data?.orderId || orderResponse?.data?.order_id || '';
        const message = cart.generateWhatsAppMessage({
            name,
            phone: phone.replace(/\D/g, ''),
            address,
            email: currentUser?.email || '',
            orderId
        });

        const url = `https://wa.me/${storeConfig.whatsappPhone || DEFAULT_STORE_CONFIG.whatsappPhone}?text=${encodeURIComponent(message)}`;
        if (window.mobileAppShell?.openExternalUrl) {
            await window.mobileAppShell.openExternalUrl(url);
        } else {
            window.open(url, '_blank', 'noopener,noreferrer');
        }
        cart.clear();
        const couponInput = byId('couponCode');
        if (couponInput) {
            couponInput.value = '';
        }
        closeModal('cartModal');
        showToast(orderId ? `Order ${orderId} saved and opened on WhatsApp.` : 'Order saved and opened on WhatsApp.', 'success');
    } catch (error) {
        showToast(error.message || 'Unable to save the order right now.', 'error');
    } finally {
        if (submitButton) submitButton.disabled = false;
    }
}

function bindCartAndCheckout() {
    byId('headerCartBtn')?.addEventListener('click', openCart);
    byId('heroCartBtn')?.addEventListener('click', openCart);
    byId('cartItemsList')?.addEventListener('click', handleCartActions);
    byId('applyCouponBtn')?.addEventListener('click', () => {
        handleCouponApply().catch((error) => {
            setCouponMessage(error.message || 'Unable to apply coupon.', 'error');
        });
    });
    byId('orderWhatsappBtn')?.addEventListener('click', () => {
        handleWhatsAppOrder().catch((error) => {
            showToast(error.message || 'Unable to place order right now.', 'error');
        });
    });
}

function bindForms() {
    byId('loginForm')?.addEventListener('submit', handleLoginSubmit);
    byId('registerForm')?.addEventListener('submit', handleRegisterSubmit);
    byId('forgotForm')?.addEventListener('submit', handleForgotSubmit);
    byId('resetForm')?.addEventListener('submit', handleResetSubmit);
    byId('profileForm')?.addEventListener('submit', handleProfileSubmit);

    byId('sendOtpBtn')?.addEventListener('click', handleSendOtp);
    byId('verifyOtpBtn')?.addEventListener('click', handleVerifyOtp);
    byId('verifyEmailBtn')?.addEventListener('click', handleProfileEmailVerification);

    byId('regEmail')?.addEventListener('input', () => {
        if (String(byId('regEmail')?.value || '').trim().toLowerCase() !== registerState.otpEmail) {
            resetRegisterVerificationState();
        }
    });
}

export async function initHomePageController() {
    bindNavigation();
    bindAuthTriggers();
    bindGlobalModalControls();
    bindForms();
    bindCartAndCheckout();
    resetRegisterVerificationState();
    setCouponMessage();

    if (cartUnsubscribe) {
        cartUnsubscribe();
    }
    cartUnsubscribe = cart.subscribe(() => {
        syncCartUi();
    });

    await loadStoreSettings();
    await syncAuthState();
    syncCartUi();
    window.addEventListener('auth:changed', syncMobileDock);
    handlePostLoginCheckoutReturn();
}
