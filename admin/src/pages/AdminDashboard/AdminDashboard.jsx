import React, { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Line } from 'react-chartjs-2';
import {
  Chart as ChartJS,
  LineElement,
  CategoryScale,
  LinearScale,
  PointElement,
  Tooltip,
  Legend,
  Filler,
} from 'chart.js';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import {
  faBox,
  faShoppingCart,
  faClock,
  faExclamationTriangle,
  faCheckCircle,
  faChartBar,
  faSync,
  faUsers,
  faMoneyBillWave,
  faUndo,
  faStore,
  faGlobe,
} from '@fortawesome/free-solid-svg-icons';
import api from '../../utils/api';
import './AdminDashboard.css';

ChartJS.register(LineElement, CategoryScale, LinearScale, PointElement, Tooltip, Legend, Filler);

const RANGES = [
  { id: '7d', label: '7D' },
  { id: '30d', label: '30D' },
  { id: '90d', label: '90D' },
  { id: '365d', label: '365D' },
];

const formatLkr = (value) =>
  `LKR ${Math.round(Number(value) || 0).toLocaleString('en-LK')}`;

const formatNumber = (value) => (Number(value) || 0).toLocaleString('en-US');

const chartTooltip = {
  backgroundColor: '#0f172a',
  padding: 10,
  cornerRadius: 8,
};

const AdminDashboard = () => {
  const navigate = useNavigate();
  const [range, setRange] = useState('30d');
  const [analytics, setAnalytics] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const API_BASE_URL = process.env.REACT_APP_API_BASE_URL || '';

  const fetchDashboardData = useCallback(async (selectedRange = range) => {
    setLoading(true);
    setError('');
    try {
      const { data } = await api.get(`${API_BASE_URL}/api/admin/analytics`, {
        params: { range: selectedRange },
      });
      setAnalytics(data && typeof data === 'object' && !Array.isArray(data) ? data : null);
    } catch {
      setError('Unable to load analytics right now.');
    } finally {
      setLoading(false);
    }
  }, [API_BASE_URL, range]);

  useEffect(() => {
    fetchDashboardData(range);
  }, [fetchDashboardData, range]);

  const summary = analytics?.summary || {};
  const inventory = analytics?.inventory || {};
  const online = analytics?.onlineOrders || {};
  const byStatus = online.byStatus || {};
  const onlineByMethod = online.byPaymentMethod || {};
  const localSales = analytics?.localSales || {};
  const localByMethod = localSales.byPaymentMethod || {};
  const localByPaymentStatus = localSales.byPaymentStatus || {};
  const returns = analytics?.returns || {};
  const placementCohortSummary = analytics?.placementCohortSummary || null;
  const cashMovementSummary = analytics?.cashMovementSummary || null;
  const paymentDateSummary = analytics?.paymentDateSummary || null;
  const historicalReconciliation = analytics?.historicalReconciliation || null;
  const metricDefinitions = analytics?.metricDefinitions || {};
  const dailySeries = Array.isArray(analytics?.dailySeries) ? analytics.dailySeries : [];
  const topProducts = Array.isArray(analytics?.topProducts) ? analytics.topProducts : [];
  const ga4 = analytics?.ga4 || null;

  const activeOrderValue = summary.activeOrderValue ?? summary.placedRevenue ?? 0;
  const placementNetCollected =
    placementCohortSummary?.netCollectedRevenue ??
    summary.placementCohortNetCollected ??
    summary.netCollectedRevenue ??
    0;
  const outstandingRefundsAmount = summary.outstandingRefundsAmount ?? summary.refundsRequiredAmount ?? 0;
  const hasReconciliationGaps = historicalReconciliation && (
    (historicalReconciliation.paidOrdersMissingPaidAt || 0) > 0 ||
    (historicalReconciliation.refundsMissingRefundedAt || 0) > 0 ||
    (historicalReconciliation.shipmentsMissingPlacedAt || 0) > 0 ||
    (historicalReconciliation.unpaidDeliveredOrders || 0) > 0 ||
    (historicalReconciliation.overdueBankTransferOrders || 0) > 0 ||
    (historicalReconciliation.localSalesMissingCollectedAmount || 0) > 0 ||
    (historicalReconciliation.localSalesMissingSaleDate || 0) > 0
  );
  const shoppingSteps = [
    { key: 'view_item', label: 'Product views', description: 'A product page was opened' },
    { key: 'add_to_cart', label: 'Added to cart', description: 'An item was added to a cart' },
    { key: 'begin_checkout', label: 'Checkout started', description: 'The checkout process was opened' },
    { key: 'purchase', label: 'Orders placed', description: 'An order was submitted successfully' },
  ].map((step) => ({ ...step, count: Math.max(0, Number(ga4?.funnel?.[step.key]) || 0) }));
  const maxShoppingEvents = Math.max(0, ...shoppingSteps.map((step) => step.count));

  if (loading && !analytics) {
    return (
      <div className="loading-container">
        <div className="loading-spinner"></div>
        <p className="loading-text">Loading Dashboard...</p>
      </div>
    );
  }

  const paymentRows = [
    ...Object.entries(onlineByMethod).map(([method, info]) => ({
      channel: 'Online',
      method,
      count: info?.count || 0,
      revenue: info?.revenue || 0,
    })),
    ...Object.entries(localByMethod).map(([method, info]) => ({
      channel: 'Local POS',
      method,
      count: info?.count || 0,
      revenue: info?.revenue || 0,
    })),
  ];

  return (
    <div>
      <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: '1rem', marginBottom: '1.5rem' }}>
        <div>
          <h1 className="page-title">Dashboard</h1>
          <p className="page-subtitle">Store operations, revenue breakdown, and GA4 traffic overview (Asia/Colombo).</p>
          {analytics?.startDate && analytics?.endDate && (
            <p className="page-subtitle">Sales and traffic: {analytics.startDate} to {analytics.endDate}. Inventory and customer totals show the current state.</p>
          )}
        </div>
        <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'center', flexWrap: 'wrap' }}>
          {RANGES.map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setRange(item.id)}
              className={`btn btn-sm ${range === item.id ? 'btn-primary' : 'btn-secondary'}`}
            >
              {item.label}
            </button>
          ))}
          <button type="button" onClick={() => fetchDashboardData(range)} className="btn btn-sm btn-secondary" disabled={loading}>
            <FontAwesomeIcon icon={faSync} spin={loading} /> Refresh
          </button>
        </div>
      </div>

      {error && (
        <div className="admin-card" style={{ marginBottom: '1rem', borderColor: '#fecaca', background: '#fef2f2' }}>
          <div className="admin-card-body" style={{ color: '#991b1b' }}>{error}</div>
        </div>
      )}

      {/* Primary KPI Grid */}
      <div className="stats-grid">
        <div className="stat-card">
          <div className="stat-card-header">
            <div className="stat-card-title">Active Order Value</div>
            <div className="stat-card-icon"><FontAwesomeIcon icon={faMoneyBillWave} /></div>
          </div>
          <div className="stat-card-value">{formatLkr(activeOrderValue)}</div>
          <div className="stat-card-change">
            {summary.totalPlacedOrderValue !== undefined
              ? `Total placed: ${formatLkr(summary.totalPlacedOrderValue)} (${formatNumber(summary.onlineOrders)} orders)`
              : `${formatNumber(summary.onlineOrders)} online orders`}
          </div>
        </div>

        <div className="stat-card">
          <div className="stat-card-header">
            <div className="stat-card-title">Placement-Cohort Net Collected</div>
            <div className="stat-card-icon"><FontAwesomeIcon icon={faCheckCircle} /></div>
          </div>
          <div className="stat-card-value">{formatLkr(placementNetCollected)}</div>
          <div className="stat-card-change positive">
            Verified collected minus issued refunds (cash collections, not profit)
          </div>
        </div>

        {(cashMovementSummary || paymentDateSummary) && (
          <div className="stat-card">
            <div className="stat-card-header">
              <div className="stat-card-title">Cash-Movement Period Net</div>
              <div className="stat-card-icon"><FontAwesomeIcon icon={faCheckCircle} /></div>
            </div>
            <div className="stat-card-value">
              {formatLkr(cashMovementSummary?.netCashCollectedInWindow ?? paymentDateSummary?.recordedPeriodNetCollected)}
            </div>
            <div className="stat-card-change">
              Collected in period: {formatLkr(cashMovementSummary?.totalCashCollectedInWindow ?? paymentDateSummary?.totalCollectedInWindow)} − refunds {formatLkr(cashMovementSummary?.refundsIssuedInWindowAmount ?? paymentDateSummary?.recordedRefundsInWindow)}
            </div>
          </div>
        )}

        <div className="stat-card" onClick={() => navigate('/admin/local-sales')} style={{ cursor: 'pointer' }}>
          <div className="stat-card-header">
            <div className="stat-card-title">Local POS Sales</div>
            <div className="stat-card-icon"><FontAwesomeIcon icon={faStore} /></div>
          </div>
          <div className="stat-card-value">{formatLkr(summary.localRevenue)}</div>
          <div className="stat-card-change">
            {formatNumber(summary.localSales)} active · Collected {formatLkr(summary.collectedLocalRevenue)} · Voided {formatNumber(localSales.voidedCount || 0)}
          </div>
        </div>

        <div className="stat-card" onClick={() => navigate('/OrderList')} style={{ cursor: 'pointer' }}>
          <div className="stat-card-header">
            <div className="stat-card-title">Pending &amp; Unverified Orders</div>
            <div className="stat-card-icon"><FontAwesomeIcon icon={faClock} /></div>
          </div>
          <div className="stat-card-value">{formatNumber(byStatus.pending)}</div>
          <div className="stat-card-change">
            Unverified Bank Transfer: {formatNumber(online.unverifiedBankTransferCount ?? summary.unverifiedBankTransferCount ?? 0)} ({formatLkr(online.unverifiedBankTransferAmount ?? summary.unverifiedBankTransferAmount ?? 0)})
          </div>
        </div>

        <div className="stat-card" onClick={() => navigate('/admin/delivered?filter=unpaid')} style={{ cursor: 'pointer' }}>
          <div className="stat-card-header">
            <div className="stat-card-title">Outstanding COD</div>
            <div className="stat-card-icon"><FontAwesomeIcon icon={faExclamationTriangle} /></div>
          </div>
          <div className="stat-card-value">{formatLkr(online.outstandingCodAmount ?? summary.outstandingCodAmount ?? summary.uncollectedDeliveredRevenue)}</div>
          <div className="stat-card-change negative">
            Delivered unpaid: {formatNumber(historicalReconciliation?.unpaidDeliveredOrders || 0)} ({formatLkr(summary.uncollectedDeliveredRevenue)})
          </div>
        </div>

        <div className="stat-card" onClick={() => navigate('/admin/fulfillment-exceptions?tab=refunds')} style={{ cursor: 'pointer' }}>
          <div className="stat-card-header">
            <div className="stat-card-title">Outstanding Refunds Required</div>
            <div className="stat-card-icon"><FontAwesomeIcon icon={faUndo} /></div>
          </div>
          <div className="stat-card-value">{formatLkr(outstandingRefundsAmount)}</div>
          <div className="stat-card-change negative">
            {formatNumber(summary.refundsRequiredCount)} not yet issued — requires verified refund
          </div>
        </div>

        <div className="stat-card" onClick={() => navigate('/admin/returns')} style={{ cursor: 'pointer' }}>
          <div className="stat-card-header">
            <div className="stat-card-title">Issued Refunds</div>
            <div className="stat-card-icon"><FontAwesomeIcon icon={faUndo} /></div>
          </div>
          <div className="stat-card-value">{formatLkr(summary.refundedAmount ?? returns.refundedAmount)}</div>
          <div className="stat-card-change">{formatNumber(returns.pending)} pending customer returns</div>
        </div>
      </div>

      {hasReconciliationGaps && (
        <div className="admin-card" style={{ marginTop: '1rem', borderColor: '#fcd34d', background: '#fffbeb' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: '0.75rem' }}>
            <div>
              <h2 className="admin-card-title" style={{ color: '#92400e', marginBottom: '0.35rem' }}>
                Historical &amp; Operational Reconciliation Notices
              </h2>
              <div style={{ fontSize: '0.875rem', color: '#78350f', display: 'flex', flexDirection: 'column', gap: '0.25rem' }}>
                {(historicalReconciliation.paidOrdersMissingPaidAt || 0) > 0 && (
                  <span>
                    • {formatNumber(historicalReconciliation.paidOrdersMissingPaidAt)} paid order(s) missing <code>paidAt</code> timestamp ({formatLkr(historicalReconciliation.paidOrdersMissingPaidAtAmount)} excluded from recorded payment-date totals).
                  </span>
                )}
                {(historicalReconciliation.refundsMissingRefundedAt || 0) > 0 && (
                  <span>
                    • {formatNumber(historicalReconciliation.refundsMissingRefundedAt)} refunded return(s) missing explicit <code>refundedAt</code> ({formatLkr(historicalReconciliation.refundsMissingRefundedAtAmount)} matched via update date).
                  </span>
                )}
                {(historicalReconciliation.unpaidDeliveredOrders || 0) > 0 && (
                  <span>
                    • {formatNumber(historicalReconciliation.unpaidDeliveredOrders)} delivered order(s) remain unpaid ({formatLkr(historicalReconciliation.unpaidDeliveredAmount)}) — confirm only when cash is received.
                  </span>
                )}
                {(historicalReconciliation.overdueBankTransferOrders || 0) > 0 && (
                  <span>
                    • {formatNumber(historicalReconciliation.overdueBankTransferOrders)} overdue Bank Transfer receipt(s) flagged for manual review.
                  </span>
                )}
                {(historicalReconciliation.shipmentsMissingPlacedAt || 0) > 0 && (
                  <span>
                    • {formatNumber(historicalReconciliation.shipmentsMissingPlacedAt)} historical shipment(s) missing original <code>placedAt</code> timestamp.
                  </span>
                )}
                {(historicalReconciliation.localSalesMissingCollectedAmount || 0) > 0 && (
                  <span>
                    • {formatNumber(historicalReconciliation.localSalesMissingCollectedAmount)} legacy POS sale(s) missing explicit <code>collectedAmount</code> ({formatLkr(historicalReconciliation.localSalesMissingCollectedValue)}).
                  </span>
                )}
                {(historicalReconciliation.localSalesMissingSaleDate || 0) > 0 && (
                  <span>
                    • {formatNumber(historicalReconciliation.localSalesMissingSaleDate)} POS sale(s) missing explicit <code>saleDate</code>.
                  </span>
                )}
              </div>
            </div>
            <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
              <button type="button" onClick={() => navigate('/admin/delivered?filter=unpaid')} className="admin-btn">Review Unpaid Delivered</button>
              <button type="button" onClick={() => navigate('/admin/fulfillment-exceptions')} className="admin-btn admin-btn-primary">Open Exceptions Queue</button>
            </div>
          </div>
        </div>
      )}

      {metricDefinitions?.netCollectedDefinition && (
        <div className="admin-card" style={{ marginTop: '1rem', background: '#f8fafc' }}>
          <div style={{ fontSize: '0.82rem', color: '#475569' }}>
            <strong>Cash Basis Note:</strong> {metricDefinitions.netCollectedDefinition}
          </div>
        </div>
      )}

      {/* Local POS Payment Status Breakdown */}
      {(localByPaymentStatus.paid || localByPaymentStatus.partial || localByPaymentStatus.unpaid) && (
        <div className="stats-grid" style={{ marginTop: '1rem' }}>
          <div className="stat-card">
            <div className="stat-card-header">
              <div className="stat-card-title">POS Paid Sales</div>
            </div>
            <div className="stat-card-value">{formatNumber(localByPaymentStatus.paid?.count)}</div>
            <div className="stat-card-change">{formatLkr(localByPaymentStatus.paid?.collectedAmount)} collected</div>
          </div>
          <div className="stat-card">
            <div className="stat-card-header">
              <div className="stat-card-title">POS Partial / Unpaid</div>
            </div>
            <div className="stat-card-value">
              {formatNumber((localByPaymentStatus.partial?.count || 0) + (localByPaymentStatus.unpaid?.count || 0))}
            </div>
            <div className="stat-card-change negative">
              Outstanding POS balance: {formatLkr(summary.outstandingLocalAmount ?? localSales.outstandingAmount ?? 0)}
            </div>
          </div>
        </div>
      )}

      {/* Inventory & Customers Strip */}
      <div className="stats-grid" style={{ marginTop: '1rem' }}>
        <div className="stat-card" onClick={() => navigate('/Products')} style={{ cursor: 'pointer' }}>
          <div className="stat-card-header">
            <div className="stat-card-title">Inventory Catalog</div>
            <div className="stat-card-icon"><FontAwesomeIcon icon={faBox} /></div>
          </div>
          <div className="stat-card-value">{formatNumber(inventory.totalProducts ?? summary.totalProducts)}</div>
          <div className="stat-card-change">
            Active: {formatNumber(inventory.activeProducts ?? summary.activeProducts ?? 0)} · Inactive: {formatNumber(inventory.inactiveProducts ?? summary.inactiveProducts ?? 0)} · Archived: {formatNumber(inventory.archivedProducts ?? summary.archivedProducts ?? 0)}
          </div>
        </div>

        <div className="stat-card" onClick={() => navigate('/admin/low-stock')} style={{ cursor: 'pointer' }}>
          <div className="stat-card-header">
            <div className="stat-card-title">Active Stock Alerts</div>
            <div className="stat-card-icon"><FontAwesomeIcon icon={faExclamationTriangle} /></div>
          </div>
          <div className="stat-card-value">{formatNumber(inventory.lowStockProducts ?? summary.lowStockProducts)}</div>
          <div className="stat-card-change">
            Out of stock: {formatNumber(inventory.activeOutOfStockProducts ?? summary.outOfStockProducts)} · Low/OOS Variations: {formatNumber(inventory.activeVariationsInsufficientStock ?? summary.activeVariationsInsufficientStock ?? 0)}
          </div>
        </div>

        <div className="stat-card" onClick={() => navigate('/admin/users')} style={{ cursor: 'pointer' }}>
          <div className="stat-card-header">
            <div className="stat-card-title">Customers</div>
            <div className="stat-card-icon"><FontAwesomeIcon icon={faUsers} /></div>
          </div>
          <div className="stat-card-value">{formatNumber(summary.totalUsers)}</div>
          <div className="stat-card-change positive">→ View customers</div>
        </div>

        <div className="stat-card">
          <div className="stat-card-header">
            <div className="stat-card-title">Fulfillment Funnel</div>
            <div className="stat-card-icon"><FontAwesomeIcon icon={faShoppingCart} /></div>
          </div>
          <div className="stat-card-value" style={{ fontSize: '1rem', lineHeight: 1.5 }}>
            Pending {formatNumber(byStatus.pending)} · Accepted {formatNumber(byStatus.accepted)} · Shipped {formatNumber(byStatus.shipped)} · Delivered {formatNumber(byStatus.delivered)}
          </div>
          <div className="stat-card-change">
            Declined: {formatNumber(byStatus.declined)} · Cancelled: {formatNumber(byStatus.cancelled)} · Failed Delivery: {formatNumber(byStatus.failed_delivery)}
          </div>
        </div>
      </div>

      {/* Revenue Trend Chart */}
      <div className="admin-card" style={{ marginTop: '1.25rem' }}>
        <div className="admin-card-header">
          <h2 className="admin-card-title">Daily Revenue Trend (LKR)</h2>
        </div>
        <div className="admin-card-body">
          {dailySeries.length === 0 ? (
            <div className="empty-state">
              <div className="empty-state-icon"><FontAwesomeIcon icon={faChartBar} /></div>
              <div className="empty-state-title">No revenue data in this range</div>
            </div>
          ) : (
            <div style={{ height: '240px' }}>
              <Line
                data={{
                  labels: dailySeries.map((d) => d.date.slice(5)),
                  datasets: [
                    {
                      label: 'Online Orders (LKR)',
                      data: dailySeries.map((d) => d.onlineRevenue),
                      borderColor: '#0f172a',
                      backgroundColor: 'rgba(15, 23, 42, 0.08)',
                      borderWidth: 2,
                      fill: true,
                      tension: 0.3,
                    },
                    {
                      label: 'Local POS (LKR)',
                      data: dailySeries.map((d) => d.localRevenue),
                      borderColor: '#2563eb',
                      backgroundColor: 'rgba(37, 99, 235, 0.06)',
                      borderWidth: 2,
                      fill: true,
                      tension: 0.3,
                    },
                  ],
                }}
                options={{
                  responsive: true,
                  maintainAspectRatio: false,
                  plugins: { tooltip: chartTooltip },
                  scales: { y: { beginAtZero: true } },
                }}
              />
            </div>
          )}
        </div>
      </div>

      {/* Payment Methods & Top Products */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(320px, 1fr))', gap: '1.25rem', marginTop: '1.25rem' }}>
        <div className="admin-card">
          <div className="admin-card-header">
            <h2 className="admin-card-title">Payment Methods</h2>
          </div>
          <div className="admin-card-body">
            {paymentRows.length === 0 ? (
              <p className="page-subtitle">No payment activity in this range.</p>
            ) : (
              <div className="admin-table-container">
                <table className="admin-table">
                  <thead>
                    <tr>
                      <th>Channel</th>
                      <th>Method</th>
                      <th>Count</th>
                      <th>Revenue</th>
                    </tr>
                  </thead>
                  <tbody>
                    {paymentRows.map((row) => (
                      <tr key={`${row.channel}-${row.method}`}>
                        <td>{row.channel}</td>
                        <td style={{ textTransform: 'capitalize' }}>{row.method.replace('_', ' ')}</td>
                        <td>{formatNumber(row.count)}</td>
                        <td>{formatLkr(row.revenue)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>

        <div className="admin-card">
          <div className="admin-card-header">
            <h2 className="admin-card-title">Top Selling Products</h2>
          </div>
          <div className="admin-card-body">
            {topProducts.length === 0 ? (
              <p className="page-subtitle">No product sales recorded in this range.</p>
            ) : (
              <div className="admin-table-container">
                <table className="admin-table">
                  <thead>
                    <tr>
                      <th>Product</th>
                      <th>Units</th>
                      <th>Revenue</th>
                    </tr>
                  </thead>
                  <tbody>
                    {topProducts.map((item) => (
                      <tr key={item.productId}>
                        <td>{item.name}</td>
                        <td>{formatNumber(item.units)}</td>
                        <td>{formatLkr(item.revenue)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Consented GA4 activity. Event counts are not unique-person funnel steps. */}
      <section className="admin-card ga4-panel" aria-labelledby="ga4-panel-title">
        <div className="admin-card-header ga4-panel-header">
          <div className="ga4-panel-heading">
            <span className="ga4-panel-icon" aria-hidden="true"><FontAwesomeIcon icon={faGlobe} /></span>
            <div>
              <span className="ga4-eyebrow">Website analytics</span>
              <h2 className="admin-card-title" id="ga4-panel-title">Traffic & shopping activity</h2>
              <p className="ga4-panel-subtitle">Google Analytics 4 · Property {ga4?.propertyId || '493465239'}</p>
            </div>
          </div>
          <div className="ga4-panel-actions">
            {analytics?.startDate && analytics?.endDate && (
              <span className="ga4-date-range">{analytics.startDate} – {analytics.endDate}</span>
            )}
            <button
              type="button"
              className="ga4-open-full-btn"
              onClick={() => navigate('/admin/analytics')}
            >
              Open full Google Analytics
            </button>
          </div>
        </div>
        <div className="admin-card-body">
          {!ga4?.configured ? (
            <p className="ga4-status">
              {ga4?.message || 'GA4 Data API is not configured yet. Add GA4_SERVICE_ACCOUNT_JSON to the backend environment to load live traffic and shopping activity.'}
            </p>
          ) : ga4.error ? (
            <p className="ga4-status ga4-status-error" role="alert">{ga4.error}</p>
          ) : (
            <>
              <div className="ga4-kpis">
                <div className="ga4-kpi">
                  <span className="ga4-kpi-label">Active visitors</span>
                  <strong className="ga4-kpi-value">{formatNumber(ga4.overview?.activeUsers)}</strong>
                  <span className="ga4-kpi-hint">People active during this period</span>
                </div>
                <div className="ga4-kpi">
                  <span className="ga4-kpi-label">Visits</span>
                  <strong className="ga4-kpi-value">{formatNumber(ga4.overview?.sessions)}</strong>
                  <span className="ga4-kpi-hint">Sessions, including repeat visits</span>
                </div>
                <div className="ga4-kpi">
                  <span className="ga4-kpi-label">Pages viewed</span>
                  <strong className="ga4-kpi-value">{formatNumber(ga4.overview?.pageViews)}</strong>
                  <span className="ga4-kpi-hint">Repeat views are included</span>
                </div>
                <div className="ga4-kpi ga4-kpi-orders">
                  <span className="ga4-kpi-label">Orders tracked by GA4</span>
                  <strong className="ga4-kpi-value">{formatNumber(ga4.overview?.purchases)}</strong>
                  <span className="ga4-kpi-hint">{formatLkr(ga4.overview?.purchaseRevenue)} placed order value</span>
                </div>
              </div>

              <div className="ga4-section-card ga4-shopping-card">
                <div className="ga4-section-heading">
                  <div>
                    <h3>Shopping activity</h3>
                    <p>How often each shopping action was recorded in this period</p>
                  </div>
                  <span className="ga4-section-tag">Event counts</span>
                </div>
                <div className="ga4-funnel-steps">
                  {shoppingSteps.map((step, index) => (
                    <div className="ga4-funnel-step" key={step.key}>
                      <span className="ga4-step-number" aria-hidden="true">{String(index + 1).padStart(2, '0')}</span>
                      <div className="ga4-step-main">
                        <div className="ga4-step-labels">
                          <div>
                            <strong>{step.label}</strong>
                            <span>{step.description}</span>
                          </div>
                          <strong className="ga4-step-count">{formatNumber(step.count)}</strong>
                        </div>
                        <div className="ga4-step-track" aria-hidden="true">
                          <div
                            className={`ga4-step-fill ga4-step-fill-${step.key}`}
                            style={{ width: `${maxShoppingEvents ? (step.count / maxShoppingEvents) * 100 : 0}%` }}
                          />
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
                <p className="ga4-funnel-note">These are action counts, not a count of unique people moving through each step. One visitor can perform an action more than once.</p>
              </div>

              <div className="ga4-breakdown-grid">
                <div className="ga4-section-card">
                  <div className="ga4-section-heading">
                    <div><h3>Most viewed pages</h3><p>Pages visitors opened most often</p></div>
                  </div>
                  {(ga4.topPages || []).length === 0 ? (
                    <p className="ga4-empty">No page views recorded in this period.</p>
                  ) : (
                    <div className="ga4-list">
                      {ga4.topPages.map((row) => (
                        <div className="ga4-list-row" key={row.path}>
                          <span className="ga4-list-label" title={row.path}>{row.path}</span>
                          <span className="ga4-list-value">{formatNumber(row.views)} <small>views</small></span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
                <div className="ga4-section-card">
                  <div className="ga4-section-heading">
                    <div><h3>Where visits came from</h3><p>Source and medium reported by GA4</p></div>
                  </div>
                  {(ga4.topChannels || []).length === 0 ? (
                    <p className="ga4-empty">No traffic source data recorded in this period.</p>
                  ) : (
                    <div className="ga4-list">
                      {ga4.topChannels.map((row) => (
                        <div className="ga4-list-row" key={`${row.source}-${row.medium}`}>
                          <span className="ga4-list-label" title={`${row.source} / ${row.medium}`}>
                            {row.source === '(not set)' && row.medium === '(not set)' ? 'Unattributed' : `${row.source} / ${row.medium}`}
                          </span>
                          <span className="ga4-list-value">{formatNumber(row.sessions)} <small>visits</small></span>
                        </div>
                      ))}
                    </div>
                  )}
                  {(ga4.topChannels || []).some((row) => row.source === '(not set)' && row.medium === '(not set)') && (
                    <p className="ga4-card-note">Unattributed means GA4 could not identify the visit source.</p>
                  )}
                </div>
                <div className="ga4-section-card ga4-search-card">
                  <div className="ga4-section-heading">
                    <div><h3>On-site searches</h3><p>Privacy-safe search terms visitors used</p></div>
                  </div>
                  {(ga4.topSearches || []).length === 0 ? (
                    <p className="ga4-empty">No search terms recorded in this period.</p>
                  ) : (
                    <div className="ga4-list ga4-search-list">
                      {ga4.topSearches.map((row) => (
                        <div className="ga4-list-row" key={row.term}>
                          <span className="ga4-list-label" title={row.term}>{row.term}</span>
                          <span className="ga4-list-value">{formatNumber(row.count)} <small>searches</small></span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
              <p className="ga4-privacy-note">GA4 shows consented website activity and may update later. Placed order value is not payment received; use the store figures above for operational totals.</p>
            </>
          )}
        </div>
      </section>
    </div>
  );
};

export default AdminDashboard;
