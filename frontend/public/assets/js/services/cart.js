/**
 * Cart Service
 * Manages shopping cart functionality with localStorage persistence
 * 
 * @module services/cart
 */

const CART_STORAGE_KEY = 'abhishek_cart';
const DEFAULT_CART_CONFIG = {
    deliveryCharge: 50,
    minOrderAmount: 299
};

/**
 * Cart Service class
 * Handles all cart operations including add, remove, update, and persistence
 */
export class CartService {
    constructor() {
        this.items = [];
        this.couponCode = null;
        this.discount = 0;
        this.couponMeta = null;
        this.config = { ...DEFAULT_CART_CONFIG };
        this.listeners = new Set();
        this.load();
    }

    /**
     * Load cart from localStorage
     */
    load() {
        try {
            const saved = localStorage.getItem(CART_STORAGE_KEY);
            const data = saved ? JSON.parse(saved) : null;
            if (data) {
                this.items = data.items || [];
                this.couponCode = data.couponCode || null;
                this.discount = data.discount || 0;
                this.couponMeta = data.couponMeta || null;
            } else {
                this.items = [];
            }
            this.notify();
        } catch (error) {
            console.error('[Cart] Failed to load cart:', error);
            this.items = [];
            this.couponCode = null;
            this.discount = 0;
            this.couponMeta = null;
            this.notify();
        }
    }

    /**
     * Save cart to localStorage
     */
    save() {
        try {
            localStorage.setItem(CART_STORAGE_KEY, JSON.stringify({
                items: this.items,
                couponCode: this.couponCode,
                discount: this.discount,
                couponMeta: this.couponMeta
            }));
            this.notify();
        } catch (error) {
            console.error('[Cart] Failed to save cart:', error);
        }
    }

    /**
     * Get cart items
     * @returns {Array} Cart items
     */
    getItems() {
        return this.items;
    }

    /**
     * Get total number of items in cart
     * @returns {number} Total item count
     */
    getItemCount() {
        return this.items.reduce((sum, item) => sum + item.quantity, 0);
    }

    /**
     * Get subtotal (before delivery charge)
     * @returns {number} Subtotal amount
     */
    getSubtotal() {
        return this.items.reduce((total, item) => {
            const price = typeof item.price === 'number' ? item.price : parseFloat(String(item.price).replace('₹', '')) || 0;
            return total + (price * item.quantity);
        }, 0);
    }

    /**
     * Get current discount (applied coupon)
     */
    getDiscount() {
        return this.discount || 0;
    }

    getCouponMeta() {
        return this.couponMeta || null;
    }

    setConfig(nextConfig = {}) {
        this.config = {
            ...this.config,
            deliveryCharge: Number(nextConfig.deliveryCharge ?? this.config.deliveryCharge ?? DEFAULT_CART_CONFIG.deliveryCharge),
            minOrderAmount: Number(nextConfig.minOrderAmount ?? this.config.minOrderAmount ?? DEFAULT_CART_CONFIG.minOrderAmount)
        };
        this.notify();
    }

    /**
     * Apply coupon locally
     */
    applyCoupon(code, amount, meta = null) {
        this.couponCode = code;
        this.discount = amount || 0;
        this.couponMeta = meta || null;
        this.save();
    }

    /**
     * Remove any applied coupon
     */
    clearCoupon() {
        this.couponCode = null;
        this.discount = 0;
        this.couponMeta = null;
        this.save();
    }

    /**
     * Get delivery charge
     * @returns {number} Delivery charge
     */
    getDeliveryCharge() {
        return this.getSubtotal() >= this.getMinimumOrder() ? 0 : Number(this.config.deliveryCharge || 0);
    }

    /**
     * Get total amount (subtotal + delivery)
     * @returns {number} Total amount
     */
    getTotal() {
        return Math.max(0, this.getSubtotal() - this.getDiscount() + this.getDeliveryCharge());
    }

    /**
     * Check if cart meets minimum order amount
     * @returns {boolean} True if minimum order is met
     */
    meetsMinimumOrder() {
        return this.getSubtotal() >= this.getMinimumOrder();
    }

    /**
     * Get minimum order amount
     * @returns {number} Minimum order amount
     */
    getMinimumOrder() {
        return Number(this.config.minOrderAmount || 0);
    }

    /**
     * Add item to cart
     * @param {Object} product - Product to add
     */
    add(product) {
        const existingItem = this.items.find(item => item.id === product.id);
        
        if (existingItem) {
            existingItem.quantity += 1;
        } else {
            this.items.push({
                id: product.id,
                productId: product.productId || null,
                name: product.name,
                price: product.price,
                image: product.image,
                quantity: 1
            });
        }
        
        this.save();
    }

    /**
     * Remove item from cart
     * @param {number} productId - Product ID to remove
     */
    remove(productId) {
        this.items = this.items.filter(item => item.id !== productId);
        this.save();
    }

    /**
     * Update item quantity
     * @param {number} productId - Product ID
     * @param {number} quantity - New quantity
     */
    updateQuantity(productId, quantity) {
        const item = this.items.find(item => item.id === productId);
        
        if (item) {
            if (quantity <= 0) {
                this.remove(productId);
            } else {
                item.quantity = quantity;
                this.save();
            }
        }
    }

    /**
     * Increment item quantity by 1
     * @param {number} productId - Product ID
     */
    increment(productId) {
        const item = this.items.find(item => item.id === productId);
        if (item) {
            item.quantity += 1;
            this.save();
        }
    }

    /**
     * Decrement item quantity by 1
     * @param {number} productId - Product ID
     */
    decrement(productId) {
        const item = this.items.find(item => item.id === productId);
        if (item) {
            if (item.quantity <= 1) {
                this.remove(productId);
            } else {
                item.quantity -= 1;
                this.save();
            }
        }
    }

    /**
     * Clear all items from cart
     */
    clear() {
        this.items = [];
        this.couponCode = null;
        this.discount = 0;
        this.couponMeta = null;
        this.save();
    }

    /**
     * Check if cart is empty
     * @returns {boolean} True if cart is empty
     */
    isEmpty() {
        return this.items.length === 0;
    }

    /**
     * Generate WhatsApp order message
     * @param {Object} customerDetails - Customer information
     * @returns {string} Formatted WhatsApp message
     */
    generateWhatsAppMessage(customerDetails) {
        const { name, phone, address, orderId } = customerDetails;
        
        let message = `*🛒 Abhishek Dairy & General Store - New Order*\n\n`;
        if (orderId) {
            message += `*Order ID:* ${this.escapeText(orderId)}\n\n`;
        }
        message += `*👤 Customer Details:*\n`;
        message += `Name: ${this.escapeText(name)}\n`;
        message += `Phone: ${this.escapeText(phone)}\n`;
        message += `Address: ${this.escapeText(address)}\n`;
        message += `━━━━━━━━━━━━━━━━━━━━━━\n\n`;

        message += `*📦 Order Items:*\n`;
        this.items.forEach((item, index) => {
            const price = typeof item.price === 'number' ? item.price : parseFloat(String(item.price).replace('₹', '')) || 0;
            const itemTotal = price * item.quantity;
            message += `${index + 1}. ${this.escapeText(item.name)}\n`;
            message += `   Qty: ${item.quantity} × ₹${price} = ₹${itemTotal}\n`;
        });

        const subtotal = this.getSubtotal();
        const discount = this.getDiscount();
        const delivery = this.getDeliveryCharge();
        const total = this.getTotal();

        message += `━━━━━━━━━━━━━━━━━━━━━━\n`;
        message += `*💰 Bill Summary:*\n`;
        message += `Subtotal: ₹${subtotal}\n`;
        if (discount > 0) {
            message += `Discount${this.couponCode ? ` (${this.escapeText(this.couponCode)})` : ''}: -₹${discount}\n`;
        }
        if (delivery > 0) {
            message += `Delivery: ₹${delivery} (Free above ₹${this.getMinimumOrder()})\n`;
        } else {
            message += `Delivery: FREE\n`;
        }
        message += `*Total: ₹${total}*\n`;
        message += `━━━━━━━━━━━━━━━━━━━━━━\n\n`;
        message += `✅ Thank you for ordering!\nWe will confirm within 5 minutes.`;

        return message;
    }

    /**
     * Escape special characters for WhatsApp message
     * @param {string} text - Text to escape
     * @returns {string} Escaped text
     */
    escapeText(text) {
        if (!text) return '';
        return text.toString()
            .replace(/_/g, '\\_')
            .replace(/\*/g, '\\*')
            .replace(/\[/g, '\\[')
            .replace(/\]/g, '\\]')
            .replace(/\(/g, '\\(')
            .replace(/\)/g, '\\)')
            .replace(/~/g, '\\~')
            .replace(/`/g, '\\`')
            .replace(/>/g, '\\>')
            .replace(/#/g, '\\#')
            .replace(/\+/g, '\\+')
            .replace(/-/g, '\\-')
            .replace(/=/g, '\\=')
            .replace(/\|/g, '\\|')
            .replace(/{/g, '\\{')
            .replace(/}/g, '\\}')
            .replace(/\./g, '\\.');
    }

    /**
     * Create order payload for API
     * @param {Object} customerDetails - Customer information
     * @returns {Object} Order data
     */
    createOrderPayload(customerDetails) {
        const payload = {
            customerName: customerDetails.name,
            customerPhone: customerDetails.phone,
            customerEmail: customerDetails.email || null,
            items: this.items.map(item => ({
                id: item.id,
                productId: item.productId,
                name: item.name,
                price: typeof item.price === 'number' ? item.price : parseFloat(String(item.price).replace('₹', '')) || 0,
                quantity: item.quantity
            })),
            subtotalAmount: this.getSubtotal(),
            shippingCharge: this.getDeliveryCharge(),
            totalAmount: this.getTotal(),
            deliveryAddress: customerDetails.address
        };
        if (this.couponCode) {
            payload.couponCode = this.couponCode;
            payload.discountAmount = this.discount;
        }
        return payload;
    }

    subscribe(callback) {
        if (typeof callback !== 'function') return () => {};
        this.listeners.add(callback);
        return () => {
            this.listeners.delete(callback);
        };
    }

    notify() {
        this.listeners.forEach((callback) => {
            try {
                callback(this);
            } catch (error) {
                console.error('[Cart] Listener error:', error);
            }
        });
    }
}

// singleton
export const cart = new CartService();

// Export for global use
window.CartService = CartService;
window.cart = cart;
