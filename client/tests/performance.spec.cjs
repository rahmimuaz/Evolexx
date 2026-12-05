const { test, expect } = require('@playwright/test');
const product = { _id: '6975ca688bfcea629f5f52f4', name: 'Fixture phone', slug: 'fixture-phone', category: 'Electronics', price: 1000, stock: 3, images: ['/logo192.png'], reviews: [], details: {}, description: 'Fixture description', variations: [] };
const waitGate = () => { let release; const promise = new Promise(r => release = r); return { promise, release }; };
async function mock(page, { session, related, user = null, hero = {enabled: false} } = {}) {
  await page.route('https://accounts.google.com/**', r => r.abort());
  await page.route('**/api/**', async r => {
    const p = new URL(r.request().url()).pathname;
    if (p.endsWith('/me')) { if (session) await session.promise; return r.fulfill({status: user ? 200 : 401, json: user || {message:'Sign in'}}); }
    if (p.endsWith('/hero-video')) return r.fulfill({json: hero});
    if (p.includes('/category/')) { if (related) await related.promise; return r.fulfill({json: []}); }
    if (p.includes('/products/p/')) return r.fulfill({json: product});
    return r.fulfill({json: p === '/api/products' ? [product] : []});
  });
}
test('public home renders while session lookup is pending', async ({page}) => {
  const session = waitGate(); await mock(page, {session});
  await page.goto('/');
  await expect(page.getByText('The Future of Design.')).toBeVisible();
  await expect(page.getByText('Fixture phone').first()).toBeVisible();
  session.release();
});
test('private route waits for session before requesting orders or redirecting', async ({page}) => {
  const session = waitGate(); let privateRequests = 0;
  page.on('request', r => { if (r.url().includes('/api/orders/') || r.url().includes('/api/tobeshipped/')) privateRequests++; });
  await mock(page, {session, user: {_id:'user', name:'Shopper',token:'user-session'}});
  await page.goto('/my-orders');
  await expect(page.locator('.skeleton-page')).toBeVisible();
  expect(privateRequests).toBe(0);
  session.release();
  await expect.poll(()=>privateRequests).toBeGreaterThan(0);
  await expect(page).toHaveURL(/\/my-orders$/);
});
test('primary product is usable before recommendations; buying waits for session', async ({page}) => {
  const session = waitGate(), related = waitGate(); await mock(page, {session, related});
  await page.goto('/product/fixture-phone');
  await expect(page.getByRole('heading',{name:'Fixture phone'})).toBeVisible();
  await expect(page.getByRole('button',{name:'ADD TO CART',exact:true})).toBeDisabled();
  session.release();
  await expect(page.getByRole('button',{name:'ADD TO CART',exact:true})).toBeEnabled();
  await page.getByRole('button',{name:'ADD TO CART',exact:true}).click();
  await expect(page.locator('.modal-content')).toBeVisible();
  related.release();
});
for(const mobile of [true,false]) test(`hero requests only the ${mobile?'mobile':'desktop'} video`, async ({page}) => {
  await page.setViewportSize(mobile?{width:390,height:844}:{width:1365,height:900});
  const requests=[];
  await page.route('https://media.example.test/**', r => { requests.push(r.request().url()); return r.abort(); });
  await mock(page, {hero:{enabled:true,videoUrl:'https://media.example.test/desktop.mp4',mobileVideoUrl:'https://media.example.test/mobile.mp4'}});
  await page.goto('/');
  await expect(page.locator('video')).toHaveCount(1);
  await expect.poll(()=>requests.length).toBeGreaterThan(0);
  expect(requests.every(x=>x.endsWith(mobile?'mobile.mp4':'desktop.mp4'))).toBe(true);
  await expect(page.locator('video')).toHaveAttribute('preload','none');
  await expect(page.locator('.hero-product-image')).toHaveAttribute('fetchpriority','high');
  await expect(page.locator('.category-card img').first()).toHaveAttribute('loading','lazy');
});
test('image transforms are bounded and preserve signed or transformed URLs', async () => {
  const fs=require('fs'),path=require('path');
  const code=fs.readFileSync(path.join(__dirname,'../src/utils/responsiveImage.js'),'utf8');
  const {cloudinaryImage,responsiveImage,videoPoster}=await import('data:text/javascript;base64,'+Buffer.from(code).toString('base64'));
  const original='https://res.cloudinary.com/shop/image/upload/v123/products/a.jpg';
  expect(cloudinaryImage(original,640)).toContain('/c_limit,w_640,q_auto:good,f_auto/v123/');
  for(const url of ['/uploads/a.jpg','https://other.test/image/upload/v1/a.jpg',original.replace('/v123/','/s--sig--/v123/'),original.replace('/v123/','/w_600/v123/')]) expect(cloudinaryImage(url,640)).toBe(url);
  expect(cloudinaryImage(original,641)).toBe(original);
  expect(responsiveImage(original).srcSet.split(', ')).toHaveLength(3);
  expect(videoPoster('https://res.cloudinary.com/shop/video/upload/v1/hero.mov',true)).toContain('/so_0,c_limit,w_480,q_auto:good,f_jpg/v1/hero.jpg');
});
test('late anonymous session response cannot undo a completed login', async ({page}) => {
  const session = waitGate();
  await mock(page, {session});
  await page.route('**/api/users/login', r => r.fulfill({json: {_id:'user', name:'Shopper', token:'user-session'}}));
  await page.goto('/login');
  await page.locator('form #email').fill('shopper@example.com');
  await page.locator('form #password').fill('test-password-long');
  await page.locator('form button[type=submit]').click();
  await expect(page).toHaveURL('http://localhost:4173/');
  session.release();
  await page.waitForResponse(r=>r.url().endsWith('/api/users/me'));
  // Client-side navigation retains the in-memory session after the late 401.
  await page.evaluate(()=>{history.pushState({},'', '/my-orders');window.dispatchEvent(new PopStateEvent('popstate'));});
  await expect(page.getByText('Please log in', {exact:false})).toHaveCount(0);
  await expect(page.getByText('My Orders', {exact:true}).first()).toBeVisible();
});
test('anonymous checkout cannot create an order', async ({page}) => {
  await mock(page); let writes=0;
  page.on('request', r=>{if(r.method()==='POST'&&r.url().includes('/api/orders'))writes++});
  await page.goto('/checkout');
  await expect(page.locator('.skeleton-page')).toHaveCount(0);
  for (const [id,value] of Object.entries({fullName:'Test shopper',email:'shopper@example.com',phone:'0771234567',address:'Test address',city:'Colombo',postalCode:'00100'})) await page.locator('#'+id).fill(value);
  await page.getByRole('button',{name:'Place Order',exact:true}).click();
  await expect(page).toHaveURL(/\/login$/);
  expect(writes).toBe(0);
});
