import React, { useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { toast } from 'react-toastify';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faExclamationTriangle } from '@fortawesome/free-solid-svg-icons';
import { useAuth } from '../../context/AuthContext';
import {
  VerifyPaymentModal,
  DeclineOrCancelModal,
  RestockInspectionModal,
  RecordRefundModal,
  formatLkr,
  formatDateTime,
  getSafeReceiptUrl,
  isOrderPaid,
  getPaymentMethodLabel,
  getFulfillmentStatusMeta,
} from './FulfillmentModals';

const TAB_KEYS = ['restock', 'refunds', 'overdue', 'reconciliation'];

const FulfillmentExceptionsList = () => {
  const { token, fulfillmentCapabilities } = useAuth();
  const [searchParams, setSearchParams] = useSearchParams();
  const initialTab = TAB_KEYS.includes(searchParams.get('tab')) ? searchParams.get('tab') : 'restock';
  const [activeTab, setActiveTab] = useState(initialTab);
  const [orders, setOrders] = useState([]);
  const [shipments, setShipments] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [actionError, setActionError] = useState('');
  const [submittingId, setSubmittingId] = useState(null);

  const [restockModalOrder, setRestockModalOrder] = useState(null);
  const [refundModalTarget, setRefundModalTarget] = useState(null); // { record, source: 'Order' | 'ToBeShipped' }
  const [verifyModalOrder, setVerifyModalOrder] = useState(null);
  const [declineModalOrder, setDeclineModalOrder] = useState(null);

  const API_BASE_URL = process.env.REACT_APP_API_BASE_URL || '';
  const extendedEnabled = Boolean(fulfillmentCapabilities?.extendedFulfillmentEnabled);

  const fetchData = useCallback(async () => {
    if (!token) {
      setError('Not authenticated. Please log in.');
      setLoading(false);
      return;
    }
    setLoading(true);
    setError('');
    try {
      const headers = { 'Authorization': `Bearer ${token}` };
      const [ordersRes, shipmentsRes] = await Promise.all([
        fetch(`${API_BASE_URL}/api/orders`, { credentials: 'include', headers }),
        fetch(`${API_BASE_URL}/api/tobeshipped/list`, { credentials: 'include', headers }),
      ]);
      if (!ordersRes.ok) {
        const err = await ordersRes.json().catch(() => ({}));
        throw new Error(err.message || 'Failed to load orders.');
      }
      if (!shipmentsRes.ok) {
        const err = await shipmentsRes.json().catch(() => ({}));
        throw new Error(err.message || 'Failed to load shipments.');
      }
      const [ordersData, shipmentsData] = await Promise.all([ordersRes.json(), shipmentsRes.json()]);
      setOrders(Array.isArray(ordersData) ? ordersData : []);
      setShipments(Array.isArray(shipmentsData) ? shipmentsData : []);
    } catch (err) {
      setError(err.message || 'Error loading fulfillment exceptions.');
    } finally {
      setLoading(false);
    }
  }, [token, API_BASE_URL]);

  useEffect(() => {
    fetchData();
  }, [fetchData]);

  const selectTab = (tab) => {
    setActiveTab(tab);
    setSearchParams({ tab });
  };

  const pendingRestockShipments = shipments.filter(
    (s) => s.status === 'failed_delivery' && !s.restockResolved
  );
  const resolvedRestockShipments = shipments.filter(
    (s) => s.status === 'failed_delivery' && s.restockResolved
  );
  const refundItems = [
    ...shipments
      .filter((s) => ['cancelled', 'failed_delivery'].includes(s.status) && (isOrderPaid(s) || s.refundRequired))
      .map((s) => ({ record: s, source: 'ToBeShipped' })),
    ...orders
      .filter((o) => ['declined', 'denied'].includes(o.status) && (isOrderPaid(o) || o.refundRequired))
      .map((o) => ({ record: o, source: 'Order' })),
  ].sort((a, b) => Number(a.record.refundStatus === 'issued') - Number(b.record.refundStatus === 'issued'));

  const outstandingRefundCount = refundItems.filter(
    ({ record }) => record.refundRequired && record.refundStatus !== 'issued'
  ).length;

  const overdueBankOrders = orders.filter(
    (o) => o.verificationOverdue && o.status === 'pending' && !isOrderPaid(o)
  );

  const reconciliationItems = [
    ...shipments
      .filter((s) => s.manualReconciliationRequired)
      .map((s) => ({ record: s, source: 'Shipment' })),
    ...orders
      .filter((o) => o.manualReconciliationRequired)
      .map((o) => ({ record: o, source: 'Order' })),
  ];

  const handleRestockSubmit = async ({ condition, notes }) => {
    if (!token || !restockModalOrder || submittingId) return;
    const shipmentId = restockModalOrder._id;
    setSubmittingId(shipmentId);
    setActionError('');
    try {
      const response = await fetch(`${API_BASE_URL}/api/tobeshipped/${shipmentId}/restock`, {
        credentials: 'include',
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${token}`,
        },
        body: JSON.stringify({ condition, notes }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        if (response.status === 409) await fetchData();
        throw new Error(data.message || 'Failed to record return disposition.');
      }
      setShipments((prev) => prev.map((s) => (s._id === shipmentId ? data : s)));
      setRestockModalOrder(null);
      toast.success(
        condition === 'sellable'
          ? 'Return confirmed sellable and exact variation stock restored.'
          : `Return marked ${condition} without restoring sellable stock.`
      );
    } catch (err) {
      setActionError(err.message || 'Failed to record physical return inspection.');
      toast.error(err.message || 'Failed to record physical return inspection.');
    } finally {
      setSubmittingId(null);
    }
  };

  const handleRefundSubmit = async ({ refundedAmount, refundReference, refundNotes }) => {
    if (!token || !refundModalTarget?.record || submittingId) return;
    const { record, source } = refundModalTarget;
    const endpoint = source === 'ToBeShipped'
      ? `${API_BASE_URL}/api/tobeshipped/${record._id}/refund`
      : `${API_BASE_URL}/api/orders/${record._id}/refund`;
    setSubmittingId(record._id);
    setActionError('');
    try {
      const response = await fetch(endpoint, {
        credentials: 'include',
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${token}`,
        },
        body: JSON.stringify({ refundedAmount, refundReference, refundNotes }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        if (response.status === 409) await fetchData();
        throw new Error(data.message || 'Failed to record refund.');
      }
      if (source === 'ToBeShipped') {
        setShipments((prev) => prev.map((s) => (s._id === record._id ? data : s)));
      } else {
        setOrders((prev) => prev.map((o) => (o._id === record._id ? data : o)));
      }
      setRefundModalTarget(null);
      toast.success('Verified refund recorded.');
    } catch (err) {
      setActionError(err.message || 'Failed to record refund.');
      toast.error(err.message || 'Failed to record refund.');
    } finally {
      setSubmittingId(null);
    }
  };

  const handleOverdueVerify = async ({ paymentStatus, paymentReference, paymentNotes }) => {
    if (!token || !verifyModalOrder || submittingId) return;
    const orderId = verifyModalOrder._id;
    setSubmittingId(orderId);
    setActionError('');
    try {
      const response = await fetch(`${API_BASE_URL}/api/orders/${orderId}/payment`, {
        credentials: 'include',
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${token}`,
        },
        body: JSON.stringify({ paymentStatus, paymentReference, paymentNotes }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        if (response.status === 409) await fetchData();
        throw new Error(data.message || 'Failed to verify bank payment.');
      }
      setOrders((prev) => prev.map((o) => (o._id === orderId ? data : o)));
      setVerifyModalOrder(null);
      toast.success(paymentStatus === 'completed' ? 'Bank transfer verified.' : 'Bank transfer marked failed.');
    } catch (err) {
      setActionError(err.message || 'Failed to update overdue bank transfer.');
      toast.error(err.message || 'Failed to update overdue bank transfer.');
    } finally {
      setSubmittingId(null);
    }
  };

  const handleOverdueDecline = async ({ reason, notifyCustomer }) => {
    if (!token || !declineModalOrder || submittingId) return;
    const orderId = declineModalOrder._id;
    setSubmittingId(orderId);
    setActionError('');
    try {
      const response = await fetch(`${API_BASE_URL}/api/orders/${orderId}/status`, {
        credentials: 'include',
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${token}`,
        },
        body: JSON.stringify({ status: 'declined', reason, notifyCustomer }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        if (response.status === 409) await fetchData();
        throw new Error(data.message || 'Failed to decline overdue order.');
      }
      setOrders((prev) => prev.map((o) => (o._id === orderId ? data : o)));
      setDeclineModalOrder(null);
      toast.success('Overdue order declined and reserved stock released.');
    } catch (err) {
      setActionError(err.message || 'Failed to decline overdue order.');
      toast.error(err.message || 'Failed to decline overdue order.');
    } finally {
      setSubmittingId(null);
    }
  };

  if (loading) {
    return (
      <div className="loading-container">
        <div className="loading-spinner"></div>
        <p className="loading-text">Loading Fulfillment Exceptions...</p>
      </div>
    );
  }

  if (error) {
    return <div className="alert alert-error">{error}</div>;
  }

  return (
    <div>
      <div style={{ marginBottom: '1.5rem', display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.75rem' }}>
        <div>
          <h1 className="page-title">Fulfillment Exceptions &amp; Refunds</h1>
          <p className="page-subtitle" style={{ marginBottom: 0 }}>
            Physical return restocking, cancelled/RTO refund tracking, overdue Bank Transfer review, and inventory reconciliation.
          </p>
        </div>
        <button type="button" onClick={fetchData} className="admin-btn">Refresh</button>
      </div>

      {!extendedEnabled && (
        <div className="admin-card" style={{ marginBottom: '1rem', borderColor: '#fcd34d', background: '#fffbeb', color: '#92400e' }}>
          <strong>Backend Extended Fulfillment Gate Inactive:</strong> Restock inspection and refund recording actions require{' '}
          <code>FULFILLMENT_EXTENDED_ACTIONS_ENABLED=true</code> on the backend before write actions become enabled.
        </div>
      )}

      {actionError && (
        <div className="alert alert-error" style={{ marginBottom: '1rem', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.75rem' }}>
          <span>{actionError}</span>
          <button type="button" onClick={() => setActionError('')} className="admin-btn" style={{ padding: '0.2rem 0.5rem' }}>Dismiss</button>
        </div>
      )}

      <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap', marginBottom: '1.25rem' }}>
        {[
          { id: 'restock', label: `Physical Return Inspection (${pendingRestockShipments.length})` },
          { id: 'refunds', label: `Cancelled / Failed & Refunds (${outstandingRefundCount} open)` },
          { id: 'overdue', label: `Overdue Bank Transfers (${overdueBankOrders.length})` },
          { id: 'reconciliation', label: `Manual Reconciliation (${reconciliationItems.length})` },
        ].map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => selectTab(tab.id)}
            className={`btn btn-sm ${activeTab === tab.id ? 'btn-primary' : 'btn-secondary'}`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {activeTab === 'restock' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '1.25rem' }}>
          {pendingRestockShipments.length === 0 ? (
            <div className="admin-card">
              <div className="empty-state">
                <div className="empty-state-icon"><FontAwesomeIcon icon={faExclamationTriangle} /></div>
                <div className="empty-state-title">No failed deliveries awaiting physical return inspection</div>
                <div className="empty-state-text">Confirmed RTO shipments appear here until inspected as sellable, damaged, or lost.</div>
              </div>
            </div>
          ) : (
            <div className="admin-table-container">
              <div className="admin-table-scroll">
                <table className="admin-table">
                  <thead>
                    <tr>
                      <th>Order ID</th>
                      <th>Customer</th>
                      <th>Failure / RTO Reason</th>
                      <th>Failed At</th>
                      <th>Total</th>
                      <th style={{ textAlign: 'right' }}>Action</th>
                    </tr>
                  </thead>
                  <tbody>
                    {pendingRestockShipments.map((s) => (
                      <tr key={s._id}>
                        <td style={{ fontWeight: 600 }}>#{s.orderNumber}</td>
                        <td>{s.customerName}</td>
                        <td>
                          <div>{s.cancellationReason || 'No reason recorded'}</div>
                          <span className="badge badge-warning" style={{ marginTop: '0.25rem' }}>Awaiting Physical Receipt</span>
                        </td>
                        <td style={{ fontSize: '0.8125rem', color: '#64748b' }}>{formatDateTime(s.failedDeliveryAt)}</td>
                        <td style={{ fontWeight: 600 }}>{formatLkr(s.totalPrice)}</td>
                        <td style={{ textAlign: 'right' }}>
                          <button
                            type="button"
                            onClick={() => setRestockModalOrder(s)}
                            disabled={submittingId === s._id || !extendedEnabled}
                            title={extendedEnabled ? 'Inspect physical return and record stock disposition' : 'Disabled until FULFILLMENT_EXTENDED_ACTIONS_ENABLED=true'}
                            className="admin-btn admin-btn-primary"
                          >
                            Inspect &amp; Restock
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {resolvedRestockShipments.length > 0 && (
            <div className="admin-card">
              <h2 className="admin-card-title" style={{ marginBottom: '0.75rem' }}>Completed Return Dispositions</h2>
              <div className="admin-table-container">
                <table className="admin-table">
                  <thead>
                    <tr>
                      <th>Order ID</th>
                      <th>Disposition</th>
                      <th>Stock Restored</th>
                      <th>Inspection Notes</th>
                      <th>Inspected At</th>
                    </tr>
                  </thead>
                  <tbody>
                    {resolvedRestockShipments.map((s) => (
                      <tr key={s._id}>
                        <td style={{ fontWeight: 600 }}>#{s.orderNumber}</td>
                        <td><span className="badge badge-info">{s.restockDisposition}</span></td>
                        <td>{s.stockRestored ? 'Yes' : 'No (Damaged/Lost)'}</td>
                        <td style={{ fontSize: '0.8125rem', color: '#64748b' }}>{s.restockNotes || '—'}</td>
                        <td style={{ fontSize: '0.8125rem', color: '#64748b' }}>{formatDateTime(s.restockedAt)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}

      {activeTab === 'refunds' && (
        refundItems.length === 0 ? (
          <div className="admin-card">
            <div className="empty-state">
              <div className="empty-state-title">No cancelled or failed prepaid refunds tracked</div>
              <div className="empty-state-text">Paid orders declined, cancelled before dispatch, or marked failed delivery appear here.</div>
            </div>
          </div>
        ) : (
          <div className="admin-table-container">
            <div className="admin-table-scroll">
              <table className="admin-table">
                <thead>
                  <tr>
                    <th>Order ID</th>
                    <th>Stage</th>
                    <th>Collected</th>
                    <th>Refund Status</th>
                    <th>Reference / Date</th>
                    <th style={{ textAlign: 'right' }}>Action</th>
                  </tr>
                </thead>
                <tbody>
                  {refundItems.map(({ record, source }) => {
                    const statusMeta = getFulfillmentStatusMeta(record.status);
                    const remaining = record.remainingRefundableAmount !== undefined
                      ? record.remainingRefundableAmount
                      : record.totalPrice;
                    return (
                      <tr key={`${source}-${record._id}`}>
                        <td style={{ fontWeight: 600 }}>
                          #{record.orderNumber}
                          <div style={{ fontSize: '0.75rem', color: '#64748b' }}>
                            {record.customerName || record.shippingAddress?.fullName || ''} · {getPaymentMethodLabel(record.paymentMethod)}
                          </div>
                        </td>
                        <td><span className={statusMeta.className}>{statusMeta.label}</span></td>
                        <td style={{ fontWeight: 600 }}>{formatLkr(record.totalPrice)}</td>
                        <td>
                          {record.refundStatus === 'issued' ? (
                            <span className="badge badge-success">Refund Issued ({formatLkr(record.refundedAmount)})</span>
                          ) : remaining <= 0 ? (
                            <span className="badge badge-success">Settled via Return</span>
                          ) : (
                            <span className="badge badge-error">Refund Required ({formatLkr(remaining)})</span>
                          )}
                        </td>
                        <td style={{ fontSize: '0.8125rem', color: '#64748b' }}>
                          {record.refundStatus === 'issued'
                            ? `${record.refundReference || 'Ref'} · ${formatDateTime(record.refundedAt)}`
                            : (record.cancellationReason || record.statusReason || '—')}
                        </td>
                        <td style={{ textAlign: 'right' }}>
                          {record.refundRequired && record.refundStatus !== 'issued' && remaining > 0 && (
                            <button
                              type="button"
                              onClick={() => setRefundModalTarget({ record, source })}
                              disabled={submittingId === record._id || !extendedEnabled}
                              title={extendedEnabled ? 'Record verified bank refund' : 'Disabled until FULFILLMENT_EXTENDED_ACTIONS_ENABLED=true'}
                              className="admin-btn admin-btn-primary"
                            >
                              Record Refund
                            </button>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        )
      )}

      {activeTab === 'overdue' && (
        overdueBankOrders.length === 0 ? (
          <div className="admin-card">
            <div className="empty-state">
              <div className="empty-state-title">No overdue Bank Transfer verifications</div>
              <div className="empty-state-text">Bank transfer orders past their 72-hour verification window with attached receipts appear here.</div>
            </div>
          </div>
        ) : (
          <div className="admin-table-container">
            <div className="admin-table-scroll">
              <table className="admin-table">
                <thead>
                  <tr>
                    <th>Order ID</th>
                    <th>Customer</th>
                    <th>Total</th>
                    <th>Flagged Overdue</th>
                    <th>Receipt</th>
                    <th style={{ textAlign: 'right' }}>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {overdueBankOrders.map((o) => {
                    const receiptUrl = getSafeReceiptUrl(API_BASE_URL, o.bankTransferProof);
                    return (
                      <tr key={o._id}>
                        <td style={{ fontWeight: 600 }}>#{o.orderNumber}</td>
                        <td>{o.shippingAddress?.fullName || o.user?.name || 'Customer'}</td>
                        <td style={{ fontWeight: 600 }}>{formatLkr(o.totalPrice)}</td>
                        <td style={{ fontSize: '0.8125rem', color: '#92400e' }}>
                          <span className="badge badge-warning">Overdue Bank Review</span>
                          <div>{formatDateTime(o.verificationOverdueAt)}</div>
                        </td>
                        <td>
                          {receiptUrl ? (
                            <a href={receiptUrl} target="_blank" rel="noopener noreferrer" style={{ color: '#2563eb', fontWeight: 600 }}>
                              View Receipt ↗
                            </a>
                          ) : '—'}
                        </td>
                        <td>
                          <div className="table-actions" style={{ justifyContent: 'flex-end', gap: '0.5rem' }}>
                            <button
                              type="button"
                              onClick={() => setVerifyModalOrder(o)}
                              disabled={submittingId === o._id}
                              className="admin-btn admin-btn-primary"
                            >
                              Verify Payment
                            </button>
                            <button
                              type="button"
                              onClick={() => setDeclineModalOrder(o)}
                              disabled={submittingId === o._id}
                              className="admin-btn admin-btn-delete"
                            >
                              Decline
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        )
      )}

      {activeTab === 'reconciliation' && (
        reconciliationItems.length === 0 ? (
          <div className="admin-card">
            <div className="empty-state">
              <div className="empty-state-title">No manual inventory reconciliation items</div>
              <div className="empty-state-text">Orders whose product or variation no longer exists during cancellation/restock appear here safely instead of corrupting stock.</div>
            </div>
          </div>
        ) : (
          <div className="admin-table-container">
            <div className="admin-table-scroll">
              <table className="admin-table">
                <thead>
                  <tr>
                    <th>Order ID</th>
                    <th>Collection</th>
                    <th>Status</th>
                    <th>Reason</th>
                    <th>Items</th>
                  </tr>
                </thead>
                <tbody>
                  {reconciliationItems.map(({ record, source }) => (
                    <tr key={`${source}-${record._id}`}>
                      <td style={{ fontWeight: 600 }}>#{record.orderNumber}</td>
                      <td>{source}</td>
                      <td><span className="badge badge-error">{record.status}</span></td>
                      <td style={{ color: '#991b1b', fontWeight: 500 }}>{record.manualReconciliationReason || 'Missing product or variation'}</td>
                      <td style={{ fontSize: '0.8125rem' }}>
                        {(record.orderItems || []).map((item, idx) => (
                          <div key={idx}>{item.name || item.product?.name || 'Item'} × {item.quantity}</div>
                        ))}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )
      )}

      {restockModalOrder && (
        <RestockInspectionModal
          order={restockModalOrder}
          submitting={submittingId === restockModalOrder._id}
          onClose={() => setRestockModalOrder(null)}
          onSubmit={handleRestockSubmit}
        />
      )}

      {refundModalTarget?.record && (
        <RecordRefundModal
          order={refundModalTarget.record}
          submitting={submittingId === refundModalTarget.record._id}
          onClose={() => setRefundModalTarget(null)}
          onSubmit={handleRefundSubmit}
        />
      )}

      {verifyModalOrder && (
        <VerifyPaymentModal
          order={verifyModalOrder}
          mode="bank_transfer"
          apiBaseUrl={API_BASE_URL}
          submitting={submittingId === verifyModalOrder._id}
          onClose={() => setVerifyModalOrder(null)}
          onSubmit={handleOverdueVerify}
        />
      )}

      {declineModalOrder && (
        <DeclineOrCancelModal
          order={declineModalOrder}
          actionType="decline"
          submitting={submittingId === declineModalOrder._id}
          onClose={() => setDeclineModalOrder(null)}
          onSubmit={handleOverdueDecline}
        />
      )}
    </div>
  );
};

export default FulfillmentExceptionsList;
