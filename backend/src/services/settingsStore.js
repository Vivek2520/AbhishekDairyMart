const fs = require('fs').promises;
const path = require('path');

const PRIMARY_PATH = path.resolve(__dirname, '../../data/settings.json');
const LEGACY_PATH = path.resolve(__dirname, '../../../data/settings.json');

const DEFAULT_SETTINGS = {
  id: 'SET001',
  storeName: 'Abhishek Dairy & General Store',
  storeEmail: '',
  storePhone: '',
  storeAddress: '',
  whatsappPhone: '',
  businessHours: 'Open daily 8:00 AM to 10:00 PM',
  currency: 'INR',
  taxRate: 0,
  deliveryCharge: 0,
  minOrderAmount: 0,
  deliveryRadiusKm: 5,
  stockAlertThreshold: 10,
  paymentMethods: ['cod'],
  notifications: {
    emailOnNewOrder: true,
    emailOnLowStock: true,
    emailOnNewUser: false,
    smsOnOrderStatus: false,
    stockAlertThreshold: 10
  },
  twoFactorAuth: false,
  sessionTimeout: 3600,
  updatedAt: null
};

let readyPromise = null;

async function fileExists(targetPath) {
  try {
    await fs.access(targetPath);
    return true;
  } catch (error) {
    return false;
  }
}

function normalizeSettings(value) {
  const source = value && typeof value === 'object' && !Array.isArray(value) ? value : {};
  return {
    ...DEFAULT_SETTINGS,
    ...source,
    notifications: {
      ...DEFAULT_SETTINGS.notifications,
      ...(source.notifications && typeof source.notifications === 'object' ? source.notifications : {})
    }
  };
}

async function loadSeedSettings() {
  if (await fileExists(LEGACY_PATH)) {
    try {
      const raw = await fs.readFile(LEGACY_PATH, 'utf8');
      return normalizeSettings(JSON.parse(raw || '{}'));
    } catch (error) {
      console.warn('[SettingsStore] Failed to read legacy settings seed:', error.message);
    }
  }

  return normalizeSettings(DEFAULT_SETTINGS);
}

async function ensureReady() {
  if (!readyPromise) {
    readyPromise = (async () => {
      if (await fileExists(PRIMARY_PATH)) {
        return;
      }

      await fs.mkdir(path.dirname(PRIMARY_PATH), { recursive: true });
      const seed = await loadSeedSettings();
      await fs.writeFile(PRIMARY_PATH, JSON.stringify(seed, null, 2), 'utf8');
    })().catch((error) => {
      readyPromise = null;
      throw error;
    });
  }

  await readyPromise;
}

async function readSettings() {
  await ensureReady();
  const raw = await fs.readFile(PRIMARY_PATH, 'utf8');
  return normalizeSettings(JSON.parse(raw || '{}'));
}

async function writeSettings(nextSettings) {
  const normalized = normalizeSettings({
    ...nextSettings,
    updatedAt: new Date().toISOString()
  });

  await ensureReady();
  await fs.writeFile(PRIMARY_PATH, JSON.stringify(normalized, null, 2), 'utf8');
  return normalized;
}

module.exports = {
  readSettings,
  writeSettings,
  DEFAULT_SETTINGS
};
