/**
 * JWT Authentication Middleware
 * Handles user and admin authentication
 * 
 * @module middleware/auth
 */

const jwt = require('jsonwebtoken');
const db = require('../config/db');
const jsonDataService = require('../services/jsonDataService');

let jsonUsersReadyPromise = null;
let jsonAdminsReadyPromise = null;

function normalizeBoolean(value) {
    return value === true || value === 1 || value === '1' || value === 'true';
}

function isDbUnavailable(error) {
    const message = String(error?.message || '').toLowerCase();
    const code = String(error?.code || '').toLowerCase();

    return (
        code === 'etimedout' ||
        code === 'econnrefused' ||
        code === 'ehostunreach' ||
        code === 'enotfound' ||
        message.includes('timeout') ||
        message.includes('connection') ||
        message.includes('pool is closed') ||
        message.includes('too many connections')
    );
}

async function ensureJsonUsersReady() {
    if (!jsonUsersReadyPromise) {
        jsonUsersReadyPromise = jsonDataService.users.init().catch((error) => {
            jsonUsersReadyPromise = null;
            throw error;
        });
    }

    await jsonUsersReadyPromise;
}

async function ensureJsonAdminsReady() {
    if (!jsonAdminsReadyPromise) {
        jsonAdminsReadyPromise = jsonDataService.admins.init().catch((error) => {
            jsonAdminsReadyPromise = null;
            throw error;
        });
    }

    await jsonAdminsReadyPromise;
}

function normalizeJsonUser(user) {
    if (!user) return null;

    const { password, ...safeUser } = user;

    return {
        ...safeUser,
        username: safeUser.username || String(safeUser.email || '').split('@')[0] || '',
        role: safeUser.role || 'user',
        is_active: normalizeBoolean(safeUser.is_active ?? true),
        is_email_verified: normalizeBoolean(safeUser.is_email_verified)
    };
}

function normalizeJsonAdmin(admin) {
    if (!admin) return null;

    const { password, ...safeAdmin } = admin;

    const normalizedRole = String(safeAdmin.role || '').trim().toLowerCase();
    const derivedRole = normalizedRole || 'admin';

    return {
        ...safeAdmin,
        username: safeAdmin.username || String(safeAdmin.email || '').split('@')[0] || '',
        role: derivedRole,
        is_active: normalizeBoolean(
            safeAdmin.is_active !== undefined
                ? safeAdmin.is_active
                : (safeAdmin.status === 'active')
        ),
        is_email_verified: normalizeBoolean(safeAdmin.is_email_verified ?? true)
    };
}

function isAdminRole(role) {
    const normalizedRole = String(role || '').trim().toLowerCase();
    return normalizedRole === 'admin' || normalizedRole === 'super_admin';
}

async function findJsonUserById(userId) {
    await ensureJsonUsersReady();
    const users = await jsonDataService.users.findAll();
    const user = users.find((entry) => String(entry?.id ?? '') === String(userId));
    return normalizeJsonUser(user);
}

async function findJsonAdminById(adminId) {
    const normalizedId = String(adminId || '').trim();
    if (!normalizedId) {
        return null;
    }

    await Promise.all([ensureJsonUsersReady(), ensureJsonAdminsReady()]);
    const users = await jsonDataService.users.findAll();
    const admins = await jsonDataService.admins.findAll();

    const userAdmin = normalizeJsonUser(
        users.find((user) =>
            String(user?.id ?? '') === normalizedId && isAdminRole(user?.role)
        )
    );

    if (userAdmin) {
        return userAdmin;
    }

    const admin = admins.find((entry) => String(entry?.id ?? '') === normalizedId);
    return normalizeJsonAdmin(admin);
}

async function findUserByIdWithFallback(userId) {
    const numericUserId = Number(userId);
    if (!Number.isInteger(numericUserId) || numericUserId <= 0) {
        return null;
    }

    if (typeof db.isDatabaseAvailable === 'function' && !db.isDatabaseAvailable()) {
        return findJsonUserById(numericUserId);
    }

    try {
        const [users] = await db.execute(
            'SELECT id, name, email, username, phone, role, is_active, is_email_verified FROM users WHERE id = ?',
            [numericUserId]
        );
        return users[0] || null;
    } catch (error) {
        if (!isDbUnavailable(error)) {
            throw error;
        }
        return findJsonUserById(numericUserId);
    }
}

async function findAdminByIdWithFallback(adminId) {
    const normalizedId = String(adminId || '').trim();
    if (!normalizedId) {
        return null;
    }

    const numericAdminId = Number(normalizedId);

    if (typeof db.isDatabaseAvailable === 'function' && !db.isDatabaseAvailable()) {
        return findJsonAdminById(normalizedId);
    }

    try {
        if (Number.isInteger(numericAdminId) && numericAdminId > 0) {
            const [admins] = await db.execute(
                'SELECT id, name, email, username, phone, role, is_active, is_email_verified FROM users WHERE id = ?',
                [numericAdminId]
            );

            const admin = admins[0] || null;
            if (admin && isAdminRole(admin.role)) {
                return admin;
            }
        }

        return findJsonAdminById(normalizedId);
    } catch (error) {
        if (!isDbUnavailable(error)) {
            throw error;
        }
        return findJsonAdminById(normalizedId);
    }
}

/**
 * Generate JWT token
 * @param {Object} payload - Data to encode in token
 * @param {string} expiresIn - Token expiration time
 * @returns {string} JWT token
 */
const generateToken = (payload, expiresIn = '24h') => {
const secret = process.env.JWT_SECRET;
    return jwt.sign(payload, secret, { expiresIn });
};

/**
 * Verify JWT token
 * @param {string} token - JWT token to verify
 * @returns {Object} Decoded token payload
 */
const verifyToken = (token) => {
const secret = process.env.JWT_SECRET;
    return jwt.verify(token, secret);
};

const resolveTokenUserId = (decoded) => {
    const candidate = decoded?.userId ?? decoded?.id ?? null;
    const numeric = Number(candidate);
    return Number.isInteger(numeric) && numeric > 0 ? numeric : null;
};

const resolveTokenSubjectId = (decoded) => {
    const candidate = decoded?.userId ?? decoded?.id ?? null;
    if (candidate == null) {
        return null;
    }

    const normalized = String(candidate).trim();
    return normalized || null;
};

/**
 * Middleware to authenticate regular users
 */
const authenticateUser = async (req, res, next) => {
    try {
        const authHeader = req.headers.authorization;
        
        if (!authHeader || !authHeader.startsWith('Bearer ')) {
            return res.status(401).json({
                success: false,
                message: 'Access denied. No token provided.'
            });
        }
        
        const token = authHeader.split(' ')[1];
        
        try {
            const decoded = verifyToken(token);
            const userId = resolveTokenUserId(decoded);
            if (!userId) {
                return res.status(401).json({
                    success: false,
                    message: 'Invalid token payload.'
                });
            }
            
            const user = await findUserByIdWithFallback(userId);

            if (!user || !normalizeBoolean(user.is_active)) {
                return res.status(401).json({
                    success: false,
                    message: 'Invalid token or user not found.'
                });
            }

            if (String(user.role || '').toLowerCase() !== 'user') {
                return res.status(403).json({
                    success: false,
                    message: 'Access denied. User account required.'
                });
            }
            
            req.user = user;
            req.user.userId = req.user.id; // Fix for controller compatibility
            req.user.exp = decoded?.exp || null;
            next();
        } catch (jwtError) {
            return res.status(401).json({
                success: false,
                message: 'Invalid or expired token.'
            });
        }
    } catch (error) {
        console.error('[Auth] User authentication error:', error.message);
        return res.status(500).json({
            success: false,
            message: 'Authentication error.'
        });
    }
};

/**
 * Middleware to authenticate admin users
 */
const authenticateAdmin = async (req, res, next) => {
    try {
        const authHeader = req.headers.authorization;
        
        if (!authHeader || !authHeader.startsWith('Bearer ')) {
            return res.status(401).json({
                success: false,
                message: 'Access denied. Admin token required.'
            });
        }
        
        const token = authHeader.split(' ')[1];
        
        try {
            const decoded = verifyToken(token);
            const adminId = resolveTokenSubjectId(decoded);
            if (!adminId) {
                return res.status(401).json({
                    success: false,
                    message: 'Invalid or expired admin token.'
                });
            }

            const admin = await findAdminByIdWithFallback(adminId);
            
            if (!admin || !normalizeBoolean(admin.is_active) || !isAdminRole(admin.role)) {
                return res.status(403).json({
                    success: false,
                    message: 'Access denied. Admin privileges required.'
                });
            }
            
            req.admin = admin;
            req.admin.userId = req.admin.id; // Fix for controller compatibility
            next();
        } catch (jwtError) {
            return res.status(401).json({
                success: false,
                message: 'Invalid or expired admin token.'
            });
        }
    } catch (error) {
        console.error('[Auth] Admin authentication error:', error.message);
        return res.status(500).json({
            success: false,
            message: 'Authentication error.'
        });
    }
};

/**
 * Optional authentication - doesn't fail if no token
 * Attaches user to request if valid token present
 */
const optionalAuth = async (req, res, next) => {
    try {
        const authHeader = req.headers.authorization;
        
        if (!authHeader || !authHeader.startsWith('Bearer ')) {
            return next();
        }
        
        const token = authHeader.split(' ')[1];
        
        try {
            const decoded = verifyToken(token);
            const userId = resolveTokenUserId(decoded);
            if (!userId) {
                return next();
            }
            const user = await findUserByIdWithFallback(userId);
            
            if (user && normalizeBoolean(user.is_active)) {
                req.user = user;
                req.user.userId = req.user.id; // Fix for controller compatibility
                req.user.exp = decoded?.exp || null;
            }
        } catch (jwtError) {
            // Token invalid, but we continue without user
        }
        
        next();
    } catch (error) {
        next();
    }
};

module.exports = {
    generateToken,
    verifyToken,
    authMiddleware: authenticateUser,
    adminMiddleware: authenticateAdmin,
    authenticateUser,
    authenticateAdmin,
    optionalAuth
};

