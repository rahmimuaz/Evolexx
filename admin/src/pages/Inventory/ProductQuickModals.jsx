import React, { useState, useEffect, useCallback } from 'react';
import axios from '../../utils/api';

const STOCK_REASONS = [
  { value: 'restock', label: 'Restock / Supplier Delivery' },
  { value: 'physical_count', label: 'Physical Count / Stock Take' },
  { value: 'supplier_receipt', label: 'Supplier Receipt' },
  { value: 'damage_writeoff', label: 'Damage Write-off' },
  { value: 'loss_writeoff', label: 'Loss Write-off' },
  { value: 'return_adjustment', label: 'Return Adjustment' },
  { value: 'correction', label: 'Inventory Correction' },
  { value: 'initial_stock', label: 'Initial Stock' },
];

const formatVariationLabel = (v) => {
  if (!v) return 'Variation';
  const attrs = v.attributes && typeof v.attributes === 'object'
    ? Object.entries(v.attributes).map(([k, val]) => `${k}: ${val}`).join(' · ')
    : '';
  return [attrs || 'Variation', v.sku ? `(${v.sku})` : ''].filter(Boolean).join(' ');
};

const formatCurrency = (val) =>
  val === null || val === undefined || val === '' ? '—' : `LKR ${Number(val).toLocaleString()}`;

export const QuickPriceModal = ({ product, apiBaseUrl, onClose, onSaved }) => {
  const [liveProduct, setLiveProduct] = useState(product);
  const [targetVarId, setTargetVarId] = useState(
    product.hasVariations && product.variations?.length ? String(product.variations[0]._id) : ''
  );
  const selectedVar = liveProduct.hasVariations
    ? (liveProduct.variations || []).find((v) => String(v._id) === targetVarId) || liveProduct.variations?.[0]
    : null;

  const [price, setPrice] = useState(String(selectedVar?.price ?? liveProduct.price ?? ''));
  const [discountPrice, setDiscountPrice] = useState(
    selectedVar ? (selectedVar.discountPrice ?? '') : (liveProduct.discountPrice ?? '')
  );
  const [reason, setReason] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [staleNotice, setStaleNotice] = useState('');

  useEffect(() => {
    const v = liveProduct.hasVariations
      ? (liveProduct.variations || []).find((item) => String(item._id) === targetVarId)
      : null;
    setPrice(String(v?.price ?? liveProduct.price ?? ''));
    setDiscountPrice(v ? (v.discountPrice ?? '') : (liveProduct.discountPrice ?? ''));
  }, [targetVarId, liveProduct]);

  const numPrice = Number(price);
  const numDiscount = discountPrice === '' || discountPrice === null ? null : Number(discountPrice);
  const discountPct =
    Number.isFinite(numPrice) && numPrice > 0 && Number.isFinite(numDiscount) && numDiscount > 0 && numDiscount < numPrice
      ? Math.round(((numPrice - numDiscount) / numPrice) * 100)
      : 0;

  const refreshStale = async () => {
    try {
      const { data } = await axios.get(`${apiBaseUrl}/api/products/admin/${liveProduct._id}`);
      setLiveProduct(data);
      setStaleNotice('Latest price values refreshed from server. Review and save again.');
      setError('');
    } catch {
      setError('Could not refresh product prices. Please reload.');
    }
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');
    setStaleNotice('');
    if (!Number.isFinite(numPrice) || numPrice <= 0) {
      setError('Regular price must be greater than 0.');
      return;
    }
    if (numDiscount !== null && (!Number.isFinite(numDiscount) || numDiscount <= 0 || numDiscount >= numPrice)) {
      setError('Discounted price must be positive and strictly less than regular price.');
      return;
    }

    setSaving(true);
    try {
      const payload = {
        price: numPrice,
        discountPrice: numDiscount === null ? null : numDiscount,
        expectedPriceRevision: liveProduct.priceRevision ?? 0,
        ...(reason.trim() ? { reason: reason.trim() } : {}),
        ...(selectedVar?._id ? { variationId: selectedVar._id } : {}),
      };
      const { data } = await axios.patch(`${apiBaseUrl}/api/products/${liveProduct._id}/price`, payload);
      onSaved(data);
      onClose();
    } catch (err) {
      if (err?.response?.status === 409) {
        await refreshStale();
      } else {
        setError(err?.response?.data?.message || 'Failed to update price.');
      }
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="evx-modal-backdrop" role="dialog" aria-modal="true" aria-label="Quick price edit">
      <div className="evx-modal-dialog">
        <div className="evx-modal-header">
          <div>
            <h3 style={{ margin: 0, fontSize: '1.05rem', fontWeight: 700 }}>Quick Price Edit</h3>
            <p style={{ margin: '0.2rem 0 0', fontSize: '0.8rem', color: '#64748b' }}>
              {liveProduct.name} · Rev #{liveProduct.priceRevision ?? 0}
            </p>
          </div>
          <button type="button" className="evx-inline-edit-btn" onClick={onClose}>Close</button>
        </div>

        {error && <div className="alert alert-error" style={{ marginBottom: '0.75rem' }}>{error}</div>}
        {staleNotice && <div className="alert alert-warning" style={{ marginBottom: '0.75rem' }}>{staleNotice}</div>}

        <form onSubmit={handleSubmit}>
          {liveProduct.hasVariations && (liveProduct.variations || []).length > 0 && (
            <div style={{ marginBottom: '0.85rem' }}>
              <label className="form-label">Target Variation</label>
              <select
                className="form-select"
                value={targetVarId}
                onChange={(e) => setTargetVarId(e.target.value)}
              >
                {liveProduct.variations.map((v) => (
                  <option key={v._id} value={v._id}>{formatVariationLabel(v)}</option>
                ))}
              </select>
            </div>
          )}

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.75rem', marginBottom: '0.85rem' }}>
            <div>
              <label className="form-label">Regular Price (LKR)</label>
              <input
                type="number"
                step="0.01"
                min="1"
                className="form-input"
                value={price}
                onChange={(e) => setPrice(e.target.value)}
                required
              />
            </div>
            <div>
              <label className="form-label">Discounted Price (Optional)</label>
              <input
                type="number"
                step="0.01"
                min="1"
                className="form-input"
                placeholder="Leave blank for none"
                value={discountPrice}
                onChange={(e) => setDiscountPrice(e.target.value)}
              />
            </div>
          </div>

          {discountPct > 0 && (
            <div style={{ marginBottom: '0.85rem', fontSize: '0.82rem', color: '#166534', background: '#dcfce7', padding: '0.5rem 0.75rem', borderRadius: '0.4rem' }}>
              Customer saves <strong>{discountPct}%</strong> (Selling at LKR {numDiscount.toLocaleString()} instead of LKR {numPrice.toLocaleString()}).
            </div>
          )}

          <div style={{ marginBottom: '0.5rem' }}>
            <label className="form-label">Change Reason (Optional)</label>
            <input
              type="text"
              className="form-input"
              maxLength={200}
              placeholder="e.g., Weekend promotion, supplier price update"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
            />
          </div>

          <div className="evx-modal-footer">
            <button type="button" className="btn btn-secondary" onClick={onClose}>Cancel</button>
            <button type="submit" className="btn btn-primary" disabled={saving}>
              {saving ? 'Saving...' : 'Save Price'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};

export const QuickStockModal = ({ product, apiBaseUrl, onClose, onSaved }) => {
  const [liveProduct, setLiveProduct] = useState(product);
  const [targetVarId, setTargetVarId] = useState(
    product.hasVariations && product.variations?.length ? String(product.variations[0]._id) : ''
  );
  const [mode, setMode] = useState('add');
  const [quantity, setQuantity] = useState('1');
  const [reason, setReason] = useState('restock');
  const [notes, setNotes] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [staleNotice, setStaleNotice] = useState('');

  const selectedVar = liveProduct.hasVariations
    ? (liveProduct.variations || []).find((v) => String(v._id) === targetVarId) || liveProduct.variations?.[0]
    : null;
  const currentQty = selectedVar ? (Number(selectedVar.stock) || 0) : (Number(liveProduct.stock) || 0);

  const refreshStale = async () => {
    try {
      const { data } = await axios.get(`${apiBaseUrl}/api/products/admin/${liveProduct._id}`);
      setLiveProduct(data);
      setStaleNotice('Latest stock values refreshed from server. Review and retry.');
      setError('');
    } catch {
      setError('Could not refresh stock values. Please reload.');
    }
  };

  const handleToggleVariationVisibility = async () => {
    if (!selectedVar) return;
    setError('');
    setSaving(true);
    try {
      const { data } = await axios.patch(
        `${apiBaseUrl}/api/products/${liveProduct._id}/variations/${selectedVar._id}/status`,
        { isActive: selectedVar.isActive === false }
      );
      setLiveProduct(data);
      onSaved(data);
    } catch (err) {
      setError(err?.response?.data?.message || 'Failed to update variation visibility.');
    } finally {
      setSaving(false);
    }
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');
    setStaleNotice('');
    const num = Number(quantity);
    if (!Number.isInteger(num) || (mode !== 'set' && num < 1) || (mode === 'set' && num < 0)) {
      setError(mode === 'set' ? 'New stock must be a whole number >= 0.' : 'Quantity must be a positive whole number.');
      return;
    }

    setSaving(true);
    try {
      const payload = {
        mode: mode === 'set' ? 'set' : 'delta',
        ...(mode === 'set' ? { newStock: num } : { delta: mode === 'add' ? num : -num }),
        reason,
        notes,
        expectedStockRevision: liveProduct.stockRevision ?? 0,
        ...(selectedVar?._id ? { variationId: selectedVar._id } : {}),
      };
      const { data } = await axios.patch(`${apiBaseUrl}/api/products/${liveProduct._id}/stock`, payload);
      onSaved(data);
      onClose();
    } catch (err) {
      if (err?.response?.status === 409) {
        await refreshStale();
      } else {
        setError(err?.response?.data?.message || 'Failed to update stock.');
      }
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="evx-modal-backdrop" role="dialog" aria-modal="true" aria-label="Quick stock adjustment">
      <div className="evx-modal-dialog">
        <div className="evx-modal-header">
          <div>
            <h3 style={{ margin: 0, fontSize: '1.05rem', fontWeight: 700 }}>Stock Adjustment</h3>
            <p style={{ margin: '0.2rem 0 0', fontSize: '0.8rem', color: '#64748b' }}>
              {liveProduct.name} · Current: <strong>{currentQty}</strong> · Rev #{liveProduct.stockRevision ?? 0}
            </p>
          </div>
          <button type="button" className="evx-inline-edit-btn" onClick={onClose}>Close</button>
        </div>

        {error && <div className="alert alert-error" style={{ marginBottom: '0.75rem' }}>{error}</div>}
        {staleNotice && <div className="alert alert-warning" style={{ marginBottom: '0.75rem' }}>{staleNotice}</div>}

        <form onSubmit={handleSubmit}>
          {liveProduct.hasVariations && (liveProduct.variations || []).length > 0 && (
            <div style={{ marginBottom: '0.85rem' }}>
              <label className="form-label">Target Variation</label>
              <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'center' }}>
                <select
                  className="form-select"
                  value={targetVarId}
                  onChange={(e) => setTargetVarId(e.target.value)}
                  style={{ marginBottom: 0, flex: 1 }}
                >
                  {liveProduct.variations.map((v) => (
                    <option key={v._id} value={v._id}>
                      {formatVariationLabel(v)} · Qty: {v.stock ?? 0} {v.isActive === false ? '[Inactive]' : ''}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  className="evx-inline-edit-btn"
                  disabled={saving}
                  onClick={handleToggleVariationVisibility}
                  title="Toggle this variation's public visibility"
                >
                  {selectedVar?.isActive === false ? 'Enable Var' : 'Disable Var'}
                </button>
              </div>
            </div>
          )}

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.75rem', marginBottom: '0.85rem' }}>
            <div>
              <label className="form-label">Action</label>
              <select className="form-select" value={mode} onChange={(e) => setMode(e.target.value)}>
                <option value="add">Add Stock (+)</option>
                <option value="deduct">Deduct Stock (-)</option>
                <option value="set">Correct Quantity (Set Exact)</option>
              </select>
            </div>
            <div>
              <label className="form-label">{mode === 'set' ? 'Exact New Quantity' : 'Quantity'}</label>
              <input
                type="number"
                min={mode === 'set' ? '0' : '1'}
                step="1"
                className="form-input"
                value={quantity}
                onChange={(e) => setQuantity(e.target.value)}
                required
              />
            </div>
          </div>

          <div style={{ marginBottom: '0.85rem' }}>
            <label className="form-label">Adjustment Reason (Required)</label>
            <select className="form-select" value={reason} onChange={(e) => setReason(e.target.value)} required>
              {STOCK_REASONS.map((r) => (
                <option key={r.value} value={r.value}>{r.label}</option>
              ))}
            </select>
          </div>

          <div style={{ marginBottom: '0.5rem' }}>
            <label className="form-label">Notes (Optional)</label>
            <input
              type="text"
              className="form-input"
              maxLength={500}
              placeholder="Reference invoice, shelf count note, etc."
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
            />
          </div>

          <div className="evx-modal-footer">
            <button type="button" className="btn btn-secondary" onClick={onClose}>Cancel</button>
            <button type="submit" className="btn btn-primary" disabled={saving}>
              {saving ? 'Updating...' : 'Apply Adjustment'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};

export const ProductStatusModal = ({ product, targetStatus, apiBaseUrl, onClose, onSaved }) => {
  const [reason, setReason] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const isArchive = targetStatus === 'archived';

  const handleConfirm = async (e) => {
    e.preventDefault();
    setSaving(true);
    setError('');
    try {
      const { data } = await axios.patch(`${apiBaseUrl}/api/products/${product._id}/status`, {
        status: targetStatus,
        reason,
      });
      onSaved(data);
      onClose();
    } catch (err) {
      setError(err?.response?.data?.message || 'Failed to update product status.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="evx-modal-backdrop" role="dialog" aria-modal="true" aria-label="Product status change">
      <div className="evx-modal-dialog">
        <div className="evx-modal-header">
          <h3 style={{ margin: 0, fontSize: '1.05rem', fontWeight: 700 }}>
            {isArchive ? 'Archive Product' : 'Reactivate Product'}
          </h3>
          <button type="button" className="evx-inline-edit-btn" onClick={onClose}>Close</button>
        </div>

        {error && <div className="alert alert-error" style={{ marginBottom: '0.75rem' }}>{error}</div>}

        <form onSubmit={handleConfirm}>
          <p style={{ fontSize: '0.875rem', color: '#334155', marginBottom: '0.85rem' }}>
            {isArchive
              ? `Archiving "${product.name}" removes it from public storefront listings and checkout while preserving its ID, slug, images, and historical orders.`
              : `Reactivating "${product.name}" restores it to Active status so customers can view and purchase available stock again.`}
          </p>
          {isArchive && (
            <div style={{ marginBottom: '0.75rem' }}>
              <label className="form-label">Archive Reason (Optional)</label>
              <input
                type="text"
                className="form-input"
                maxLength={500}
                placeholder="e.g., Discontinued model, replaced by newer version"
                value={reason}
                onChange={(e) => setReason(e.target.value)}
              />
            </div>
          )}
          <div className="evx-modal-footer">
            <button type="button" className="btn btn-secondary" onClick={onClose}>Cancel</button>
            <button type="submit" className="btn btn-primary" disabled={saving}>
              {saving ? 'Updating...' : isArchive ? 'Confirm Archive' : 'Confirm Reactivation'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};

export const ProductHistoryModal = ({ product, apiBaseUrl, onClose }) => {
  const [tab, setTab] = useState('inventory');
  const [variationId, setVariationId] = useState('');
  const [movementType, setMovementType] = useState('');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [page, setPage] = useState(1);
  const [items, setItems] = useState([]);
  const [total, setTotal] = useState(0);
  const [totalPages, setTotalPages] = useState(1);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const loadHistory = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const params = {
        page,
        limit: 15,
        ...(fromDate ? { from: fromDate } : {}),
        ...(toDate ? { to: toDate } : {}),
      };
      let url;
      if (tab === 'inventory') {
        url = variationId
          ? `${apiBaseUrl}/api/products/admin/${product._id}/variations/${variationId}/inventory-history`
          : `${apiBaseUrl}/api/products/admin/${product._id}/inventory-history`;
        if (movementType) params.movementType = movementType;
      } else {
        url = `${apiBaseUrl}/api/products/admin/${product._id}/price-history`;
        if (variationId) params.variationId = variationId;
      }
      const { data } = await axios.get(url, { params });
      setItems(data.items || []);
      setTotal(data.total || 0);
      setTotalPages(data.totalPages || 1);
    } catch (err) {
      setError(err?.response?.data?.message || 'Failed to load product history.');
    } finally {
      setLoading(false);
    }
  }, [apiBaseUrl, product._id, tab, variationId, movementType, fromDate, toDate, page]);

  useEffect(() => {
    loadHistory();
  }, [loadHistory]);

  return (
    <div className="evx-modal-backdrop" role="dialog" aria-modal="true" aria-label="Product inventory and price history">
      <div className="evx-modal-dialog wide">
        <div className="evx-modal-header">
          <div>
            <h3 style={{ margin: 0, fontSize: '1.05rem', fontWeight: 700 }}>Audit History — {product.name}</h3>
            <p style={{ margin: '0.2rem 0 0', fontSize: '0.78rem', color: '#64748b' }}>
              Code: {product.productCode || product.productId} · Append-only ledger
            </p>
          </div>
          <button type="button" className="evx-inline-edit-btn" onClick={onClose}>Close</button>
        </div>

        <div style={{ fontSize: '0.78rem', color: '#475569', background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: '0.45rem', padding: '0.55rem 0.75rem', marginBottom: '0.85rem' }}>
          Legacy products or historical edits made before Phase 0C-1D may have incomplete earlier entries; history begins cleanly from the first recorded ledger mutation.
        </div>

        <div className="evx-inv-tabs" style={{ marginBottom: '0.75rem' }}>
          <button
            type="button"
            className={`evx-inv-tab ${tab === 'inventory' ? 'active' : ''}`}
            onClick={() => { setItems([]); setLoading(true); setTab('inventory'); setPage(1); }}
          >
            Inventory Movements
          </button>
          <button
            type="button"
            className={`evx-inv-tab ${tab === 'price' ? 'active' : ''}`}
            onClick={() => { setItems([]); setLoading(true); setTab('price'); setPage(1); }}
          >
            Price History
          </button>
        </div>

        <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap', marginBottom: '0.85rem' }}>
          {product.hasVariations && (product.variations || []).length > 0 && (
            <select
              className="form-select"
              style={{ maxWidth: '220px', marginBottom: 0 }}
              value={variationId}
              onChange={(e) => { setVariationId(e.target.value); setPage(1); }}
            >
              <option value="">All Variations / Base</option>
              {product.variations.map((v) => (
                <option key={v._id} value={v._id}>{formatVariationLabel(v)}</option>
              ))}
            </select>
          )}
          {tab === 'inventory' && (
            <select
              className="form-select"
              style={{ maxWidth: '190px', marginBottom: 0 }}
              value={movementType}
              onChange={(e) => { setMovementType(e.target.value); setPage(1); }}
            >
              <option value="">All Movement Types</option>
              <option value="initial_stock">Initial Stock</option>
              <option value="manual_addition">Manual Addition</option>
              <option value="manual_deduction">Manual Deduction</option>
              <option value="inventory_correction">Inventory Correction</option>
              <option value="order_reservation">Order Reservation</option>
              <option value="order_declined">Order Declined</option>
              <option value="reservation_expired">Reservation Expired</option>
              <option value="order_cancelled">Order Cancelled</option>
              <option value="failed_delivery_restock">Failed Delivery Restock</option>
              <option value="return_restock">Return Restock</option>
              <option value="local_sale">Local Sale (POS)</option>
              <option value="pos_void_restock">POS Void Restock</option>
            </select>
          )}
          <input
            type="date"
            className="form-input"
            style={{ maxWidth: '150px', marginBottom: 0 }}
            value={fromDate}
            onChange={(e) => { setFromDate(e.target.value); setPage(1); }}
          />
          <input
            type="date"
            className="form-input"
            style={{ maxWidth: '150px', marginBottom: 0 }}
            value={toDate}
            onChange={(e) => { setToDate(e.target.value); setPage(1); }}
          />
        </div>

        {error && <div className="alert alert-error">{error}</div>}
        {loading ? (
          <p style={{ color: '#64748b', fontSize: '0.85rem' }}>Loading history...</p>
        ) : items.length === 0 ? (
          <p style={{ color: '#64748b', fontSize: '0.85rem', padding: '1rem 0' }}>No history entries match the selected filters.</p>
        ) : tab === 'inventory' ? (
          <div className="admin-table-scroll">
            <table className="admin-table">
              <thead>
                <tr>
                  <th>Date</th>
                  <th>Type</th>
                  <th>SKU</th>
                  <th>Prev</th>
                  <th>Change</th>
                  <th>Result</th>
                  <th>Reason / Ref</th>
                  <th>Actor</th>
                </tr>
              </thead>
              <tbody>
                {items.map((row) => (
                  <tr key={row._id}>
                    <td style={{ whiteSpace: 'nowrap', fontSize: '0.78rem' }}>{new Date(row.createdAt).toLocaleString()}</td>
                    <td style={{ fontSize: '0.78rem', fontWeight: 600 }}>{(row.movementType || '').replace(/_/g, ' ')}</td>
                    <td style={{ fontSize: '0.75rem' }}>{row.variationSku || row.productCode || '—'}</td>
                    <td>{row.previousQuantity}</td>
                    <td style={{ fontWeight: 700, color: row.quantityChange > 0 ? '#166534' : '#991b1b' }}>
                      {row.quantityChange > 0 ? `+${row.quantityChange}` : row.quantityChange}
                    </td>
                    <td><strong>{row.resultingQuantity}</strong></td>
                    <td style={{ fontSize: '0.78rem' }}>
                      <div>{row.reason || '—'}</div>
                      {row.reference?.number && <div style={{ color: '#64748b' }}>{row.reference.type}: {row.reference.number}</div>}
                    </td>
                    <td style={{ fontSize: '0.75rem' }}>{row.actor?.type || 'system'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="admin-table-scroll">
            <table className="admin-table">
              <thead>
                <tr>
                  <th>Date</th>
                  <th>Source</th>
                  <th>Scope / SKU</th>
                  <th>Previous</th>
                  <th>Updated</th>
                  <th>Effective</th>
                  <th>Reason</th>
                </tr>
              </thead>
              <tbody>
                {items.map((row) => (
                  <tr key={row._id}>
                    <td style={{ whiteSpace: 'nowrap', fontSize: '0.78rem' }}>{new Date(row.createdAt).toLocaleString()}</td>
                    <td style={{ fontSize: '0.78rem', fontWeight: 600 }}>{(row.changeSource || '').replace(/_/g, ' ')}</td>
                    <td style={{ fontSize: '0.75rem' }}>{row.variationSku || row.scope}</td>
                    <td style={{ fontSize: '0.78rem' }}>
                      <div>Reg: {formatCurrency(row.previousPrice)}</div>
                      {row.previousDiscountPrice !== null && <div style={{ color: '#64748b' }}>Sale: {formatCurrency(row.previousDiscountPrice)}</div>}
                    </td>
                    <td style={{ fontSize: '0.78rem' }}>
                      <div>Reg: {formatCurrency(row.newPrice)}</div>
                      {row.newDiscountPrice !== null && <div style={{ color: '#166534' }}>Sale: {formatCurrency(row.newDiscountPrice)}</div>}
                    </td>
                    <td style={{ fontSize: '0.78rem', fontWeight: 700 }}>{formatCurrency(row.newEffectivePrice)}</td>
                    <td style={{ fontSize: '0.78rem' }}>{row.reason || '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        <div className="evx-pagination" style={{ paddingLeft: 0, paddingRight: 0 }}>
          <span style={{ fontSize: '0.8rem', color: '#64748b' }}>{total} total entries</span>
          <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'center' }}>
            <button type="button" className="evx-inline-edit-btn" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>Prev</button>
            <span style={{ fontSize: '0.8rem' }}>Page {page} of {totalPages}</span>
            <button type="button" className="evx-inline-edit-btn" disabled={page >= totalPages} onClick={() => setPage((p) => p + 1)}>Next</button>
          </div>
        </div>
      </div>
    </div>
  );
};
