/**
 * Product Card Component
 * Renders product cards with XSS protection
 * 
 * @module components/productCard
 */

/**
 * Product Card Renderer
 * Creates HTML for product cards with proper escaping
 */
class ProductCardRenderer {
    /**
     * Escape HTML to prevent XSS attacks
     * @param {string} text - Text to escape
     * @returns {string} Escaped text
     */
    static escapeHtml(text) {
        if (text === null || text === undefined) return '';
        const div = document.createElement('div');
        div.textContent = String(text);
        return div.innerHTML;
    }

    /**
     * Format price for display
     * @param {number|string} price - Price value
     * @returns {string} Formatted price
     */
    static formatPrice(price) {
        if (typeof price === 'number') {
            return `₹${price}`;
        }
        return price || '₹0';
    }

    /**
     * Get stock badge class
     * @param {string} stock - Stock status
     * @returns {Object} CSS classes for stock badge
     */
    static getStockClasses(stock) {
        if (stock === 'In Stock') {
            return {
                bg: 'bg-green-100',
                text: 'text-green-600',
                label: 'In Stock'
            };
        } else if (stock === 'Low Stock') {
            return {
                bg: 'bg-yellow-100',
                text: 'text-yellow-600',
                label: 'Low Stock'
            };
        } else {
            return {
                bg: 'bg-red-100',
                text: 'text-red-600',
                label: 'Out of Stock'
            };
        }
    }

    /**
     * Create product card HTML
     * @param {Object} product - Product object
     * @param {number} index - Index for animation delay
     * @returns {string} HTML string
     */
    static createCard(product, index = 0) {
        const stock = this.getStockClasses(product.stock);
        const priceDisplay = this.formatPrice(product.price);
        
        // Safely escape all user-generated content
        const name = this.escapeHtml(product.name);
        const description = product.description ? this.escapeHtml(product.description) : '';
        const mrpDisplay = product.mrp ? `<span class="text-sm text-gray-400 line-through ml-2">₹${product.mrp}</span>` : '';
        const category = product.category_name ? this.escapeHtml(product.category_name) : this.escapeHtml(product.category || 'Store Pick');
        
        // Handle custom attributes if present
        let customAttrsHTML = '';
        if (product.customAttributes && Array.isArray(product.customAttributes) && product.customAttributes.length > 0) {
            customAttrsHTML = '<div class="mt-2 flex flex-wrap gap-1">';
            product.customAttributes.forEach(attr => {
                const key = this.escapeHtml(attr.key);
                const value = this.escapeHtml(attr.value);
                customAttrsHTML += `<span class="text-xs bg-purple-100 text-purple-700 px-2 py-1 rounded">${key}: ${value}</span>`;
            });
            customAttrsHTML += '</div>';
        }

        return `
            <div class="group overflow-hidden rounded-[1.75rem] border border-slate-200 bg-white shadow-sm transition duration-300 hover:-translate-y-1 hover:shadow-xl" 
                 style="animation-delay: ${index * 0.05}s"
                 data-product-id="${product.id}">
                <div class="relative h-52 overflow-hidden bg-slate-100">
                    <img src="${product.image}" 
                         alt="${name}" 
                         class="h-full w-full object-cover transition duration-500 group-hover:scale-105" 
                         loading="lazy" 
                         onerror="this.src='https://placehold.co/300x300?text=Product'">
                    <div class="absolute inset-x-0 bottom-0 h-24 bg-gradient-to-t from-slate-950/40 to-transparent"></div>
                    <div class="absolute left-4 top-4 rounded-full bg-white/90 px-3 py-1 text-xs font-semibold uppercase tracking-[0.18em] text-slate-600 shadow-sm">
                        ${category}
                    </div>
                    <div class="absolute right-4 top-4 ${stock.bg} ${stock.text} rounded-full px-3 py-1 text-xs font-bold shadow-sm">
                        ${stock.label}
                    </div>
                </div>
                <div class="space-y-4 p-5">
                    <div class="space-y-2">
                        <h3 class="line-clamp-2 text-lg font-semibold text-slate-900">${name}</h3>
                        ${description ? `<p class="line-clamp-2 text-sm leading-6 text-slate-500">${description}</p>` : '<p class="text-sm text-slate-400">Fresh delivery-ready store favorite.</p>'}
                    </div>
                    ${customAttrsHTML}
                    <div class="flex items-end justify-between gap-4">
                        <div class="min-w-0">
                            <span class="text-2xl font-bold text-emerald-600">${priceDisplay}</span>${mrpDisplay}
                            <p class="mt-1 text-xs font-medium uppercase tracking-[0.16em] text-slate-400">Ready for quick order</p>
                        </div>
                        <button class="inline-flex items-center justify-center gap-2 rounded-full bg-slate-900 px-4 py-3 text-sm font-semibold text-white shadow-sm shadow-slate-900/15 transition hover:-translate-y-0.5 hover:bg-emerald-600 hover:shadow-lg hover:shadow-emerald-600/20" 
                                onclick="window.productActions.addToCart(${product.id})"
                                aria-label="Add ${name} to cart">
                            <i class="fa-solid fa-cart-shopping"></i><span>Add</span>
                        </button>
                    </div>
                </div>
            </div>
        `;
    }

    /**
     * Create skeleton loading card
     * @returns {string} HTML string
     */
    static createSkeleton() {
        return `
            <div class="skeleton-card">
                <div class="skeleton h-48 w-full"></div>
                <div class="p-6 space-y-3">
                    <div class="skeleton h-4 w-3/4 rounded"></div>
                    <div class="skeleton h-4 w-1/2 rounded"></div>
                    <div class="flex justify-between pt-2">
                        <div class="skeleton h-6 w-20 rounded"></div>
                        <div class="skeleton h-10 w-24 rounded-lg"></div>
                    </div>
                </div>
            </div>
        `;
    }

    /**
     * Create multiple skeleton cards
     * @param {number} count - Number of skeletons
     * @returns {string} HTML string
     */
    static createSkeletons(count = 8) {
        return Array(count).fill(null).map(() => this.createSkeleton()).join('');
    }
}

/**
 * Product Actions
 * Handles user interactions with products
 */
class ProductActions {
    /**
     * Add product to cart
     * @param {number} productId - Product ID
     */
    addToCart(productId) {
        // Find product in state
        const product = window.AppState.filteredProducts.find(p => p.id === productId)
            || window.AppState.products.find(p => p.id === productId);

        if (product) {
            window.cart.add(product);
            window.AppUI.showNotification(`✅ ${product.name} added to cart!`, 'success');
        } else {
            console.error('[Product] Product not found:', productId);
            window.AppUI.showNotification('❌ Product not found', 'error');
        }
    }

    /**
     * View product details
     * @param {number} productId - Product ID
     */
    viewDetails(productId) {
        console.log('[Product] View details:', productId);
        // Future: Open product detail modal
    }
}

// expose for module imports
export { ProductCardRenderer, ProductActions };

// create a default singleton for convenience
export const productActions = new ProductActions();
