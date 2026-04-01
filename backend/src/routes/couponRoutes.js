const express = require('express');
const { body, validationResult } = require('express-validator');
const { listCoupons, validateCoupon } = require('../services/couponService');

const router = express.Router();

function validateRequest(req, res, next) {
  const errors = validationResult(req);
  if (!errors.isEmpty()) {
    return res.status(400).json({
      success: false,
      message: 'Validation error',
      errors: errors.array()
    });
  }
  next();
}

router.get('/', async (req, res) => {
  try {
    const coupons = await listCoupons({ activeOnly: true });
    res.json({
      success: true,
      count: coupons.length,
      data: coupons.map((coupon) => ({
        code: coupon.code,
        type: coupon.type,
        value: coupon.value,
        min_order_amount: coupon.min_order_amount,
        expiry_date: coupon.expiry_date
      }))
    });
  } catch (error) {
    console.error('[Coupons] Get public coupons error:', error);
    res.status(error.statusCode || 500).json({
      success: false,
      message: error.message || 'Failed to load coupons'
    });
  }
});

router.post('/validate', [
  body('code').trim().notEmpty().withMessage('Coupon code is required'),
  body('subtotal').isFloat({ min: 0 }).withMessage('Subtotal must be 0 or greater')
], validateRequest, async (req, res) => {
  try {
    const result = await validateCoupon({
      code: req.body.code,
      subtotal: req.body.subtotal
    });

    if (!result.success) {
      return res.status(400).json(result);
    }

    res.json({
      success: true,
      message: result.message,
      data: {
        code: result.coupon.code,
        type: result.coupon.type,
        value: result.coupon.value,
        min_order_amount: result.coupon.min_order_amount,
        expiry_date: result.coupon.expiry_date,
        discountAmount: result.discountAmount
      }
    });
  } catch (error) {
    console.error('[Coupons] Validate coupon error:', error);
    res.status(error.statusCode || 500).json({
      success: false,
      message: error.message || 'Failed to validate coupon'
    });
  }
});

module.exports = router;
