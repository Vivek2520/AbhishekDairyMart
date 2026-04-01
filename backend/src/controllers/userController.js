/**
 * User Controller
 * Customer authentication and profile APIs.
 */

const jwt = require('jsonwebtoken');
const userService = require('../services/userService');
const { config } = require('../config');
const { AppError } = require('../utils/AppError');

const buildSessionMeta = (rememberMe) => {
    const maxAgeMs = rememberMe ? 30 * 24 * 60 * 60 * 1000 : 24 * 60 * 60 * 1000;
    return {
        rememberMe: !!rememberMe,
        maxAgeMs,
        expiresAt: new Date(Date.now() + maxAgeMs).toISOString(),
        jwtExpiresIn: rememberMe ? '30d' : '24h'
    };
};

const issueAuthResponse = (res, user, rememberMe = false, message = 'Login successful') => {
    const session = buildSessionMeta(rememberMe);
    const token = jwt.sign(
        {
            id: user.id,
            userId: user.id,
            email: user.email,
            username: user.username || user.email?.split('@')[0]?.toLowerCase() || 'user',
            role: user.role || 'user',
            type: 'customer'
        },
        config.jwt.secret,
        { expiresIn: session.jwtExpiresIn }
    );

    return res.status(200)
        .cookie('token', token, {
            httpOnly: true,
            secure: config.server.nodeEnv === 'production',
            sameSite: 'strict',
            maxAge: session.maxAgeMs
        })
        .json({
            success: true,
            message,
            token,
            session: {
                rememberMe: session.rememberMe,
                expiresAt: session.expiresAt
            },
            data: user
        });
};

const register = async (req, res, next) => {
    try {
        const { name, email, password, username, phone } = req.body;
        console.log(`[REQUEST] POST /api/users/register - Email: ${email}`);

        const otpVerified = await userService.hasVerifiedEmailOtp(email);
        if (!otpVerified) {
            throw new AppError('Please verify your email using OTP before creating account.', 400, 'ValidationError');
        }

        const user = await userService.createUser({
            name,
            email,
            password,
            username,
            phone,
            email_verified: true
        });

        await userService.clearEmailVerificationOtp(email);

        const safeUser = userService.sanitizeUser(user);
        await userService.markLastLogin(user.id);
        return issueAuthResponse(res, safeUser, true, 'Account created and auto-logged in!');
    } catch (error) {
        console.error(`[ERROR] register: ${error.message}`);
        next(error);
    }
};

const login = async (req, res, next) => {
    try {
        const { emailOrUsername, email, loginIdentifier, password, rememberMe } = req.body;
        const identifier = emailOrUsername || email || loginIdentifier;
        console.log(`[REQUEST] POST /api/users/login - Identifier: ${identifier}`);

        if (!identifier || !String(identifier).trim()) {
            throw new AppError('Email or username is required', 400, 'ValidationError');
        }

        if (!password || !String(password).trim()) {
            throw new AppError('Password is required', 400, 'ValidationError');
        }

        // Make login async compatible with service
        const fullUser = await userService.findUserByEmailOrUsernameAsync(identifier);
        if (!fullUser) {
            throw new AppError('User not registered', 401, 'AuthError');
        }

        const isValidPassword = await userService.validatePassword(fullUser.id, password);
        if (!isValidPassword) {
            throw new AppError('Wrong password', 401, 'AuthError');
        }

        // Legacy data compatibility:
        // older registrations may have is_email_verified=false even after successful signup.
        const isEmailVerifiedFieldPresent = Object.prototype.hasOwnProperty.call(fullUser, 'is_email_verified');
        const isEmailVerifiedValue = Number(fullUser?.is_email_verified) === 1 || fullUser?.is_email_verified === true;
        if (isEmailVerifiedFieldPresent && !isEmailVerifiedValue) {
            try {
                await userService.setVerified(fullUser.email);
                fullUser.is_email_verified = true;
            } catch (verifyError) {
                console.warn('[Auth] Could not auto-mark email verified:', verifyError.message);
            }
        }

        await userService.markLastLogin(fullUser.id);
        const safeUser = userService.sanitizeUser(await userService.findUserByIdAsync(fullUser.id));
        return issueAuthResponse(res, safeUser, !!rememberMe);
    } catch (error) {
        console.error(`[ERROR] login: ${error.message}`);
        next(error);
    }
};

const getAuthConfig = async (req, res, next) => {
    try {
        res.status(200).json({
            success: true,
            data: {
                googleClientId: process.env.GOOGLE_CLIENT_ID || ''
            }
        });
    } catch (error) {
        next(error);
    }
};

const googleLogin = async (req, res, next) => {
    try {
        const { idToken, rememberMe } = req.body;
        console.log('[REQUEST] POST /api/users/google-login');

        if (!idToken) {
            throw new AppError('Google token is required', 400, 'ValidationError');
        }

        const user = await userService.loginWithGoogleIdToken(idToken);
        return issueAuthResponse(res, user, !!rememberMe, 'Google login successful');
    } catch (error) {
        console.error(`[ERROR] googleLogin: ${error.message}`);
        next(error);
    }
};

const logout = async (req, res, next) => {
    try {
        console.log('[REQUEST] POST /api/users/logout');

        res.status(200)
            .clearCookie('token')
            .json({
                success: true,
                message: 'Logout successful'
            });
    } catch (error) {
        console.error(`[ERROR] logout: ${error.message}`);
        next(error);
    }
};

const validateToken = async (req, res, next) => {
    try {
        const userId = req.user.userId;
        const user = await userService.findUserByIdAsync(userId);

        if (!user) {
            throw new AppError('User not found', 404, 'NotFoundError');
        }

        res.status(200).json({
            success: true,
            message: 'Token is valid',
            data: userService.sanitizeUser(user),
            session: {
                expiresAt: req.user?.exp ? new Date(req.user.exp * 1000).toISOString() : null
            }
        });
    } catch (error) {
        console.error(`[ERROR] validateToken: ${error.message}`);
        next(error);
    }
};

const getProfile = async (req, res, next) => {
    try {
        const userId = req.user.userId;
        console.log(`[REQUEST] GET /api/users/profile - User: ${userId}`);

        const user = await userService.findUserByIdAsync(userId);
        if (!user) {
            throw new AppError('User not found', 404, 'NotFoundError');
        }

        res.status(200).json({
            success: true,
            data: userService.sanitizeUser(user)
        });
    } catch (error) {
        console.error(`[ERROR] getProfile: ${error.message}`);
        next(error);
    }
};

const updateProfile = async (req, res, next) => {
    try {
        const userId = req.user.userId;
        const { name, email, username, phone } = req.body;
        console.log(`[REQUEST] PUT /api/users/profile - User: ${userId}`);

        const updatedUser = await userService.updateUser(userId, { name, email, username, phone });

        res.status(200).json({
            success: true,
            message: 'Profile updated successfully',
            data: updatedUser
        });
    } catch (error) {
        console.error(`[ERROR] updateProfile: ${error.message}`);
        next(error);
    }
};

const changePassword = async (req, res, next) => {
    try {
        const userId = req.user.userId;
        const { currentPassword, newPassword } = req.body;
        console.log(`[REQUEST] PUT /api/users/password - User: ${userId}`);

        if (!currentPassword || !newPassword) {
            throw new AppError('Current and new password are required', 400, 'ValidationError');
        }

        const isValid = await userService.validatePassword(userId, currentPassword);
        if (!isValid) {
            throw new AppError('Current password is incorrect', 401, 'AuthError');
        }

        await userService.updatePassword(userId, newPassword);

        res.status(200).json({
            success: true,
            message: 'Password changed successfully'
        });
    } catch (error) {
        console.error(`[ERROR] changePassword: ${error.message}`);
        next(error);
    }
};

const getAddresses = async (req, res, next) => {
    try {
        const userId = req.user.userId;
        const addresses = await userService.listAddresses(userId);
        res.status(200).json({
            success: true,
            count: addresses.length,
            data: addresses
        });
    } catch (error) {
        console.error(`[ERROR] getAddresses: ${error.message}`);
        next(error);
    }
};

const addAddress = async (req, res, next) => {
    try {
        const userId = req.user.userId;
        const { label, street, city, state, pincode, landmark, isDefault } = req.body;

        if (!street || !city || !pincode) {
            throw new AppError('Street, city and pincode are required', 400, 'ValidationError');
        }

        const address = {
            label: label || 'Home',
            street: String(street).trim(),
            city: String(city).trim(),
            state: state ? String(state).trim() : 'Madhya Pradesh',
            pincode: String(pincode).trim(),
            landmark: landmark ? String(landmark).trim() : null,
            isDefault: !!isDefault
        };

        const addresses = await userService.addAddress(userId, address);
        res.status(201).json({
            success: true,
            message: 'Address added successfully',
            data: addresses
        });
    } catch (error) {
        console.error(`[ERROR] addAddress: ${error.message}`);
        next(error);
    }
};

const removeAddress = async (req, res, next) => {
    try {
        const userId = req.user.userId;
        const { addressId } = req.params;
        const addresses = await userService.removeAddress(userId, addressId);

        res.status(200).json({
            success: true,
            message: 'Address removed successfully',
            data: addresses
        });
    } catch (error) {
        console.error(`[ERROR] removeAddress: ${error.message}`);
        next(error);
    }
};

const getWishlist = async (req, res, next) => {
    try {
        const userId = req.user.userId;
        const wishlist = await userService.listWishlist(userId);
        res.status(200).json({
            success: true,
            count: wishlist.length,
            data: wishlist
        });
    } catch (error) {
        console.error(`[ERROR] getWishlist: ${error.message}`);
        next(error);
    }
};

const addToWishlist = async (req, res, next) => {
    try {
        const userId = req.user.userId;
        const { productId } = req.body;

        if (!productId) {
            throw new AppError('Product ID is required', 400, 'ValidationError');
        }

        const wishlist = await userService.addToWishlist(userId, productId);
        res.status(201).json({
            success: true,
            message: 'Added to wishlist',
            data: wishlist
        });
    } catch (error) {
        console.error(`[ERROR] addToWishlist: ${error.message}`);
        next(error);
    }
};

const removeFromWishlist = async (req, res, next) => {
    try {
        const userId = req.user.userId;
        const { productId } = req.params;
        const wishlist = await userService.removeFromWishlist(userId, productId);

        res.status(200).json({
            success: true,
            message: 'Removed from wishlist',
            data: wishlist
        });
    } catch (error) {
        console.error(`[ERROR] removeFromWishlist: ${error.message}`);
        next(error);
    }
};

const requestEmailOtp = async (req, res, next) => {
    try {
        const email = String(req.body?.email || '').trim().toLowerCase();
        if (!email) {
            throw new AppError('Email is required', 400, 'ValidationError');
        }

        const result = await userService.requestEmailVerificationOtp(email);
        res.status(200).json({
            success: true,
            message: result.message,
            data: result.data
        });
    } catch (error) {
        console.error(`[ERROR] requestEmailOtp: ${error.message}`);
        next(error);
    }
};

const verifyEmailOtp = async (req, res, next) => {
    try {
        const email = String(req.body?.email || '').trim().toLowerCase();
        const otp = String(req.body?.otp || '').trim();
        if (!email || !otp) {
            throw new AppError('Email and OTP are required', 400, 'ValidationError');
        }

        const result = await userService.verifyEmailOtp(email, otp);
        res.status(200).json({
            success: true,
            message: result.message,
            data: result.data
        });
    } catch (error) {
        console.error(`[ERROR] verifyEmailOtp: ${error.message}`);
        next(error);
    }
};

const forgotPassword = async (req, res, next) => {
    try {
        const { email } = req.body;
        if (!email) {
            throw new AppError('Email is required', 400, 'ValidationError');
        }

        const result = await userService.requestPasswordReset(email);
        res.status(200).json({
            success: true,
            message: result.message,
            resetToken: config.server.nodeEnv === 'development' ? result.resetToken : undefined
        });
    } catch (error) {
        console.error(`[ERROR] forgotPassword: ${error.message}`);
        next(error);
    }
};

const resetPassword = async (req, res, next) => {
    try {
        const { resetToken, newPassword, confirmPassword } = req.body;

        if (!resetToken || !newPassword || !confirmPassword) {
            throw new AppError('Token and passwords are required', 400, 'ValidationError');
        }

        if (newPassword !== confirmPassword) {
            throw new AppError('Passwords do not match', 400, 'ValidationError');
        }

        const result = await userService.resetPassword(resetToken, newPassword);
        res.status(200).json({
            success: true,
            message: result.message
        });
    } catch (error) {
        console.error(`[ERROR] resetPassword: ${error.message}`);
        next(error);
    }
};

/**
 * Check if email already exists before sending OTP
 * Returns {success, message} - stops signup flow on duplicate
 */
const checkEmailDuplicate = async (req, res, next) => {
    try {
        const { email } = req.body;
        console.log(`[REQUEST] POST /api/users/check-email - Email: ${email}`);

        if (!email || !String(email).trim()) {
            return res.status(400).json({
                success: false,
                message: 'Email is required'
            });
        }

        const normalizedEmail = String(email).trim().toLowerCase();
        const existingUser = await userService.findUserByEmail(normalizedEmail);

        if (existingUser) {
            console.log(`[DUPLICATE] Email already registered: ${normalizedEmail}`);
            return res.status(200).json({  // 200 for frontend consistency
                success: false,
                message: 'Email already registered'
            });
        }

        res.status(200).json({
            success: true,
            message: 'Email available'
        });
    } catch (error) {
        console.error(`[ERROR] checkEmailDuplicate: ${error.message}`);
        res.status(500).json({
            success: false,
            message: 'Server error checking email availability'
        });
    }
};

module.exports = {
    register,
    login,
    getAuthConfig,
    googleLogin,
    logout,
    validateToken,
    getProfile,
    updateProfile,
    changePassword,
    getAddresses,
    addAddress,
    removeAddress,
    getWishlist,
    addToWishlist,
    removeFromWishlist,
    requestEmailOtp,
    verifyEmailOtp,
    forgotPassword,
    resetPassword,
    checkEmailDuplicate
};
