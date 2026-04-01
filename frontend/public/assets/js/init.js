import { AppState } from './appState.js';
import { initHomePageController } from './homePageController.js';
import { UIManager } from './uiManager.js';
import { productApi } from './services/api.js';
import { cart } from './services/cart.js';

let productActions;
let appUI;

window.AppState = AppState;

function setActiveCategoryButton(category) {
    const normalizedCategory = String(category || 'all').toLowerCase();
    const filterButtons = document.querySelectorAll('.filter-btn');

    filterButtons.forEach((button) => {
        const buttonCategory = String(button.dataset.category || '').toLowerCase();
        const isActive = buttonCategory === normalizedCategory;

        button.classList.remove('bg-blue-600', 'bg-gray-200', 'text-gray-700');
        button.classList.toggle('active', isActive);
        button.classList.toggle('bg-emerald-600', isActive);
        button.classList.toggle('text-white', isActive);
        button.classList.toggle('bg-white', !isActive);
        button.classList.toggle('text-slate-600', !isActive);
    });
}

function syncClearSearchVisibility(searchTerm = '') {
    const clearBtn = document.getElementById('clearSearch');
    if (!clearBtn) return;
    clearBtn.classList.toggle('hidden', String(searchTerm).trim() === '');
}

async function loadProductComponents() {
    if (!productActions) {
        const mod = await import('./components/productCard.js');
        productActions = mod.productActions;
        window.productActions = productActions;
    }
}

function normalizeProductsResponse(response) {
    if (Array.isArray(response)) return response;
    if (response && Array.isArray(response.data)) return response.data;
    return [];
}

function areProductsEqual(listA, listB) {
    if (!Array.isArray(listA) || !Array.isArray(listB)) return false;
    if (listA.length !== listB.length) return false;

    try {
        return JSON.stringify(listA) === JSON.stringify(listB);
    } catch (_) {
        return false;
    }
}

async function fetchProducts() {
    const response = await productApi.getAll();
    return normalizeProductsResponse(response);
}

export function handleCategoryChange(category) {
    AppState.currentCategory = category;
    AppState.filterProducts();
    setActiveCategoryButton(category);
    appUI?.displayProducts(AppState.filteredProducts);

    const productsSection = document.getElementById('products');
    if (productsSection) {
        productsSection.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
}

export function handleSearchChange(searchTerm) {
    AppState.currentSearch = searchTerm;
    AppState.filterProducts();
    syncClearSearchVisibility(searchTerm);
    appUI?.displayProducts(AppState.filteredProducts);
}

async function loadProducts() {
    let cached = null;

    try {
        appUI.showInitialLoading();
        AppState.isLoading = true;
        cached = AppState.getCachedProducts();

        if (Array.isArray(cached) && cached.length > 0) {
            AppState.products = cached;
            AppState.filteredProducts = [...cached];
            AppState.isInitialized = true;
            await loadProductComponents();
            appUI.hideLoading();
            appUI.displayProducts(AppState.filteredProducts);
        }

        const products = await fetchProducts();
        AppState.products = products;
        AppState.filteredProducts = [...products];
        AppState.isInitialized = true;

        if (products.length > 0) {
            AppState.setCachedProducts(products);
        }

        appUI.hideLoading();
        await loadProductComponents();

        if (!areProductsEqual(cached, products)) {
            appUI.displayProducts(products);
        }
    } catch (error) {
        console.error('[Products] Error loading:', error);
        appUI.hideLoading();

        if (Array.isArray(cached) && cached.length > 0) {
            console.warn('[Products] Refresh failed, keeping cached products');
            appUI.displayProducts(cached);
        } else {
            appUI.displayProducts([]);
        }
    } finally {
        AppState.isLoading = false;
    }
}

function initBrowseEventListeners() {
    const searchInput = document.getElementById('searchProduct');
    if (searchInput) {
        let searchTimeout;
        searchInput.addEventListener('input', (event) => {
            clearTimeout(searchTimeout);
            searchTimeout = setTimeout(() => {
                handleSearchChange(event.target.value);
            }, 180);
        });
    }

    const clearSearchBtn = document.getElementById('clearSearch');
    if (clearSearchBtn && searchInput) {
        clearSearchBtn.addEventListener('click', () => {
            searchInput.value = '';
            handleSearchChange('');
            searchInput.focus();
        });
    }
    syncClearSearchVisibility(searchInput?.value || '');

    const filterButtons = document.querySelectorAll('.filter-btn');
    filterButtons.forEach((button) => {
        button.addEventListener('click', (event) => {
            const category = event.currentTarget?.dataset?.category;
            if (category) {
                handleCategoryChange(category);
            }
        });
    });
}

async function initApp() {
    appUI = new UIManager();
    window.AppUI = appUI;
    window.cart = cart;

    cart.load();
    initBrowseEventListeners();
    setActiveCategoryButton(AppState.currentCategory || 'all');
    await initHomePageController();
    await loadProducts();

    console.log('Abhishek Dairy homepage initialized.');
}

if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initApp);
} else {
    initApp();
}

window.handleCategoryChange = handleCategoryChange;
window.filterByCategory = handleCategoryChange;
window.handleSearchChange = handleSearchChange;
window.reloadProducts = async function reloadProducts() {
    AppState.clearCache();
    await loadProducts();
};
window.productActions = productActions;
