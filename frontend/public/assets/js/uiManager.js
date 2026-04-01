// uiManager.js
// Handles DOM updates and user interactions

import { ProductCardRenderer } from './components/productCard.js';

export class UIManager {
    constructor() {
        this.elements = {
            productsContainer: document.getElementById('productsContainer'),
            initialLoadingSpinner: document.getElementById('initialLoadingSpinner'),
            filterLoadingSpinner: document.getElementById('filterLoadingSpinner'),
            noProducts: document.getElementById('noProducts'),
            searchProduct: document.getElementById('searchProduct'),
            clearSearch: document.getElementById('clearSearch'),
            filterButtons: document.querySelectorAll('.filter-btn'),
            categoryFilters: document.getElementById('categoryFilters')
        };
    }

    showInitialLoading() {
        if (!this.elements.productsContainer) return;

        if (this.elements.initialLoadingSpinner) {
            this.elements.initialLoadingSpinner.classList.remove('hidden');
        }
        if (this.elements.noProducts) {
            this.elements.noProducts.classList.add('hidden');
        }

        this.elements.productsContainer.innerHTML = ProductCardRenderer.createSkeletons(8);
        this.elements.productsContainer.style.opacity = '0.5';
        this.elements.productsContainer.style.pointerEvents = 'none';
    }

    hideLoading() {
        if (!this.elements.productsContainer) return;

        if (this.elements.initialLoadingSpinner) {
            this.elements.initialLoadingSpinner.classList.add('hidden');
        }
        if (this.elements.filterLoadingSpinner) {
            this.elements.filterLoadingSpinner.classList.add('hidden');
        }

        this.elements.productsContainer.style.opacity = '1';
        this.elements.productsContainer.style.pointerEvents = 'auto';
    }

    displayProducts(products) {
        if (!this.elements.productsContainer) return;

        if (!products || products.length === 0) {
            this.elements.productsContainer.innerHTML = '';
            if (this.elements.noProducts) {
                this.elements.noProducts.classList.remove('hidden');
            }
            return;
        }
        
        // Hide no products message
        if (this.elements.noProducts) {
            this.elements.noProducts.classList.add('hidden');
        }
        
        // incremental render to avoid huge DOM updates
        const BATCH = 50;
        let index = 0;
        this.elements.productsContainer.innerHTML = '';
        const appendBatch = () => {
            const fragment = document.createDocumentFragment();
            const end = Math.min(index + BATCH, products.length);
            for (; index < end; index++) {
                const p = products[index];
                const div = document.createElement('div');
                if (ProductCardRenderer && ProductCardRenderer.createCard) {
                    try {
                        div.innerHTML = ProductCardRenderer.createCard(p, index);
                        if (div.firstElementChild) {
                            fragment.appendChild(div.firstElementChild);
                        }
                    } catch (err) {
                        console.error('[ProductCard] Error rendering:', err, p);
                    }
                }
            }
            this.elements.productsContainer.appendChild(fragment);
            attachLazyObserver();
            if (index < products.length) {
                // schedule next batch after a small delay
                setTimeout(appendBatch, 0);
            } else {
                console.log(`[Products] Finished rendering ${products.length} products`);
            }
        };
        appendBatch();
    }

    showNotification(msg, type = 'info') {
        let container = document.getElementById('uiToastContainer');
        if (!container) {
            container = document.createElement('div');
            container.id = 'uiToastContainer';
            container.className = 'fixed bottom-4 right-4 z-[1200] flex w-[min(22rem,calc(100vw-2rem))] flex-col gap-3';
            document.body.appendChild(container);
        }

        const tone = type === 'error'
            ? 'border-rose-200 bg-rose-50 text-rose-700'
            : type === 'success'
                ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                : 'border-sky-200 bg-white text-slate-700';

        const el = document.createElement('div');
        el.className = `rounded-2xl border px-4 py-3 text-sm font-medium shadow-lg ${tone}`;
        el.textContent = msg;
        container.appendChild(el);
        setTimeout(() => el.remove(), 2800);
    }

    debounce(fn, delay) {
        let timer;
        return (...args) => {
            clearTimeout(timer);
            timer = setTimeout(() => fn(...args), delay);
        };
    }
}

// helper to attach observer to images for incremental loading (optional)
function attachLazyObserver() {
    if ('IntersectionObserver' in window) {
        const imgs = document.querySelectorAll('img[loading="lazy"]');
        const io = new IntersectionObserver((entries) => {
            entries.forEach(entry => {
                if (entry.isIntersecting) {
                    const img = entry.target;
                    img.src = img.dataset.src || img.src;
                    io.unobserve(img);
                }
            });
        });
        imgs.forEach(img => io.observe(img));
    }
}

// export a shared UI instance placeholder; initialized later
export let AppUI;
