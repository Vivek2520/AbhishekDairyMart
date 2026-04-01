import { orderApi, userApi } from './services/api.js';
import { ensureAuthenticated, getCurrentUser, logoutUser } from './authHelpers.js';

function byId(id) {
    return document.getElementById(id);
}

function setMessage(message = '', type = 'info') {
    const element = byId('formMessage');
    if (!element) return;

    if (!message) {
        element.className = 'hidden';
        element.textContent = '';
        return;
    }

    const tone = type === 'success'
        ? 'rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800'
        : type === 'error'
            ? 'rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700'
            : 'rounded-xl border border-sky-200 bg-sky-50 px-4 py-3 text-sm text-sky-800';

    element.className = tone;
    element.textContent = message;
}

function setText(id, value) {
    const element = byId(id);
    if (!element) return;
    element.textContent = value || '-';
}

function renderOrders(orders) {
    const container = byId('profileOrders');
    if (!container) return;

    container.innerHTML = '';
    if (!orders.length) {
        const emptyState = document.createElement('div');
        emptyState.className = 'rounded-xl border border-dashed border-slate-200 bg-slate-50 p-4 text-sm text-slate-500';
        emptyState.textContent = 'No orders yet.';
        container.appendChild(emptyState);
        return;
    }

    orders.slice(0, 10).forEach((order) => {
        const card = document.createElement('article');
        card.className = 'rounded-xl border border-slate-200 bg-slate-50 p-4';
        card.innerHTML = `
            <div class="flex items-start justify-between gap-3">
                <div>
                    <p class="text-sm font-semibold text-slate-800">${order.order_id || order.orderId}</p>
                    <p class="mt-1 text-xs uppercase tracking-[0.18em] text-slate-400">${order.order_status || order.status || 'pending'}</p>
                </div>
                <p class="text-sm font-semibold text-emerald-700">Rs.${order.total_amount || order.totalAmount || 0}</p>
            </div>
        `;
        container.appendChild(card);
    });
}

async function loadProfilePage() {
    const authenticated = await ensureAuthenticated({ redirectIfMissing: true });
    if (!authenticated) return;

    try {
        const profileResponse = await userApi.getProfile();
        const user = profileResponse?.data || getCurrentUser() || {};
        const ordersResponse = await orderApi.getMy();
        const orders = Array.isArray(ordersResponse?.data) ? ordersResponse.data : [];

        setText('profileName', user.name);
        setText('profileEmail', user.email);
        setText('profileUsername', user.username);
        setText('profilePhone', user.phone);

        const isVerified = Number(user?.is_email_verified) === 1 || user?.is_email_verified === true;
        setText('profileVerified', isVerified ? 'Verified' : 'Pending verification');
        byId('verifyEmailAction')?.classList.toggle('hidden', isVerified);

        renderOrders(orders);
        setMessage();
    } catch (error) {
        setMessage(error.message || 'Unable to load profile details.', 'error');
    }
}

async function handleVerifyEmailClick() {
    const email = String(getCurrentUser()?.email || '').trim().toLowerCase();
    if (!email) {
        setMessage('No email found for verification.', 'error');
        return;
    }

    try {
        const result = await userApi.requestEmailOtp(email);
        setMessage(result?.message || 'Verification OTP sent to your email.', 'success');
    } catch (error) {
        setMessage(error.message || 'Unable to send verification email.', 'error');
    }
}

async function initProfilePage() {
    byId('logoutBtn')?.addEventListener('click', async () => {
        await logoutUser({ redirectAfterLogout: true });
    });

    byId('verifyEmailBtn')?.addEventListener('click', handleVerifyEmailClick);
    await loadProfilePage();
}

document.addEventListener('DOMContentLoaded', async () => {
    const page = document.body.getAttribute('data-page');
    if (page === 'profile') {
        await initProfilePage();
    }
});
