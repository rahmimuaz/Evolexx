import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Bar, Doughnut, Line } from 'react-chartjs-2';
import {
  Chart as ChartJS,
  ArcElement,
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
  faArrowUpRightFromSquare,
  faBolt,
  faChartLine,
  faGlobe,
  faMobileScreen,
  faSearch,
  faShoppingBag,
  faSync,
  faUsers,
} from '@fortawesome/free-solid-svg-icons';
import api from '../../utils/api';
import './GoogleAnalytics.css';

ChartJS.register(
  ArcElement,
  BarElement,
  LineElement,
  CategoryScale,
  LinearScale,
  PointElement,
  Tooltip,
  Legend,
  Filler,
);

const TABS = [
  { id: 'realtime', label: 'Realtime overview' },
  { id: 'snapshot', label: 'Reports snapshot' },
  { id: 'engagement', label: 'Engagement & Events' },
  { id: 'products', label: 'Products & Ecommerce' },
  { id: 'acquisition', label: 'Acquisition & Tech' },
];

const RANGES = [
  { id: '7d', label: '7D' },
  { id: '30d', label: '30D' },
  { id: '90d', label: '90D' },
  { id: '365d', label: '365D' },
];

const TREND_METRICS = [
  { id: 'activeUsers', label: 'Active users', color: '#1a73e8' },
  { id: 'pageViews', label: 'Views', color: '#0f9d58' },
  { id: 'sessions', label: 'Sessions', color: '#7c3aed' },
  { id: 'eventCount', label: 'Event count', color: '#f59e0b' },
];

const formatNumber = (value) => (Number(value) || 0).toLocaleString('en-US');

const formatLkr = (value) =>
  `LKR ${Math.round(Number(value) || 0).toLocaleString('en-LK')}`;

const formatPercent = (value) => `${((Number(value) || 0) * 100).toFixed(1)}%`;

const formatDuration = (seconds) => {
  const total = Math.max(0, Math.round(Number(seconds) || 0));
  const mins = Math.floor(total / 60);
  const secs = total % 60;
  return `${mins}m ${String(secs).padStart(2, '0')}s`;
};

const formatChannelLabel = (source, medium) => {
  if (source === '(not set)' && medium === '(not set)') return 'Unattributed';
  if (source === '(direct)' && medium === '(none)') return 'Direct';
  return `${source || '(direct)'} / ${medium || '(none)'}`;
};

const chartTooltip = {
  backgroundColor: '#0f172a',
  padding: 10,
  cornerRadius: 8,
};

function BreakdownCard({ title, columnLeft, columnRight, items, getLabel, getValue, emptyText }) {
  const top = items[0];
  const total = items.reduce((sum, item) => sum + getValue(item), 0);
  const max = Math.max(1, ...items.map(getValue));

  return (
    <article className="ga-card ga-breakdown-card">
      <div className="ga-card-head">
        <h3>{title}</h3>
      </div>

      {top ? (
        <div className="ga-highlight-row">
          <div>
            <span className="ga-highlight-badge">No. 1 {getLabel(top)}</span>
            <strong className="ga-highlight-val">{formatNumber(getValue(top))}</strong>
            <span className="ga-highlight-share">
              {total > 0 ? `${Math.round((getValue(top) / total) * 100)}%` : '0%'}
            </span>
          </div>
        </div>
      ) : null}

      {items.length === 0 ? (
        <p className="ga-empty">{emptyText}</p>
      ) : (
        <div className="ga-mini-table">
          <div className="ga-mini-header">
            <span>{columnLeft}</span>
            <span>{columnRight}</span>
          </div>
          {items.map((item, idx) => {
            const val = getValue(item);
            const pct = Math.max(4, Math.round((val / max) * 100));
            return (
              <div className="ga-mini-row" key={`${getLabel(item)}-${idx}`}>
                <div className="ga-mini-main">
                  <div className="ga-mini-text">
                    <span className="ga-mini-label">{getLabel(item)}</span>
                    <span className="ga-mini-value">{formatNumber(val)}</span>
                  </div>
                  <div className="ga-mini-track" aria-hidden="true">
                    <span className="ga-mini-fill" style={{ width: `${pct}%` }} />
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </article>
  );
}

const GoogleAnalytics = () => {
  const [activeTab, setActiveTab] = useState('realtime');
  const [range, setRange] = useState('30d');
  const [trendMetric, setTrendMetric] = useState('activeUsers');
  const [productQuery, setProductQuery] = useState('');
  const [productSort, setProductSort] = useState('viewed');
  const [autoRefresh, setAutoRefresh] = useState(true);
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const API_BASE_URL = process.env.REACT_APP_API_BASE_URL || '';

  const fetchGa4Dashboard = useCallback(
    async (selectedRange = range, forceRefresh = false) => {
      setLoading(true);
      setError('');
      try {
        const { data: payload } = await api.get(`${API_BASE_URL}/api/admin/analytics/ga4`, {
          params: forceRefresh ? { range: selectedRange, refresh: '1' } : { range: selectedRange },
        });
        setData(payload && typeof payload === 'object' && !Array.isArray(payload) ? payload : null);
      } catch {
        setError('Unable to load Google Analytics data right now.');
      } finally {
        setLoading(false);
      }
    },
    [API_BASE_URL, range],
  );

  useEffect(() => {
    fetchGa4Dashboard(range, false);
  }, [fetchGa4Dashboard, range]);

  useEffect(() => {
    if (!autoRefresh || activeTab !== 'realtime') return undefined;
    const timer = setInterval(() => {
      fetchGa4Dashboard(range, true);
    }, 30000);
    return () => clearInterval(timer);
  }, [autoRefresh, activeTab, fetchGa4Dashboard, range]);

  const propertyId = data?.propertyId || '493465239';
  const realtime = data?.realtime || {};
  const reports = data?.reports || {};
  const overview = reports.overview || {};
  const perMinute = Array.isArray(realtime.perMinute) ? realtime.perMinute : [];
  const dailySeries = Array.isArray(reports.dailySeries) ? reports.dailySeries : [];
  const eventsList = Array.isArray(reports.events) ? reports.events : [];
  const topPages = Array.isArray(reports.topPages) ? reports.topPages : [];
  const topChannels = Array.isArray(reports.topChannels) ? reports.topChannels : [];
  const countries = Array.isArray(reports.countries) ? reports.countries : [];
  const tech = Array.isArray(reports.tech) ? reports.tech : [];
  const topSearches = Array.isArray(reports.topSearches) ? reports.topSearches : [];
  const productsList = useMemo(() => (Array.isArray(reports.products) ? reports.products : []), [reports.products]);

  const productTotals = useMemo(() => {
    const totals = productsList.reduce(
      (acc, item) => ({
        viewed: acc.viewed + (Number(item.viewed) || 0),
        addedToCart: acc.addedToCart + (Number(item.addedToCart) || 0),
        checkedOut: acc.checkedOut + (Number(item.checkedOut) || 0),
        purchased: acc.purchased + (Number(item.purchased) || 0),
        revenue: acc.revenue + (Number(item.revenue) || 0),
      }),
      { viewed: 0, addedToCart: 0, checkedOut: 0, purchased: 0, revenue: 0 },
    );
    return {
      ...totals,
      cartRate: totals.viewed > 0 ? Math.round((totals.addedToCart / totals.viewed) * 1000) / 10 : 0,
      purchaseRate: totals.viewed > 0 ? Math.round((totals.purchased / totals.viewed) * 1000) / 10 : 0,
    };
  }, [productsList]);

  const productInsights = useMemo(() => {
    if (!productsList.length) return null;
    const mostViewed = [...productsList].sort((a, b) => b.viewed - a.viewed)[0];
    const topRevenue = [...productsList].sort((a, b) => b.revenue - a.revenue || b.purchased - a.purchased)[0];
    const needsAttention = [...productsList]
      .filter((item) => item.viewed > 0)
      .sort((a, b) => a.purchaseRate - b.purchaseRate || b.viewed - a.viewed)[0] || mostViewed;
    return { mostViewed, topRevenue, needsAttention };
  }, [productsList]);

  const filteredProducts = useMemo(() => {
    const query = productQuery.trim().toLowerCase();
    const matched = query
      ? productsList.filter(
          (item) =>
            item.name.toLowerCase().includes(query) ||
            (item.category || '').toLowerCase().includes(query),
        )
      : [...productsList];

    const sorters = {
      viewed: (a, b) => b.viewed - a.viewed || b.revenue - a.revenue,
      addedToCart: (a, b) => b.addedToCart - a.addedToCart || b.viewed - a.viewed,
      purchased: (a, b) => b.purchased - a.purchased || b.revenue - a.revenue,
      revenue: (a, b) => b.revenue - a.revenue || b.purchased - a.purchased,
      opportunity: (a, b) => a.purchaseRate - b.purchaseRate || b.viewed - a.viewed,
    };
    return matched.sort(sorters[productSort] || sorters.viewed);
  }, [productsList, productQuery, productSort]);

  const productBarData = useMemo(() => {
    const top = productsList.slice(0, 8);
    return {
      labels: top.map((p) => (p.name.length > 24 ? `${p.name.slice(0, 22)}…` : p.name)),
      datasets: [
        { label: 'Viewed', data: top.map((p) => p.viewed), backgroundColor: '#1a73e8', borderRadius: 4 },
        { label: 'Added to cart', data: top.map((p) => p.addedToCart), backgroundColor: '#f59e0b', borderRadius: 4 },
        { label: 'Purchased', data: top.map((p) => p.purchased), backgroundColor: '#0f9d58', borderRadius: 4 },
      ],
    };
  }, [productsList]);

  const realtimeBarData = useMemo(
    () => ({
      labels: perMinute.map((b) => b.label),
      datasets: [
        {
          label: 'Active users',
          data: perMinute.map((b) => b.activeUsers),
          backgroundColor: '#1a73e8',
          borderRadius: 2,
          barPercentage: 0.72,
        },
      ],
    }),
    [perMinute],
  );

  const realtimeBarOptions = useMemo(
    () => ({
      responsive: true,
      maintainAspectRatio: false,
      plugins: { legend: { display: false }, tooltip: chartTooltip },
      scales: {
        x: {
          grid: { display: false },
          ticks: {
            color: '#64748b',
            font: { size: 10 },
            maxRotation: 0,
            callback: (_val, index) => (index === 0 || index % 5 === 4 || index === 29 ? perMinute[index]?.label : ''),
          },
        },
        y: {
          beginAtZero: true,
          ticks: { color: '#64748b', font: { size: 10 }, precision: 0 },
          grid: { color: '#edf2f7' },
        },
      },
    }),
    [perMinute],
  );

  const activeTrendMeta = TREND_METRICS.find((m) => m.id === trendMetric) || TREND_METRICS[0];
  const trendChartData = useMemo(
    () => ({
      labels: dailySeries.map((d) => d.date.slice(5)),
      datasets: [
        {
          label: activeTrendMeta.label,
          data: dailySeries.map((d) => Number(d[activeTrendMeta.id]) || 0),
          borderColor: activeTrendMeta.color,
          backgroundColor: `${activeTrendMeta.color}1a`,
          fill: true,
          tension: 0.3,
          pointRadius: dailySeries.length > 45 ? 0 : 2.5,
        },
      ],
    }),
    [dailySeries, activeTrendMeta],
  );

  const trendChartOptions = useMemo(
    () => ({
      responsive: true,
      maintainAspectRatio: false,
      plugins: { legend: { display: false }, tooltip: chartTooltip },
      scales: {
        x: { grid: { display: false }, ticks: { color: '#64748b', font: { size: 11 }, maxTicksLimit: 10 } },
        y: { beginAtZero: true, ticks: { color: '#64748b', font: { size: 11 }, precision: 0 }, grid: { color: '#edf2f7' } },
      },
    }),
    [],
  );

  const deviceSummary = useMemo(() => {
    const map = new Map();
    for (const row of tech) {
      const key = row.device || 'unknown';
      map.set(key, (map.get(key) || 0) + (Number(row.users) || 0));
    }
    return Array.from(map.entries()).map(([device, users]) => ({ device, users }));
  }, [tech]);

  const deviceDoughnutData = useMemo(
    () => ({
      labels: deviceSummary.map((d) => d.device),
      datasets: [
        {
          data: deviceSummary.map((d) => d.users),
          backgroundColor: ['#1a73e8', '#0f9d58', '#f59e0b', '#7c3aed', '#64748b'],
          borderWidth: 0,
        },
      ],
    }),
    [deviceSummary],
  );

  const shoppingFunnel = [
    { key: 'view_item', label: 'Product views', hint: 'view_item' },
    { key: 'add_to_cart', label: 'Added to cart', hint: 'add_to_cart' },
    { key: 'begin_checkout', label: 'Checkout started', hint: 'begin_checkout' },
    { key: 'purchase', label: 'Orders placed', hint: 'purchase' },
  ].map((step) => ({ ...step, count: Math.max(0, Number(reports.funnel?.[step.key]) || 0) }));
  const maxFunnel = Math.max(1, ...shoppingFunnel.map((s) => s.count));

  if (loading && !data) {
    return (
      <div className="loading-container">
        <div className="loading-spinner" />
        <p className="loading-text">Loading Google Analytics...</p>
      </div>
    );
  }

  return (
    <div className="ga-page">
      <header className="ga-topbar">
        <div className="ga-brand">
          <span className="ga-brand-icon" aria-hidden="true">
            <FontAwesomeIcon icon={faChartLine} />
          </span>
          <div>
            <div className="ga-brand-row">
              <h1 className="ga-title">Google Analytics</h1>
              <span className="ga-property-pill">EVOLEXX Website · {propertyId}</span>
            </div>
            <p className="ga-subtitle">
              {data?.startDate && data?.endDate
                ? `Reporting window: ${data.startDate} to ${data.endDate} (${data.timezone || 'Asia/Colombo'})`
                : 'Live GA4 property monitoring and reports'}
            </p>
          </div>
        </div>

        <div className="ga-controls">
          <div className="ga-range-group" role="group" aria-label="Report date range">
            {RANGES.map((item) => (
              <button
                key={item.id}
                type="button"
                className={`ga-range-btn ${range === item.id ? 'active' : ''}`}
                onClick={() => setRange(item.id)}
              >
                {item.label}
              </button>
            ))}
          </div>

          <button
            type="button"
            className={`ga-toggle-btn ${autoRefresh ? 'active' : ''}`}
            onClick={() => setAutoRefresh((prev) => !prev)}
            aria-pressed={autoRefresh}
          >
            <span className={`ga-live-dot ${autoRefresh ? 'live' : ''}`} aria-hidden="true" />
            Auto-refresh (30s)
          </button>

          <button
            type="button"
            className="ga-refresh-btn"
            onClick={() => fetchGa4Dashboard(range, true)}
            disabled={loading}
          >
            <FontAwesomeIcon icon={faSync} spin={loading} />
            <span>{loading ? 'Refreshing...' : 'Refresh'}</span>
          </button>

          <a
            className="ga-external-link"
            href={`https://analytics.google.com/analytics/web/#/p${propertyId}/realtime/overview`}
            target="_blank"
            rel="noreferrer"
          >
            <span>Open in GA4</span>
            <FontAwesomeIcon icon={faArrowUpRightFromSquare} />
          </a>
        </div>
      </header>

      <nav className="ga-tabs" aria-label="Google Analytics sections">
        {TABS.map((tab) => (
          <button
            key={tab.id}
            type="button"
            className={`ga-tab ${activeTab === tab.id ? 'active' : ''}`}
            onClick={() => setActiveTab(tab.id)}
          >
            {tab.label}
          </button>
        ))}
      </nav>

      {error && (
        <div className="ga-banner ga-banner-error" role="alert">
          {error}
        </div>
      )}

      {data && !data.configured ? (
        <section className="ga-card ga-unconfigured">
          <h2>GA4 Data API Not Configured</h2>
          <p>{data.error || data.message}</p>
        </section>
      ) : data?.error ? (
        <section className="ga-card ga-unconfigured" role="alert">
          <h2>Unable to load GA4 Property {propertyId}</h2>
          <p>{data.error}</p>
        </section>
      ) : (
        <>
          {activeTab === 'realtime' && (
            <section className="ga-section" aria-label="Realtime overview">
              {realtime.error && (
                <div className="ga-banner ga-banner-error" role="alert">
                  {realtime.error}
                </div>
              )}

              <div className="ga-rt-hero-grid">
                <article className="ga-card ga-rt-main-card">
                  <div className="ga-card-head">
                    <div className="ga-head-title-row">
                      <span className="ga-live-dot live" aria-hidden="true" />
                      <h2>Realtime overview</h2>
                    </div>
                    <span className="ga-muted-note">Last 30 minutes</span>
                  </div>

                  <div className="ga-rt-metrics-row">
                    <div className="ga-rt-metric">
                      <span className="ga-rt-label">ACTIVE USERS IN LAST 30 MINUTES</span>
                      <strong className="ga-rt-big">{formatNumber(realtime.activeUsers30m)}</strong>
                    </div>
                    <div className="ga-rt-metric">
                      <span className="ga-rt-label">ACTIVE USERS IN LAST 5 MINUTES</span>
                      <strong className="ga-rt-big">{formatNumber(realtime.activeUsers5m)}</strong>
                    </div>
                    <div className="ga-rt-metric">
                      <span className="ga-rt-label">PAGE VIEWS (30M)</span>
                      <strong className="ga-rt-sub">{formatNumber(realtime.pageViews30m)}</strong>
                    </div>
                    <div className="ga-rt-metric">
                      <span className="ga-rt-label">EVENTS (30M)</span>
                      <strong className="ga-rt-sub">{formatNumber(realtime.eventCount30m)}</strong>
                    </div>
                  </div>

                  <p className="ga-rt-chart-label">ACTIVE USERS PER MINUTE</p>
                  <div className="ga-rt-bar-wrap">
                    <Bar data={realtimeBarData} options={realtimeBarOptions} />
                  </div>
                </article>

                <BreakdownCard
                  title="Active users by Country"
                  columnLeft="COUNTRY"
                  columnRight="ACTIVE USERS"
                  items={realtime.countries || []}
                  getLabel={(item) => item.country}
                  getValue={(item) => item.users}
                  emptyText="No active countries in the last 30 minutes."
                />
              </div>

              <div className="ga-rt-cards-grid">
                <BreakdownCard
                  title="Views by Page title and screen name"
                  columnLeft="PAGE TITLE AND SCREEN"
                  columnRight="VIEWS"
                  items={realtime.pages || []}
                  getLabel={(item) => item.title}
                  getValue={(item) => item.views}
                  emptyText="No page views in the last 30 minutes."
                />
                <BreakdownCard
                  title="Event count by Event name"
                  columnLeft="EVENT NAME"
                  columnRight="EVENT COUNT"
                  items={realtime.events || []}
                  getLabel={(item) => item.name}
                  getValue={(item) => item.count}
                  emptyText="No events recorded in the last 30 minutes."
                />
                <BreakdownCard
                  title="Active users by Audience"
                  columnLeft="AUDIENCE"
                  columnRight="ACTIVE USERS"
                  items={realtime.audiences || []}
                  getLabel={(item) => item.audience}
                  getValue={(item) => item.users}
                  emptyText="No audience activity in the last 30 minutes."
                />
                <BreakdownCard
                  title="Active users by Device"
                  columnLeft="DEVICE CATEGORY"
                  columnRight="ACTIVE USERS"
                  items={realtime.devices || []}
                  getLabel={(item) => item.device}
                  getValue={(item) => item.users}
                  emptyText="No device data in the last 30 minutes."
                />
              </div>
            </section>
          )}

          {activeTab === 'snapshot' && (
            <section className="ga-section" aria-label="Reports snapshot">
              <div className="ga-kpi-grid">
                <article className="ga-card ga-kpi-card">
                  <span>Active users</span>
                  <strong>{formatNumber(overview.activeUsers)}</strong>
                  <small>{formatNumber(overview.newUsers)} new users</small>
                </article>
                <article className="ga-card ga-kpi-card">
                  <span>Sessions</span>
                  <strong>{formatNumber(overview.sessions)}</strong>
                  <small>{formatNumber(overview.engagedSessions)} engaged sessions</small>
                </article>
                <article className="ga-card ga-kpi-card">
                  <span>Views</span>
                  <strong>{formatNumber(overview.pageViews)}</strong>
                  <small>Total page & screen views</small>
                </article>
                <article className="ga-card ga-kpi-card">
                  <span>Event count</span>
                  <strong>{formatNumber(overview.eventCount)}</strong>
                  <small>All tracked GA4 events</small>
                </article>
                <article className="ga-card ga-kpi-card">
                  <span>Engagement rate</span>
                  <strong>{formatPercent(overview.engagementRate)}</strong>
                  <small>Avg. engagement {formatDuration(overview.averageSessionDuration)}</small>
                </article>
                <article className="ga-card ga-kpi-card">
                  <span>Purchases</span>
                  <strong>{formatNumber(overview.purchases)}</strong>
                  <small>{formatLkr(overview.purchaseRevenue)} tracked revenue</small>
                </article>
              </div>

              <article className="ga-card ga-trend-card">
                <div className="ga-card-head">
                  <div>
                    <h2>Traffic trend</h2>
                    <p className="ga-muted-note">Daily GA4 performance over the selected window</p>
                  </div>
                  <div className="ga-metric-pills">
                    {TREND_METRICS.map((m) => (
                      <button
                        key={m.id}
                        type="button"
                        className={`ga-metric-pill ${trendMetric === m.id ? 'active' : ''}`}
                        onClick={() => setTrendMetric(m.id)}
                      >
                        {m.label}
                      </button>
                    ))}
                  </div>
                </div>
                <div className="ga-line-wrap">
                  {dailySeries.length === 0 ? (
                    <p className="ga-empty">No daily series data available for this range.</p>
                  ) : (
                    <Line data={trendChartData} options={trendChartOptions} />
                  )}
                </div>
              </article>

              <div className="ga-two-col">
                <BreakdownCard
                  title="Top traffic sources"
                  columnLeft="SOURCE / MEDIUM"
                  columnRight="SESSIONS"
                  items={topChannels.slice(0, 6)}
                  getLabel={(c) => formatChannelLabel(c.source, c.medium)}
                  getValue={(c) => c.sessions}
                  emptyText="No traffic sources recorded."
                />
                <BreakdownCard
                  title="Top pages and screens"
                  columnLeft="PAGE PATH"
                  columnRight="VIEWS"
                  items={topPages.slice(0, 6)}
                  getLabel={(p) => p.path}
                  getValue={(p) => p.views}
                  emptyText="No page views recorded."
                />
              </div>
            </section>
          )}

          {activeTab === 'engagement' && (
            <section className="ga-section" aria-label="Engagement and Events">
              <article className="ga-card">
                <div className="ga-card-head">
                  <div className="ga-head-title-row">
                    <FontAwesomeIcon icon={faShoppingBag} className="ga-accent-icon" />
                    <h2>Shopping activity funnel</h2>
                  </div>
                  <span className="ga-muted-note">{formatLkr(overview.purchaseRevenue)} tracked purchase revenue</span>
                </div>
                <div className="ga-funnel-grid">
                  {shoppingFunnel.map((step, idx) => (
                    <div className="ga-funnel-item" key={step.key}>
                      <div className="ga-funnel-top">
                        <span className="ga-step-num">{String(idx + 1).padStart(2, '0')}</span>
                        <div>
                          <strong>{step.label}</strong>
                          <small>{step.hint}</small>
                        </div>
                        <span className="ga-funnel-count">{formatNumber(step.count)}</span>
                      </div>
                      <div className="ga-mini-track">
                        <span
                          className="ga-mini-fill"
                          style={{ width: `${step.count > 0 ? Math.max(4, Math.round((step.count / maxFunnel) * 100)) : 0}%` }}
                        />
                      </div>
                    </div>
                  ))}
                </div>
              </article>

              <div className="ga-two-col">
                <article className="ga-card">
                  <div className="ga-card-head">
                    <div className="ga-head-title-row">
                      <FontAwesomeIcon icon={faBolt} className="ga-accent-icon" />
                      <h2>Events</h2>
                    </div>
                  </div>
                  {eventsList.length === 0 ? (
                    <p className="ga-empty">No events recorded in this period.</p>
                  ) : (
                    <div className="admin-table-container">
                      <table className="admin-table">
                        <thead>
                          <tr>
                            <th>Event name</th>
                            <th>Event count</th>
                            <th>Total users</th>
                          </tr>
                        </thead>
                        <tbody>
                          {eventsList.map((ev) => (
                            <tr key={ev.name}>
                              <td><code>{ev.name}</code></td>
                              <td>{formatNumber(ev.count)}</td>
                              <td>{formatNumber(ev.users)}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </article>

                <article className="ga-card">
                  <div className="ga-card-head">
                    <div className="ga-head-title-row">
                      <FontAwesomeIcon icon={faSearch} className="ga-accent-icon" />
                      <h2>Site search terms</h2>
                    </div>
                  </div>
                  {topSearches.length === 0 ? (
                    <p className="ga-empty">No search terms recorded in this period.</p>
                  ) : (
                    <div className="admin-table-container">
                      <table className="admin-table">
                        <thead>
                          <tr>
                            <th>Search term</th>
                            <th>Searches</th>
                          </tr>
                        </thead>
                        <tbody>
                          {topSearches.map((s) => (
                            <tr key={s.term}>
                              <td>{s.term}</td>
                              <td>{formatNumber(s.count)}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </article>
              </div>

              <article className="ga-card">
                <div className="ga-card-head">
                  <h2>Pages and screens</h2>
                </div>
                {topPages.length === 0 ? (
                  <p className="ga-empty">No pages recorded in this period.</p>
                ) : (
                  <div className="admin-table-container">
                    <table className="admin-table">
                      <thead>
                        <tr>
                          <th>Page path</th>
                          <th>Page title</th>
                          <th>Views</th>
                          <th>Active users</th>
                          <th>Event count</th>
                        </tr>
                      </thead>
                      <tbody>
                        {topPages.map((p, idx) => (
                          <tr key={`${p.path}-${idx}`}>
                            <td><code>{p.path}</code></td>
                            <td>{p.title}</td>
                            <td>{formatNumber(p.views)}</td>
                            <td>{formatNumber(p.users)}</td>
                            <td>{formatNumber(p.eventCount)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </article>
            </section>
          )}

          {activeTab === 'products' && (
            <section className="ga-section" aria-label="Products and Ecommerce">
              <div className="ga-product-kpi-grid">
                <article className="ga-card ga-kpi-card">
                  <span>Items viewed</span>
                  <strong>{formatNumber(productTotals.viewed)}</strong>
                  <small>Across {formatNumber(productsList.length)} tracked products</small>
                </article>
                <article className="ga-card ga-kpi-card">
                  <span>Items added to cart</span>
                  <strong>{formatNumber(productTotals.addedToCart)}</strong>
                  <small>{productTotals.cartRate}% view-to-cart rate</small>
                </article>
                <article className="ga-card ga-kpi-card">
                  <span>Items checked out</span>
                  <strong>{formatNumber(productTotals.checkedOut)}</strong>
                  <small>Entered checkout flow</small>
                </article>
                <article className="ga-card ga-kpi-card">
                  <span>Items purchased</span>
                  <strong>{formatNumber(productTotals.purchased)}</strong>
                  <small>{productTotals.purchaseRate}% view-to-purchase rate</small>
                </article>
                <article className="ga-card ga-kpi-card">
                  <span>Item revenue</span>
                  <strong>{formatLkr(productTotals.revenue)}</strong>
                  <small>GA4 item-scoped revenue</small>
                </article>
              </div>

              {productInsights && (
                <div className="ga-insight-grid">
                  <article className="ga-card ga-insight-card">
                    <span className="ga-insight-label">Most viewed product</span>
                    <strong>{productInsights.mostViewed.name}</strong>
                    <small>
                      {formatNumber(productInsights.mostViewed.viewed)} views · {formatNumber(productInsights.mostViewed.addedToCart)} carted
                    </small>
                  </article>
                  <article className="ga-card ga-insight-card">
                    <span className="ga-insight-label">Top revenue product</span>
                    <strong>{productInsights.topRevenue.name}</strong>
                    <small>
                      {formatLkr(productInsights.topRevenue.revenue)} · {formatNumber(productInsights.topRevenue.purchased)} purchased
                    </small>
                  </article>
                  <article className="ga-card ga-insight-card ga-insight-warn">
                    <span className="ga-insight-label">Needs attention (views vs buys)</span>
                    <strong>{productInsights.needsAttention.name}</strong>
                    <small>
                      {formatNumber(productInsights.needsAttention.viewed)} views · {productInsights.needsAttention.purchaseRate}% buy rate
                    </small>
                  </article>
                </div>
              )}

              <article className="ga-card">
                <div className="ga-card-head">
                  <div>
                    <h2>Top viewed vs carted vs purchased</h2>
                    <p className="ga-muted-note">Comparing interest and conversion across your top products</p>
                  </div>
                </div>
                {productsList.length === 0 ? (
                  <p className="ga-empty">No item-level ecommerce events recorded in this period yet.</p>
                ) : (
                  <div className="ga-line-wrap">
                    <Bar
                      data={productBarData}
                      options={{
                        responsive: true,
                        maintainAspectRatio: false,
                        plugins: { legend: { position: 'bottom' }, tooltip: chartTooltip },
                        scales: {
                          x: { grid: { display: false }, ticks: { color: '#475569', font: { size: 11 } } },
                          y: { beginAtZero: true, ticks: { color: '#64748b', precision: 0 }, grid: { color: '#edf2f7' } },
                        },
                      }}
                    />
                  </div>
                )}
              </article>

              <article className="ga-card">
                <div className="ga-card-head">
                  <div>
                    <h2>Product conversion breakdown</h2>
                    <p className="ga-muted-note">Filter and sort products to spot high-interest, low-conversion items</p>
                  </div>
                  <div className="ga-product-toolbar">
                    <input
                      type="search"
                      className="ga-search-input"
                      placeholder="Filter by product or category..."
                      aria-label="Filter products"
                      value={productQuery}
                      onChange={(e) => setProductQuery(e.target.value)}
                    />
                    <select
                      className="ga-sort-select"
                      aria-label="Sort products"
                      value={productSort}
                      onChange={(e) => setProductSort(e.target.value)}
                    >
                      <option value="viewed">Most viewed</option>
                      <option value="addedToCart">Most added to cart</option>
                      <option value="purchased">Most purchased</option>
                      <option value="revenue">Highest revenue</option>
                      <option value="opportunity">Low conversion first</option>
                    </select>
                  </div>
                </div>

                {filteredProducts.length === 0 ? (
                  <p className="ga-empty">
                    {productsList.length === 0
                      ? 'No product ecommerce activity recorded for this range yet.'
                      : 'No tracked products match your filter.'}
                  </p>
                ) : (
                  <div className="admin-table-container">
                    <table className="admin-table">
                      <thead>
                        <tr>
                          <th>Product</th>
                          <th>Category</th>
                          <th>Viewed</th>
                          <th>Added to cart</th>
                          <th>Checked out</th>
                          <th>Purchased</th>
                          <th>View → Cart</th>
                          <th>View → Buy</th>
                          <th>Item revenue</th>
                        </tr>
                      </thead>
                      <tbody>
                        {filteredProducts.map((item, idx) => (
                          <tr key={`${item.name}-${idx}`}>
                            <td><strong>{item.name}</strong></td>
                            <td>{item.category}</td>
                            <td>{formatNumber(item.viewed)}</td>
                            <td>{formatNumber(item.addedToCart)}</td>
                            <td>{formatNumber(item.checkedOut)}</td>
                            <td>{formatNumber(item.purchased)}</td>
                            <td>{item.cartRate}%</td>
                            <td>
                              <span className={`ga-rate-badge ${item.purchaseRate >= 5 ? 'good' : item.viewed > 0 && item.purchased === 0 ? 'low' : ''}`}>
                                {item.purchaseRate}%
                              </span>
                            </td>
                            <td>{formatLkr(item.revenue)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </article>
            </section>
          )}

          {activeTab === 'acquisition' && (
            <section className="ga-section" aria-label="Acquisition and Tech">
              <article className="ga-card">
                <div className="ga-card-head">
                  <div className="ga-head-title-row">
                    <FontAwesomeIcon icon={faUsers} className="ga-accent-icon" />
                    <h2>Traffic acquisition</h2>
                  </div>
                </div>
                {topChannels.length === 0 ? (
                  <p className="ga-empty">No traffic acquisition data recorded in this period.</p>
                ) : (
                  <div className="admin-table-container">
                    <table className="admin-table">
                      <thead>
                        <tr>
                          <th>Channel group</th>
                          <th>Source / Medium</th>
                          <th>Sessions</th>
                          <th>Active users</th>
                          <th>Engaged sessions</th>
                        </tr>
                      </thead>
                      <tbody>
                        {topChannels.map((c, idx) => (
                          <tr key={`${c.channelGroup}-${c.source}-${c.medium}-${idx}`}>
                            <td>{c.channelGroup}</td>
                            <td>{formatChannelLabel(c.source, c.medium)}</td>
                            <td>{formatNumber(c.sessions)}</td>
                            <td>{formatNumber(c.users)}</td>
                            <td>{formatNumber(c.engagedSessions)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </article>

              <div className="ga-two-col">
                <article className="ga-card">
                  <div className="ga-card-head">
                    <div className="ga-head-title-row">
                      <FontAwesomeIcon icon={faGlobe} className="ga-accent-icon" />
                      <h2>Demographic details: Country</h2>
                    </div>
                  </div>
                  {countries.length === 0 ? (
                    <p className="ga-empty">No country data recorded in this period.</p>
                  ) : (
                    <div className="admin-table-container">
                      <table className="admin-table">
                        <thead>
                          <tr>
                            <th>Country</th>
                            <th>Active users</th>
                            <th>Sessions</th>
                            <th>Views</th>
                          </tr>
                        </thead>
                        <tbody>
                          {countries.map((c) => (
                            <tr key={c.country}>
                              <td>{c.country}</td>
                              <td>{formatNumber(c.users)}</td>
                              <td>{formatNumber(c.sessions)}</td>
                              <td>{formatNumber(c.views)}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </article>

                <article className="ga-card">
                  <div className="ga-card-head">
                    <div className="ga-head-title-row">
                      <FontAwesomeIcon icon={faMobileScreen} className="ga-accent-icon" />
                      <h2>Tech details: Device & Browser</h2>
                    </div>
                  </div>
                  {tech.length === 0 ? (
                    <p className="ga-empty">No device or browser data recorded in this period.</p>
                  ) : (
                    <div className="ga-tech-layout">
                      <div className="ga-doughnut-wrap">
                        <Doughnut
                          data={deviceDoughnutData}
                          options={{
                            responsive: true,
                            maintainAspectRatio: false,
                            plugins: { legend: { position: 'bottom' }, tooltip: chartTooltip },
                          }}
                        />
                      </div>
                      <div className="admin-table-container">
                        <table className="admin-table">
                          <thead>
                            <tr>
                              <th>Device</th>
                              <th>Browser</th>
                              <th>Users</th>
                              <th>Sessions</th>
                            </tr>
                          </thead>
                          <tbody>
                            {tech.map((t, idx) => (
                              <tr key={`${t.device}-${t.browser}-${idx}`}>
                                <td style={{ textTransform: 'capitalize' }}>{t.device}</td>
                                <td>{t.browser}</td>
                                <td>{formatNumber(t.users)}</td>
                                <td>{formatNumber(t.sessions)}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  )}
                </article>
              </div>
            </section>
          )}
        </>
      )}
    </div>
  );
};

export default GoogleAnalytics;
