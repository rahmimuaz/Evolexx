const { test, expect } = require('@playwright/test');

const sampleFullGa4 = (range = '30d') => ({
  configured: true,
  propertyId: '493465239',
  range,
  startDate: '2026-11-15',
  endDate: '2026-12-14',
  timezone: 'Asia/Colombo',
  updatedAt: '2026-12-14T04:00:00.000Z',
  realtime: {
    activeUsers30m: 2,
    activeUsers5m: 2,
    pageViews30m: 5,
    eventCount30m: 14,
    perMinute: Array.from({ length: 30 }, (_, idx) => ({
      minutesAgo: 29 - idx,
      label: `-${30 - idx}m`,
      activeUsers: idx === 29 ? 2 : idx === 8 ? 1 : 0,
    })),
    pages: [
      { title: 'EVOLEXX /', views: 3, users: 2 },
      { title: 'EVOLEXX /product/item', views: 2, users: 1 },
    ],
    events: [
      { name: 'view_item_list', count: 7, users: 2 },
      { name: 'page_view', count: 4, users: 2 },
      { name: 'select_item', count: 1, users: 1 },
    ],
    countries: [{ country: 'Sri Lanka', users: 2, views: 5 }],
    devices: [{ device: 'mobile', users: 2 }],
    audiences: [{ audience: 'All Users', users: 2 }],
    error: null,
  },
  reports: {
    overview: {
      activeUsers: 42,
      newUsers: 30,
      sessions: 55,
      engagedSessions: 41,
      engagementRate: 0.745,
      averageSessionDuration: 145,
      pageViews: 140,
      eventCount: 310,
      purchases: 3,
      purchaseRevenue: 120000,
    },
    dailySeries: [
      { date: '2026-12-13', activeUsers: 18, sessions: 22, pageViews: 60, eventCount: 130 },
      { date: '2026-12-14', activeUsers: 24, sessions: 33, pageViews: 80, eventCount: 180 },
    ],
    events: [
      { name: 'view_item_list', count: 110, users: 40 },
      { name: 'view_item', count: 80, users: 32 },
      { name: 'add_to_cart', count: 20, users: 14 },
      { name: 'begin_checkout', count: 8, users: 6 },
      { name: 'purchase', count: 3, users: 3 },
    ],
    funnel: { view_item: 80, add_to_cart: 20, begin_checkout: 8, purchase: 3 },
    topPages: [
      { path: '/', title: 'EVOLEXX /', views: 70, users: 38, eventCount: 160 },
      { path: '/product/item', title: 'EVOLEXX /product/item', views: 50, users: 28, eventCount: 110 },
    ],
    topChannels: [
      { channelGroup: 'Organic Search', source: 'google', medium: 'organic', sessions: 25, users: 20, engagedSessions: 21 },
      { channelGroup: 'Direct', source: '(direct)', medium: '(none)', sessions: 20, users: 16, engagedSessions: 14 },
    ],
    countries: [{ country: 'Sri Lanka', users: 38, sessions: 50, views: 130 }],
    tech: [
      { device: 'mobile', browser: 'Chrome', users: 28, sessions: 35 },
      { device: 'desktop', browser: 'Safari', users: 14, sessions: 20 },
    ],
    topSearches: [{ term: 'iphone 16', count: 7 }],
    products: [
      {
        name: 'iPhone 16 Pro',
        category: 'Phones',
        viewed: 50,
        addedToCart: 12,
        checkedOut: 5,
        purchased: 3,
        revenue: 120000,
        cartRate: 24,
        purchaseRate: 6,
      },
      {
        name: 'Anker USB-C Cable',
        category: 'Accessories',
        viewed: 40,
        addedToCart: 4,
        checkedOut: 1,
        purchased: 0,
        revenue: 0,
        cartRate: 10,
        purchaseRate: 0,
      },
    ],
    error: null,
  },
});

test('sidebar navigates to full Google Analytics page with Realtime overview and Reports tabs', async ({ page }) => {
  const errors = [];
  const requestedRanges = [];
  page.on('pageerror', (err) => errors.push(err.message));

  await page.addInitScript(() => localStorage.setItem('authToken', 'admin-session'));
  await page.route('**/api/**', (route) => {
    const url = new URL(route.request().url());
    if (url.pathname.endsWith('/verify-token')) {
      return route.fulfill({ json: { user: { id: 'a1', role: 'super_admin', username: 'owner' } } });
    }
    if (url.pathname.endsWith('/admin/analytics/ga4')) {
      const range = url.searchParams.get('range') || '30d';
      requestedRanges.push(range);
      return route.fulfill({ json: sampleFullGa4(range) });
    }
    if (url.pathname.endsWith('/admin/analytics')) {
      return route.fulfill({ json: { summary: {}, onlineOrders: { byStatus: {}, byPaymentMethod: {} }, localSales: { byPaymentMethod: {} }, returns: {}, dailySeries: [], topProducts: [], ga4: { configured: false } } });
    }
    return route.fulfill({ json: [] });
  });

  await page.goto('/');
  await page.locator('a[title="Google Analytics"]').click();
  await expect(page).toHaveURL(/\/admin\/analytics/);

  await expect(page.getByRole('heading', { name: 'Google Analytics' })).toBeVisible();
  await expect(page.getByText('ACTIVE USERS IN LAST 30 MINUTES')).toBeVisible();
  await expect(page.getByText('ACTIVE USERS IN LAST 5 MINUTES')).toBeVisible();
  await expect(page.getByText('EVOLEXX /product/item')).toBeVisible();
  await expect(page.getByText('view_item_list', { exact: true })).toBeVisible();
  await expect(page.getByText('Sri Lanka', { exact: true })).toBeVisible();

  await page.getByRole('button', { name: 'Reports snapshot', exact: true }).click();
  await expect(page.getByText('Traffic trend')).toBeVisible();
  await expect(page.getByText('74.5%')).toBeVisible();

  await page.getByRole('button', { name: 'Engagement & Events', exact: true }).click();
  await expect(page.getByText('Shopping activity funnel')).toBeVisible();
  await expect(page.getByText('iphone 16', { exact: true })).toBeVisible();

  await page.getByRole('button', { name: 'Products & Ecommerce', exact: true }).click();
  await expect(page.getByText('Product conversion breakdown')).toBeVisible();
  await expect(page.getByText('iPhone 16 Pro').first()).toBeVisible();
  await expect(page.getByText('Anker USB-C Cable').first()).toBeVisible();
  await expect(page.getByText('6%', { exact: true })).toBeVisible();
  await page.getByLabel('Filter products').fill('Anker');
  await expect(page.locator('tbody').getByText('Anker USB-C Cable')).toBeVisible();
  await expect(page.locator('tbody').getByText('iPhone 16 Pro')).toHaveCount(0);
  await page.getByLabel('Filter products').fill('');
  await page.getByLabel('Sort products').selectOption('opportunity');
  await expect(page.locator('tbody tr').first()).toContainText('Anker USB-C Cable');

  await page.getByRole('button', { name: 'Acquisition & Tech', exact: true }).click();
  await expect(page.getByText('Organic Search')).toBeVisible();
  await expect(page.getByText('Chrome')).toBeVisible();

  await page.getByRole('button', { name: '7D', exact: true }).click();
  await expect.poll(() => requestedRanges.includes('7d')).toBe(true);

  await page.setViewportSize({ width: 390, height: 844 });
  const gaPage = page.locator('.ga-page');
  await expect(gaPage).toBeVisible();
  expect(await gaPage.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
  expect(errors).toEqual([]);
});
