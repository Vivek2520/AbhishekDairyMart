/**
 * Product Routes
 * Public and admin product management
 * 
 * @module routes/productRoutes
 */

const express = require('express');
const { body, validationResult } = require('express-validator');
const db = require('../config/db');
const { authenticateAdmin } = require('../middleware/auth');
const jsonDataService = require('../services/jsonDataService');
const { ensureDatabaseAvailability, isDbUnavailable } = require('../utils/dbAvailability');

const router = express.Router();
const jsonProductsDB = jsonDataService.products;
const jsonCategoriesDB = jsonDataService.categories;
const jsonInventoryLogsDB = jsonDataService.inventoryLogs;
let jsonCatalogReadyPromise = null;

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

const formatPublicProduct = (product) => {
    const stockCount = Number(product?.stock || 0);
    const categoryName = String(product?.category_name || '').trim();

    return {
        ...product,
        productId: product?.product_id || null,
        category: categoryName.toLowerCase(),
        category_name: categoryName,
        stock_count: stockCount,
        stock: stockCount > 10 ? 'In Stock' : stockCount > 0 ? 'Low Stock' : 'Out of Stock'
    };
};

const buildStockLabel = (value) => {
    if (typeof value === 'string' && value.trim()) {
        return value;
    }

    const stockCount = Number(value || 0);
    return stockCount > 10 ? 'In Stock' : stockCount > 0 ? 'Low Stock' : 'Out of Stock';
};

async function ensureJsonCatalogReady() {
    if (!jsonCatalogReadyPromise) {
        jsonCatalogReadyPromise = Promise.all([
            jsonProductsDB.init(),
            jsonCategoriesDB.init(),
            jsonInventoryLogsDB.init()
        ]).catch((error) => {
            jsonCatalogReadyPromise = null;
            throw error;
        });
    }

    await jsonCatalogReadyPromise;
}

async function runShadowWrite(label, writer) {
    try {
        return await writer();
    } catch (error) {
        console.warn(`[Products] Shadow sync skipped for ${label}: ${error.message}`);
        return null;
    }
}

async function upsertJsonProductShadow(productRecord = {}) {
    await ensureJsonCatalogReady();

    const desiredId = Number(productRecord?.id);
    const productKey = String(productRecord?.product_id || productRecord?.productId || '').trim();
    const existing = jsonProductsDB.findOneWhere((entry) => {
        const matchesId = Number.isInteger(desiredId) && desiredId > 0 && Number(entry?.id) === desiredId;
        const matchesProductId = productKey && String(entry?.productId || entry?.product_id || '').trim() === productKey;
        return matchesId || matchesProductId;
    });

    const nextRecord = {
        ...(existing || {}),
        ...productRecord,
        ...(Number.isInteger(desiredId) && desiredId > 0 ? { id: desiredId } : {}),
        ...(productKey ? { productId: productKey, product_id: productKey } : {}),
        created_at: productRecord.created_at || productRecord.createdAt || existing?.created_at || existing?.createdAt || new Date().toISOString(),
        updated_at: productRecord.updated_at || productRecord.updatedAt || new Date().toISOString()
    };

    if (existing) {
        return jsonProductsDB.update(existing.id, nextRecord);
    }

    const created = await jsonProductsDB.create(nextRecord);
    const needsIdentityFix = (
        (Number.isInteger(desiredId) && desiredId > 0 && Number(created?.id) !== desiredId) ||
        created?.created_at !== nextRecord.created_at ||
        created?.updated_at !== nextRecord.updated_at
    );

    if (!needsIdentityFix) {
        return created;
    }

    return jsonProductsDB.update(created.id, nextRecord);
}

async function removeJsonProductShadow(productIdentifier) {
    const existing = await findStoredJsonProduct(productIdentifier);
    if (!existing) {
        return false;
    }

    await jsonProductsDB.delete(existing.id);
    return true;
}

async function withProductFallback(primaryAction, fallbackAction) {
    if (!(await ensureDatabaseAvailability(db))) {
        return fallbackAction();
    }

    try {
        return await primaryAction();
    } catch (error) {
        if (!isDbUnavailable(error)) {
            throw error;
        }

        return fallbackAction();
    }
}

async function findStoredJsonProduct(productId) {
    await ensureJsonCatalogReady();
    const normalizedId = String(productId || '').trim();
    return jsonProductsDB.findOneWhere((product) =>
        String(product?.id ?? '') === normalizedId
        || String(product?.productId ?? product?.product_id ?? '') === normalizedId
    );
}

function getStoredJsonProductStock(product) {
    if (!product) return 0;

    if (typeof product.stock === 'number') {
        return Number(product.stock);
    }

    const numericStock = Number(product.stock);
    if (Number.isFinite(numericStock)) {
        return numericStock;
    }

    const stockLabel = buildStockLabel(product.stock);
    if (stockLabel === 'In Stock') return 999;
    if (stockLabel === 'Low Stock') return 5;
    return 0;
}

function normalizeAdminCatalogResponse(result) {
    return {
        success: true,
        count: result.data.length,
        total: result.total,
        totalPages: Math.ceil(result.total / result.pageSize) || 1,
        currentPage: result.pageNumber,
        data: result.data
    };
}

async function getJsonCatalog() {
    await ensureJsonCatalogReady();

    const [products, categories] = await Promise.all([
        jsonProductsDB.findAll(),
        jsonCategoriesDB.findAll()
    ]);

    const categoryMap = new Map(
        categories.map((category) => [String(category?.id || ''), String(category?.name || '')])
    );

    return products.map((product) => {
        const categoryName = String(
            product?.category_name ||
            categoryMap.get(String(product?.category_id || product?.categoryId || '')) ||
            product?.category ||
            ''
        ).trim();

        const stockLabel = buildStockLabel(product?.stock);
        const stockCount = typeof product?.stock === 'number'
            ? Number(product.stock)
            : stockLabel === 'In Stock'
                ? 999
                : stockLabel === 'Low Stock'
                    ? 5
                    : 0;

        return {
            ...product,
            product_id: product?.product_id || product?.productId || null,
            productId: product?.productId || product?.product_id || null,
            category: categoryName.toLowerCase(),
            category_name: categoryName,
            stock_count: stockCount,
            stock: stockLabel,
            status: product?.status || 'active'
        };
    });
}

function filterCatalogProducts(products, { category, search, status, page, limit }) {
    const normalizedCategory = String(category || '').trim().toLowerCase();
    const normalizedSearch = String(search || '').trim().toLowerCase();
    const normalizedStatus = String(status || 'active').trim().toLowerCase();
    const pageSize = Number.parseInt(limit, 10) || 50;
    const pageNumber = Number.parseInt(page, 10) || 1;

    const filtered = products.filter((product) => {
        const productStatus = String(product?.status || 'active').toLowerCase();
        const categoryName = String(product?.category || '').toLowerCase();
        const searchable = `${product?.name || ''} ${product?.description || ''} ${product?.product_id || product?.productId || ''}`.toLowerCase();

        return (
            productStatus === normalizedStatus &&
            (!normalizedCategory || normalizedCategory === 'all' || categoryName === normalizedCategory) &&
            (!normalizedSearch || searchable.includes(normalizedSearch))
        );
    });

    const start = (pageNumber - 1) * pageSize;
    return {
        pageNumber,
        pageSize,
        total: filtered.length,
        data: filtered.slice(start, start + pageSize)
    };
}

// ============================================
// PUBLIC ROUTES
// ============================================

/**
 * GET /api/products
 * Get all products with filters
 */
router.get('/', async (req, res) => {
    try {
        const { category, search, status = 'active', page = 1, limit = 50 } = req.query;
        const pageSize = Number.parseInt(limit, 10) || 50;
        const pageNumber = Number.parseInt(page, 10) || 1;
        
        let query = `
            SELECT p.*, c.name as category_name 
            FROM products p 
            LEFT JOIN categories c ON p.category_id = c.id 
            WHERE p.status = ?
        `;
        const params = [status];
        
        if (category && category !== 'all') {
            query += ' AND LOWER(c.name) = LOWER(?)';
            params.push(category);
        }
        
        if (search) {
            query += ' AND (p.name LIKE ? OR p.description LIKE ? OR p.product_id LIKE ?)';
            const searchTerm = `%${search}%`;
            params.push(searchTerm, searchTerm, searchTerm);
        }
        
        // Get total count using a dedicated query (avoid brittle regex replacement).
        let countQuery = `
            SELECT COUNT(*) as total
            FROM products p
            LEFT JOIN categories c ON p.category_id = c.id
            WHERE p.status = ?
        `;
        if (category && category !== 'all') {
            countQuery += ' AND LOWER(c.name) = LOWER(?)';
        }
        if (search) {
            countQuery += ' AND (p.name LIKE ? OR p.description LIKE ? OR p.product_id LIKE ?)';
        }
        const [countResult] = await db.execute(countQuery, params);
        const total = Number(countResult[0]?.total || 0);
        
        // Add pagination
        query += ' ORDER BY p.created_at DESC LIMIT ? OFFSET ?';
        params.push(pageSize, (pageNumber - 1) * pageSize);
        
        const [products] = await db.execute(query, params);
        const publicProducts = products.map(formatPublicProduct);
        
        res.json({
            success: true,
            count: publicProducts.length,
            total,
            totalPages: Math.ceil(total / pageSize),
            currentPage: pageNumber,
            data: publicProducts
        });
        
    } catch (error) {
        if (!isDbUnavailable(error)) {
            console.error('[Products] Get products error:', error);
            return res.status(500).json({
                success: false,
                message: 'Failed to get products'
            });
        }

        try {
            const fallback = filterCatalogProducts(await getJsonCatalog(), req.query || {});

            res.json({
                success: true,
                count: fallback.data.length,
                total: fallback.total,
                totalPages: Math.ceil(fallback.total / fallback.pageSize),
                currentPage: fallback.pageNumber,
                data: fallback.data
            });
        } catch (fallbackError) {
            console.error('[Products] Get products fallback error:', fallbackError);
            res.status(500).json({
                success: false,
                message: 'Failed to get products'
            });
        }
    }
});

/**
 * GET /api/products/stats
 * Get product statistics
 */
router.get('/stats', async (req, res) => {
    try {
        const [stats] = await db.execute(`
            SELECT 
                COUNT(*) as total_products,
                SUM(CASE WHEN stock < 10 AND stock > 0 THEN 1 ELSE 0 END) as low_stock,
                SUM(CASE WHEN stock = 0 THEN 1 ELSE 0 END) as out_of_stock,
                SUM(stock) as total_stock
            FROM products WHERE status = 'active'
        `);
        
        res.json({
            success: true,
            data: stats[0]
        });
        
    } catch (error) {
        if (!isDbUnavailable(error)) {
            console.error('[Products] Get stats error:', error);
            return res.status(500).json({
                success: false,
                message: 'Failed to get stats'
            });
        }

        try {
            const catalog = await getJsonCatalog();
            const activeProducts = catalog.filter((product) => String(product?.status || 'active') === 'active');
            const stats = activeProducts.reduce((acc, product) => {
                const stockCount = Number(product?.stock_count || 0);
                acc.total_products += 1;
                acc.total_stock += stockCount;
                if (stockCount === 0) {
                    acc.out_of_stock += 1;
                } else if (stockCount < 10) {
                    acc.low_stock += 1;
                }
                return acc;
            }, {
                total_products: 0,
                low_stock: 0,
                out_of_stock: 0,
                total_stock: 0
            });

            res.json({
                success: true,
                data: stats
            });
        } catch (fallbackError) {
            console.error('[Products] Get stats fallback error:', fallbackError);
            res.status(500).json({
                success: false,
                message: 'Failed to get stats'
            });
        }
    }
});

/**
 * GET /api/products/:id
 * Get single product
 */
router.get('/:id', async (req, res) => {
    try {
        const productId = req.params.id;
        
        const [products] = await db.execute(`
            SELECT p.*, c.name as category_name 
            FROM products p 
            LEFT JOIN categories c ON p.category_id = c.id 
            WHERE p.id = ? OR p.product_id = ?
        `, [productId, productId]);
        
        if (products.length === 0) {
            return res.status(404).json({
                success: false,
                message: 'Product not found'
            });
        }
        
        res.json({
            success: true,
            data: formatPublicProduct(products[0])
        });
        
    } catch (error) {
        if (!isDbUnavailable(error)) {
            console.error('[Products] Get product error:', error);
            return res.status(500).json({
                success: false,
                message: 'Failed to get product'
            });
        }

        try {
            const productId = String(req.params.id || '').trim();
            const product = (await getJsonCatalog()).find((entry) => {
                return (
                    String(entry?.id || '').trim() === productId ||
                    String(entry?.productId || entry?.product_id || '').trim() === productId
                );
            });

            if (!product) {
                return res.status(404).json({
                    success: false,
                    message: 'Product not found'
                });
            }

            res.json({
                success: true,
                data: product
            });
        } catch (fallbackError) {
            console.error('[Products] Get product fallback error:', fallbackError);
            res.status(500).json({
                success: false,
                message: 'Failed to get product'
            });
        }
    }
});

// ============================================
// ADMIN ROUTES
// ============================================

/**
 * GET /api/products/admin/all
 * Get all products for admin (including inactive)
 */
router.get('/admin/all', authenticateAdmin, async (req, res) => {
    try {
        const payload = await withProductFallback(async () => {
            const { search, category, status, page = 1, limit = 50 } = req.query;

            let query = `
                SELECT p.*, c.name as category_name
                FROM products p
                LEFT JOIN categories c ON p.category_id = c.id
                WHERE 1=1
            `;
            const params = [];

            if (search) {
                query += ' AND (p.name LIKE ? OR p.description LIKE ? OR p.product_id LIKE ?)';
                const searchTerm = `%${search}%`;
                params.push(searchTerm, searchTerm, searchTerm);
            }

            if (category) {
                query += ' AND c.name = ?';
                params.push(category);
            }

            if (status) {
                query += ' AND p.status = ?';
                params.push(status);
            }

            let countQuery = `
                SELECT COUNT(*) as total
                FROM products p
                LEFT JOIN categories c ON p.category_id = c.id
                WHERE 1=1
            `;
            if (search) {
                countQuery += ' AND (p.name LIKE ? OR p.description LIKE ? OR p.product_id LIKE ?)';
            }
            if (category) {
                countQuery += ' AND c.name = ?';
            }
            if (status) {
                countQuery += ' AND p.status = ?';
            }
            const [countRows] = await db.execute(countQuery, params);
            const total = Number(countRows[0]?.total || 0);

            query += ' ORDER BY p.created_at DESC LIMIT ? OFFSET ?';
            params.push(parseInt(limit, 10), (parseInt(page, 10) - 1) * parseInt(limit, 10));

            const [products] = await db.execute(query, params);

            return {
                success: true,
                count: products.length,
                total,
                totalPages: Math.ceil(total / limit),
                currentPage: parseInt(page, 10),
                data: products
            };
        }, async () => {
            const { search, category, status, page = 1, limit = 50 } = req.query;
            const normalizedSearch = String(search || '').trim().toLowerCase();
            const normalizedCategory = String(category || '').trim().toLowerCase();
            const normalizedStatus = String(status || '').trim().toLowerCase();
            const pageSize = parseInt(limit, 10) || 50;
            const pageNumber = parseInt(page, 10) || 1;

            const products = (await getJsonCatalog())
                .filter((product) => {
                    const searchable = `${product?.name || ''} ${product?.description || ''} ${product?.product_id || product?.productId || ''}`.toLowerCase();
                    const categoryName = String(product?.category_name || product?.category || '').trim().toLowerCase();
                    const productStatus = String(product?.status || 'active').trim().toLowerCase();

                    return (
                        (!normalizedSearch || searchable.includes(normalizedSearch)) &&
                        (!normalizedCategory || categoryName === normalizedCategory) &&
                        (!normalizedStatus || productStatus === normalizedStatus)
                    );
                })
                .sort((a, b) => {
                    const aDate = new Date(a?.created_at || a?.createdAt || 0).getTime() || 0;
                    const bDate = new Date(b?.created_at || b?.createdAt || 0).getTime() || 0;
                    return bDate - aDate;
                });

            const start = (pageNumber - 1) * pageSize;
            return normalizeAdminCatalogResponse({
                data: products.slice(start, start + pageSize),
                total: products.length,
                pageSize,
                pageNumber
            });
        });

        res.json(payload);
    } catch (error) {
        console.error('[Products] Admin get products error:', error);
        res.status(500).json({
            success: false,
            message: 'Failed to get products'
        });
    }
});

/**
 * POST /api/products
 * Create new product
 */
router.post('/', authenticateAdmin, [
    body('name').trim().notEmpty().withMessage('Name is required'),
    body('price').isFloat({ min: 0 }).withMessage('Price must be a positive number'),
    body('category_id').optional({ checkFalsy: true }).trim().notEmpty().withMessage('Invalid category')
], validateRequest, async (req, res) => {
    try {
        const payload = await withProductFallback(async () => {
            const { name, description, category_id, price, discount = 0, stock = 0, unit = 'piece', image, status = 'active' } = req.body;
            const productId = 'PRD' + Date.now();
            const createdAt = new Date().toISOString();

            const [result] = await db.execute(
                `INSERT INTO products (product_id, name, description, category_id, price, discount, stock, unit, image, status)
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
                [productId, name, description || '', category_id || null, price, discount, stock, unit, image || '', status]
            );

            await runShadowWrite('product create', () => upsertJsonProductShadow({
                id: result.insertId,
                product_id: productId,
                productId,
                name,
                description: description || '',
                category_id: category_id || null,
                price: Number(price || 0),
                discount: Number(discount || 0),
                stock: Number(stock || 0),
                unit,
                image: image || '',
                status,
                created_at: createdAt,
                updated_at: createdAt
            }));

            return {
                status: 201,
                body: {
                    success: true,
                    message: 'Product created successfully',
                    data: { id: result.insertId, product_id: productId }
                }
            };
        }, async () => {
            const { name, description, category_id, price, discount = 0, stock = 0, unit = 'piece', image, status = 'active' } = req.body;
            const productId = 'PRD' + Date.now();

            const created = await jsonProductsDB.create({
                productId,
                product_id: productId,
                name,
                description: description || '',
                category_id: category_id || null,
                price: Number(price || 0),
                discount: Number(discount || 0),
                stock: Number(stock || 0),
                unit,
                image: image || '',
                status
            });

            return {
                status: 201,
                body: {
                    success: true,
                    message: 'Product created successfully',
                    data: { id: created.id, product_id: productId }
                }
            };
        });

        res.status(payload.status).json(payload.body);
    } catch (error) {
        console.error('[Products] Create product error:', error);
        res.status(500).json({
            success: false,
            message: 'Failed to create product'
        });
    }
});

/**
 * PUT /api/products/:id
 * Update product
 */
router.put('/:id', authenticateAdmin, [
    body('name').optional().trim().notEmpty().withMessage('Name cannot be empty'),
    body('price').optional().isFloat({ min: 0 }).withMessage('Price must be positive'),
    body('status').optional().isIn(['active', 'inactive']).withMessage('Invalid status')
], validateRequest, async (req, res) => {
    try {
        const payload = await withProductFallback(async () => {
            const productId = req.params.id;
            const { name, description, category_id, price, discount, stock, unit, image, status } = req.body;

            const [existing] = await db.execute('SELECT id, product_id FROM products WHERE id = ? OR product_id = ?', [productId, productId]);
            if (existing.length === 0) {
                return {
                    status: 404,
                    body: {
                        success: false,
                        message: 'Product not found'
                    }
                };
            }

            await db.execute(
                `UPDATE products SET
                    name = COALESCE(?, name),
                    description = COALESCE(?, description),
                    category_id = COALESCE(?, category_id),
                    price = COALESCE(?, price),
                    discount = COALESCE(?, discount),
                    stock = COALESCE(?, stock),
                    unit = COALESCE(?, unit),
                    image = COALESCE(?, image),
                    status = COALESCE(?, status)
                WHERE id = ? OR product_id = ?`,
                [name || null, description || null, category_id || null, price || null, discount || null, stock || null, unit || null, image || null, status || null, productId, productId]
            );

            await runShadowWrite('product update', () => upsertJsonProductShadow({
                id: existing[0].id,
                product_id: existing[0].product_id || productId,
                ...(name !== undefined ? { name } : {}),
                ...(description !== undefined ? { description: description || '' } : {}),
                ...(category_id !== undefined ? { category_id: category_id || null } : {}),
                ...(price !== undefined ? { price: Number(price || 0) } : {}),
                ...(discount !== undefined ? { discount: Number(discount || 0) } : {}),
                ...(stock !== undefined ? { stock: Number(stock || 0) } : {}),
                ...(unit !== undefined ? { unit } : {}),
                ...(image !== undefined ? { image: image || '' } : {}),
                ...(status !== undefined ? { status } : {}),
                updated_at: new Date().toISOString()
            }));

            return {
                status: 200,
                body: {
                    success: true,
                    message: 'Product updated successfully'
                }
            };
        }, async () => {
            const productId = req.params.id;
            const { name, description, category_id, price, discount, stock, unit, image, status } = req.body;
            const existing = await findStoredJsonProduct(productId);

            if (!existing) {
                return {
                    status: 404,
                    body: {
                        success: false,
                        message: 'Product not found'
                    }
                };
            }

            await jsonProductsDB.update(existing.id, {
                ...(name !== undefined ? { name } : {}),
                ...(description !== undefined ? { description } : {}),
                ...(category_id !== undefined ? { category_id: category_id || null } : {}),
                ...(price !== undefined ? { price: Number(price || 0) } : {}),
                ...(discount !== undefined ? { discount: Number(discount || 0) } : {}),
                ...(stock !== undefined ? { stock: Number(stock || 0) } : {}),
                ...(unit !== undefined ? { unit } : {}),
                ...(image !== undefined ? { image: image || '' } : {}),
                ...(status !== undefined ? { status } : {})
            });

            return {
                status: 200,
                body: {
                    success: true,
                    message: 'Product updated successfully'
                }
            };
        });

        res.status(payload.status).json(payload.body);
    } catch (error) {
        console.error('[Products] Update product error:', error);
        res.status(500).json({
            success: false,
            message: 'Failed to update product'
        });
    }
});

/**
 * DELETE /api/products/:id
 * Delete product
 */
router.delete('/:id', authenticateAdmin, async (req, res) => {
    try {
        const payload = await withProductFallback(async () => {
            const productId = req.params.id;
            const [existing] = await db.execute('SELECT id, product_id FROM products WHERE id = ? OR product_id = ?', [productId, productId]);

            if (existing.length === 0) {
                return {
                    status: 404,
                    body: {
                        success: false,
                        message: 'Product not found'
                    }
                };
            }

            await db.execute('DELETE FROM products WHERE id = ? OR product_id = ?', [productId, productId]);
            await runShadowWrite('product delete', () => removeJsonProductShadow(existing[0].product_id || productId));
            return {
                status: 200,
                body: {
                    success: true,
                    message: 'Product deleted successfully'
                }
            };
        }, async () => {
            const existing = await findStoredJsonProduct(req.params.id);
            if (!existing) {
                return {
                    status: 404,
                    body: {
                        success: false,
                        message: 'Product not found'
                    }
                };
            }

            await jsonProductsDB.delete(existing.id);
            return {
                status: 200,
                body: {
                    success: true,
                    message: 'Product deleted successfully'
                }
            };
        });

        res.status(payload.status).json(payload.body);
    } catch (error) {
        console.error('[Products] Delete product error:', error);
        res.status(500).json({
            success: false,
            message: 'Failed to delete product'
        });
    }
});

/**
 * PUT /api/products/:id/stock
 * Update product stock
 */
router.put('/:id/stock', authenticateAdmin, [
    body('adjustment').isInt().withMessage('Adjustment must be an integer'),
    body('reason').trim().notEmpty().withMessage('Reason is required')
], validateRequest, async (req, res) => {
    try {
        const payload = await withProductFallback(async () => {
            const productId = req.params.id;
            const { adjustment, reason } = req.body;

            const [products] = await db.execute('SELECT id, product_id, stock FROM products WHERE id = ? OR product_id = ?', [productId, productId]);
            if (products.length === 0) {
                return {
                    status: 404,
                    body: {
                        success: false,
                        message: 'Product not found'
                    }
                };
            }

            const previousStock = products[0].stock;
            const newStock = Math.max(0, previousStock + Number(adjustment));

            await db.execute('UPDATE products SET stock = ? WHERE id = ? OR product_id = ?', [newStock, productId, productId]);
            await db.execute(
                `INSERT INTO inventory_logs (product_id, adjustment, previous_stock, new_stock, reason, admin_id)
                 VALUES (?, ?, ?, ?, ?, ?)`,
                [products[0].id, adjustment, previousStock, newStock, reason, req.admin.id]
            );

            await runShadowWrite('product stock', () => upsertJsonProductShadow({
                id: products[0].id,
                product_id: products[0].product_id || productId,
                stock: newStock,
                updated_at: new Date().toISOString()
            }));

            return {
                status: 200,
                body: {
                    success: true,
                    message: 'Stock updated successfully',
                    data: { previous_stock: previousStock, new_stock: newStock, adjustment: Number(adjustment) }
                }
            };
        }, async () => {
            const { adjustment, reason } = req.body;
            const product = await findStoredJsonProduct(req.params.id);

            if (!product) {
                return {
                    status: 404,
                    body: {
                        success: false,
                        message: 'Product not found'
                    }
                };
            }

            const previousStock = getStoredJsonProductStock(product);
            const newStock = Math.max(0, previousStock + Number(adjustment));

            await jsonProductsDB.update(product.id, { stock: newStock });
            await jsonInventoryLogsDB.create({
                product_id: product.id,
                product_ref: product.productId || product.product_id || null,
                adjustment: Number(adjustment),
                previous_stock: previousStock,
                new_stock: newStock,
                reason,
                admin_id: req.admin?.id || null
            });

            return {
                status: 200,
                body: {
                    success: true,
                    message: 'Stock updated successfully',
                    data: { previous_stock: previousStock, new_stock: newStock, adjustment: Number(adjustment) }
                }
            };
        });

        res.status(payload.status).json(payload.body);
    } catch (error) {
        console.error('[Products] Update stock error:', error);
        res.status(500).json({
            success: false,
            message: 'Failed to update stock'
        });
    }
});

module.exports = router;

