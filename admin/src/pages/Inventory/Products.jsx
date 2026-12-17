import React, { useState, useEffect, useMemo, useCallback } from 'react';
import axios from '../../utils/api';
import { useNavigate } from 'react-router-dom';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import {
  faBox,
  faCopy,
  faCheck,
  faPen,
  faHistory,
  faBoxArchive,
  faRotateLeft,
  faStar,
  faDownload,
} from '@fortawesome/free-solid-svg-icons';
import {
  QuickPriceModal,
  QuickStockModal,
  ProductStatusModal,
  ProductHistoryModal,
} from './ProductQuickModals';
import './Products.css';

const PAGE_SIZE = 20;
const NEW_ARRIVAL_WINDOW_MS = 30 * 24 * 60 * 60 * 1000;

const getStatusKey = (product) => {
  if (product.status === 'archived' || product.archivedAt) return 'archived';
  if (product.status === 'inactive' || product.isActive === false) return 'inactive';
  return 'active';
};

const getEffectiveStock = (product) => {
  if (typeof product.effectiveStock === 'number') return product.effectiveStock;
  if (product.hasVariations && Array.isArray(product.variations)) {
    return product.variations
      .filter((v) => v && v.isActive !== false)
      .reduce((sum, v) => sum + Math.max(0, Number(v.stock) || 0), 0);
  }
  return Math.max(0, Number(product.stock) || 0);
};

const getPricingSummary = (product) => {
  let regular = Number(product.price) || 0;
  let selling = product.discountPrice && product.discountPrice < regular ? Number(product.discountPrice) : regular;

  if (product.hasVariations && Array.isArray(product.variations)) {
    const activeVars = product.variations.filter((v) => v && v.isActive !== false);
    const pool = activeVars.length ? activeVars : product.variations;
    const offers = pool
      .map((v) => {
        const vr = Number(v.price ?? regular) || 0;
        const vs = v.discountPrice && v.discountPrice < vr ? Number(v.discountPrice) : vr;
        return { regular: vr, selling: vs };
      })
      .filter((o) => o.regular > 0);
    if (offers.length) {
      offers.sort((a, b) => a.selling - b.selling);
      regular = offers[0].regular;
      selling = offers[0].selling;
    }
  }
  const hasDiscount = selling > 0 && regular > selling;
  const savePct = hasDiscount ? Math.round(((regular - selling) / regular) * 100) : 0;
  return { regular, selling, hasDiscount, savePct };
};

const getPromotionalBadges = (product, stock, pricing) => {
  const badges = [];
  if (pricing.hasDiscount && pricing.savePct > 0) {
    badges.push({ key: 'save', label: `Save ${pricing.savePct}%`, cls: 'evx-badge-save' });
    badges.push({ key: 'sale', label: 'On Sale', cls: 'evx-badge-sale' });
  }
  if (stock <= 0) {
    badges.push({ key: 'oos', label: 'Out of Stock', cls: 'evx-badge-oos' });
  } else if (stock < 5) {
    badges.push({ key: 'low', label: 'Low Stock', cls: 'evx-badge-low' });
  }
  if (product.isFeatured) {
    badges.push({ key: 'featured', label: 'Featured', cls: 'evx-badge-featured' });
  }
  if (product.bestSeller) {
    badges.push({ key: 'best', label: 'Best Seller', cls: 'evx-badge-best' });
  }
  const createdMs = product.createdAt ? new Date(product.createdAt).getTime() : 0;
  const isRecent = createdMs > 0 && Date.now() - createdMs <= NEW_ARRIVAL_WINDOW_MS;
  if (product.isNewArrival || isRecent) {
    badges.push({ key: 'new', label: 'New Arrival', cls: 'evx-badge-new' });
  }
  const hasSavingsBadge = badges.some((badge) => badge.key === 'save');

  return badges
    .filter((badge) => !hasSavingsBadge || badge.key !== 'sale')
    .slice(0, 4);
};

const Products = () => {
  const navigate = useNavigate();
  const API_BASE_URL = process.env.REACT_APP_API_BASE_URL;

  const [products, setProducts] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [statusFilter, setStatusFilter] = useState('all');
  const [searchTerm, setSearchTerm] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('all');
  const [dynamicCategories, setDynamicCategories] = useState([]);

  useEffect(() => {
    axios
      .get(`${API_BASE_URL}/api/categories?includeEmpty=true`)
      .then((res) => setDynamicCategories(Array.isArray(res.data) ? res.data : []))
      .catch(() => setDynamicCategories([]));
  }, [API_BASE_URL]);
  const [sortBy, setSortBy] = useState('newest');
  const [page, setPage] = useState(1);
  const [selectedIds, setSelectedIds] = useState([]);
  const [copiedId, setCopiedId] = useState('');
  const [bulkBusy, setBulkBusy] = useState(false);

  const [priceModalProduct, setPriceModalProduct] = useState(null);
  const [stockModalProduct, setStockModalProduct] = useState(null);
  const [statusModalState, setStatusModalState] = useState(null);
  const [historyModalProduct, setHistoryModalProduct] = useState(null);

  const fetchProducts = useCallback(async () => {
    try {
      setLoading(true);
      const response = await axios.get(`${API_BASE_URL}/api/products/admin/list`);
      setProducts(Array.isArray(response.data) ? response.data : []);
      setError(null);
    } catch {
      setError('Error fetching products');
    } finally {
      setLoading(false);
    }
  }, [API_BASE_URL]);

  useEffect(() => {
    fetchProducts();
  }, [fetchProducts]);

  const counts = useMemo(() => {
    const summary = { all: products.length, active: 0, inactive: 0, archived: 0, low_stock: 0, out_of_stock: 0 };
    for (const p of products) {
      const sk = getStatusKey(p);
      summary[sk] += 1;
      if (sk === 'active') {
        const stock = getEffectiveStock(p);
        if (stock <= 0) summary.out_of_stock += 1;
        else if (stock < 5) summary.low_stock += 1;
      }
    }
    return summary;
  }, [products]);

  const categories = useMemo(
    () => [...new Set(products.map((p) => p.category).filter(Boolean))].sort(),
    [products]
  );

  const filteredProducts = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    const list = products.filter((p) => {
      const sk = getStatusKey(p);
      const stock = getEffectiveStock(p);
      if (statusFilter === 'active' && sk !== 'active') return false;
      if (statusFilter === 'inactive' && sk !== 'inactive') return false;
      if (statusFilter === 'archived' && sk !== 'archived') return false;
      if (statusFilter === 'low_stock' && !(sk === 'active' && stock > 0 && stock < 5)) return false;
      if (statusFilter === 'out_of_stock' && !(sk === 'active' && stock <= 0)) return false;
      if (categoryFilter !== 'all') {
        if (categoryFilter.startsWith('cat:')) {
          const catId = categoryFilter.slice(4);
          if (String(p.mainCategory || '') !== catId && String(p.subcategory || '') !== catId) return false;
        } else if (p.category !== categoryFilter) {
          return false;
        }
      }
      if (q) {
        const varMatch = (p.variations || []).some((v) =>
          [v?.sku, v?.barcode, v?.gtin, v?.mpn].some((val) => String(val || '').toLowerCase().includes(q))
        );
        const directMatch = [p.name, p.productCode, p.productId, p.barcode, p.gtin, p.mpn, p.modelNumber].some((val) =>
          String(val || '').toLowerCase().includes(q)
        );
        if (!directMatch && !varMatch) return false;
      }
      return true;
    });

    list.sort((a, b) => {
      if (sortBy === 'name_asc') return String(a.name || '').localeCompare(String(b.name || ''));
      if (sortBy === 'price_asc') return getPricingSummary(a).selling - getPricingSummary(b).selling;
      if (sortBy === 'price_desc') return getPricingSummary(b).selling - getPricingSummary(a).selling;
      if (sortBy === 'stock_asc') return getEffectiveStock(a) - getEffectiveStock(b);
      if (sortBy === 'stock_desc') return getEffectiveStock(b) - getEffectiveStock(a);
      return new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime();
    });
    return list;
  }, [products, statusFilter, categoryFilter, searchTerm, sortBy]);

  const totalPages = Math.max(1, Math.ceil(filteredProducts.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const pageItems = filteredProducts.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE);

  useEffect(() => {
    setPage(1);
  }, [statusFilter, categoryFilter, searchTerm, sortBy]);

  const handleProductPatched = (updated) => {
    if (!updated?._id) return;
    setProducts((prev) =>
      prev.map((item) => {
        if (item._id !== updated._id) return item;
        return {
          ...item,
          ...updated,
          effectiveStock: updated.hasVariations
            ? (updated.variations || [])
              .filter((v) => v && v.isActive !== false)
              .reduce((sum, v) => sum + Math.max(0, Number(v.stock) || 0), 0)
            : Math.max(0, Number(updated.stock) || 0),
        };
      })
    );
  };

  const handleCopyCode = async (code, id) => {
    if (!code) return;
    try {
      await navigator.clipboard.writeText(code);
      setCopiedId(id);
      setTimeout(() => setCopiedId((curr) => (curr === id ? '' : curr)), 1500);
    } catch {
      /* Clipboard permission unavailable; ignore silently */
    }
  };

  const handleQuickActiveToggle = async (product) => {
    const sk = getStatusKey(product);
    if (sk === 'archived') return;
    const nextStatus = sk === 'active' ? 'inactive' : 'active';
    try {
      const { data } = await axios.patch(`${API_BASE_URL}/api/products/${product._id}/status`, { status: nextStatus });
      handleProductPatched(data);
    } catch (err) {
      alert(err?.response?.data?.message || 'Failed to update product status.');
    }
  };

  const handleToggleFeatured = async (product) => {
    try {
      const { data } = await axios.patch(`${API_BASE_URL}/api/products/${product._id}/featured`, {
        isFeatured: !product.isFeatured,
      });
      handleProductPatched(data);
    } catch (err) {
      alert(err?.response?.data?.message || 'Failed to update featured flag.');
    }
  };

  const handleToggleSelectAllPage = () => {
    const pageIds = pageItems.map((p) => p._id);
    const allSelected = pageIds.length > 0 && pageIds.every((id) => selectedIds.includes(id));
    if (allSelected) {
      setSelectedIds((prev) => prev.filter((id) => !pageIds.includes(id)));
    } else {
      setSelectedIds((prev) => [...new Set([...prev, ...pageIds])]);
    }
  };

  const handleToggleSelectOne = (id) => {
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  const handleBulkStatus = async (status) => {
    if (!selectedIds.length) return;
    setBulkBusy(true);
    try {
      await axios.patch(`${API_BASE_URL}/api/products/admin/bulk-status`, {
        productIds: selectedIds,
        status,
      });
      await fetchProducts();
      setSelectedIds([]);
    } catch (err) {
      alert(err?.response?.data?.message || 'Bulk update failed.');
    } finally {
      setBulkBusy(false);
    }
  };

  const handleExportCsv = async () => {
    try {
      const statusParam = ['active', 'inactive', 'archived'].includes(statusFilter) ? statusFilter : 'all';
      const { data } = await axios.get(`${API_BASE_URL}/api/products/admin/export`, {
        params: {
          status: statusParam,
          search: searchTerm.trim(),
          category: categoryFilter,
        },
        responseType: 'blob',
      });
      const url = window.URL.createObjectURL(new Blob([data], { type: 'text/csv;charset=utf-8;' }));
      const link = document.createElement('a');
      link.href = url;
      link.download = `evolexx-products-${statusFilter}.csv`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.URL.revokeObjectURL(url);
    } catch {
      alert('Failed to export CSV.');
    }
  };

  if (loading) {
    return (
      <div className="loading-container">
        <div className="loading-spinner"></div>
        <p className="loading-text">Loading Products...</p>
      </div>
    );
  }

  if (error) {
    return <div className="alert alert-error">{error}</div>;
  }

  const tabs = [
    { key: 'all', label: 'All', count: counts.all },
    { key: 'active', label: 'Active', count: counts.active },
    { key: 'inactive', label: 'Inactive', count: counts.inactive },
    { key: 'archived', label: 'Archived', count: counts.archived },
    { key: 'low_stock', label: 'Low Stock', count: counts.low_stock },
    { key: 'out_of_stock', label: 'Out of Stock', count: counts.out_of_stock },
  ];

  return (
    <div>
      <div className="evx-inv-header">
        <div>
          <h1 className="page-title">Manage Products</h1>
          <p className="page-subtitle">
            {counts.all} total · {counts.active} active · {counts.low_stock} low stock · {counts.out_of_stock} out of stock
          </p>
        </div>
        <div className="evx-inv-header-actions">
          <button type="button" className="btn btn-secondary" onClick={handleExportCsv}>
            <FontAwesomeIcon icon={faDownload} style={{ marginRight: '0.4rem' }} />
            Export CSV
          </button>
          <button
            type="button"
            onClick={() => navigate('/AddProduct')}
            className="btn btn-primary"
            style={{ background: '#0f172a', border: 'none' }}
          >
            Add Product
          </button>
        </div>
      </div>

      <div className="evx-inv-tabs" role="tablist" aria-label="Product status filters">
        {tabs.map((t) => (
          <button
            key={t.key}
            type="button"
            role="tab"
            aria-selected={statusFilter === t.key}
            className={`evx-inv-tab ${statusFilter === t.key ? 'active' : ''}`}
            onClick={() => setStatusFilter(t.key)}
          >
            <span>{t.label}</span>
            <span className="evx-inv-tab-count">{t.count}</span>
          </button>
        ))}
      </div>

      <div className="evx-inv-toolbar">
        <input
          type="text"
          className="form-input"
          placeholder="Search name, product code, SKU, barcode, GTIN, MPN..."
          value={searchTerm}
          onChange={(e) => setSearchTerm(e.target.value)}
          style={{ marginBottom: 0 }}
        />
        <select
          className="form-select"
          value={categoryFilter}
          onChange={(e) => setCategoryFilter(e.target.value)}
          style={{ marginBottom: 0 }}
        >
          <option value="all">All Categories</option>
          {dynamicCategories.map((main) => (
            <React.Fragment key={main._id}>
              <option value={`cat:${main._id}`}>{main.name}</option>
              {(main.subcategories || []).map((sub) => (
                <option key={sub._id} value={`cat:${sub._id}`}>— {sub.name}</option>
              ))}
            </React.Fragment>
          ))}
          {categories.map((cat) => (
            <option key={cat} value={cat}>{cat} (Legacy)</option>
          ))}
        </select>
        <select
          className="form-select"
          value={sortBy}
          onChange={(e) => setSortBy(e.target.value)}
          style={{ marginBottom: 0 }}
        >
          <option value="newest">Sort: Newest</option>
          <option value="name_asc">Sort: Name A–Z</option>
          <option value="price_asc">Sort: Price Low–High</option>
          <option value="price_desc">Sort: Price High–Low</option>
          <option value="stock_asc">Sort: Stock Low–High</option>
          <option value="stock_desc">Sort: Stock High–Low</option>
        </select>
      </div>

      {selectedIds.length > 0 && (
        <div className="evx-inv-bulkbar">
          <span style={{ fontSize: '0.85rem', fontWeight: 600 }}>
            {selectedIds.length} product(s) selected
          </span>
          <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
            <button type="button" className="btn btn-secondary" disabled={bulkBusy} onClick={() => handleBulkStatus('active')}>
              Activate Selected
            </button>
            <button type="button" className="btn btn-secondary" disabled={bulkBusy} onClick={() => handleBulkStatus('inactive')}>
              Deactivate Selected
            </button>
            <button type="button" className="evx-inline-edit-btn" onClick={() => setSelectedIds([])}>
              Clear Selection
            </button>
          </div>
        </div>
      )}

      {/* Desktop Table */}
      <div className="admin-table-container evx-desktop-table">
        <div className="admin-table-scroll">
          <table className="admin-table">
            <thead>
              <tr>
                <th style={{ width: '36px' }}>
                  <input
                    type="checkbox"
                    aria-label="Select all on page"
                    checked={pageItems.length > 0 && pageItems.every((p) => selectedIds.includes(p._id))}
                    onChange={handleToggleSelectAllPage}
                  />
                </th>
                <th style={{ width: '56px' }}>Image</th>
                <th>Product & Codes</th>
                <th>Price</th>
                <th>Stock</th>
                <th>Status</th>
                <th style={{ textAlign: 'right' }}>Actions</th>
              </tr>
            </thead>
            <tbody>
              {pageItems.length === 0 ? (
                <tr>
                  <td colSpan="7">
                    <div className="empty-state">
                      <div className="empty-state-icon"><FontAwesomeIcon icon={faBox} /></div>
                      <div className="empty-state-title">No products found</div>
                      <div className="empty-state-text">Try adjusting your search or filter tabs.</div>
                    </div>
                  </td>
                </tr>
              ) : (
                pageItems.map((product) => {
                  const sk = getStatusKey(product);
                  const stock = getEffectiveStock(product);
                  const pricing = getPricingSummary(product);
                  const badges = getPromotionalBadges(product, stock, pricing);
                  const codeText = product.productCode || product.productId;
                  const varSkus = (product.variations || []).map((v) => v?.sku).filter(Boolean);

                  return (
                    <tr key={product._id}>
                      <td>
                        <input
                          type="checkbox"
                          aria-label={`Select ${product.name}`}
                          checked={selectedIds.includes(product._id)}
                          onChange={() => handleToggleSelectOne(product._id)}
                        />
                      </td>
                      <td>
                        {product.images?.[0] ? (
                          <img
                            src={product.images[0]}
                            alt={product.name}
                            style={{ width: '48px', height: '48px', objectFit: 'cover', borderRadius: '0.375rem', border: '1px solid #e2e8f0' }}
                          />
                        ) : (
                          <div style={{ width: '48px', height: '48px', background: '#f1f5f9', borderRadius: '0.375rem', display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#94a3b8' }}>
                            <FontAwesomeIcon icon={faBox} />
                          </div>
                        )}
                      </td>
                      <td>
                        <div style={{ fontWeight: 600, color: '#0f172a', marginBottom: '0.25rem' }}>{product.name}</div>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '0.45rem', flexWrap: 'wrap' }}>
                          <span className="evx-code-chip">
                            {codeText}
                            <button
                              type="button"
                              className="evx-copy-btn"
                              title="Copy product code"
                              onClick={() => handleCopyCode(codeText, product._id)}
                            >
                              <FontAwesomeIcon icon={copiedId === product._id ? faCheck : faCopy} />
                            </button>
                          </span>
                          <span style={{ fontSize: '0.75rem', color: '#64748b' }}>{product.category}</span>
                        </div>
                        {varSkus.length > 0 && (
                          <div className="evx-sku-list">
                            {varSkus.slice(0, 3).map((sku) => (
                              <span key={sku} className="evx-sku-pill">{sku}</span>
                            ))}
                            {varSkus.length > 3 && (
                              <span className="evx-sku-pill">+{varSkus.length - 3} SKUs</span>
                            )}
                          </div>
                        )}
                        {badges.length > 0 && (
                          <div className="evx-promo-row">
                            {badges.map((b) => (
                              <span key={b.key} className={`evx-badge ${b.cls}`}>{b.label}</span>
                            ))}
                          </div>
                        )}
                      </td>
                      <td>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem' }}>
                          <div>
                            <div style={{ fontWeight: 700, color: '#0f172a' }}>LKR {pricing.selling.toLocaleString()}</div>
                            {pricing.hasDiscount && (
                              <div style={{ fontSize: '0.75rem', color: '#94a3b8', textDecoration: 'line-through' }}>
                                LKR {pricing.regular.toLocaleString()}
                              </div>
                            )}
                          </div>
                          <button
                            type="button"
                            className="evx-inline-edit-btn"
                            title="Quick edit price"
                            aria-label={`Quick edit price for ${product.name}`}
                            onClick={() => setPriceModalProduct(product)}
                          >
                            <FontAwesomeIcon icon={faPen} />
                          </button>
                        </div>
                      </td>
                      <td>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem' }}>
                          <span style={{ fontWeight: 700, color: stock <= 0 ? '#991b1b' : stock < 5 ? '#9a3412' : '#0f172a' }}>
                            {stock}
                          </span>
                          <button
                            type="button"
                            className="evx-inline-edit-btn"
                            title="Quick adjust stock"
                            aria-label={`Adjust stock for ${product.name}`}
                            onClick={() => setStockModalProduct(product)}
                          >
                            Qty
                          </button>
                        </div>
                      </td>
                      <td>
                        {sk === 'archived' ? (
                          <span className="evx-badge evx-badge-archived">Archived</span>
                        ) : (
                          <label className="evx-switch" title="Toggle Active/Inactive">
                            <input
                              type="checkbox"
                              checked={sk === 'active'}
                              onChange={() => handleQuickActiveToggle(product)}
                            />
                            <span>{sk === 'active' ? 'Active' : 'Inactive'}</span>
                          </label>
                        )}
                      </td>
                      <td>
                        <div style={{ display: 'flex', gap: '0.35rem', justifyContent: 'flex-end', flexWrap: 'wrap' }}>
                          <button
                            type="button"
                            className="evx-inline-edit-btn"
                            title={product.isFeatured ? 'Unmark Featured' : 'Mark Featured'}
                            onClick={() => handleToggleFeatured(product)}
                            style={product.isFeatured ? { borderColor: '#db2777', color: '#9d174d', background: '#fdf2f8' } : undefined}
                          >
                            <FontAwesomeIcon icon={faStar} />
                          </button>
                          <button
                            type="button"
                            className="evx-inline-edit-btn"
                            onClick={() => setHistoryModalProduct(product)}
                          >
                            <FontAwesomeIcon icon={faHistory} /> History
                          </button>
                          <button
                            type="button"
                            className="btn btn-secondary"
                            style={{ padding: '0.28rem 0.6rem', fontSize: '0.78rem' }}
                            onClick={() => navigate(`/EditProduct/${product._id}`)}
                          >
                            Edit
                          </button>
                          {sk === 'archived' ? (
                            <button
                              type="button"
                              className="evx-inline-edit-btn"
                              onClick={() => setStatusModalState({ product, targetStatus: 'active' })}
                            >
                              <FontAwesomeIcon icon={faRotateLeft} /> Restore
                            </button>
                          ) : (
                            <button
                              type="button"
                              className="evx-inline-edit-btn"
                              onClick={() => setStatusModalState({ product, targetStatus: 'archived' })}
                              style={{ color: '#991b1b' }}
                            >
                              <FontAwesomeIcon icon={faBoxArchive} /> Archive
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Mobile Cards */}
      <div className="evx-mobile-cards">
        {pageItems.length === 0 ? (
          <div className="empty-state">
            <div className="empty-state-icon"><FontAwesomeIcon icon={faBox} /></div>
            <div className="empty-state-title">No products found</div>
          </div>
        ) : (
          pageItems.map((product) => {
            const sk = getStatusKey(product);
            const stock = getEffectiveStock(product);
            const pricing = getPricingSummary(product);
            const badges = getPromotionalBadges(product, stock, pricing);
            const codeText = product.productCode || product.productId;
            return (
              <div key={product._id} className="evx-mobile-card">
                <div style={{ display: 'flex', gap: '0.75rem', alignItems: 'flex-start' }}>
                  <input
                    type="checkbox"
                    checked={selectedIds.includes(product._id)}
                    onChange={() => handleToggleSelectOne(product._id)}
                  />
                  {product.images?.[0] && (
                    <img
                      src={product.images[0]}
                      alt={product.name}
                      style={{ width: '56px', height: '56px', objectFit: 'cover', borderRadius: '0.4rem' }}
                    />
                  )}
                  <div style={{ flex: 1 }}>
                    <div style={{ fontWeight: 700, color: '#0f172a' }}>{product.name}</div>
                    <div className="evx-code-chip" style={{ marginTop: '0.25rem' }}>{codeText}</div>
                    <div className="evx-promo-row">
                      {badges.map((b) => (
                        <span key={b.key} className={`evx-badge ${b.cls}`}>{b.label}</span>
                      ))}
                    </div>
                  </div>
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: '0.75rem', paddingTop: '0.65rem', borderTop: '1px solid #f1f5f9' }}>
                  <div>
                    <div style={{ fontWeight: 700 }}>LKR {pricing.selling.toLocaleString()}</div>
                    <div style={{ fontSize: '0.75rem', color: '#64748b' }}>Qty: {stock} · {sk}</div>
                  </div>
                  <div style={{ display: 'flex', gap: '0.35rem', flexWrap: 'wrap' }}>
                    <button type="button" className="evx-inline-edit-btn" onClick={() => setPriceModalProduct(product)}>Price</button>
                    <button type="button" className="evx-inline-edit-btn" onClick={() => setStockModalProduct(product)}>Stock</button>
                    <button type="button" className="evx-inline-edit-btn" onClick={() => setHistoryModalProduct(product)}>History</button>
                    <button type="button" className="evx-inline-edit-btn" onClick={() => navigate(`/EditProduct/${product._id}`)}>Edit</button>
                  </div>
                </div>
              </div>
            );
          })
        )}
      </div>

      {/* Pagination */}
      <div className="evx-pagination">
        <span style={{ fontSize: '0.82rem', color: '#64748b' }}>
          Showing {pageItems.length} of {filteredProducts.length} products
        </span>
        <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'center' }}>
          <button
            type="button"
            className="evx-inline-edit-btn"
            disabled={safePage <= 1}
            onClick={() => setPage((p) => p - 1)}
          >
            Previous
          </button>
          <span style={{ fontSize: '0.82rem' }}>Page {safePage} of {totalPages}</span>
          <button
            type="button"
            className="evx-inline-edit-btn"
            disabled={safePage >= totalPages}
            onClick={() => setPage((p) => p + 1)}
          >
            Next
          </button>
        </div>
      </div>

      {priceModalProduct && (
        <QuickPriceModal
          product={priceModalProduct}
          apiBaseUrl={API_BASE_URL}
          onClose={() => setPriceModalProduct(null)}
          onSaved={handleProductPatched}
        />
      )}
      {stockModalProduct && (
        <QuickStockModal
          product={stockModalProduct}
          apiBaseUrl={API_BASE_URL}
          onClose={() => setStockModalProduct(null)}
          onSaved={handleProductPatched}
        />
      )}
      {statusModalState && (
        <ProductStatusModal
          product={statusModalState.product}
          targetStatus={statusModalState.targetStatus}
          apiBaseUrl={API_BASE_URL}
          onClose={() => setStatusModalState(null)}
          onSaved={handleProductPatched}
        />
      )}
      {historyModalProduct && (
        <ProductHistoryModal
          product={historyModalProduct}
          apiBaseUrl={API_BASE_URL}
          onClose={() => setHistoryModalProduct(null)}
        />
      )}
    </div>
  );
};

export default Products;
