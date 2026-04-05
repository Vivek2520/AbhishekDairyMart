const DEFAULT_API_BASE = 'https://api-abhishekdairymart.onrender.com/api';

function normalizeBaseUrl(value) {
    return String(value || '').trim().replace(/\/+$/, '');
}

function withEndpoint(baseUrl, endpoint) {
    return `${normalizeBaseUrl(baseUrl)}${endpoint.startsWith('/') ? endpoint : `/${endpoint}`}`;
}

async function requestJson(url, options = {}) {
    try {
        const response = await fetch(url, options);
        const text = await response.text();
        let payload = null;

        try {
            payload = text ? JSON.parse(text) : null;
        } catch (_) {
            payload = text;
        }

        return {
            ok: response.ok,
            status: response.status,
            statusText: response.statusText,
            payload
        };
    } catch (error) {
        return {
            ok: false,
            status: 'NETWORK_ERROR',
            statusText: error.message,
            payload: null
        };
    }
}

function summarizePayload(payload) {
    if (payload == null) return '';
    if (Array.isArray(payload)) return `array(${payload.length})`;
    if (typeof payload === 'string') return payload.slice(0, 120);
    if (typeof payload === 'object') {
        const keys = Object.keys(payload);
        return `object keys=${keys.slice(0, 6).join(',')}`;
    }
    return String(payload);
}

function classifyExpectedStatus(result, expectedStatuses) {
    return expectedStatuses.includes(result.status) || (result.status >= 200 && result.status < 300 && expectedStatuses.includes('2xx'));
}

async function main() {
    const inputBaseUrl = process.argv[2] || process.env.API_BASE_URL || DEFAULT_API_BASE;
    const apiBaseUrl = normalizeBaseUrl(inputBaseUrl);

    if (!/^https?:\/\//i.test(apiBaseUrl)) {
        console.error('[verify:api] API base must include protocol, for example https://your-backend.onrender.com/api');
        process.exit(1);
    }

    const checks = [
        {
            name: 'Health',
            endpoint: '/health',
            method: 'GET',
            expectedStatuses: [200, 503]
        },
        {
            name: 'Products',
            endpoint: '/products',
            method: 'GET',
            expectedStatuses: [200]
        },
        {
            name: 'Store settings',
            endpoint: '/store/settings',
            method: 'GET',
            expectedStatuses: [200]
        },
        {
            name: 'Login route shape',
            endpoint: '/users/login',
            method: 'POST',
            body: { emailOrUsername: '', password: '' },
            expectedStatuses: [400, 401, 422]
        },
        {
            name: 'Register route shape',
            endpoint: '/users/register',
            method: 'POST',
            body: { name: '', email: '', phone: '', password: '' },
            expectedStatuses: [400, 409, 422]
        },
        {
            name: 'Profile auth guard',
            endpoint: '/users/profile',
            method: 'GET',
            expectedStatuses: [401, 403]
        },
        {
            name: 'My orders auth guard',
            endpoint: '/orders/my/orders',
            method: 'GET',
            expectedStatuses: [401, 403]
        },
        {
            name: 'Create order auth guard',
            endpoint: '/orders',
            method: 'POST',
            body: {},
            expectedStatuses: [400, 401, 403, 422]
        }
    ];

    console.log(`[verify:api] Testing API base: ${apiBaseUrl}`);
    let failures = 0;

    for (const check of checks) {
        const url = withEndpoint(apiBaseUrl, check.endpoint);
        const result = await requestJson(url, {
            method: check.method,
            headers: {
                'Content-Type': 'application/json'
            },
            body: check.body ? JSON.stringify(check.body) : undefined
        });

        const passed = classifyExpectedStatus(result, check.expectedStatuses);
        if (!passed) failures += 1;

        console.log(
            `${passed ? 'PASS' : 'FAIL'} | ${check.name} | ${check.method} ${url} | ` +
            `${result.status} ${result.statusText || ''}`.trim() +
            ` | ${summarizePayload(result.payload)}`
        );
    }

    if (failures > 0) {
        console.error(`[verify:api] ${failures} check(s) failed. The API base is likely wrong, unavailable, or the deployment is incomplete.`);
        process.exit(1);
    }

    console.log('[verify:api] All checks passed. This API base looks usable for the Android app.');
}

main().catch((error) => {
    console.error('[verify:api] Unexpected error:', error);
    process.exit(1);
});
