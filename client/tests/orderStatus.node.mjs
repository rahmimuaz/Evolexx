import test from 'node:test';
import assert from 'node:assert/strict';
import {
  getCustomerOrderStatusMeta,
  getCustomerPaymentMethodLabel,
  getCustomerPaymentStatusMeta,
  getCustomerReasonText,
  getCustomerRefundMeta,
  getCustomerTimelineSteps,
  getCustomerTrackingHeadline,
  getEstimatedDeliveryDays,
  isTerminalOrderStatus,
} from '../src/utils/orderStatus.js';

test('customer status helper maps all lifecycle states including cancelled and failed_delivery cleanly', () => {
  assert.equal(getCustomerOrderStatusMeta('cancelled').label, 'Cancelled');
  assert.equal(getCustomerOrderStatusMeta('failed_delivery').label, 'Delivery Failed');
  assert.equal(getCustomerOrderStatusMeta('declined').label, 'Declined');
  assert.equal(getCustomerOrderStatusMeta('delivered').label, 'Delivered');
  assert.equal(getCustomerOrderStatusMeta('shipped').label, 'In Transit');
  assert.equal(getCustomerOrderStatusMeta('accepted').label, 'Ready to Ship');
  assert.equal(getCustomerOrderStatusMeta('pending').label, 'Processing');
  assert.equal(getCustomerOrderStatusMeta('delivered', { returned: true }).label, 'Returned');

  assert.equal(isTerminalOrderStatus('cancelled'), true);
  assert.equal(isTerminalOrderStatus('failed_delivery'), true);
  assert.equal(isTerminalOrderStatus('declined'), true);
  assert.equal(isTerminalOrderStatus('delivered'), false);
  assert.equal(isTerminalOrderStatus('shipped'), false);
});

test('terminal timelines stop cleanly and remove delivery estimates', () => {
  const cancelledOrder = {
    status: 'cancelled',
    placedAt: '2026-12-14T10:00:00.000Z',
    acceptedAt: '2026-12-14T12:00:00.000Z',
    cancelledAt: '2026-12-15T09:00:00.000Z',
  };
  const rtoOrder = {
    status: 'failed_delivery',
    placedAt: '2026-12-14T10:00:00.000Z',
    acceptedAt: '2026-12-14T12:00:00.000Z',
    shippedAt: '2026-12-14T16:00:00.000Z',
    failedDeliveryAt: '2026-12-16T08:00:00.000Z',
  };

  assert.equal(getEstimatedDeliveryDays(cancelledOrder), null);
  assert.equal(getEstimatedDeliveryDays(rtoOrder), null);
  assert.equal(getEstimatedDeliveryDays({ status: 'shipped' }), 4);
  assert.equal(getCustomerTrackingHeadline(cancelledOrder), 'Order Cancelled');
  assert.equal(getCustomerTrackingHeadline(rtoOrder), 'Delivery Failed');

  const cancelSteps = getCustomerTimelineSteps(cancelledOrder);
  assert.equal(cancelSteps.length, 3);
  assert.equal(cancelSteps[2].label, 'Cancelled');
  assert.equal(cancelSteps[2].terminal, true);
  assert.equal(cancelSteps.some((s) => s.label === 'Delivered'), false);

  const rtoSteps = getCustomerTimelineSteps(rtoOrder);
  assert.equal(rtoSteps.length, 4);
  assert.equal(rtoSteps[3].label, 'Delivery Failed');
  assert.equal(rtoSteps[3].terminal, true);
  assert.equal(rtoSteps.some((s) => s.label === 'Delivered'), false);
});

test('payment status remains independent of delivery status and refund metadata omits internal admin fields', () => {
  const unpaidDeliveredCod = {
    status: 'delivered',
    paymentMethod: 'cod',
    paymentStatus: 'pending',
    isPaid: false,
  };
  assert.equal(getCustomerPaymentStatusMeta(unpaidDeliveredCod).label, 'Awaiting Payment Confirmation');
  assert.equal(getCustomerPaymentMethodLabel('cod'), 'Cash on Delivery');
  assert.equal(getCustomerRefundMeta(unpaidDeliveredCod), null);

  const paidRefundRequired = {
    status: 'cancelled',
    paymentMethod: 'bank_transfer',
    paymentStatus: 'completed',
    isPaid: true,
    totalPrice: 4500,
    refundRequired: true,
    refundStatus: 'required',
    cancellationReason: 'Item damaged prior to dispatch',
    paymentReference: 'INTERNAL-SLIP',
    refundReference: 'INTERNAL-REF',
  };
  const reqMeta = getCustomerRefundMeta(paidRefundRequired);
  assert.equal(reqMeta.state, 'required');
  assert.equal(reqMeta.title, 'Refund Required');
  assert.equal(reqMeta.amount, 4500);
  assert.equal(getCustomerReasonText(paidRefundRequired), 'Item damaged prior to dispatch');
  assert.equal(getCustomerReasonText({ statusReason: 'reservation_expired' }), 'Order reservation expired before confirmation.');

  const paidRefundIssued = {
    ...paidRefundRequired,
    refundStatus: 'issued',
    refundedAmount: 4500,
    refundedAt: '2026-12-16T11:00:00.000Z',
  };
  const issuedMeta = getCustomerRefundMeta(paidRefundIssued);
  assert.equal(issuedMeta.state, 'issued');
  assert.equal(issuedMeta.title, 'Refund Issued');
  assert.equal(issuedMeta.amount, 4500);
  assert.equal('refundReference' in issuedMeta, false);

  // Legacy orders without Phase 0B fields do not throw
  const legacyOrder = { status: 'delivered', paymentMethod: 'cod', paymentStatus: 'pending', createdAt: '2026-10-01T00:00:00.000Z' };
  assert.equal(getCustomerOrderStatusMeta(legacyOrder.status).label, 'Delivered');
  assert.equal(getCustomerTimelineSteps(legacyOrder).length, 4);
});
