const nodemailer = require('nodemailer');

let transporter = null;
const PLACEHOLDER_VALUES = new Set([
  'your-email@gmail.com',
  'your-gmail@gmail.com',
  'your-app-password',
  'your-gmail-app-password',
  'your-app-password-here',
  'changeme',
  'change-me'
]);

function normalize(value) {
  return String(value || '').trim();
}

function firstDefined(...keys) {
  for (const key of keys) {
    const value = normalize(process.env[key]);
    if (value) return value;
  }
  return '';
}

function firstConfigured(...keys) {
  for (const key of keys) {
    const value = normalize(process.env[key]);
    if (isConfiguredValue(value)) return value;
  }
  return '';
}

function isConfiguredValue(value) {
  const normalized = normalize(value);
  if (!normalized) return false;
  return !PLACEHOLDER_VALUES.has(normalized.toLowerCase());
}

function normalizeSmtpPassword(pass, host, service) {
  const normalized = normalize(pass);
  const lowerHost = String(host || '').toLowerCase();
  const lowerService = String(service || '').toLowerCase();
  const looksLikeGoogle = lowerHost.includes('gmail') || lowerService.includes('gmail');
  if (!looksLikeGoogle) return normalized;

  const condensed = normalized.replace(/\s+/g, '');
  if (/^[a-z0-9]{16}$/i.test(condensed)) {
    return condensed;
  }
  return normalized;
}

function resolveEmailUser() {
  return firstConfigured('EMAIL_USER', 'SMTP_USER', 'ADMIN_EMAIL')
    || firstDefined('EMAIL_USER', 'SMTP_USER', 'ADMIN_EMAIL');
}

function resolveEmailPassword(host, service) {
  return normalizeSmtpPassword(
    firstConfigured('EMAIL_PASS', 'SMTP_PASS')
      || firstDefined('EMAIL_PASS', 'SMTP_PASS'),
    host,
    service
  );
}

function buildFromAddress(user) {
  const explicit = firstDefined('EMAIL_FROM', 'SMTP_FROM');
  if (explicit) return explicit;

  const normalizedUser = normalize(user);
  if (!normalizedUser) return '';

  const fromName = firstDefined('EMAIL_FROM_NAME', 'STORE_NAME');
  return fromName ? `${fromName} <${normalizedUser}>` : normalizedUser;
}

function hasCredentials() {
  const host = firstDefined('EMAIL_HOST', 'SMTP_HOST');
  const service = firstDefined('EMAIL_SERVICE', 'SMTP_SERVICE') || 'gmail';
  const user = resolveEmailUser();
  const pass = resolveEmailPassword(host, service);
  return isConfiguredValue(user) && isConfiguredValue(pass);
}

function createTransporter() {
  const user = resolveEmailUser();
  const host = firstDefined('EMAIL_HOST', 'SMTP_HOST');
  const portValue = firstDefined('EMAIL_PORT', 'SMTP_PORT');
  const port = Number(portValue || 587);
  const service = firstDefined('EMAIL_SERVICE', 'SMTP_SERVICE') || 'gmail';
  const secureValue = firstDefined('EMAIL_SECURE', 'SMTP_SECURE');
  const secure = secureValue === 'true' || port === 465;
  const pass = resolveEmailPassword(host, service);

  if (!isConfiguredValue(user) || !isConfiguredValue(pass)) {
    return null;
  }

  if (host) {
    return nodemailer.createTransport({
      host,
      port,
      secure,
      auth: { user, pass }
    });
  }

  return nodemailer.createTransport({
    service,
    auth: { user, pass }
  });
}

function getTransporter() {
  if (transporter) return transporter;
  transporter = createTransporter();
  return transporter;
}

async function sendMail(payload = {}) {
  const to = normalize(payload.to);
  const subject = normalize(payload.subject);
  const text = String(payload.text || '');
  const html = String(payload.html || '');

  if (!to || !subject || (!text && !html)) {
    throw new Error('Invalid email payload');
  }

  if (!hasCredentials()) {
    return {
      sent: false,
      skipped: true,
      reason: 'Email delivery is not configured. Add a real Gmail app password to EMAIL_PASS in backend/.env.'
    };
  }

  const mailer = getTransporter();
  if (!mailer) {
    return {
      sent: false,
      skipped: true,
      reason: 'Email transporter unavailable'
    };
  }

  const from = buildFromAddress(resolveEmailUser());
  await mailer.sendMail({
    from,
    to,
    subject,
    text: text || undefined,
    html: html || undefined
  });

  return {
    sent: true,
    skipped: false,
    from
  };
}

module.exports = {
  sendMail
};
