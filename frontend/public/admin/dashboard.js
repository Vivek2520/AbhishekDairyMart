const API_BASE_URL = '/api';
const DEFAULT_REMOTE_API_BASE = 'https://api-abhishekdairymart.onrender.com/api';
const ADMIN_API_BASE = '/admin';
const PRODUCT_API_BASE = '/products';
const ORDER_API_BASE = '/orders';
const STORAGE_KEYS = {
    token: 'adminAccessToken',
    user: 'adminUser',
    refresh: 'adminRefreshToken'
};

function normalizeBaseUrl(baseUrl) {
    return String(baseUrl || '').trim().replace(/\/+$/, '');
}

function getRuntimeApiBase() {
    if (typeof window === 'undefined') return '';
    return normalizeBaseUrl(window.API_BASE_URL || '');
}

function buildApiBaseCandidates(defaultBaseUrl = API_BASE_URL) {
    if (typeof window === 'undefined') {
        return [normalizeBaseUrl(defaultBaseUrl)];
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
    }

    const { protocol, hostname, port } = window.location;

    if (protocol === 'file:') {
        add('http://localhost:5000/api');
        add('http://127.0.0.1:5000/api');
        return candidates;
    }

    add(defaultBaseUrl);

    const isLocalHost = /^(localhost|127\.0\.0\.1)$/i.test(hostname);
    if (isLocalHost && port && port !== '5000' && protocol !== 'https:') {
        add(`http://${hostname}:5000/api`);
        add('http://localhost:5000/api');
        add('http://127.0.0.1:5000/api');
    }

    if (/\.netlify\.app$/i.test(hostname)) {
        add(DEFAULT_REMOTE_API_BASE);
    }

    if (!candidates.length) {
        add(defaultBaseUrl);
    }

    return candidates;
}

function buildRequestUrl(baseUrl, endpoint) {
    const normalizedEndpoint = String(endpoint || '').startsWith('/')
        ? endpoint
        : `/${endpoint}`;
    return `${normalizeBaseUrl(baseUrl)}${normalizedEndpoint}`;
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

const PAGE_TITLES = {
    dashboard: 'Dashboard',
    orders: 'Orders',
    products: 'Products',
    users: 'Users',
    categories: 'Categories',
    coupons: 'Coupons',
    inventory: 'Inventory',
    reports: 'Reports',
    settings: 'Settings'
};

const ORDER_STATUSES = ['pending', 'processing', 'shipped', 'delivered', 'cancelled'];

const state = {
    token: '',
    admin: null,
    currentPage: 'dashboard',
    chartPeriod: 'daily',
    lastUpdated: null,
    metrics: null,
    products: [],
    orders: [],
    users: [],
    categories: [],
    coupons: [],
    settings: {},
    charts: {
        sales: null,
        reports: null
    }
};

let toastTimer = null;
let hasInitialized = false;
let loginButtonDefaultMarkup = '';
const memorySessionStore = new Map();

const currencyFormatter = new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    maximumFractionDigits: 2
});

const compactNumberFormatter = new Intl.NumberFormat('en-IN');

function byId(id) {
    return document.getElementById(id);
}

function getAvailableStorages() {
    if (typeof window === 'undefined') return [];

    const storages = [];
    const addStorage = (storage) => {
        if (storage && !storages.includes(storage)) {
            storages.push(storage);
        }
    };

    try {
        addStorage(window.localStorage);
    } catch (_) {
        // Browser storage may be blocked in file previews or privacy modes.
    }

    try {
        addStorage(window.sessionStorage);
    } catch (_) {
        // Ignore storage access errors and fall back to in-memory state.
    }

    return storages;
}

function readSessionValue(key) {
    for (const storage of getAvailableStorages()) {
        try {
            const value = storage.getItem(key);
            if (value != null) {
                return value;
            }
        } catch (_) {
            // Continue to the next storage option.
        }
    }

    return memorySessionStore.has(key) ? memorySessionStore.get(key) : null;
}

function writeSessionValue(key, value) {
    if (value == null) {
        removeSessionValue(key);
        return false;
    }

    memorySessionStore.set(key, value);

    let persisted = false;
    for (const storage of getAvailableStorages()) {
        try {
            storage.setItem(key, value);
            persisted = true;
        } catch (_) {
            // Ignore storage write failures and keep the in-memory fallback.
        }
    }

    return persisted;
}

function removeSessionValue(key) {
    memorySessionStore.delete(key);

    for (const storage of getAvailableStorages()) {
        try {
            storage.removeItem(key);
        } catch (_) {
            // Ignore storage removal failures.
        }
    }
}

function escapeHtml(value) {
    return String(value ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

function toNumber(value) {
    const numeric = Number(value);
    return Number.isFinite(numeric) ? numeric : 0;
}

function toBoolean(value) {
    return value === true || value === 1 || value === '1';
}

function formatCurrency(value) {
    return currencyFormatter.format(toNumber(value));
}

function formatNumber(value) {
    return compactNumberFormatter.format(toNumber(value));
}

function formatDate(value) {
    if (!value) return '-';
    const date = new Date(value);
    return Number.isNaN(date.getTime())
        ? '-'
        : date.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
}

function formatDateTime(value) {
    if (!value) return '-';
    const date = new Date(value);
    return Number.isNaN(date.getTime())
        ? '-'
        : date.toLocaleString('en-IN', {
            day: '2-digit',
            month: 'short',
            year: 'numeric',
            hour: '2-digit',
            minute: '2-digit'
        });
}

function capitalize(value) {
    const text = String(value || '').trim();
    return text ? text.charAt(0).toUpperCase() + text.slice(1) : '';
}

function buildMainContentMarkup() {
    return [
        getDashboardMarkup(),
        getOrdersMarkup(),
        getProductsMarkup(),
        getUsersMarkup(),
        getCategoriesMarkup(),
        getCouponsMarkup(),
        getInventoryMarkup(),
        getReportsMarkup(),
        getSettingsMarkup()
    ].join('');
}

function getDashboardMarkup() {
    return `
        <section id="page-dashboard" class="page-content space-y-6">
            <div class="card overflow-hidden rounded-[1.75rem] bg-gradient-to-r from-slate-900 via-indigo-900 to-indigo-700 text-white">
                <div class="grid gap-6 px-6 py-7 md:grid-cols-[1.2fr_0.8fr] md:px-8">
                    <div>
                        <p class="text-xs font-semibold uppercase tracking-[0.24em] text-indigo-100/70">Store control center</p>
                        <h2 class="mt-3 text-3xl font-semibold">Watch what is moving today, and act before it becomes a bottleneck.</h2>
                        <p class="mt-3 max-w-2xl text-sm leading-7 text-indigo-100/80">
                            Revenue, pending fulfillment, low-stock items, and recent customer orders all update from the live backend now.
                        </p>
                    </div>
                    <div class="grid gap-3 sm:grid-cols-2">
                        <div class="rounded-3xl border border-white/15 bg-white/10 p-4">
                            <p class="text-xs uppercase tracking-[0.18em] text-indigo-100/75">Customers</p>
                            <p id="dashboardTotalUsers" class="mt-2 text-3xl font-semibold">0</p>
                            <p class="mt-2 text-sm text-indigo-100/75">Registered and active shoppers.</p>
                        </div>
                        <div class="rounded-3xl border border-white/15 bg-white/10 p-4">
                            <p class="text-xs uppercase tracking-[0.18em] text-indigo-100/75">Products</p>
                            <p id="dashboardTotalProducts" class="mt-2 text-3xl font-semibold">0</p>
                            <p class="mt-2 text-sm text-indigo-100/75">Inventory visibility across the live catalog.</p>
                        </div>
                        <div class="rounded-3xl border border-white/15 bg-white/10 p-4">
                            <p class="text-xs uppercase tracking-[0.18em] text-indigo-100/75">Orders</p>
                            <p id="dashboardTotalOrders" class="mt-2 text-3xl font-semibold">0</p>
                            <p class="mt-2 text-sm text-indigo-100/75">All orders captured from storefront checkout.</p>
                        </div>
                        <div class="rounded-3xl border border-white/15 bg-white/10 p-4">
                            <p class="text-xs uppercase tracking-[0.18em] text-indigo-100/75">Revenue</p>
                            <p id="dashboardTotalRevenue" class="mt-2 text-3xl font-semibold">${formatCurrency(0)}</p>
                            <p class="mt-2 text-sm text-indigo-100/75">Lifetime revenue across saved orders.</p>
                        </div>
                    </div>
                </div>
            </div>

            <div class="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
                <article class="card rounded-[1.5rem] bg-white p-5">
                    <div class="flex items-start justify-between">
                        <div>
                            <p class="text-sm text-slate-500">Today's Orders</p>
                            <p id="statOrders" class="mt-3 text-3xl font-semibold text-slate-900">0</p>
                        </div>
                        <div class="flex h-12 w-12 items-center justify-center rounded-2xl bg-indigo-100 text-indigo-600">
                            <i class="fa-solid fa-bag-shopping text-lg"></i>
                        </div>
                    </div>
                    <p class="mt-4 text-xs text-slate-500"><span id="ordersChange" class="font-semibold text-emerald-600">+0%</span> vs yesterday</p>
                </article>
                <article class="card rounded-[1.5rem] bg-white p-5">
                    <div class="flex items-start justify-between">
                        <div>
                            <p class="text-sm text-slate-500">Today's Revenue</p>
                            <p id="statRevenue" class="mt-3 text-3xl font-semibold text-slate-900">${formatCurrency(0)}</p>
                        </div>
                        <div class="flex h-12 w-12 items-center justify-center rounded-2xl bg-emerald-100 text-emerald-600">
                            <i class="fa-solid fa-indian-rupee-sign text-lg"></i>
                        </div>
                    </div>
                    <p class="mt-4 text-xs text-slate-500"><span id="revenueChange" class="font-semibold text-emerald-600">+0%</span> vs yesterday</p>
                </article>
                <article class="card rounded-[1.5rem] bg-white p-5">
                    <div class="flex items-start justify-between">
                        <div>
                            <p class="text-sm text-slate-500">Pending Orders</p>
                            <p id="statPending" class="mt-3 text-3xl font-semibold text-slate-900">0</p>
                        </div>
                        <div class="flex h-12 w-12 items-center justify-center rounded-2xl bg-amber-100 text-amber-600">
                            <i class="fa-solid fa-clock text-lg"></i>
                        </div>
                    </div>
                    <p class="mt-4 text-xs text-slate-500">Orders that need follow-up.</p>
                </article>
                <article class="card rounded-[1.5rem] bg-white p-5">
                    <div class="flex items-start justify-between">
                        <div>
                            <p class="text-sm text-slate-500">Low Stock Alerts</p>
                            <p id="statLowStock" class="mt-3 text-3xl font-semibold text-slate-900">0</p>
                        </div>
                        <div class="flex h-12 w-12 items-center justify-center rounded-2xl bg-rose-100 text-rose-600">
                            <i class="fa-solid fa-triangle-exclamation text-lg"></i>
                        </div>
                    </div>
                    <p class="mt-4 text-xs text-slate-500">Products below the safety threshold.</p>
                </article>
            </div>

            <div class="grid gap-6 xl:grid-cols-[minmax(0,1.45fr)_minmax(320px,0.9fr)]">
                <section class="card rounded-[1.75rem] bg-white p-5">
                    <div class="mb-5 flex flex-wrap items-center justify-between gap-3">
                        <div>
                            <p class="text-xs font-semibold uppercase tracking-[0.18em] text-slate-400">Trend</p>
                            <h3 class="mt-1 text-xl font-semibold text-slate-900">Sales overview</h3>
                        </div>
                        <select id="chartPeriod" class="rounded-2xl border border-slate-200 px-3 py-2 text-sm font-medium text-slate-600 outline-none focus:border-indigo-400 focus:ring-4 focus:ring-indigo-100">
                            <option value="daily">Daily</option>
                            <option value="weekly">Weekly</option>
                            <option value="monthly">Monthly</option>
                        </select>
                    </div>
                    <div class="h-72"><canvas id="salesChart"></canvas></div>
                </section>

                <section class="card rounded-[1.75rem] bg-white p-5">
                    <div class="mb-5">
                        <p class="text-xs font-semibold uppercase tracking-[0.18em] text-slate-400">Best movers</p>
                        <h3 class="mt-1 text-xl font-semibold text-slate-900">Top products</h3>
                    </div>
                    <div id="topProductsList" class="space-y-3"></div>
                </section>
            </div>

            <section class="card overflow-hidden rounded-[1.75rem] bg-white">
                <div class="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 px-5 py-4">
                    <div>
                        <p class="text-xs font-semibold uppercase tracking-[0.18em] text-slate-400">Latest activity</p>
                        <h3 class="mt-1 text-xl font-semibold text-slate-900">Recent orders</h3>
                    </div>
                    <a href="#" data-page="orders" class="text-sm font-semibold text-indigo-600 transition hover:text-indigo-700">Open orders page</a>
                </div>
                <div class="table-wrap">
                    <table class="data-table">
                        <thead>
                            <tr>
                                <th class="px-5 py-3 text-left">Order</th>
                                <th class="px-5 py-3 text-left">Customer</th>
                                <th class="px-5 py-3 text-left">Items</th>
                                <th class="px-5 py-3 text-left">Total</th>
                                <th class="px-5 py-3 text-left">Status</th>
                                <th class="px-5 py-3 text-left">Placed</th>
                                <th class="px-5 py-3 text-right">Action</th>
                            </tr>
                        </thead>
                        <tbody id="recentOrdersTable"></tbody>
                    </table>
                </div>
            </section>
        </section>
    `;
}

function getOrdersMarkup() {
    return `
        <section id="page-orders" class="page-content hidden space-y-6">
            <div class="card rounded-[1.75rem] bg-white p-5">
                <div class="flex flex-wrap items-center justify-between gap-4">
                    <div>
                        <p class="text-xs font-semibold uppercase tracking-[0.18em] text-slate-400">Fulfillment</p>
                        <h2 class="mt-1 text-2xl font-semibold text-slate-900">Orders</h2>
                    </div>
                    <div class="page-toolbar flex flex-wrap gap-3">
                        <div class="relative">
                            <input id="orderSearch" type="text" placeholder="Search orders or customers"
                                class="soft-input rounded-2xl border border-slate-200 py-3 pl-10 pr-4 text-sm outline-none focus:border-indigo-400 focus:ring-4 focus:ring-indigo-100">
                            <i class="fa-solid fa-magnifying-glass absolute left-4 top-1/2 -translate-y-1/2 text-slate-400"></i>
                        </div>
                        <input id="orderDateFrom" type="date" class="soft-input rounded-2xl border border-slate-200 px-4 py-3 text-sm outline-none focus:border-indigo-400 focus:ring-4 focus:ring-indigo-100">
                        <input id="orderDateTo" type="date" class="soft-input rounded-2xl border border-slate-200 px-4 py-3 text-sm outline-none focus:border-indigo-400 focus:ring-4 focus:ring-indigo-100">
                        <select id="orderStatusFilter" class="soft-input rounded-2xl border border-slate-200 px-4 py-3 text-sm outline-none focus:border-indigo-400 focus:ring-4 focus:ring-indigo-100">
                            <option value="">All statuses</option>
                            ${ORDER_STATUSES.map((status) => `<option value="${status}">${capitalize(status)}</option>`).join('')}
                        </select>
                    </div>
                </div>
            </div>
            <section class="card overflow-hidden rounded-[1.75rem] bg-white">
                <div class="table-wrap">
                    <table class="data-table">
                        <thead>
                            <tr>
                                <th class="px-5 py-3 text-left">Order</th>
                                <th class="px-5 py-3 text-left">Customer</th>
                                <th class="px-5 py-3 text-left">Items</th>
                                <th class="px-5 py-3 text-left">Total</th>
                                <th class="px-5 py-3 text-left">Payment</th>
                                <th class="px-5 py-3 text-left">Status</th>
                                <th class="px-5 py-3 text-left">Placed</th>
                                <th class="px-5 py-3 text-right">Action</th>
                            </tr>
                        </thead>
                        <tbody id="ordersTable"></tbody>
                    </table>
                </div>
                <div class="border-t border-slate-100 px-5 py-4 text-sm text-slate-500" id="ordersCount">Showing 0 orders</div>
            </section>
        </section>
    `;
}

function getProductsMarkup() {
    return `
        <section id="page-products" class="page-content hidden space-y-6">
            <div class="card rounded-[1.75rem] bg-white p-5">
                <div class="flex flex-wrap items-center justify-between gap-4">
                    <div>
                        <p class="text-xs font-semibold uppercase tracking-[0.18em] text-slate-400">Catalog</p>
                        <h2 class="mt-1 text-2xl font-semibold text-slate-900">Products</h2>
                    </div>
                    <div class="page-toolbar flex flex-wrap gap-3">
                        <div class="relative">
                            <input id="productSearch" type="text" placeholder="Search products"
                                class="soft-input rounded-2xl border border-slate-200 py-3 pl-10 pr-4 text-sm outline-none focus:border-indigo-400 focus:ring-4 focus:ring-indigo-100">
                            <i class="fa-solid fa-magnifying-glass absolute left-4 top-1/2 -translate-y-1/2 text-slate-400"></i>
                        </div>
                        <select id="productCategoryFilter" class="soft-input rounded-2xl border border-slate-200 px-4 py-3 text-sm outline-none focus:border-indigo-400 focus:ring-4 focus:ring-indigo-100"></select>
                        <select id="productStatusFilter" class="soft-input rounded-2xl border border-slate-200 px-4 py-3 text-sm outline-none focus:border-indigo-400 focus:ring-4 focus:ring-indigo-100">
                            <option value="">All statuses</option>
                            <option value="active">Active</option>
                            <option value="inactive">Inactive</option>
                        </select>
                        <button id="addProductBtn" type="button" class="inline-flex items-center gap-2 rounded-2xl bg-indigo-600 px-4 py-3 text-sm font-semibold text-white transition hover:bg-indigo-700">
                            <i class="fa-solid fa-plus"></i>
                            <span>Add product</span>
                        </button>
                    </div>
                </div>
            </div>
            <section class="card overflow-hidden rounded-[1.75rem] bg-white">
                <div class="table-wrap">
                    <table class="data-table">
                        <thead>
                            <tr>
                                <th class="px-5 py-3 text-left">Product</th>
                                <th class="px-5 py-3 text-left">Category</th>
                                <th class="px-5 py-3 text-left">Price</th>
                                <th class="px-5 py-3 text-left">Stock</th>
                                <th class="px-5 py-3 text-left">Status</th>
                                <th class="px-5 py-3 text-right">Action</th>
                            </tr>
                        </thead>
                        <tbody id="productsTable"></tbody>
                    </table>
                </div>
                <div class="border-t border-slate-100 px-5 py-4 text-sm text-slate-500" id="productsCount">Showing 0 products</div>
            </section>
        </section>
    `;
}

function getUsersMarkup() {
    return `
        <section id="page-users" class="page-content hidden space-y-6">
            <div class="card rounded-[1.75rem] bg-white p-5">
                <div class="flex flex-wrap items-center justify-between gap-4">
                    <div>
                        <p class="text-xs font-semibold uppercase tracking-[0.18em] text-slate-400">Customers</p>
                        <h2 class="mt-1 text-2xl font-semibold text-slate-900">Users</h2>
                    </div>
                    <div class="page-toolbar flex flex-wrap gap-3">
                        <div class="relative">
                            <input id="userSearch" type="text" placeholder="Search users"
                                class="soft-input rounded-2xl border border-slate-200 py-3 pl-10 pr-4 text-sm outline-none focus:border-indigo-400 focus:ring-4 focus:ring-indigo-100">
                            <i class="fa-solid fa-magnifying-glass absolute left-4 top-1/2 -translate-y-1/2 text-slate-400"></i>
                        </div>
                        <select id="userStatusFilter" class="soft-input rounded-2xl border border-slate-200 px-4 py-3 text-sm outline-none focus:border-indigo-400 focus:ring-4 focus:ring-indigo-100">
                            <option value="">All statuses</option>
                            <option value="active">Active</option>
                            <option value="blocked">Blocked</option>
                        </select>
                    </div>
                </div>
            </div>
            <section class="card overflow-hidden rounded-[1.75rem] bg-white">
                <div class="table-wrap">
                    <table class="data-table">
                        <thead>
                            <tr>
                                <th class="px-5 py-3 text-left">User</th>
                                <th class="px-5 py-3 text-left">Email</th>
                                <th class="px-5 py-3 text-left">Phone</th>
                                <th class="px-5 py-3 text-left">Orders</th>
                                <th class="px-5 py-3 text-left">Joined</th>
                                <th class="px-5 py-3 text-left">Status</th>
                                <th class="px-5 py-3 text-right">Action</th>
                            </tr>
                        </thead>
                        <tbody id="usersTable"></tbody>
                    </table>
                </div>
            </section>
        </section>
    `;
}

function getCategoriesMarkup() {
    return `
        <section id="page-categories" class="page-content hidden">
            <section class="card rounded-[1.75rem] bg-white p-5 md:p-6">
                <div class="mb-5">
                    <p class="text-xs font-semibold uppercase tracking-[0.18em] text-slate-400">Catalog structure</p>
                    <h2 class="mt-1 text-2xl font-semibold text-slate-900">Categories</h2>
                </div>
                <div id="categoriesList" class="grid gap-4 md:grid-cols-2 xl:grid-cols-3"></div>
            </section>
        </section>
    `;
}

function getCouponsMarkup() {
    return `
        <section id="page-coupons" class="page-content hidden space-y-6">
            <section class="card rounded-[1.75rem] bg-white p-5 md:p-6">
                <div class="flex flex-wrap items-start justify-between gap-4">
                    <div>
                        <p class="text-xs font-semibold uppercase tracking-[0.18em] text-slate-400">Discount engine</p>
                        <h2 class="mt-1 text-2xl font-semibold text-slate-900">Coupons & offers</h2>
                        <p class="mt-2 max-w-2xl text-sm leading-6 text-slate-500">Create reusable offers for first-time shoppers, big baskets, and short-term campaigns. These coupons are validated in the storefront checkout before an order is saved.</p>
                    </div>
                    <button id="addCouponBtn" type="button" class="inline-flex items-center gap-2 rounded-2xl bg-indigo-600 px-4 py-3 text-sm font-semibold text-white transition hover:bg-indigo-700">
                        <i class="fa-solid fa-ticket-simple"></i>
                        <span>Create coupon</span>
                    </button>
                </div>
                <div class="mt-6 grid gap-4 md:grid-cols-3">
                    <div class="rounded-[1.25rem] bg-indigo-50 p-4">
                        <p class="text-sm text-slate-500">Total coupons</p>
                        <p id="couponTotalCount" class="mt-2 text-3xl font-semibold text-slate-900">0</p>
                    </div>
                    <div class="rounded-[1.25rem] bg-emerald-50 p-4">
                        <p class="text-sm text-slate-500">Active now</p>
                        <p id="couponActiveCount" class="mt-2 text-3xl font-semibold text-slate-900">0</p>
                    </div>
                    <div class="rounded-[1.25rem] bg-amber-50 p-4">
                        <p class="text-sm text-slate-500">Total redemptions</p>
                        <p id="couponUsageCount" class="mt-2 text-3xl font-semibold text-slate-900">0</p>
                    </div>
                </div>
            </section>

            <div class="grid gap-6 xl:grid-cols-[minmax(0,1.2fr)_320px]">
                <section class="card overflow-hidden rounded-[1.75rem] bg-white">
                    <div class="table-wrap">
                        <table class="data-table">
                            <thead>
                                <tr>
                                    <th class="px-5 py-3 text-left">Code</th>
                                    <th class="px-5 py-3 text-left">Type</th>
                                    <th class="px-5 py-3 text-left">Value</th>
                                    <th class="px-5 py-3 text-left">Min Order</th>
                                    <th class="px-5 py-3 text-left">Usage</th>
                                    <th class="px-5 py-3 text-left">Expiry</th>
                                    <th class="px-5 py-3 text-left">Status</th>
                                    <th class="px-5 py-3 text-right">Action</th>
                                </tr>
                            </thead>
                            <tbody id="couponsTable"></tbody>
                        </table>
                    </div>
                </section>
                <section class="card rounded-[1.75rem] bg-white p-5">
                    <div>
                        <p class="text-xs font-semibold uppercase tracking-[0.18em] text-slate-400">Performance</p>
                        <h3 class="mt-1 text-xl font-semibold text-slate-900">Offer watchlist</h3>
                    </div>
                    <div id="couponPerformance" class="mt-5 space-y-3"></div>
                </section>
            </div>
        </section>
    `;
}

function getInventoryMarkup() {
    return `
        <section id="page-inventory" class="page-content hidden space-y-6">
            <div class="grid gap-6 xl:grid-cols-[minmax(0,1fr)_360px]">
                <section class="card rounded-[1.75rem] bg-white p-5">
                    <div class="mb-5">
                        <p class="text-xs font-semibold uppercase tracking-[0.18em] text-slate-400">Alerts</p>
                        <h2 class="mt-1 text-2xl font-semibold text-slate-900">Low stock items</h2>
                    </div>
                    <div id="lowStockList" class="space-y-3"></div>
                </section>
                <section class="card rounded-[1.75rem] bg-white p-5">
                    <div class="mb-5">
                        <p class="text-xs font-semibold uppercase tracking-[0.18em] text-slate-400">Quick action</p>
                        <h2 class="mt-1 text-2xl font-semibold text-slate-900">Adjust stock</h2>
                    </div>
                    <form id="stockAdjustmentForm" class="space-y-4">
                        <div>
                            <label class="mb-2 block text-sm font-medium text-slate-700" for="adjustProduct">Product</label>
                            <select id="adjustProduct" class="w-full rounded-2xl border border-slate-200 px-4 py-3 text-sm outline-none focus:border-indigo-400 focus:ring-4 focus:ring-indigo-100"></select>
                        </div>
                        <div>
                            <label class="mb-2 block text-sm font-medium text-slate-700" for="adjustType">Adjustment type</label>
                            <select id="adjustType" class="soft-input w-full rounded-2xl border border-slate-200 px-4 py-3 text-sm outline-none focus:border-indigo-400 focus:ring-4 focus:ring-indigo-100">
                                <option value="add">Add stock</option>
                                <option value="remove">Remove stock</option>
                                <option value="set">Set exact stock</option>
                            </select>
                        </div>
                        <div>
                            <label class="mb-2 block text-sm font-medium text-slate-700" for="adjustQuantity">Quantity</label>
                            <input id="adjustQuantity" type="number" min="0" class="soft-input w-full rounded-2xl border border-slate-200 px-4 py-3 text-sm outline-none focus:border-indigo-400 focus:ring-4 focus:ring-indigo-100" placeholder="0">
                        </div>
                        <div>
                            <label class="mb-2 block text-sm font-medium text-slate-700" for="adjustReason">Reason</label>
                            <input id="adjustReason" type="text" class="soft-input w-full rounded-2xl border border-slate-200 px-4 py-3 text-sm outline-none focus:border-indigo-400 focus:ring-4 focus:ring-indigo-100" placeholder="Received shipment, damage, recount...">
                        </div>
                        <button type="submit" class="panel-button inline-flex w-full items-center justify-center gap-2 rounded-2xl bg-indigo-600 px-4 py-3 font-semibold text-white transition hover:bg-indigo-700">
                            <i class="fa-solid fa-boxes-stacked"></i>
                            <span>Update stock</span>
                        </button>
                    </form>
                </section>
            </div>
        </section>
    `;
}

function getReportsMarkup() {
    return `
        <section id="page-reports" class="page-content hidden space-y-6">
            <div class="grid gap-6 xl:grid-cols-[minmax(0,1.25fr)_minmax(320px,0.9fr)]">
                <section class="card rounded-[1.75rem] bg-white p-5">
                    <div class="mb-5 flex flex-wrap items-center justify-between gap-3">
                        <div>
                            <p class="text-xs font-semibold uppercase tracking-[0.18em] text-slate-400">Reporting</p>
                            <h2 class="mt-1 text-2xl font-semibold text-slate-900">Sales report</h2>
                        </div>
                        <div class="flex flex-wrap gap-2">
                            <button id="exportOrdersBtn" class="panel-button inline-flex items-center justify-center gap-2 rounded-2xl border border-slate-200 px-4 py-2 text-sm font-semibold text-slate-600 transition hover:border-indigo-200 hover:text-indigo-700">
                                <i class="fa-solid fa-download"></i><span>Export Orders</span>
                            </button>
                            <button id="exportUsersBtn" class="panel-button inline-flex items-center justify-center gap-2 rounded-2xl border border-slate-200 px-4 py-2 text-sm font-semibold text-slate-600 transition hover:border-indigo-200 hover:text-indigo-700">
                                <i class="fa-solid fa-download"></i><span>Export Users</span>
                            </button>
                        </div>
                    </div>
                    <div class="h-72"><canvas id="salesReportChart"></canvas></div>
                </section>
                <section class="card rounded-[1.75rem] bg-white p-5">
                    <div class="mb-5">
                        <p class="text-xs font-semibold uppercase tracking-[0.18em] text-slate-400">Insights</p>
                        <h2 class="mt-1 text-2xl font-semibold text-slate-900">User insights</h2>
                    </div>
                    <div id="userInsights" class="space-y-4"></div>
                </section>
            </div>
        </section>
    `;
}

function getSettingsMarkup() {
    return `
        <section id="page-settings" class="page-content hidden space-y-6">
            <section class="card rounded-[1.75rem] bg-white p-5 md:p-6">
                <div class="mb-6">
                    <p class="text-xs font-semibold uppercase tracking-[0.18em] text-slate-400">Store configuration</p>
                    <h2 class="mt-1 text-2xl font-semibold text-slate-900">Settings</h2>
                    <p class="mt-2 max-w-3xl text-sm leading-6 text-slate-500">Control how the storefront behaves for delivery thresholds, WhatsApp ordering, contact info, and internal low-stock alerts.</p>
                </div>
                <form id="settingsForm" class="grid gap-6 xl:grid-cols-[minmax(0,1.1fr)_minmax(320px,0.9fr)]">
                    <div class="grid gap-4 md:grid-cols-2">
                        <div class="md:col-span-2">
                            <label for="storeName" class="mb-2 block text-sm font-medium text-slate-700">Store name</label>
                            <input id="storeName" type="text" class="w-full rounded-2xl border border-slate-200 px-4 py-3 text-sm outline-none focus:border-indigo-400 focus:ring-4 focus:ring-indigo-100">
                        </div>
                        <div>
                            <label for="storeEmail" class="mb-2 block text-sm font-medium text-slate-700">Contact email</label>
                            <input id="storeEmail" type="email" class="w-full rounded-2xl border border-slate-200 px-4 py-3 text-sm outline-none focus:border-indigo-400 focus:ring-4 focus:ring-indigo-100">
                        </div>
                        <div>
                            <label for="storePhone" class="mb-2 block text-sm font-medium text-slate-700">Contact phone</label>
                            <input id="storePhone" type="tel" class="w-full rounded-2xl border border-slate-200 px-4 py-3 text-sm outline-none focus:border-indigo-400 focus:ring-4 focus:ring-indigo-100">
                        </div>
                        <div>
                            <label for="whatsappPhone" class="mb-2 block text-sm font-medium text-slate-700">WhatsApp number</label>
                            <input id="whatsappPhone" type="tel" class="w-full rounded-2xl border border-slate-200 px-4 py-3 text-sm outline-none focus:border-indigo-400 focus:ring-4 focus:ring-indigo-100">
                        </div>
                        <div>
                            <label for="businessHours" class="mb-2 block text-sm font-medium text-slate-700">Business hours</label>
                            <input id="businessHours" type="text" class="w-full rounded-2xl border border-slate-200 px-4 py-3 text-sm outline-none focus:border-indigo-400 focus:ring-4 focus:ring-indigo-100">
                        </div>
                        <div class="md:col-span-2">
                            <label for="storeAddress" class="mb-2 block text-sm font-medium text-slate-700">Store address</label>
                            <textarea id="storeAddress" rows="3" class="w-full rounded-2xl border border-slate-200 px-4 py-3 text-sm outline-none focus:border-indigo-400 focus:ring-4 focus:ring-indigo-100"></textarea>
                        </div>
                    </div>
                    <div class="space-y-4 rounded-[1.5rem] border border-slate-200 bg-slate-50 p-5">
                        <div>
                            <p class="text-xs font-semibold uppercase tracking-[0.18em] text-slate-400">Fulfillment controls</p>
                            <h3 class="mt-1 text-lg font-semibold text-slate-900">Delivery & alerts</h3>
                        </div>
                        <div>
                            <label for="shippingCharge" class="mb-2 block text-sm font-medium text-slate-700">Delivery charge (Rs.)</label>
                            <input id="shippingCharge" type="number" step="0.01" class="w-full rounded-2xl border border-slate-200 px-4 py-3 text-sm outline-none focus:border-indigo-400 focus:ring-4 focus:ring-indigo-100">
                        </div>
                        <div>
                            <label for="freeShippingAbove" class="mb-2 block text-sm font-medium text-slate-700">Free delivery above (Rs.)</label>
                            <input id="freeShippingAbove" type="number" step="0.01" class="w-full rounded-2xl border border-slate-200 px-4 py-3 text-sm outline-none focus:border-indigo-400 focus:ring-4 focus:ring-indigo-100">
                        </div>
                        <div>
                            <label for="deliveryRadiusKm" class="mb-2 block text-sm font-medium text-slate-700">Delivery radius (km)</label>
                            <input id="deliveryRadiusKm" type="number" step="0.1" class="w-full rounded-2xl border border-slate-200 px-4 py-3 text-sm outline-none focus:border-indigo-400 focus:ring-4 focus:ring-indigo-100">
                        </div>
                        <div>
                            <label for="stockAlertThreshold" class="mb-2 block text-sm font-medium text-slate-700">Low stock alert threshold</label>
                            <input id="stockAlertThreshold" type="number" step="1" min="0" class="w-full rounded-2xl border border-slate-200 px-4 py-3 text-sm outline-none focus:border-indigo-400 focus:ring-4 focus:ring-indigo-100">
                        </div>
                        <div>
                            <label for="taxRate" class="mb-2 block text-sm font-medium text-slate-700">Tax rate (%)</label>
                            <input id="taxRate" type="number" step="0.01" class="w-full rounded-2xl border border-slate-200 px-4 py-3 text-sm outline-none focus:border-indigo-400 focus:ring-4 focus:ring-indigo-100">
                        </div>
                        <button type="submit" class="panel-button inline-flex w-full items-center justify-center gap-2 rounded-2xl bg-indigo-600 px-5 py-3 font-semibold text-white transition hover:bg-indigo-700">
                            <i class="fa-solid fa-floppy-disk"></i>
                            <span>Save settings</span>
                        </button>
                    </div>
                </form>
            </section>
        </section>
    `;
}

function mountPageShell() {
    byId('mainContent').innerHTML = buildMainContentMarkup();
}

async function requestJson(url, options = {}) {
    const { method = 'GET', body, headers = {}, auth = true } = options;
    const requestHeaders = { ...headers };
    const baseCandidates = buildApiBaseCandidates(API_BASE_URL);
    let lastError = null;

    if (body !== undefined) {
        requestHeaders['Content-Type'] = 'application/json';
    }

    if (auth && state.token) {
        requestHeaders.Authorization = `Bearer ${state.token}`;
    }

    for (const baseUrl of baseCandidates) {
        try {
            const response = await fetch(buildRequestUrl(baseUrl, url), {
                method,
                headers: requestHeaders,
                body: body !== undefined ? JSON.stringify(body) : undefined
            });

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
                const message = payload?.message
                    || payload?.error
                    || (response.status === 404
                        ? 'Resource not found'
                        : response.status === 401
                            ? 'Authentication required'
                            : response.status === 403
                                ? 'Access denied'
                                : response.status >= 500
                                    ? 'Server error. Please try again later.'
                                    : `Request failed (${response.status})`);

                if ([404, 405, 502, 503, 504].includes(response.status)) {
                    throw new RetryableApiError(message);
                }

                if (auth && (response.status === 401 || response.status === 403)) {
                    expireSession(message);
                }

                throw new Error(message);
            }

            if (!contentType.includes('application/json') || !payload) {
                throw new RetryableApiError('Invalid server response format');
            }

            if (payload?.success === false) {
                throw new Error(payload?.message || 'Request failed');
            }

            return payload;
        } catch (error) {
            lastError = error;

            if (error instanceof RetryableApiError || isRetriableNetworkError(error)) {
                continue;
            }

            throw error;
        }
    }

    throw new Error(lastError?.message || 'Network error: Unable to connect to server');
}

function showLoading(show = true) {
    const overlay = byId('loadingOverlay');
    if (!overlay) return;
    overlay.classList.toggle('hidden', !show);
    overlay.classList.toggle('flex', show);
}

function showToast(message, type = 'success') {
    const toast = byId('toast');
    const text = byId('toastMessage');
    if (!toast || !text) return;

    if (toastTimer) {
        clearTimeout(toastTimer);
    }

    text.textContent = message;
    toast.className = `toast toast-${type}`;
    toast.classList.add('show');

    toastTimer = setTimeout(() => {
        toast.classList.remove('show');
    }, 3200);
}

function setFormSubmitState(form, isLoading, loadingLabel = 'Saving...') {
    if (!form) return;

    form.querySelectorAll('button[type="submit"]').forEach((button) => {
        if (!button.dataset.defaultMarkup) {
            button.dataset.defaultMarkup = button.innerHTML;
        }

        button.disabled = Boolean(isLoading);
        button.setAttribute('aria-busy', isLoading ? 'true' : 'false');
        button.innerHTML = isLoading
            ? `<i class="fa-solid fa-spinner fa-spin"></i><span>${loadingLabel}</span>`
            : button.dataset.defaultMarkup;
    });
}

function setLoginMessage(message = '', type = 'error') {
    const messageEl = byId('adminLoginMessage');
    if (!messageEl) return;

    if (!message) {
        messageEl.textContent = '';
        messageEl.className = 'hidden rounded-2xl border px-4 py-3 text-sm font-medium';
        return;
    }

    const tone = type === 'success'
        ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
        : 'border-rose-200 bg-rose-50 text-rose-700';

    messageEl.textContent = message;
    messageEl.className = `rounded-2xl border px-4 py-3 text-sm font-medium ${tone}`;
}

function setLoginButtonState(isLoading) {
    const button = byId('adminLoginBtn');
    if (!button) return;

    if (!loginButtonDefaultMarkup) {
        loginButtonDefaultMarkup = button.innerHTML;
    }

    button.disabled = Boolean(isLoading);
    button.setAttribute('aria-busy', isLoading ? 'true' : 'false');
    button.innerHTML = isLoading
        ? '<i class="fa-solid fa-spinner fa-spin"></i><span>Signing in...</span>'
        : loginButtonDefaultMarkup;
}

function showModal(title, content) {
    byId('modalTitle').textContent = title;
    byId('modalBody').innerHTML = content;
    byId('modal').classList.add('open');
}

function closeModal() {
    byId('modal').classList.remove('open');
}

function clearStoredSession() {
    removeSessionValue(STORAGE_KEYS.token);
    removeSessionValue(STORAGE_KEYS.user);
    removeSessionValue(STORAGE_KEYS.refresh);
}

function storeSession(token, admin) {
    state.token = token || '';
    state.admin = admin || null;
    writeSessionValue(STORAGE_KEYS.token, state.token);
    writeSessionValue(STORAGE_KEYS.user, JSON.stringify(state.admin || {}));
}

function setAdminIdentity() {
    const name = state.admin?.name || 'Admin';
    byId('adminName').textContent = name;
    byId('adminInitials').textContent = String(name || 'A').trim().charAt(0).toUpperCase() || 'A';
}

function updateConnectionMeta(connected) {
    const badge = byId('connectionBadge');
    const label = byId('connectionLabel');
    const lastUpdated = byId('lastUpdated');
    if (!badge || !label || !lastUpdated) return;

    badge.className = `inline-flex h-2.5 w-2.5 rounded-full ${connected ? 'bg-emerald-500' : 'bg-amber-400'}`;
    label.textContent = connected
        ? `Connected as ${state.admin?.name || 'admin'}`
        : 'Waiting for admin login';
    lastUpdated.textContent = state.lastUpdated
        ? `Updated ${formatDateTime(state.lastUpdated)}`
        : 'No data loaded';
}

function showAuthGate(message = '') {
    byId('authGate').classList.remove('hidden');
    document.body.classList.add('overflow-hidden');
    updateConnectionMeta(false);
    setLoginMessage(message, 'error');
}

function hideAuthGate() {
    byId('authGate').classList.add('hidden');
    document.body.classList.remove('overflow-hidden');
}

function expireSession(message = 'Your admin session has expired.') {
    clearStoredSession();
    state.token = '';
    state.admin = null;
    showAuthGate(message);
    setAdminIdentity();
}

function normalizeProduct(product = {}) {
    return {
        id: toNumber(product.id),
        productId: product.product_id || product.productId || '',
        categoryId: String(product.category_id || product.categoryId || ''),
        name: String(product.name || 'Unnamed product'),
        category: String(product.category_name || product.category || 'Uncategorized'),
        description: String(product.description || ''),
        price: toNumber(product.price),
        discount: toNumber(product.discount),
        stock: toNumber(product.stock_count ?? product.stock),
        unit: String(product.unit || 'unit'),
        image: String(product.image || ''),
        status: String(product.status || 'inactive'),
        updatedAt: product.updated_at || product.updatedAt || ''
    };
}

function normalizeOrder(order = {}) {
    let items = Array.isArray(order.items) ? order.items : [];
    if (!items.length && typeof order.items === 'string') {
        try {
            items = JSON.parse(order.items);
        } catch (error) {
            items = [];
        }
    }

    return {
        id: toNumber(order.id),
        orderId: order.order_id || order.orderId || '',
        userId: order.user_id ? toNumber(order.user_id) : null,
        customerName: String(order.customer_name || order.customerName || 'Unknown'),
        customerPhone: String(order.customer_phone || order.customerPhone || ''),
        customerEmail: String(order.customer_email || order.customerEmail || ''),
        deliveryAddress: String(order.delivery_address || order.deliveryAddress || ''),
        items,
        subtotal: toNumber(order.subtotal_amount ?? order.subtotal),
        discountAmount: toNumber(order.discount_amount ?? order.discountAmount),
        shippingCharge: toNumber(order.shipping_charge ?? order.shippingCharge),
        couponCode: String(order.coupon_code || order.couponCode || ''),
        total: toNumber(order.total_amount ?? order.total),
        paymentMethod: String(order.payment_method || order.paymentMethod || 'cash'),
        paymentStatus: String(order.payment_status || order.paymentStatus || 'pending'),
        status: String(order.order_status || order.status || 'pending'),
        notes: String(order.notes || ''),
        createdAt: order.created_at || order.createdAt || ''
    };
}

function normalizeUser(user = {}) {
    const isActive = toBoolean(user.is_active ?? (user.status !== 'blocked'));
    return {
        id: toNumber(user.id),
        name: String(user.name || 'Unnamed user'),
        email: String(user.email || ''),
        phone: String(user.phone || ''),
        role: String(user.role || 'user'),
        status: isActive ? 'active' : 'blocked',
        isActive,
        emailVerified: toBoolean(user.is_email_verified),
        totalOrders: toNumber(user.total_orders ?? user.totalOrders),
        createdAt: user.created_at || user.createdAt || '',
        lastLogin: user.last_login || user.lastLogin || ''
    };
}

function normalizeCategory(category = {}) {
    return {
        id: String(category.id || ''),
        name: String(category.name || 'Unnamed'),
        description: String(category.description || ''),
        productCount: toNumber(category.product_count ?? category.productCount),
        isActive: toBoolean(category.is_active ?? (category.status === 'active'))
    };
}

function normalizeCoupon(coupon = {}) {
    return {
        id: toNumber(coupon.id),
        code: String(coupon.code || ''),
        type: String(coupon.type || 'fixed'),
        value: toNumber(coupon.value),
        minOrder: toNumber(coupon.min_order_amount ?? coupon.minOrder),
        usageLimit: coupon.usage_limit == null ? null : toNumber(coupon.usage_limit),
        usageCount: toNumber(coupon.usage_count ?? coupon.usageCount),
        expiry: coupon.expiry_date || coupon.expiry || '',
        isActive: toBoolean(coupon.is_active ?? (coupon.status === 'active'))
    };
}

function normalizeSettings(settings = {}) {
    return {
        storeName: String(settings.storeName || ''),
        storeEmail: String(settings.storeEmail || ''),
        storePhone: String(settings.storePhone || ''),
        storeAddress: String(settings.storeAddress || ''),
        whatsappPhone: String(settings.whatsappPhone || ''),
        businessHours: String(settings.businessHours || ''),
        taxRate: toNumber(settings.taxRate),
        shippingCharge: toNumber(settings.shippingCharge),
        freeShippingAbove: toNumber(settings.freeShippingAbove),
        deliveryRadiusKm: toNumber(settings.deliveryRadiusKm),
        stockAlertThreshold: toNumber(settings.stockAlertThreshold || 10)
    };
}

function getLowStockProducts() {
    const threshold = Math.max(0, toNumber(state.settings.stockAlertThreshold || 10));
    return state.products
        .filter((product) => product.stock <= threshold)
        .sort((a, b) => a.stock - b.stock);
}

function getDayBoundary(offsetDays = 0) {
    const date = new Date();
    date.setHours(0, 0, 0, 0);
    date.setDate(date.getDate() + offsetDays);
    return date;
}

function calculateDailyChange(today, yesterday) {
    if (yesterday === 0) {
        return today > 0 ? 100 : 0;
    }
    return Math.round(((today - yesterday) / yesterday) * 100);
}

function calculateDashboardChanges() {
    const startToday = getDayBoundary(0);
    const startTomorrow = getDayBoundary(1);
    const startYesterday = getDayBoundary(-1);
    const endYesterday = startToday;

    const todayOrders = state.orders.filter((order) => {
        const createdAt = new Date(order.createdAt);
        return createdAt >= startToday && createdAt < startTomorrow;
    });

    const yesterdayOrders = state.orders.filter((order) => {
        const createdAt = new Date(order.createdAt);
        return createdAt >= startYesterday && createdAt < endYesterday;
    });

    const todayRevenue = todayOrders.reduce((sum, order) => sum + order.total, 0);
    const yesterdayRevenue = yesterdayOrders.reduce((sum, order) => sum + order.total, 0);

    return {
        ordersChange: calculateDailyChange(todayOrders.length, yesterdayOrders.length),
        revenueChange: calculateDailyChange(todayRevenue, yesterdayRevenue)
    };
}

function buildSalesSeries(period = 'daily') {
    const orders = [...state.orders];
    const today = getDayBoundary(0);
    const series = [];

    if (period === 'monthly') {
        for (let index = 5; index >= 0; index -= 1) {
            const date = new Date(today.getFullYear(), today.getMonth() - index, 1);
            const next = new Date(today.getFullYear(), today.getMonth() - index + 1, 1);
            const total = orders
                .filter((order) => {
                    const createdAt = new Date(order.createdAt);
                    return createdAt >= date && createdAt < next;
                })
                .reduce((sum, order) => sum + order.total, 0);
            series.push({
                label: date.toLocaleDateString('en-IN', { month: 'short' }),
                total
            });
        }
        return series;
    }

    if (period === 'weekly') {
        for (let index = 7; index >= 0; index -= 1) {
            const start = getDayBoundary(-(index * 7 + 6));
            const end = getDayBoundary(-(index * 7 - 1));
            const total = orders
                .filter((order) => {
                    const createdAt = new Date(order.createdAt);
                    return createdAt >= start && createdAt < end;
                })
                .reduce((sum, order) => sum + order.total, 0);
            series.push({
                label: `${start.toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })}`,
                total
            });
        }
        return series;
    }

    for (let index = 6; index >= 0; index -= 1) {
        const start = getDayBoundary(-index);
        const end = getDayBoundary(-index + 1);
        const total = orders
            .filter((order) => {
                const createdAt = new Date(order.createdAt);
                return createdAt >= start && createdAt < end;
            })
            .reduce((sum, order) => sum + order.total, 0);
        series.push({
            label: start.toLocaleDateString('en-IN', { weekday: 'short' }),
            total
        });
    }

    return series;
}

function computeTopProducts(limit = 5) {
    const soldMap = new Map();
    const productLookup = new Map(state.products.map((product) => [String(product.id), product]));

    state.orders.forEach((order) => {
        order.items.forEach((item = {}) => {
            const key = String(item.productId || item.id || item.name || 'unknown');
            const quantity = toNumber(item.quantity ?? item.qty ?? 1);
            const matchedProduct = productLookup.get(String(item.productId || item.id || ''));
            const label = matchedProduct?.name || item.name || 'Unknown item';
            const current = soldMap.get(key) || { name: label, sold: 0 };
            current.sold += quantity;
            soldMap.set(key, current);
        });
    });

    return [...soldMap.values()]
        .sort((a, b) => b.sold - a.sold)
        .slice(0, limit);
}

function badgeClassForStatus(status) {
    const value = String(status || '').toLowerCase();
    if (value === 'delivered' || value === 'active' || value === 'paid') return 'badge-success';
    if (value === 'processing' || value === 'shipped') return 'badge-info';
    if (value === 'pending') return 'badge-warning';
    if (value === 'cancelled' || value === 'blocked' || value === 'failed' || value === 'inactive') return 'badge-danger';
    return 'badge-neutral';
}

function renderChart(canvasId, chartKey, chartType, labels, values) {
    const canvas = byId(canvasId);
    if (!canvas || typeof Chart === 'undefined') return;

    const previous = state.charts[chartKey];
    if (previous) {
        previous.destroy();
    }

    state.charts[chartKey] = new Chart(canvas.getContext('2d'), {
        type: chartType,
        data: {
            labels,
            datasets: [{
                label: 'Sales',
                data: values,
                borderColor: '#4f46e5',
                backgroundColor: chartType === 'line' ? 'rgba(79, 70, 229, 0.12)' : '#4f46e5',
                fill: chartType === 'line',
                tension: 0.35,
                borderRadius: chartType === 'bar' ? 8 : 0,
                pointRadius: chartType === 'line' ? 4 : 0
            }]
        },
        options: {
            responsive: true,
            maintainAspectRatio: false,
            plugins: { legend: { display: false } },
            scales: {
                y: { beginAtZero: true, grid: { color: '#e2e8f0' } },
                x: { grid: { display: false } }
            }
        }
    });
}

function renderDashboard() {
    const orderMetrics = state.metrics?.orders || {};
    const productMetrics = state.metrics?.products || {};
    const userMetrics = state.metrics?.users || {};
    const changes = calculateDashboardChanges();

    byId('dashboardTotalUsers').textContent = formatNumber(userMetrics.total_users || state.users.length);
    byId('dashboardTotalProducts').textContent = formatNumber(productMetrics.total_products || state.products.length);
    byId('dashboardTotalOrders').textContent = formatNumber(orderMetrics.total_orders || state.orders.length);
    byId('dashboardTotalRevenue').textContent = formatCurrency(orderMetrics.total_revenue || state.orders.reduce((sum, order) => sum + order.total, 0));
    byId('statOrders').textContent = formatNumber(orderMetrics.today_orders);
    byId('statRevenue').textContent = formatCurrency(orderMetrics.today_revenue);
    byId('statPending').textContent = formatNumber(orderMetrics.pending_orders);
    byId('statLowStock').textContent = formatNumber(productMetrics.low_stock || getLowStockProducts().length);

    const ordersChange = byId('ordersChange');
    const revenueChange = byId('revenueChange');
    ordersChange.textContent = `${changes.ordersChange >= 0 ? '+' : ''}${changes.ordersChange}%`;
    revenueChange.textContent = `${changes.revenueChange >= 0 ? '+' : ''}${changes.revenueChange}%`;
    ordersChange.className = `font-semibold ${changes.ordersChange >= 0 ? 'text-emerald-600' : 'text-rose-600'}`;
    revenueChange.className = `font-semibold ${changes.revenueChange >= 0 ? 'text-emerald-600' : 'text-rose-600'}`;

    const salesSeries = buildSalesSeries(state.chartPeriod);
    renderChart('salesChart', 'sales', 'line', salesSeries.map((item) => item.label), salesSeries.map((item) => item.total));

    const topProducts = computeTopProducts();
    const topProductsList = byId('topProductsList');
    const maxSold = Math.max(...topProducts.map((product) => product.sold), 1);
    topProductsList.innerHTML = topProducts.length
        ? topProducts.map((product, index) => `
            <div class="flex items-center gap-3">
                <div class="flex h-9 w-9 items-center justify-center rounded-2xl bg-indigo-100 text-sm font-semibold text-indigo-700">${index + 1}</div>
                <div class="flex-1">
                    <div class="flex items-center justify-between gap-3">
                        <p class="truncate text-sm font-semibold text-slate-800">${escapeHtml(product.name)}</p>
                        <span class="text-xs font-semibold text-slate-400">${formatNumber(product.sold)} sold</span>
                    </div>
                    <div class="mt-2 h-2 rounded-full bg-slate-100">
                        <div class="h-2 rounded-full bg-indigo-600" style="width:${Math.max(12, (product.sold / maxSold) * 100)}%"></div>
                    </div>
                </div>
            </div>
        `).join('')
        : '<p class="text-sm text-slate-500">No product sales found yet.</p>';

    const recentOrders = [...state.orders].slice(0, 5);
    byId('recentOrdersTable').innerHTML = recentOrders.length
        ? recentOrders.map((order) => `
            <tr>
                <td data-label="Order" class="px-5 py-4 font-semibold text-slate-900">${escapeHtml(order.orderId)}</td>
                <td data-label="Customer" class="px-5 py-4 text-slate-600">${escapeHtml(order.customerName)}</td>
                <td data-label="Items" class="px-5 py-4 text-slate-600">${formatNumber(order.items.length)} items</td>
                <td data-label="Total" class="px-5 py-4 font-semibold text-slate-900">${formatCurrency(order.total)}</td>
                <td data-label="Status" class="px-5 py-4"><span class="badge ${badgeClassForStatus(order.status)}">${escapeHtml(capitalize(order.status))}</span></td>
                <td data-label="Placed" class="px-5 py-4 text-slate-600">${formatDate(order.createdAt)}</td>
                <td data-label="Action" class="px-5 py-4 text-right">
                    <button data-action="view-order" data-id="${escapeHtml(order.orderId)}" class="rounded-xl border border-slate-200 px-3 py-2 text-sm font-semibold text-slate-600 transition hover:border-indigo-200 hover:text-indigo-700">View</button>
                </td>
            </tr>
        `).join('')
        : '<tr><td colspan="7" class="px-5 py-8 text-center text-slate-500">No orders yet.</td></tr>';
}

function renderProducts() {
    const searchTerm = String(byId('productSearch')?.value || '').trim().toLowerCase();
    const categoryValue = String(byId('productCategoryFilter')?.value || '');
    const statusValue = String(byId('productStatusFilter')?.value || '');

    const categories = [...new Set(state.categories.map((category) => category.name).filter(Boolean))];
    byId('productCategoryFilter').innerHTML = '<option value="">All categories</option>' +
        categories.map((category) => `<option value="${escapeHtml(category)}">${escapeHtml(category)}</option>`).join('');
    byId('productCategoryFilter').value = categoryValue;

    const filtered = state.products.filter((product) => {
        const matchesSearch = !searchTerm
            || product.name.toLowerCase().includes(searchTerm)
            || product.productId.toLowerCase().includes(searchTerm);
        const matchesCategory = !categoryValue || product.category === categoryValue;
        const matchesStatus = !statusValue || product.status === statusValue;
        return matchesSearch && matchesCategory && matchesStatus;
    });

    byId('productsTable').innerHTML = filtered.length
        ? filtered.map((product) => `
            <tr>
                <td data-label="Product" class="px-5 py-4">
                    <div class="flex items-center gap-3">
                        <div class="flex h-11 w-11 items-center justify-center rounded-2xl bg-slate-100 text-slate-400">
                            <i class="fa-solid fa-box"></i>
                        </div>
                        <div>
                            <p class="font-semibold text-slate-900">${escapeHtml(product.name)}</p>
                            <p class="text-xs text-slate-400">${escapeHtml(product.productId || `ID ${product.id}`)}</p>
                        </div>
                    </div>
                </td>
                <td data-label="Category" class="px-5 py-4 text-slate-600">${escapeHtml(product.category)}</td>
                <td data-label="Price" class="px-5 py-4 font-semibold text-slate-900">${formatCurrency(product.price)}</td>
                <td data-label="Stock" class="px-5 py-4 ${product.stock <= 10 ? 'font-semibold text-rose-600' : 'text-slate-600'}">${formatNumber(product.stock)}</td>
                <td data-label="Status" class="px-5 py-4"><span class="badge ${badgeClassForStatus(product.status)}">${escapeHtml(capitalize(product.status))}</span></td>
                <td data-label="Action" class="px-5 py-4 text-right">
                    <div class="inline-flex flex-wrap justify-end gap-2">
                        <button data-action="view-product" data-id="${product.id}" class="rounded-xl border border-slate-200 px-3 py-2 text-sm font-semibold text-slate-600 transition hover:border-indigo-200 hover:text-indigo-700">View</button>
                        <button data-action="edit-product" data-id="${product.id}" class="rounded-xl border border-slate-200 px-3 py-2 text-sm font-semibold text-indigo-600 transition hover:border-indigo-200 hover:text-indigo-700">Edit</button>
                        <button data-action="toggle-product-status" data-id="${product.id}" class="rounded-xl border border-slate-200 px-3 py-2 text-sm font-semibold ${product.status === 'active' ? 'text-rose-600 hover:border-rose-200' : 'text-emerald-600 hover:border-emerald-200'}">
                            ${product.status === 'active' ? 'Deactivate' : 'Activate'}
                        </button>
                        <button data-action="delete-product" data-id="${product.id}" class="rounded-xl border border-slate-200 px-3 py-2 text-sm font-semibold text-rose-600 transition hover:border-rose-200 hover:text-rose-700">Delete</button>
                    </div>
                </td>
            </tr>
        `).join('')
        : '<tr><td colspan="6" class="px-5 py-8 text-center text-slate-500">No products match the current filters.</td></tr>';

    byId('productsCount').textContent = `Showing ${formatNumber(filtered.length)} products`;
}

function renderOrders() {
    const searchTerm = String(byId('orderSearch')?.value || '').trim().toLowerCase();
    const statusValue = String(byId('orderStatusFilter')?.value || '');
    const fromValue = byId('orderDateFrom')?.value || '';
    const toValue = byId('orderDateTo')?.value || '';

    const filtered = state.orders.filter((order) => {
        const matchesSearch = !searchTerm
            || order.orderId.toLowerCase().includes(searchTerm)
            || order.customerName.toLowerCase().includes(searchTerm)
            || order.customerPhone.toLowerCase().includes(searchTerm);
        const matchesStatus = !statusValue || order.status === statusValue;
        const createdAt = order.createdAt ? new Date(order.createdAt) : null;
        const matchesFrom = !fromValue || (createdAt && createdAt >= new Date(fromValue));
        const matchesTo = !toValue || (createdAt && createdAt <= new Date(`${toValue}T23:59:59`));
        return matchesSearch && matchesStatus && matchesFrom && matchesTo;
    });

    byId('ordersTable').innerHTML = filtered.length
        ? filtered.map((order) => `
            <tr>
                <td data-label="Order" class="px-5 py-4">
                    <p class="font-semibold text-slate-900">${escapeHtml(order.orderId)}</p>
                    <p class="text-xs text-slate-400">${escapeHtml(capitalize(order.paymentMethod))}</p>
                </td>
                <td data-label="Customer" class="px-5 py-4">
                    <p class="font-medium text-slate-800">${escapeHtml(order.customerName)}</p>
                    <p class="text-xs text-slate-400">${escapeHtml(order.customerPhone)}</p>
                </td>
                <td data-label="Items" class="px-5 py-4 text-slate-600">${formatNumber(order.items.length)} items</td>
                <td data-label="Total" class="px-5 py-4 font-semibold text-slate-900">${formatCurrency(order.total)}</td>
                <td data-label="Payment" class="px-5 py-4"><span class="badge ${badgeClassForStatus(order.paymentStatus)}">${escapeHtml(capitalize(order.paymentStatus))}</span></td>
                <td data-label="Status" class="px-5 py-4">
                    <select data-order-status="${escapeHtml(order.orderId)}" class="rounded-xl border border-slate-200 px-3 py-2 text-sm outline-none focus:border-indigo-400 focus:ring-4 focus:ring-indigo-100">
                        ${ORDER_STATUSES.map((status) => `<option value="${status}" ${order.status === status ? 'selected' : ''}>${capitalize(status)}</option>`).join('')}
                    </select>
                </td>
                <td data-label="Placed" class="px-5 py-4 text-slate-600">${formatDate(order.createdAt)}</td>
                <td data-label="Action" class="px-5 py-4 text-right">
                    <button data-action="view-order" data-id="${escapeHtml(order.orderId)}" class="rounded-xl border border-slate-200 px-3 py-2 text-sm font-semibold text-slate-600 transition hover:border-indigo-200 hover:text-indigo-700">View</button>
                </td>
            </tr>
        `).join('')
        : '<tr><td colspan="8" class="px-5 py-8 text-center text-slate-500">No orders match the current filters.</td></tr>';

    byId('ordersCount').textContent = `Showing ${formatNumber(filtered.length)} orders`;
}

function renderUsers() {
    const searchTerm = String(byId('userSearch')?.value || '').trim().toLowerCase();
    const statusValue = String(byId('userStatusFilter')?.value || '');
    const filtered = state.users.filter((user) => {
        const matchesSearch = !searchTerm
            || user.name.toLowerCase().includes(searchTerm)
            || user.email.toLowerCase().includes(searchTerm)
            || user.phone.toLowerCase().includes(searchTerm);
        const matchesStatus = !statusValue || user.status === statusValue;
        return matchesSearch && matchesStatus;
    });

    byId('usersTable').innerHTML = filtered.length
        ? filtered.map((user) => `
            <tr>
                <td data-label="User" class="px-5 py-4">
                    <div class="flex items-center gap-3">
                        <div class="flex h-10 w-10 items-center justify-center rounded-2xl bg-gradient-to-br from-indigo-600 to-indigo-500 text-sm font-semibold text-white">${escapeHtml(user.name.charAt(0).toUpperCase())}</div>
                        <div>
                            <p class="font-semibold text-slate-900">${escapeHtml(user.name)}</p>
                            <p class="text-xs text-slate-400">${escapeHtml(user.role)}</p>
                        </div>
                    </div>
                </td>
                <td data-label="Email" class="px-5 py-4 text-slate-600">${escapeHtml(user.email)}</td>
                <td data-label="Phone" class="px-5 py-4 text-slate-600">${escapeHtml(user.phone || '-')}</td>
                <td data-label="Orders" class="px-5 py-4 text-slate-600">${formatNumber(user.totalOrders)}</td>
                <td data-label="Joined" class="px-5 py-4 text-slate-600">${formatDate(user.createdAt)}</td>
                <td data-label="Status" class="px-5 py-4"><span class="badge ${badgeClassForStatus(user.status)}">${escapeHtml(capitalize(user.status))}</span></td>
                <td data-label="Action" class="px-5 py-4 text-right">
                    <div class="inline-flex gap-2">
                        <button data-action="view-user" data-id="${user.id}" class="rounded-xl border border-slate-200 px-3 py-2 text-sm font-semibold text-slate-600 transition hover:border-indigo-200 hover:text-indigo-700">View</button>
                        <button data-action="toggle-user" data-id="${user.id}" class="rounded-xl border border-slate-200 px-3 py-2 text-sm font-semibold ${user.status === 'active' ? 'text-rose-600 hover:border-rose-200' : 'text-emerald-600 hover:border-emerald-200'}">
                            ${user.status === 'active' ? 'Block' : 'Unblock'}
                        </button>
                    </div>
                </td>
            </tr>
        `).join('')
        : '<tr><td colspan="7" class="px-5 py-8 text-center text-slate-500">No users match the current filters.</td></tr>';
}

function renderCategories() {
    byId('categoriesList').innerHTML = state.categories.length
        ? state.categories.map((category) => `
            <article class="rounded-[1.5rem] border border-slate-200 bg-slate-50 p-5">
                <div class="flex items-start justify-between gap-3">
                    <div>
                        <p class="text-lg font-semibold text-slate-900">${escapeHtml(category.name)}</p>
                        <p class="mt-2 text-sm leading-6 text-slate-500">${escapeHtml(category.description || 'No description added.')}</p>
                    </div>
                    <span class="badge ${category.isActive ? 'badge-success' : 'badge-neutral'}">${category.isActive ? 'Active' : 'Hidden'}</span>
                </div>
                <p class="mt-4 text-sm font-semibold text-slate-700">${formatNumber(category.productCount)} products</p>
            </article>
        `).join('')
        : '<p class="text-sm text-slate-500">No categories found.</p>';
}

function renderCoupons() {
    const totalCoupons = state.coupons.length;
    const activeCoupons = state.coupons.filter((coupon) => coupon.isActive);
    const totalUsage = state.coupons.reduce((sum, coupon) => sum + coupon.usageCount, 0);

    byId('couponTotalCount').textContent = formatNumber(totalCoupons);
    byId('couponActiveCount').textContent = formatNumber(activeCoupons.length);
    byId('couponUsageCount').textContent = formatNumber(totalUsage);

    byId('couponsTable').innerHTML = state.coupons.length
        ? state.coupons.map((coupon) => `
            <tr>
                <td data-label="Code" class="px-5 py-4 font-semibold text-slate-900">${escapeHtml(coupon.code)}</td>
                <td data-label="Type" class="px-5 py-4 text-slate-600">${escapeHtml(capitalize(coupon.type))}</td>
                <td data-label="Value" class="px-5 py-4 font-semibold text-slate-900">${coupon.type === 'percentage' ? `${formatNumber(coupon.value)}%` : formatCurrency(coupon.value)}</td>
                <td data-label="Min Order" class="px-5 py-4 text-slate-600">${formatCurrency(coupon.minOrder)}</td>
                <td data-label="Usage" class="px-5 py-4 text-slate-600">${coupon.usageLimit ? `${formatNumber(coupon.usageCount)} / ${formatNumber(coupon.usageLimit)}` : formatNumber(coupon.usageCount)}</td>
                <td data-label="Expiry" class="px-5 py-4 text-slate-600">${formatDate(coupon.expiry)}</td>
                <td data-label="Status" class="px-5 py-4"><span class="badge ${coupon.isActive ? 'badge-success' : 'badge-neutral'}">${coupon.isActive ? 'Active' : 'Inactive'}</span></td>
                <td data-label="Action" class="px-5 py-4 text-right">
                    <div class="inline-flex flex-wrap justify-end gap-2">
                        <button data-action="edit-coupon" data-id="${coupon.id}" class="rounded-xl border border-slate-200 px-3 py-2 text-sm font-semibold text-indigo-600 transition hover:border-indigo-200 hover:text-indigo-700">Edit</button>
                        <button data-action="toggle-coupon" data-id="${coupon.id}" class="rounded-xl border border-slate-200 px-3 py-2 text-sm font-semibold ${coupon.isActive ? 'text-rose-600 hover:border-rose-200' : 'text-emerald-600 hover:border-emerald-200'}">
                            ${coupon.isActive ? 'Deactivate' : 'Activate'}
                        </button>
                        <button data-action="delete-coupon" data-id="${coupon.id}" class="rounded-xl border border-slate-200 px-3 py-2 text-sm font-semibold text-rose-600 transition hover:border-rose-200 hover:text-rose-700">Delete</button>
                    </div>
                </td>
            </tr>
        `).join('')
        : '<tr><td colspan="8" class="px-5 py-8 text-center text-slate-500">No coupons found.</td></tr>';

    const topCoupons = [...state.coupons]
        .sort((a, b) => b.usageCount - a.usageCount)
        .slice(0, 5);

    byId('couponPerformance').innerHTML = topCoupons.length
        ? topCoupons.map((coupon) => `
            <div class="rounded-[1.25rem] border border-slate-200 bg-slate-50 p-4">
                <div class="flex items-center justify-between gap-3">
                    <div>
                        <p class="font-semibold text-slate-900">${escapeHtml(coupon.code)}</p>
                        <p class="mt-1 text-sm text-slate-500">${coupon.type === 'percentage' ? `${formatNumber(coupon.value)}% off` : `${formatCurrency(coupon.value)} off`} on orders above ${formatCurrency(coupon.minOrder)}</p>
                    </div>
                    <span class="badge ${coupon.isActive ? 'badge-success' : 'badge-neutral'}">${coupon.isActive ? 'Live' : 'Paused'}</span>
                </div>
                <p class="mt-3 text-sm font-medium text-slate-600">Redemptions: ${coupon.usageLimit ? `${formatNumber(coupon.usageCount)} / ${formatNumber(coupon.usageLimit)}` : formatNumber(coupon.usageCount)}</p>
            </div>
        `).join('')
        : '<p class="text-sm text-slate-500">No coupon usage data yet. Create an offer to start tracking performance.</p>';
}

function renderInventory() {
    const lowStockProducts = getLowStockProducts();
    byId('lowStockList').innerHTML = lowStockProducts.length
        ? lowStockProducts.map((product) => `
            <div class="flex items-center justify-between gap-4 rounded-[1.25rem] border border-rose-100 bg-rose-50 p-4">
                <div class="flex items-center gap-3">
                    <div class="flex h-11 w-11 items-center justify-center rounded-2xl bg-rose-100 text-rose-600">
                        <i class="fa-solid fa-triangle-exclamation"></i>
                    </div>
                    <div>
                        <p class="font-semibold text-slate-900">${escapeHtml(product.name)}</p>
                        <p class="text-sm text-rose-600">${product.stock === 0 ? 'Out of stock' : `Only ${formatNumber(product.stock)} left`}</p>
                    </div>
                </div>
                <button data-action="restock-product" data-id="${product.id}" class="rounded-xl border border-rose-200 px-3 py-2 text-sm font-semibold text-rose-600 transition hover:bg-rose-100">Restock</button>
            </div>
        `).join('')
        : '<p class="text-sm text-slate-500">No low stock alerts right now.</p>';

    const select = byId('adjustProduct');
    select.innerHTML = '<option value="">Select product</option>' +
        state.products.map((product) => `<option value="${product.id}">${escapeHtml(product.name)} (${formatNumber(product.stock)})</option>`).join('');
}

function renderReports() {
    const series = buildSalesSeries('daily');
    renderChart('salesReportChart', 'reports', 'bar', series.map((item) => item.label), series.map((item) => item.total));

    const userMetrics = state.metrics?.users || {};
    const orderMetrics = state.metrics?.orders || {};
    const productMetrics = state.metrics?.products || {};
    const avgOrderValue = state.orders.length
        ? state.orders.reduce((sum, order) => sum + order.total, 0) / state.orders.length
        : 0;

    byId('userInsights').innerHTML = `
        <div class="rounded-[1.25rem] bg-indigo-50 p-4">
            <p class="text-sm text-slate-500">Total users</p>
            <p class="mt-2 text-3xl font-semibold text-slate-900">${formatNumber(userMetrics.total_users || state.users.length)}</p>
        </div>
        <div class="rounded-[1.25rem] bg-emerald-50 p-4">
            <p class="text-sm text-slate-500">New users (30 days)</p>
            <p class="mt-2 text-3xl font-semibold text-slate-900">${formatNumber(userMetrics.new_users_30_days)}</p>
        </div>
        <div class="rounded-[1.25rem] bg-amber-50 p-4">
            <p class="text-sm text-slate-500">Average order value</p>
            <p class="mt-2 text-3xl font-semibold text-slate-900">${formatCurrency(avgOrderValue)}</p>
        </div>
        <div class="rounded-[1.25rem] bg-rose-50 p-4">
            <p class="text-sm text-slate-500">Low stock pressure</p>
            <p class="mt-2 text-3xl font-semibold text-slate-900">${formatNumber(productMetrics.low_stock || getLowStockProducts().length)}</p>
            <p class="mt-2 text-xs text-slate-500">Revenue till date: ${formatCurrency(orderMetrics.total_revenue)}</p>
        </div>
    `;
}

function renderSettings() {
    byId('storeName').value = state.settings.storeName || '';
    byId('storeEmail').value = state.settings.storeEmail || '';
    byId('storePhone').value = state.settings.storePhone || '';
    byId('storeAddress').value = state.settings.storeAddress || '';
    byId('whatsappPhone').value = state.settings.whatsappPhone || '';
    byId('businessHours').value = state.settings.businessHours || '';
    byId('taxRate').value = state.settings.taxRate || 0;
    byId('shippingCharge').value = state.settings.shippingCharge || 0;
    byId('freeShippingAbove').value = state.settings.freeShippingAbove || 0;
    byId('deliveryRadiusKm').value = state.settings.deliveryRadiusKm || 0;
    byId('stockAlertThreshold').value = state.settings.stockAlertThreshold || 10;
}

function renderAll() {
    renderDashboard();
    renderProducts();
    renderOrders();
    renderUsers();
    renderCategories();
    renderCoupons();
    renderInventory();
    renderReports();
    renderSettings();
    updateConnectionMeta(true);
}

function findOrder(orderId) {
    return state.orders.find((order) => order.orderId === orderId);
}

function findProduct(productId) {
    return state.products.find((product) => product.id === toNumber(productId));
}

function findUser(userId) {
    return state.users.find((user) => user.id === toNumber(userId));
}

function findCoupon(couponId) {
    return state.coupons.find((coupon) => coupon.id === toNumber(couponId));
}

function resolveProductCategoryId(product = {}) {
    const safeProduct = product && typeof product === 'object' ? product : {};
    const directCategoryId = String(safeProduct.categoryId || '').trim();
    if (directCategoryId) {
        return directCategoryId;
    }

    const categoryName = String(safeProduct.category || '').trim().toLowerCase();
    return state.categories.find((category) => category.name.toLowerCase() === categoryName)?.id || '';
}

function buildProductFormMarkup(product = null) {
    const categoryId = resolveProductCategoryId(product);
    const categoryOptions = state.categories.length
        ? state.categories.map((category) => `
            <option value="${escapeHtml(category.id)}" ${String(category.id) === categoryId ? 'selected' : ''}>
                ${escapeHtml(category.name)}
            </option>
        `).join('')
        : '<option value="">No categories available</option>';

    return `
        <form id="productForm" class="space-y-5">
            <input type="hidden" name="productId" value="${escapeHtml(product?.id || '')}">
            <div class="grid gap-4 sm:grid-cols-2">
                <div class="sm:col-span-2">
                    <label class="mb-2 block text-sm font-medium text-slate-700">Product name</label>
                    <input name="name" value="${escapeHtml(product?.name || '')}" required
                        class="w-full rounded-2xl border border-slate-200 px-4 py-3 text-sm outline-none focus:border-indigo-400 focus:ring-4 focus:ring-indigo-100">
                </div>
                <div>
                    <label class="mb-2 block text-sm font-medium text-slate-700">Category</label>
                    <select name="categoryId" class="w-full rounded-2xl border border-slate-200 px-4 py-3 text-sm outline-none focus:border-indigo-400 focus:ring-4 focus:ring-indigo-100">
                        <option value="">Select category</option>
                        ${categoryOptions}
                    </select>
                </div>
                <div>
                    <label class="mb-2 block text-sm font-medium text-slate-700">Status</label>
                    <select name="status" class="w-full rounded-2xl border border-slate-200 px-4 py-3 text-sm outline-none focus:border-indigo-400 focus:ring-4 focus:ring-indigo-100">
                        <option value="active" ${product?.status === 'inactive' ? '' : 'selected'}>Active</option>
                        <option value="inactive" ${product?.status === 'inactive' ? 'selected' : ''}>Inactive</option>
                    </select>
                </div>
                <div>
                    <label class="mb-2 block text-sm font-medium text-slate-700">Price (Rs.)</label>
                    <input name="price" type="number" min="0" step="0.01" value="${escapeHtml(product?.price ?? 0)}" required
                        class="w-full rounded-2xl border border-slate-200 px-4 py-3 text-sm outline-none focus:border-indigo-400 focus:ring-4 focus:ring-indigo-100">
                </div>
                <div>
                    <label class="mb-2 block text-sm font-medium text-slate-700">Discount (Rs.)</label>
                    <input name="discount" type="number" min="0" step="0.01" value="${escapeHtml(product?.discount ?? 0)}"
                        class="w-full rounded-2xl border border-slate-200 px-4 py-3 text-sm outline-none focus:border-indigo-400 focus:ring-4 focus:ring-indigo-100">
                </div>
                <div>
                    <label class="mb-2 block text-sm font-medium text-slate-700">Stock</label>
                    <input name="stock" type="number" min="0" step="1" value="${escapeHtml(product?.stock ?? 0)}"
                        class="w-full rounded-2xl border border-slate-200 px-4 py-3 text-sm outline-none focus:border-indigo-400 focus:ring-4 focus:ring-indigo-100">
                </div>
                <div>
                    <label class="mb-2 block text-sm font-medium text-slate-700">Unit</label>
                    <input name="unit" value="${escapeHtml(product?.unit || 'piece')}"
                        class="w-full rounded-2xl border border-slate-200 px-4 py-3 text-sm outline-none focus:border-indigo-400 focus:ring-4 focus:ring-indigo-100">
                </div>
                <div class="sm:col-span-2">
                    <label class="mb-2 block text-sm font-medium text-slate-700">Image URL / path</label>
                    <input name="image" value="${escapeHtml(product?.image || '')}"
                        class="w-full rounded-2xl border border-slate-200 px-4 py-3 text-sm outline-none focus:border-indigo-400 focus:ring-4 focus:ring-indigo-100">
                </div>
                <div class="sm:col-span-2">
                    <label class="mb-2 block text-sm font-medium text-slate-700">Description</label>
                    <textarea name="description" rows="4"
                        class="w-full rounded-2xl border border-slate-200 px-4 py-3 text-sm outline-none focus:border-indigo-400 focus:ring-4 focus:ring-indigo-100">${escapeHtml(product?.description || '')}</textarea>
                </div>
            </div>
            <div class="flex flex-wrap justify-end gap-3">
                <button type="button" id="cancelProductForm" class="rounded-2xl border border-slate-200 px-4 py-3 text-sm font-semibold text-slate-600 transition hover:border-slate-300 hover:text-slate-800">Cancel</button>
                <button type="submit" class="inline-flex items-center gap-2 rounded-2xl bg-indigo-600 px-5 py-3 text-sm font-semibold text-white transition hover:bg-indigo-700">
                    <i class="fa-solid fa-floppy-disk"></i>
                    <span>${product ? 'Update product' : 'Create product'}</span>
                </button>
            </div>
        </form>
    `;
}

function showProductForm(productId = '') {
    const product = productId ? findProduct(productId) : null;
    showModal(product ? 'Edit product' : 'Add product', buildProductFormMarkup(product));
}

function buildCouponFormMarkup(coupon = null) {
    return `
        <form id="couponForm" class="space-y-5">
            <input type="hidden" name="couponId" value="${escapeHtml(coupon?.id || '')}">
            <div class="grid gap-4 sm:grid-cols-2">
                <div>
                    <label class="mb-2 block text-sm font-medium text-slate-700">Coupon code</label>
                    <input name="code" value="${escapeHtml(coupon?.code || '')}" required
                        class="w-full rounded-2xl border border-slate-200 px-4 py-3 text-sm uppercase outline-none focus:border-indigo-400 focus:ring-4 focus:ring-indigo-100"
                        placeholder="WELCOME100">
                </div>
                <div>
                    <label class="mb-2 block text-sm font-medium text-slate-700">Type</label>
                    <select name="type" class="w-full rounded-2xl border border-slate-200 px-4 py-3 text-sm outline-none focus:border-indigo-400 focus:ring-4 focus:ring-indigo-100">
                        <option value="fixed" ${coupon?.type === 'percentage' ? '' : 'selected'}>Fixed amount</option>
                        <option value="percentage" ${coupon?.type === 'percentage' ? 'selected' : ''}>Percentage</option>
                    </select>
                </div>
                <div>
                    <label class="mb-2 block text-sm font-medium text-slate-700">Value</label>
                    <input name="value" type="number" min="0.01" step="0.01" value="${escapeHtml(coupon?.value ?? 0)}" required
                        class="w-full rounded-2xl border border-slate-200 px-4 py-3 text-sm outline-none focus:border-indigo-400 focus:ring-4 focus:ring-indigo-100">
                </div>
                <div>
                    <label class="mb-2 block text-sm font-medium text-slate-700">Minimum order (Rs.)</label>
                    <input name="minOrder" type="number" min="0" step="0.01" value="${escapeHtml(coupon?.minOrder ?? 0)}"
                        class="w-full rounded-2xl border border-slate-200 px-4 py-3 text-sm outline-none focus:border-indigo-400 focus:ring-4 focus:ring-indigo-100">
                </div>
                <div>
                    <label class="mb-2 block text-sm font-medium text-slate-700">Usage limit</label>
                    <input name="usageLimit" type="number" min="0" step="1" value="${coupon?.usageLimit == null ? '' : escapeHtml(coupon.usageLimit)}"
                        class="w-full rounded-2xl border border-slate-200 px-4 py-3 text-sm outline-none focus:border-indigo-400 focus:ring-4 focus:ring-indigo-100"
                        placeholder="Leave blank for unlimited">
                </div>
                <div>
                    <label class="mb-2 block text-sm font-medium text-slate-700">Expiry date</label>
                    <input name="expiry" type="date" value="${escapeHtml(coupon?.expiry ? String(coupon.expiry).slice(0, 10) : '')}"
                        class="w-full rounded-2xl border border-slate-200 px-4 py-3 text-sm outline-none focus:border-indigo-400 focus:ring-4 focus:ring-indigo-100">
                </div>
                <div class="sm:col-span-2">
                    <label class="inline-flex items-center gap-3 rounded-2xl border border-slate-200 bg-slate-50 px-4 py-3 text-sm font-medium text-slate-700">
                        <input name="isActive" type="checkbox" ${coupon?.isActive === false ? '' : 'checked'}>
                        Keep this coupon active
                    </label>
                </div>
            </div>
            <div class="flex flex-wrap justify-end gap-3">
                <button type="button" id="cancelCouponForm" class="rounded-2xl border border-slate-200 px-4 py-3 text-sm font-semibold text-slate-600 transition hover:border-slate-300 hover:text-slate-800">Cancel</button>
                <button type="submit" class="inline-flex items-center gap-2 rounded-2xl bg-indigo-600 px-5 py-3 text-sm font-semibold text-white transition hover:bg-indigo-700">
                    <i class="fa-solid fa-floppy-disk"></i>
                    <span>${coupon ? 'Update coupon' : 'Create coupon'}</span>
                </button>
            </div>
        </form>
    `;
}

function showCouponForm(couponId = '') {
    const coupon = couponId ? findCoupon(couponId) : null;
    showModal(coupon ? 'Edit coupon' : 'Create coupon', buildCouponFormMarkup(coupon));
}

function showOrderDetails(orderId) {
    const order = findOrder(orderId);
    if (!order) return;
    const linkedUser = order.userId ? findUser(order.userId) : null;
    const linkedAccountLabel = linkedUser
        ? escapeHtml(linkedUser.name)
        : order.userId
            ? `User #${escapeHtml(order.userId)}`
            : 'No linked account';
    const linkedAccountMeta = linkedUser
        ? escapeHtml(linkedUser.email || linkedUser.phone || `User #${linkedUser.id}`)
        : order.userId
            ? `Stored user ID: ${escapeHtml(order.userId)}`
            : 'Legacy guest order';

    const itemsMarkup = order.items.length
        ? order.items.map((item) => `
            <li class="flex items-center justify-between gap-3 rounded-2xl bg-slate-50 px-4 py-3">
                <span class="font-medium text-slate-800">${escapeHtml(item.name || `Product ${item.productId || item.id || ''}`)}</span>
                <span class="text-sm text-slate-500">${formatNumber(item.quantity ?? item.qty ?? 1)} x ${formatCurrency(item.price)}</span>
            </li>
        `).join('')
        : '<li class="rounded-2xl bg-slate-50 px-4 py-3 text-sm text-slate-500">No line items available.</li>';

    showModal('Order details', `
        <div class="space-y-5">
            <div class="grid gap-4 sm:grid-cols-2">
                <div class="rounded-2xl bg-slate-50 p-4">
                    <p class="text-xs uppercase tracking-[0.18em] text-slate-400">Customer</p>
                    <p class="mt-2 text-lg font-semibold text-slate-900">${escapeHtml(order.customerName)}</p>
                    <p class="mt-1 text-sm text-slate-500">${escapeHtml(order.customerPhone || '-')}</p>
                    <p class="mt-1 text-sm text-slate-500">${escapeHtml(order.customerEmail || 'No email captured')}</p>
                </div>
                <div class="rounded-2xl bg-slate-50 p-4">
                    <p class="text-xs uppercase tracking-[0.18em] text-slate-400">Status</p>
                    <p class="mt-2 text-lg font-semibold text-slate-900">${escapeHtml(capitalize(order.status))}</p>
                    <p class="mt-1 text-sm text-slate-500">${formatDateTime(order.createdAt)}</p>
                    <p class="mt-1 text-sm text-slate-500">Payment: ${escapeHtml(capitalize(order.paymentStatus))} via ${escapeHtml(capitalize(order.paymentMethod))}</p>
                </div>
                <div class="rounded-2xl bg-slate-50 p-4 sm:col-span-2">
                    <p class="text-xs uppercase tracking-[0.18em] text-slate-400">Linked account</p>
                    <p class="mt-2 text-lg font-semibold text-slate-900">${linkedAccountLabel}</p>
                    <p class="mt-1 text-sm text-slate-500">${linkedAccountMeta}</p>
                </div>
            </div>
            <div>
                <p class="text-sm font-semibold text-slate-900">Items</p>
                <ul class="mt-3 space-y-3">${itemsMarkup}</ul>
            </div>
            <div class="rounded-2xl border border-slate-200 p-4">
                <p class="text-xs uppercase tracking-[0.18em] text-slate-400">Delivery</p>
                <p class="mt-2 text-sm leading-6 text-slate-600">${escapeHtml(order.deliveryAddress || 'No delivery address captured.')}</p>
                <div class="mt-4 space-y-2 text-sm text-slate-600">
                    <div class="flex items-center justify-between gap-3">
                        <span>Subtotal</span>
                        <span>${formatCurrency(order.subtotal || Math.max(0, order.total - order.shippingCharge + order.discountAmount))}</span>
                    </div>
                    <div class="flex items-center justify-between gap-3">
                        <span>Discount${order.couponCode ? ` (${escapeHtml(order.couponCode)})` : ''}</span>
                        <span>- ${formatCurrency(order.discountAmount)}</span>
                    </div>
                    <div class="flex items-center justify-between gap-3">
                        <span>Delivery</span>
                        <span>${formatCurrency(order.shippingCharge)}</span>
                    </div>
                    <div class="flex items-center justify-between gap-3 border-t border-slate-200 pt-2 font-semibold text-slate-900">
                        <span>Total</span>
                        <span>${formatCurrency(order.total)}</span>
                    </div>
                </div>
            </div>
        </div>
    `);
}

function showProductDetails(productId) {
    const product = findProduct(productId);
    if (!product) return;

    showModal('Product details', `
        <div class="space-y-5">
            <div class="rounded-2xl bg-slate-50 p-4">
                <p class="text-xs uppercase tracking-[0.18em] text-slate-400">Product</p>
                <p class="mt-2 text-2xl font-semibold text-slate-900">${escapeHtml(product.name)}</p>
                <p class="mt-2 text-sm text-slate-500">${escapeHtml(product.description || 'No description available.')}</p>
            </div>
            <div class="grid gap-4 sm:grid-cols-2">
                <div class="rounded-2xl border border-slate-200 p-4">
                    <p class="text-xs uppercase tracking-[0.18em] text-slate-400">Category</p>
                    <p class="mt-2 text-lg font-semibold text-slate-900">${escapeHtml(product.category)}</p>
                </div>
                <div class="rounded-2xl border border-slate-200 p-4">
                    <p class="text-xs uppercase tracking-[0.18em] text-slate-400">Inventory</p>
                    <p class="mt-2 text-lg font-semibold text-slate-900">${formatNumber(product.stock)} ${escapeHtml(product.unit)}</p>
                </div>
            </div>
            <div class="rounded-2xl border border-slate-200 p-4">
                <p class="text-xs uppercase tracking-[0.18em] text-slate-400">Pricing</p>
                <p class="mt-2 text-lg font-semibold text-slate-900">${formatCurrency(product.price)}</p>
                <p class="mt-1 text-sm text-slate-500">Discount: ${formatCurrency(product.discount)}</p>
            </div>
        </div>
    `);
}

function showUserDetails(userId) {
    const user = findUser(userId);
    if (!user) return;

    showModal('User details', `
        <div class="space-y-5">
            <div class="rounded-2xl bg-slate-50 p-4">
                <p class="text-xs uppercase tracking-[0.18em] text-slate-400">Customer</p>
                <p class="mt-2 text-2xl font-semibold text-slate-900">${escapeHtml(user.name)}</p>
                <p class="mt-1 text-sm text-slate-500">${escapeHtml(user.email)}</p>
            </div>
            <div class="grid gap-4 sm:grid-cols-2">
                <div class="rounded-2xl border border-slate-200 p-4">
                    <p class="text-xs uppercase tracking-[0.18em] text-slate-400">Phone</p>
                    <p class="mt-2 text-lg font-semibold text-slate-900">${escapeHtml(user.phone || '-')}</p>
                </div>
                <div class="rounded-2xl border border-slate-200 p-4">
                    <p class="text-xs uppercase tracking-[0.18em] text-slate-400">Status</p>
                    <p class="mt-2 text-lg font-semibold text-slate-900">${escapeHtml(capitalize(user.status))}</p>
                </div>
            </div>
            <div class="rounded-2xl border border-slate-200 p-4">
                <p class="text-xs uppercase tracking-[0.18em] text-slate-400">Account activity</p>
                <p class="mt-2 text-sm text-slate-600">Orders placed: ${formatNumber(user.totalOrders)}</p>
                <p class="mt-1 text-sm text-slate-600">Joined: ${formatDate(user.createdAt)}</p>
                <p class="mt-1 text-sm text-slate-600">Last login: ${formatDateTime(user.lastLogin)}</p>
            </div>
        </div>
    `);
}

function showProfileDetails() {
    showModal('Admin profile', `
        <div class="space-y-5">
            <div class="rounded-2xl bg-slate-50 p-4">
                <p class="text-xs uppercase tracking-[0.18em] text-slate-400">Signed in as</p>
                <p class="mt-2 text-2xl font-semibold text-slate-900">${escapeHtml(state.admin?.name || 'Admin')}</p>
                <p class="mt-1 text-sm text-slate-500">${escapeHtml(state.admin?.email || '')}</p>
            </div>
            <div class="rounded-2xl border border-slate-200 p-4">
                <p class="text-xs uppercase tracking-[0.18em] text-slate-400">Role</p>
                <p class="mt-2 text-lg font-semibold text-slate-900">${escapeHtml(state.admin?.role || 'admin')}</p>
            </div>
        </div>
    `);
}

function navigateTo(page) {
    if (page === 'profile') {
        showProfileDetails();
        return;
    }

    state.currentPage = page;
    document.querySelectorAll('.sidebar-item, .admin-mobile-nav__item').forEach((item) => {
        item.classList.toggle('active', item.dataset.page === page);
    });

    document.querySelectorAll('.page-content').forEach((section) => {
        section.classList.add('hidden');
    });

    byId(`page-${page}`)?.classList.remove('hidden');
    byId('pageTitle').textContent = PAGE_TITLES[page] || 'Dashboard';
    byId('sidebar').classList.remove('open');
    byId('sidebarOverlay').classList.remove('open');
    byId('profileDropdown').classList.remove('open');
    window.scrollTo({ top: 0, behavior: 'smooth' });
}

async function refreshAllData(showSpinner = true) {
    if (showSpinner) showLoading(true);

    try {
        const sections = [
            {
                key: 'metrics',
                label: 'dashboard stats',
                request: () => requestJson(`${ADMIN_API_BASE}/dashboard/stats`),
                apply: (payload) => {
                    state.metrics = payload.data || {};
                }
            },
            {
                key: 'products',
                label: 'products',
                request: () => requestJson(`${PRODUCT_API_BASE}/admin/all?limit=250`),
                apply: (payload) => {
                    state.products = (payload.data || []).map(normalizeProduct);
                }
            },
            {
                key: 'orders',
                label: 'orders',
                request: () => requestJson(`${ORDER_API_BASE}/admin/all?limit=250`),
                apply: (payload) => {
                    state.orders = (payload.data || [])
                        .map(normalizeOrder)
                        .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
                }
            },
            {
                key: 'users',
                label: 'users',
                request: () => requestJson(`${ADMIN_API_BASE}/users?limit=250`),
                apply: (payload) => {
                    state.users = (payload.data || []).map(normalizeUser);
                }
            },
            {
                key: 'categories',
                label: 'categories',
                request: () => requestJson(`${ADMIN_API_BASE}/categories`),
                apply: (payload) => {
                    state.categories = (payload.data || []).map(normalizeCategory);
                }
            },
            {
                key: 'coupons',
                label: 'coupons',
                request: () => requestJson(`${ADMIN_API_BASE}/coupons`),
                apply: (payload) => {
                    state.coupons = (payload.data || []).map(normalizeCoupon);
                }
            },
            {
                key: 'settings',
                label: 'settings',
                request: () => requestJson(`${ADMIN_API_BASE}/settings`),
                apply: (payload) => {
                    state.settings = normalizeSettings(payload.data || {});
                }
            }
        ];

        const results = await Promise.allSettled(sections.map((section) => section.request()));
        const failures = [];
        let successCount = 0;

        results.forEach((result, index) => {
            const section = sections[index];
            if (result.status === 'fulfilled') {
                section.apply(result.value || {});
                successCount += 1;
                return;
            }

            failures.push({
                key: section.key,
                label: section.label,
                message: result.reason?.message || 'Unknown error'
            });
            console.warn(`[Admin Dashboard] Failed to refresh ${section.key}:`, result.reason);
        });

        if (!successCount) {
            throw new Error(failures[0]?.message || 'Unable to refresh admin dashboard data.');
        }

        state.lastUpdated = new Date().toISOString();
        renderAll();

        if (failures.length) {
            showToast(`Some sections could not be refreshed: ${failures.map((item) => item.label).join(', ')}.`, 'warning');
        }
    } finally {
        if (showSpinner) showLoading(false);
    }
}

async function handleAdminLogin(event) {
    event.preventDefault();
    const email = String(byId('adminEmail').value || '').trim().toLowerCase();
    const password = String(byId('adminPassword').value || '');

    if (!email || !password) {
        setLoginMessage('Enter admin email and password.');
        return;
    }

    setLoginButtonState(true);
    setLoginMessage('');

    let token = '';
    let admin = null;

    try {
        const result = await requestJson(`${ADMIN_API_BASE}/auth/login`, {
            method: 'POST',
            auth: false,
            body: { email, password }
        });

        token = result?.data?.token || '';
        admin = result?.data?.admin || null;
        if (!token || !admin) {
            throw new Error('Admin login response was incomplete.');
        }
    } catch (error) {
        clearStoredSession();
        state.token = '';
        state.admin = null;
        setAdminIdentity();
        showAuthGate(error.message || 'Login failed.');
        setLoginButtonState(false);
        return;
    }

    try {
        storeSession(token, admin);
        setAdminIdentity();
        hideAuthGate();
        navigateTo('dashboard');
        await refreshAllData(true);
        setLoginMessage('');
        showToast('Admin login successful.');
    } catch (error) {
        if (!state.token) {
            setLoginMessage(error.message || 'Please sign in again to continue.');
            return;
        }

        showToast(error.message || 'Signed in, but dashboard data could not be loaded.', 'warning');
    } finally {
        setLoginButtonState(false);
    }
}

async function restoreSession() {
    const storedToken = readSessionValue(STORAGE_KEYS.token);
    const storedUser = readSessionValue(STORAGE_KEYS.user);

    if (!storedToken) {
        showAuthGate();
        return;
    }

    state.token = storedToken;
    if (storedUser) {
        try {
            state.admin = JSON.parse(storedUser);
        } catch (error) {
            state.admin = null;
        }
    }
    setAdminIdentity();

    showLoading(true);
    try {
        const verification = await requestJson(`${ADMIN_API_BASE}/auth/verify`);
        state.admin = verification?.data?.admin || state.admin;
        storeSession(state.token, state.admin);
        setAdminIdentity();
        hideAuthGate();
        try {
            await refreshAllData(false);
        } catch (error) {
            showToast(error.message || 'Signed in, but dashboard data could not be loaded.', 'error');
        }
        navigateTo(state.currentPage);
    } catch (error) {
        console.error('Admin session restore failed:', error);
        expireSession(error?.message || 'Please sign in again to continue.');
    } finally {
        showLoading(false);
    }
}

async function handleLogout() {
    try {
        if (state.token) {
            await requestJson(`${ADMIN_API_BASE}/auth/logout`, { method: 'POST' });
        }
    } catch (error) {
        console.warn('Logout failed:', error);
    } finally {
        clearStoredSession();
        state.token = '';
        state.admin = null;
        showAuthGate('Signed out successfully.');
        setAdminIdentity();
    }
}

async function handleOrderStatusChange(orderId, status) {
    await requestJson(`${ORDER_API_BASE}/${encodeURIComponent(orderId)}/status`, {
        method: 'PUT',
        body: { orderStatus: status }
    });
    showToast('Order status updated.');
    await refreshAllData(false);
}

async function handleUserToggle(userId) {
    await requestJson(`${ADMIN_API_BASE}/users/${userId}?action=block`, {
        method: 'DELETE'
    });
    showToast('User status updated.');
    await refreshAllData(false);
}

async function handleProductStatusToggle(productId) {
    const product = findProduct(productId);
    if (!product) return;

    const nextStatus = product.status === 'active' ? 'inactive' : 'active';
    await requestJson(`${PRODUCT_API_BASE}/${product.id}`, {
        method: 'PUT',
        body: { status: nextStatus }
    });
    showToast(`Product ${nextStatus === 'active' ? 'activated' : 'deactivated'}.`);
    await refreshAllData(false);
}

async function handleProductSave(event) {
    event.preventDefault();

    const form = event.target;
    const formData = new FormData(form);
    const existingId = String(formData.get('productId') || '').trim();
    const name = String(formData.get('name') || '').trim();

    if (!name) {
        showToast('Product name is required.', 'error');
        return;
    }

    setFormSubmitState(form, true, existingId ? 'Updating product...' : 'Creating product...');

    try {
        const payload = {
            name,
            category_id: String(formData.get('categoryId') || '').trim() || null,
            description: String(formData.get('description') || '').trim(),
            price: toNumber(formData.get('price')),
            discount: toNumber(formData.get('discount')),
            stock: Math.max(0, Math.round(toNumber(formData.get('stock')))),
            unit: String(formData.get('unit') || 'piece').trim() || 'piece',
            image: String(formData.get('image') || '').trim(),
            status: String(formData.get('status') || 'active').trim() || 'active'
        };

        if (existingId) {
            await requestJson(`${PRODUCT_API_BASE}/${existingId}`, {
                method: 'PUT',
                body: payload
            });
            showToast('Product updated successfully.');
        } else {
            await requestJson(PRODUCT_API_BASE, {
                method: 'POST',
                body: payload
            });
            showToast('Product created successfully.');
        }

        closeModal();
        await refreshAllData(false);
    } finally {
        setFormSubmitState(form, false);
    }
}

async function handleProductDelete(productId) {
    const product = findProduct(productId);
    if (!product) return;

    if (!window.confirm(`Delete "${product.name}"? This cannot be undone.`)) {
        return;
    }

    await requestJson(`${PRODUCT_API_BASE}/${product.id}`, {
        method: 'DELETE'
    });
    showToast('Product deleted successfully.');
    closeModal();
    await refreshAllData(false);
}

async function handleCouponSave(event) {
    event.preventDefault();

    const form = event.target;
    const formData = new FormData(form);
    const existingId = String(formData.get('couponId') || '').trim();
    const code = String(formData.get('code') || '').trim().toUpperCase();

    if (!code) {
        showToast('Coupon code is required.', 'error');
        return;
    }

    setFormSubmitState(form, true, existingId ? 'Updating coupon...' : 'Creating coupon...');

    try {
        const payload = {
            code,
            type: String(formData.get('type') || 'fixed'),
            value: toNumber(formData.get('value')),
            minOrder: toNumber(formData.get('minOrder')),
            usageLimit: String(formData.get('usageLimit') || '').trim() === '' ? null : Math.max(0, Math.round(toNumber(formData.get('usageLimit')))),
            expiry: String(formData.get('expiry') || '').trim() || null,
            isActive: formData.get('isActive') === 'on'
        };

        if (existingId) {
            await requestJson(`${ADMIN_API_BASE}/coupons/${existingId}`, {
                method: 'PUT',
                body: payload
            });
            showToast('Coupon updated successfully.');
        } else {
            await requestJson(`${ADMIN_API_BASE}/coupons`, {
                method: 'POST',
                body: payload
            });
            showToast('Coupon created successfully.');
        }

        closeModal();
        await refreshAllData(false);
    } finally {
        setFormSubmitState(form, false);
    }
}

async function handleCouponToggle(couponId) {
    const coupon = findCoupon(couponId);
    if (!coupon) return;

    await requestJson(`${ADMIN_API_BASE}/coupons/${coupon.id}/status`, {
        method: 'PUT',
        body: {
            isActive: !coupon.isActive
        }
    });
    showToast(`Coupon ${!coupon.isActive ? 'activated' : 'deactivated'}.`);
    await refreshAllData(false);
}

async function handleCouponDelete(couponId) {
    const coupon = findCoupon(couponId);
    if (!coupon) return;

    if (!window.confirm(`Delete coupon "${coupon.code}"? This cannot be undone.`)) {
        return;
    }

    await requestJson(`${ADMIN_API_BASE}/coupons/${coupon.id}`, {
        method: 'DELETE'
    });
    showToast('Coupon deleted successfully.');
    closeModal();
    await refreshAllData(false);
}

async function handleSettingsSave(event) {
    event.preventDefault();
    const form = event.target;
    setFormSubmitState(form, true, 'Saving settings...');

    try {
        await requestJson(`${ADMIN_API_BASE}/settings`, {
            method: 'PUT',
            body: {
                storeName: byId('storeName').value,
                storeEmail: byId('storeEmail').value,
                storePhone: byId('storePhone').value,
                storeAddress: byId('storeAddress').value,
                whatsappPhone: byId('whatsappPhone').value,
                businessHours: byId('businessHours').value,
                taxRate: toNumber(byId('taxRate').value),
                shippingCharge: toNumber(byId('shippingCharge').value),
                freeShippingAbove: toNumber(byId('freeShippingAbove').value),
                deliveryRadiusKm: toNumber(byId('deliveryRadiusKm').value),
                stockAlertThreshold: Math.max(0, Math.round(toNumber(byId('stockAlertThreshold').value)))
            }
        });
        showToast('Settings saved.');
        await refreshAllData(false);
    } finally {
        setFormSubmitState(form, false);
    }
}

async function handleStockAdjustment(event) {
    event.preventDefault();
    const form = event.target;

    const product = findProduct(byId('adjustProduct').value);
    const adjustType = byId('adjustType').value;
    const quantity = toNumber(byId('adjustQuantity').value);
    const reason = String(byId('adjustReason').value || '').trim();

    if (!product || !quantity || !reason) {
        showToast('Select a product, quantity, and reason.', 'error');
        return;
    }

    let adjustment = quantity;
    if (adjustType === 'remove') {
        adjustment = -quantity;
    } else if (adjustType === 'set') {
        adjustment = quantity - product.stock;
        if (adjustment === 0) {
            showToast('Stock is already at that value.', 'warning');
            return;
        }
    }

    setFormSubmitState(form, true, 'Updating stock...');

    try {
        await requestJson(`${PRODUCT_API_BASE}/${product.id}/stock`, {
            method: 'PUT',
            body: { adjustment, reason }
        });

        byId('stockAdjustmentForm').reset();
        showToast('Stock updated successfully.');
        await refreshAllData(false);
    } finally {
        setFormSubmitState(form, false);
    }
}

function downloadCsv(filename, rows) {
    const csv = rows.map((row) => row.map((value) => {
        const stringValue = String(value ?? '');
        return /[",\n]/.test(stringValue)
            ? `"${stringValue.replace(/"/g, '""')}"`
            : stringValue;
    }).join(',')).join('\n');

    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    link.click();
    URL.revokeObjectURL(url);
}

function exportOrders() {
    const rows = [
        ['Order ID', 'Customer', 'Phone', 'Total', 'Payment Status', 'Order Status', 'Created At']
    ];
    state.orders.forEach((order) => {
        rows.push([
            order.orderId,
            order.customerName,
            order.customerPhone,
            order.total,
            order.paymentStatus,
            order.status,
            order.createdAt
        ]);
    });
    downloadCsv('orders-report.csv', rows);
    showToast('Orders export started.');
}

function exportUsers() {
    const rows = [
        ['Name', 'Email', 'Phone', 'Role', 'Status', 'Total Orders', 'Created At']
    ];
    state.users.forEach((user) => {
        rows.push([
            user.name,
            user.email,
            user.phone,
            user.role,
            user.status,
            user.totalOrders,
            user.createdAt
        ]);
    });
    downloadCsv('users-report.csv', rows);
    showToast('Users export started.');
}

function handleDocumentClick(event) {
    const pageLink = event.target.closest('[data-page]');
    if (pageLink) {
        event.preventDefault();
        navigateTo(pageLink.dataset.page);
    }

    if (!event.target.closest('#profileDropdown')) {
        byId('profileDropdown').classList.remove('open');
    }

    if (event.target.closest('#profileDropdown > button')) {
        byId('profileDropdown').classList.toggle('open');
        return;
    }

    if (event.target.closest('#openSidebar')) {
        byId('sidebar').classList.add('open');
        byId('sidebarOverlay').classList.add('open');
    }

    if (event.target.closest('#closeSidebar') || event.target.closest('#sidebarOverlay')) {
        byId('sidebar').classList.remove('open');
        byId('sidebarOverlay').classList.remove('open');
    }

    if (event.target.closest('#refreshDashboardBtn')) {
        refreshAllData(true).catch((error) => showToast(error.message, 'error'));
    }

    if (event.target.closest('#logoutBtn') || event.target.closest('#dropdownLogout')) {
        handleLogout();
    }

    if (event.target.closest('#closeModal') || event.target.closest('.modal-backdrop')) {
        closeModal();
    }

    if (event.target.closest('#cancelProductForm') || event.target.closest('#addProductBtn') || event.target.closest('#cancelCouponForm') || event.target.closest('#addCouponBtn')) {
        if (event.target.closest('#cancelProductForm') || event.target.closest('#cancelCouponForm')) {
            closeModal();
        } else if (event.target.closest('#addProductBtn')) {
            showProductForm();
        } else {
            showCouponForm();
        }
    }

    const actionButton = event.target.closest('[data-action]');
    if (!actionButton) return;

    const { action, id } = actionButton.dataset;
    if (action === 'view-order') showOrderDetails(id);
    if (action === 'view-product') showProductDetails(id);
    if (action === 'edit-product') showProductForm(id);
    if (action === 'view-user') showUserDetails(id);
    if (action === 'restock-product') {
        navigateTo('inventory');
        byId('adjustProduct').value = id;
    }
    if (action === 'toggle-user') {
        handleUserToggle(id).catch((error) => showToast(error.message, 'error'));
    }
    if (action === 'toggle-product-status') {
        handleProductStatusToggle(id).catch((error) => showToast(error.message, 'error'));
    }
    if (action === 'delete-product') {
        handleProductDelete(id).catch((error) => showToast(error.message, 'error'));
    }
    if (action === 'edit-coupon') {
        showCouponForm(id);
    }
    if (action === 'toggle-coupon') {
        handleCouponToggle(id).catch((error) => showToast(error.message, 'error'));
    }
    if (action === 'delete-coupon') {
        handleCouponDelete(id).catch((error) => showToast(error.message, 'error'));
    }
}

function handleDocumentChange(event) {
    if (event.target.matches('#chartPeriod')) {
        state.chartPeriod = event.target.value || 'daily';
        renderDashboard();
    }

    if (event.target.matches('#productSearch, #productCategoryFilter, #productStatusFilter')) {
        renderProducts();
    }

    if (event.target.matches('#orderSearch, #orderDateFrom, #orderDateTo, #orderStatusFilter')) {
        renderOrders();
    }

    if (event.target.matches('#userSearch, #userStatusFilter')) {
        renderUsers();
    }

    const orderStatusSelect = event.target.closest('[data-order-status]');
    if (orderStatusSelect) {
        handleOrderStatusChange(orderStatusSelect.dataset.orderStatus, orderStatusSelect.value)
            .catch((error) => showToast(error.message, 'error'));
    }
}

function bindEvents() {
    document.addEventListener('click', handleDocumentClick);
    document.addEventListener('change', handleDocumentChange);
    const loginForm = byId('adminLoginForm');
    if (loginForm) {
        loginForm.addEventListener('submit', handleAdminLogin);
    }
    document.addEventListener('submit', (event) => {
        if (event.target.id === 'productForm') {
            handleProductSave(event).catch((error) => showToast(error.message, 'error'));
        }
        if (event.target.id === 'couponForm') {
            handleCouponSave(event).catch((error) => showToast(error.message, 'error'));
        }
        if (event.target.id === 'settingsForm') {
            handleSettingsSave(event).catch((error) => showToast(error.message, 'error'));
        }
        if (event.target.id === 'stockAdjustmentForm') {
            handleStockAdjustment(event).catch((error) => showToast(error.message, 'error'));
        }
    });
    document.addEventListener('click', (event) => {
        if (event.target.closest('#exportOrdersBtn')) exportOrders();
        if (event.target.closest('#exportUsersBtn')) exportUsers();
    });
}

function init() {
    if (hasInitialized) {
        return;
    }
    hasInitialized = true;
    mountPageShell();
    bindEvents();
    setLoginButtonState(false);
    setAdminIdentity();
    navigateTo('dashboard');
    restoreSession().catch((error) => {
        console.error('Admin session bootstrap failed:', error);
        showAuthGate('Admin session could not be restored. Please sign in again.');
    });
}

if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init, { once: true });
} else {
    init();
}
