import React, { useEffect, useState } from 'react';

export const formatLkr = (amount) =>
  `LKR ${Math.round(Number(amount) || 0).toLocaleString('en-LK')}`;

export const formatDateTime = (value) => {
  if (!value) return '—';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString('en-US', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
};

export const getSafeReceiptUrl = (apiBaseUrl, proofId) => {
  if (!proofId || !/^[a-f0-9]{24}$/.test(String(proofId))) return null;
  return `${apiBaseUrl || ''}/api/upload/admin/bank-transfer-proof/${proofId}`;
};

export const isOrderPaid = (order) =>
  Boolean(order?.isPaid || order?.paymentStatus === 'completed');

export const getPaymentMethodLabel = (method) => {
  if (method === 'cod') return 'Cash on Delivery';
  if (method === 'bank_transfer') return 'Bank Transfer';
  if (method === 'card') return 'Card Payment';
  return method || 'N/A';
};

export const getPaymentStatusMeta = (order) => {
  if (isOrderPaid(order)) {
    return { label: 'Paid', className: 'badge badge-success' };
  }
  if (order?.paymentStatus === 'failed') {
    return { label: 'Payment Failed', className: 'badge badge-error' };
  }
  if (order?.paymentMethod === 'bank_transfer') {
    return { label: 'Unverified Bank', className: 'badge badge-warning' };
  }
  if (order?.paymentMethod === 'cod') {
    return { label: order?.status === 'delivered' ? 'Uncollected COD' : 'COD Pending', className: 'badge badge-warning' };
  }
  return { label: order?.paymentStatus || 'pending', className: 'badge badge-gray' };
};

export const getFulfillmentStatusMeta = (status) => {
  const map = {
    pending: { label: 'Pending', className: 'badge badge-warning' },
    approved: { label: 'Approved', className: 'badge badge-info' },
    accepted: { label: 'Accepted', className: 'badge badge-success' },
    shipped: { label: 'In Transit', className: 'badge badge-info' },
    delivered: { label: 'Delivered', className: 'badge badge-success' },
    declined: { label: 'Declined', className: 'badge badge-error' },
    denied: { label: 'Denied', className: 'badge badge-error' },
    cancelled: { label: 'Cancelled', className: 'badge badge-error' },
    failed_delivery: { label: 'Failed Delivery', className: 'badge badge-error' },
  };
  return map[status] || { label: status || 'N/A', className: 'badge badge-gray' };
};

const overlayStyle = {
  position: 'fixed',
  inset: 0,
  backgroundColor: 'rgba(15, 23, 42, 0.55)',
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  padding: '1rem',
  zIndex: 1000,
};

const dialogStyle = {
  width: 'min(95vw, 520px)',
  maxHeight: '90vh',
  overflowY: 'auto',
  background: '#ffffff',
  borderRadius: '0.75rem',
  border: '1px solid #e2e8f0',
  boxShadow: '0 20px 25px -5px rgba(0, 0, 0, 0.15)',
  padding: '1.5rem',
};

export const ModalShell = ({ title, subtitle, onClose, submitting, children, footer }) => {
  useEffect(() => {
    const onKeyDown = (e) => {
      if (e.key === 'Escape' && !submitting) onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose, submitting]);

  return (
    <div style={overlayStyle} onClick={() => { if (!submitting) onClose(); }}>
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        style={dialogStyle}
        onClick={(e) => e.stopPropagation()}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '1rem', marginBottom: '1rem' }}>
          <div>
            <h3 style={{ fontSize: '1.125rem', fontWeight: 700, color: '#0f172a', margin: 0 }}>{title}</h3>
            {subtitle && <p style={{ fontSize: '0.8125rem', color: '#64748b', marginTop: '0.25rem' }}>{subtitle}</p>}
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={submitting}
            className="admin-btn"
            style={{ padding: '0.25rem 0.625rem' }}
            aria-label="Close modal"
          >
            ✕
          </button>
        </div>
        <div>{children}</div>
        {footer && (
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.625rem', marginTop: '1.25rem', flexWrap: 'wrap' }}>
            {footer}
          </div>
        )}
      </div>
    </div>
  );
};

export const VerifyPaymentModal = ({
  order,
  mode = 'bank_transfer',
  apiBaseUrl,
  submitting,
  onClose,
  onSubmit,
}) => {
  const [targetStatus, setTargetStatus] = useState('completed');
  const [paymentReference, setPaymentReference] = useState('');
  const [paymentNotes, setPaymentNotes] = useState('');
  const [confirmedFunds, setConfirmedFunds] = useState(mode !== 'cod');
  const [localError, setLocalError] = useState('');

  if (!order) return null;
  const receiptUrl = getSafeReceiptUrl(apiBaseUrl, order.bankTransferProof);
  const isCod = mode === 'cod' || order.paymentMethod === 'cod';

  const handleSubmit = (e) => {
    e.preventDefault();
    if (isCod && !confirmedFunds) {
      setLocalError('Please confirm that COD cash funds were physically received.');
      return;
    }
    setLocalError('');
    onSubmit({
      paymentStatus: isCod ? 'completed' : targetStatus,
      paymentReference: paymentReference.trim(),
      paymentNotes: paymentNotes.trim(),
    });
  };

  return (
    <ModalShell
      title={isCod ? 'Confirm COD Payment Collection' : 'Verify Bank Transfer Payment'}
      subtitle={`Order #${order.orderNumber} · ${formatLkr(order.totalPrice)}`}
      onClose={onClose}
      submitting={submitting}
    >
      <form onSubmit={handleSubmit}>
        <div style={{ background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: '0.5rem', padding: '0.75rem', marginBottom: '1rem', fontSize: '0.875rem' }}>
          <div><strong>Method:</strong> {getPaymentMethodLabel(order.paymentMethod)}</div>
          <div><strong>Current Payment Status:</strong> {order.paymentStatus}</div>
          {receiptUrl && (
            <div style={{ marginTop: '0.5rem' }}>
              <a href={receiptUrl} target="_blank" rel="noopener noreferrer" style={{ color: '#2563eb', fontWeight: 600 }}>
                Open Bank Transfer Receipt ↗
              </a>
            </div>
          )}
        </div>

        {!isCod && (
          <div className="form-group" style={{ marginBottom: '0.875rem' }}>
            <label className="form-label" htmlFor="verify-payment-decision">Verification Decision</label>
            <select
              id="verify-payment-decision"
              className="form-select"
              value={targetStatus}
              onChange={(e) => setTargetStatus(e.target.value)}
              disabled={submitting}
            >
              <option value="completed">Verified &amp; Received (Mark Paid)</option>
              <option value="failed">Payment Invalid / Rejected (Mark Failed)</option>
            </select>
          </div>
        )}

        <div className="form-group" style={{ marginBottom: '0.875rem' }}>
          <label className="form-label" htmlFor="payment-ref-input">Payment / Slip Reference (Optional)</label>
          <input
            id="payment-ref-input"
            type="text"
            className="form-input"
            maxLength={120}
            value={paymentReference}
            onChange={(e) => setPaymentReference(e.target.value)}
            placeholder={isCod ? 'e.g. COURIER-RECEIPT-104' : 'e.g. BOC-TXN-88412'}
            disabled={submitting}
          />
        </div>

        <div className="form-group" style={{ marginBottom: '0.875rem' }}>
          <label className="form-label" htmlFor="payment-notes-input">Internal Audit Notes (Optional)</label>
          <textarea
            id="payment-notes-input"
            className="form-textarea"
            maxLength={500}
            style={{ minHeight: '72px' }}
            value={paymentNotes}
            onChange={(e) => setPaymentNotes(e.target.value)}
            placeholder="Notes stay visible only to admins."
            disabled={submitting}
          />
        </div>

        {isCod && (
          <label style={{ display: 'flex', alignItems: 'flex-start', gap: '0.5rem', fontSize: '0.875rem', marginBottom: '0.875rem', cursor: 'pointer' }}>
            <input
              type="checkbox"
              checked={confirmedFunds}
              onChange={(e) => setConfirmedFunds(e.target.checked)}
              disabled={submitting}
              style={{ marginTop: '0.2rem' }}
            />
            <span>I confirm actual COD funds of <strong>{formatLkr(order.totalPrice)}</strong> were physically received.</span>
          </label>
        )}

        {localError && <div className="alert alert-error" style={{ marginBottom: '0.75rem', padding: '0.5rem 0.75rem' }}>{localError}</div>}

        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.625rem' }}>
          <button type="button" onClick={onClose} disabled={submitting} className="admin-btn">Cancel</button>
          <button type="submit" disabled={submitting} className="admin-btn admin-btn-primary">
            {submitting ? 'Saving...' : (targetStatus === 'failed' ? 'Mark Payment Failed' : 'Confirm Payment')}
          </button>
        </div>
      </form>
    </ModalShell>
  );
};

export const DeclineOrCancelModal = ({
  order,
  actionType = 'cancel',
  submitting,
  onClose,
  onSubmit,
}) => {
  const [reason, setReason] = useState('');
  const [notifyCustomer, setNotifyCustomer] = useState(true);
  const [localError, setLocalError] = useState('');

  if (!order) return null;
  const paid = isOrderPaid(order);
  const isDecline = actionType === 'decline';

  const handleSubmit = (e) => {
    e.preventDefault();
    if (!reason.trim()) {
      setLocalError('Please provide a reason (max 500 characters).');
      return;
    }
    setLocalError('');
    onSubmit({ reason: reason.trim(), notifyCustomer });
  };

  return (
    <ModalShell
      title={isDecline ? 'Decline Order' : 'Cancel Accepted Order (Pre-Dispatch)'}
      subtitle={`Order #${order.orderNumber} · ${formatLkr(order.totalPrice)}`}
      onClose={onClose}
      submitting={submitting}
    >
      <form onSubmit={handleSubmit}>
        <div style={{ background: paid ? '#fef3c7' : '#f8fafc', border: '1px solid #e2e8f0', borderRadius: '0.5rem', padding: '0.75rem', marginBottom: '1rem', fontSize: '0.875rem', color: '#0f172a' }}>
          <div>Reserved stock will be restored immediately once committed.</div>
          {paid && (
            <div style={{ marginTop: '0.375rem', fontWeight: 600, color: '#92400e' }}>
              This prepaid order will be flagged as Refund Required (a separate verified refund record must still be submitted after transferring funds).
            </div>
          )}
        </div>

        <div className="form-group" style={{ marginBottom: '0.875rem' }}>
          <label className="form-label" htmlFor="cancel-reason-input">Reason (Required)</label>
          <textarea
            id="cancel-reason-input"
            className="form-textarea"
            maxLength={500}
            style={{ minHeight: '84px' }}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder={isDecline ? 'e.g. Customer requested cancellation before acceptance' : 'e.g. Item damaged before dispatch / customer cancelled'}
            disabled={submitting}
            required
          />
          <small style={{ display: 'block', marginTop: '0.25rem', color: '#64748b', fontSize: '0.75rem' }}>
            Visible to the customer in order tracking (and email if enabled). Do not enter internal staff notes, payment references, or sensitive information.
          </small>
        </div>

        <label style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', fontSize: '0.875rem', marginBottom: '0.875rem', cursor: 'pointer' }}>
          <input
            type="checkbox"
            checked={notifyCustomer}
            onChange={(e) => setNotifyCustomer(e.target.checked)}
            disabled={submitting}
          />
          <span>Send customer notification email (enabled by default)</span>
        </label>

        {localError && <div className="alert alert-error" style={{ marginBottom: '0.75rem', padding: '0.5rem 0.75rem' }}>{localError}</div>}

        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.625rem' }}>
          <button type="button" onClick={onClose} disabled={submitting} className="admin-btn">Back</button>
          <button type="submit" disabled={submitting} className="admin-btn admin-btn-delete">
            {submitting ? 'Processing...' : (isDecline ? 'Confirm Decline' : 'Confirm Cancellation')}
          </button>
        </div>
      </form>
    </ModalShell>
  );
};

export const DeliverOrderModal = ({
  order,
  initialMode = 'delivered_only',
  submitting,
  onClose,
  onSubmit,
}) => {
  const [confirmCodPayment, setConfirmCodPayment] = useState(initialMode === 'delivered_and_paid');
  const [confirmedFunds, setConfirmedFunds] = useState(false);
  const [paymentReference, setPaymentReference] = useState('');
  const [paymentNotes, setPaymentNotes] = useState('');
  const [localError, setLocalError] = useState('');

  if (!order) return null;
  const isCod = order.paymentMethod === 'cod';
  const alreadyPaid = isOrderPaid(order);

  const handleSubmit = (e) => {
    e.preventDefault();
    if (confirmCodPayment && !confirmedFunds) {
      setLocalError('Please confirm COD cash funds were physically received.');
      return;
    }
    setLocalError('');
    onSubmit({
      confirmCodPayment: Boolean(isCod && !alreadyPaid && confirmCodPayment),
      paymentReference: paymentReference.trim(),
      paymentNotes: paymentNotes.trim(),
    });
  };

  return (
    <ModalShell
      title={confirmCodPayment ? 'Mark Delivered & Confirm COD Payment' : 'Mark Order Delivered'}
      subtitle={`Order #${order.orderNumber} · ${formatLkr(order.totalPrice)}`}
      onClose={onClose}
      submitting={submitting}
    >
      <form onSubmit={handleSubmit}>
        {isCod && !alreadyPaid && (
          <div style={{ background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: '0.5rem', padding: '0.75rem', marginBottom: '1rem', fontSize: '0.875rem' }}>
            <label style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', marginBottom: '0.5rem', cursor: 'pointer' }}>
              <input
                type="radio"
                name="delivery-cod-mode"
                checked={!confirmCodPayment}
                onChange={() => { setConfirmCodPayment(false); setConfirmedFunds(false); }}
                disabled={submitting}
              />
              <span><strong>Deliver only (Payment Pending)</strong> — COD remains Uncollected until cash is confirmed.</span>
            </label>
            <label style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', cursor: 'pointer' }}>
              <input
                type="radio"
                name="delivery-cod-mode"
                checked={confirmCodPayment}
                onChange={() => setConfirmCodPayment(true)}
                disabled={submitting}
              />
              <span><strong>Deliver &amp; Confirm COD Cash</strong> — marks delivered and paid atomically.</span>
            </label>
          </div>
        )}

        {confirmCodPayment && isCod && !alreadyPaid && (
          <>
            <div className="form-group" style={{ marginBottom: '0.875rem' }}>
              <label className="form-label" htmlFor="deliver-cod-ref">Cash / Courier Slip Reference (Optional)</label>
              <input
                id="deliver-cod-ref"
                type="text"
                className="form-input"
                maxLength={120}
                value={paymentReference}
                onChange={(e) => setPaymentReference(e.target.value)}
                placeholder="e.g. COURIER-COD-2026"
                disabled={submitting}
              />
            </div>
            <div className="form-group" style={{ marginBottom: '0.875rem' }}>
              <label className="form-label" htmlFor="deliver-cod-notes">Audit Notes (Optional)</label>
              <textarea
                id="deliver-cod-notes"
                className="form-textarea"
                maxLength={500}
                style={{ minHeight: '64px' }}
                value={paymentNotes}
                onChange={(e) => setPaymentNotes(e.target.value)}
                disabled={submitting}
              />
            </div>
            <label style={{ display: 'flex', alignItems: 'flex-start', gap: '0.5rem', fontSize: '0.875rem', marginBottom: '0.875rem', cursor: 'pointer' }}>
              <input
                type="checkbox"
                checked={confirmedFunds}
                onChange={(e) => setConfirmedFunds(e.target.checked)}
                disabled={submitting}
                style={{ marginTop: '0.2rem' }}
              />
              <span>I confirm actual COD funds of <strong>{formatLkr(order.totalPrice)}</strong> were physically received.</span>
            </label>
          </>
        )}

        {localError && <div className="alert alert-error" style={{ marginBottom: '0.75rem', padding: '0.5rem 0.75rem' }}>{localError}</div>}

        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.625rem' }}>
          <button type="button" onClick={onClose} disabled={submitting} className="admin-btn">Cancel</button>
          <button type="submit" disabled={submitting} className="admin-btn admin-btn-primary">
            {submitting ? 'Saving...' : (confirmCodPayment ? 'Deliver & Confirm COD' : 'Mark Delivered')}
          </button>
        </div>
      </form>
    </ModalShell>
  );
};

export const FailedDeliveryModal = ({ order, submitting, onClose, onSubmit }) => {
  const [reason, setReason] = useState('');
  const [notifyCustomer, setNotifyCustomer] = useState(false);
  const [localError, setLocalError] = useState('');

  if (!order) return null;
  const paid = isOrderPaid(order);

  const handleSubmit = (e) => {
    e.preventDefault();
    if (!reason.trim()) {
      setLocalError('Please enter the confirmed failed delivery / RTO reason.');
      return;
    }
    setLocalError('');
    onSubmit({ reason: reason.trim(), notifyCustomer });
  };

  return (
    <ModalShell
      title="Confirm Failed Delivery (RTO)"
      subtitle={`Order #${order.orderNumber} · ${formatLkr(order.totalPrice)}`}
      onClose={onClose}
      submitting={submitting}
    >
      <form onSubmit={handleSubmit}>
        <div style={{ background: '#fee2e2', border: '1px solid #fecaca', borderRadius: '0.5rem', padding: '0.75rem', marginBottom: '1rem', fontSize: '0.875rem', color: '#991b1b' }}>
          <strong>Confirmed failed fulfillment / RTO only</strong> — do not use for a single delivery attempt.
          <div style={{ marginTop: '0.25rem' }}>
            Shipped stock will <strong>NOT</strong> be restored until physically returned and inspected under Fulfillment Exceptions.
          </div>
          {paid && (
            <div style={{ marginTop: '0.25rem', fontWeight: 600 }}>
              This prepaid shipment will be flagged as Refund Required.
            </div>
          )}
        </div>

        <div className="form-group" style={{ marginBottom: '0.875rem' }}>
          <label className="form-label" htmlFor="rto-reason-input">Failure / RTO Reason (Required)</label>
          <textarea
            id="rto-reason-input"
            className="form-textarea"
            maxLength={500}
            style={{ minHeight: '84px' }}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder="e.g. Courier confirmed RTO after 3 unsuccessful attempts"
            disabled={submitting}
            required
          />
          <small style={{ display: 'block', marginTop: '0.25rem', color: '#64748b', fontSize: '0.75rem' }}>
            Visible to the customer in order tracking (and email if enabled). Do not enter internal staff notes, payment references, or sensitive information.
          </small>
        </div>

        <label style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', fontSize: '0.875rem', marginBottom: '0.875rem', cursor: 'pointer' }}>
          <input
            type="checkbox"
            checked={notifyCustomer}
            onChange={(e) => setNotifyCustomer(e.target.checked)}
            disabled={submitting}
          />
          <span>Send customer failure notification email (off by default)</span>
        </label>

        {localError && <div className="alert alert-error" style={{ marginBottom: '0.75rem', padding: '0.5rem 0.75rem' }}>{localError}</div>}

        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.625rem' }}>
          <button type="button" onClick={onClose} disabled={submitting} className="admin-btn">Back</button>
          <button type="submit" disabled={submitting} className="admin-btn admin-btn-delete">
            {submitting ? 'Saving...' : 'Confirm Failed Delivery'}
          </button>
        </div>
      </form>
    </ModalShell>
  );
};

export const RestockInspectionModal = ({ order, submitting, onClose, onSubmit }) => {
  const [condition, setCondition] = useState('sellable');
  const [notes, setNotes] = useState('');

  if (!order) return null;

  const handleSubmit = (e) => {
    e.preventDefault();
    onSubmit({ condition, notes: notes.trim() });
  };

  return (
    <ModalShell
      title="Physical Return Inspection &amp; Restock"
      subtitle={`Order #${order.orderNumber} · ${order.orderItems?.length || 0} item(s)`}
      onClose={onClose}
      submitting={submitting}
    >
      <form onSubmit={handleSubmit}>
        <div className="form-group" style={{ marginBottom: '0.875rem' }}>
          <label className="form-label">Physical Condition Upon Receipt</label>
          <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem', background: '#f8fafc', padding: '0.75rem', borderRadius: '0.5rem', border: '1px solid #e2e8f0', fontSize: '0.875rem' }}>
            <label style={{ display: 'flex', alignItems: 'flex-start', gap: '0.5rem', cursor: 'pointer' }}>
              <input type="radio" name="restock-condition" checked={condition === 'sellable'} onChange={() => setCondition('sellable')} disabled={submitting} style={{ marginTop: '0.2rem' }} />
              <span><strong>Sellable</strong> — physically received in unopened/resellable condition (restores exact variant stock).</span>
            </label>
            <label style={{ display: 'flex', alignItems: 'flex-start', gap: '0.5rem', cursor: 'pointer' }}>
              <input type="radio" name="restock-condition" checked={condition === 'damaged'} onChange={() => setCondition('damaged')} disabled={submitting} style={{ marginTop: '0.2rem' }} />
              <span><strong>Damaged</strong> — physically returned damaged (does <strong>NOT</strong> restore sellable stock).</span>
            </label>
            <label style={{ display: 'flex', alignItems: 'flex-start', gap: '0.5rem', cursor: 'pointer' }}>
              <input type="radio" name="restock-condition" checked={condition === 'lost'} onChange={() => setCondition('lost')} disabled={submitting} style={{ marginTop: '0.2rem' }} />
              <span><strong>Lost</strong> — lost by courier / never returned (does <strong>NOT</strong> restore sellable stock).</span>
            </label>
          </div>
        </div>

        <div className="form-group" style={{ marginBottom: '0.875rem' }}>
          <label className="form-label" htmlFor="restock-notes-input">Inspection Notes (Optional)</label>
          <textarea
            id="restock-notes-input"
            className="form-textarea"
            maxLength={500}
            style={{ minHeight: '72px' }}
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            placeholder="e.g. Box seal intact, inspected by warehouse"
            disabled={submitting}
          />
        </div>

        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.625rem' }}>
          <button type="button" onClick={onClose} disabled={submitting} className="admin-btn">Cancel</button>
          <button type="submit" disabled={submitting} className="admin-btn admin-btn-primary">
            {submitting ? 'Recording...' : 'Record Inspection'}
          </button>
        </div>
      </form>
    </ModalShell>
  );
};

export const RecordRefundModal = ({
  order,
  submitting,
  onClose,
  onSubmit,
}) => {
  const [refundReference, setRefundReference] = useState('');
  const [refundNotes, setRefundNotes] = useState('');
  const [confirmedTransfer, setConfirmedTransfer] = useState(false);
  const [localError, setLocalError] = useState('');

  if (!order) return null;
  const fullRemaining = order.remainingRefundableAmount !== undefined
    ? Number(order.remainingRefundableAmount)
    : Number(order.totalPrice || 0);

  const handleSubmit = (e) => {
    e.preventDefault();
    if (!refundReference.trim()) {
      setLocalError('A bank or transfer refund reference is required.');
      return;
    }
    if (!confirmedTransfer) {
      setLocalError('Please confirm the refund transfer has actually been issued.');
      return;
    }
    setLocalError('');
    onSubmit({
      refundedAmount: fullRemaining,
      refundReference: refundReference.trim(),
      refundNotes: refundNotes.trim(),
    });
  };

  return (
    <ModalShell
      title="Record Verified Refund"
      subtitle={`Order #${order.orderNumber} · Collected ${formatLkr(order.totalPrice)}`}
      onClose={onClose}
      submitting={submitting}
    >
      <form onSubmit={handleSubmit}>
        <div style={{ background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: '0.5rem', padding: '0.75rem', marginBottom: '1rem', fontSize: '0.875rem' }}>
          <div><strong>Full Remaining Refundable Balance:</strong> {formatLkr(fullRemaining)}</div>
          <div style={{ color: '#64748b', fontSize: '0.8125rem', marginTop: '0.25rem' }}>
            Partial refunds are not supported for cancelled or failed orders; recording this refund clears the full remaining balance of {formatLkr(fullRemaining)} (net of any ReturnRequest refunds).
          </div>
        </div>

        <div className="form-group" style={{ marginBottom: '0.875rem' }}>
          <label className="form-label" htmlFor="refund-ref-input">Refund Transfer Reference (Required)</label>
          <input
            id="refund-ref-input"
            type="text"
            className="form-input"
            maxLength={120}
            value={refundReference}
            onChange={(e) => setRefundReference(e.target.value)}
            placeholder="e.g. BOC-REFUND-8899"
            disabled={submitting}
            required
          />
        </div>

        <div className="form-group" style={{ marginBottom: '0.875rem' }}>
          <label className="form-label" htmlFor="refund-notes-input">Refund Notes (Optional)</label>
          <textarea
            id="refund-notes-input"
            className="form-textarea"
            maxLength={500}
            style={{ minHeight: '72px' }}
            value={refundNotes}
            onChange={(e) => setRefundNotes(e.target.value)}
            placeholder="e.g. Reversed via online bank transfer"
            disabled={submitting}
          />
        </div>

        <label style={{ display: 'flex', alignItems: 'flex-start', gap: '0.5rem', fontSize: '0.875rem', marginBottom: '0.875rem', cursor: 'pointer' }}>
          <input
            type="checkbox"
            checked={confirmedTransfer}
            onChange={(e) => setConfirmedTransfer(e.target.checked)}
            disabled={submitting}
            style={{ marginTop: '0.2rem' }}
          />
          <span>I confirm <strong>{formatLkr(fullRemaining)}</strong> has been transferred back to the customer.</span>
        </label>

        {localError && <div className="alert alert-error" style={{ marginBottom: '0.75rem', padding: '0.5rem 0.75rem' }}>{localError}</div>}

        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.625rem' }}>
          <button type="button" onClick={onClose} disabled={submitting} className="admin-btn">Cancel</button>
          <button type="submit" disabled={submitting || fullRemaining <= 0} className="admin-btn admin-btn-primary">
            {submitting ? 'Recording...' : `Record Refund (${formatLkr(fullRemaining)})`}
          </button>
        </div>
      </form>
    </ModalShell>
  );
};
