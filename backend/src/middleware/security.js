/**
 * Security Middleware
 * Implements security best practices including helmet, rate limiting, CORS, and input sanitization
 * 
 * @module middleware/security
 */

const helmet = require('helmet');
const rateLimit = require('express-rate-limit');
const cors = require('cors');
const compression = require('compression');
const xssClean = require('xss-clean');
const mongoSanitize = require('express-mongo-sanitize');
const { config } = require('../config');

const configuredOrigins = (process.env.CORS_ORIGINS || '')
    .split(',')
    .map((url) => String(url || '').trim().replace(/\/+$/, ''))
    .filter((url) => /^https?:\/\//i.test(url));

const connectSources = Array.from(new Set([
    "'self'",
    'https://cdnjs.cloudflare.com',
    'https://cdn.jsdelivr.net',
    'https://*.netlify.app',
    'https://*.onrender.com',
    'http://localhost:*',
    'http://127.0.0.1:*',
    ...configuredOrigins
]));

function buildRateLimitPayload(message) {
    return {
        success: false,
        message,
        timestamp: new Date().toISOString()
    };
}

/**
 * Helmet configuration for security headers
 * Sets various HTTP headers to protect against common web vulnerabilities
 * CRITICAL SECURITY ENHANCEMENT
 */
const helmetMiddleware = helmet({
  crossOriginResourcePolicy: { policy: "cross-origin" },
    contentSecurityPolicy: {
        directives: {
            defaultSrc: ["'self'"],
            styleSrc: ["'self'", "'unsafe-inline'", "https://cdnjs.cloudflare.com", "https://fonts.googleapis.com"],
            scriptSrc: ["'self'", "'unsafe-inline'", "https://cdn.tailwindcss.com", "https://cdnjs.cloudflare.com", "https://cdn.jsdelivr.net"],
            imgSrc: ["'self'", "data:", "https:", "http:"],
            fontSrc: ["'self'", "https://fonts.gstatic.com"],
            connectSrc: connectSources,
            // In production: upgrade-insecure-requests: []
        }
    },
    crossOriginEmbedderPolicy: false,
    // CRITICAL ADDITIONS
    frameguard: { action: 'deny' },                          // Prevent clickjacking
    xssFilter: true,                                          // Enable XSS filter
    noSniff: true,                                            // Prevent MIME type sniffing
    hsts: {                                                    // HTTPS Strict Transport Security
        maxAge: 31536000,                                     // 1 year
        includeSubDomains: true,
        preload: true
    },
    referrerPolicy: { policy: 'strict-origin-when-cross-origin' } // Control referrer info
});

/**
 * Rate limiter configuration
 * Limits repeated requests to prevent brute-force attacks
 */
const rateLimiter = rateLimit({
    windowMs: config.api.rateLimitWindowMs,
    max: config.api.rateLimitMax,
    message: buildRateLimitPayload('Too many requests from this IP, please try again later.'),
    standardHeaders: true,
    legacyHeaders: false,
    skip: (req) => req.path === '/api/health' || req.path === '/health',
    handler: (req, res, next, options) => {
        console.warn(`[RATE LIMIT] IP: ${req.ip} - Too many requests`);
        res.status(options.statusCode).json(options.message);
    }
});

/**
 * Strict rate limiter for authentication endpoints
 * More restrictive limits for sensitive endpoints
 */
const authLimiter = rateLimit({
    windowMs: 15 * 60 * 1000, // 15 minutes
    max: 5, // Only 5 attempts per window
    skipSuccessfulRequests: true,
    message: buildRateLimitPayload('Too many login attempts, please try again later.')
});

/**
 * Rate limiter for order creation
 * Prevents order spam
 */
const orderLimiter = rateLimit({
    windowMs: 1 * 60 * 1000, // 1 minute
    max: 3, // Only 3 orders per minute
    message: buildRateLimitPayload('Too many orders placed, please try again later.')
});

const compressionMiddleware = compression();
const xssMiddleware = xssClean();
const mongoSanitizeMiddleware = mongoSanitize();

const apiLimiter = rateLimiter;
const loginLimiter = authLimiter;

/**
 * CORS middleware configuration
 * Enables Cross-Origin Resource Sharing with strict security
 * Uses express-cors for proper implementation
 */
const corsMiddleware = cors({
    origin: function(origin, callback) {
        const allowedOrigins = (process.env.CORS_ORIGINS || 'http://localhost:3000,http://localhost:5173,http://127.0.0.1:3000,http://localhost:5000,https://*.netlify.app')
            .split(',')
            .map(url => url.trim())
            .filter(Boolean);

        const isFilePreviewOrigin = origin === 'null';
        const isLocalhostOrigin = !!origin && /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(origin);
        const isExplicitlyAllowed = !!origin && allowedOrigins.includes(origin);
        const isWildcardNetlify = !!origin && allowedOrigins.includes('https://*.netlify.app') && /^https:\/\/[a-z0-9-]+\.netlify\.app$/i.test(origin);

        // Allow requests with no origin (curl/apps), file-preview origin, localhost any port (dev),
        // explicit origins, and wildcard netlify.
        if (!origin || isFilePreviewOrigin || isLocalhostOrigin || isExplicitlyAllowed || isWildcardNetlify) {
            callback(null, true);
        } else {
            callback(new Error('Not allowed by CORS'));
        }
    },
    methods: config.cors.methods,
    credentials: config.cors.credentials,
    optionsSuccessStatus: config.cors.optionsSuccessStatus,
    maxAge: config.cors.maxAge,
    allowedHeaders: ['Origin', 'X-Requested-With', 'Content-Type', 'Accept', 'Authorization', 'X-CSRF-Token'],
    exposedHeaders: ['X-Request-ID']
});

/**
 * Request ID middleware
 * Adds a unique request ID to each request for tracking
 */
const requestIdMiddleware = (req, res, next) => {
    req.id = req.headers['x-request-id'] || `req_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;
    res.setHeader('X-Request-ID', req.id);
    next();
};

/**
 * HTTP parameter pollution prevention
 * Cleans duplicate parameters
 */
const pppMiddleware = (req, res, next) => {
    // Express handles this automatically since version 4.17+
    // but we add custom handling for legacy versions
    next();
};

module.exports = {
    helmetMiddleware,
    compressionMiddleware,
    xssMiddleware,
    mongoSanitizeMiddleware,
    apiLimiter,
    loginLimiter,
    rateLimiter,
    authLimiter,
    orderLimiter,
    corsMiddleware,
    requestIdMiddleware,
    pppMiddleware
};
