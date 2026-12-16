import { JWT } from 'google-auth-library';
import Order from '../models/Order.js';
import ToBeShipped from '../models/ToBeShipped.js';
import LocalSale from '../models/LocalSale.js';
import ReturnRequest from '../models/ReturnRequest.js';
import Product from '../models/Product.js';
import User from '../models/userModel.js';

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

export const deduplicateOnlineOrders = (orders = [], shipments = []) => {
  const byNumber = new Map();
  for (const order of orders) {
    if (!order?.orderNumber) continue;
    byNumber.set(order.orderNumber, {
      orderNumber: order.orderNumber,
      status: order.status || 'pending',
      paymentMethod: order.paymentMethod || 'other',
      paymentStatus: order.paymentStatus || 'pending',
      isPaid: Boolean(order.isPaid || order.paymentStatus === 'completed'),
      paidAt: order.paidAt || null,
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
    byNumber.set(shipment.orderNumber, {
      orderNumber: shipment.orderNumber,
      status: shipment.status || prev?.status || 'accepted',
      paymentMethod: shipment.paymentMethod || prev?.paymentMethod || 'other',
      paymentStatus: shipment.paymentStatus || prev?.paymentStatus || 'pending',
      isPaid: Boolean(prev?.isPaid || shipment.isPaid || shipment.paymentStatus === 'completed'),
      paidAt: shipment.paidAt || prev?.paidAt || null,
      isDelivered: Boolean(prev?.isDelivered || shipment.status === 'delivered'),
      totalPrice: Number(shipment.totalPrice ?? prev?.totalPrice) || 0,
      orderItems: (shipment.orderItems?.length ? shipment.orderItems : prev?.orderItems) || [],
      placedAt: effectivePlacedAt,
      createdAt: effectivePlacedAt || shipment.createdAt || null,
      missingPlacedAt: Boolean(!prev && !shipment.placedAt),
      refundRequired: Boolean(shipment.refundRequired || prev?.refundRequired),
      refundStatus: shipment.refundStatus || prev?.refundStatus || 'none',
      refundedAmount: Number(shipment.refundedAmount ?? prev?.refundedAmount) || 0,
      refundedAt: shipment.refundedAt || prev?.refundedAt || null,
      verificationOverdue: Boolean(prev?.verificationOverdue),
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
    status: 'refunded',
    $or: [
      { refundedAt: { $gte: since, $lt: until } },
      { refundedAt: { $exists: false }, updatedAt: { $gte: since, $lt: until } },
      { refundedAt: null, updatedAt: { $gte: since, $lt: until } },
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
    returns,
    refundedReturnsInWindow,
    totalProducts,
    lowStockProducts,
    outOfStockProducts,
    totalUsers,
  ] = await Promise.all([
    Order.find(createdFilter)
      .select('orderNumber status paymentMethod paymentStatus isPaid paidAt isDelivered totalPrice orderItems createdAt refundRequired refundStatus refundedAmount refundedAt verificationOverdue')
      .populate('orderItems.product', 'name')
      .lean(),
    ToBeShipped.find(shipmentPlacedFilter)
      .select('orderNumber status paymentMethod paymentStatus isPaid paidAt totalPrice orderItems placedAt createdAt refundRequired refundStatus refundedAmount refundedAt')
      .populate('orderItems.product', 'name')
      .lean(),
    Order.find(paidDateFilter)
      .select('orderNumber status paymentMethod paymentStatus isPaid paidAt totalPrice createdAt')
      .lean(),
    ToBeShipped.find(paidDateFilter)
      .select('orderNumber status paymentMethod paymentStatus isPaid paidAt totalPrice placedAt createdAt')
      .lean(),
    Order.find(directRefundDateFilter)
      .select('orderNumber status paymentMethod paymentStatus isPaid paidAt totalPrice refundStatus refundedAmount refundedAt createdAt')
      .lean(),
    ToBeShipped.find(directRefundDateFilter)
      .select('orderNumber status paymentMethod paymentStatus isPaid paidAt totalPrice refundStatus refundedAmount refundedAt placedAt createdAt')
      .lean(),
    LocalSale.find(saleFilter)
      .select('paymentMethod totalAmount items saleDate createdAt')
      .lean(),
    ReturnRequest.find(createdFilter)
      .select('orderNumber status totalRefundAmount refundedAt createdAt updatedAt')
      .lean(),
    ReturnRequest.find(returnRefundDateFilter)
      .select('orderNumber totalRefundAmount refundedAt updatedAt createdAt')
      .lean(),
    Product.countDocuments(),
    Product.countDocuments({ stock: { $gt: 0, $lt: 5 } }),
    Product.countDocuments({ stock: { $lte: 0 } }),
    User.countDocuments(),
  ]);

  const uniqueOrders = deduplicateOnlineOrders(orders, shipments);
  const refundRequiredOrderNumbers = uniqueOrders
    .filter(o => o.isPaid && (o.refundRequired || CANCELLED_STATUSES.has(o.status)))
    .map(o => o.orderNumber);
  const matchedRefundedReturns = refundRequiredOrderNumbers.length > 0
    ? await ReturnRequest.find({
        status: 'refunded',
        orderNumber: { $in: refundRequiredOrderNumbers },
      }).select('orderNumber totalRefundAmount').lean()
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
      roundMoney((refundedByOrderNumber.get(ret.orderNumber) || 0) + (Number(ret.totalRefundAmount) || 0))
    );
  }

  let totalPlacedOrderValue = 0;
  let placedRevenue = 0;
  let acceptedRevenue = 0;
  let paidRevenue = 0;
  let deliveredRevenue = 0;
  let uncollectedDeliveredRevenue = 0;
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

    // Preserve collected funds even if an order was subsequently cancelled or failed delivery.
    if (order.isPaid) {
      paidRevenue += order.totalPrice;
      if (!order.paidAt) {
        paidOrdersMissingPaidAt += 1;
        paidOrdersMissingPaidAtAmount += order.totalPrice;
      }
      const directRefunded = order.refundStatus === 'issued' ? (Number(order.refundedAmount) || 0) : 0;
      if (directRefunded > 0) {
        directPlacementRefundedAmount += directRefunded;
        directPlacementRefundedCount += 1;
      }
      if (order.refundRequired || CANCELLED_STATUSES.has(order.status)) {
        const returnRefunded = refundedByOrderNumber.get(order.orderNumber) || 0;
        const alreadyRefunded = roundMoney(directRefunded + returnRefunded);
        const remainingRefundRequired = roundMoney(Math.max(0, order.totalPrice - alreadyRefunded));
        if (remainingRefundRequired > 0) {
          refundsRequiredAmount += remainingRefundRequired;
          refundsRequiredCount += 1;
        }
      }
    }

    if (!CANCELLED_STATUSES.has(order.status)) {
      placedRevenue += order.totalPrice;
      onlineByMethod[method].revenue = roundMoney(onlineByMethod[method].revenue + order.totalPrice);
      if (ACCEPTED_ACTIVE_STATUSES.has(order.status)) acceptedRevenue += order.totalPrice;
      if (order.isDelivered) {
        deliveredRevenue += order.totalPrice;
        if (!order.isPaid) {
          uncollectedDeliveredRevenue += order.totalPrice;
          unpaidDeliveredOrders += 1;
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
  const localByMethod = {};
  for (const sale of localSales) {
    const amount = Number(sale.totalAmount) || 0;
    localRevenue += amount;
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
  let refundsMissingRefundedAt = 0;
  let refundsMissingRefundedAtAmount = 0;
  for (const ret of returns) {
    if (ret.status === 'pending') pendingReturns += 1;
    if (ret.status === 'refunded') {
      const amount = Number(ret.totalRefundAmount) || 0;
      refundedCount += 1;
      returnRefundedAmount += amount;
      if (!ret.refundedAt) {
        refundsMissingRefundedAt += 1;
        refundsMissingRefundedAtAmount += amount;
      }
    }
  }
  const totalPlacementRefundedAmount = roundMoney(returnRefundedAmount + directPlacementRefundedAmount);
  const placementCohortNetCollected = roundMoney(paidRevenue + localRevenue - totalPlacementRefundedAmount);

  const paidInWindowUnique = deduplicateOnlineOrders(paidOrdersInWindow, paidShipmentsInWindow);
  const collectedOnlineInWindow = paidInWindowUnique.reduce((sum, order) => sum + order.totalPrice, 0);

  const directRefundsInWindowUnique = deduplicateOnlineOrders(directRefundOrdersInWindow, directRefundShipmentsInWindow);
  const directRefundInWindowAmount = directRefundsInWindowUnique.reduce(
    (sum, order) => sum + (Number(order.refundedAmount) || 0),
    0
  );
  const returnRefundInWindowAmount = refundedReturnsInWindow.reduce(
    (sum, ret) => sum + (Number(ret.totalRefundAmount) || 0),
    0
  );
  const totalRefundedInWindowAmount = roundMoney(returnRefundInWindowAmount + directRefundInWindowAmount);
  const totalRefundedInWindowCount = refundedReturnsInWindow.length + directRefundsInWindowUnique.length;
  const recordedPeriodNetCollected = roundMoney(collectedOnlineInWindow + localRevenue - totalRefundedInWindowAmount);

  const dailySeries = Array.from(dailyMap.values()).sort((a, b) => a.date.localeCompare(b.date));
  const topProducts = Array.from(topProductMap.values())
    .sort((a, b) => b.revenue - a.revenue || b.units - a.units)
    .slice(0, 8);

  return {
    range,
    startDate,
    endDate,
    timezone: TIMEZONE,
    summary: {
      totalProducts,
      lowStockProducts,
      outOfStockProducts,
      totalUsers,
      onlineOrders: uniqueOrders.length,
      localSales: localSales.length,
      totalPlacedOrderValue: roundMoney(totalPlacedOrderValue),
      activeOrderValue: roundMoney(placedRevenue),
      placedRevenue: roundMoney(placedRevenue),
      acceptedOrderValue: roundMoney(acceptedRevenue),
      acceptedRevenue: roundMoney(acceptedRevenue),
      paidRevenue: roundMoney(paidRevenue),
      collectedRevenue: roundMoney(paidRevenue),
      deliveredOrderValue: roundMoney(deliveredRevenue),
      deliveredRevenue: roundMoney(deliveredRevenue),
      uncollectedDeliveredRevenue: roundMoney(uncollectedDeliveredRevenue),
      localRevenue: roundMoney(localRevenue),
      refundsRequiredAmount: roundMoney(refundsRequiredAmount),
      outstandingRefundsAmount: roundMoney(refundsRequiredAmount),
      refundsRequiredCount,
      refundedAmount: totalPlacementRefundedAmount,
      grossRevenue: roundMoney(placedRevenue + localRevenue),
      netCollectedRevenue: placementCohortNetCollected,
      placementCohortNetCollected,
    },
    onlineOrders: {
      total: uniqueOrders.length,
      byStatus,
      byPaymentMethod: onlineByMethod,
    },
    localSales: {
      total: localSales.length,
      revenue: roundMoney(localRevenue),
      byPaymentMethod: localByMethod,
    },
    returns: {
      total: returns.length,
      pending: pendingReturns,
      refundedCount: refundedCount + directPlacementRefundedCount,
      refundedAmount: totalPlacementRefundedAmount,
    },
    paymentDateSummary: {
      collectedOrderCount: paidInWindowUnique.length,
      collectedOnlineRevenue: roundMoney(collectedOnlineInWindow),
      localSalesRevenue: roundMoney(localRevenue),
      recordedRefundsInWindow: totalRefundedInWindowAmount,
      recordedPeriodNetCollected,
      totalCollectedInWindow: roundMoney(collectedOnlineInWindow + localRevenue),
      missingPaidAtOnlineCount: paidOrdersMissingPaidAt,
      missingPaidAtOnlineAmount: roundMoney(paidOrdersMissingPaidAtAmount),
    },
    refundDateSummary: {
      refundedCount: totalRefundedInWindowCount,
      refundedAmount: totalRefundedInWindowAmount,
      directRefundCount: directRefundsInWindowUnique.length,
      directRefundAmount: roundMoney(directRefundInWindowAmount),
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
