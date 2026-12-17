import { analytics, itemFromProduct } from '../../analytics';
import { useAnalyticsView } from '../../analytics/useAnalyticsView';
import React, { useEffect, useState, useRef, useMemo } from 'react';
import { useParams, Link, useNavigate, useSearchParams } from 'react-router-dom';
import { FaSlidersH } from 'react-icons/fa';
import './CategoryPage.css';
import { responsiveImage } from '../../utils/responsiveImage';
import Footer from '../../components/Footer/Footer';
import {
  getCategoryFromSlug,
  getLabelFromSlug,
  isValidCategorySlug,
} from '../../utils/categoryMap';
import { getProductBadges, resolveProductOffer } from '../../utils/productBadges';
import '../../styles/product-badges.css';

const API_BASE_URL = process.env.REACT_APP_API_BASE_URL || '';
const PRODUCTS_PER_PAGE = 12;

const sortOptions = [
  { value: 'price-asc', label: 'Price: Low to High' },
  { value: 'price-desc', label: 'Price: High to Low' },
  { value: 'newest', label: 'Newest' },
  { value: 'oldest', label: 'Oldest' },
];

const CONDITION_LABELS = {
  new: 'Brand New',
  pre_owned: 'Pre-Owned',
  refurbished: 'Refurbished',
};

function getProductPriceBounds(product) {
  const vars = Array.isArray(product?.variations)
    ? product.variations.filter((v) => v && v.isActive !== false)
    : [];
  if (product?.hasVariations && vars.length > 0) {
    const prices = vars.map((v) =>
      Number(v.discountPrice || v.price || product.discountPrice || product.price || 0)
    );
    return { min: Math.min(...prices), max: Math.max(...prices) };
  }
  const eff = resolveProductOffer(product).effectivePrice;
  return { min: eff, max: eff };
}

const CategoryPage = () => {
  const { slug } = useParams();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();

  const [products, setProducts] = useState([]);
  const [categoryTree, setCategoryTree] = useState([]);
  const [categoryMeta, setCategoryMeta] = useState(null);
  const [analyticsCategory, setAnalyticsCategory] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [showFilters, setShowFilters] = useState(false);
  const [animationDirection, setAnimationDirection] = useState('');
  const headingRef = useRef(null);

  const legacyCategoryName = getCategoryFromSlug(slug);
  const legacyDisplayLabel = getLabelFromSlug(slug);

  // URL-synced filters
  const currentPage = Math.max(1, parseInt(searchParams.get('page') || '1', 10) || 1);
  const sort = searchParams.get('sort') || 'price-asc';
  const brandFilter = searchParams.get('brand') || '';
  const conditionFilter = searchParams.get('condition') || '';
  const compatFilter = searchParams.get('compatibility') || '';
  const connectorFilter = searchParams.get('connector') || '';
  const inStockOnly = searchParams.get('inStock') === 'true';
  const minPriceParam = searchParams.get('minPrice');
  const maxPriceParam = searchParams.get('maxPrice');

  const specFilters = useMemo(() => {
    const entries = [];
    for (const [k, v] of searchParams.entries()) {
      if (k.startsWith('spec_') && v) entries.push([k.slice(5), v]);
    }
    return Object.fromEntries(entries);
  }, [searchParams]);

  const updateParams = (updates, { resetPage = true } = {}) => {
    const next = new URLSearchParams(searchParams);
    for (const [k, v] of Object.entries(updates)) {
      if (v === '' || v === null || v === undefined || v === false) next.delete(k);
      else next.set(k, String(v));
    }
    if (resetPage) next.delete('page');
    setSearchParams(next);
  };

  const resetAllFilters = () => {
    setSearchParams(new URLSearchParams());
  };

  useEffect(() => {
    let cancelled = false;
    const loadCategoryAndProducts = async () => {
      setLoading(true);
      setError(null);
      try {
        const [treeRes, metaRes] = await Promise.all([
          fetch(`${API_BASE_URL}/api/categories`).catch(() => null),
          fetch(`${API_BASE_URL}/api/categories/${encodeURIComponent(slug)}`).catch(() => null),
        ]);

        const safeJson = async (res, fallback) => {
          if (!res || !res.ok) return fallback;
          const ct = res.headers?.get?.('content-type') || '';
          if (ct && !ct.includes('application/json')) return fallback;
          try {
            return await res.json();
          } catch {
            return fallback;
          }
        };

        const treeData = await safeJson(treeRes, []);
        const metaData = await safeJson(metaRes, null);

        if (!cancelled) {
          setCategoryTree(Array.isArray(treeData) ? treeData : []);
          setCategoryMeta(metaData && metaData.slug ? metaData : null);
        }

        const resolvedMeta = metaData && metaData.slug ? metaData : null;
        if (!resolvedMeta && !isValidCategorySlug(slug)) {
          if (!cancelled) navigate('/', { replace: true });
          return;
        }

        const queryTarget =
          slug.toLowerCase() === 'mobile-accessories'
            ? 'mobile-accessories'
            : resolvedMeta
            ? resolvedMeta.slug
            : legacyCategoryName || slug;
        const prodRes = await fetch(
          `${API_BASE_URL}/api/products/category/${encodeURIComponent(queryTarget)}`
        );
        if (!prodRes.ok) throw new Error('Failed to fetch products');
        const prodData = await prodRes.json();

        if (!cancelled) {
          setProducts(Array.isArray(prodData) ? prodData : []);
          setAnalyticsCategory(queryTarget);
        }
      } catch {
        if (!cancelled) setError('Failed to load products. Please try again.');
      } finally {
        if (!cancelled) setLoading(false);
      }
    };

    loadCategoryAndProducts();
    return () => { cancelled = true; };
  }, [slug, legacyCategoryName, navigate]);

  const parentCategory = useMemo(() => {
    if (!categoryMeta?.parent || categoryTree.length === 0) return null;
    return categoryTree.find((m) => String(m._id) === String(categoryMeta.parent)) || null;
  }, [categoryMeta, categoryTree]);

  const siblingSubcategories = useMemo(() => {
    if (categoryMeta?.subcategories?.length) return categoryMeta.subcategories;
    if (parentCategory?.subcategories?.length) return parentCategory.subcategories;
    return [];
  }, [categoryMeta, parentCategory]);

  const displayLabel =
    slug.toLowerCase() === 'mobile-accessories'
      ? legacyDisplayLabel || 'Mobile Accessories'
      : categoryMeta?.name || legacyDisplayLabel || slug;

  const allBrands = useMemo(
    () =>
      [...new Set(products.map((p) => p.brand || p.details?.brand).filter(Boolean))].sort(),
    [products]
  );

  const allConditions = useMemo(
    () => [...new Set(products.map((p) => p.condition).filter(Boolean))].sort(),
    [products]
  );

  const allCompatibilities = useMemo(
    () =>
      [...new Set(products.flatMap((p) => (Array.isArray(p.compatibility) ? p.compatibility : [])))].sort(),
    [products]
  );

  const allConnectors = useMemo(
    () =>
      [...new Set(products.flatMap((p) => (Array.isArray(p.connectorTypes) ? p.connectorTypes : [])))].sort(),
    [products]
  );

  const dynamicSpecOptions = useMemo(() => {
    const templates = (categoryMeta?.specTemplates || []).filter((s) => s.filterable !== false);
    return templates
      .map((tpl) => {
        const vals = new Set(tpl.options || []);
        for (const p of products) {
          const val = p.specifications?.[tpl.key] ?? p.details?.[tpl.key];
          if (val !== undefined && val !== null && String(val).trim() !== '') {
            vals.add(String(val));
          }
        }
        return { ...tpl, values: [...vals] };
      })
      .filter((t) => t.values.length > 0);
  }, [categoryMeta, products]);

  const catalogPriceBounds = useMemo(() => {
    if (products.length === 0) return { min: 0, max: 0 };
    const bounds = products.map(getProductPriceBounds);
    return {
      min: Math.min(...bounds.map((b) => b.min)),
      max: Math.max(...bounds.map((b) => b.max)),
    };
  }, [products]);

  const activeMinPrice = minPriceParam !== null && minPriceParam !== '' ? Number(minPriceParam) : null;
  const activeMaxPrice = maxPriceParam !== null && maxPriceParam !== '' ? Number(maxPriceParam) : null;

  const filteredProducts = useMemo(() => {
    return products.filter((product) => {
      const offer = resolveProductOffer(product);
      const activeVars = product?.hasVariations && Array.isArray(product?.variations)
        ? product.variations.filter((v) => v && v.isActive !== false)
        : [];
      if (activeVars.length > 0) {
        const hasMatchingVar = activeVars.some((v) => {
          if (inStockOnly && Number(v.stock || 0) <= 0) return false;
          const vPrice = Number(v.discountPrice || v.price || product.discountPrice || product.price || 0);
          if (activeMinPrice !== null && Number.isFinite(activeMinPrice) && vPrice < activeMinPrice) return false;
          if (activeMaxPrice !== null && Number.isFinite(activeMaxPrice) && vPrice > activeMaxPrice) return false;
          return true;
        });
        if (!hasMatchingVar) return false;
      } else {
        if (inStockOnly && !offer.isAvailable) return false;
        if (activeMinPrice !== null && Number.isFinite(activeMinPrice) && offer.effectivePrice < activeMinPrice) {
          return false;
        }
        if (activeMaxPrice !== null && Number.isFinite(activeMaxPrice) && offer.effectivePrice > activeMaxPrice) {
          return false;
        }
      }
      const pBrand = product.brand || product.details?.brand || '';
      if (brandFilter && pBrand.toLowerCase() !== brandFilter.toLowerCase()) return false;
      if (conditionFilter && String(product.condition || '') !== conditionFilter) return false;
      if (compatFilter && !(product.compatibility || []).includes(compatFilter)) return false;
      if (connectorFilter && !(product.connectorTypes || []).includes(connectorFilter)) return false;
      for (const [sKey, sVal] of Object.entries(specFilters)) {
        const raw = product.specifications?.[sKey] ?? product.details?.[sKey];
        if (raw === undefined || raw === null || String(raw).toLowerCase() !== sVal.toLowerCase()) {
          return false;
        }
      }
      return true;
    });
  }, [
    products,
    activeMinPrice,
    activeMaxPrice,
    brandFilter,
    conditionFilter,
    compatFilter,
    connectorFilter,
    inStockOnly,
    specFilters,
  ]);

  const sortedProducts = useMemo(() => {
    return [...filteredProducts].sort((a, b) => {
      const effA = resolveProductOffer(a).effectivePrice;
      const effB = resolveProductOffer(b).effectivePrice;
      if (sort === 'price-asc') return effA - effB;
      if (sort === 'price-desc') return effB - effA;
      if (sort === 'newest') return new Date(b.createdAt) - new Date(a.createdAt);
      if (sort === 'oldest') return new Date(a.createdAt) - new Date(b.createdAt);
      return 0;
    });
  }, [filteredProducts, sort]);

  const totalPages = Math.max(1, Math.ceil(sortedProducts.length / PRODUCTS_PER_PAGE));
  const safePage = Math.min(currentPage, totalPages);
  const indexOfLastProduct = safePage * PRODUCTS_PER_PAGE;
  const indexOfFirstProduct = indexOfLastProduct - PRODUCTS_PER_PAGE;
  const currentProducts = sortedProducts.slice(indexOfFirstProduct, indexOfLastProduct);

  const expectedAnalyticsKey = categoryMeta?.slug || legacyCategoryName || slug;
  useAnalyticsView(
    'view_item_list',
    loading || error || analyticsCategory !== expectedAnalyticsKey
      ? []
      : currentProducts.map((p) => itemFromProduct(p)),
    'category'
  );

  const activeFilterChips = useMemo(() => {
    const chips = [];
    if (brandFilter) chips.push({ key: 'brand', label: `Brand: ${brandFilter}` });
    if (conditionFilter) chips.push({ key: 'condition', label: `Condition: ${CONDITION_LABELS[conditionFilter] || conditionFilter}` });
    if (compatFilter) chips.push({ key: 'compatibility', label: `Compatibility: ${compatFilter}` });
    if (connectorFilter) chips.push({ key: 'connector', label: `Connector: ${connectorFilter}` });
    if (inStockOnly) chips.push({ key: 'inStock', label: 'In Stock Only' });
    if (activeMinPrice !== null) chips.push({ key: 'minPrice', label: `Min: Rs. ${activeMinPrice}` });
    if (activeMaxPrice !== null) chips.push({ key: 'maxPrice', label: `Max: Rs. ${activeMaxPrice}` });
    for (const [k, v] of Object.entries(specFilters)) {
      chips.push({ key: `spec_${k}`, label: `${k}: ${v}` });
    }
    return chips;
  }, [brandFilter, conditionFilter, compatFilter, connectorFilter, inStockOnly, activeMinPrice, activeMaxPrice, specFilters]);

  const generateImageUrl = (product) => {
    if (product.images && product.images.length > 0) {
      const image = product.images[0];
      if (image.startsWith('http')) return image;
      if (image.startsWith('/uploads/')) return `${API_BASE_URL}${image}`;
      if (image.startsWith('uploads/')) return `${API_BASE_URL}/${image}`;
      return `${API_BASE_URL}/uploads/${image.replace(/^\//, '')}`;
    }
    return '/logo192.png';
  };

  const getAverageRating = (reviews = []) => {
    if (!reviews.length) return 0;
    const total = reviews.reduce((sum, r) => sum + r.rating, 0);
    return total / reviews.length;
  };

  const handlePageChange = (pageNumber) => {
    if (pageNumber >= 1 && pageNumber <= totalPages && pageNumber !== safePage) {
      setAnimationDirection(pageNumber > safePage ? 'slide-left' : 'slide-right');
      setTimeout(() => {
        updateParams({ page: pageNumber }, { resetPage: false });
        setAnimationDirection('');
        setTimeout(() => {
          headingRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }, 50);
      }, 250);
    }
  };

  if (error) {
    return (
      <div className="product-section2">
        <div className="error" data-testid="category-error">{error}</div>
      </div>
    );
  }

  return (
    <div className="product-section2">
      {/* Breadcrumb Navigation */}
      <nav className="breadcrumb" data-testid="category-breadcrumb">
        <Link to="/">Home</Link>
        {parentCategory && (
          <>
            <span className="breadcrumb-separator">/</span>
            <Link to={`/category/${parentCategory.slug}`}>{parentCategory.name}</Link>
          </>
        )}
        <span className="breadcrumb-separator">/</span>
        <span className="breadcrumb-current">{displayLabel}</span>
      </nav>

      {/* Main Category & Subcategory Navigation Pills */}
      {categoryTree.length > 0 && (
        <div className="cat-nav-pills" data-testid="category-nav-pills">
          {categoryTree.map((main) => {
            const isMainActive =
              categoryMeta?._id === main._id || parentCategory?._id === main._id;
            return (
              <Link
                key={main._id}
                to={`/category/${main.slug}`}
                className={`cat-nav-pill ${isMainActive ? 'active' : ''}`}
              >
                {main.name}
                {typeof main.productCount === 'number' ? ` (${main.productCount})` : ''}
              </Link>
            );
          })}
        </div>
      )}

      {siblingSubcategories.length > 0 && (
        <div className="cat-sub-pills" data-testid="subcategory-nav-pills">
          {siblingSubcategories.map((sub) => (
            <Link
              key={sub._id}
              to={`/category/${sub.slug}`}
              className={`cat-sub-pill ${categoryMeta?._id === sub._id ? 'active' : ''}`}
            >
              {sub.name}
            </Link>
          ))}
        </div>
      )}

      <div className="heading-with-icon">
        <h2 ref={headingRef}>{displayLabel}</h2>
        <FaSlidersH
          className="filter-toggle-icon"
          onClick={() => setShowFilters(!showFilters)}
          title="Filter & Sort"
          data-testid="category-filter-toggle"
        />
      </div>

      <p className="product-count" data-testid="category-product-count">
        {sortedProducts.length} {sortedProducts.length === 1 ? 'product' : 'products'} found
      </p>

      {activeFilterChips.length > 0 && (
        <div className="cat-active-chips" data-testid="active-filter-chips">
          {activeFilterChips.map((chip) => (
            <button
              key={chip.key}
              type="button"
              className="cat-filter-chip"
              onClick={() => updateParams({ [chip.key]: '' })}
            >
              {chip.label} ×
            </button>
          ))}
          <button
            type="button"
            className="cat-filter-reset"
            onClick={resetAllFilters}
            data-testid="reset-filters-btn"
          >
            Reset All
          </button>
        </div>
      )}

      {showFilters && (
        <div className="filter-sort-bar" data-testid="category-filter-bar">
          <div className="filter-group">
            <label>Sort:</label>
            <select value={sort} onChange={(e) => updateParams({ sort: e.target.value })}>
              {sortOptions.map((opt) => (
                <option key={opt.value} value={opt.value}>{opt.label}</option>
              ))}
            </select>
          </div>

          <div className="filter-group price-range-group">
            <label>Price:</label>
            <input
              type="number"
              placeholder={String(catalogPriceBounds.min || 0)}
              value={minPriceParam ?? ''}
              onChange={(e) => updateParams({ minPrice: e.target.value })}
              className="price-input"
              aria-label="Minimum price"
            />
            <span>-</span>
            <input
              type="number"
              placeholder={String(catalogPriceBounds.max || 0)}
              value={maxPriceParam ?? ''}
              onChange={(e) => updateParams({ maxPrice: e.target.value })}
              className="price-input"
              aria-label="Maximum price"
            />
          </div>

          {allBrands.length > 0 && (
            <div className="filter-group brand-filter-group">
              <label>Brand:</label>
              <select
                value={brandFilter}
                onChange={(e) => updateParams({ brand: e.target.value })}
                className="brand-select-dropdown"
              >
                <option value="">All Brands</option>
                {allBrands.map((brand) => (
                  <option key={brand} value={brand}>{brand}</option>
                ))}
              </select>
            </div>
          )}

          {allConditions.length > 0 && (
            <div className="filter-group">
              <label>Condition:</label>
              <select
                value={conditionFilter}
                onChange={(e) => updateParams({ condition: e.target.value })}
              >
                <option value="">All</option>
                {allConditions.map((cond) => (
                  <option key={cond} value={cond}>{CONDITION_LABELS[cond] || cond}</option>
                ))}
              </select>
            </div>
          )}

          {allCompatibilities.length > 0 && (
            <div className="filter-group">
              <label>Compatibility:</label>
              <select
                value={compatFilter}
                onChange={(e) => updateParams({ compatibility: e.target.value })}
              >
                <option value="">All</option>
                {allCompatibilities.map((c) => (
                  <option key={c} value={c}>{c}</option>
                ))}
              </select>
            </div>
          )}

          {allConnectors.length > 0 && (
            <div className="filter-group">
              <label>Connector:</label>
              <select
                value={connectorFilter}
                onChange={(e) => updateParams({ connector: e.target.value })}
              >
                <option value="">All</option>
                {allConnectors.map((c) => (
                  <option key={c} value={c}>{c}</option>
                ))}
              </select>
            </div>
          )}

          {dynamicSpecOptions.map((spec) => (
            <div className="filter-group" key={spec.key}>
              <label>{spec.label}:</label>
              <select
                value={specFilters[spec.key] || ''}
                onChange={(e) => updateParams({ [`spec_${spec.key}`]: e.target.value })}
              >
                <option value="">All</option>
                {spec.values.map((val) => (
                  <option key={val} value={val}>{val}</option>
                ))}
              </select>
            </div>
          ))}

          <div className="filter-group">
            <label className="stock-checkbox-label">
              <input
                type="checkbox"
                checked={inStockOnly}
                onChange={(e) => updateParams({ inStock: e.target.checked ? 'true' : '' })}
              />{' '}
              In Stock Only
            </label>
          </div>

          <button onClick={() => setShowFilters(false)} className="nav-info-button filter-done-button">
            Done
          </button>
        </div>
      )}

      {loading ? (
        <div className="product-grid-container">
          <div className="product-grid">
            {Array.from({ length: PRODUCTS_PER_PAGE }).map((_, i) => (
              <div className="skeleton-card" key={i}>
                <div className="skeleton skeleton-image" />
                <div className="skeleton-card-body">
                  <div className="skeleton skeleton-title" />
                  <div className="skeleton skeleton-text" />
                  <div className="skeleton skeleton-text-short" />
                  <div className="skeleton skeleton-stars" />
                  <div className="skeleton skeleton-price" />
                </div>
              </div>
            ))}
          </div>
        </div>
      ) : currentProducts.length === 0 ? (
        <div className="no-products" data-testid="category-empty-state">
          <p>No products found matching your selection.</p>
          {activeFilterChips.length > 0 ? (
            <button type="button" className="cat-filter-reset" onClick={resetAllFilters}>
              Reset Filters
            </button>
          ) : (
            <Link to="/" className="back-home-link">← Back to Home</Link>
          )}
        </div>
      ) : (
        <>
          <div className={`product-grid-container ${animationDirection}`}>
            <div className="product-grid">
              {currentProducts.map((product, index) => {
                const imageUrl = generateImageUrl(product);
                const offer = resolveProductOffer(product);
                const fullPrice = offer.effectivePrice;
                const originalPrice = offer.hasDiscount ? offer.regularPrice : null;
                const kokoTotal = fullPrice * 1.12;
                const kokoInstallment = kokoTotal / 3;
                const avgRating = getAverageRating(product.reviews);

                return (
                  <Link
                    to={`/product/${product.slug || product._id}`}
                    onClick={() =>
                      analytics.event('select_item', {
                        items: [itemFromProduct(product)],
                        item_list_id: 'category',
                      })
                    }
                    className="product-card"
                    key={product._id}
                  >
                    <img {...responsiveImage(imageUrl, { priority: index === 0 })} alt={product.name} />
                    <div className="product-card-content">
                      {(() => {
                        const badges = getProductBadges(product, { max: 2 });
                        return badges.length > 0 ? (
                          <div className="product-badge-row" data-testid="product-badges">
                            {badges.map((badge) => (
                              <span key={badge.key} className={`product-badge product-badge--${badge.tone}`}>
                                {badge.label}
                              </span>
                            ))}
                          </div>
                        ) : null;
                      })()}
                      <h3 className="product-name">{product.name}</h3>
                      {product.reviews && product.reviews.length > 0 && (
                        <div className="star-rating">
                          {[...Array(5)].map((_, i) => (
                            <span key={i} className={`star ${i < Math.round(avgRating) ? 'filled' : ''}`}>★</span>
                          ))}
                          <span className="rating-count">({product.reviews.length})</span>
                        </div>
                      )}
                      <div className="price-container">
                        <p className="product-price">
                          Rs. {fullPrice.toLocaleString()}
                          {originalPrice && (
                            <span className="original-price">Rs. {originalPrice.toLocaleString()}</span>
                          )}
                        </p>
                      </div>
                      {product.kokoPay && (
                        <p className="koko-pay-text">
                          or pay in 3 x Rs. {Math.round(kokoInstallment).toLocaleString()} with{' '}
                          <span className="koko-badge">
                            <span className="koko-ko1">K</span>
                            <span className="koko-o1">O</span>
                            <span className="koko-ko2">K</span>
                            <span className="koko-o2">O</span>
                          </span>
                        </p>
                      )}
                    </div>
                  </Link>
                );
              })}
            </div>
          </div>

          {totalPages > 1 && (
            <div className="pagination-container">
              <button
                className="pagination-btn"
                onClick={() => handlePageChange(safePage - 1)}
                disabled={safePage === 1}
              >
                ← Prev
              </button>
              <div className="pagination-numbers">
                {Array.from({ length: totalPages }, (_, i) => i + 1).map((number) => (
                  <button
                    key={number}
                    className={`pagination-number ${safePage === number ? 'active' : ''}`}
                    onClick={() => handlePageChange(number)}
                  >
                    {number}
                  </button>
                ))}
              </div>
              <button
                className="pagination-btn"
                onClick={() => handlePageChange(safePage + 1)}
                disabled={safePage === totalPages}
              >
                Next →
              </button>
            </div>
          )}
        </>
      )}

      <Footer />
    </div>
  );
};

export default CategoryPage;
