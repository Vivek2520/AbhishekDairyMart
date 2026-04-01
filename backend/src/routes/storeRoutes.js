const express = require('express');
const db = require('../config/db');
const { readSettings } = require('../services/settingsStore');

const router = express.Router();

const isDbUnavailable = (error) => {
  const message = String(error?.message || '').toLowerCase();
  const code = String(error?.code || '').toLowerCase();

  return (
    code === 'etimedout' ||
    code === 'econnrefused' ||
    code === 'ehostunreach' ||
    code === 'enotfound' ||
    code === 'er_no_such_table' ||
    message.includes('timeout') ||
    message.includes('connection') ||
    message.includes('pool is closed') ||
    message.includes('too many connections') ||
    message.includes("doesn't exist")
  );
};

function mapDbRowsToPublicSettings(rows = []) {
  const values = rows.reduce((acc, row) => {
    acc[row.setting_key] = row.setting_value;
    return acc;
  }, {});

  return {
    storeName: values.store_name || '',
    storeEmail: values.contact_email || '',
    storePhone: values.contact_phone || '',
    storeAddress: values.store_address || '',
    whatsappPhone: values.whatsapp_phone || '',
    businessHours: values.business_hours || '',
    shippingCharge: Number(values.shipping_charge || 0),
    freeShippingAbove: Number(values.free_shipping_above || 0),
    deliveryRadiusKm: Number(values.delivery_radius_km || 0),
    stockAlertThreshold: Number(values.stock_alert_threshold || 10),
    currency: values.currency || 'INR'
  };
}

function mapFileSettingsToPublicSettings(settings = {}) {
  return {
    storeName: settings.storeName || '',
    storeEmail: settings.storeEmail || '',
    storePhone: settings.storePhone || '',
    storeAddress: settings.storeAddress || '',
    whatsappPhone: settings.whatsappPhone || '',
    businessHours: settings.businessHours || '',
    shippingCharge: Number(settings.deliveryCharge ?? settings.shippingCharge ?? 0),
    freeShippingAbove: Number(settings.minOrderAmount ?? settings.freeShippingAbove ?? 0),
    deliveryRadiusKm: Number(settings.deliveryRadiusKm || 0),
    stockAlertThreshold: Number(settings.stockAlertThreshold ?? settings.notifications?.stockAlertThreshold ?? 10),
    currency: settings.currency || 'INR'
  };
}

router.get('/settings', async (req, res) => {
  try {
    if (typeof db.isDatabaseAvailable === 'function' && db.isDatabaseAvailable()) {
      try {
        const [rows] = await db.execute(
          `SELECT setting_key, setting_value
           FROM settings
           WHERE setting_key IN (
             'store_name',
             'contact_email',
             'contact_phone',
             'store_address',
             'whatsapp_phone',
             'business_hours',
             'shipping_charge',
             'free_shipping_above',
             'delivery_radius_km',
             'stock_alert_threshold',
             'currency'
           )`
        );

        return res.json({
          success: true,
          data: mapDbRowsToPublicSettings(rows)
        });
      } catch (error) {
        if (!isDbUnavailable(error)) {
          throw error;
        }
      }
    }

    const settings = await readSettings();
    res.json({
      success: true,
      data: mapFileSettingsToPublicSettings(settings)
    });
  } catch (error) {
    console.error('[Store] Get settings error:', error);
    res.status(500).json({
      success: false,
      message: 'Failed to load store settings'
    });
  }
});

module.exports = router;
