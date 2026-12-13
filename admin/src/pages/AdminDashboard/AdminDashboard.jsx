import React, { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Bar, Line } from 'react-chartjs-2';
import {
  Chart as ChartJS,
  BarElement,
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

ChartJS.register(BarElement, LineElement, CategoryScale, LinearScale, PointElement, Tooltip, Legend, Filler);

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
  const online = analytics?.onlineOrders || {};
  const byStatus = online.byStatus || {};
  const onlineByMethod = online.byPaymentMethod || {};
  const localByMethod = analytics?.localSales?.byPaymentMethod || {};
  const returns = analytics?.returns || {};
  const dailySeries = Array.isArray(analytics?.dailySeries) ? analytics.dailySeries : [];
  const topProducts = Array.isArray(analytics?.topProducts) ? analytics.topProducts : [];
  const ga4 = analytics?.ga4 || null;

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
            <div className="stat-card-title">Placed Order Value</div>
            <div className="stat-card-icon"><FontAwesomeIcon icon={faMoneyBillWave} /></div>
          </div>
          <div className="stat-card-value">{formatLkr(summary.placedRevenue)}</div>
          <div className="stat-card-change">{formatNumber(summary.onlineOrders)} online orders</div>
        </div>

        <div className="stat-card">
          <div className="stat-card-header">
            <div className="stat-card-title">Paid / Collected</div>
            <div className="stat-card-icon"><FontAwesomeIcon icon={faCheckCircle} /></div>
          </div>
          <div className="stat-card-value">{formatLkr(summary.netCollectedRevenue)}</div>
          <div className="stat-card-change positive">Online paid + POS − refunds</div>
        </div>

        <div className="stat-card" onClick={() => navigate('/admin/local-sales')} style={{ cursor: 'pointer' }}>
          <div className="stat-card-header">
            <div className="stat-card-title">Local POS Sales</div>
            <div className="stat-card-icon"><FontAwesomeIcon icon={faStore} /></div>
          </div>
          <div className="stat-card-value">{formatLkr(summary.localRevenue)}</div>
          <div className="stat-card-change">{formatNumber(summary.localSales)} invoices</div>
        </div>

        <div className="stat-card" onClick={() => navigate('/OrderList')} style={{ cursor: 'pointer' }}>
          <div className="stat-card-header">
            <div className="stat-card-title">Pending Orders</div>
            <div className="stat-card-icon"><FontAwesomeIcon icon={faClock} /></div>
          </div>
          <div className="stat-card-value">{formatNumber(byStatus.pending)}</div>
          <div className="stat-card-change">Delivered: {formatNumber(byStatus.delivered)} ({formatLkr(summary.deliveredRevenue)})</div>
        </div>

        <div className="stat-card" onClick={() => navigate('/admin/returns')} style={{ cursor: 'pointer' }}>
          <div className="stat-card-header">
            <div className="stat-card-title">Refunded</div>
            <div className="stat-card-icon"><FontAwesomeIcon icon={faUndo} /></div>
          </div>
          <div className="stat-card-value">{formatLkr(returns.refundedAmount)}</div>
          <div className="stat-card-change">{formatNumber(returns.pending)} pending returns</div>
        </div>
      </div>

      {/* Inventory & Customers Strip */}
      <div className="stats-grid" style={{ marginTop: '1rem' }}>
        <div className="stat-card" onClick={() => navigate('/Products')} style={{ cursor: 'pointer' }}>
          <div className="stat-card-header">
            <div className="stat-card-title">Total Products</div>
            <div className="stat-card-icon"><FontAwesomeIcon icon={faBox} /></div>
          </div>
          <div className="stat-card-value">{formatNumber(summary.totalProducts)}</div>
          <div className="stat-card-change positive">→ View catalog</div>
        </div>

        <div className="stat-card" onClick={() => navigate('/admin/low-stock')} style={{ cursor: 'pointer' }}>
          <div className="stat-card-header">
            <div className="stat-card-title">Low Stock</div>
            <div className="stat-card-icon"><FontAwesomeIcon icon={faExclamationTriangle} /></div>
          </div>
          <div className="stat-card-value">{formatNumber(summary.lowStockProducts)}</div>
          <div className="stat-card-change">Out of stock: {formatNumber(summary.outOfStockProducts)}</div>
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
          <div className="stat-card-change">Declined/Cancelled: {formatNumber(byStatus.declined)}</div>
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

      {/* GA4 Traffic & Conversion Funnel */}
      <div className="admin-card" style={{ marginTop: '1.25rem' }}>
        <div className="admin-card-header">
          <h2 className="admin-card-title">
            <FontAwesomeIcon icon={faGlobe} style={{ marginRight: '0.5rem' }} />
            GA4 Website Traffic & Funnel (Property {ga4?.propertyId || '493465239'})
          </h2>
        </div>
        <div className="admin-card-body">
          {!ga4?.configured ? (
            <p className="page-subtitle">
              {ga4?.message || 'GA4 Data API is not configured yet. Add GA4_SERVICE_ACCOUNT_JSON to the backend environment to load live traffic and funnel metrics.'}
            </p>
          ) : ga4.error ? (
            <p className="page-subtitle" style={{ color: '#991b1b' }}>{ga4.error}</p>
          ) : (
            <>
              <div className="stats-grid" style={{ marginBottom: '1.25rem' }}>
                <div className="stat-card">
                  <div className="stat-card-title">Active Users</div>
                  <div className="stat-card-value">{formatNumber(ga4.overview?.activeUsers)}</div>
                </div>
                <div className="stat-card">
                  <div className="stat-card-title">Sessions</div>
                  <div className="stat-card-value">{formatNumber(ga4.overview?.sessions)}</div>
                </div>
                <div className="stat-card">
                  <div className="stat-card-title">Page Views</div>
                  <div className="stat-card-value">{formatNumber(ga4.overview?.pageViews)}</div>
                </div>
                <div className="stat-card">
                  <div className="stat-card-title">GA4 Purchases</div>
                  <div className="stat-card-value">{formatNumber(ga4.overview?.purchases)}</div>
                  <div className="stat-card-change">{formatLkr(ga4.overview?.purchaseRevenue)}</div>
                </div>
              </div>

              <div style={{ height: '200px', marginBottom: '1.25rem' }}>
                <Bar
                  data={{
                    labels: ['View Item', 'Add to Cart', 'Begin Checkout', 'Purchase'],
                    datasets: [
                      {
                        label: 'Events',
                        data: [
                          ga4.funnel?.view_item || 0,
                          ga4.funnel?.add_to_cart || 0,
                          ga4.funnel?.begin_checkout || 0,
                          ga4.funnel?.purchase || 0,
                        ],
                        backgroundColor: ['#0f172a', '#1e293b', '#334155', '#2563eb'],
                        borderRadius: 6,
                      },
                    ],
                  }}
                  options={{
                    responsive: true,
                    maintainAspectRatio: false,
                    plugins: { legend: { display: false }, tooltip: chartTooltip },
                    scales: { y: { beginAtZero: true } },
                  }}
                />
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: '1rem' }}>
                <div className="admin-table-container">
                  <table className="admin-table">
                    <thead><tr><th>Top Pages</th><th>Views</th></tr></thead>
                    <tbody>
                      {(ga4.topPages || []).map((row) => (
                        <tr key={row.path}><td>{row.path}</td><td>{formatNumber(row.views)}</td></tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <div className="admin-table-container">
                  <table className="admin-table">
                    <thead><tr><th>Source / Medium</th><th>Sessions</th></tr></thead>
                    <tbody>
                      {(ga4.topChannels || []).map((row) => (
                        <tr key={`${row.source}-${row.medium}`}><td>{row.source} / {row.medium}</td><td>{formatNumber(row.sessions)}</td></tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <div className="admin-table-container">
                  <table className="admin-table">
                    <thead><tr><th>Safe Search Terms</th><th>Count</th></tr></thead>
                    <tbody>
                      {(ga4.topSearches || []).length === 0 ? (
                        <tr><td colSpan={2}>No search terms recorded yet</td></tr>
                      ) : (
                        ga4.topSearches.map((row) => (
                          <tr key={row.term}><td>{row.term}</td><td>{formatNumber(row.count)}</td></tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
};

export default AdminDashboard;
