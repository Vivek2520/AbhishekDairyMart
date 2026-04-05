/**
 * Order Routes
 * Public and admin order management
 * 
 * @module routes/orderRoutes
 */

const express = require('express');
const { body, validationResult } = require('express-validator');
const db = require('../config/db');
const { authenticateUser, authenticateAdmin } = require('../middleware/auth');
const jsonDataService = require('../services/jsonDataService');
const { readSettings } = require('../services/settingsStore');
const { validateCoupon, incrementCouponUsage } = require('../services/couponService');
const { ensureDatabaseAvailability, isDbUnavailable } = require('../utils/dbAvailability');

const router = express.Router();
const jsonOrdersDB = jsonDataService.orders;
const jsonProductsDB = jsonDataService.products;
let jsonOrdersReadyPromise = null;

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

async function ensureJsonOrdersReady() {
    if (!jsonOrdersReadyPromise) {
        jsonOrdersReadyPromise = Promise.all([
            jsonOrdersDB.init(),
            jsonProductsDB.init()
        ]).catch((error) => {
            jsonOrdersReadyPromise = null;
            throw error;
        });
    }

    await jsonOrdersReadyPromise;
}

async function withOrderFallback(primaryAction, fallbackAction) {
    if (!(await ensureDatabaseAvailability(db))) {
        await ensureJsonOrdersReady();
        return fallbackAction();
    }

    try {
        return await primaryAction();
    } catch (error) {
        if (!isDbUnavailable(error)) {
            throw error;
        }

        await ensureJsonOrdersReady();
        return fallbackAction();
    }
}

async function runShadowWrite(label, writer) {
    try {
        return await writer();
    } catch (error) {
        console.warn(`[Orders] Shadow sync skipped for ${label}: ${error.message}`);
        return null;
    }
}

async function upsertJsonOrderShadow(orderRecord = {}) {
    await ensureJsonOrdersReady();

    const orderKey = String(orderRecord?.order_id || orderRecord?.orderId || '').trim();
    if (!orderKey) {
        return null;
    }

    const existing = jsonOrdersDB.findOneWhere((entry) =>
        String(entry?.order_id || entry?.orderId || '').trim() === orderKey
    );

    const nextRecord = {
        ...(existing || {}),
        ...orderRecord,
        order_id: orderKey,
        created_at: orderRecord.created_at || orderRecord.createdAt || existing?.created_at || existing?.createdAt || new Date().toISOString(),
        updated_at: orderRecord.updated_at || orderRecord.updatedAt || new Date().toISOString()
    };

    if (existing) {
        return jsonOrdersDB.update(existing.id, nextRecord);
    }

    const created = await jsonOrdersDB.create(nextRecord);
    if (created?.created_at === nextRecord.created_at && created?.updated_at === nextRecord.updated_at) {
        return created;
    }

    return jsonOrdersDB.update(created.id, nextRecord);
}

function parseItems(value) {
    if (Array.isArray(value)) return value;
    if (typeof value !== 'string' || !value.trim()) return [];

    try {
        return JSON.parse(value);
    } catch (error) {
        return [];
    }
}

function parseDateValue(value) {
    const parsed = new Date(value);
    return Number.isNaN(parsed.getTime()) ? null : parsed;
}

function getStoredProductStock(product) {
    if (!product) return 0;

    if (typeof product.stock === 'number') {
        return Number(product.stock);
    }

    const numeric = Number(product.stock);
    if (Number.isFinite(numeric)) {
        return numeric;
    }

    const label = String(product.stock || '').trim().toLowerCase();
    if (label.includes('out')) return 0;
    if (label.includes('low')) return 5;
    if (label.includes('in')) return 999;
    return Number(product.stock_count || 0);
}

async function updateJsonProductStockFromItems(items = []) {
    for (const item of items) {
        const quantity = Number(item?.quantity || item?.qty || 0);
        const databaseId = String(item?.id || '').trim();
        const publicProductId = String(item?.productId || '').trim();

        if (quantity <= 0 || (!databaseId && !publicProductId)) {
            continue;
        }

        const product = jsonProductsDB.findOneWhere((entry) =>
            String(entry?.id ?? '') === (databaseId || publicProductId)
            || String(entry?.productId ?? entry?.product_id ?? '') === (publicProductId || databaseId)
        );

        if (!product) {
            continue;
        }

        const previousStock = getStoredProductStock(product);
        const nextStock = Math.max(0, previousStock - quantity);
        const previousSold = Number(product.stock_sold || 0);

        await jsonProductsDB.update(product.id, {
            stock: nextStock,
            stock_sold: previousSold + quantity
        });
    }
}

function createOrderValidationError(message, statusCode = 400) {
    const error = new Error(message);
    error.statusCode = statusCode;
    return error;
}

function normalizeOrderItem(product, item = {}) {
    const quantity = Math.max(1, Math.round(Number(item?.quantity || item?.qty || 1)));
    return {
        id: product?.id || Number(item?.id || 0) || null,
        productId: product?.product_id || product?.productId || item?.productId || null,
        name: String(product?.name || item?.name || 'Product'),
        price: Number(product?.price ?? item?.price ?? 0),
        quantity
    };
}

async function hydrateDbOrderItems(items = []) {
    const normalizedItems = [];

    for (const item of items) {
        const databaseId = String(item?.id || '').trim();
        const publicProductId = String(item?.productId || '').trim();
        const lookupId = databaseId || publicProductId;
        const lookupProductId = publicProductId || databaseId;

        if (!lookupId && !lookupProductId) {
            throw createOrderValidationError('One or more cart items are missing product references.');
        }

        const [rows] = await db.execute(
            `SELECT id, product_id, name, price
             FROM products
             WHERE id = ? OR product_id = ?
             LIMIT 1`,
            [lookupId, lookupProductId]
        );

        if (!rows.length) {
            throw createOrderValidationError(`"${item?.name || 'One item'}" is no longer available. Please refresh the catalog and try again.`);
        }

        normalizedItems.push(normalizeOrderItem(rows[0], item));
    }

    return normalizedItems;
}

async function hydrateJsonOrderItems(items = []) {
    const normalizedItems = [];

    for (const item of items) {
        const databaseId = String(item?.id || '').trim();
        const publicProductId = String(item?.productId || '').trim();
        const product = jsonProductsDB.findOneWhere((entry) =>
            String(entry?.id ?? '') === (databaseId || publicProductId)
            || String(entry?.productId ?? entry?.product_id ?? '') === (publicProductId || databaseId)
        );

        if (!product) {
            throw createOrderValidationError(`"${item?.name || 'One item'}" is no longer available. Please refresh the catalog and try again.`);
        }

        normalizedItems.push(normalizeOrderItem(product, item));
    }

    return normalizedItems;
}

async function getDbCheckoutConfig() {
    const [rows] = await db.execute(
        `SELECT setting_key, setting_value
         FROM settings
         WHERE setting_key IN ('shipping_charge', 'free_shipping_above')`
    );

    const values = rows.reduce((acc, row) => {
        acc[row.setting_key] = row.setting_value;
        return acc;
    }, {});

    return {
        shippingCharge: Number(values.shipping_charge || 0),
        freeShippingAbove: Number(values.free_shipping_above || 0)
    };
}

async function getFallbackCheckoutConfig() {
    const settings = await readSettings();
    return {
        shippingCharge: Number(settings.deliveryCharge ?? settings.shippingCharge ?? 0),
        freeShippingAbove: Number(settings.minOrderAmount ?? settings.freeShippingAbove ?? 0)
    };
}

function buildOrderAmounts(items = [], checkoutConfig = {}, couponResult = null) {
    const subtotalAmount = items.reduce((sum, item) => sum + (Number(item.price || 0) * Number(item.quantity || 0)), 0);
    const discountAmount = couponResult?.success ? Number(couponResult.discountAmount || 0) : 0;
    const shippingCharge = subtotalAmount >= Number(checkoutConfig.freeShippingAbove || 0)
        ? 0
        : Number(checkoutConfig.shippingCharge || 0);
    const totalAmount = Math.max(0, Number((subtotalAmount - discountAmount + shippingCharge).toFixed(2)));

    return {
        subtotalAmount: Number(subtotalAmount.toFixed(2)),
        discountAmount: Number(discountAmount.toFixed(2)),
        shippingCharge: Number(shippingCharge.toFixed(2)),
        totalAmount
    };
}

// ============================================
// CUSTOMER ROUTES
// ============================================

/**
 * POST /api/orders
 * Create new order for authenticated customer
 */
router.post('/', authenticateUser, [
    body('customerName').trim().notEmpty().withMessage('Customer name is required'),
    body('customerPhone').trim().notEmpty().withMessage('Phone is required'),
    body('items').isArray({ min: 1 }).withMessage('At least one item is required'),
    body('totalAmount').isFloat({ min: 0 }).withMessage('Valid total amount is required')
], validateRequest, async (req, res) => {
    try {
        const payload = await withOrderFallback(async () => {
            const {
                customerName,
                customerPhone,
                customerEmail,
                deliveryAddress,
                items,
                paymentMethod = 'cash',
                notes,
                couponCode
            } = req.body;
            const customerUserId = req.user?.id || null;
            const resolvedCustomerEmail = req.user?.email || customerEmail || null;
            const orderId = 'ORD' + Date.now();
            const normalizedItems = await hydrateDbOrderItems(items);
            const checkoutConfig = await getDbCheckoutConfig();
            const couponResult = couponCode
                ? await validateCoupon({
                    code: couponCode,
                    subtotal: normalizedItems.reduce((sum, item) => sum + (Number(item.price || 0) * Number(item.quantity || 0)), 0)
                })
                : null;

            if (couponResult && !couponResult.success) {
                return {
                    status: 400,
                    body: {
                        success: false,
                        message: couponResult.message
                    }
                };
            }

            const {
                subtotalAmount,
                discountAmount,
                shippingCharge,
                totalAmount
            } = buildOrderAmounts(normalizedItems, checkoutConfig, couponResult);
            const createdAt = new Date().toISOString();

            await db.execute(
                `INSERT INTO orders (
                    order_id,
                    user_id,
                    customer_name,
                    customer_phone,
                    customer_email,
                    delivery_address,
                    items,
                    total_amount,
                    discount_amount,
                    tax_amount,
                    shipping_charge,
                    coupon_code,
                    payment_method,
                    order_status,
                    payment_status,
                    notes
                 )
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
                [
                    orderId,
                    customerUserId,
                    customerName,
                    customerPhone,
                    resolvedCustomerEmail,
                    deliveryAddress || null,
                    JSON.stringify(normalizedItems),
                    totalAmount,
                    discountAmount,
                    0,
                    shippingCharge,
                    couponResult?.coupon?.code || null,
                    paymentMethod,
                    'pending',
                    'pending',
                    notes || null
                ]
            );

            for (const item of normalizedItems) {
                const quantity = Number(item?.quantity || item?.qty || 0);
                const databaseId = String(item?.id || '').trim();
                const publicProductId = String(item?.productId || '').trim();

                if (quantity > 0 && (databaseId || publicProductId)) {
                    await db.execute(
                        `UPDATE products
                         SET stock = GREATEST(stock - ?, 0),
                             stock_sold = stock_sold + ?
                         WHERE id = ? OR product_id = ?`,
                        [
                            quantity,
                            quantity,
                            databaseId || publicProductId,
                            publicProductId || databaseId
                        ]
                    );
                }
            }

            if (couponResult?.coupon?.code) {
                await incrementCouponUsage(couponResult.coupon.code);
            }

            await runShadowWrite('order create', async () => {
                await upsertJsonOrderShadow({
                    order_id: orderId,
                    user_id: customerUserId,
                    customer_name: customerName,
                    customer_phone: customerPhone,
                    customer_email: resolvedCustomerEmail,
                    delivery_address: deliveryAddress || null,
                    items: normalizedItems,
                    subtotal_amount: subtotalAmount,
                    total_amount: totalAmount,
                    discount_amount: discountAmount,
                    tax_amount: 0,
                    shipping_charge: shippingCharge,
                    coupon_code: couponResult?.coupon?.code || null,
                    payment_method: paymentMethod,
                    order_status: 'pending',
                    payment_status: 'pending',
                    notes: notes || null,
                    created_at: createdAt,
                    updated_at: createdAt
                });
                await updateJsonProductStockFromItems(normalizedItems);
            });

            return {
                status: 201,
                body: {
                    success: true,
                    message: 'Order placed successfully',
                    data: {
                        orderId,
                        order_id: orderId,
                        total_amount: totalAmount,
                        discount_amount: discountAmount,
                        shipping_charge: shippingCharge,
                        coupon_code: couponResult?.coupon?.code || null
                    }
                }
            };
        }, async () => {
            const {
                customerName,
                customerPhone,
                customerEmail,
                deliveryAddress,
                items,
                paymentMethod = 'cash',
                notes,
                couponCode
            } = req.body;
            const customerUserId = req.user?.id || null;
            const resolvedCustomerEmail = req.user?.email || customerEmail || null;
            const orderId = 'ORD' + Date.now();
            const normalizedItems = await hydrateJsonOrderItems(items);
            const checkoutConfig = await getFallbackCheckoutConfig();
            const couponResult = couponCode
                ? await validateCoupon({
                    code: couponCode,
                    subtotal: normalizedItems.reduce((sum, item) => sum + (Number(item.price || 0) * Number(item.quantity || 0)), 0)
                })
                : null;

            if (couponResult && !couponResult.success) {
                return {
                    status: 400,
                    body: {
                        success: false,
                        message: couponResult.message
                    }
                };
            }

            const {
                subtotalAmount,
                discountAmount,
                shippingCharge,
                totalAmount
            } = buildOrderAmounts(normalizedItems, checkoutConfig, couponResult);

            await jsonOrdersDB.create({
                order_id: orderId,
                user_id: customerUserId,
                customer_name: customerName,
                customer_phone: customerPhone,
                customer_email: resolvedCustomerEmail,
                delivery_address: deliveryAddress || null,
                items: normalizedItems,
                subtotal_amount: subtotalAmount,
                total_amount: totalAmount,
                discount_amount: discountAmount,
                tax_amount: 0,
                shipping_charge: shippingCharge,
                coupon_code: couponResult?.coupon?.code || null,
                payment_method: paymentMethod,
                order_status: 'pending',
                payment_status: 'pending',
                notes: notes || null
            });

            await updateJsonProductStockFromItems(normalizedItems);

            if (couponResult?.coupon?.code) {
                await incrementCouponUsage(couponResult.coupon.code);
            }

            return {
                status: 201,
                body: {
                    success: true,
                    message: 'Order placed successfully',
                    data: {
                        orderId,
                        order_id: orderId,
                        total_amount: totalAmount,
                        discount_amount: discountAmount,
                        shipping_charge: shippingCharge,
                        coupon_code: couponResult?.coupon?.code || null
                    }
                }
            };
        });

        res.status(payload.status).json(payload.body);
    } catch (error) {
        console.error('[Orders] Create order error:', error);
        res.status(error.statusCode || 500).json({
            success: false,
            message: error.message || 'Failed to create order'
        });
    }
});

/**
 * GET /api/orders
 * Get all orders (admin only)
 */
router.get('/', authenticateAdmin, async (req, res) => {
    try {
            const payload = await withOrderFallback(async () => {
            const { status, page = 1, limit = 20 } = req.query;

            let query = 'SELECT * FROM orders WHERE 1=1';
            const params = [];

            if (status) {
                query += ' AND order_status = ?';
                params.push(status);
            }

            const countQuery = query.replace('SELECT *', 'SELECT COUNT(*) as total');
            const [countResult] = await db.execute(countQuery, params);
            const total = countResult[0].total;

            query += ' ORDER BY created_at DESC LIMIT ? OFFSET ?';
            params.push(parseInt(limit, 10), (parseInt(page, 10) - 1) * parseInt(limit, 10));

            const [orders] = await db.execute(query, params);
            const parsedOrders = orders.map((order) => ({
                ...order,
                items: parseItems(order.items)
            }));

            return {
                success: true,
                count: orders.length,
                total,
                totalPages: Math.ceil(total / limit),
                currentPage: parseInt(page, 10),
                data: parsedOrders
            };
        }, async () => {
            const { status, page = 1, limit = 20 } = req.query;
            const pageSize = parseInt(limit, 10) || 20;
            const pageNumber = parseInt(page, 10) || 1;
            const filtered = (await jsonOrdersDB.findAll())
                .filter((order) => !status || String(order?.order_status || order?.status || '') === String(status))
                .sort((a, b) => (parseDateValue(b?.created_at || b?.createdAt)?.getTime() || 0) - (parseDateValue(a?.created_at || a?.createdAt)?.getTime() || 0));
            const start = (pageNumber - 1) * pageSize;

            return {
                success: true,
                count: filtered.slice(start, start + pageSize).length,
                total: filtered.length,
                totalPages: Math.ceil(filtered.length / pageSize) || 1,
                currentPage: pageNumber,
                data: filtered.slice(start, start + pageSize).map((order) => ({
                    ...order,
                    items: parseItems(order.items)
                }))
            };
        });

        res.json(payload);
    } catch (error) {
        console.error('[Orders] Get orders error:', error);
        res.status(500).json({
            success: false,
            message: 'Failed to get orders'
        });
    }
});

/**
 * GET /api/orders/:orderId
 * Get single order for authenticated customer
 */
router.get('/:orderId(ORD[a-zA-Z0-9_-]+)', authenticateUser, async (req, res) => {
    try {
        const payload = await withOrderFallback(async () => {
            const { orderId } = req.params;
            const [orders] = await db.execute('SELECT * FROM orders WHERE order_id = ? AND user_id = ?', [orderId, req.user.id]);

            if (orders.length === 0) {
                return {
                    status: 404,
                    body: {
                        success: false,
                        message: 'Order not found'
                    }
                };
            }

            const order = orders[0];
            order.items = parseItems(order.items);

            return {
                status: 200,
                body: {
                    success: true,
                    data: order
                }
            };
        }, async () => {
            const order = jsonOrdersDB.findOneWhere((entry) =>
                String(entry?.order_id || entry?.orderId || '') === String(req.params.orderId)
                && String(entry?.user_id ?? entry?.userId ?? '') === String(req.user?.id ?? '')
            );

            if (!order) {
                return {
                    status: 404,
                    body: {
                        success: false,
                        message: 'Order not found'
                    }
                };
            }

            return {
                status: 200,
                body: {
                    success: true,
                    data: {
                        ...order,
                        items: parseItems(order.items)
                    }
                }
            };
        });

        res.status(payload.status).json(payload.body);
    } catch (error) {
        console.error('[Orders] Get order error:', error);
        res.status(500).json({
            success: false,
            message: 'Failed to get order'
        });
    }
});

// ============================================
// PROTECTED ROUTES
// ============================================

/**
 * GET /api/orders/my
 * Get current user's orders
 */
router.get('/my/orders', authenticateUser, async (req, res) => {
    try {
        const payload = await withOrderFallback(async () => {
            const { status, page = 1, limit = 20 } = req.query;

            let query = 'SELECT * FROM orders WHERE user_id = ?';
            const params = [req.user.id];

            if (status) {
                query += ' AND order_status = ?';
                params.push(status);
            }

            const countQuery = query.replace('SELECT *', 'SELECT COUNT(*) as total');
            const [countResult] = await db.execute(countQuery, params);
            const total = countResult[0].total;

            query += ' ORDER BY created_at DESC LIMIT ? OFFSET ?';
            params.push(parseInt(limit, 10), (parseInt(page, 10) - 1) * parseInt(limit, 10));

            const [orders] = await db.execute(query, params);
            const parsedOrders = orders.map((order) => ({
                ...order,
                items: parseItems(order.items)
            }));

            return {
                success: true,
                count: orders.length,
                total,
                totalPages: Math.ceil(total / limit),
                currentPage: parseInt(page, 10),
                data: parsedOrders
            };
        }, async () => {
            const { status, page = 1, limit = 20 } = req.query;
            const pageSize = parseInt(limit, 10) || 20;
            const pageNumber = parseInt(page, 10) || 1;
            const userId = String(req.user?.id ?? '');
            const filtered = (await jsonOrdersDB.findAll())
                .filter((order) => {
                    const matchesUser = String(order?.user_id ?? order?.userId ?? '') === userId;
                    const matchesStatus = !status || String(order?.order_status || order?.status || '') === String(status);
                    return matchesUser && matchesStatus;
                })
                .sort((a, b) => (parseDateValue(b?.created_at || b?.createdAt)?.getTime() || 0) - (parseDateValue(a?.created_at || a?.createdAt)?.getTime() || 0));
            const start = (pageNumber - 1) * pageSize;

            return {
                success: true,
                count: filtered.slice(start, start + pageSize).length,
                total: filtered.length,
                totalPages: Math.ceil(filtered.length / pageSize) || 1,
                currentPage: pageNumber,
                data: filtered.slice(start, start + pageSize).map((order) => ({
                    ...order,
                    items: parseItems(order.items)
                }))
            };
        });

        res.json(payload);
    } catch (error) {
        console.error('[Orders] Get my orders error:', error);
        res.status(500).json({
            success: false,
            message: 'Failed to get orders'
        });
    }
});

// ============================================
// ADMIN ROUTES
// ============================================

/**
 * GET /api/orders/admin/all
 * Get all orders for admin
 */
router.get('/admin/all', authenticateAdmin, async (req, res) => {
    try {
        const payload = await withOrderFallback(async () => {
            const { status, paymentStatus, search, page = 1, limit = 50 } = req.query;

            let query = 'SELECT * FROM orders WHERE 1=1';
            const params = [];

            if (status && status !== 'all') {
                query += ' AND order_status = ?';
                params.push(status);
            }

            if (paymentStatus && paymentStatus !== 'all') {
                query += ' AND payment_status = ?';
                params.push(paymentStatus);
            }

            if (search) {
                query += ' AND (order_id LIKE ? OR customer_name LIKE ? OR customer_phone LIKE ?)';
                const searchTerm = `%${search}%`;
                params.push(searchTerm, searchTerm, searchTerm);
            }

            const countQuery = query.replace('SELECT *', 'SELECT COUNT(*) as total');
            const [countResult] = await db.execute(countQuery, params);
            const total = countResult[0].total;

            query += ' ORDER BY created_at DESC LIMIT ? OFFSET ?';
            params.push(parseInt(limit, 10), (parseInt(page, 10) - 1) * parseInt(limit, 10));

            const [orders] = await db.execute(query, params);
            const parsedOrders = orders.map((order) => ({
                ...order,
                items: parseItems(order.items)
            }));

            return {
                success: true,
                count: orders.length,
                total,
                totalPages: Math.ceil(total / limit),
                currentPage: parseInt(page, 10),
                data: parsedOrders
            };
        }, async () => {
            const { status, paymentStatus, search, page = 1, limit = 50 } = req.query;
            const pageSize = parseInt(limit, 10) || 50;
            const pageNumber = parseInt(page, 10) || 1;
            const searchTerm = String(search || '').trim().toLowerCase();
            const filtered = (await jsonOrdersDB.findAll())
                .filter((order) => {
                    const orderStatus = String(order?.order_status || order?.status || '');
                    const payment = String(order?.payment_status || order?.paymentStatus || '');
                    const haystack = `${order?.order_id || order?.orderId || ''} ${order?.customer_name || order?.customerName || ''} ${order?.customer_phone || order?.customerPhone || ''}`.toLowerCase();
                    return (
                        (!status || status === 'all' || orderStatus === status) &&
                        (!paymentStatus || paymentStatus === 'all' || payment === paymentStatus) &&
                        (!searchTerm || haystack.includes(searchTerm))
                    );
                })
                .sort((a, b) => (parseDateValue(b?.created_at || b?.createdAt)?.getTime() || 0) - (parseDateValue(a?.created_at || a?.createdAt)?.getTime() || 0));
            const start = (pageNumber - 1) * pageSize;

            return {
                success: true,
                count: filtered.slice(start, start + pageSize).length,
                total: filtered.length,
                totalPages: Math.ceil(filtered.length / pageSize) || 1,
                currentPage: pageNumber,
                data: filtered.slice(start, start + pageSize).map((order) => ({
                    ...order,
                    items: parseItems(order.items)
                }))
            };
        });

        res.json(payload);
    } catch (error) {
        console.error('[Orders] Admin get orders error:', error);
        res.status(500).json({
            success: false,
            message: 'Failed to get orders'
        });
    }
});

/**
 * PUT /api/orders/:orderId/status
 * Update order status (admin)
 */
router.put('/:orderId(ORD[a-zA-Z0-9_-]+)/status', authenticateAdmin, [
    body('orderStatus').isIn(['pending', 'processing', 'shipped', 'delivered', 'cancelled']).withMessage('Invalid order status')
], validateRequest, async (req, res) => {
    try {
        const payload = await withOrderFallback(async () => {
            const { orderId } = req.params;
            const { orderStatus, paymentStatus } = req.body;

            const [existing] = await db.execute('SELECT id FROM orders WHERE order_id = ?', [orderId]);
            if (existing.length === 0) {
                return {
                    status: 404,
                    body: {
                        success: false,
                        message: 'Order not found'
                    }
                };
            }

            const updates = [];
            const params = [];

            if (orderStatus) {
                updates.push('order_status = ?');
                params.push(orderStatus);
            }

            if (paymentStatus) {
                updates.push('payment_status = ?');
                params.push(paymentStatus);
            }

            if (updates.length === 0) {
                return {
                    status: 400,
                    body: {
                        success: false,
                        message: 'No fields to update'
                    }
                };
            }

            await db.execute(`UPDATE orders SET ${updates.join(', ')} WHERE order_id = ?`, [...params, orderId]);
            await runShadowWrite('order status', () => upsertJsonOrderShadow({
                order_id: orderId,
                ...(orderStatus ? { order_status: orderStatus } : {}),
                ...(paymentStatus ? { payment_status: paymentStatus } : {}),
                updated_at: new Date().toISOString()
            }));
            return {
                status: 200,
                body: {
                    success: true,
                    message: 'Order status updated successfully'
                }
            };
        }, async () => {
            const { orderStatus, paymentStatus } = req.body;
            const order = jsonOrdersDB.findOneWhere((entry) => String(entry?.order_id || entry?.orderId || '') === String(req.params.orderId));

            if (!order) {
                return {
                    status: 404,
                    body: {
                        success: false,
                        message: 'Order not found'
                    }
                };
            }

            const updates = {};
            if (orderStatus) updates.order_status = orderStatus;
            if (paymentStatus) updates.payment_status = paymentStatus;

            if (!Object.keys(updates).length) {
                return {
                    status: 400,
                    body: {
                        success: false,
                        message: 'No fields to update'
                    }
                };
            }

            await jsonOrdersDB.update(order.id, updates);
            return {
                status: 200,
                body: {
                    success: true,
                    message: 'Order status updated successfully'
                }
            };
        });

        res.status(payload.status).json(payload.body);
    } catch (error) {
        console.error('[Orders] Update status error:', error);
        res.status(500).json({
            success: false,
            message: 'Failed to update order status'
        });
    }
});

/**
 * GET /api/orders/stats
 * Get order statistics
 */
router.get('/stats', authenticateAdmin, async (req, res) => {
    try {
        const payload = await withOrderFallback(async () => {
            const [stats] = await db.execute(`
                SELECT
                    COUNT(*) as total_orders,
                    SUM(CASE WHEN order_status = 'pending' THEN 1 ELSE 0 END) as pending,
                    SUM(CASE WHEN order_status = 'processing' THEN 1 ELSE 0 END) as processing,
                    SUM(CASE WHEN order_status = 'shipped' THEN 1 ELSE 0 END) as shipped,
                    SUM(CASE WHEN order_status = 'delivered' THEN 1 ELSE 0 END) as delivered,
                    SUM(CASE WHEN order_status = 'cancelled' THEN 1 ELSE 0 END) as cancelled,
                    SUM(CASE WHEN payment_status = 'paid' THEN total_amount ELSE 0 END) as total_revenue,
                    SUM(CASE WHEN created_at >= DATE_SUB(NOW(), INTERVAL 1 DAY) THEN total_amount ELSE 0 END) as today_revenue,
                    SUM(CASE WHEN created_at >= DATE_SUB(NOW(), INTERVAL 1 DAY) THEN 1 ELSE 0 END) as today_orders
                FROM orders
            `);

            return {
                success: true,
                data: stats[0]
            };
        }, async () => {
            const last24Hours = Date.now() - (24 * 60 * 60 * 1000);
            const data = (await jsonOrdersDB.findAll()).reduce((acc, order) => {
                const orderStatus = String(order?.order_status || order?.status || 'pending');
                const paymentStatus = String(order?.payment_status || order?.paymentStatus || 'pending');
                const totalAmount = Number(order?.total_amount ?? order?.total ?? 0);
                const createdAt = parseDateValue(order?.created_at || order?.createdAt);

                acc.total_orders += 1;
                if (orderStatus === 'pending') acc.pending += 1;
                if (orderStatus === 'processing') acc.processing += 1;
                if (orderStatus === 'shipped') acc.shipped += 1;
                if (orderStatus === 'delivered') acc.delivered += 1;
                if (orderStatus === 'cancelled') acc.cancelled += 1;
                if (paymentStatus === 'paid') acc.total_revenue += totalAmount;

                if (createdAt && createdAt.getTime() >= last24Hours) {
                    acc.today_orders += 1;
                    acc.today_revenue += totalAmount;
                }

                return acc;
            }, {
                total_orders: 0,
                pending: 0,
                processing: 0,
                shipped: 0,
                delivered: 0,
                cancelled: 0,
                total_revenue: 0,
                today_revenue: 0,
                today_orders: 0
            });

            return {
                success: true,
                data
            };
        });

        res.json(payload);
    } catch (error) {
        console.error('[Orders] Get stats error:', error);
        res.status(500).json({
            success: false,
            message: 'Failed to get order stats'
        });
    }
});

module.exports = router;

