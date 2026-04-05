const db = require('../config/db');
const jsonDataService = require('./jsonDataService');
const { ensureDatabaseAvailability, isDbUnavailable } = require('../utils/dbAvailability');

const jsonCouponsDB = jsonDataService.coupons;
let jsonCouponsReadyPromise = null;

function createHttpError(statusCode, message) {
  const error = new Error(message);
  error.statusCode = statusCode;
  return error;
}

const normalizeBoolean = (value) => value === true || value === 1 || value === '1' || value === 'true';

async function ensureJsonCouponsReady() {
  if (!jsonCouponsReadyPromise) {
    jsonCouponsReadyPromise = jsonCouponsDB.init().catch((error) => {
      jsonCouponsReadyPromise = null;
      throw error;
    });
  }

  await jsonCouponsReadyPromise;
}

async function runShadowWrite(label, writer) {
  try {
    return await writer();
  } catch (error) {
    console.warn(`[Coupons] Shadow sync skipped for ${label}: ${error.message}`);
    return null;
  }
}

async function upsertJsonCouponShadow(couponRecord = {}) {
  await ensureJsonCouponsReady();

  const desiredId = String(couponRecord?.id ?? '').trim();
  const couponCode = String(couponRecord?.code || '').trim().toUpperCase();
  const existing = jsonCouponsDB.findOneWhere((entry) => {
    const matchesId = desiredId && String(entry?.id ?? '') === desiredId;
    const matchesCode = couponCode && String(entry?.code || '').trim().toUpperCase() === couponCode;
    return matchesId || matchesCode;
  });

  const nextRecord = {
    ...(existing || {}),
    ...couponRecord,
    ...(desiredId ? { id: couponRecord.id } : {}),
    ...(couponCode ? { code: couponCode } : {}),
    created_at: couponRecord.created_at || couponRecord.createdAt || existing?.created_at || existing?.createdAt || new Date().toISOString(),
    updated_at: couponRecord.updated_at || couponRecord.updatedAt || new Date().toISOString()
  };

  if (existing) {
    return jsonCouponsDB.update(existing.id, nextRecord);
  }

  const created = await jsonCouponsDB.create(nextRecord);
  const needsIdentityFix = (
    (desiredId && String(created?.id ?? '') !== desiredId) ||
    created?.created_at !== nextRecord.created_at ||
    created?.updated_at !== nextRecord.updated_at
  );

  if (!needsIdentityFix) {
    return created;
  }

  return jsonCouponsDB.update(created.id, nextRecord);
}

async function removeJsonCouponShadow(couponId) {
  await ensureJsonCouponsReady();
  const existing = jsonCouponsDB.findOneWhere((entry) => String(entry?.id ?? '') === String(couponId || '').trim());
  if (!existing) {
    return false;
  }

  await jsonCouponsDB.delete(existing.id);
  return true;
}

async function withCouponFallback(primaryAction, fallbackAction) {
  if (!(await ensureDatabaseAvailability(db))) {
    await ensureJsonCouponsReady();
    return fallbackAction();
  }

  try {
    return await primaryAction();
  } catch (error) {
    if (!isDbUnavailable(error)) {
      throw error;
    }

    await ensureJsonCouponsReady();
    return fallbackAction();
  }
}

function parseDateValue(value) {
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

function compareNewestFirst(a, b) {
  const first = parseDateValue(a?.created_at || a?.createdAt || a?.updated_at || a?.updatedAt)?.getTime() || 0;
  const second = parseDateValue(b?.created_at || b?.createdAt || b?.updated_at || b?.updatedAt)?.getTime() || 0;
  return second - first;
}

function normalizeCouponRecord(coupon = {}) {
  return {
    id: Number(coupon.id || 0),
    code: String(coupon.code || '').trim().toUpperCase(),
    type: String(coupon.type || 'fixed').trim().toLowerCase() === 'percentage' ? 'percentage' : 'fixed',
    value: Number(coupon.value || 0),
    min_order_amount: Number(coupon.min_order_amount ?? coupon.minOrder ?? 0),
    usage_limit: coupon.usage_limit == null || coupon.usage_limit === '' ? null : Number(coupon.usage_limit),
    usage_count: Number(coupon.usage_count ?? coupon.usageCount ?? 0),
    expiry_date: coupon.expiry_date || coupon.expiry || null,
    is_active: normalizeBoolean(coupon.is_active ?? (coupon.status === 'active')),
    created_at: coupon.created_at || coupon.createdAt || null,
    updated_at: coupon.updated_at || coupon.updatedAt || null
  };
}

function sortCoupons(coupons = []) {
  return [...coupons]
    .map(normalizeCouponRecord)
    .sort((a, b) => {
      const activeDiff = Number(b.is_active) - Number(a.is_active);
      if (activeDiff !== 0) {
        return activeDiff;
      }
      return compareNewestFirst(a, b);
    });
}

function getCouponExpiryEnd(value) {
  const date = parseDateValue(value);
  if (!date) return null;
  date.setHours(23, 59, 59, 999);
  return date;
}

function getCouponValidationFailure(coupon, subtotal) {
  if (!coupon) {
    return 'Coupon not found.';
  }

  if (!coupon.is_active) {
    return 'Coupon is inactive.';
  }

  const expiry = getCouponExpiryEnd(coupon.expiry_date);
  if (expiry && expiry.getTime() < Date.now()) {
    return 'Coupon has expired.';
  }

  if (coupon.usage_limit != null && coupon.usage_count >= coupon.usage_limit) {
    return 'Coupon usage limit has been reached.';
  }

  if (Number(subtotal || 0) < Number(coupon.min_order_amount || 0)) {
    return `Minimum order amount for ${coupon.code} is Rs.${Math.round(coupon.min_order_amount || 0)}.`;
  }

  return '';
}

function computeCouponDiscount(coupon, subtotal) {
  const normalizedSubtotal = Number(subtotal || 0);
  if (!coupon || normalizedSubtotal <= 0) {
    return 0;
  }

  const rawDiscount = coupon.type === 'percentage'
    ? (normalizedSubtotal * Number(coupon.value || 0)) / 100
    : Number(coupon.value || 0);

  return Math.max(0, Math.min(normalizedSubtotal, Number(rawDiscount.toFixed(2))));
}

async function getCouponByCode(code) {
  const normalizedCode = String(code || '').trim().toUpperCase();
  if (!normalizedCode) {
    return null;
  }

  const coupon = await withCouponFallback(async () => {
    const [rows] = await db.execute(
      `SELECT
         id,
         code,
         type,
         value,
         min_order_amount,
         usage_limit,
         usage_count,
         expiry_date,
         is_active,
         created_at,
         updated_at
       FROM coupons
       WHERE code = ?
       LIMIT 1`,
      [normalizedCode]
    );
    return rows[0] || null;
  }, async () => (
    jsonCouponsDB.findOneWhere((entry) => String(entry?.code || '').trim().toUpperCase() === normalizedCode) || null
  ));

  return coupon ? normalizeCouponRecord(coupon) : null;
}

async function getCouponById(id) {
  const normalizedId = String(id || '').trim();
  if (!normalizedId) {
    return null;
  }

  const coupon = await withCouponFallback(async () => {
    const [rows] = await db.execute(
      `SELECT
         id,
         code,
         type,
         value,
         min_order_amount,
         usage_limit,
         usage_count,
         expiry_date,
         is_active,
         created_at,
         updated_at
       FROM coupons
       WHERE id = ?
       LIMIT 1`,
      [normalizedId]
    );
    return rows[0] || null;
  }, async () => (
    jsonCouponsDB.findOneWhere((entry) => String(entry?.id ?? '') === normalizedId) || null
  ));

  return coupon ? normalizeCouponRecord(coupon) : null;
}

async function listCoupons({ activeOnly = false } = {}) {
    const coupons = await withCouponFallback(async () => {
    let query = `
      SELECT
        id,
        code,
        type,
        value,
        min_order_amount,
        usage_limit,
        usage_count,
        expiry_date,
        is_active,
        created_at,
        updated_at
      FROM coupons
    `;
    const params = [];

        if (activeOnly) {
            query += ' WHERE is_active = TRUE AND (expiry_date IS NULL OR expiry_date >= CURDATE())';
        }

    query += ' ORDER BY is_active DESC, created_at DESC';
    const [rows] = await db.execute(query, params);
    return rows;
    }, async () => {
        const all = await jsonCouponsDB.findAll();
        return activeOnly
            ? all.filter((entry) => {
                if (!normalizeBoolean(entry?.is_active ?? (entry?.status === 'active'))) {
                    return false;
                }
                const expiry = getCouponExpiryEnd(entry?.expiry_date || entry?.expiry);
                return !expiry || expiry.getTime() >= Date.now();
            })
            : all;
    });

  return sortCoupons(coupons);
}

function normalizeCouponPayload(payload = {}) {
  const code = String(payload.code || '').trim().toUpperCase();
  const type = String(payload.type || 'fixed').trim().toLowerCase() === 'percentage' ? 'percentage' : 'fixed';
  const value = Number(payload.value || 0);
  const minOrderAmount = Number(payload.min_order_amount ?? payload.minOrder ?? 0);
  const usageLimit = payload.usage_limit == null || payload.usage_limit === ''
    ? null
    : Math.max(0, Math.round(Number(payload.usage_limit)));
  const expiryDate = String(payload.expiry_date || payload.expiry || '').trim() || null;
  const isActive = payload.is_active == null
    ? true
    : normalizeBoolean(payload.is_active);

  return {
    code,
    type,
    value,
    min_order_amount: minOrderAmount,
    usage_limit: usageLimit,
    expiry_date: expiryDate,
    is_active: isActive
  };
}

function validateCouponPayload(payload) {
  if (!/^[A-Z0-9_-]{3,20}$/.test(payload.code)) {
    throw createHttpError(400, 'Coupon code must be 3 to 20 characters and use only letters, numbers, hyphen, or underscore.');
  }

  if (!['fixed', 'percentage'].includes(payload.type)) {
    throw createHttpError(400, 'Coupon type must be fixed or percentage.');
  }

  if (!Number.isFinite(payload.value) || payload.value <= 0) {
    throw createHttpError(400, 'Coupon value must be greater than 0.');
  }

  if (payload.type === 'percentage' && payload.value > 100) {
    throw createHttpError(400, 'Percentage coupons cannot exceed 100%.');
  }

  if (!Number.isFinite(payload.min_order_amount) || payload.min_order_amount < 0) {
    throw createHttpError(400, 'Minimum order amount must be 0 or greater.');
  }

  if (payload.usage_limit != null && (!Number.isInteger(payload.usage_limit) || payload.usage_limit < 0)) {
    throw createHttpError(400, 'Usage limit must be a whole number.');
  }

  if (payload.expiry_date) {
    const parsedExpiry = parseDateValue(payload.expiry_date);
    if (!parsedExpiry) {
      throw createHttpError(400, 'Expiry date is invalid.');
    }
  }
}

async function ensureCouponCodeAvailable(code, excludeId = null) {
  const normalizedCode = String(code || '').trim().toUpperCase();
  if (!normalizedCode) {
    throw createHttpError(400, 'Coupon code is required.');
  }

  const existing = await getCouponByCode(normalizedCode);
  if (existing && String(existing.id) !== String(excludeId || '')) {
    throw createHttpError(409, 'Coupon code already exists.');
  }
}

async function saveCoupon(payload, couponId = null) {
  const normalizedPayload = normalizeCouponPayload(payload);
  validateCouponPayload(normalizedPayload);
  await ensureCouponCodeAvailable(normalizedPayload.code, couponId);

  if (couponId) {
    const existing = await getCouponById(couponId);
    if (!existing) {
      throw createHttpError(404, 'Coupon not found.');
    }
  }

  const savedCoupon = await withCouponFallback(async () => {
    if (couponId) {
      await db.execute(
        `UPDATE coupons
         SET code = ?,
             type = ?,
             value = ?,
             min_order_amount = ?,
             usage_limit = ?,
             expiry_date = ?,
             is_active = ?
         WHERE id = ?`,
        [
          normalizedPayload.code,
          normalizedPayload.type,
          normalizedPayload.value,
          normalizedPayload.min_order_amount,
          normalizedPayload.usage_limit,
          normalizedPayload.expiry_date,
          normalizedPayload.is_active,
          couponId
        ]
      );
      const updatedCoupon = await getCouponById(couponId);
      await runShadowWrite('coupon save', () => upsertJsonCouponShadow(updatedCoupon));
      return updatedCoupon;
    }

    const [result] = await db.execute(
      `INSERT INTO coupons (code, type, value, min_order_amount, usage_limit, expiry_date, is_active)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [
        normalizedPayload.code,
        normalizedPayload.type,
        normalizedPayload.value,
        normalizedPayload.min_order_amount,
        normalizedPayload.usage_limit,
        normalizedPayload.expiry_date,
        normalizedPayload.is_active
      ]
    );
    const createdCoupon = await getCouponById(result.insertId);
    await runShadowWrite('coupon save', () => upsertJsonCouponShadow(createdCoupon));
    return createdCoupon;
  }, async () => {
    if (couponId) {
      const existing = await getCouponById(couponId);
      await jsonCouponsDB.update(existing.id, {
        code: normalizedPayload.code,
        type: normalizedPayload.type,
        value: normalizedPayload.value,
        min_order_amount: normalizedPayload.min_order_amount,
        usage_limit: normalizedPayload.usage_limit,
        expiry_date: normalizedPayload.expiry_date,
        is_active: normalizedPayload.is_active
      });
      return getCouponById(existing.id);
    }

    const created = await jsonCouponsDB.create({
      code: normalizedPayload.code,
      type: normalizedPayload.type,
      value: normalizedPayload.value,
      min_order_amount: normalizedPayload.min_order_amount,
      usage_limit: normalizedPayload.usage_limit,
      usage_count: 0,
      expiry_date: normalizedPayload.expiry_date,
      is_active: normalizedPayload.is_active
    });
    return getCouponById(created.id);
  });

  return normalizeCouponRecord(savedCoupon);
}

async function updateCouponStatus(couponId, isActive) {
  const existing = await getCouponById(couponId);
  if (!existing) {
    throw createHttpError(404, 'Coupon not found.');
  }

  const nextActive = normalizeBoolean(isActive);
  const updated = await withCouponFallback(async () => {
    await db.execute('UPDATE coupons SET is_active = ? WHERE id = ?', [nextActive, couponId]);
    const updatedCoupon = await getCouponById(couponId);
    await runShadowWrite('coupon status', () => upsertJsonCouponShadow(updatedCoupon));
    return updatedCoupon;
  }, async () => {
    await jsonCouponsDB.update(existing.id, { is_active: nextActive });
    return getCouponById(existing.id);
  });

  return normalizeCouponRecord(updated);
}

async function deleteCoupon(couponId) {
  const existing = await getCouponById(couponId);
  if (!existing) {
    throw createHttpError(404, 'Coupon not found.');
  }

  await withCouponFallback(async () => {
    await db.execute('DELETE FROM coupons WHERE id = ?', [couponId]);
    await runShadowWrite('coupon delete', () => removeJsonCouponShadow(couponId));
  }, async () => {
    await jsonCouponsDB.delete(existing.id);
  });

  return true;
}

async function validateCoupon({ code, subtotal }) {
  const normalizedSubtotal = Math.max(0, Number(subtotal || 0));
  const coupon = await getCouponByCode(code);
  const failure = getCouponValidationFailure(coupon, normalizedSubtotal);

  if (failure) {
    return {
      success: false,
      message: failure,
      coupon: coupon || null,
      discountAmount: 0
    };
  }

  const discountAmount = computeCouponDiscount(coupon, normalizedSubtotal);

  return {
    success: true,
    message: `Coupon ${coupon.code} applied successfully.`,
    coupon,
    discountAmount
  };
}

async function incrementCouponUsage(couponIdOrCode) {
  const resolvedCoupon = /^[0-9]+$/.test(String(couponIdOrCode || '').trim())
    ? await getCouponById(couponIdOrCode)
    : await getCouponByCode(couponIdOrCode);

  if (!resolvedCoupon) {
    return null;
  }

  const nextUsage = Number(resolvedCoupon.usage_count || 0) + 1;
  await withCouponFallback(async () => {
    await db.execute('UPDATE coupons SET usage_count = ? WHERE id = ?', [nextUsage, resolvedCoupon.id]);
    await runShadowWrite('coupon usage', () => upsertJsonCouponShadow({
      ...resolvedCoupon,
      usage_count: nextUsage,
      updated_at: new Date().toISOString()
    }));
  }, async () => {
    await jsonCouponsDB.update(resolvedCoupon.id, { usage_count: nextUsage });
  });

  return nextUsage;
}

module.exports = {
  listCoupons,
  getCouponById,
  getCouponByCode,
  saveCoupon,
  updateCouponStatus,
  deleteCoupon,
  validateCoupon,
  incrementCouponUsage,
  normalizeCouponRecord,
  computeCouponDiscount,
  createHttpError
};
