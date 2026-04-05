/**
 * Database Initialization Script
 * Automatically creates all required tables if they don't exist
 * 
 * @module config/initDb
 */

const fs = require('fs').promises;
const path = require('path');
const db = require('./db');
const { seedProducts, getProductsCount } = require('../utils/loadSeedData');

const ADMIN_SEED_PATH = path.resolve(__dirname, '../../../database/seeds/admins.json');
const BCRYPT_HASH_PATTERN = /^\$2[aby]\$\d{2}\$[./A-Za-z0-9]{53}$/;

function isProductionEnvironment() {
    return String(process.env.NODE_ENV || '').trim().toLowerCase() === 'production';
}

function buildUsernameFromEmail(email) {
    return String(email || '')
        .toLowerCase()
        .trim()
        .split('@')[0]
        .replace(/[^a-z0-9._-]/g, '')
        .slice(0, 100) || null;
}

async function loadSeedAdmin() {
    try {
        const bcrypt = require('bcryptjs');
        const raw = await fs.readFile(ADMIN_SEED_PATH, 'utf8');
        const admins = JSON.parse(raw);
        const seedAdmin = Array.isArray(admins)
            ? admins.find((admin) => admin && admin.email && admin.password)
            : null;

        if (!seedAdmin) {
            return null;
        }

        const password = String(seedAdmin.password || '');

        return {
            name: String(seedAdmin.name || 'Admin').trim() || 'Admin',
            username: buildUsernameFromEmail(seedAdmin.email),
            email: String(seedAdmin.email || '').toLowerCase().trim(),
            phone: seedAdmin.phone ? String(seedAdmin.phone).trim() : null,
            password: BCRYPT_HASH_PATTERN.test(password)
                ? password
                : await bcrypt.hash(password, 12),
            lastLogin: seedAdmin.lastLogin ? new Date(seedAdmin.lastLogin) : null
        };
    } catch (error) {
        console.warn(`[DB] Admin seed unavailable: ${error.message}`);
        return null;
    }
}

async function ensureConfiguredAdmin(bcrypt) {
    const adminEmail = String(process.env.ADMIN_EMAIL || '').trim().toLowerCase();
    const adminPassword = String(process.env.ADMIN_DEFAULT_PASSWORD || '').trim();

    if (!adminEmail || !adminPassword) {
        return false;
    }

    const [rows] = await db.execute(
        `SELECT id, username, password, role, is_email_verified, is_active
         FROM users
         WHERE email = ?
         LIMIT 1`,
        [adminEmail]
    );

    if (rows.length === 0) {
        const defaultPasswordHash = await bcrypt.hash(adminPassword, 12);
        await db.execute(
            `INSERT INTO users (name, username, email, phone, password, role, is_email_verified, is_active)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
            [
                'Admin',
                buildUsernameFromEmail(adminEmail),
                adminEmail,
                '9876543210',
                defaultPasswordHash,
                'admin',
                true,
                true
            ]
        );
        console.log('[DB] ✓ Configured admin created from environment');
        return true;
    }

    const existingAdmin = rows[0];
    const needsUsername = !String(existingAdmin.username || '').trim();
    const needsRole = String(existingAdmin.role || '').trim().toLowerCase() !== 'admin';
    const needsVerification = Number(existingAdmin.is_email_verified) !== 1;
    const needsActivation = Number(existingAdmin.is_active) !== 1;

    let shouldSyncPassword = false;
    try {
        shouldSyncPassword = !await bcrypt.compare(adminPassword, String(existingAdmin.password || ''));
    } catch (_) {
        shouldSyncPassword = true;
    }

    // In development we keep the configured admin credential deterministic so local
    // verification and first-run admin access do not drift away from backend/.env.
    const shouldUpdatePassword = !isProductionEnvironment() && shouldSyncPassword;

    if (!needsUsername && !needsRole && !needsVerification && !needsActivation && !shouldUpdatePassword) {
        console.log('[DB] ✓ Configured admin already available');
        return true;
    }

    const nextPassword = shouldUpdatePassword
        ? await bcrypt.hash(adminPassword, 12)
        : existingAdmin.password;

    await db.execute(
        `UPDATE users
         SET username = ?,
             password = ?,
             role = ?,
             is_email_verified = ?,
             is_active = ?
         WHERE id = ?`,
        [
            needsUsername ? buildUsernameFromEmail(adminEmail) : existingAdmin.username,
            nextPassword,
            needsRole ? 'admin' : existingAdmin.role,
            needsVerification ? true : existingAdmin.is_email_verified,
            needsActivation ? true : existingAdmin.is_active,
            existingAdmin.id
        ]
    );

    if (shouldUpdatePassword) {
        console.log('[DB] ✓ Configured admin password synced for development');
    } else {
        console.log('[DB] ✓ Configured admin metadata synced');
    }

    return true;
}

/**
 * Initialize all database tables
 */
const initializeDatabase = async () => {
    console.log('[DB] Starting database initialization...');
    
    try {
        // Create users table
        await db.execute(`
            CREATE TABLE IF NOT EXISTS users (
                id INT AUTO_INCREMENT PRIMARY KEY,
                name VARCHAR(100) NOT NULL,
                username VARCHAR(100),
                email VARCHAR(150) NOT NULL UNIQUE,
                phone VARCHAR(20),
                password VARCHAR(255) NOT NULL,
                password_reset_token VARCHAR(64) NULL,
                password_reset_expires_at DATETIME NULL,
                role ENUM('user', 'admin') DEFAULT 'user',
                is_email_verified BOOLEAN DEFAULT FALSE,
                is_active BOOLEAN DEFAULT TRUE,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                last_login TIMESTAMP NULL,
                INDEX idx_email (email),
                INDEX idx_username (username),
                INDEX idx_role (role)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
        `);
        console.log('[DB] ✓ Users table ready');

        // Backward-compatible migrations for older users table variants.
        // Some historical schemas did not include these columns, which breaks signup/login writes.
        const ensureUsersColumn = async (columnName, definitionSql) => {
            try {
                const [rows] = await db.execute(
                    `SELECT COLUMN_NAME
                     FROM INFORMATION_SCHEMA.COLUMNS
                     WHERE TABLE_SCHEMA = DATABASE()
                       AND TABLE_NAME = 'users'
                       AND COLUMN_NAME = ?`,
                    [columnName]
                );
                if (rows.length === 0) {
                    console.log(`[DB] Adding missing users.${columnName} column...`);
                    await db.execute(`ALTER TABLE \`users\` ADD COLUMN ${definitionSql}`);
                    console.log(`[DB] ✓ Added missing users.${columnName} column`);
                    
                    // Verify addition
                    const [verifyRows] = await db.execute(
                        `SELECT COLUMN_NAME
                         FROM INFORMATION_SCHEMA.COLUMNS
                         WHERE TABLE_SCHEMA = DATABASE()
                           AND TABLE_NAME = 'users'
                           AND COLUMN_NAME = ?`,
                        [columnName]
                    );
                    if (verifyRows.length > 0) {
                        console.log(`[DB] ✓ Verified: users.${columnName} column exists`);
                    }
                } else {
                    console.log(`[DB] ✓ users.${columnName} column already exists`);
                }
            } catch (error) {
                console.error(`[DB] ❌ Failed to ensure users.${columnName}:`, error.message);
                console.error(`[DB] SQL attempted: ALTER TABLE \`users\` ADD COLUMN ${definitionSql}`);
                // Continue with other columns - don't fail entire init
            }
        };

        await ensureUsersColumn('username', '`username` VARCHAR(100) NULL AFTER `name`');
        await ensureUsersColumn('password_reset_token', '`password_reset_token` VARCHAR(64) NULL AFTER `password`');
        await ensureUsersColumn('password_reset_expires_at', '`password_reset_expires_at` DATETIME NULL AFTER `password_reset_token`');
        await ensureUsersColumn('role', '`role` ENUM(\'user\', \'admin\') DEFAULT \'user\' AFTER `password`');
        await ensureUsersColumn('is_email_verified', '`is_email_verified` BOOLEAN DEFAULT FALSE AFTER `role`');
        await ensureUsersColumn('is_active', '`is_active` BOOLEAN DEFAULT TRUE AFTER `is_email_verified`');
        await ensureUsersColumn('last_login', '`last_login` TIMESTAMP NULL AFTER `updated_at`');

        // Backfill username for existing rows so username login works consistently.
        await db.execute(`
            UPDATE users
            SET username = LOWER(SUBSTRING_INDEX(email, '@', 1))
            WHERE (username IS NULL OR username = '')
              AND email IS NOT NULL
              AND email <> ''
        `);

        // Create categories table
        await db.execute(`
            CREATE TABLE IF NOT EXISTS categories (
                id INT AUTO_INCREMENT PRIMARY KEY,
                name VARCHAR(100) NOT NULL,
                description TEXT,
                image VARCHAR(255),
                parent_id INT NULL,
                is_active BOOLEAN DEFAULT TRUE,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                FOREIGN KEY (parent_id) REFERENCES categories(id) ON DELETE SET NULL,
                INDEX idx_parent (parent_id),
                INDEX idx_active (is_active)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
        `);
        console.log('[DB] ✓ Categories table ready');

        // Create products table
        await db.execute(`
            CREATE TABLE IF NOT EXISTS products (
                id INT AUTO_INCREMENT PRIMARY KEY,
                product_id VARCHAR(50) UNIQUE,
                name VARCHAR(200) NOT NULL,
                description TEXT,
                category_id INT,
                price DECIMAL(10, 2) NOT NULL DEFAULT 0,
                discount DECIMAL(5, 2) DEFAULT 0,
                stock INT DEFAULT 0,
                unit VARCHAR(20) DEFAULT 'piece',
                image VARCHAR(255),
                status ENUM('active', 'inactive') DEFAULT 'active',
                stock_sold INT DEFAULT 0,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                FOREIGN KEY (category_id) REFERENCES categories(id) ON DELETE SET NULL,
                INDEX idx_category (category_id),
                INDEX idx_status (status),
                INDEX idx_name (name)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
        `);
        console.log('[DB] ✓ Products table ready');

        // Create orders table
        await db.execute(`
            CREATE TABLE IF NOT EXISTS orders (
                id INT AUTO_INCREMENT PRIMARY KEY,
                order_id VARCHAR(50) UNIQUE NOT NULL,
                user_id INT,
                customer_name VARCHAR(100) NOT NULL,
                customer_phone VARCHAR(20) NOT NULL,
                customer_email VARCHAR(150),
                delivery_address TEXT,
                items JSON NOT NULL,
                total_amount DECIMAL(10, 2) NOT NULL DEFAULT 0,
                discount_amount DECIMAL(10, 2) DEFAULT 0,
                tax_amount DECIMAL(10, 2) DEFAULT 0,
                shipping_charge DECIMAL(10, 2) DEFAULT 0,
                payment_method ENUM('cash', 'card', 'upi', 'online') DEFAULT 'cash',
                payment_status ENUM('pending', 'paid', 'failed', 'refunded') DEFAULT 'pending',
                order_status ENUM('pending', 'processing', 'shipped', 'delivered', 'cancelled') DEFAULT 'pending',
                notes TEXT,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE SET NULL,
                INDEX idx_order_id (order_id),
                INDEX idx_user (user_id),
                INDEX idx_status (order_status),
                INDEX idx_payment (payment_status),
                INDEX idx_created (created_at)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
        `);
        console.log('[DB] ✓ Orders table ready');

        const ensureOrdersColumn = async (columnName, definitionSql) => {
            try {
                const [rows] = await db.execute(`
                    SELECT COUNT(*) as count
                    FROM INFORMATION_SCHEMA.COLUMNS
                    WHERE TABLE_SCHEMA = DATABASE()
                      AND TABLE_NAME = 'orders'
                      AND COLUMN_NAME = ?
                `, [columnName]);

                if (rows[0].count === 0) {
                    await db.execute(`ALTER TABLE orders ADD COLUMN ${definitionSql}`);
                    console.log(`[DB] ✓ orders.${columnName} column added`);
                } else {
                    console.log(`[DB] ✓ orders.${columnName} column already exists`);
                }
            } catch (error) {
                console.error(`[DB] Failed to ensure orders.${columnName}:`, error.message);
                console.error(`[DB] SQL attempted: ALTER TABLE \`orders\` ADD COLUMN ${definitionSql}`);
            }
        };

        await ensureOrdersColumn('discount_amount', '`discount_amount` DECIMAL(10, 2) DEFAULT 0 AFTER `total_amount`');
        await ensureOrdersColumn('tax_amount', '`tax_amount` DECIMAL(10, 2) DEFAULT 0 AFTER `discount_amount`');
        await ensureOrdersColumn('shipping_charge', '`shipping_charge` DECIMAL(10, 2) DEFAULT 0 AFTER `tax_amount`');
        await ensureOrdersColumn('coupon_code', '`coupon_code` VARCHAR(20) NULL AFTER `shipping_charge`');

        // Create coupons table
        await db.execute(`
            CREATE TABLE IF NOT EXISTS coupons (
                id INT AUTO_INCREMENT PRIMARY KEY,
                code VARCHAR(20) NOT NULL UNIQUE,
                type ENUM('percentage', 'fixed') NOT NULL,
                value DECIMAL(10, 2) NOT NULL,
                min_order_amount DECIMAL(10, 2) DEFAULT 0,
                usage_limit INT DEFAULT NULL,
                usage_count INT DEFAULT 0,
                applicable_categories JSON,
                applicable_products JSON,
                expiry_date DATE,
                is_active BOOLEAN DEFAULT TRUE,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                INDEX idx_code (code),
                INDEX idx_expiry (expiry_date),
                INDEX idx_active (is_active)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
        `);
        console.log('[DB] ✓ Coupons table ready');

        // Create carts table
        await db.execute(`
            CREATE TABLE IF NOT EXISTS carts (
                id INT AUTO_INCREMENT PRIMARY KEY,
                user_id INT NOT NULL,
                product_id INT NOT NULL,
                quantity INT NOT NULL DEFAULT 1,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
                FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE CASCADE,
                UNIQUE KEY unique_cart_item (user_id, product_id),
                INDEX idx_user (user_id)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
        `);
        console.log('[DB] ✓ Carts table ready');

        // Create addresses table
        await db.execute(`
            CREATE TABLE IF NOT EXISTS addresses (
                id INT AUTO_INCREMENT PRIMARY KEY,
                user_id INT NOT NULL,
                name VARCHAR(100),
                address_line1 VARCHAR(255) NOT NULL,
                address_line2 VARCHAR(255),
                city VARCHAR(100) NOT NULL,
                state VARCHAR(100),
                pincode VARCHAR(10),
                phone VARCHAR(20),
                is_default BOOLEAN DEFAULT FALSE,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
                INDEX idx_user (user_id)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
        `);
        console.log('[DB] ✓ Addresses table ready');

        await db.execute(`
            CREATE TABLE IF NOT EXISTS wishlists (
                id INT AUTO_INCREMENT PRIMARY KEY,
                user_id INT NOT NULL,
                product_id INT NOT NULL,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
                FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE CASCADE,
                UNIQUE KEY unique_wishlist_item (user_id, product_id),
                INDEX idx_wishlist_user (user_id),
                INDEX idx_wishlist_product (product_id)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
        `);
        console.log('[DB] ✓ Wishlists table ready');

        // Create admin_logs table
        await db.execute(`
            CREATE TABLE IF NOT EXISTS admin_logs (
                id INT AUTO_INCREMENT PRIMARY KEY,
                admin_id INT NOT NULL,
                action VARCHAR(100) NOT NULL,
                entity_type VARCHAR(50),
                entity_id INT,
                details JSON,
                ip_address VARCHAR(45),
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                FOREIGN KEY (admin_id) REFERENCES users(id) ON DELETE CASCADE,
                INDEX idx_admin (admin_id),
                INDEX idx_action (action),
                INDEX idx_created (created_at)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
        `);
        console.log('[DB] ✓ Admin logs table ready');

        // Create inventory_logs table
        await db.execute(`
            CREATE TABLE IF NOT EXISTS inventory_logs (
                id INT AUTO_INCREMENT PRIMARY KEY,
                product_id INT NOT NULL,
                adjustment INT NOT NULL,
                previous_stock INT NOT NULL,
                new_stock INT NOT NULL,
                reason VARCHAR(255),
                admin_id INT,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE CASCADE,
                FOREIGN KEY (admin_id) REFERENCES users(id) ON DELETE SET NULL,
                INDEX idx_product (product_id),
                INDEX idx_created (created_at)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
        `);
        console.log('[DB] ✓ Inventory logs table ready');
        // Create email_verifications table
        await db.execute(`
            CREATE TABLE IF NOT EXISTS email_verifications (
                id INT AUTO_INCREMENT PRIMARY KEY,
                email VARCHAR(255) NOT NULL,
                otp VARCHAR(6) NOT NULL,
                expires_at DATETIME NOT NULL,
                verified BOOLEAN DEFAULT FALSE,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                INDEX idx_email (email),
                INDEX idx_expires (expires_at)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
        `);
        console.log('[DB] Email verifications table ready');

        // Create settings table
        await db.execute(`
            CREATE TABLE IF NOT EXISTS settings (
                id INT AUTO_INCREMENT PRIMARY KEY,
                setting_key VARCHAR(50) NOT NULL UNIQUE,
                setting_value TEXT,
                updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                INDEX idx_key (setting_key)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
        `);
        console.log('[DB] ✓ Settings table ready');

        // Insert default admin if not exists (only first time)
        const bcrypt = require('bcryptjs');
        const configuredAdminEnsured = await ensureConfiguredAdmin(bcrypt);
        const [existingAdmins] = await db.execute('SELECT id FROM users WHERE role = "admin" LIMIT 1');
        if (!configuredAdminEnsured && existingAdmins.length === 0) {
            const seedAdmin = await loadSeedAdmin();
            if (seedAdmin) {
                await db.execute(`
                    INSERT INTO users (
                        name,
                        username,
                        email,
                        phone,
                        password,
                        role,
                        is_email_verified,
                        is_active,
                        last_login
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
                `, [
                    seedAdmin.name,
                    seedAdmin.username,
                    seedAdmin.email,
                    seedAdmin.phone,
                    seedAdmin.password,
                    'admin',
                    true,
                    true,
                    seedAdmin.lastLogin && !Number.isNaN(seedAdmin.lastLogin.getTime())
                        ? seedAdmin.lastLogin
                        : null
                ]);
                console.log('[DB] ✓ Admin created from seed data');
            } else {
                console.log('[DB] Admin seed skipped; set ADMIN_EMAIL and ADMIN_DEFAULT_PASSWORD to auto-create one');
            }
        } else {
            console.log('[DB] ✓ Admin bootstrap complete');
        }

        // Insert default categories if not exists
        const categoriesExist = await db.execute('SELECT COUNT(*) as count FROM categories');
        if (categoriesExist[0][0].count === 0) {
            await db.execute(`
                INSERT INTO categories (name, description) VALUES
                ('Dairy', 'Milk and dairy products'),
                ('Snacks', 'Namkeen and snacks'),
                ('Biscuits', 'Biscuits and cookies'),
                ('Beverages', 'Drinks and beverages'),
                ('Grocery', 'Daily grocery items')
            `);
            console.log('[DB] ✓ Default categories inserted');
        }

        // Insert default settings if not exists
        const settingsExist = await db.execute('SELECT COUNT(*) as count FROM settings');
        if (settingsExist[0][0].count === 0) {
            await db.execute(`
                INSERT INTO settings (setting_key, setting_value) VALUES
                ('store_name', 'Abhishek Dairy & General Store'),
                ('contact_phone', '9876543210'),
                ('contact_email', 'contact@abhishekdairy.com'),
                ('tax_rate', '0'),
                ('shipping_charge', '50'),
                ('free_shipping_above', '500'),
                ('currency', 'INR')
            `);
            console.log('[DB] ✓ Default settings inserted');
        }

        const productsCount = await getProductsCount();
        if (productsCount === 0) {
            const seededProducts = await seedProducts();
            console.log(`[DB] Seeded ${seededProducts} products into MySQL`);
        } else {
            console.log(`[DB] ✓ Products already present (${productsCount})`);
        }

        console.log('[DB] ✅ Database initialization complete!\n');
        return true;

    } catch (error) {
        console.error('[DB] ❌ Database initialization error:', error.message);
        throw error;
    }
};

module.exports = { initializeDatabase };

