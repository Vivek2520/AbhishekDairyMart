/**
 * Products Seed Loader - Imports database/seeds/products.json to MySQL
 * Idempotent: Skips existing products by productId
 * Auto-creates categories
 */

const fs = require('fs').promises;
const path = require('path');
const db = require('../config/db');

const SEED_FILE = path.join(__dirname, '../../../database/seeds/products.json');

function normalizeCategoryName(name) {
    const rawName = String(name || '').trim();
    if (!rawName) return '';

    return rawName
        .split(/[\s-]+/)
        .filter(Boolean)
        .map((part) => part.charAt(0).toUpperCase() + part.slice(1).toLowerCase())
        .join(' ');
}

function inferStockQuantity(stockLabel) {
    const normalized = String(stockLabel || '').toLowerCase();
    if (normalized.includes('out')) return 0;
    if (normalized.includes('low')) return 5;
    return 100;
}

/**
 * Load and parse seed data
 */
async function loadSeedData() {
    try {
        const rawData = await fs.readFile(SEED_FILE, 'utf8');
        const products = JSON.parse(rawData);
        console.log(`[SEED] Loaded ${products.length} products from ${SEED_FILE}`);
        return products;
    } catch (error) {
        console.error('[SEED] Error loading products.json:', error.message);
        return [];
    }
}

/**
 * Get or create category by name
 */
async function getOrCreateCategory(name) {
    const categoryName = normalizeCategoryName(name);
    let [categories] = await db.execute(
        'SELECT id FROM categories WHERE LOWER(name) = LOWER(?) AND is_active = TRUE',
        [categoryName]
    );
    
    if (categories.length > 0) {
        return categories[0].id;
    }

    // Create category
    let [result] = await db.execute(
        'INSERT INTO categories (name, description, is_active) VALUES (?, ?, TRUE)',
        [categoryName, `${categoryName} products`]
    );
    
    console.log(`[SEED] Created category "${categoryName}" (ID: ${result.insertId})`);
    return result.insertId;
}

/**
 * Bulk seed products (idempotent)
 */
async function seedProducts() {
    console.log('[SEED] Starting products seeding...');
    
    const products = await loadSeedData();
    if (products.length === 0) {
        console.log('[SEED] No products to seed');
        return 0;
    }

    let inserted = 0;
    const skipped = [];
    const errors = [];

    // First get/create categories
    const categoryMap = {};
    const uniqueCategories = [...new Set(products.map(p => p.category))];
    
    for (const catName of uniqueCategories) {
        if (catName && !categoryMap[catName]) {
            categoryMap[catName] = await getOrCreateCategory(catName);
        }
    }

    // Process products
    for (const product of products) {
        try {
            // Skip if productId already exists
            let [existing] = await db.execute(
                'SELECT id FROM products WHERE product_id = ?',
                [product.productId]
            );

            if (existing.length > 0) {
                skipped.push(product.productId);
                continue;
            }

            // Insert new product
            const category_id = categoryMap[product.category] || null;
            const [result] = await db.execute(
                `INSERT INTO products (
                    product_id, name, description, category_id, price, 
                    discount, stock, unit, image, status
                ) VALUES (?, ?, ?, ?, ?, 0, ?, 'piece', ?, 'active')`,
                [
                    product.productId,
                    product.name,
                    product.description || '',
                    category_id,
                    parseFloat(product.price) || 0,
                    inferStockQuantity(product.stock),
                    product.image || ''
                ]
            );

            inserted++;
        } catch (error) {
            errors.push({ product: product.name, error: error.message });
        }
    }

    console.log(`[SEED] ✅ Complete: ${inserted} inserted, ${skipped.length} skipped, ${errors.length} errors`);
    
    if (errors.length > 0) {
        console.error('[SEED] Errors:', errors.slice(0, 5));
    }
    
    return inserted;
}

/**
 * Check current products count
 */
async function getProductsCount() {
    const [result] = await db.execute('SELECT COUNT(*) as count FROM products WHERE status = "active"');
    return result[0].count;
}

module.exports = {
    seedProducts,
    getProductsCount,
    loadSeedData
};

