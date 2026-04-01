/**
 * Main Server File - Abhishek Dairy & General Store
 * Node.js + Express Backend
 * 
 * @version 2.0.0
 * @author Abhishek Dairy
 */

const path = require('path');
require('dotenv').config({
  path: path.resolve(__dirname, '../.env'),
  override: true
});

const express = require('express');
const { corsMiddleware, helmetMiddleware, compressionMiddleware, xssMiddleware, mongoSanitizeMiddleware, apiLimiter, loginLimiter } = require('./middleware/security');
const httpsRedirect = require('./middleware/httpsRedirect');
const db = require('./config/db');
const { initializeDatabase } = require('./config/initDb');

// Validate critical environment variables
if (!process.env.JWT_SECRET || process.env.JWT_SECRET.length < 32) {
  console.error('❌ ERROR: JWT_SECRET must be set in backend/.env (min 32 chars)');
  process.exit(1);
}
console.log('✅ Environment validated successfully');

if (!process.env.CORS_ORIGINS) {
  console.warn('⚠️  WARNING: CORS_ORIGINS not set. Using fallback origins only (dev mode)');
}

// Data services (JSON fallback)
const jsonDB = require('./services/jsonDataService');

// Import routes


const adminUserRoutes = require('./routes/adminUserRoutes');
const productRoutes = require('./routes/productRoutes');
const orderRoutes = require('./routes/orderRoutes');
const couponRoutes = require('./routes/couponRoutes');
const storeRoutes = require('./routes/storeRoutes');
const userRoutes = require('./routes/userRoutes');
const otpRoutes = require('./routes/otpRoutes');

const app = express();
const PORT = process.env.PORT || 5000;

// ============================================
 // MIDDLEWARE
// ============================================

// Enhanced security CORS
app.use(corsMiddleware);

// HTTPS Enforcement for production (reverse proxy aware)
app.set('trust proxy', 1);
app.use(httpsRedirect);

// Production security middlewares
app.use(helmetMiddleware);
app.use(compressionMiddleware);
app.use(xssMiddleware);
app.use(mongoSanitizeMiddleware);

// Body parsers (100kb limit for security)
app.use(express.json({ limit: '100kb' }));
app.use(express.urlencoded({ extended: true, limit: '100kb' }));
 
// Logging middleware
const morgan = require('morgan');
app.use(morgan('combined'));

// Rate limiting
app.use('/api', apiLimiter);

app.use('/api/admin/auth/login', loginLimiter);

// ============================================
 // STATIC FILE SERVING
// ============================================

// Serve frontend public folder
app.use(express.static(path.join(__dirname, '../../frontend/public')));

// Serve images
app.use('/image', express.static(path.join(__dirname, '../../frontend/public/assets/images')));
app.use('/images', express.static(path.join(__dirname, '../../frontend/public/assets/images')));

// Serve admin panel
app.use('/admin', express.static(path.join(__dirname, '../../frontend/public/admin')));

// ============================================
 // ROUTES
// ============================================

// API Routes


app.use('/api/admin', adminUserRoutes);     // Admin management
app.use('/api/products', productRoutes);     // Products
app.use('/api/orders', orderRoutes);        // Orders
app.use('/api/coupons', couponRoutes);      // Coupons
app.use('/api/store', storeRoutes);         // Public store settings
app.use('/api/users', userRoutes);          // Customer auth/profile
app.use('/api/otp', otpRoutes);             // OTP APIs

// ============================================
 // FRONTEND PAGE ROUTES
// ============================================

// Main index
app.get('/', (req, res) => {
    res.sendFile(path.join(__dirname, '../../frontend/public/index.html'));
});

// Explicit index route fallback for clients that request /index.html directly.
app.get('/index.html', (req, res) => {
    res.sendFile(path.join(__dirname, '../../frontend/public/index.html'));
});

// Auth pages
app.get('/login', (req, res) => {
    res.sendFile(path.join(__dirname, '../../frontend/public/login.html'));
});

app.get('/signup', (req, res) => {
    res.sendFile(path.join(__dirname, '../../frontend/public/signup.html'));
});

app.get('/forgot-password', (req, res) => {
    res.sendFile(path.join(__dirname, '../../frontend/public/forgot-password.html'));
});

app.get('/reset-password', (req, res) => {
    res.sendFile(path.join(__dirname, '../../frontend/public/reset-password.html'));
});

app.get('/profile', (req, res) => {
    res.sendFile(path.join(__dirname, '../../frontend/public/profile.html'));
});

// Admin routes
app.get('/admin', (req, res) => {
    res.sendFile(path.join(__dirname, '../../frontend/public/admin/dashboard.html'));
});

app.get('/admin/dashboard', (req, res) => {
    res.sendFile(path.join(__dirname, '../../frontend/public/admin/dashboard.html'));
});

// ============================================
 // HEALTH CHECK
// ============================================

app.get('/api/health', async (req, res) => {
    try {
        await jsonDB.users.init();
        const mysqlHealthy = await db.checkDatabaseHealth();

        res.status(mysqlHealthy ? 200 : 503).json({
            status: mysqlHealthy ? 'OK' : 'DEGRADED',
            server: 'running',
            database: mysqlHealthy ? 'connected' : 'disconnected',
            storage: 'json-ready',
            timestamp: new Date().toISOString()
        });
    } catch (error) {
        res.status(500).json({ 
            status: 'ERROR',
            server: 'running', 
            database: 'unknown',
            storage: 'error',
            timestamp: new Date().toISOString()
        });
    }
});

// ============================================
 // 404 HANDLER
// ============================================

app.use((req, res) => {
    res.status(404).json({ 
        success: false, 
        message: 'Endpoint not found',
        path: req.path 
    });
});

// ============================================
 // ERROR HANDLER
// ============================================

app.use((err, req, res, next) => {
    const rawStatus = Number(err?.statusCode || err?.status || 500);
    let statusCode = Number.isInteger(rawStatus) && rawStatus >= 400 && rawStatus <= 599 ? rawStatus : 500;
    let message = String(err?.message || 'Internal server error');
    const errorCode = String(err?.code || '');

    // Normalize common MySQL errors into user-friendly API responses.
    if (errorCode === 'ER_DUP_ENTRY') {
        statusCode = 409;
        if (req.path === '/api/users/register') {
            message = 'User already exists with this email';
        } else {
            message = 'Duplicate record';
        }
    } else if (errorCode === 'ER_NO_SUCH_TABLE' || errorCode === 'ER_BAD_DB_ERROR') {
        statusCode = 503;
        message = 'Database is not initialized. Please restart backend.';
    }

    if (statusCode >= 500) {
        console.error('[Server] Error:', err);
    } else {
        console.warn('[Server] Operational error:', {
            path: req.path,
            method: req.method,
            statusCode,
            message,
            errorCode: errorCode || null
        });
    }

    res.status(statusCode).json({
        success: false,
        message
    });
});

// ============================================
 // START SERVER
// ============================================

const startServer = async () => {
    try {
        console.log('[Server] Environment: ' + (process.env.NODE_ENV || 'development'));
        console.log('[Server] Checking MySQL connection...');
        const mysqlConnected = await db.testDatabaseConnection();
        if (!mysqlConnected) {
            console.warn('[Server] ⚠ MySQL not connected. Server will run in JSON fallback mode.');
            console.warn('[Server] ⚠ Customer auth can use data/users.json; some DB-backed APIs may stay limited until MySQL starts.');
        }

        if (mysqlConnected) {
            try {
                // Ensure required MySQL tables exist before serving API routes.
                await initializeDatabase();
            } catch (error) {
                if (process.env.NODE_ENV === 'production') {
                    throw error;
                }
                console.warn('[Server] ⚠ MySQL initialization skipped in development:', error.message);
                console.warn('[Server] ⚠ Continuing with JSON data only.');
            }
        } else {
            console.log('[Server] Skipping MySQL initialization because the database is offline.');
        }

        console.log('[Server] Initializing JSON data services...');
        await jsonDB.initAll();
        console.log('[Server] JSON data ready');
        
        // Start Express server
        app.listen(PORT, () => {
            console.log('\n===========================================');
            console.log('🚀 Abhishek Dairy Server Started');
            console.log('===========================================');
            console.log(`📍 Server:   http://localhost:${PORT}`);
            console.log(`📦 API:      http://localhost:${PORT}/api`);
            console.log(`🖼️  Images:   http://localhost:${PORT}/image/`);
            console.log(`👤 Admin:    http://localhost:${PORT}/admin`);
            console.log(`💾 Storage:  ${mysqlConnected ? 'MySQL + JSON fallback' : 'JSON fallback only (MySQL offline)'}`);
            console.log('===========================================\n');
            
            console.log('📋 API Endpoints:');



            console.log('   GET    /api/products        - Get products');
            console.log('   POST   /api/orders          - Create order');
            console.log('   GET    /api/orders          - Get orders');
            console.log('   POST   /api/users/register  - Customer register');
            console.log('   POST   /api/admin/auth/login    - Admin login');
            console.log('   GET    /api/admin/users         - Get all users (admin)');
            console.log('   GET    /api/admin/dashboard/stats - Dashboard stats');
            console.log('');
            console.log("Server running on port 5000");
        });
    } catch (error) {
        console.error('\n❌ Failed to start server:');
        console.error(error.message);
        console.log('\nPlease ensure:');
        console.log('1. backend/.env has valid values');
        console.log('2. data/ JSON files are readable');
        console.log('3. MySQL is running if you need database-backed writes');
        process.exit(1);
    }
};

// Handle graceful shutdown
process.on('SIGINT', async () => {
    console.log('\n[Server] Shutting down...');
    process.exit(0);
});

startServer();

module.exports = app;

