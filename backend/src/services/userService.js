/**
 * User Service
 * Uses MySQL when available and falls back to JSON storage when the DB is offline.
 */

const bcrypt = require('bcryptjs');
const crypto = require('crypto');
const nodemailer = require('nodemailer');
const db = require('../config/db');
const dbService = require('./dbService');
const jsonDataService = require('./jsonDataService');
const otpService = require('./otpService');
const { sendMail } = require('../utils/mailer');
const { AppError } = require('../utils/AppError');
const { ensureDatabaseAvailability, isDbUnavailable } = require('../utils/dbAvailability');

const usersDB = dbService.users;
const emailVerificationsDB = dbService.emailVerifications;
const jsonUsersDB = jsonDataService.users;
const jsonEmailVerificationsDB = jsonDataService.emailVerifications;
const jsonProductsDB = jsonDataService.products;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const OTP_TTL_MS = 10 * 60 * 1000;
const PASSWORD_RESET_TTL_MS = 60 * 60 * 1000;

let jsonUsersReadyPromise = null;
let jsonEmailVerificationsReadyPromise = null;
let jsonProductsReadyPromise = null;
let fallbackLogged = false;
let mailTransporter = null;

function buildOtpDeliveryPayload(email, otpPayload, mailResult = {}) {
  const responseData = {
    email,
    expiresAt: otpPayload?.expiresAt || null,
    delivery: {
      sent: mailResult?.sent === true,
      skipped: mailResult?.skipped === true,
      reason: mailResult?.reason ? String(mailResult.reason) : null
    }
  };

  const debugOtp = otpService.getOtpForDebug(email);
  if (debugOtp) {
    responseData.debugOtp = debugOtp;
  }

  return responseData;
}

async function ensureJsonUsersReady() {
  if (!jsonUsersReadyPromise) {
    jsonUsersReadyPromise = jsonUsersDB.init().catch((error) => {
      jsonUsersReadyPromise = null;
      throw error;
    });
  }

  await jsonUsersReadyPromise;
}

function logFallback(error) {
  if (fallbackLogged) return;
  fallbackLogged = true;
  console.warn('[UserService] MySQL unavailable. Falling back to JSON data store.');
  if (error?.message) {
    console.warn(`[UserService] Fallback reason: ${error.message}`);
  }
}

async function withUserStore(primaryAction, fallbackAction) {
  if (!(await ensureDatabaseAvailability(db))) {
    logFallback(new Error('MySQL marked offline during startup'));
    await ensureJsonUsersReady();
    return fallbackAction();
  }

  try {
    return await primaryAction();
  } catch (error) {
    if (!isDbUnavailable(error)) {
      throw error;
    }

    logFallback(error);
    await ensureJsonUsersReady();
    return fallbackAction();
  }
}

async function findJsonUsersByFields(fields) {
  await ensureJsonUsersReady();
  return jsonUsersDB.findWhere((user) =>
    Object.entries(fields).every(([key, value]) => String(user?.[key] ?? '') === String(value))
  );
}

async function ensureJsonEmailVerificationsReady() {
  if (!jsonEmailVerificationsReadyPromise) {
    jsonEmailVerificationsReadyPromise = jsonEmailVerificationsDB.init().catch((error) => {
      jsonEmailVerificationsReadyPromise = null;
      throw error;
    });
  }

  await jsonEmailVerificationsReadyPromise;
}

async function ensureJsonProductsReady() {
  if (!jsonProductsReadyPromise) {
    jsonProductsReadyPromise = jsonProductsDB.init().catch((error) => {
      jsonProductsReadyPromise = null;
      throw error;
    });
  }

  await jsonProductsReadyPromise;
}

async function withEmailVerificationStore(primaryAction, fallbackAction) {
  if (!(await ensureDatabaseAvailability(db))) {
    logFallback(new Error('MySQL marked offline during startup'));
    await ensureJsonEmailVerificationsReady();
    return fallbackAction();
  }

  try {
    return await primaryAction();
  } catch (error) {
    if (!isDbUnavailable(error)) {
      throw error;
    }

    logFallback(error);
    await ensureJsonEmailVerificationsReady();
    return fallbackAction();
  }
}

async function findJsonEmailVerificationRecords(email) {
  await ensureJsonEmailVerificationsReady();
  const normalizedEmail = String(email || '').toLowerCase().trim();
  return jsonEmailVerificationsDB.findWhere(
    (record) => String(record?.email || '').toLowerCase().trim() === normalizedEmail
  );
}

async function runShadowWrite(label, writer) {
  try {
    return await writer();
  } catch (error) {
    console.warn(`[UserService] Shadow sync skipped for ${label}: ${error.message}`);
    return null;
  }
}

async function upsertJsonUserShadow(userRecord = {}, options = {}) {
  await ensureJsonUsersReady();

  const { allowCreate = true } = options;
  const desiredId = Number(userRecord?.id);
  const normalizedEmail = normalizeEmail(userRecord?.email);
  const existing = jsonUsersDB.findOneWhere((entry) => {
    const matchesId = Number.isInteger(desiredId) && desiredId > 0 && Number(entry?.id) === desiredId;
    const matchesEmail = normalizedEmail && normalizeEmail(entry?.email) === normalizedEmail;
    return matchesId || matchesEmail;
  });

  const createdAt = userRecord.created_at || userRecord.createdAt || existing?.created_at || existing?.createdAt || new Date().toISOString();
  const updatedAt = userRecord.updated_at || userRecord.updatedAt || new Date().toISOString();
  const fallbackUsername = normalizedEmail ? normalizedEmail.split('@')[0] : String(existing?.username || '').trim();
  const nextRecord = {
    ...(existing || {}),
    ...(Number.isInteger(desiredId) && desiredId > 0 ? { id: desiredId } : {}),
    ...(userRecord.name !== undefined ? { name: String(userRecord.name || '').trim() } : {}),
    ...(normalizedEmail ? { email: normalizedEmail } : {}),
    ...(userRecord.username !== undefined
      ? { username: String(userRecord.username || '').trim() || fallbackUsername }
      : existing?.username
        ? {}
        : fallbackUsername
          ? { username: fallbackUsername }
          : {}),
    ...(userRecord.phone !== undefined ? { phone: userRecord.phone ? String(userRecord.phone).trim() : null } : {}),
    ...(userRecord.password !== undefined ? { password: userRecord.password } : {}),
    ...(userRecord.role !== undefined ? { role: String(userRecord.role || 'user').trim() || 'user' } : existing?.role ? {} : { role: 'user' }),
    ...(userRecord.is_active !== undefined ? { is_active: normalizeBoolean(userRecord.is_active) } : existing ? {} : { is_active: true }),
    ...(userRecord.is_email_verified !== undefined ? { is_email_verified: normalizeBoolean(userRecord.is_email_verified) } : {}),
    ...(userRecord.last_login !== undefined ? { last_login: userRecord.last_login } : {}),
    ...(userRecord.resetToken !== undefined ? { resetToken: userRecord.resetToken } : {}),
    ...(userRecord.resetTokenExpires !== undefined ? { resetTokenExpires: userRecord.resetTokenExpires } : {}),
    created_at: createdAt,
    updated_at: updatedAt
  };

  if (existing) {
    return jsonUsersDB.update(existing.id, nextRecord);
  }

  if (!allowCreate) {
    return null;
  }

  const created = await jsonUsersDB.create(nextRecord);
  const needsIdentityFix = (
    (Number.isInteger(desiredId) && desiredId > 0 && Number(created?.id) !== desiredId) ||
    created?.created_at !== createdAt ||
    created?.updated_at !== updatedAt
  );

  if (!needsIdentityFix) {
    return created;
  }

  return jsonUsersDB.update(created.id, nextRecord);
}

function normalizeEmail(email) {
  return String(email || '').toLowerCase().trim();
}

function normalizeBoolean(value) {
  return value === true || value === 'true' || value === 1 || value === '1';
}

function normalizeOtp(otp) {
  return String(otp || '').replace(/\D/g, '').slice(0, 6);
}

function generateOtp() {
  return String(Math.floor(100000 + Math.random() * 900000));
}

function parseDate(value) {
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

function isRecordVerified(record) {
  return record?.verified === true || Number(record?.verified) === 1;
}

function isRecordExpired(record) {
  const expiresAt = parseDate(record?.expires_at);
  return !expiresAt || expiresAt.getTime() < Date.now();
}

function sortNewestFirst(records) {
  return [...records].sort((a, b) => {
    const aDate = parseDate(a?.created_at)?.getTime() || 0;
    const bDate = parseDate(b?.created_at)?.getTime() || 0;
    if (aDate !== bDate) return bDate - aDate;
    return Number(b?.id || 0) - Number(a?.id || 0);
  });
}

function buildPasswordResetToken() {
  const token = crypto.randomBytes(32).toString('hex');
  const tokenHash = crypto.createHash('sha256').update(token).digest('hex');
  const expiresAt = new Date(Date.now() + PASSWORD_RESET_TTL_MS);

  return {
    token,
    tokenHash,
    expiresAt
  };
}

function resolvePublicBaseUrl() {
  return (
    String(process.env.APP_URL || '').trim() ||
    String(process.env.PUBLIC_APP_URL || '').trim() ||
    String(process.env.FRONTEND_URL || '').trim() ||
    'http://localhost:5000'
  ).replace(/\/+$/, '');
}

function formatAddressRecord(record) {
  if (!record) return null;

  return {
    id: record.id,
    label: String(record.name || record.label || 'Home').trim() || 'Home',
    street: String(record.address_line1 || record.street || '').trim(),
    city: String(record.city || '').trim(),
    state: String(record.state || '').trim(),
    pincode: String(record.pincode || '').trim(),
    landmark: record.address_line2 || record.landmark || null,
    phone: record.phone || null,
    isDefault: normalizeBoolean(record.is_default ?? record.isDefault),
    createdAt: record.created_at || record.createdAt || null,
    updatedAt: record.updated_at || record.updatedAt || null
  };
}

function formatWishlistItem(record) {
  if (!record) return null;

  const categoryName = String(record.category_name || record.category || '').trim();
  return {
    id: record.wishlist_id || record.id,
    productId: record.product_id || String(record.product_db_id || record.productId || ''),
    productDbId: record.product_db_id || record.productDbId || null,
    name: record.name || '',
    description: record.description || '',
    price: Number(record.price || 0),
    discount: Number(record.discount || 0),
    stock: Number(record.stock || 0),
    unit: record.unit || 'piece',
    image: record.image || '',
    status: record.status || 'active',
    category: categoryName ? categoryName.toLowerCase() : '',
    category_name: categoryName,
    addedAt: record.added_at || record.created_at || record.createdAt || null
  };
}

function buildFallbackAddressPayload(address = {}) {
  const timestamp = new Date().toISOString();
  return {
    id: Date.now(),
    label: String(address.label || 'Home').trim() || 'Home',
    street: String(address.street || '').trim(),
    city: String(address.city || '').trim(),
    state: String(address.state || '').trim(),
    pincode: String(address.pincode || '').trim(),
    landmark: address.landmark ? String(address.landmark).trim() : null,
    phone: address.phone ? String(address.phone).trim() : null,
    isDefault: !!address.isDefault,
    createdAt: timestamp,
    updatedAt: timestamp
  };
}

async function deleteEmailVerificationRecords(email) {
  const normalizedEmail = normalizeEmail(email);
  return withEmailVerificationStore(
    async () => {
      await db.execute('DELETE FROM `email_verifications` WHERE email = ?', [normalizedEmail]);
      return true;
    },
    async () => {
      await jsonEmailVerificationsDB.deleteWhere(
        (record) => normalizeEmail(record?.email) === normalizedEmail
      );
      return true;
    }
  );
}

async function createEmailVerificationRecord(record) {
  return withEmailVerificationStore(
    () => emailVerificationsDB.create(record),
    () => jsonEmailVerificationsDB.create(record)
  );
}

async function listEmailVerificationRecords(email) {
  const normalizedEmail = normalizeEmail(email);
  return withEmailVerificationStore(
    () => emailVerificationsDB.findWhere({ email: normalizedEmail }),
    () => findJsonEmailVerificationRecords(normalizedEmail)
  );
}

async function markEmailVerificationRecordVerified(recordId) {
  return withEmailVerificationStore(
    async () => {
      await db.execute('UPDATE `email_verifications` SET verified = TRUE WHERE id = ?', [recordId]);
      return emailVerificationsDB.findById(recordId);
    },
    () => jsonEmailVerificationsDB.update(recordId, { verified: true })
  );
}

async function getMailTransporter() {
  if (mailTransporter) return mailTransporter;

  const host = String(process.env.EMAIL_HOST || '').trim();
  const port = Number(process.env.EMAIL_PORT || 587);
  const user = String(process.env.EMAIL_USER || '').trim();
  const pass = String(process.env.EMAIL_PASS || '').trim();

  if (!host || !user || !pass) {
    return null;
  }

  mailTransporter = nodemailer.createTransport({
    host,
    port,
    secure: process.env.EMAIL_SECURE === 'true' || port === 465,
    auth: {
      user,
      pass
    }
  });

  return mailTransporter;
}

async function dispatchOtpViaApi(email, otp) {
  const otpApiUrl = String(process.env.OTP_API_URL || '').trim();
  if (!otpApiUrl) return null;

  const headers = {
    'Content-Type': 'application/json'
  };

  const apiKey = String(process.env.OTP_API_KEY || '').trim();
  if (apiKey) {
    headers.Authorization = `Bearer ${apiKey}`;
  }

  const response = await fetch(otpApiUrl, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      email,
      otp,
      type: 'email_verification'
    })
  });

  const result = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new AppError(
      result?.message || `OTP delivery API failed with status ${response.status}`,
      502,
      'OtpDeliveryError'
    );
  }

  return result;
}

async function deliverEmailVerificationOtp(email, otp) {
  const apiResult = await dispatchOtpViaApi(email, otp);
  if (apiResult) {
    return {
      message: apiResult?.message || 'OTP sent successfully'
    };
  }

  const transporter = await getMailTransporter();
  if (transporter) {
    const from = String(process.env.EMAIL_FROM || process.env.EMAIL_USER || '').trim();
    await transporter.sendMail({
      from,
      to: email,
      subject: 'Your email verification OTP',
      text: `Your verification OTP is ${otp}. It will expire in 10 minutes.`,
      html: `<p>Your verification OTP is <strong>${otp}</strong>.</p><p>It will expire in 10 minutes.</p>`
    });

    return {
      message: 'OTP sent successfully'
    };
  }

  console.info(`[OTP][DEV] Email verification OTP for ${email}: ${otp}`);
  return {
    message: 'OTP generated successfully. Configure OTP_API_URL or SMTP settings to send real emails.'
  };
}

async function findJsonUserByIdentifier(identifier) {
  const normalized = String(identifier || '').trim();
  if (!normalized) return null;

  const email = normalized.toLowerCase();
  const matches = await findJsonUsersByFields({ email });
  if (matches[0]) return matches[0];

  if (!normalized.includes('@')) {
    const usernameMatches = await findJsonUsersByFields({ username: normalized });
    if (usernameMatches[0]) return usernameMatches[0];
  }

  return null;
}

class UserService {
  async createUser(userData) {
    const { name, email, password, phone, username, email_verified = false } = userData;
    const normalizedEmail = String(email || '').toLowerCase().trim();
    const safeName = String(name || '').trim();
    const generatedUsername = String(username || normalizedEmail.split('@')[0] || '').trim();

    if (!normalizedEmail) {
      throw new AppError('Email is required', 400, 'ValidationError');
    }

    if (!safeName) {
      throw new AppError('Name is required', 400, 'ValidationError');
    }

    if (!password || password.length < 8) {
      throw new AppError('Password must be at least 8 characters', 400, 'ValidationError');
    }

    const existingUsers = await withUserStore(
      () => usersDB.findWhere({ email: normalizedEmail }),
      () => findJsonUsersByFields({ email: normalizedEmail })
    );

    if (existingUsers.length > 0) {
      throw new AppError('User already exists with this email', 400, 'DuplicateError');
    }

    const hashedPassword = await bcrypt.hash(password, 12);

    const newUser = {
      name: safeName,
      username: generatedUsername,
      email: normalizedEmail,
      phone: phone ? String(phone).trim() : null,
      password: hashedPassword,
      is_email_verified: !!email_verified
    };

    // Safely create user (ignore missing username column during INSERT)
    try {
      return await withUserStore(
        async () => {
          const createdUser = await usersDB.create(newUser);
          await runShadowWrite('user create', () => upsertJsonUserShadow(createdUser));
          return createdUser;
        },
        () => jsonUsersDB.create(newUser)
      );
    } catch (error) {
      if (/unknown column.*username/i.test(String(error.message || ''))) {
        console.warn('[UserService] username column missing during createUser, omitting from MySQL INSERT');
        // Retry without username field
        const { username: omittedUsername, ...mysqlSafeUser } = newUser;
        return await withUserStore(
          async () => {
            const createdUser = await usersDB.create(mysqlSafeUser);
            await runShadowWrite('user create', () => upsertJsonUserShadow({
              ...createdUser,
              username: generatedUsername
            }));
            return createdUser;
          },
          () => jsonUsersDB.create(newUser)
        );
      }
      throw error;
    }
  }

  async findUserByEmailOrUsernameAsync(identifier) {
    const normalized = String(identifier || '').trim();
    if (!normalized) return null;

    return withUserStore(
      async () => {
        const emailMatch = await usersDB.findWhere({ email: normalized.toLowerCase() });
        let user = emailMatch[0] || null;

        if (!user && !normalized.includes('@')) {
          try {
            const usernameMatch = await usersDB.findWhere({ username: normalized });
            user = usernameMatch[0] || null;
          } catch (error) {
            // Gracefully handle missing username column
            if (/unknown column.*username/i.test(String(error.message || ''))) {
              console.warn('[UserService] username column missing, falling back to email-only login');
              return null; // No username match possible without column
            }
            throw error;
          }
        }

        // Generate username if missing (for JWT/frontend consistency)
        if (user && !user.username) {
          user.username = normalized.includes('@') 
            ? normalized.split('@')[0].toLowerCase() 
            : normalized;
        }

        return user || null;
      },
      () => findJsonUserByIdentifier(normalized)
    );
  }

  async findUserByIdAsync(userId) {
    return withUserStore(
      () => usersDB.findById(userId),
      () => jsonUsersDB.findById(userId)
    );
  }

  async validatePassword(identifier, password) {
    let user;
    if (typeof identifier === 'number') {
      user = await this.findUserByIdAsync(identifier);
    } else {
      user = await this.findUserByEmailOrUsernameAsync(identifier);
    }

    if (!user) return false;
    return bcrypt.compare(password, user.password);
  }

  sanitizeUser(user) {
    if (!user) return null;
    const { password, ...safeUser } = user;
    return safeUser;
  }

  async markLastLogin(userId) {
    const timestamp = new Date().toISOString();

    try {
      await withUserStore(
        async () => {
          const updatedUser = await usersDB.update(userId, { last_login: timestamp });
          await runShadowWrite('last login', () => upsertJsonUserShadow({
            id: userId,
            email: updatedUser?.email,
            last_login: timestamp,
            updated_at: timestamp
          }, { allowCreate: false }));
        },
        () => jsonUsersDB.update(userId, { last_login: timestamp })
      );
    } catch (error) {
      if (!/unknown column/i.test(String(error.message || ''))) {
        throw error;
      }
    }
  }

  async findUserById(userId) {
    return this.findUserByIdAsync(userId);
  }

  async updateUser(userId, updates) {
    const allowedFields = new Set(['name', 'email', 'phone']);
    const safeUpdates = {};

    Object.keys(updates || {}).forEach((key) => {
      if (allowedFields.has(key)) safeUpdates[key] = updates[key];
    });

    if (typeof safeUpdates.email === 'string') {
      safeUpdates.email = safeUpdates.email.toLowerCase().trim();
    }

    if (typeof safeUpdates.phone === 'string') {
      safeUpdates.phone = safeUpdates.phone.trim() || null;
    }

    if (Object.keys(safeUpdates).length === 0) {
      return this.findUserByIdAsync(userId);
    }

    return withUserStore(
      async () => {
        const updatedUser = await usersDB.update(userId, safeUpdates);
        await runShadowWrite('user profile', () => upsertJsonUserShadow({
          id: userId,
          ...(updatedUser || {}),
          ...safeUpdates,
          updated_at: new Date().toISOString()
        }));
        return updatedUser;
      },
      () => jsonUsersDB.update(userId, safeUpdates)
    );
  }

  async updatePassword(userId, newPassword) {
    const hashedPassword = await bcrypt.hash(newPassword, 12);
    const timestamp = new Date().toISOString();

    await withUserStore(
      async () => {
        await usersDB.update(userId, { password: hashedPassword });
        await runShadowWrite('password update', () => upsertJsonUserShadow({
          id: userId,
          password: hashedPassword,
          updated_at: timestamp
        }, { allowCreate: false }));
      },
      () => jsonUsersDB.update(userId, { password: hashedPassword })
    );
  }

  /**
   * Check if user exists by normalized email
   * Reuses exact createUser duplicate check logic
   */
  async findUserByEmail(email) {
    const normalizedEmail = String(email || '').toLowerCase().trim();
    if (!normalizedEmail) {
      return null;
    }

    const existingUsers = await withUserStore(
      () => usersDB.findWhere({ email: normalizedEmail }),
      () => findJsonUsersByFields({ email: normalizedEmail })
    );

    return existingUsers.length > 0 ? existingUsers[0] : null;
  }

  async ensureUserExists(userId) {
    const numericUserId = Number(userId);
    if (!Number.isInteger(numericUserId) || numericUserId <= 0) {
      throw new AppError('Invalid user id', 400, 'ValidationError');
    }

    const user = await this.findUserByIdAsync(numericUserId);
    if (!user) {
      throw new AppError('User not found', 404, 'NotFoundError');
    }

    return {
      user,
      numericUserId
    };
  }

  async listAddresses(userId) {
    const { numericUserId } = await this.ensureUserExists(userId);

    return withUserStore(
      async () => {
        const [rows] = await db.execute(
          `SELECT
              id,
              name,
              address_line1,
              address_line2,
              city,
              state,
              pincode,
              phone,
              is_default,
              created_at,
              updated_at
           FROM addresses
           WHERE user_id = ?
           ORDER BY is_default DESC, updated_at DESC, id DESC`,
          [numericUserId]
        );

        return rows.map(formatAddressRecord);
      },
      async () => {
        const user = await jsonUsersDB.findById(numericUserId);
        const addresses = Array.isArray(user?.addresses) ? user.addresses : [];
        return addresses.map(formatAddressRecord);
      }
    );
  }

  async addAddress(userId, addressInput = {}) {
    const { numericUserId } = await this.ensureUserExists(userId);
    const label = String(addressInput.label || 'Home').trim() || 'Home';
    const street = String(addressInput.street || '').trim();
    const city = String(addressInput.city || '').trim();
    const state = String(addressInput.state || '').trim();
    const pincode = String(addressInput.pincode || '').trim();
    const landmark = addressInput.landmark ? String(addressInput.landmark).trim() : null;
    const phone = addressInput.phone ? String(addressInput.phone).trim() : null;

    if (!street || !city || !pincode) {
      throw new AppError('Street, city and pincode are required', 400, 'ValidationError');
    }

    return withUserStore(
      async () => {
        const [existingRows] = await db.execute(
          'SELECT id FROM addresses WHERE user_id = ? ORDER BY id ASC',
          [numericUserId]
        );
        const shouldBeDefault = Boolean(addressInput.isDefault) || existingRows.length === 0;

        if (shouldBeDefault) {
          await db.execute('UPDATE addresses SET is_default = FALSE WHERE user_id = ?', [numericUserId]);
        }

        await db.execute(
          `INSERT INTO addresses (
              user_id,
              name,
              address_line1,
              address_line2,
              city,
              state,
              pincode,
              phone,
              is_default
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [numericUserId, label, street, landmark, city, state || null, pincode, phone, shouldBeDefault]
        );

        return this.listAddresses(numericUserId);
      },
      async () => {
        const user = await jsonUsersDB.findById(numericUserId);
        if (!user) {
          throw new AppError('User not found', 404, 'NotFoundError');
        }

        const addresses = Array.isArray(user.addresses) ? [...user.addresses] : [];
        const nextAddress = buildFallbackAddressPayload({
          label,
          street,
          city,
          state,
          pincode,
          landmark,
          phone,
          isDefault: Boolean(addressInput.isDefault) || addresses.length === 0
        });

        if (nextAddress.isDefault) {
          addresses.forEach((entry) => {
            entry.isDefault = false;
            entry.updatedAt = new Date().toISOString();
          });
        }

        addresses.unshift(nextAddress);
        await jsonUsersDB.update(numericUserId, { addresses });
        return addresses.map(formatAddressRecord);
      }
    );
  }

  async removeAddress(userId, addressId) {
    const { numericUserId } = await this.ensureUserExists(userId);
    const numericAddressId = Number(addressId);

    if (!Number.isInteger(numericAddressId) || numericAddressId <= 0) {
      throw new AppError('Invalid address id', 400, 'ValidationError');
    }

    return withUserStore(
      async () => {
        const [rows] = await db.execute(
          'SELECT id, is_default FROM addresses WHERE id = ? AND user_id = ? LIMIT 1',
          [numericAddressId, numericUserId]
        );

        if (rows.length === 0) {
          throw new AppError('Address not found', 404, 'NotFoundError');
        }

        await db.execute('DELETE FROM addresses WHERE id = ? AND user_id = ?', [
          numericAddressId,
          numericUserId
        ]);

        const [remaining] = await db.execute(
          'SELECT id, is_default FROM addresses WHERE user_id = ? ORDER BY updated_at DESC, id DESC',
          [numericUserId]
        );

        if (normalizeBoolean(rows[0].is_default) && remaining.length > 0) {
          const hasDefault = remaining.some((entry) => normalizeBoolean(entry.is_default));
          if (!hasDefault) {
            await db.execute('UPDATE addresses SET is_default = TRUE WHERE id = ?', [remaining[0].id]);
          }
        }

        return this.listAddresses(numericUserId);
      },
      async () => {
        const user = await jsonUsersDB.findById(numericUserId);
        if (!user) {
          throw new AppError('User not found', 404, 'NotFoundError');
        }

        const addresses = Array.isArray(user.addresses) ? [...user.addresses] : [];
        const index = addresses.findIndex((entry) => Number(entry?.id) === numericAddressId);

        if (index === -1) {
          throw new AppError('Address not found', 404, 'NotFoundError');
        }

        const [removed] = addresses.splice(index, 1);
        if (removed?.isDefault && addresses.length > 0 && !addresses.some((entry) => entry?.isDefault)) {
          addresses[0].isDefault = true;
          addresses[0].updatedAt = new Date().toISOString();
        }

        await jsonUsersDB.update(numericUserId, { addresses });
        return addresses.map(formatAddressRecord);
      }
    );
  }

  async listWishlist(userId) {
    const { numericUserId } = await this.ensureUserExists(userId);

    return withUserStore(
      async () => {
        const [rows] = await db.execute(
          `SELECT
              w.id AS wishlist_id,
              w.created_at AS added_at,
              p.id AS product_db_id,
              p.product_id,
              p.name,
              p.description,
              p.price,
              p.discount,
              p.stock,
              p.unit,
              p.image,
              p.status,
              c.name AS category_name
           FROM wishlists w
           INNER JOIN products p ON p.id = w.product_id
           LEFT JOIN categories c ON c.id = p.category_id
           WHERE w.user_id = ?
           ORDER BY w.created_at DESC, w.id DESC`,
          [numericUserId]
        );

        return rows.map(formatWishlistItem);
      },
      async () => {
        await ensureJsonProductsReady();
        const user = await jsonUsersDB.findById(numericUserId);
        const wishlistEntries = Array.isArray(user?.wishlist) ? user.wishlist : [];
        const products = await jsonProductsDB.findAll();

        return wishlistEntries
          .map((entry, index) => {
            const identifier = typeof entry === 'object'
              ? String(entry?.productId || entry?.product_id || entry?.id || '').trim()
              : String(entry || '').trim();
            if (!identifier) return null;

            const product = products.find((candidate) =>
              String(candidate?.productId || '').trim() === identifier ||
              String(candidate?.id || '').trim() === identifier
            );

            if (!product) {
              return {
                id: identifier,
                productId: identifier,
                productDbId: null,
                name: '',
                description: '',
                price: 0,
                discount: 0,
                stock: 0,
                unit: 'piece',
                image: '',
                status: 'inactive',
                category: '',
                category_name: '',
                addedAt: typeof entry === 'object' ? entry?.addedAt || null : null
              };
            }

            return formatWishlistItem({
              wishlist_id: typeof entry === 'object' ? entry?.id || index + 1 : index + 1,
              added_at: typeof entry === 'object' ? entry?.addedAt || null : null,
              product_db_id: product.id,
              product_id: product.productId || String(product.id),
              name: product.name,
              description: product.description,
              price: product.price,
              discount: product.discount || 0,
              stock: product.stock || 0,
              unit: product.unit || 'piece',
              image: product.image,
              status: product.status || 'active',
              category_name: product.category || ''
            });
          })
          .filter(Boolean);
      }
    );
  }

  async addToWishlist(userId, productIdentifier) {
    const { numericUserId } = await this.ensureUserExists(userId);
    const normalizedProductIdentifier = String(productIdentifier || '').trim();

    if (!normalizedProductIdentifier) {
      throw new AppError('Product ID is required', 400, 'ValidationError');
    }

    return withUserStore(
      async () => {
        const [products] = await db.execute(
          'SELECT id, product_id FROM products WHERE CAST(id AS CHAR) = ? OR product_id = ? LIMIT 1',
          [normalizedProductIdentifier, normalizedProductIdentifier]
        );

        if (products.length === 0) {
          throw new AppError('Product not found', 404, 'NotFoundError');
        }

        const targetProductId = products[0].id;
        const [existing] = await db.execute(
          'SELECT id FROM wishlists WHERE user_id = ? AND product_id = ? LIMIT 1',
          [numericUserId, targetProductId]
        );

        if (existing.length === 0) {
          await db.execute('INSERT INTO wishlists (user_id, product_id) VALUES (?, ?)', [
            numericUserId,
            targetProductId
          ]);
        }

        return this.listWishlist(numericUserId);
      },
      async () => {
        await ensureJsonProductsReady();
        const user = await jsonUsersDB.findById(numericUserId);
        if (!user) {
          throw new AppError('User not found', 404, 'NotFoundError');
        }

        const products = await jsonProductsDB.findAll();
        const matchedProduct = products.find((candidate) =>
          String(candidate?.productId || '').trim() === normalizedProductIdentifier ||
          String(candidate?.id || '').trim() === normalizedProductIdentifier
        );

        if (!matchedProduct) {
          throw new AppError('Product not found', 404, 'NotFoundError');
        }

        const normalizedStoredId = String(matchedProduct.productId || matchedProduct.id).trim();
        const wishlist = Array.isArray(user.wishlist) ? [...user.wishlist] : [];
        const alreadyPresent = wishlist.some((entry) => {
          const identifier = typeof entry === 'object'
            ? String(entry?.productId || entry?.product_id || entry?.id || '').trim()
            : String(entry || '').trim();
          return identifier === normalizedStoredId;
        });

        if (!alreadyPresent) {
          wishlist.unshift({
            id: Date.now(),
            productId: normalizedStoredId,
            addedAt: new Date().toISOString()
          });
          await jsonUsersDB.update(numericUserId, { wishlist });
        }

        return this.listWishlist(numericUserId);
      }
    );
  }

  async removeFromWishlist(userId, productIdentifier) {
    const { numericUserId } = await this.ensureUserExists(userId);
    const normalizedProductIdentifier = String(productIdentifier || '').trim();

    if (!normalizedProductIdentifier) {
      throw new AppError('Product ID is required', 400, 'ValidationError');
    }

    return withUserStore(
      async () => {
        await db.execute(
          `DELETE w
           FROM wishlists w
           INNER JOIN products p ON p.id = w.product_id
           WHERE w.user_id = ?
             AND (CAST(p.id AS CHAR) = ? OR p.product_id = ?)`,
          [numericUserId, normalizedProductIdentifier, normalizedProductIdentifier]
        );

        return this.listWishlist(numericUserId);
      },
      async () => {
        const user = await jsonUsersDB.findById(numericUserId);
        if (!user) {
          throw new AppError('User not found', 404, 'NotFoundError');
        }

        const wishlist = Array.isArray(user.wishlist) ? [...user.wishlist] : [];
        const filteredWishlist = wishlist.filter((entry) => {
          const identifier = typeof entry === 'object'
            ? String(entry?.productId || entry?.product_id || entry?.id || '').trim()
            : String(entry || '').trim();
          return identifier !== normalizedProductIdentifier;
        });

        await jsonUsersDB.update(numericUserId, { wishlist: filteredWishlist });
        return this.listWishlist(numericUserId);
      }
    );
  }

  async requestPasswordReset(email) {
    const normalizedEmail = normalizeEmail(email);
    if (!EMAIL.test(normalizedEmail)) {
      throw new AppError('Please provide a valid email address', 400, 'ValidationError');
    }

    const user = await this.findUserByEmail(normalizedEmail);
    const genericResponse = {
      message: 'If an account exists with this email, a reset link will be sent.'
    };

    if (!user) {
      return genericResponse;
    }

    const resetPayload = buildPasswordResetToken();

    await withUserStore(
      async () => {
        await db.execute(
          'UPDATE users SET password_reset_token = ?, password_reset_expires_at = ? WHERE id = ?',
          [resetPayload.tokenHash, resetPayload.expiresAt, user.id]
        );
        await runShadowWrite('password reset token', () => upsertJsonUserShadow({
          id: user.id,
          email: normalizedEmail,
          resetToken: resetPayload.tokenHash,
          resetTokenExpires: resetPayload.expiresAt.toISOString(),
          updated_at: new Date().toISOString()
        }, { allowCreate: false }));
      },
      () =>
        jsonUsersDB.update(user.id, {
          resetToken: resetPayload.tokenHash,
          resetTokenExpires: resetPayload.expiresAt.toISOString()
        })
    );

    const resetUrl = `${resolvePublicBaseUrl()}/reset-password?token=${encodeURIComponent(resetPayload.token)}`;
    try {
      const mailResult = await sendMail({
        to: normalizedEmail,
        subject: 'Reset your password',
        text: `Use this link to reset your password: ${resetUrl}`,
        html: `<p>Use this link to reset your password:</p><p><a href="${resetUrl}">${resetUrl}</a></p>`
      });

      if (!mailResult?.sent) {
        console.info(`[RESET][DEV] Password reset token for ${normalizedEmail}: ${resetPayload.token}`);
      }
    } catch (error) {
      console.error(`[UserService] Password reset email failed: ${error.message}`);
      if (process.env.NODE_ENV === 'production') {
        throw new AppError('Unable to send reset email right now', 502, 'OtpDeliveryError');
      }
      console.info(`[RESET][DEV] Password reset token for ${normalizedEmail}: ${resetPayload.token}`);
    }

    return {
      ...genericResponse,
      resetToken: resetPayload.token
    };
  }

  async resetPassword(resetToken, newPassword) {
    const normalizedToken = String(resetToken || '').trim();
    if (!normalizedToken) {
      throw new AppError('Reset token is required', 400, 'ValidationError');
    }

    if (!newPassword || newPassword.length < 8) {
      throw new AppError('Password must be at least 8 characters long', 400, 'ValidationError');
    }

    const tokenHash = crypto.createHash('sha256').update(normalizedToken).digest('hex');
    const hashedPassword = await bcrypt.hash(newPassword, 12);

    return withUserStore(
      async () => {
        const [rows] = await db.execute(
          `SELECT id
           FROM users
           WHERE password_reset_token = ?
             AND password_reset_expires_at IS NOT NULL
             AND password_reset_expires_at > NOW()
           LIMIT 1`,
          [tokenHash]
        );

        if (rows.length === 0) {
          throw new AppError('Invalid or expired reset token', 400, 'AuthError');
        }

        await db.execute(
          `UPDATE users
           SET password = ?,
               password_reset_token = NULL,
               password_reset_expires_at = NULL
           WHERE id = ?`,
          [hashedPassword, rows[0].id]
        );

        await runShadowWrite('password reset completion', () => upsertJsonUserShadow({
          id: rows[0].id,
          password: hashedPassword,
          resetToken: null,
          resetTokenExpires: null,
          updated_at: new Date().toISOString()
        }, { allowCreate: false }));

        return {
          message: 'Password reset successfully'
        };
      },
      async () => {
        const users = await jsonUsersDB.findAll();
        const matchedUser = users.find((entry) => {
          const expiresAt = parseDate(entry?.resetTokenExpires);
          return entry?.resetToken === tokenHash && expiresAt && expiresAt.getTime() > Date.now();
        });

        if (!matchedUser) {
          throw new AppError('Invalid or expired reset token', 400, 'AuthError');
        }

        await jsonUsersDB.update(matchedUser.id, {
          password: hashedPassword,
          resetToken: null,
          resetTokenExpires: null
        });

        return {
          message: 'Password reset successfully'
        };
      }
    );
  }

  async loginWithGoogleIdToken() {
    throw new AppError('Google login is not configured for this server yet', 501, 'NotImplementedError');
  }

  async requestEmailVerificationOtp(email) {
    const normalizedEmail = otpService.normalizeEmail(email);
    if (!EMAIL.test(normalizedEmail)) {
      throw new AppError('Please provide a valid email address', 400, 'ValidationError');
    }

    let otpPayload;
    try {
      otpPayload = otpService.generateOtpForEmail(normalizedEmail);
    } catch (error) {
      throw new AppError(error?.message || 'Unable to generate OTP', 400, 'ValidationError');
    }

    try {
      const mailResult = await sendMail({
        to: normalizedEmail,
        subject: 'Your email verification OTP',
        text: `Your verification OTP is ${otpPayload.otp}. It will expire in 5 minutes.`,
        html: `<p>Your verification OTP is <strong>${otpPayload.otp}</strong>.</p><p>It will expire in 5 minutes.</p>`
      });

      if (!mailResult?.sent) {
        console.info(`[OTP][DEV] Email verification OTP for ${normalizedEmail}: ${otpPayload.otp}`);
      }

      if (!mailResult?.sent && process.env.NODE_ENV === 'production') {
        otpService.clearOtp(normalizedEmail);
        throw new AppError(
          mailResult?.reason || 'Email delivery is not configured on this server.',
          503,
          'OtpDeliveryError'
        );
      }

      return {
        message: mailResult?.sent
          ? 'OTP sent successfully'
          : 'OTP generated, but email delivery is not configured on this server.',
        data: buildOtpDeliveryPayload(normalizedEmail, otpPayload, mailResult)
      };
    } catch (error) {
      if (process.env.NODE_ENV !== 'production') {
        console.warn(`[OTP][DEV] Email delivery failed for ${normalizedEmail}: ${error?.message || 'unknown error'}`);
        const mailResult = {
          sent: false,
          skipped: false,
          reason: error?.message || 'Unknown email delivery error'
        };

        return {
          message: 'OTP generated, but email delivery failed in local mode.',
          data: buildOtpDeliveryPayload(normalizedEmail, otpPayload, mailResult)
        };
      }

      otpService.clearOtp(normalizedEmail);
      throw new AppError(
        error?.message || 'Unable to send OTP right now',
        502,
        'OtpDeliveryError'
      );
    }
  }

  async verifyEmailOtp(email, otp) {
    const normalizedEmail = otpService.normalizeEmail(email);
    const normalizedOtp = normalizeOtp(otp);

    if (!EMAIL.test(normalizedEmail)) {
      throw new AppError('Please provide a valid email address', 400, 'ValidationError');
    }

    try {
      otpService.verifyOtpForEmail(normalizedEmail, normalizedOtp);
    } catch (error) {
      throw new AppError(error?.message || 'Invalid OTP', 400, 'ValidationError');
    }

    await this.setVerified(normalizedEmail);

    return {
      message: 'Email verified successfully',
      data: {
        email: normalizedEmail,
        verified: true
      }
    };
  }

  async hasVerifiedEmailOtp(email) {
    try {
      return otpService.hasVerifiedOtp(email);
    } catch (_) {
      return false;
    }
  }

  async clearEmailVerificationOtp(email) {
    otpService.clearOtp(email);
  }

  async setVerified(email) {
    const normalizedEmail = String(email || '').toLowerCase().trim();
    const users = await withUserStore(
      () => usersDB.findWhere({ email: normalizedEmail }),
      () => findJsonUsersByFields({ email: normalizedEmail })
    );

    if (users.length === 0) return false;

    const userId = users[0].id;
    const timestamp = new Date().toISOString();
    try {
      await withUserStore(
        async () => {
          const updatedUser = await usersDB.update(userId, { is_email_verified: true });
          await runShadowWrite('email verification', () => upsertJsonUserShadow({
            id: userId,
            email: normalizedEmail,
            ...(updatedUser || {}),
            is_email_verified: true,
            updated_at: timestamp
          }, { allowCreate: false }));
        },
        () => jsonUsersDB.update(userId, { is_email_verified: true })
      );
    } catch (error) {
      if (!/unknown column/i.test(String(error.message || ''))) {
        throw error;
      }
    }

    return true;
  }
}

module.exports = new UserService();
module.exports.UserService = UserService;
