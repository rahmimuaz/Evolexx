import { JWT } from 'google-auth-library';
import Order from '../models/Order.js';
import ToBeShipped from '../models/ToBeShipped.js';
import LocalSale from '../models/LocalSale.js';
import ReturnRequest from '../models/ReturnRequest.js';
import Product from '../models/Product.js';
import User from '../models/userModel.js';
import { PUBLIC_PRODUCT_QUERY } from '../utils/productSelection.js';
import { resolveVerifiedCollectedAmount } from '../utils/fulfillmentConfig.js';

const TIMEZONE = 'Asia/Colombo';
const GA4_SCOPE = 'https://www.googleapis.com/auth/analytics.readonly';
const GA4_CACHE_TTL_MS = 5 * 60 * 1000;
const GA4_REALTIME_CACHE_TTL_MS = 15 * 1000;
const RANGE_DAYS = { '7d': 7, '30d': 30, '90d': 90, '365d': 365 };
const CANCELLED_STATUSES = new Set(['declined', 'denied', 'cancelled', 'failed_delivery']);
const ACCEPTED_ACTIVE_STATUSES = new Set(['accepted', 'shipped', 'delivered']);
const ga4Cache = new Map();
const ga4RealtimeCache = new Map();
const ga4FullCache = new Map();

export const colomboDayKey = (value) => {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: TIMEZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(date);
};

export const parseRange = (raw = '30d', now = new Date()) => {
  const range = String(raw || '30d').toLowerCase();
  if (!Object.hasOwn(RANGE_DAYS, range)) {
    throw Object.assign(new Error('Invalid analytics range. Use 7d, 30d, 90d, or 365d.'), { statusCode: 400 });
  }
  const days = RANGE_DAYS[range];
  const todayColombo = colomboDayKey(now);
  // Asia/Colombo is fixed UTC+05:30 with no DST.
  const todayStart = new Date(`${todayColombo}T00:00:00+05:30`);
  const since = new Date(todayStart.getTime() - (days - 1) * 86400000);
  const until = new Date(todayStart.getTime() + 86400000);
  return { range, days, since, until, startDate: colomboDayKey(since), endDate: todayColombo };
};

const roundMoney = (value) => Math.round((Number(value) || 0) * 100) / 100;

export const LOW_STOCK_THRESHOLD = 5;

/**
 * Inventory dashboard counts. "Active" means publicly purchasable (same rule as the storefront);
 * inactive/archived products and inactive variations are never counted as available stock.
 */
export async function getInventoryDashboardCounts() {
  const active = PUBLIC_PRODUCT_QUERY;
  const archivedFilter = { $or: [{ status: 'archived' }, { archivedAt: { $type: 'date' } }] };
  const [total, archivedProducts, activeProductRows, variationRows] = await Promise.all([
    Product.countDocuments(),
    Product.countDocuments(archivedFilter),
    Product.aggregate([
      { $match: active },
      {
        $project: {
          effectiveStock: {
            $cond: [
              { $eq: ['$hasVariations', true] },
              {
                $reduce: {
                  input: {
                    $filter: {
                      input: { $ifNull: ['$variations', []] },
                      as: 'v',
                      cond: { $ne: ['$$v.isActive', false] },
                    },
                  },
                  initialValue: 0,
                  in: {
                    $add: [
                      '$$value',
                      { $cond: [{ $gt: [{ $ifNull: ['$$this.stock', 0] }, 0] }, { $ifNull: ['$$this.stock', 0] }, 0] },
                    ],
                  },
                },
              },
              { $cond: [{ $gt: [{ $ifNull: ['$stock', 0] }, 0] }, { $ifNull: ['$stock', 0] }, 0] },
            ],
          },
        },
      },
      {
        $group: {
          _id: null,
          activeProducts: { $sum: 1 },
          activeOutOfStock: { $sum: { $cond: [{ $lte: ['$effectiveStock', 0] }, 1, 0] } },
          activeLowStock: {
            $sum: {
              $cond: [
                { $and: [{ $gt: ['$effectiveStock', 0] }, { $lt: ['$effectiveStock', LOW_STOCK_THRESHOLD] }] },
                1,
                0,
              ],
            },
          },
        },
      },
    ]),
    Product.aggregate([
      { $match: { $and: [active, { hasVariations: true }] } },
      { $unwind: '$variations' },
      { $match: { 'variations.isActive': { $ne: false } } },
      {
        $group: {
          _id: null,
          activeVariations: { $sum: 1 },
          outOfStock: { $sum: { $cond: [{ $lte: [{ $ifNull: ['$variations.stock', 0] }, 0] }, 1, 0] } },
          lowStock: {
            $sum: {
              $cond: [
                {
                  $and: [
                    { $gt: [{ $ifNull: ['$variations.stock', 0] }, 0] },
                    { $lt: [{ $ifNull: ['$variations.stock', 0] }, LOW_STOCK_THRESHOLD] },
                  ],
                },
                1,
                0,
              ],
            },
          },
        },
      },
    ]),
  ]);

  const p = activeProductRows[0] || { activeProducts: 0, activeOutOfStock: 0, activeLowStock: 0 };
  const v = variationRows[0] || { activeVariations: 0, outOfStock: 0, lowStock: 0 };
  const inactiveProducts = Math.max(0, total - p.activeProducts - archivedProducts);
  return {
    totalProducts: total,
    activeProducts: p.activeProducts,
    inactiveProducts,
    archivedProducts,
    activeOutOfStockProducts: p.activeOutOfStock,
    outOfStockProducts: p.activeOutOfStock,
    lowStockProducts: p.activeLowStock,
    activeVariations: v.activeVariations,
    outOfStockVariations: v.outOfStock,
    lowStockVariations: v.lowStock,
    activeVariationsInsufficientStock: v.outOfStock + v.lowStock,
    variationsInsufficientStock: v.outOfStock + v.lowStock,
    lowStockThreshold: LOW_STOCK_THRESHOLD,
  };
}

export const deduplicateOnlineOrders = (orders = [], shipments = []) => {
  const byNumber = new Map();
  for (const order of orders) {
    if (!order?.orderNumber) continue;
    const isPaid = Boolean(order.isPaid || order.paymentStatus === 'completed' || order.paymentStatus === 'paid');
    byNumber.set(order.orderNumber, {
      orderNumber: order.orderNumber,
      status: order.status || 'pending',
      paymentMethod: order.paymentMethod || 'other',
      paymentStatus: order.paymentStatus || 'pending',
      isPaid,
      paidAt: order.paidAt || null,
      collectedAmount: order.collectedAmount ?? order.paidAmount ?? undefined,
      isDelivered: Boolean(order.isDelivered || order.status === 'delivered'),
      totalPrice: Number(order.totalPrice) || 0,
      orderItems: order.orderItems || [],
      placedAt: order.createdAt || null,
      createdAt: order.createdAt || null,
      missingPlacedAt: false,
      refundRequired: Boolean(order.refundRequired),
      refundStatus: order.refundStatus || 'none',
      refundedAmount: Number(order.refundedAmount) || 0,
      refundedAt: order.refundedAt || null,
      verificationOverdue: Boolean(order.verificationOverdue),
    });
  }
  for (const shipment of shipments) {
    if (!shipment?.orderNumber) continue;
    const prev = byNumber.get(shipment.orderNumber);
    const effectivePlacedAt = prev?.placedAt || shipment.placedAt || null;
    const totalPrice = Number(shipment.totalPrice ?? prev?.totalPrice) || 0;
    const shipIssued = shipment.refundStatus === 'issued';
    const prevIssued = prev?.refundStatus === 'issued';
    const mergedRefundStatus =
      shipIssued || prevIssued
        ? 'issued'
        : shipment.refundStatus === 'required' || prev?.refundStatus === 'required'
          ? 'required'
          : 'none';
    const mergedRefundedAmount = roundMoney(
      Math.min(
        totalPrice > 0 ? totalPrice : Infinity,
        (shipIssued ? Number(shipment.refundedAmount) || 0 : 0) +
          (prevIssued ? Number(prev.refundedAmount) || 0 : 0)
      )
    );
    byNumber.set(shipment.orderNumber, {
      orderNumber: shipment.orderNumber,
      status: shipment.status || prev?.status || 'accepted',
      paymentMethod: shipment.paymentMethod || prev?.paymentMethod || 'other',
      paymentStatus: shipment.paymentStatus || prev?.paymentStatus || 'pending',
      isPaid: Boolean(
        prev?.isPaid ||
          shipment.isPaid ||
          shipment.paymentStatus === 'completed' ||
          shipment.paymentStatus === 'paid'
      ),
      paidAt: shipment.paidAt || prev?.paidAt || null,
      collectedAmount: shipment.collectedAmount ?? shipment.paidAmount ?? prev?.collectedAmount ?? undefined,
      isDelivered: Boolean(prev?.isDelivered || shipment.status === 'delivered'),
      totalPrice,
      orderItems: (shipment.orderItems?.length ? shipment.orderItems : prev?.orderItems) || [],
      placedAt: effectivePlacedAt,
      createdAt: effectivePlacedAt || shipment.createdAt || null,
      missingPlacedAt: Boolean(!prev && !shipment.placedAt),
      refundRequired: Boolean(shipment.refundRequired || prev?.refundRequired),
      refundStatus: mergedRefundStatus,
      refundedAmount: mergedRefundedAmount,
      refundedAt: shipment.refundedAt || prev?.refundedAt || null,
      verificationOverdue: Boolean(shipment.verificationOverdue || prev?.verificationOverdue),
    });
  }
  return Array.from(byNumber.values());
};

const addProductSale = (map, item, fallbackName = 'Product') => {
  const productId = String(item?.product?._id || item?.product || '');
  if (!productId) return;
  const qty = Number(item.quantity) || 0;
  const lineTotal = item.totalPrice !== undefined
    ? Number(item.totalPrice) || 0
    : (Number(item.price) || 0) * qty;
  const existing = map.get(productId) || {
    productId,
    name: item?.product?.name || item?.name || item?.productName || fallbackName,
    units: 0,
    revenue: 0,
  };
  existing.units += qty;
  existing.revenue = roundMoney(existing.revenue + lineTotal);
  map.set(productId, existing);
};

export async function getStoreAnalytics(rangeInput = '30d', now = new Date()) {
  const { range, days, since, until, startDate, endDate } = parseRange(rangeInput, now);
  const createdFilter = { createdAt: { $gte: since, $lt: until } };
  const shipmentPlacedFilter = {
    $or: [
      { placedAt: { $gte: since, $lt: until } },
      { placedAt: { $exists: false }, createdAt: { $gte: since, $lt: until } },
      { placedAt: null, createdAt: { $gte: since, $lt: until } },
    ],
  };
  const paidDateFilter = {
    paidAt: { $gte: since, $lt: until },
    $or: [{ isPaid: true }, { paymentStatus: 'completed' }],
  };
  const directRefundDateFilter = {
    refundStatus: 'issued',
    refundedAt: { $gte: since, $lt: until },
  };
  const returnRefundDateFilter = {
    $and: [
      { $or: [{ refundStatus: 'issued' }, { status: 'refunded' }] },
      {
        $or: [
          { refundedAt: { $gte: since, $lt: until } },
          { refundedAt: { $exists: false }, updatedAt: { $gte: since, $lt: until } },
          { refundedAt: null, updatedAt: { $gte: since, $lt: until } },
        ],
      },
    ],
  };
  const saleFilter = { $or: [{ saleDate: { $gte: since, $lt: until } }, { saleDate: { $exists: false }, createdAt: { $gte: since, $lt: until } }] };

  const [
    orders,
    shipments,
    paidOrdersInWindow,
    paidShipmentsInWindow,
    directRefundOrdersInWindow,
    directRefundShipmentsInWindow,
    localSales,
    refundedLocalSalesInWindow,
    returns,
    refundedReturnsInWindow,
    inventoryCounts,
    totalUsers,
  ] = await Promise.all([
    Order.find(createdFilter)
      .select('orderNumber status paymentMethod paymentStatus isPaid paidAt collectedAmount isDelivered totalPrice orderItems createdAt refundRequired refundStatus refundedAmount refundedAt verificationOverdue')
      .populate('orderItems.product', 'name')
      .lean(),
    ToBeShipped.find(shipmentPlacedFilter)
      .select('orderNumber status paymentMethod paymentStatus isPaid paidAt collectedAmount totalPrice orderItems placedAt createdAt refundRequired refundStatus refundedAmount refundedAt verificationOverdue')
      .populate('orderItems.product', 'name')
      .lean(),
    Order.find(paidDateFilter)
      .select('orderNumber status paymentMethod paymentStatus isPaid paidAt collectedAmount totalPrice createdAt')
      .lean(),
    ToBeShipped.find(paidDateFilter)
      .select('orderNumber status paymentMethod paymentStatus isPaid paidAt collectedAmount totalPrice placedAt createdAt')
      .lean(),
    Order.find(directRefundDateFilter)
      .select('orderNumber status paymentMethod paymentStatus isPaid paidAt collectedAmount totalPrice refundStatus refundedAmount refundedAt createdAt')
      .lean(),
    ToBeShipped.find(directRefundDateFilter)
      .select('orderNumber status paymentMethod paymentStatus isPaid paidAt collectedAmount totalPrice refundStatus refundedAmount refundedAt placedAt createdAt')
      .lean(),
    LocalSale.find(saleFilter)
      .select('paymentMethod paymentStatus totalAmount collectedAmount outstandingAmount status refundRequired refundStatus refundedAmount refundedAt voidedAt items saleDate createdAt')
      .lean(),
    LocalSale.find({ status: 'voided', refundStatus: 'issued', refundedAt: { $gte: since, $lt: until } })
      .select('invoiceNumber totalAmount collectedAmount refundedAmount refundedAt saleDate createdAt')
      .lean(),
    ReturnRequest.find(createdFilter)
      .select('orderNumber status refundRequired refundStatus eligibleRefundAmount refundedAmount totalRefundAmount refundedAt createdAt updatedAt')
      .lean(),
    ReturnRequest.find(returnRefundDateFilter)
      .select('orderNumber status refundStatus refundedAmount totalRefundAmount refundedAt updatedAt createdAt')
      .lean(),
    getInventoryDashboardCounts(),
    User.countDocuments(),
  ]);

  const uniqueOrders = deduplicateOnlineOrders(orders, shipments);
  const refundRequiredOrderNumbers = uniqueOrders
    .filter(o => resolveVerifiedCollectedAmount(o) > 0 && (o.refundRequired || CANCELLED_STATUSES.has(o.status)))
    .map(o => o.orderNumber);
  const refundRequiredOrderNumberSet = new Set(refundRequiredOrderNumbers);
  const matchedRefundedReturns = refundRequiredOrderNumbers.length > 0
    ? await ReturnRequest.find({
        orderNumber: { $in: refundRequiredOrderNumbers },
        $or: [{ refundStatus: 'issued' }, { status: 'refunded' }],
      }).select('orderNumber refundedAmount totalRefundAmount').lean()
    : [];
  const byStatus = {
    pending: 0,
    accepted: 0,
    shipped: 0,
    delivered: 0,
    declined: 0,
    cancelled: 0,
    failed_delivery: 0,
  };
  const onlineByMethod = {};
  const dailyMap = new Map();
  const topProductMap = new Map();

  if (days) {
    const startDay = new Date(since.getTime());
    for (let i = 0; i < days; i++) {
      const key = colomboDayKey(new Date(startDay.getTime() + i * 86400000));
      dailyMap.set(key, { date: key, onlineOrders: 0, onlineRevenue: 0, localSales: 0, localRevenue: 0 });
    }
  }
  const ensureDay = (dateKey) => {
    if (!dateKey) return null;
    if (!dailyMap.has(dateKey)) {
      dailyMap.set(dateKey, { date: dateKey, onlineOrders: 0, onlineRevenue: 0, localSales: 0, localRevenue: 0 });
    }
    return dailyMap.get(dateKey);
  };

  const refundedByOrderNumber = new Map();
  for (const ret of matchedRefundedReturns) {
    if (!ret?.orderNumber) continue;
    refundedByOrderNumber.set(
      ret.orderNumber,
      roundMoney((refundedByOrderNumber.get(ret.orderNumber) || 0) + (Number(ret.refundedAmount || ret.totalRefundAmount) || 0))
    );
  }

  let totalPlacedOrderValue = 0;
  let placedRevenue = 0;
  let acceptedRevenue = 0;
  let acceptedOrderCount = 0;
  let paidRevenue = 0;
  let verifiedPaidOrderCount = 0;
  let deliveredRevenue = 0;
  let deliveredOrderCount = 0;
  let cancelledAndFailedCount = 0;
  let cancelledAndFailedValue = 0;
  let uncollectedDeliveredRevenue = 0;
  let outstandingCodCount = 0;
  let outstandingCodAmount = 0;
  let unverifiedBankTransferCount = 0;
  let unverifiedBankTransferAmount = 0;
  let refundsRequiredAmount = 0;
  let refundsRequiredCount = 0;
  let directPlacementRefundedAmount = 0;
  let directPlacementRefundedCount = 0;
  let shipmentsMissingPlacedAt = 0;
  let paidOrdersMissingPaidAt = 0;
  let paidOrdersMissingPaidAtAmount = 0;
  let unpaidDeliveredOrders = 0;
  let overdueBankTransferOrders = 0;

  for (const order of uniqueOrders) {
    const statusBucket = (order.status === 'declined' || order.status === 'denied')
      ? 'declined'
      : (byStatus[order.status] !== undefined ? order.status : 'accepted');
    byStatus[statusBucket] += 1;

    totalPlacedOrderValue += order.totalPrice;
    if (order.missingPlacedAt) shipmentsMissingPlacedAt += 1;
    if (order.verificationOverdue) overdueBankTransferOrders += 1;

    const method = order.paymentMethod || 'other';
    onlineByMethod[method] = onlineByMethod[method] || { count: 0, revenue: 0 };
    onlineByMethod[method].count += 1;

    const verifiedCollected = resolveVerifiedCollectedAmount(order);

    // Preserve verified collected funds even if an order was subsequently cancelled or failed delivery.
    if (verifiedCollected > 0) {
      paidRevenue += verifiedCollected;
      verifiedPaidOrderCount += 1;
      if (!order.paidAt) {
        paidOrdersMissingPaidAt += 1;
        paidOrdersMissingPaidAtAmount += verifiedCollected;
      }
      const directRefunded = order.refundStatus === 'issued' ? (Number(order.refundedAmount) || 0) : 0;
      if (directRefunded > 0) {
        directPlacementRefundedAmount += directRefunded;
        directPlacementRefundedCount += 1;
      }
      if (order.refundRequired || CANCELLED_STATUSES.has(order.status)) {
        const returnRefunded = refundedByOrderNumber.get(order.orderNumber) || 0;
        const alreadyRefunded = roundMoney(directRefunded + returnRefunded);
        const remainingRefundRequired = roundMoney(Math.max(0, verifiedCollected - alreadyRefunded));
        if (remainingRefundRequired > 0) {
          refundsRequiredAmount += remainingRefundRequired;
          refundsRequiredCount += 1;
        }
      }
    }

    if (CANCELLED_STATUSES.has(order.status)) {
      cancelledAndFailedCount += 1;
      cancelledAndFailedValue += order.totalPrice;
    } else {
      placedRevenue += order.totalPrice;
      onlineByMethod[method].revenue = roundMoney(onlineByMethod[method].revenue + order.totalPrice);
      if (ACCEPTED_ACTIVE_STATUSES.has(order.status)) {
        acceptedRevenue += order.totalPrice;
        acceptedOrderCount += 1;
      }
      if (order.isDelivered) {
        deliveredRevenue += order.totalPrice;
        deliveredOrderCount += 1;
        if (verifiedCollected <= 0) {
          uncollectedDeliveredRevenue += order.totalPrice;
          unpaidDeliveredOrders += 1;
        }
      }
      if (verifiedCollected <= 0) {
        if (method === 'cod') {
          outstandingCodCount += 1;
          outstandingCodAmount += order.totalPrice;
        } else if (method === 'bank_transfer') {
          unverifiedBankTransferCount += 1;
          unverifiedBankTransferAmount += order.totalPrice;
        }
      }

      const day = ensureDay(colomboDayKey(order.createdAt));
      if (day) {
        day.onlineOrders += 1;
        day.onlineRevenue = roundMoney(day.onlineRevenue + order.totalPrice);
      }
      for (const item of order.orderItems) addProductSale(topProductMap, item);
    }
  }

  let localRevenue = 0;
  let collectedLocalRevenue = 0;
  let activeCollectedLocalRevenue = 0;
  let voidedCollectedLocalAmount = 0;
  let outstandingLocalAmount = 0;
  let activeLocalSalesCount = 0;
  let voidedLocalSalesCount = 0;
  let voidedLocalSalesAmount = 0;
  let localRefundsRequiredAmount = 0;
  let localRefundsRequiredCount = 0;
  let localPlacementRefundedAmount = 0;
  let localPlacementRefundedCount = 0;
  let localSalesMissingCollectedAmount = 0;
  let localSalesMissingCollectedValue = 0;
  let localSalesMissingSaleDate = 0;
  const localByMethod = {};
  const localByPaymentStatus = {
    paid: { count: 0, totalAmount: 0, collectedAmount: 0, outstandingAmount: 0 },
    partial: { count: 0, totalAmount: 0, collectedAmount: 0, outstandingAmount: 0 },
    unpaid: { count: 0, totalAmount: 0, collectedAmount: 0, outstandingAmount: 0 },
  };
  for (const sale of localSales) {
    const amount = Number(sale.totalAmount) || 0;
    const hasExplicitCollected = sale.collectedAmount !== undefined && sale.collectedAmount !== null;
    if (!hasExplicitCollected) {
      localSalesMissingCollectedAmount += 1;
      localSalesMissingCollectedValue += amount;
    }
    if (!sale.saleDate) {
      localSalesMissingSaleDate += 1;
    }
    const collected = hasExplicitCollected ? Math.max(0, Number(sale.collectedAmount) || 0) : amount;
    collectedLocalRevenue += collected;
    const isVoided = sale.status === 'voided';
    if (isVoided) {
      voidedLocalSalesCount += 1;
      voidedLocalSalesAmount += amount;
      voidedCollectedLocalAmount += collected;
      const refunded = sale.refundStatus === 'issued' ? (Number(sale.refundedAmount) || 0) : 0;
      if (refunded > 0) {
        localPlacementRefundedAmount += refunded;
        localPlacementRefundedCount += 1;
      }
      if (sale.refundRequired) {
        const remaining = roundMoney(Math.max(0, collected - refunded));
        if (remaining > 0) {
          localRefundsRequiredAmount += remaining;
          localRefundsRequiredCount += 1;
        }
      }
      continue;
    }

    activeLocalSalesCount += 1;
    localRevenue += amount;
    activeCollectedLocalRevenue += collected;
    const outstanding =
      sale.outstandingAmount !== undefined && sale.outstandingAmount !== null
        ? Math.max(0, Number(sale.outstandingAmount) || 0)
        : Math.max(0, roundMoney(amount - collected));
    outstandingLocalAmount += outstanding;

    let payBucket = 'paid';
    if (sale.paymentStatus && Object.hasOwn(localByPaymentStatus, sale.paymentStatus)) {
      payBucket = sale.paymentStatus;
    } else if (collected <= 0 && amount > 0) {
      payBucket = 'unpaid';
    } else if (collected < amount - 0.009) {
      payBucket = 'partial';
    }
    localByPaymentStatus[payBucket].count += 1;
    localByPaymentStatus[payBucket].totalAmount = roundMoney(localByPaymentStatus[payBucket].totalAmount + amount);
    localByPaymentStatus[payBucket].collectedAmount = roundMoney(localByPaymentStatus[payBucket].collectedAmount + collected);
    localByPaymentStatus[payBucket].outstandingAmount = roundMoney(localByPaymentStatus[payBucket].outstandingAmount + outstanding);

    const method = sale.paymentMethod || 'cash';
    localByMethod[method] = localByMethod[method] || { count: 0, revenue: 0 };
    localByMethod[method].count += 1;
    localByMethod[method].revenue = roundMoney(localByMethod[method].revenue + amount);

    const day = ensureDay(colomboDayKey(sale.saleDate || sale.createdAt));
    if (day) {
      day.localSales += 1;
      day.localRevenue = roundMoney(day.localRevenue + amount);
    }
    for (const item of sale.items || []) addProductSale(topProductMap, item, item.productName);
  }

  let pendingReturns = 0;
  let refundedCount = 0;
  let returnRefundedAmount = 0;
  let returnRefundsRequiredAmount = 0;
  let returnRefundsRequiredCount = 0;
  let refundsMissingRefundedAt = 0;
  let refundsMissingRefundedAtAmount = 0;
  for (const ret of returns) {
    if (['pending', 'approved', 'awaiting_return', 'received', 'inspected', 'refund_required'].includes(ret.status)) {
      pendingReturns += 1;
    }
    const isIssuedReturnRefund = ret.refundStatus === 'issued' || ret.status === 'refunded';
    if (isIssuedReturnRefund) {
      const amount = Number(ret.refundedAmount || ret.totalRefundAmount) || 0;
      refundedCount += 1;
      returnRefundedAmount += amount;
      if (!ret.refundedAt) {
        refundsMissingRefundedAt += 1;
        refundsMissingRefundedAtAmount += amount;
      }
    } else if (
      ret.refundRequired &&
      (Number(ret.eligibleRefundAmount) || 0) > 0 &&
      !refundRequiredOrderNumberSet.has(ret.orderNumber)
    ) {
      returnRefundsRequiredAmount += Number(ret.eligibleRefundAmount) || 0;
      returnRefundsRequiredCount += 1;
    }
  }
  const totalPlacementRefundedAmount = roundMoney(returnRefundedAmount + directPlacementRefundedAmount + localPlacementRefundedAmount);
  const placementCohortNetCollected = roundMoney(paidRevenue + collectedLocalRevenue - totalPlacementRefundedAmount);

  const paidInWindowUnique = deduplicateOnlineOrders(paidOrdersInWindow, paidShipmentsInWindow);
  const verifiedPaidInWindow = paidInWindowUnique.filter((order) => resolveVerifiedCollectedAmount(order) > 0);
  const collectedOnlineInWindow = verifiedPaidInWindow.reduce(
    (sum, order) => sum + resolveVerifiedCollectedAmount(order),
    0
  );

  const directRefundsInWindowUnique = deduplicateOnlineOrders(directRefundOrdersInWindow, directRefundShipmentsInWindow);
  const directRefundInWindowAmount = directRefundsInWindowUnique.reduce(
    (sum, order) => sum + (Number(order.refundedAmount) || 0),
    0
  );
  const localRefundInWindowAmount = refundedLocalSalesInWindow.reduce(
    (sum, sale) => sum + (Number(sale.refundedAmount) || 0),
    0
  );
  const returnRefundInWindowAmount = refundedReturnsInWindow.reduce(
    (sum, ret) => sum + (Number(ret.refundedAmount || ret.totalRefundAmount) || 0),
    0
  );
  const totalRefundedInWindowAmount = roundMoney(returnRefundInWindowAmount + directRefundInWindowAmount + localRefundInWindowAmount);
  const totalRefundedInWindowCount = refundedReturnsInWindow.length + directRefundsInWindowUnique.length + refundedLocalSalesInWindow.length;
  const recordedPeriodNetCollected = roundMoney(collectedOnlineInWindow + collectedLocalRevenue - totalRefundedInWindowAmount);

  const dailySeries = Array.from(dailyMap.values()).sort((a, b) => a.date.localeCompare(b.date));
  const topProducts = Array.from(topProductMap.values())
    .sort((a, b) => b.revenue - a.revenue || b.units - a.units)
    .slice(0, 8);

  const totalRefundsRequiredAmount = roundMoney(
    refundsRequiredAmount + localRefundsRequiredAmount + returnRefundsRequiredAmount
  );
  const totalRefundsRequiredCount =
    refundsRequiredCount + localRefundsRequiredCount + returnRefundsRequiredCount;

  return {
    range,
    startDate,
    endDate,
    timezone: TIMEZONE,
    metricDefinitions: {
      isProfitMetric: false,
      netCollectedDefinition:
        'Verified collected payments minus recorded refunds. Represents net cash collections, not accounting profit (product cost, shipping, and operating expenses are excluded).',
    },
    inventory: inventoryCounts,
    summary: {
      totalProducts: inventoryCounts.totalProducts,
      activeProducts: inventoryCounts.activeProducts,
      inactiveProducts: inventoryCounts.inactiveProducts,
      archivedProducts: inventoryCounts.archivedProducts,
      lowStockProducts: inventoryCounts.lowStockProducts,
      outOfStockProducts: inventoryCounts.outOfStockProducts,
      activeOutOfStockProducts: inventoryCounts.activeOutOfStockProducts,
      activeVariations: inventoryCounts.activeVariations,
      lowStockVariations: inventoryCounts.lowStockVariations,
      outOfStockVariations: inventoryCounts.outOfStockVariations,
      activeVariationsInsufficientStock: inventoryCounts.activeVariationsInsufficientStock,
      totalUsers,
      onlineOrders: uniqueOrders.length,
      localSales: activeLocalSalesCount,
      totalPlacedOrderValue: roundMoney(totalPlacedOrderValue),
      activeOrderValue: roundMoney(placedRevenue),
      placedRevenue: roundMoney(placedRevenue),
      acceptedOrderCount,
      acceptedOrderValue: roundMoney(acceptedRevenue),
      acceptedRevenue: roundMoney(acceptedRevenue),
      paidRevenue: roundMoney(paidRevenue),
      collectedRevenue: roundMoney(paidRevenue),
      verifiedCollectedOnlineRevenue: roundMoney(paidRevenue),
      deliveredOrderCount,
      deliveredOrderValue: roundMoney(deliveredRevenue),
      deliveredRevenue: roundMoney(deliveredRevenue),
      cancelledAndFailedOrderCount: cancelledAndFailedCount,
      cancelledAndFailedOrderValue: roundMoney(cancelledAndFailedValue),
      uncollectedDeliveredRevenue: roundMoney(uncollectedDeliveredRevenue),
      outstandingCodCount,
      outstandingCodAmount: roundMoney(outstandingCodAmount),
      unverifiedBankTransferCount,
      unverifiedBankTransferAmount: roundMoney(unverifiedBankTransferAmount),
      localRevenue: roundMoney(localRevenue),
      collectedLocalRevenue: roundMoney(collectedLocalRevenue),
      outstandingLocalAmount: roundMoney(outstandingLocalAmount),
      totalVerifiedCollectedRevenue: roundMoney(paidRevenue + collectedLocalRevenue),
      refundsRequiredAmount: totalRefundsRequiredAmount,
      outstandingRefundsAmount: totalRefundsRequiredAmount,
      refundsRequiredCount: totalRefundsRequiredCount,
      refundedAmount: totalPlacementRefundedAmount,
      grossRevenue: roundMoney(placedRevenue + localRevenue),
      netCollectedRevenue: placementCohortNetCollected,
      placementCohortNetCollected,
      recordedPeriodNetCollected,
      isProfitMetric: false,
    },
    onlineOrders: {
      total: uniqueOrders.length,
      placedCount: uniqueOrders.length,
      activeCount: uniqueOrders.length - cancelledAndFailedCount,
      acceptedCount: acceptedOrderCount,
      deliveredCount: deliveredOrderCount,
      cancelledCount: byStatus.cancelled + byStatus.declined,
      failedDeliveryCount: byStatus.failed_delivery,
      cancelledAndFailedCount,
      cancelledAndFailedAmount: roundMoney(cancelledAndFailedValue),
      verifiedPaidCount: verifiedPaidOrderCount,
      verifiedCollectedAmount: roundMoney(paidRevenue),
      outstandingCodCount,
      outstandingCodAmount: roundMoney(outstandingCodAmount),
      deliveredUnpaidCodCount: unpaidDeliveredOrders,
      deliveredUnpaidCodAmount: roundMoney(uncollectedDeliveredRevenue),
      unverifiedBankTransferCount,
      unverifiedBankTransferAmount: roundMoney(unverifiedBankTransferAmount),
      overdueBankTransferCount: overdueBankTransferOrders,
      refundsRequiredCount,
      refundsRequiredAmount: roundMoney(refundsRequiredAmount),
      refundedCount: directPlacementRefundedCount,
      refundedAmount: roundMoney(directPlacementRefundedAmount),
      byStatus,
      byPaymentMethod: onlineByMethod,
    },
    localSales: {
      total: activeLocalSalesCount,
      voidedCount: voidedLocalSalesCount,
      voidedAmount: roundMoney(voidedLocalSalesAmount),
      voidedCollectedAmount: roundMoney(voidedCollectedLocalAmount),
      activeCollectedRevenue: roundMoney(activeCollectedLocalRevenue),
      collectedRevenue: roundMoney(collectedLocalRevenue),
      outstandingAmount: roundMoney(outstandingLocalAmount),
      refundsRequiredAmount: roundMoney(localRefundsRequiredAmount),
      refundsRequiredCount: localRefundsRequiredCount,
      refundedAmount: roundMoney(localPlacementRefundedAmount),
      refundedCount: localPlacementRefundedCount,
      revenue: roundMoney(localRevenue),
      byPaymentStatus: localByPaymentStatus,
      byPaymentMethod: localByMethod,
    },
    returns: {
      total: returns.length,
      pending: pendingReturns,
      refundsRequiredAmount: roundMoney(returnRefundsRequiredAmount),
      refundsRequiredCount: returnRefundsRequiredCount,
      returnRefundedCount: refundedCount,
      returnRefundedAmount: roundMoney(returnRefundedAmount),
      refundedCount: refundedCount + directPlacementRefundedCount + localPlacementRefundedCount,
      refundedAmount: totalPlacementRefundedAmount,
    },
    placementCohortSummary: {
      onlineCollectedRevenue: roundMoney(paidRevenue),
      localCollectedRevenue: roundMoney(collectedLocalRevenue),
      totalVerifiedCollected: roundMoney(paidRevenue + collectedLocalRevenue),
      recordedRefundsForCohort: totalPlacementRefundedAmount,
      outstandingRefundObligations: totalRefundsRequiredAmount,
      netCollectedRevenue: placementCohortNetCollected,
      isProfitMetric: false,
    },
    paymentDateSummary: {
      collectedOrderCount: verifiedPaidInWindow.length,
      collectedOnlineRevenue: roundMoney(collectedOnlineInWindow),
      localSalesRevenue: roundMoney(collectedLocalRevenue),
      recordedRefundsInWindow: totalRefundedInWindowAmount,
      recordedPeriodNetCollected,
      totalCollectedInWindow: roundMoney(collectedOnlineInWindow + collectedLocalRevenue),
      missingPaidAtOnlineCount: paidOrdersMissingPaidAt,
      missingPaidAtOnlineAmount: roundMoney(paidOrdersMissingPaidAtAmount),
      isProfitMetric: false,
    },
    cashMovementSummary: {
      collectedOnlineCount: verifiedPaidInWindow.length,
      collectedOnlineAmount: roundMoney(collectedOnlineInWindow),
      collectedLocalAmount: roundMoney(collectedLocalRevenue),
      totalCashCollectedInWindow: roundMoney(collectedOnlineInWindow + collectedLocalRevenue),
      refundsIssuedInWindowCount: totalRefundedInWindowCount,
      refundsIssuedInWindowAmount: totalRefundedInWindowAmount,
      netCashCollectedInWindow: recordedPeriodNetCollected,
      isProfitMetric: false,
    },
    refundDateSummary: {
      refundedCount: totalRefundedInWindowCount,
      refundedAmount: totalRefundedInWindowAmount,
      directRefundCount: directRefundsInWindowUnique.length,
      directRefundAmount: roundMoney(directRefundInWindowAmount),
      localRefundCount: refundedLocalSalesInWindow.length,
      localRefundAmount: roundMoney(localRefundInWindowAmount),
      returnRefundCount: refundedReturnsInWindow.length,
      returnRefundAmount: roundMoney(returnRefundInWindowAmount),
      refundsMissingRefundedAt,
      refundsMissingRefundedAtAmount: roundMoney(refundsMissingRefundedAtAmount),
    },
    historicalReconciliation: {
      shipmentsMissingPlacedAt,
      paidOrdersMissingPaidAt,
      paidOrdersMissingPaidAtAmount: roundMoney(paidOrdersMissingPaidAtAmount),
      refundsMissingRefundedAt,
      refundsMissingRefundedAtAmount: roundMoney(refundsMissingRefundedAtAmount),
      unpaidDeliveredOrders,
      unpaidDeliveredAmount: roundMoney(uncollectedDeliveredRevenue),
      overdueBankTransferOrders,
      localSalesMissingCollectedAmount,
      localSalesMissingCollectedValue: roundMoney(localSalesMissingCollectedValue),
      localSalesMissingSaleDate,
    },
    dailySeries,
    topProducts,
  };
}

function readGa4Credentials() {
  const propertyId = String(process.env.GA4_PROPERTY_ID || '493465239').trim();
  if (!/^\d+$/.test(propertyId)) return null;

  if (process.env.GA4_SERVICE_ACCOUNT_JSON) {
    try {
      const parsed = JSON.parse(process.env.GA4_SERVICE_ACCOUNT_JSON);
      if (parsed?.client_email && parsed?.private_key) {
        return { propertyId, clientEmail: parsed.client_email, privateKey: parsed.private_key };
      }
    } catch {
      return { propertyId, invalidConfig: true };
    }
  }
  if (process.env.GA4_CLIENT_EMAIL && process.env.GA4_PRIVATE_KEY) {
    return {
      propertyId,
      clientEmail: process.env.GA4_CLIENT_EMAIL.trim(),
      privateKey: process.env.GA4_PRIVATE_KEY.replace(/\\n/g, '\n'),
    };
  }
  return { propertyId, unconfigured: true };
}

export async function getGa4Analytics(rangeInput = '30d', deps = {}) {
  const { range, startDate, endDate } = parseRange(rangeInput, deps.now || new Date());
  const creds = deps.credentials || readGa4Credentials();
  const propertyId = creds?.propertyId || '493465239';

  if (!creds || creds.unconfigured) {
    return {
      configured: false,
      propertyId,
      message: 'Set GA4_SERVICE_ACCOUNT_JSON on the backend to load live GA4 traffic and conversion funnel metrics.',
    };
  }
  if (creds.invalidConfig) {
    return { configured: false, propertyId, error: 'GA4_SERVICE_ACCOUNT_JSON is not valid JSON.' };
  }

  const cacheKey = `${propertyId}:${range}:${endDate}`;
  const now = Date.now();
  const cached = !deps.skipCache && ga4Cache.get(cacheKey);
  if (cached && now - cached.at < GA4_CACHE_TTL_MS) {
    return cached.data;
  }

  const dateRanges = [{ startDate, endDate }];

  try {
    const accessToken = deps.getAccessToken
      ? await deps.getAccessToken(creds)
      : (await new JWT({ email: creds.clientEmail, key: creds.privateKey, scopes: [GA4_SCOPE] }).getAccessToken()).token;

    const fetchFn = deps.fetchImpl || fetch;
    const response = await fetchFn(`https://analyticsdata.googleapis.com/v1beta/properties/${propertyId}:batchRunReports`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      signal: AbortSignal.timeout(8000),
      body: JSON.stringify({
        requests: [
          {
            dateRanges,
            metrics: [
              { name: 'activeUsers' },
              { name: 'sessions' },
              { name: 'screenPageViews' },
              { name: 'ecommercePurchases' },
              { name: 'purchaseRevenue' },
            ],
          },
          {
            dateRanges,
            dimensions: [{ name: 'eventName' }],
            metrics: [{ name: 'eventCount' }],
            dimensionFilter: {
              filter: {
                fieldName: 'eventName',
                inListFilter: { values: ['view_item', 'add_to_cart', 'begin_checkout', 'purchase'] },
              },
            },
          },
          {
            dateRanges,
            dimensions: [{ name: 'pagePath' }],
            metrics: [{ name: 'screenPageViews' }, { name: 'activeUsers' }],
            orderBys: [{ metric: { metricName: 'screenPageViews' }, desc: true }],
            limit: 8,
          },
          {
            dateRanges,
            dimensions: [{ name: 'sessionSource' }, { name: 'sessionMedium' }],
            metrics: [{ name: 'sessions' }, { name: 'activeUsers' }],
            orderBys: [{ metric: { metricName: 'sessions' }, desc: true }],
            limit: 6,
          },
          {
            dateRanges,
            dimensions: [{ name: 'searchTerm' }],
            metrics: [{ name: 'eventCount' }],
            orderBys: [{ metric: { metricName: 'eventCount' }, desc: true }],
            limit: 8,
          },
        ],
      }),
    });

    if (!response.ok) {
      return { configured: true, propertyId, error: `GA4 Data API returned HTTP ${response.status}.` };
    }

    const payload = await response.json();
    const [overviewRep, funnelRep, pagesRep, channelsRep, searchRep] = payload.reports || [];
    const overviewRow = overviewRep?.rows?.[0]?.metricValues || [];
    const funnelCounts = { view_item: 0, add_to_cart: 0, begin_checkout: 0, purchase: 0 };
    for (const row of funnelRep?.rows || []) {
      const name = row.dimensionValues?.[0]?.value;
      if (Object.hasOwn(funnelCounts, name)) {
        funnelCounts[name] = Number(row.metricValues?.[0]?.value) || 0;
      }
    }

    const data = {
      configured: true,
      propertyId,
      overview: {
        activeUsers: Number(overviewRow[0]?.value) || 0,
        sessions: Number(overviewRow[1]?.value) || 0,
        pageViews: Number(overviewRow[2]?.value) || 0,
        purchases: Number(overviewRow[3]?.value) || 0,
        purchaseRevenue: roundMoney(overviewRow[4]?.value),
      },
      funnel: funnelCounts,
      topPages: (pagesRep?.rows || []).map((row) => ({
        path: row.dimensionValues?.[0]?.value || '/',
        views: Number(row.metricValues?.[0]?.value) || 0,
        users: Number(row.metricValues?.[1]?.value) || 0,
      })),
      topChannels: (channelsRep?.rows || []).map((row) => ({
        source: row.dimensionValues?.[0]?.value || '(direct)',
        medium: row.dimensionValues?.[1]?.value || '(none)',
        sessions: Number(row.metricValues?.[0]?.value) || 0,
        users: Number(row.metricValues?.[1]?.value) || 0,
      })),
      topSearches: (searchRep?.rows || [])
        .map((row) => ({
          term: row.dimensionValues?.[0]?.value || '',
          count: Number(row.metricValues?.[0]?.value) || 0,
        }))
        .filter((item) => item.term && item.term !== '(not set)'),
    };

    if (!deps.skipCache) ga4Cache.set(cacheKey, { at: now, data });
    return data;
  } catch {
    return { configured: true, propertyId, error: 'Unable to fetch GA4 data right now.' };
  }
}

export async function getAdminAnalyticsOverview(range = '30d', deps = {}) {
  const now = deps.now || new Date();
  const [store, ga4] = await Promise.all([
    getStoreAnalytics(range, now),
    getGa4Analytics(range, { ...deps, now }),
  ]);
  return { ...store, ga4 };
}

async function postGa4(url, accessToken, fetchFn, body) {
  const response = await fetchFn(url, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    signal: AbortSignal.timeout(8000),
    body: JSON.stringify(body),
  });
  if (!response.ok) {
    throw Object.assign(new Error(`GA4 Data API returned HTTP ${response.status}.`), { statusCode: response.status });
  }
  return response.json();
}

const runGa4Realtime = (propertyId, accessToken, fetchFn, body) =>
  postGa4(`https://analyticsdata.googleapis.com/v1beta/properties/${propertyId}:runRealtimeReport`, accessToken, fetchFn, body);

const runGa4Batch = (propertyId, accessToken, fetchFn, requests) =>
  postGa4(`https://analyticsdata.googleapis.com/v1beta/properties/${propertyId}:batchRunReports`, accessToken, fetchFn, { requests });

const formatGaDate = (raw = '') =>
  /^\d{8}$/.test(raw) ? `${raw.slice(0, 4)}-${raw.slice(4, 6)}-${raw.slice(6, 8)}` : raw;

function parseRealtimeDashboard(results) {
  const succeeded = results.filter((item) => item.status === 'fulfilled');
  if (!succeeded.length) {
    return {
      activeUsers30m: 0,
      activeUsers5m: 0,
      pageViews30m: 0,
      eventCount30m: 0,
      perMinute: Array.from({ length: 30 }, (_, idx) => {
        const minutesAgo = 29 - idx;
        return { minutesAgo, label: `-${minutesAgo + 1}m`, activeUsers: 0 };
      }),
      pages: [],
      events: [],
      countries: [],
      devices: [],
      audiences: [],
      error: results[0]?.reason?.message || 'Unable to load realtime GA4 data right now.',
    };
  }

  const [totalsRes, minuteRes, pagesRes, eventsRes, countriesRes, devicesRes, audiencesRes] = results;
  let activeUsers30m = 0;
  let activeUsers5m = 0;
  let pageViews30m = 0;
  let eventCount30m = 0;

  if (totalsRes?.status === 'fulfilled') {
    for (const row of totalsRes.value?.rows || []) {
      const rangeName = row.dimensionValues?.[0]?.value || 'last30';
      const users = Number(row.metricValues?.[0]?.value) || 0;
      const views = Number(row.metricValues?.[1]?.value) || 0;
      const events = Number(row.metricValues?.[2]?.value) || 0;
      if (rangeName === 'last5' || rangeName === 'date_range_1') {
        activeUsers5m = users;
      } else {
        activeUsers30m = users;
        pageViews30m = views;
        eventCount30m = events;
      }
    }
  }

  const minuteMap = new Map();
  if (minuteRes?.status === 'fulfilled') {
    for (const row of minuteRes.value?.rows || []) {
      const minute = Number(row.dimensionValues?.[0]?.value);
      if (Number.isInteger(minute) && minute >= 0 && minute < 30) {
        minuteMap.set(minute, Number(row.metricValues?.[0]?.value) || 0);
      }
    }
  }
  const perMinute = Array.from({ length: 30 }, (_, idx) => {
    const minutesAgo = 29 - idx;
    return {
      minutesAgo,
      label: `-${minutesAgo + 1}m`,
      activeUsers: minuteMap.get(minutesAgo) || 0,
    };
  });

  const mapRows = (res, mapper) =>
    res?.status === 'fulfilled' ? (res.value?.rows || []).map(mapper) : [];

  return {
    activeUsers30m,
    activeUsers5m,
    pageViews30m,
    eventCount30m,
    perMinute,
    pages: mapRows(pagesRes, (row) => ({
      title: row.dimensionValues?.[0]?.value || '(not set)',
      views: Number(row.metricValues?.[0]?.value) || 0,
      users: Number(row.metricValues?.[1]?.value) || 0,
    })),
    events: mapRows(eventsRes, (row) => ({
      name: row.dimensionValues?.[0]?.value || '(not set)',
      count: Number(row.metricValues?.[0]?.value) || 0,
      users: Number(row.metricValues?.[1]?.value) || 0,
    })),
    countries: mapRows(countriesRes, (row) => ({
      country: row.dimensionValues?.[0]?.value || '(not set)',
      users: Number(row.metricValues?.[0]?.value) || 0,
      views: Number(row.metricValues?.[1]?.value) || 0,
    })),
    devices: mapRows(devicesRes, (row) => ({
      device: row.dimensionValues?.[0]?.value || '(not set)',
      users: Number(row.metricValues?.[0]?.value) || 0,
    })),
    audiences: mapRows(audiencesRes, (row) => ({
      audience: row.dimensionValues?.[0]?.value || 'All Users',
      users: Number(row.metricValues?.[0]?.value) || 0,
    })),
    error: null,
  };
}

function parseFullReports(batchResults) {
  const [batchOne, batchTwo] = batchResults;
  if (batchOne.status !== 'fulfilled' && batchTwo.status !== 'fulfilled') {
    return {
      overview: {
        activeUsers: 0,
        newUsers: 0,
        sessions: 0,
        engagedSessions: 0,
        engagementRate: 0,
        averageSessionDuration: 0,
        pageViews: 0,
        eventCount: 0,
        purchases: 0,
        purchaseRevenue: 0,
      },
      dailySeries: [],
      events: [],
      funnel: { view_item: 0, add_to_cart: 0, begin_checkout: 0, purchase: 0 },
      topPages: [],
      topChannels: [],
      countries: [],
      tech: [],
      topSearches: [],
      products: [],
      error: batchOne.reason?.message || batchTwo.reason?.message || 'Unable to load GA4 reports right now.',
    };
  }

  const [overviewRep, trendRep, eventsRep, pagesRep, channelsRep] =
    batchOne.status === 'fulfilled' ? (batchOne.value?.reports || []) : [];
  const [countriesRep, techRep, searchRep, productsRep] =
    batchTwo.status === 'fulfilled' ? (batchTwo.value?.reports || []) : [];

  const ov = overviewRep?.rows?.[0]?.metricValues || [];
  const events = (eventsRep?.rows || []).map((row) => ({
    name: row.dimensionValues?.[0]?.value || '(not set)',
    count: Number(row.metricValues?.[0]?.value) || 0,
    users: Number(row.metricValues?.[1]?.value) || 0,
  }));

  const funnel = { view_item: 0, add_to_cart: 0, begin_checkout: 0, purchase: 0 };
  for (const ev of events) {
    if (Object.hasOwn(funnel, ev.name)) funnel[ev.name] = ev.count;
  }

  return {
    overview: {
      activeUsers: Number(ov[0]?.value) || 0,
      newUsers: Number(ov[1]?.value) || 0,
      sessions: Number(ov[2]?.value) || 0,
      engagedSessions: Number(ov[3]?.value) || 0,
      engagementRate: Number(ov[4]?.value) || 0,
      averageSessionDuration: Number(ov[5]?.value) || 0,
      pageViews: Number(ov[6]?.value) || 0,
      eventCount: Number(ov[7]?.value) || 0,
      purchases: Number(ov[8]?.value) || 0,
      purchaseRevenue: roundMoney(ov[9]?.value),
    },
    dailySeries: (trendRep?.rows || []).map((row) => ({
      date: formatGaDate(row.dimensionValues?.[0]?.value || ''),
      activeUsers: Number(row.metricValues?.[0]?.value) || 0,
      sessions: Number(row.metricValues?.[1]?.value) || 0,
      pageViews: Number(row.metricValues?.[2]?.value) || 0,
      eventCount: Number(row.metricValues?.[3]?.value) || 0,
    })),
    events,
    funnel,
    topPages: (pagesRep?.rows || []).map((row) => ({
      path: row.dimensionValues?.[0]?.value || '/',
      title: row.dimensionValues?.[1]?.value || '(not set)',
      views: Number(row.metricValues?.[0]?.value) || 0,
      users: Number(row.metricValues?.[1]?.value) || 0,
      eventCount: Number(row.metricValues?.[2]?.value) || 0,
    })),
    topChannels: (channelsRep?.rows || []).map((row) => ({
      channelGroup: row.dimensionValues?.[0]?.value || 'Unassigned',
      source: row.dimensionValues?.[1]?.value || '(direct)',
      medium: row.dimensionValues?.[2]?.value || '(none)',
      sessions: Number(row.metricValues?.[0]?.value) || 0,
      users: Number(row.metricValues?.[1]?.value) || 0,
      engagedSessions: Number(row.metricValues?.[2]?.value) || 0,
    })),
    countries: (countriesRep?.rows || []).map((row) => ({
      country: row.dimensionValues?.[0]?.value || '(not set)',
      users: Number(row.metricValues?.[0]?.value) || 0,
      sessions: Number(row.metricValues?.[1]?.value) || 0,
      views: Number(row.metricValues?.[2]?.value) || 0,
    })),
    tech: (techRep?.rows || []).map((row) => ({
      device: row.dimensionValues?.[0]?.value || '(not set)',
      browser: row.dimensionValues?.[1]?.value || '(not set)',
      users: Number(row.metricValues?.[0]?.value) || 0,
      sessions: Number(row.metricValues?.[1]?.value) || 0,
    })),
    topSearches: (searchRep?.rows || [])
      .map((row) => ({
        term: row.dimensionValues?.[0]?.value || '',
        count: Number(row.metricValues?.[0]?.value) || 0,
      }))
      .filter((item) => item.term && item.term !== '(not set)'),
    products: (productsRep?.rows || [])
      .map((row) => {
        const name = row.dimensionValues?.[0]?.value || '';
        const category = row.dimensionValues?.[1]?.value || '(not set)';
        const viewed = Number(row.metricValues?.[0]?.value) || 0;
        const addedToCart = Number(row.metricValues?.[1]?.value) || 0;
        const checkedOut = Number(row.metricValues?.[2]?.value) || 0;
        const purchased = Number(row.metricValues?.[3]?.value) || 0;
        const revenue = roundMoney(row.metricValues?.[4]?.value);
        return {
          name,
          category: category === '(not set)' ? 'Uncategorized' : category,
          viewed,
          addedToCart,
          checkedOut,
          purchased,
          revenue,
          cartRate: viewed > 0 ? Math.round((addedToCart / viewed) * 1000) / 10 : 0,
          purchaseRate: viewed > 0 ? Math.round((purchased / viewed) * 1000) / 10 : 0,
        };
      })
      .filter((item) => item.name && item.name !== '(not set)'),
    error: null,
  };
}

export async function getGa4FullDashboard(rangeInput = '30d', deps = {}) {
  const nowDate = deps.now || new Date();
  const { range, startDate, endDate } = parseRange(rangeInput, nowDate);
  const creds = deps.credentials || readGa4Credentials();
  const propertyId = creds?.propertyId || '493465239';

  if (!creds || creds.unconfigured) {
    return {
      configured: false,
      propertyId,
      range,
      startDate,
      endDate,
      timezone: TIMEZONE,
      message: 'Set GA4_SERVICE_ACCOUNT_JSON on the backend to load live GA4 traffic and conversion funnel metrics.',
    };
  }
  if (creds.invalidConfig) {
    return { configured: false, propertyId, range, startDate, endDate, timezone: TIMEZONE, error: 'GA4_SERVICE_ACCOUNT_JSON is not valid JSON.' };
  }

  const nowMs = Date.now();
  const rtCacheKey = propertyId;
  const fullCacheKey = `${propertyId}:${range}:${endDate}`;
  const cachedRealtime = !deps.skipCache && ga4RealtimeCache.get(rtCacheKey);
  const cachedReports = !deps.skipCache && ga4FullCache.get(fullCacheKey);
  const hasRealtime = Boolean(cachedRealtime && nowMs - cachedRealtime.at < GA4_REALTIME_CACHE_TTL_MS);
  const hasReports = Boolean(cachedReports && nowMs - cachedReports.at < GA4_CACHE_TTL_MS);

  if (hasRealtime && hasReports) {
    return {
      configured: true,
      propertyId,
      range,
      startDate,
      endDate,
      timezone: TIMEZONE,
      updatedAt: new Date(cachedRealtime.at).toISOString(),
      realtime: cachedRealtime.data,
      reports: cachedReports.data,
    };
  }

  try {
    const accessToken = deps.getAccessToken
      ? await deps.getAccessToken(creds)
      : (await new JWT({ email: creds.clientEmail, key: creds.privateKey, scopes: [GA4_SCOPE] }).getAccessToken()).token;

    const fetchFn = deps.fetchImpl || fetch;
    const dateRanges = [{ startDate, endDate }];

    const realtimePromise = hasRealtime
      ? Promise.resolve(null)
      : Promise.allSettled([
          runGa4Realtime(propertyId, accessToken, fetchFn, {
            metrics: [{ name: 'activeUsers' }, { name: 'screenPageViews' }, { name: 'eventCount' }],
            minuteRanges: [
              { name: 'last30', startMinutesAgo: 29, endMinutesAgo: 0 },
              { name: 'last5', startMinutesAgo: 4, endMinutesAgo: 0 },
            ],
          }),
          runGa4Realtime(propertyId, accessToken, fetchFn, {
            dimensions: [{ name: 'minutesAgo' }],
            metrics: [{ name: 'activeUsers' }],
          }),
          runGa4Realtime(propertyId, accessToken, fetchFn, {
            dimensions: [{ name: 'unifiedScreenName' }],
            metrics: [{ name: 'screenPageViews' }, { name: 'activeUsers' }],
            orderBys: [{ metric: { metricName: 'screenPageViews' }, desc: true }],
            limit: 10,
          }),
          runGa4Realtime(propertyId, accessToken, fetchFn, {
            dimensions: [{ name: 'eventName' }],
            metrics: [{ name: 'eventCount' }, { name: 'activeUsers' }],
            orderBys: [{ metric: { metricName: 'eventCount' }, desc: true }],
            limit: 15,
          }),
          runGa4Realtime(propertyId, accessToken, fetchFn, {
            dimensions: [{ name: 'country' }],
            metrics: [{ name: 'activeUsers' }, { name: 'screenPageViews' }],
            orderBys: [{ metric: { metricName: 'activeUsers' }, desc: true }],
            limit: 10,
          }),
          runGa4Realtime(propertyId, accessToken, fetchFn, {
            dimensions: [{ name: 'deviceCategory' }],
            metrics: [{ name: 'activeUsers' }],
            orderBys: [{ metric: { metricName: 'activeUsers' }, desc: true }],
            limit: 8,
          }),
          runGa4Realtime(propertyId, accessToken, fetchFn, {
            dimensions: [{ name: 'audienceName' }],
            metrics: [{ name: 'activeUsers' }],
            orderBys: [{ metric: { metricName: 'activeUsers' }, desc: true }],
            limit: 8,
          }),
        ]);

    const reportsPromise = hasReports
      ? Promise.resolve(null)
      : Promise.allSettled([
          runGa4Batch(propertyId, accessToken, fetchFn, [
            {
              dateRanges,
              metrics: [
                { name: 'activeUsers' },
                { name: 'newUsers' },
                { name: 'sessions' },
                { name: 'engagedSessions' },
                { name: 'engagementRate' },
                { name: 'averageSessionDuration' },
                { name: 'screenPageViews' },
                { name: 'eventCount' },
                { name: 'ecommercePurchases' },
                { name: 'purchaseRevenue' },
              ],
            },
            {
              dateRanges,
              dimensions: [{ name: 'date' }],
              metrics: [
                { name: 'activeUsers' },
                { name: 'sessions' },
                { name: 'screenPageViews' },
                { name: 'eventCount' },
              ],
              orderBys: [{ dimension: { dimensionName: 'date' } }],
              limit: 366,
            },
            {
              dateRanges,
              dimensions: [{ name: 'eventName' }],
              metrics: [{ name: 'eventCount' }, { name: 'totalUsers' }],
              orderBys: [{ metric: { metricName: 'eventCount' }, desc: true }],
              limit: 20,
            },
            {
              dateRanges,
              dimensions: [{ name: 'pagePath' }, { name: 'pageTitle' }],
              metrics: [{ name: 'screenPageViews' }, { name: 'activeUsers' }, { name: 'eventCount' }],
              orderBys: [{ metric: { metricName: 'screenPageViews' }, desc: true }],
              limit: 15,
            },
            {
              dateRanges,
              dimensions: [{ name: 'sessionDefaultChannelGroup' }, { name: 'sessionSource' }, { name: 'sessionMedium' }],
              metrics: [{ name: 'sessions' }, { name: 'activeUsers' }, { name: 'engagedSessions' }],
              orderBys: [{ metric: { metricName: 'sessions' }, desc: true }],
              limit: 12,
            },
          ]),
          runGa4Batch(propertyId, accessToken, fetchFn, [
            {
              dateRanges,
              dimensions: [{ name: 'country' }],
              metrics: [{ name: 'activeUsers' }, { name: 'sessions' }, { name: 'screenPageViews' }],
              orderBys: [{ metric: { metricName: 'activeUsers' }, desc: true }],
              limit: 10,
            },
            {
              dateRanges,
              dimensions: [{ name: 'deviceCategory' }, { name: 'browser' }],
              metrics: [{ name: 'activeUsers' }, { name: 'sessions' }],
              orderBys: [{ metric: { metricName: 'activeUsers' }, desc: true }],
              limit: 10,
            },
            {
              dateRanges,
              dimensions: [{ name: 'searchTerm' }],
              metrics: [{ name: 'eventCount' }],
              orderBys: [{ metric: { metricName: 'eventCount' }, desc: true }],
              limit: 12,
            },
            {
              dateRanges,
              dimensions: [{ name: 'itemName' }, { name: 'itemCategory' }],
              metrics: [
                { name: 'itemsViewed' },
                { name: 'itemsAddedToCart' },
                { name: 'itemsCheckedOut' },
                { name: 'itemsPurchased' },
                { name: 'itemRevenue' },
              ],
              orderBys: [{ metric: { metricName: 'itemsViewed' }, desc: true }],
              limit: 25,
            },
          ]),
        ]);

    const [rtResults, batchResults] = await Promise.all([realtimePromise, reportsPromise]);
    const realtime = hasRealtime ? cachedRealtime.data : parseRealtimeDashboard(rtResults);
    const reports = hasReports ? cachedReports.data : parseFullReports(batchResults);

    if (!deps.skipCache) {
      if (!hasRealtime && !realtime.error) ga4RealtimeCache.set(rtCacheKey, { at: nowMs, data: realtime });
      if (!hasReports && !reports.error) ga4FullCache.set(fullCacheKey, { at: nowMs, data: reports });
    }

    return {
      configured: true,
      propertyId,
      range,
      startDate,
      endDate,
      timezone: TIMEZONE,
      updatedAt: new Date(nowMs).toISOString(),
      realtime,
      reports,
    };
  } catch {
    return {
      configured: true,
      propertyId,
      range,
      startDate,
      endDate,
      timezone: TIMEZONE,
      error: 'Unable to fetch GA4 data right now.',
    };
  }
}
