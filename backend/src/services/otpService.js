const otpGenerator = require('otp-generator');

const OTP_EXPIRY_MS = 5 * 60 * 1000;
const otpStore = Object.create(null);
const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function normalizeEmail(value) {
  return String(value || '').trim().toLowerCase();
}

function normalizeOtp(value) {
  return String(value || '').replace(/\D/g, '').slice(0, 6);
}

function cleanupExpired() {
  const now = Date.now();
  Object.keys(otpStore).forEach((email) => {
    const record = otpStore[email];
    if (!record || !record.expiresAt || now > record.expiresAt) {
      delete otpStore[email];
    }
  });
}

function assertEmail(email) {
  const normalizedEmail = normalizeEmail(email);
  if (!EMAIL_REGEX.test(normalizedEmail)) {
    const error = new Error('Please provide a valid email address');
    error.code = 'INVALID_EMAIL';
    throw error;
  }
  return normalizedEmail;
}

function generateOtpForEmail(email) {
  cleanupExpired();
  const normalizedEmail = assertEmail(email);

  const otp = otpGenerator.generate(6, {
    digits: true,
    lowerCaseAlphabets: false,
    upperCaseAlphabets: false,
    specialChars: false
  });

  otpStore[normalizedEmail] = {
    otp,
    verified: false,
    attempts: 0,
    createdAt: Date.now(),
    expiresAt: Date.now() + OTP_EXPIRY_MS
  };

  return {
    email: normalizedEmail,
    otp,
    expiresAt: new Date(otpStore[normalizedEmail].expiresAt).toISOString()
  };
}

function verifyOtpForEmail(email, otp) {
  cleanupExpired();
  const normalizedEmail = assertEmail(email);
  const normalizedOtp = normalizeOtp(otp);

  if (!/^\d{6}$/.test(normalizedOtp)) {
    const error = new Error('Please provide a valid 6-digit OTP');
    error.code = 'INVALID_OTP_FORMAT';
    throw error;
  }

  const record = otpStore[normalizedEmail];
  if (!record) {
    const error = new Error('OTP expired or not requested. Please request a new OTP.');
    error.code = 'OTP_MISSING';
    throw error;
  }

  if (Date.now() > record.expiresAt) {
    delete otpStore[normalizedEmail];
    const error = new Error('OTP expired or not requested. Please request a new OTP.');
    error.code = 'OTP_EXPIRED';
    throw error;
  }

  if (record.otp !== normalizedOtp) {
    record.attempts += 1;
    const error = new Error('Invalid OTP');
    error.code = 'OTP_INVALID';
    throw error;
  }

  record.verified = true;
  record.verifiedAt = Date.now();

  return {
    email: normalizedEmail,
    verified: true,
    expiresAt: new Date(record.expiresAt).toISOString()
  };
}

function hasVerifiedOtp(email) {
  cleanupExpired();
  const normalizedEmail = normalizeEmail(email);
  const record = otpStore[normalizedEmail];
  if (!record) return false;
  if (Date.now() > record.expiresAt) {
    delete otpStore[normalizedEmail];
    return false;
  }
  return record.verified === true;
}

function clearOtp(email) {
  const normalizedEmail = normalizeEmail(email);
  if (!normalizedEmail) return;
  delete otpStore[normalizedEmail];
}

function getOtpForDebug(email) {
  if (process.env.NODE_ENV === 'production') return null;
  const normalizedEmail = normalizeEmail(email);
  return otpStore[normalizedEmail]?.otp || null;
}

setInterval(cleanupExpired, 60 * 1000).unref?.();

module.exports = {
  generateOtpForEmail,
  verifyOtpForEmail,
  hasVerifiedOtp,
  clearOtp,
  getOtpForDebug,
  normalizeEmail
};
