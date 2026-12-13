const { test, expect } = require('@playwright/test');

const sampleAnalytics = (range, ga4Configured = true) => ({
  range,
  startDate: '2026-12-11',
  endDate: '2026-12-12',
  timezone: 'Asia/Colombo',
  summary: {
    totalProducts: 34,
    lowStockProducts: 2,
    outOfStockProducts: 1,
    totalUsers: 18,
    onlineOrders: 5,
    localSales: 2,
    placedRevenue: 120000,
    paidRevenue: 85000,
    deliveredRevenue: 80000,
    localRevenue: 45000,
    refundedAmount: 5000,
    grossRevenue: 165000,
    netCollectedRevenue: 125000,
  },
  onlineOrders: {
    total: 5,
    byStatus: { pending: 1, accepted: 1, shipped: 1, delivered: 2, declined: 0 },
    byPaymentMethod: { cod: { count: 3, revenue: 70000 }, bank_transfer: { count: 2, revenue: 50000 } },
  },
  localSales: {
    total: 2,
    revenue: 45000,
    byPaymentMethod: { cash: { count: 2, revenue: 45000 } },
  },
  returns: { total: 1, pending: 0, refundedCount: 1, refundedAmount: 5000 },
  dailySeries: [
    { date: '2026-12-11', onlineOrders: 2, onlineRevenue: 50000, localSales: 1, localRevenue: 20000 },
    { date: '2026-12-12', onlineOrders: 3, onlineRevenue: 70000, localSales: 1, localRevenue: 25000 },
  ],
  topProducts: [{ productId: 'p1', name: 'iPhone 16 Pro', units: 3, revenue: 120000 }],
  ga4: ga4Configured
    ? {
        configured: true,
        propertyId: '493465239',
        overview: { activeUsers: 42, sessions: 55, pageViews: 140, purchases: 3, purchaseRevenue: 120000 },
        funnel: { view_item: 80, add_to_cart: 20, begin_checkout: 8, purchase: 3 },
        topPages: [{ path: '/product/item', views: 60, users: 30 }],
        topChannels: [{ source: 'google', medium: 'organic', sessions: 25, users: 20 }],
        topSearches: [{ term: 'iphone 16', count: 7 }],
      }
    : {
        configured: false,
        propertyId: '493465239',
        message: 'Set GA4_SERVICE_ACCOUNT_JSON on the backend to load live GA4 traffic and conversion funnel metrics.',
      },
});

test('admin dashboard renders store analytics, GA4 funnel, and switches ranges', async ({ page }) => {
  const errors = [];
  const requestedRanges = [];
  page.on('pageerror', (err) => errors.push(err.message));

  await page.addInitScript(() => localStorage.setItem('authToken', 'admin-session'));
  await page.route('**/api/**', (route) => {
    const url = new URL(route.request().url());
    if (url.pathname.endsWith('/verify-token')) {
      return route.fulfill({ json: { user: { id: 'a1', role: 'super_admin', username: 'owner' } } });
    }
    if (url.pathname.endsWith('/admin/analytics')) {
      const range = url.searchParams.get('range') || '30d';
      requestedRanges.push(range);
      return route.fulfill({ json: sampleAnalytics(range, range === '30d') });
    }
    return route.fulfill({ json: [] });
  });

  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Dashboard' })).toBeVisible();
  await expect(page.getByText('LKR 120,000').first()).toBeVisible();
  await expect(page.getByText(/Sales and traffic: 2026-12-11 to 2026-12-12/)).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Traffic & shopping activity' })).toBeVisible();
  await expect(page.getByText('Active visitors')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Shopping activity', exact: true })).toBeVisible();
  await expect(page.getByText('These are action counts, not a count of unique people moving through each step.')).toBeVisible();
  await expect(page.getByText('iPhone 16 Pro')).toBeVisible();
  await expect(page.getByText('/product/item')).toBeVisible();
  await expect(page.getByText('iphone 16', { exact: true })).toBeVisible();

  await page.getByRole('button', { name: '7D', exact: true }).click();
  await expect.poll(() => requestedRanges.includes('7d')).toBe(true);
  await expect(page.getByText('Set GA4_SERVICE_ACCOUNT_JSON')).toBeVisible();
  await page.getByRole('button', { name: '365D', exact: true }).click();
  await expect.poll(() => requestedRanges.includes('365d')).toBe(true);
  expect(errors).toEqual([]);
});

test('GA4 activity remains readable with small counts and no orders', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('authToken', 'admin-session'));
  await page.route('**/api/**', (route) => {
    const url = new URL(route.request().url());
    if (url.pathname.endsWith('/verify-token')) {
      return route.fulfill({ json: { user: { id: 'a1', role: 'super_admin', username: 'owner' } } });
    }
    if (url.pathname.endsWith('/admin/analytics')) {
      const data = sampleAnalytics('30d');
      data.ga4.overview = { activeUsers: 4, sessions: 5, pageViews: 13, purchases: 0, purchaseRevenue: 0 };
      data.ga4.funnel = { view_item: 4, add_to_cart: 2, begin_checkout: 2, purchase: 0 };
      data.ga4.topChannels = [{ source: '(not set)', medium: '(not set)', sessions: 5 }];
      data.ga4.topSearches = [];
      return route.fulfill({ json: data });
    }
    return route.fulfill({ json: [] });
  });

  await page.goto('/');
  const panel = page.locator('.ga4-panel');
  await expect(panel.getByText('Orders tracked by GA4')).toBeVisible();
  await expect(panel.getByText('Unattributed', { exact: true })).toBeVisible();
  await expect(panel.getByText('No search terms recorded in this period.')).toBeVisible();
  await expect(panel.locator('.ga4-funnel-step')).toHaveCount(4);
  await expect(panel.locator('.ga4-funnel-step').last()).toContainText('0');
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(panel).toBeVisible();
  expect(await panel.evaluate((element) => element.scrollWidth <= element.clientWidth + 1)).toBe(true);
});
