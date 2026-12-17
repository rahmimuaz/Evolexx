import React, { useEffect, useState, useCallback } from 'react';
import { useAuth } from '../../context/AuthContext';
import { toast } from 'react-toastify';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import {
  faUndo,
  faCheck,
  faTimes,
  faBoxOpen,
  faMoneyBillWave,
  faClipboardCheck,
  faTruck,
  faExclamationTriangle,
  faCheckDouble,
} from '@fortawesome/free-solid-svg-icons';

const REASON_LABELS = {
  defective: 'Defective',
  wrong_item: 'Wrong Item',
  changed_mind: 'Changed Mind',
  not_as_described: 'Not as Described',
  other: 'Other',
};

const STATUS_LABELS = {
  pending: 'Return Requested',
  approved: 'Approved',
  rejected: 'Rejected',
  awaiting_return: 'Awaiting Return',
  received: 'Received',
  inspected: 'Inspected',
  refund_required: 'Refund Required',
  refunded: 'Refund Recorded',
  completed: 'Completed',
};

const formatAttrs = (attrs) => {
  if (!attrs || typeof attrs !== 'object') return '';
  return Object.entries(attrs)
    .map(([k, v]) => `${k}: ${v}`)
    .join(' · ');
};

const ReturnList = () => {
  const { token } = useAuth();
  const [returns, setReturns] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [statusFilter, setStatusFilter] = useState('');

  const [inspectModalRet, setInspectModalRet] = useState(null);
  const [itemDispositions, setItemDispositions] = useState([]);
  const [inspectionNotes, setInspectionNotes] = useState('');
  const [authorizeLostItemRefund, setAuthorizeLostItemRefund] = useState(false);
  const [lostRefundAuthorizationReason, setLostRefundAuthorizationReason] = useState('');

  const [refundModalRet, setRefundModalRet] = useState(null);
  const [refundReference, setRefundReference] = useState('');
  const [refundNotes, setRefundNotes] = useState('');

  const [busy, setBusy] = useState(false);
  const [modalError, setModalError] = useState('');

  const API_BASE_URL = process.env.REACT_APP_API_BASE_URL || '';

  const fetchReturns = useCallback(async () => {
    if (!token) return;
    setLoading(true);
    setError('');
    try {
      const url = statusFilter
        ? `${API_BASE_URL}/api/returns/admin/list?status=${statusFilter}`
        : `${API_BASE_URL}/api/returns/admin/list`;
      const res = await fetch(url, {
        credentials: 'include',
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!res.ok) {
        const err = await res.json();
        throw new Error(err.message || 'Failed to fetch returns.');
      }
      const data = await res.json();
      setReturns(Array.isArray(data) ? data : []);
    } catch (err) {
      setError(err.message || 'Error fetching return requests.');
    } finally {
      setLoading(false);
    }
  }, [token, statusFilter, API_BASE_URL]);

  useEffect(() => {
    fetchReturns();
  }, [fetchReturns]);

  const updateStatus = async (id, status, extra = {}) => {
    try {
      const res = await fetch(`${API_BASE_URL}/api/returns/admin/${id}/status`, {
        credentials: 'include',
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ status, ...extra }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.message || 'Failed to update status.');
      toast.success(`Status updated to ${STATUS_LABELS[status] || status}`);
      fetchReturns();
    } catch (err) {
      toast.error(err.message || 'Failed to update.');
    }
  };

  const openInspectModal = (ret) => {
    setInspectModalRet(ret);
    setInspectionNotes('');
    setAuthorizeLostItemRefund(false);
    setLostRefundAuthorizationReason('');
    setModalError('');
    setItemDispositions(
      (ret.items || []).map((item, idx) => ({
        itemIndex: idx,
        label: `${item.name}${item.selectedVariation?.sku ? ` [${item.selectedVariation.sku}]` : ''}`,
        quantity: item.quantity,
        sellableQty: item.quantity,
        damagedQty: 0,
        lostQty: 0,
        notReturnedQty: 0,
        notes: '',
      }))
    );
  };

  const updateDispositionQty = (idx, field, val) => {
    const qty = field === 'notes' ? val : Math.max(0, parseInt(val, 10) || 0);
    setItemDispositions((prev) => prev.map((row, i) => (i === idx ? { ...row, [field]: qty } : row)));
  };

  const totalLostQty = itemDispositions.reduce((sum, r) => sum + (Number(r.lostQty) || 0), 0);

  const handleSubmitInspection = async (e) => {
    e.preventDefault();
    if (!inspectModalRet || busy) return;
    setModalError('');

    for (const row of itemDispositions) {
      const total = row.sellableQty + row.damagedQty + row.lostQty + row.notReturnedQty;
      if (total !== row.quantity) {
        setModalError(`Quantities for "${row.label}" must sum to ${row.quantity} (currently ${total}).`);
        return;
      }
    }
    if (authorizeLostItemRefund && totalLostQty > 0 && !lostRefundAuthorizationReason.trim()) {
      setModalError('A documented business reason is required to authorize a lost-item refund.');
      return;
    }

    setBusy(true);
    try {
      const res = await fetch(`${API_BASE_URL}/api/returns/admin/${inspectModalRet._id}/inspect`, {
        credentials: 'include',
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          inspectionNotes: inspectionNotes.trim(),
          authorizeLostItemRefund: Boolean(authorizeLostItemRefund && totalLostQty > 0),
          ...(authorizeLostItemRefund && totalLostQty > 0
            ? { lostRefundAuthorizationReason: lostRefundAuthorizationReason.trim() }
            : {}),
          itemDispositions: itemDispositions.map(({ itemIndex, sellableQty, damagedQty, lostQty, notReturnedQty, notes }) => ({
            itemIndex,
            sellableQty,
            damagedQty,
            lostQty,
            notReturnedQty,
            notes,
          })),
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setModalError(data.message || 'Physical inspection failed.');
        fetchReturns();
        return;
      }
      toast.success('Physical inspection recorded.');
      setInspectModalRet(null);
      fetchReturns();
    } catch (err) {
      setModalError(err.message || 'Failed to record physical inspection.');
      fetchReturns();
    } finally {
      setBusy(false);
    }
  };

  const openRefundModal = (ret) => {
    setRefundModalRet(ret);
    setRefundReference('');
    setRefundNotes('');
    setModalError('');
  };

  const handleSubmitRefund = async (e) => {
    e.preventDefault();
    if (!refundModalRet || busy) return;
    setBusy(true);
    setModalError('');
    try {
      const res = await fetch(`${API_BASE_URL}/api/returns/admin/${refundModalRet._id}/refund`, {
        credentials: 'include',
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          refundReference: refundReference.trim(),
          refundNotes: refundNotes.trim(),
          refundedAmount: refundModalRet.eligibleRefundAmount,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setModalError(data.message || 'Failed to record refund.');
        return;
      }
      toast.success('Verified return refund recorded.');
      setRefundModalRet(null);
      fetchReturns();
    } catch (err) {
      setModalError(err.message || 'Failed to record refund.');
    } finally {
      setBusy(false);
    }
  };

  if (loading) {
    return (
      <div className="loading-container">
        <div className="loading-spinner"></div>
        <p className="loading-text">Loading returns...</p>
      </div>
    );
  }

  return (
    <div>
      <div style={{ marginBottom: '1.5rem', display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '1rem' }}>
        <div>
          <h1 className="page-title">Return Requests</h1>
          <p className="page-subtitle">{returns.length} return request(s)</p>
        </div>
        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          className="admin-select"
          style={{ minWidth: '170px' }}
        >
          <option value="">All statuses</option>
          {Object.entries(STATUS_LABELS).map(([k, v]) => (
            <option key={k} value={k}>{v}</option>
          ))}
        </select>
      </div>

      {error && <div className="alert alert-error">{error}</div>}

      {returns.length === 0 ? (
        <div className="admin-card">
          <div className="empty-state">
            <div className="empty-state-icon"><FontAwesomeIcon icon={faUndo} /></div>
            <div className="empty-state-title">No return requests</div>
            <div className="empty-state-text">Return requests from customers will appear here</div>
          </div>
        </div>
      ) : (
        <div className="admin-card">
          <div className="admin-table-wrapper">
            <table className="admin-table">
              <thead>
                <tr>
                  <th>Order #</th>
                  <th>Customer</th>
                  <th>Items &amp; Inspection</th>
                  <th>Refund Status</th>
                  <th>Status</th>
                  <th>Date</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {returns.map((ret) => {
                  const canComplete =
                    (ret.status === 'inspected' && !ret.refundRequired) ||
                    ret.status === 'refunded';
                  const canRefund =
                    ['inspected', 'refund_required'].includes(ret.status) &&
                    ret.refundRequired &&
                    ret.refundStatus !== 'issued' &&
                    !ret.manualReconciliationRequired;

                  return (
                    <tr key={ret._id}>
                      <td>
                        <strong>{ret.orderNumber}</strong>
                        <div style={{ fontSize: '0.75rem', color: '#6b7280' }}>
                          {REASON_LABELS[ret.reason] || ret.reason}
                        </div>
                      </td>
                      <td>
                        {ret.user?.name || '—'}
                        <br />
                        <small style={{ color: '#6b7280' }}>{ret.user?.email}</small>
                      </td>
                      <td>
                        {(ret.items || []).map((item, i) => (
                          <div key={i} style={{ marginBottom: '0.25rem', fontSize: '0.82rem' }}>
                            <div>
                              <strong>{item.name}</strong> × {item.quantity}
                            </div>
                            <small style={{ color: '#64748b' }}>
                              {[item.productCode, item.selectedVariation?.sku, formatAttrs(item.selectedVariation?.attributes)]
                                .filter(Boolean)
                                .join(' · ')}
                            </small>
                            {ret.inspectionStatus === 'inspected' && item.inspection && (
                              <div style={{ fontSize: '0.74rem', color: '#334155' }}>
                                Sellable: {item.inspection.sellableQty} · Damaged: {item.inspection.damagedQty} · Lost: {item.inspection.lostQty} · Not Returned: {item.inspection.notReturnedQty}
                              </div>
                            )}
                          </div>
                        ))}
                        {ret.manualReconciliationRequired && (
                          <div
                            role="alert"
                            style={{
                              marginTop: '0.35rem',
                              padding: '0.35rem 0.5rem',
                              background: '#fef2f2',
                              border: '1px solid #fecaca',
                              borderRadius: '0.35rem',
                              color: '#991b1b',
                              fontSize: '0.75rem',
                              fontWeight: 600,
                            }}
                          >
                            <FontAwesomeIcon icon={faExclamationTriangle} /> Manual reconciliation required:{' '}
                            {ret.manualReconciliationReason || 'Inventory restoration failed.'}
                          </div>
                        )}
                      </td>
                      <td style={{ fontSize: '0.8rem' }}>
                        <div>
                          Eligible: <strong>Rs. {Number(ret.eligibleRefundAmount ?? ret.totalRefundAmount ?? 0).toLocaleString()}</strong>
                        </div>
                        <div>
                          Obligation: <strong>{ret.refundRequired ? 'Required' : 'None'}</strong> · Status:{' '}
                          <strong>{ret.refundStatus || 'none'}</strong>
                        </div>
                        {ret.refundStatus === 'issued' && (
                          <div style={{ color: '#166534', fontSize: '0.75rem' }}>
                            Issued: Rs. {Number(ret.refundedAmount || 0).toLocaleString()} ({ret.refundReference})
                          </div>
                        )}
                      </td>
                      <td>
                        <span className={`status-badge status-${ret.status}`}>
                          {STATUS_LABELS[ret.status] || ret.status}
                        </span>
                      </td>
                      <td>{ret.createdAt ? new Date(ret.createdAt).toLocaleDateString() : '—'}</td>
                      <td>
                        <div className="admin-btn-group" style={{ flexWrap: 'wrap' }}>
                          {ret.status === 'pending' && (
                            <>
                              <button
                                type="button"
                                className="admin-btn admin-btn-primary"
                                onClick={() => updateStatus(ret._id, 'approved')}
                              >
                                <FontAwesomeIcon icon={faCheck} /> Approve
                              </button>
                              <button
                                type="button"
                                className="admin-btn admin-btn-danger"
                                onClick={() => updateStatus(ret._id, 'rejected')}
                              >
                                <FontAwesomeIcon icon={faTimes} /> Reject
                              </button>
                            </>
                          )}
                          {ret.status === 'approved' && (
                            <>
                              <button
                                type="button"
                                className="admin-btn"
                                onClick={() => updateStatus(ret._id, 'awaiting_return')}
                              >
                                <FontAwesomeIcon icon={faTruck} /> Awaiting Return
                              </button>
                              <button
                                type="button"
                                className="admin-btn admin-btn-primary"
                                onClick={() => updateStatus(ret._id, 'received')}
                              >
                                <FontAwesomeIcon icon={faBoxOpen} /> Mark Received
                              </button>
                            </>
                          )}
                          {ret.status === 'awaiting_return' && (
                            <button
                              type="button"
                              className="admin-btn admin-btn-primary"
                              onClick={() => updateStatus(ret._id, 'received')}
                            >
                              <FontAwesomeIcon icon={faBoxOpen} /> Mark Received
                            </button>
                          )}
                          {ret.status === 'received' && (
                            <button
                              type="button"
                              className="admin-btn admin-btn-primary"
                              onClick={() => openInspectModal(ret)}
                            >
                              <FontAwesomeIcon icon={faClipboardCheck} /> Inspect &amp; Restock
                            </button>
                          )}
                          {canRefund && (
                            <button
                              type="button"
                              className="admin-btn admin-btn-primary"
                              onClick={() => openRefundModal(ret)}
                            >
                              <FontAwesomeIcon icon={faMoneyBillWave} /> Record Refund
                            </button>
                          )}
                          {canComplete && (
                            <button
                              type="button"
                              className="admin-btn"
                              onClick={() => updateStatus(ret._id, 'completed')}
                            >
                              <FontAwesomeIcon icon={faCheckDouble} /> Complete
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Physical Inspection Modal */}
      {inspectModalRet && (
        <div className="modal-overlay" role="dialog" aria-modal="true" aria-label="Physical return inspection">
          <div className="modal-content" style={{ maxWidth: '680px' }} onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <h3>Physical Inspection — {inspectModalRet.orderNumber}</h3>
              <button type="button" className="modal-close" onClick={() => setInspectModalRet(null)}>×</button>
            </div>
            <form onSubmit={handleSubmitInspection} className="modal-body">
              {modalError && <div className="alert alert-error">{modalError}</div>}
              <p style={{ fontSize: '0.83rem', color: '#475569', marginBottom: '0.75rem' }}>
                Only <strong>Sellable</strong> units are restored to exact purchased variations. Unreturned units never qualify for refunds.
              </p>

              {itemDispositions.map((row, idx) => (
                <div key={row.itemIndex} style={{ border: '1px solid #e2e8f0', borderRadius: '0.5rem', padding: '0.75rem', marginBottom: '0.65rem' }}>
                  <div style={{ fontWeight: 700, fontSize: '0.85rem', marginBottom: '0.5rem' }}>
                    {row.label} (Requested Qty: {row.quantity})
                  </div>
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: '0.5rem' }}>
                    <div>
                      <label style={{ fontSize: '0.72rem' }}>Sellable</label>
                      <input type="number" min="0" max={row.quantity} value={row.sellableQty} onChange={(e) => updateDispositionQty(idx, 'sellableQty', e.target.value)} />
                    </div>
                    <div>
                      <label style={{ fontSize: '0.72rem' }}>Damaged</label>
                      <input type="number" min="0" max={row.quantity} value={row.damagedQty} onChange={(e) => updateDispositionQty(idx, 'damagedQty', e.target.value)} />
                    </div>
                    <div>
                      <label style={{ fontSize: '0.72rem' }}>Lost</label>
                      <input type="number" min="0" max={row.quantity} value={row.lostQty} onChange={(e) => updateDispositionQty(idx, 'lostQty', e.target.value)} />
                    </div>
                    <div>
                      <label style={{ fontSize: '0.72rem' }}>Not Returned</label>
                      <input type="number" min="0" max={row.quantity} value={row.notReturnedQty} onChange={(e) => updateDispositionQty(idx, 'notReturnedQty', e.target.value)} />
                    </div>
                  </div>
                </div>
              ))}

              {totalLostQty > 0 && (
                <div style={{ background: '#fffbeb', border: '1px solid #fcd34d', borderRadius: '0.5rem', padding: '0.75rem', marginBottom: '0.75rem' }}>
                  <label style={{ display: 'flex', alignItems: 'center', gap: '0.45rem', fontWeight: 600, fontSize: '0.84rem' }}>
                    <input
                      type="checkbox"
                      checked={authorizeLostItemRefund}
                      onChange={(e) => setAuthorizeLostItemRefund(e.target.checked)}
                    />
                    Authorize refund for {totalLostQty} lost unit(s) (requires business justification)
                  </label>
                  {authorizeLostItemRefund && (
                    <div className="form-group" style={{ marginTop: '0.5rem', marginBottom: 0 }}>
                      <label>Lost-Item Refund Authorization Reason *</label>
                      <input
                        type="text"
                        value={lostRefundAuthorizationReason}
                        onChange={(e) => setLostRefundAuthorizationReason(e.target.value)}
                        required
                        maxLength={500}
                        placeholder="e.g., Courier confirmed transit loss"
                      />
                    </div>
                  )}
                </div>
              )}

              <div className="form-group">
                <label>Inspection Notes (Optional)</label>
                <input type="text" value={inspectionNotes} onChange={(e) => setInspectionNotes(e.target.value)} maxLength={1000} />
              </div>

              <div className="modal-actions">
                <button type="button" className="btn btn-secondary" onClick={() => setInspectModalRet(null)}>Cancel</button>
                <button type="submit" className="btn btn-primary" disabled={busy}>
                  {busy ? 'Saving...' : 'Submit Inspection'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Record Refund Modal */}
      {refundModalRet && (
        <div className="modal-overlay" role="dialog" aria-modal="true" aria-label="Record return refund">
          <div className="modal-content" onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <h3>Record Verified Refund — {refundModalRet.orderNumber}</h3>
              <button type="button" className="modal-close" onClick={() => setRefundModalRet(null)}>×</button>
            </div>
            <form onSubmit={handleSubmitRefund} className="modal-body">
              {modalError && <div className="alert alert-error">{modalError}</div>}
              <p style={{ fontSize: '0.85rem' }}>
                Verified Refundable Amount:{' '}
                <strong>Rs. {Number(refundModalRet.eligibleRefundAmount || 0).toLocaleString()}</strong>
              </p>
              <div className="form-group">
                <label>Refund Reference *</label>
                <input
                  type="text"
                  value={refundReference}
                  onChange={(e) => setRefundReference(e.target.value)}
                  required
                  maxLength={120}
                  placeholder="Bank transfer / receipt reference"
                />
              </div>
              <div className="form-group">
                <label>Refund Notes (Optional)</label>
                <input type="text" value={refundNotes} onChange={(e) => setRefundNotes(e.target.value)} maxLength={500} />
              </div>
              <div className="modal-actions">
                <button type="button" className="btn btn-secondary" onClick={() => setRefundModalRet(null)}>Cancel</button>
                <button type="submit" className="btn btn-primary" disabled={busy}>
                  {busy ? 'Recording...' : 'Confirm Refund'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};

export default ReturnList;
