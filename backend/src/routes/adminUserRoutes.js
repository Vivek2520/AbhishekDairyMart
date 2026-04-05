/**
 * Admin User Management Routes
 * CRUD operations for users (Admin only)
 * 
 * @module routes/adminUserRoutes
 */

const express = require('express');
const bcrypt = require('bcryptjs');
const { body, validationResult } = require('express-validator');
const db = require('../config/db');
const { authenticateAdmin, generateToken } = require('../middleware/auth');
const jsonDataService = require('../services/jsonDataService');
const { readSettings, writeSettings } = require('../services/settingsStore');
const { ensureDatabaseAvailability, isDbUnavailable } = require('../utils/dbAvailability');
const {
    listCoupons,
    saveCoupon,
    updateCouponStatus,
    deleteCoupon
} = require('../services/couponService');

const router = express.Router();
const jsonUsersDB = jsonDataService.users;
const jsonOrdersDB = jsonDataService.orders;
const jsonProductsDB = jsonDataService.products;
const jsonCategoriesDB = jsonDataService.categories;
const jsonCouponsDB = jsonDataService.coupons;
const jsonAdminsDB = jsonDataService.admins;
let jsonAdminStoresReadyPromise = null;

// Validation middleware
const validateRequest = (req, res, next) => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
        return res.status(400).json({
            success: false,
            message: 'Validation error',
            errors: errors.array()
        });
    }
    next();
};

const SETTINGS_KEY_MAP = {
    storeName: 'store_name',
    storeEmail: 'contact_email',
    storePhone: 'contact_phone',
    storeAddress: 'store_address',
    whatsappPhone: 'whatsapp_phone',
    businessHours: 'business_hours',
    taxRate: 'tax_rate',
    shippingCharge: 'shipping_charge',
    freeShippingAbove: 'free_shipping_above',
    deliveryRadiusKm: 'delivery_radius_km',
    stockAlertThreshold: 'stock_alert_threshold',
    currency: 'currency'
};

const normalizeBoolean = (value) => value === true || value === 1 || value === '1' || value === 'true';

const isAdminRole = (role) => {
    const normalizedRole = String(role || '').trim().toLowerCase();
    return normalizedRole === 'admin' || normalizedRole === 'super_admin';
};

async function ensureJsonAdminStoresReady() {
    if (!jsonAdminStoresReadyPromise) {
        jsonAdminStoresReadyPromise = Promise.all([
            jsonUsersDB.init(),
            jsonOrdersDB.init(),
            jsonProductsDB.init(),
            jsonCategoriesDB.init(),
            jsonCouponsDB.init(),
            jsonAdminsDB.init(),
            readSettings()
        ]).catch((error) => {
            jsonAdminStoresReadyPromise = null;
            throw error;
        });
    }

    await jsonAdminStoresReadyPromise;
}

async function withAdminFallback(primaryAction, fallbackAction) {
    if (!(await ensureDatabaseAvailability(db))) {
        await ensureJsonAdminStoresReady();
        return fallbackAction();
    }

    try {
        return await primaryAction();
    } catch (error) {
        if (!isDbUnavailable(error)) {
            throw error;
        }

        await ensureJsonAdminStoresReady();
        return fallbackAction();
    }
}

const mapSettingsRowsToObject = (rows = []) => {
    const values = rows.reduce((acc, row) => {
        acc[row.setting_key] = row.setting_value;
        return acc;
    }, {});

    return {
        storeName: values.store_name || '',
        storeEmail: values.contact_email || '',
        storePhone: values.contact_phone || '',
        storeAddress: values.store_address || '',
        whatsappPhone: values.whatsapp_phone || '',
        businessHours: values.business_hours || '',
        taxRate: Number(values.tax_rate || 0),
        shippingCharge: Number(values.shipping_charge || 0),
        freeShippingAbove: Number(values.free_shipping_above || 0),
        deliveryRadiusKm: Number(values.delivery_radius_km || 0),
        stockAlertThreshold: Number(values.stock_alert_threshold || 10),
        currency: values.currency || 'INR'
    };
};

const mapSettingsObjectToResponse = (settings = {}) => ({
    storeName: settings.storeName || '',
    storeEmail: settings.storeEmail || '',
    storePhone: settings.storePhone || '',
    storeAddress: settings.storeAddress || '',
    whatsappPhone: settings.whatsappPhone || '',
    businessHours: settings.businessHours || '',
    taxRate: Number(settings.taxRate || 0),
    shippingCharge: Number(settings.deliveryCharge ?? settings.shippingCharge ?? 0),
    freeShippingAbove: Number(settings.minOrderAmount ?? settings.freeShippingAbove ?? 0),
    deliveryRadiusKm: Number(settings.deliveryRadiusKm || 0),
    stockAlertThreshold: Number(settings.stockAlertThreshold ?? settings.notifications?.stockAlertThreshold ?? 10),
    currency: settings.currency || 'INR'
});

const mergeSettingsPayload = (currentSettings = {}, payload = {}) => ({
    ...currentSettings,
    storeName: payload.storeName ?? currentSettings.storeName ?? '',
    storeEmail: payload.storeEmail ?? currentSettings.storeEmail ?? '',
    storePhone: payload.storePhone ?? currentSettings.storePhone ?? '',
    storeAddress: payload.storeAddress ?? currentSettings.storeAddress ?? '',
    whatsappPhone: payload.whatsappPhone ?? currentSettings.whatsappPhone ?? '',
    businessHours: payload.businessHours ?? currentSettings.businessHours ?? '',
    taxRate: payload.taxRate ?? currentSettings.taxRate ?? 0,
    deliveryCharge: payload.shippingCharge ?? currentSettings.deliveryCharge ?? currentSettings.shippingCharge ?? 0,
    minOrderAmount: payload.freeShippingAbove ?? currentSettings.minOrderAmount ?? currentSettings.freeShippingAbove ?? 0,
    deliveryRadiusKm: payload.deliveryRadiusKm ?? currentSettings.deliveryRadiusKm ?? 0,
    stockAlertThreshold: payload.stockAlertThreshold ?? currentSettings.stockAlertThreshold ?? currentSettings.notifications?.stockAlertThreshold ?? 10,
    currency: payload.currency ?? currentSettings.currency ?? 'INR',
    notifications: {
        ...(currentSettings.notifications && typeof currentSettings.notifications === 'object' ? currentSettings.notifications : {}),
        stockAlertThreshold: payload.stockAlertThreshold ?? currentSettings.stockAlertThreshold ?? currentSettings.notifications?.stockAlertThreshold ?? 10
    }
});

const upsertSetting = async (settingKey, value) => {
    await db.execute(
        `INSERT INTO settings (setting_key, setting_value)
         VALUES (?, ?)
         ON DUPLICATE KEY UPDATE setting_value = VALUES(setting_value)`,
        [settingKey, value == null ? '' : String(value)]
    );
};

const parseDateValue = (value) => {
    const parsed = new Date(value);
    return Number.isNaN(parsed.getTime()) ? null : parsed;
};

const resolveStockCount = (product = {}) => {
    if (typeof product.stock === 'number') {
        return Number(product.stock);
    }

    const numericStock = Number(product.stock);
    if (Number.isFinite(numericStock)) {
        return numericStock;
    }

    const label = String(product.stock || product.stock_status || '').trim().toLowerCase();
    if (label.includes('out')) return 0;
    if (label.includes('low')) return 5;
    if (label.includes('in')) return 999;
    return Number(product.stock_count || 0);
};

const compareNewestFirst = (a, b, firstKey = 'created_at', secondKey = 'createdAt') => {
    const firstDate = parseDateValue(a?.[firstKey] || a?.[secondKey])?.getTime() || 0;
    const secondDate = parseDateValue(b?.[firstKey] || b?.[secondKey])?.getTime() || 0;
    return secondDate - firstDate;
};

const buildJsonUserPayload = (user = {}, totalOrders = 0) => ({
    id: user.id,
    name: user.name || '',
    email: user.email || '',
    phone: user.phone || '',
    role: user.role || 'user',
    is_active: normalizeBoolean(user.is_active ?? (user.status !== 'blocked')),
    is_email_verified: normalizeBoolean(user.is_email_verified ?? true),
    created_at: user.created_at || user.createdAt || null,
    last_login: user.last_login || user.lastLogin || null,
    total_orders: totalOrders
});

async function buildJsonOrderCountMap() {
    const orders = await jsonOrdersDB.findAll();
    return orders.reduce((acc, order) => {
        const userId = order?.user_id ?? order?.userId;
        if (userId == null || userId === '') {
            return acc;
        }

        const key = String(userId);
        acc.set(key, (acc.get(key) || 0) + 1);
        return acc;
    }, new Map());
}

async function findJsonAdminByEmail(email) {
    await ensureJsonAdminStoresReady();
    const normalizedEmail = String(email || '').trim().toLowerCase();
    const users = await jsonUsersDB.findAll();
    const admins = await jsonAdminsDB.findAll();

    const userAdmin = users.find((user) =>
        String(user?.email || '').trim().toLowerCase() === normalizedEmail && isAdminRole(user?.role)
    );

    if (userAdmin) {
        return {
            ...userAdmin,
            role: userAdmin.role || 'admin',
            is_active: normalizeBoolean(userAdmin.is_active ?? true),
            source: 'users'
        };
    }

    const fileAdmin = admins.find((admin) =>
        String(admin?.email || '').trim().toLowerCase() === normalizedEmail
    );

    if (!fileAdmin) {
        return null;
    }

    return {
        ...fileAdmin,
        role: fileAdmin.role || 'admin',
        is_active: normalizeBoolean(fileAdmin.is_active ?? (fileAdmin.status === 'active')),
        source: 'admins'
    };
}

async function updateJsonAdminLastLogin(admin) {
    const now = new Date().toISOString();

    if (admin?.source === 'users') {
        await jsonUsersDB.update(admin.id, { last_login: now });
        return;
    }

    if (admin?.source === 'admins') {
        await jsonAdminsDB.update(admin.id, { lastLogin: now, status: 'active' });
    }
}

async function runShadowWrite(label, writer) {
    try {
        return await writer();
    } catch (error) {
        console.warn(`[Admin] Shadow sync skipped for ${label}: ${error.message}`);
        return null;
    }
}

async function upsertJsonUserShadow(userRecord = {}, options = {}) {
    await ensureJsonAdminStoresReady();

    const { allowCreate = true } = options;
    const desiredId = String(userRecord?.id ?? '').trim();
    const normalizedEmail = String(userRecord?.email || '').trim().toLowerCase();
    const existing = jsonUsersDB.findOneWhere((entry) => {
        const matchesId = desiredId && String(entry?.id ?? '') === desiredId;
        const matchesEmail = normalizedEmail && String(entry?.email || '').trim().toLowerCase() === normalizedEmail;
        return matchesId || matchesEmail;
    });

    const nextRecord = {
        ...(existing || {}),
        ...userRecord,
        ...(desiredId ? { id: userRecord.id } : {}),
        ...(normalizedEmail ? { email: normalizedEmail } : {}),
        ...(userRecord.username !== undefined
            ? { username: String(userRecord.username || '').trim() || normalizedEmail.split('@')[0] || '' }
            : existing?.username
                ? {}
                : normalizedEmail
                    ? { username: normalizedEmail.split('@')[0] || '' }
                    : {}),
        ...(userRecord.role !== undefined ? { role: userRecord.role || 'user' } : existing?.role ? {} : { role: 'user' }),
        ...(userRecord.is_active !== undefined ? { is_active: normalizeBoolean(userRecord.is_active) } : existing ? {} : { is_active: true }),
        ...(userRecord.is_email_verified !== undefined ? { is_email_verified: normalizeBoolean(userRecord.is_email_verified) } : {}),
        created_at: userRecord.created_at || userRecord.createdAt || existing?.created_at || existing?.createdAt || new Date().toISOString(),
        updated_at: userRecord.updated_at || userRecord.updatedAt || new Date().toISOString()
    };

    if (existing) {
        return jsonUsersDB.update(existing.id, nextRecord);
    }

    if (!allowCreate) {
        return null;
    }

    const created = await jsonUsersDB.create(nextRecord);
    const needsIdentityFix = (
        (desiredId && String(created?.id ?? '') !== desiredId) ||
        created?.created_at !== nextRecord.created_at ||
        created?.updated_at !== nextRecord.updated_at
    );

    if (!needsIdentityFix) {
        return created;
    }

    return jsonUsersDB.update(created.id, nextRecord);
}

async function removeJsonUserShadow(userIdentifier) {
    await ensureJsonAdminStoresReady();
    const normalizedIdentifier = String(userIdentifier || '').trim().toLowerCase();
    const existing = jsonUsersDB.findOneWhere((entry) =>
        String(entry?.id ?? '').trim().toLowerCase() === normalizedIdentifier
        || String(entry?.email || '').trim().toLowerCase() === normalizedIdentifier
    );

    if (!existing) {
        return false;
    }

    await jsonUsersDB.delete(existing.id);
    return true;
}

// ============================================
// ADMIN AUTH ROUTES
// ============================================

/**
 * POST /api/admin/auth/login
 * Admin login - returns JWT token
 */
router.post('/auth/login', [
    body('email').isEmail().withMessage('Valid email is required'),
    body('password').notEmpty().withMessage('Password is required')
], validateRequest, async (req, res) => {
    try {
        const { email, password } = req.body;
        const normalizedEmail = String(email || '').trim().toLowerCase();
        let admin = null;
        let source = 'database';

        if (await ensureDatabaseAvailability(db)) {
            try {
                const [users] = await db.execute(
                    `SELECT id, name, email, password, role, is_active
                     FROM users
                     WHERE email = ? AND role IN (?, ?)
                     LIMIT 1`,
                    [normalizedEmail, 'admin', 'super_admin']
                );

                if (users.length > 0) {
                    admin = users[0];
                }
            } catch (error) {
                if (!isDbUnavailable(error)) {
                    throw error;
                }
            }
        }

        if (!admin) {
            admin = await findJsonAdminByEmail(normalizedEmail);
            source = admin?.source || 'fallback';
        }

        if (!admin) {
            return res.status(401).json({
                success: false,
                message: 'Invalid admin credentials'
            });
        }

        if (!normalizeBoolean(admin.is_active ?? (admin.status === 'active'))) {
            return res.status(401).json({
                success: false,
                message: 'Admin account is blocked'
            });
        }

        const isValidPassword = await bcrypt.compare(password, admin.password);
        if (!isValidPassword) {
            return res.status(401).json({
                success: false,
                message: 'Invalid admin credentials'
            });
        }

        if (source === 'database') {
            await db.execute('UPDATE users SET last_login = NOW() WHERE id = ?', [admin.id]);
        } else {
            await updateJsonAdminLastLogin(admin);
        }

        const token = generateToken({ id: admin.id, email: admin.email, role: admin.role || 'admin' });

        res.json({
            success: true,
            message: 'Admin login successful',
            data: {
                token,
                admin: {
                    id: admin.id,
                    name: admin.name,
                    email: admin.email,
                    role: admin.role || 'admin'
                }
            }
        });
    } catch (error) {
        console.error('[Admin Auth] Login error:', error);
        res.status(500).json({
            success: false,
            message: 'Login failed'
        });
    }
});

/**
 * POST /api/admin/auth/logout
 * Admin logout
 */
router.post('/auth/logout', authenticateAdmin, (req, res) => {
    res.json({
        success: true,
        message: 'Logout successful'
    });
});

/**
 * GET /api/admin/auth/verify
 * Verify admin token
 */
router.get('/auth/verify', authenticateAdmin, (req, res) => {
    res.json({
        success: true,
        message: 'Admin token is valid',
        data: {
            admin: {
                id: req.admin?.id,
                name: req.admin?.name,
                email: req.admin?.email,
                role: req.admin?.role,
                phone: req.admin?.phone || null
            }
        }
    });
});

// ============================================
// USER MANAGEMENT ROUTES (Admin only)
// ============================================

/**
 * GET /api/admin/users
 * Get all users with pagination and filters
 */
router.get('/users', authenticateAdmin, async (req, res) => {
    try {
        const payload = await withAdminFallback(async () => {
            const { search, status, role, page = 1, limit = 20 } = req.query;

            let query = `
                SELECT
                    u.id,
                    u.name,
                    u.email,
                    u.phone,
                    u.role,
                    u.is_active,
                    u.is_email_verified,
                    u.created_at,
                    u.last_login,
                    COUNT(o.id) as total_orders
                FROM users u
                LEFT JOIN orders o ON o.user_id = u.id
                WHERE 1=1
            `;
            let countQuery = 'SELECT COUNT(*) as total FROM users u WHERE 1=1';
            const params = [];
            const countParams = [];

            if (search) {
                query += ' AND (u.name LIKE ? OR u.email LIKE ? OR u.phone LIKE ?)';
                countQuery += ' AND (u.name LIKE ? OR u.email LIKE ? OR u.phone LIKE ?)';
                const searchTerm = `%${search}%`;
                params.push(searchTerm, searchTerm, searchTerm);
                countParams.push(searchTerm, searchTerm, searchTerm);
            }

            if (status === 'active') {
                query += ' AND u.is_active = TRUE';
                countQuery += ' AND u.is_active = TRUE';
            } else if (status === 'blocked') {
                query += ' AND u.is_active = FALSE';
                countQuery += ' AND u.is_active = FALSE';
            }

            if (role) {
                query += ' AND u.role = ?';
                countQuery += ' AND u.role = ?';
                params.push(role);
                countParams.push(role);
            }

            const [countResult] = await db.execute(countQuery, countParams);
            const total = countResult[0].total;

            query += ' GROUP BY u.id ORDER BY u.created_at DESC LIMIT ? OFFSET ?';
            params.push(parseInt(limit, 10), (parseInt(page, 10) - 1) * parseInt(limit, 10));

            const [users] = await db.execute(query, params);

            return {
                success: true,
                count: users.length,
                total,
                totalPages: Math.ceil(total / limit),
                currentPage: parseInt(page, 10),
                data: users
            };
        }, async () => {
            const { search, status, role, page = 1, limit = 20 } = req.query;
            const pageSize = parseInt(limit, 10) || 20;
            const pageNumber = parseInt(page, 10) || 1;
            const searchTerm = String(search || '').trim().toLowerCase();
            const orderCounts = await buildJsonOrderCountMap();

            const users = (await jsonUsersDB.findAll())
                .filter((user) => {
                    const matchesQuery = !searchTerm
                        || String(user?.name || '').toLowerCase().includes(searchTerm)
                        || String(user?.email || '').toLowerCase().includes(searchTerm)
                        || String(user?.phone || '').toLowerCase().includes(searchTerm);
                    if (!matchesQuery) return false;

                    const isActive = normalizeBoolean(user.is_active ?? true);
                    if (status === 'active' && !isActive) return false;
                    if (status === 'blocked' && isActive) return false;
                    if (role && String(user.role || 'user') !== role) return false;
                    return true;
                })
                .sort((a, b) => compareNewestFirst(a, b))
                .map((user) => buildJsonUserPayload(user, orderCounts.get(String(user.id)) || 0));

            const total = users.length;
            const start = (pageNumber - 1) * pageSize;

            return {
                success: true,
                count: users.slice(start, start + pageSize).length,
                total,
                totalPages: Math.ceil(total / pageSize) || 1,
                currentPage: pageNumber,
                data: users.slice(start, start + pageSize)
            };
        });

        res.json(payload);
    } catch (error) {
        console.error('[Admin] Get users error:', error);
        res.status(500).json({
            success: false,
            message: 'Failed to get users'
        });
    }
});

/**
 * GET /api/admin/users/:id
 * Get single user by ID
 */
router.get('/users/:id', authenticateAdmin, async (req, res) => {
    try {
        const payload = await withAdminFallback(async () => {
            const userId = parseInt(req.params.id, 10);

            const [users] = await db.execute(
                'SELECT id, name, email, phone, role, is_active, is_email_verified, created_at, last_login FROM users WHERE id = ?',
                [userId]
            );

            if (users.length === 0) {
                return {
                    status: 404,
                    body: {
                        success: false,
                        message: 'User not found'
                    }
                };
            }

            const [orderCount] = await db.execute(
                'SELECT COUNT(*) as count FROM orders WHERE user_id = ?',
                [userId]
            );

            const user = users[0];
            user.total_orders = orderCount[0].count;

            return {
                status: 200,
                body: {
                    success: true,
                    data: user
                }
            };
        }, async () => {
            const userId = String(req.params.id || '').trim();
            const orderCounts = await buildJsonOrderCountMap();
            const user = jsonUsersDB.findOneWhere((entry) => String(entry?.id ?? '') === userId);

            if (!user) {
                return {
                    status: 404,
                    body: {
                        success: false,
                        message: 'User not found'
                    }
                };
            }

            return {
                status: 200,
                body: {
                    success: true,
                    data: buildJsonUserPayload(user, orderCounts.get(userId) || 0)
                }
            };
        });

        res.status(payload.status).json(payload.body);
    } catch (error) {
        console.error('[Admin] Get user error:', error);
        res.status(500).json({
            success: false,
            message: 'Failed to get user'
        });
    }
});

/**
 * POST /api/admin/users
 * Create new user (admin can create users manually)
 */
router.post('/users', authenticateAdmin, [
    body('name').trim().notEmpty().withMessage('Name is required'),
    body('email').isEmail().withMessage('Valid email is required'),
    body('password').isLength({ min: 6 }).withMessage('Password must be at least 6 characters'),
    body('role').optional().isIn(['user', 'admin', 'super_admin']).withMessage('Invalid role')
], validateRequest, async (req, res) => {
    try {
        const payload = await withAdminFallback(async () => {
            const { name, email, phone, password, role = 'user' } = req.body;
            const normalizedEmail = String(email || '').trim().toLowerCase();
            const timestamp = new Date().toISOString();

            const [existing] = await db.execute('SELECT id FROM users WHERE email = ?', [normalizedEmail]);
            if (existing.length > 0) {
                return {
                    status: 400,
                    body: {
                        success: false,
                        message: 'Email already exists'
                    }
                };
            }

            const hashedPassword = await bcrypt.hash(password, 10);
            const [result] = await db.execute(
                'INSERT INTO users (name, email, phone, password, role, is_email_verified) VALUES (?, ?, ?, ?, ?, ?)',
                [name, normalizedEmail, phone || null, hashedPassword, role, true]
            );

            await runShadowWrite('admin user create', () => upsertJsonUserShadow({
                id: result.insertId,
                name,
                email: normalizedEmail,
                username: normalizedEmail.split('@')[0] || '',
                phone: phone || null,
                password: hashedPassword,
                role,
                is_active: true,
                is_email_verified: true,
                last_login: null,
                created_at: timestamp,
                updated_at: timestamp
            }));

            return {
                status: 201,
                body: {
                    success: true,
                    message: 'User created successfully',
                    data: { userId: result.insertId }
                }
            };
        }, async () => {
            const { name, email, phone, password, role = 'user' } = req.body;
            const normalizedEmail = String(email || '').trim().toLowerCase();

            const existingUser = jsonUsersDB.findOneWhere((user) =>
                String(user?.email || '').trim().toLowerCase() === normalizedEmail
            );
            const existingAdmin = jsonAdminsDB.findOneWhere((admin) =>
                String(admin?.email || '').trim().toLowerCase() === normalizedEmail
            );

            if (existingUser || existingAdmin) {
                return {
                    status: 400,
                    body: {
                        success: false,
                        message: 'Email already exists'
                    }
                };
            }

            const hashedPassword = await bcrypt.hash(password, 10);
            const created = await jsonUsersDB.create({
                name,
                email: normalizedEmail,
                username: normalizedEmail.split('@')[0] || '',
                phone: phone || null,
                password: hashedPassword,
                role,
                is_active: true,
                is_email_verified: true,
                last_login: null
            });

            return {
                status: 201,
                body: {
                    success: true,
                    message: 'User created successfully',
                    data: { userId: created.id }
                }
            };
        });

        res.status(payload.status).json(payload.body);
    } catch (error) {
        console.error('[Admin] Create user error:', error);
        
        if (error.code === 'ER_DUP_ENTRY') {
            return res.status(400).json({
                success: false,
                message: 'Email already exists'
            });
        }
        
        res.status(500).json({
            success: false,
            message: 'Failed to create user'
        });
    }
});

/**
 * PUT /api/admin/users/:id
 * Update user details
 */
router.put('/users/:id', authenticateAdmin, [
    body('name').optional().trim().notEmpty().withMessage('Name cannot be empty'),
    body('email').optional().isEmail().withMessage('Invalid email'),
    body('phone').optional({ nullable: true }).isMobilePhone().withMessage('Invalid phone'),
    body('is_active').optional().isBoolean().withMessage('Invalid status')
], validateRequest, async (req, res) => {
    try {
        const payload = await withAdminFallback(async () => {
            const userId = parseInt(req.params.id, 10);
            const { name, email, phone, is_active } = req.body;
            const timestamp = new Date().toISOString();

            const [existing] = await db.execute('SELECT id, email, username, role, is_email_verified, created_at FROM users WHERE id = ?', [userId]);
            if (existing.length === 0) {
                return {
                    status: 404,
                    body: {
                        success: false,
                        message: 'User not found'
                    }
                };
            }

            if (email) {
                const [emailCheck] = await db.execute(
                    'SELECT id FROM users WHERE email = ? AND id != ?',
                    [String(email).trim().toLowerCase(), userId]
                );

                if (emailCheck.length > 0) {
                    return {
                        status: 400,
                        body: {
                            success: false,
                            message: 'Email already in use'
                        }
                    };
                }
            }

            await db.execute(
                `UPDATE users SET
                    name = COALESCE(?, name),
                    email = COALESCE(?, email),
                    phone = COALESCE(?, phone),
                    is_active = COALESCE(?, is_active)
                WHERE id = ?`,
                [name || null, email ? String(email).trim().toLowerCase() : null, phone || null, is_active !== undefined ? is_active : null, userId]
            );

            await runShadowWrite('admin user update', () => upsertJsonUserShadow({
                id: userId,
                email: email ? String(email).trim().toLowerCase() : existing[0].email,
                username: existing[0].username,
                role: existing[0].role || 'user',
                is_email_verified: existing[0].is_email_verified,
                created_at: existing[0].created_at,
                ...(name !== undefined ? { name } : {}),
                ...(phone !== undefined ? { phone: phone || null } : {}),
                ...(is_active !== undefined ? { is_active } : {}),
                updated_at: timestamp
            }, { allowCreate: false }));

            return {
                status: 200,
                body: {
                    success: true,
                    message: 'User updated successfully'
                }
            };
        }, async () => {
            const userId = String(req.params.id || '').trim();
            const { name, email, phone, is_active } = req.body;
            const existing = jsonUsersDB.findOneWhere((user) => String(user?.id ?? '') === userId);

            if (!existing) {
                return {
                    status: 404,
                    body: {
                        success: false,
                        message: 'User not found'
                    }
                };
            }

            if (email) {
                const normalizedEmail = String(email).trim().toLowerCase();
                const emailCheck = jsonUsersDB.findOneWhere((user) =>
                    String(user?.email || '').trim().toLowerCase() === normalizedEmail && String(user?.id ?? '') !== userId
                );

                if (emailCheck) {
                    return {
                        status: 400,
                        body: {
                            success: false,
                            message: 'Email already in use'
                        }
                    };
                }
            }

            await jsonUsersDB.update(existing.id, {
                ...(name !== undefined ? { name } : {}),
                ...(email !== undefined ? { email: String(email).trim().toLowerCase() } : {}),
                ...(phone !== undefined ? { phone: phone || null } : {}),
                ...(is_active !== undefined ? { is_active } : {})
            });

            return {
                status: 200,
                body: {
                    success: true,
                    message: 'User updated successfully'
                }
            };
        });

        res.status(payload.status).json(payload.body);
    } catch (error) {
        console.error('[Admin] Update user error:', error);
        res.status(500).json({
            success: false,
            message: 'Failed to update user'
        });
    }
});

/**
 * DELETE /api/admin/users/:id
 * Delete (permanent) or Block user
 */
router.delete('/users/:id', authenticateAdmin, async (req, res) => {
    try {
        const payload = await withAdminFallback(async () => {
            const userId = parseInt(req.params.id, 10);
            const { action = 'block' } = req.query;

            if (String(userId) === String(req.admin?.id)) {
                return {
                    status: 400,
                    body: {
                        success: false,
                        message: 'Cannot perform action on your own account'
                    }
                };
            }

            if (action === 'delete') {
                await db.execute('DELETE FROM users WHERE id = ?', [userId]);
                await runShadowWrite('admin user delete', () => removeJsonUserShadow(String(userId)));
                return {
                    status: 200,
                    body: {
                        success: true,
                        message: 'User deleted permanently'
                    }
                };
            }

            const [user] = await db.execute('SELECT is_active FROM users WHERE id = ?', [userId]);
            if (user.length === 0) {
                return {
                    status: 404,
                    body: {
                        success: false,
                        message: 'User not found'
                    }
                };
            }

            const newStatus = user[0].is_active ? false : true;
            await db.execute('UPDATE users SET is_active = ? WHERE id = ?', [newStatus, userId]);
            await runShadowWrite('admin user status', () => upsertJsonUserShadow({
                id: userId,
                is_active: newStatus,
                updated_at: new Date().toISOString()
            }, { allowCreate: false }));

            return {
                status: 200,
                body: {
                    success: true,
                    message: newStatus ? 'User unblocked' : 'User blocked'
                }
            };
        }, async () => {
            const userId = String(req.params.id || '').trim();
            const { action = 'block' } = req.query;
            const user = jsonUsersDB.findOneWhere((entry) => String(entry?.id ?? '') === userId);

            if (!user) {
                return {
                    status: 404,
                    body: {
                        success: false,
                        message: 'User not found'
                    }
                };
            }

            if (String(user.id) === String(req.admin?.id) || String(user.email || '').toLowerCase() === String(req.admin?.email || '').toLowerCase()) {
                return {
                    status: 400,
                    body: {
                        success: false,
                        message: 'Cannot perform action on your own account'
                    }
                };
            }

            if (action === 'delete') {
                await jsonUsersDB.delete(user.id);
                return {
                    status: 200,
                    body: {
                        success: true,
                        message: 'User deleted permanently'
                    }
                };
            }

            const newStatus = !normalizeBoolean(user.is_active ?? true);
            await jsonUsersDB.update(user.id, { is_active: newStatus });

            return {
                status: 200,
                body: {
                    success: true,
                    message: newStatus ? 'User unblocked' : 'User blocked'
                }
            };
        });

        res.status(payload.status).json(payload.body);
    } catch (error) {
        console.error('[Admin] Delete/block user error:', error);
        res.status(500).json({
            success: false,
            message: 'Operation failed'
        });
    }
});

/**
 * GET /api/admin/categories
 * Get categories with product counts
 */
router.get('/categories', authenticateAdmin, async (req, res) => {
    try {
        const payload = await withAdminFallback(async () => {
            const [categories] = await db.execute(`
                SELECT
                    c.id,
                    c.name,
                    c.description,
                    c.image,
                    c.is_active,
                    c.created_at,
                    COUNT(p.id) as product_count
                FROM categories c
                LEFT JOIN products p ON p.category_id = c.id
                GROUP BY c.id
                ORDER BY c.name ASC
            `);

            return {
                success: true,
                count: categories.length,
                data: categories
            };
        }, async () => {
            const [categories, products] = await Promise.all([
                jsonCategoriesDB.findAll(),
                jsonProductsDB.findAll()
            ]);

            const productCounts = products.reduce((acc, product) => {
                const categoryKey = String(product?.category_id || product?.categoryId || product?.category || '').trim().toLowerCase();
                if (categoryKey) {
                    acc.set(categoryKey, (acc.get(categoryKey) || 0) + 1);
                }
                return acc;
            }, new Map());

            const data = [...categories]
                .sort((a, b) => String(a?.name || '').localeCompare(String(b?.name || '')))
                .map((category) => {
                    const idKey = String(category?.id || '').trim().toLowerCase();
                    const nameKey = String(category?.name || '').trim().toLowerCase();
                    return {
                        id: category.id,
                        name: category.name,
                        description: category.description || '',
                        image: category.image || null,
                        is_active: normalizeBoolean(category.is_active ?? (category.status === 'active')),
                        created_at: category.created_at || category.createdAt || null,
                        product_count: productCounts.get(idKey) || productCounts.get(nameKey) || 0
                    };
                });

            return {
                success: true,
                count: data.length,
                data
            };
        });

        res.json(payload);
    } catch (error) {
        console.error('[Admin] Get categories error:', error);
        res.status(500).json({
            success: false,
            message: 'Failed to get categories'
        });
    }
});

/**
 * GET /api/admin/coupons
 * Get coupons
 */
router.get('/coupons', authenticateAdmin, async (req, res) => {
    try {
        const coupons = await listCoupons();
        res.json({
            success: true,
            count: coupons.length,
            data: coupons
        });
    } catch (error) {
        console.error('[Admin] Get coupons error:', error);
        res.status(error.statusCode || 500).json({
            success: false,
            message: error.message || 'Failed to get coupons'
        });
    }
});

router.post('/coupons', authenticateAdmin, [
    body('code').trim().notEmpty().withMessage('Coupon code is required'),
    body('type').isIn(['fixed', 'percentage']).withMessage('Coupon type must be fixed or percentage'),
    body('value').isFloat({ min: 0.01 }).withMessage('Coupon value must be greater than 0'),
    body('minOrder').optional({ nullable: true }).isFloat({ min: 0 }).withMessage('Minimum order must be 0 or greater'),
    body('usageLimit').optional({ nullable: true }).isInt({ min: 0 }).withMessage('Usage limit must be a whole number'),
    body('expiry').optional({ nullable: true }).isISO8601().withMessage('Expiry date is invalid'),
    body('isActive').optional().isBoolean().withMessage('Active state must be true or false')
], validateRequest, async (req, res) => {
    try {
        const coupon = await saveCoupon({
            code: req.body.code,
            type: req.body.type,
            value: req.body.value,
            minOrder: req.body.minOrder,
            usage_limit: req.body.usageLimit,
            expiry: req.body.expiry,
            is_active: req.body.isActive
        });

        res.status(201).json({
            success: true,
            message: 'Coupon created successfully',
            data: coupon
        });
    } catch (error) {
        console.error('[Admin] Create coupon error:', error);
        res.status(error.statusCode || 500).json({
            success: false,
            message: error.message || 'Failed to create coupon'
        });
    }
});

router.put('/coupons/:id', authenticateAdmin, [
    body('code').trim().notEmpty().withMessage('Coupon code is required'),
    body('type').isIn(['fixed', 'percentage']).withMessage('Coupon type must be fixed or percentage'),
    body('value').isFloat({ min: 0.01 }).withMessage('Coupon value must be greater than 0'),
    body('minOrder').optional({ nullable: true }).isFloat({ min: 0 }).withMessage('Minimum order must be 0 or greater'),
    body('usageLimit').optional({ nullable: true }).isInt({ min: 0 }).withMessage('Usage limit must be a whole number'),
    body('expiry').optional({ nullable: true }).isISO8601().withMessage('Expiry date is invalid'),
    body('isActive').optional().isBoolean().withMessage('Active state must be true or false')
], validateRequest, async (req, res) => {
    try {
        const coupon = await saveCoupon({
            code: req.body.code,
            type: req.body.type,
            value: req.body.value,
            minOrder: req.body.minOrder,
            usage_limit: req.body.usageLimit,
            expiry: req.body.expiry,
            is_active: req.body.isActive
        }, req.params.id);

        res.json({
            success: true,
            message: 'Coupon updated successfully',
            data: coupon
        });
    } catch (error) {
        console.error('[Admin] Update coupon error:', error);
        res.status(error.statusCode || 500).json({
            success: false,
            message: error.message || 'Failed to update coupon'
        });
    }
});

router.put('/coupons/:id/status', authenticateAdmin, [
    body('isActive').isBoolean().withMessage('Active state must be true or false')
], validateRequest, async (req, res) => {
    try {
        const coupon = await updateCouponStatus(req.params.id, req.body.isActive);
        res.json({
            success: true,
            message: 'Coupon status updated successfully',
            data: coupon
        });
    } catch (error) {
        console.error('[Admin] Update coupon status error:', error);
        res.status(error.statusCode || 500).json({
            success: false,
            message: error.message || 'Failed to update coupon status'
        });
    }
});

router.delete('/coupons/:id', authenticateAdmin, async (req, res) => {
    try {
        await deleteCoupon(req.params.id);
        res.json({
            success: true,
            message: 'Coupon deleted successfully'
        });
    } catch (error) {
        console.error('[Admin] Delete coupon error:', error);
        res.status(error.statusCode || 500).json({
            success: false,
            message: error.message || 'Failed to delete coupon'
        });
    }
});

/**
 * GET /api/admin/settings
 * Get store settings
 */
router.get('/settings', authenticateAdmin, async (req, res) => {
    try {
        const payload = await withAdminFallback(async () => {
            const [settingsRows] = await db.execute('SELECT setting_key, setting_value FROM settings');
            return {
                success: true,
                data: mapSettingsRowsToObject(settingsRows)
            };
        }, async () => {
            const settings = await readSettings();
            return {
                success: true,
                data: mapSettingsObjectToResponse(settings)
            };
        });

        res.json(payload);
    } catch (error) {
        console.error('[Admin] Get settings error:', error);
        res.status(500).json({
            success: false,
            message: 'Failed to get settings'
        });
    }
});

/**
 * PUT /api/admin/settings
 * Update store settings
 */
router.put('/settings', authenticateAdmin, [
    body('storeName').optional().trim().isLength({ max: 150 }).withMessage('Store name is too long'),
    body('storeEmail').optional({ checkFalsy: true }).isEmail().withMessage('Valid contact email is required'),
    body('storePhone').optional().trim().isLength({ max: 30 }).withMessage('Phone number is too long'),
    body('storeAddress').optional().trim().isLength({ max: 500 }).withMessage('Store address is too long'),
    body('whatsappPhone').optional().trim().isLength({ max: 30 }).withMessage('WhatsApp phone is too long'),
    body('businessHours').optional().trim().isLength({ max: 120 }).withMessage('Business hours are too long'),
    body('taxRate').optional().isFloat({ min: 0, max: 100 }).withMessage('Tax rate must be between 0 and 100'),
    body('shippingCharge').optional().isFloat({ min: 0 }).withMessage('Shipping charge must be 0 or greater'),
    body('freeShippingAbove').optional().isFloat({ min: 0 }).withMessage('Free shipping threshold must be 0 or greater'),
    body('deliveryRadiusKm').optional().isFloat({ min: 0, max: 500 }).withMessage('Delivery radius must be between 0 and 500 km'),
    body('stockAlertThreshold').optional().isInt({ min: 0, max: 1000 }).withMessage('Stock alert threshold must be a whole number'),
    body('currency').optional().trim().isLength({ min: 3, max: 10 }).withMessage('Currency must be 3 to 10 characters')
], validateRequest, async (req, res) => {
    try {
        const payload = await withAdminFallback(async () => {
            const input = req.body || {};

            await Promise.all(
                Object.entries(SETTINGS_KEY_MAP).map(([field, key]) =>
                    upsertSetting(key, input[field])
                )
            );

            await runShadowWrite('store settings', async () => {
                const currentSettings = await readSettings();
                await writeSettings(mergeSettingsPayload(currentSettings, input));
            });

            const [settingsRows] = await db.execute('SELECT setting_key, setting_value FROM settings');
            return {
                success: true,
                message: 'Settings updated successfully',
                data: mapSettingsRowsToObject(settingsRows)
            };
        }, async () => {
            const currentSettings = await readSettings();
            const saved = await writeSettings(mergeSettingsPayload(currentSettings, req.body || {}));
            return {
                success: true,
                message: 'Settings updated successfully',
                data: mapSettingsObjectToResponse(saved)
            };
        });

        res.json(payload);
    } catch (error) {
        console.error('[Admin] Update settings error:', error);
        res.status(500).json({
            success: false,
            message: 'Failed to update settings'
        });
    }
});

/**
 * GET /api/admin/dashboard/stats
 * Get dashboard statistics
 */
router.get('/dashboard/stats', authenticateAdmin, async (req, res) => {
    try {
        const payload = await withAdminFallback(async () => {
            const [userStats] = await db.execute(`
                SELECT
                    COUNT(*) as total_users,
                    SUM(CASE WHEN is_active = TRUE THEN 1 ELSE 0 END) as active_users,
                    SUM(CASE WHEN created_at >= DATE_SUB(NOW(), INTERVAL 30 DAY) THEN 1 ELSE 0 END) as new_users_30_days
                FROM users WHERE role = 'user'
            `);

            const [orderStats] = await db.execute(`
                SELECT
                    COUNT(*) as total_orders,
                    SUM(CASE WHEN order_status = 'pending' THEN 1 ELSE 0 END) as pending_orders,
                    SUM(CASE WHEN order_status = 'delivered' THEN 1 ELSE 0 END) as delivered_orders,
                    SUM(CASE WHEN created_at >= DATE_SUB(NOW(), INTERVAL 1 DAY) THEN 1 ELSE 0 END) as today_orders,
                    SUM(CASE WHEN created_at >= DATE_SUB(NOW(), INTERVAL 1 DAY) THEN total_amount ELSE 0 END) as today_revenue,
                    SUM(total_amount) as total_revenue
                FROM orders
            `);

            const [productStats] = await db.execute(`
                SELECT
                    COUNT(*) as total_products,
                    SUM(CASE WHEN stock < 10 AND stock > 0 THEN 1 ELSE 0 END) as low_stock,
                    SUM(CASE WHEN stock = 0 THEN 1 ELSE 0 END) as out_of_stock
                FROM products WHERE status = 'active'
            `);

            return {
                success: true,
                data: {
                    users: userStats[0],
                    orders: orderStats[0],
                    products: productStats[0]
                }
            };
        }, async () => {
            const [users, orders, products] = await Promise.all([
                jsonUsersDB.findAll(),
                jsonOrdersDB.findAll(),
                jsonProductsDB.findAll()
            ]);

            const last30Days = Date.now() - (30 * 24 * 60 * 60 * 1000);
            const last24Hours = Date.now() - (24 * 60 * 60 * 1000);

            const userStats = users.reduce((acc, user) => {
                if (String(user?.role || 'user') !== 'user') {
                    return acc;
                }

                acc.total_users += 1;
                if (normalizeBoolean(user.is_active ?? true)) {
                    acc.active_users += 1;
                }

                const createdAt = parseDateValue(user.created_at || user.createdAt);
                if (createdAt && createdAt.getTime() >= last30Days) {
                    acc.new_users_30_days += 1;
                }

                return acc;
            }, { total_users: 0, active_users: 0, new_users_30_days: 0 });

            const orderStats = orders.reduce((acc, order) => {
                const createdAt = parseDateValue(order.created_at || order.createdAt);
                const orderStatus = String(order.order_status || order.status || 'pending');
                const totalAmount = Number(order.total_amount ?? order.total ?? 0);

                acc.total_orders += 1;
                if (orderStatus === 'pending') acc.pending_orders += 1;
                if (orderStatus === 'delivered') acc.delivered_orders += 1;
                acc.total_revenue += totalAmount;

                if (createdAt && createdAt.getTime() >= last24Hours) {
                    acc.today_orders += 1;
                    acc.today_revenue += totalAmount;
                }

                return acc;
            }, {
                total_orders: 0,
                pending_orders: 0,
                delivered_orders: 0,
                today_orders: 0,
                today_revenue: 0,
                total_revenue: 0
            });

            const productStats = products.reduce((acc, product) => {
                if (String(product?.status || 'active') !== 'active') {
                    return acc;
                }

                const stockCount = resolveStockCount(product);
                acc.total_products += 1;
                if (stockCount === 0) acc.out_of_stock += 1;
                if (stockCount > 0 && stockCount < 10) acc.low_stock += 1;
                return acc;
            }, { total_products: 0, low_stock: 0, out_of_stock: 0 });

            return {
                success: true,
                data: {
                    users: userStats,
                    orders: orderStats,
                    products: productStats
                }
            };
        });

        res.json(payload);
    } catch (error) {
        console.error('[Admin] Dashboard stats error:', error);
        res.status(500).json({
            success: false,
            message: 'Failed to get dashboard stats'
        });
    }
});

module.exports = router;

