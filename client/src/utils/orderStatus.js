export const TERMINAL_ORDER_STATUSES = Object.freeze([
  'declined',
  'denied',
  'cancelled',
  'failed_delivery',
]);

export const isTerminalOrderStatus = (status) =>
  TERMINAL_ORDER_STATUSES.includes(String(status || '').toLowerCase());

export const isOrderPaid = (order) =>
  Boolean(order?.isPaid || order?.paymentStatus === 'completed');

export function getCustomerOrderStatusMeta(status, { returned = false } = {}) {
  if (returned) {
    return {
      key: 'returned',
      label: 'Returned',
      detailLabel: 'Returned',
      dotColor: '#ef4444',
      odBadgeClass: 'od-status-declined',
      tbsBadgeClass: 'status-cancelled',
    };
  }
  switch (String(status || '').toLowerCase()) {
    case 'delivered':
      return {
        key: 'delivered',
        label: 'Delivered',
        detailLabel: 'Delivered',
        dotColor: '#22c55e',
        odBadgeClass: 'od-status-delivered',
        tbsBadgeClass: 'status-delivered',
      };
    case 'shipped':
      return {
        key: 'shipped',
        label: 'In Transit',
        detailLabel: 'In Transit',
        dotColor: '#f97316',
        odBadgeClass: 'od-status-shipped',
        tbsBadgeClass: 'status-shipped',
      };
    case 'accepted':
    case 'approved':
      return {
        key: 'accepted',
        label: 'Ready to Ship',
        detailLabel: 'Ready to Ship',
        dotColor: '#eab308',
        odBadgeClass: 'od-status-accepted',
        tbsBadgeClass: 'status-approved',
      };
    case 'declined':
    case 'denied':
      return {
        key: 'declined',
        label: 'Declined',
        detailLabel: 'Declined',
        dotColor: '#dc2626',
        odBadgeClass: 'od-status-declined',
        tbsBadgeClass: 'status-cancelled',
      };
    case 'cancelled':
      return {
        key: 'cancelled',
        label: 'Cancelled',
        detailLabel: 'Cancelled',
        dotColor: '#dc2626',
        odBadgeClass: 'od-status-cancelled',
        tbsBadgeClass: 'status-cancelled',
      };
    case 'failed_delivery':
      return {
        key: 'failed_delivery',
        label: 'Delivery Failed',
        detailLabel: 'Delivery Failed',
        dotColor: '#dc2626',
        odBadgeClass: 'od-status-failed_delivery',
        tbsBadgeClass: 'status-failed_delivery',
      };
    case 'pending':
    default:
      return {
        key: 'pending',
        label: 'Processing',
        detailLabel: 'Order Placed',
        dotColor: '#9ca3af',
        odBadgeClass: 'od-status-pending',
        tbsBadgeClass: 'status-default',
      };
  }
}

export function getCustomerPaymentMethodLabel(method) {
  const normalized = String(method || '').toLowerCase();
  if (normalized === 'cod') return 'Cash on Delivery';
  if (normalized === 'bank_transfer') return 'Bank Transfer';
  if (normalized === 'card') return 'Card Payment';
  return method || 'N/A';
}

export function getCustomerPaymentStatusMeta(order) {
  if (isOrderPaid(order)) {
    return {
      label: 'Paid',
      tone: 'completed',
      odClass: 'od-payment-completed',
      tbsClass: 'payment-completed',
    };
  }
  const paymentStatus = String(order?.paymentStatus || 'pending').toLowerCase();
  if (paymentStatus === 'failed') {
    return {
      label: 'Payment Failed',
      tone: 'failed',
      odClass: 'od-payment-failed',
      tbsClass: 'payment-failed',
    };
  }
  const method = String(order?.paymentMethod || '').toLowerCase();
  const status = String(order?.status || '').toLowerCase();
  if (method === 'cod' && status === 'delivered') {
    return {
      label: 'Awaiting Payment Confirmation',
      tone: 'pending',
      odClass: 'od-payment-pending',
      tbsClass: 'payment-pending',
    };
  }
  if (method === 'bank_transfer') {
    return {
      label: 'Pending Verification',
      tone: 'pending',
      odClass: 'od-payment-pending',
      tbsClass: 'payment-pending',
    };
  }
  return {
    label: 'Payment Pending',
    tone: 'pending',
    odClass: 'od-payment-pending',
    tbsClass: 'payment-pending',
  };
}

export function getCustomerReasonText(order) {
  const raw = typeof order?.cancellationReason === 'string' && order.cancellationReason.trim()
    ? order.cancellationReason.trim()
    : (typeof order?.statusReason === 'string' ? order.statusReason.trim() : '');
  if (!raw) return '';
  if (raw === 'reservation_expired') {
    return 'Order reservation expired before confirmation.';
  }
  return raw;
}

export function getCustomerRefundMeta(order) {
  if (!order) return null;
  if (order.refundStatus === 'issued') {
    return {
      state: 'issued',
      title: 'Refund Issued',
      amount: Number(order.refundedAmount ?? order.totalPrice) || 0,
      date: order.refundedAt || null,
      message: 'Your verified refund has been issued.',
    };
  }
  if (isOrderPaid(order) && (order.refundStatus === 'required' || order.refundRequired)) {
    return {
      state: 'required',
      title: 'Refund Required',
      amount: Number(order.totalPrice) || 0,
      date: order.refundRequiredAt || null,
      message: 'Your payment is queued for a verified refund by our team.',
    };
  }
  return null;
}

export function getEstimatedDeliveryDays(order) {
  if (!order) return null;
  const status = String(order.status || '').toLowerCase();
  if (status === 'delivered' || isTerminalOrderStatus(status)) return null;
  return 4;
}

export function getCustomerTrackingHeadline(order, { returned = false } = {}) {
  if (!order) return 'Select an order to track';
  if (returned) return 'Returned';
  const status = String(order.status || '').toLowerCase();
  if (status === 'delivered') return 'Delivered';
  if (status === 'shipped') return 'Product in Transit';
  if (status === 'accepted' || status === 'approved') return 'Ready to Ship';
  if (status === 'cancelled') return 'Order Cancelled';
  if (status === 'failed_delivery') return 'Delivery Failed';
  if (status === 'declined' || status === 'denied') return 'Order Declined';
  return 'Processing';
}

export function getCustomerTimelineSteps(order) {
  if (!order) return [];
  const status = String(order.status || '').toLowerCase();
  const placedAt = order.placedAt || order.createdAt || null;

  if (status === 'declined' || status === 'denied') {
    return [
      { label: 'Placed', done: true, date: placedAt },
      { label: 'Declined', done: true, terminal: true, date: order.expiredAt || order.updatedAt || null },
    ];
  }
  if (status === 'cancelled') {
    return [
      { label: 'Placed', done: true, date: placedAt },
      { label: 'Accepted', done: true, date: order.acceptedAt || null },
      { label: 'Cancelled', done: true, terminal: true, date: order.cancelledAt || order.updatedAt || null },
    ];
  }
  if (status === 'failed_delivery') {
    return [
      { label: 'Placed', done: true, date: placedAt },
      { label: 'Accepted', done: true, date: order.acceptedAt || null },
      { label: 'In Transit', done: true, date: order.shippedAt || null },
      { label: 'Delivery Failed', done: true, terminal: true, date: order.failedDeliveryAt || order.updatedAt || null },
    ];
  }

  const shippedAt = order.shippedAt || order.updatedAt || placedAt;
  const deliveredAt = order.deliveredAt || order.updatedAt || placedAt;
  return [
    { label: 'Placed', done: true, date: placedAt },
    { label: 'Ready to ship', done: ['accepted', 'approved', 'shipped', 'delivered'].includes(status), date: status !== 'pending' ? (order.acceptedAt || placedAt) : null },
    { label: 'In Transit', done: ['shipped', 'delivered'].includes(status), date: ['shipped', 'delivered'].includes(status) ? shippedAt : null },
    { label: 'Delivered', done: status === 'delivered', date: status === 'delivered' ? deliveredAt : null },
  ];
}
