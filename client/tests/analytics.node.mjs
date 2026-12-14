import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createAnalytics, CONSENT_KEY, itemFromProduct, safeSearch, safePage, safeCampaign } from '../src/analytics/core.mjs';
import { createAutomaticTraffic, publicTrafficPath } from '../src/analytics/automaticTraffic.mjs';
import { createMetaPixel, fitMetaPayload, estimateMetaGetLength, MARKETING_CONSENT_KEY, META_PURCHASE_KEY, safeMetaPath, safeMetaQuery, safeMetaContext } from '../src/analytics/metaPixel.mjs';
const product = { _id: '6975ca688bfcea629f5f52f4', name: 'iPhone 16', category: 'Electronics', details: { brand: 'Apple' }, price: 1000, email: 'secret@example.com', images: ['private'] };
const item = itemFromProduct(product, 2);
function fixture(overrides = {}, store = new Map()) {
  const scripts = []; let reloads = 0;
  const win = { location: { hostname: 'www.evolexx.lk', protocol: 'https:', pathname: '/', reload: () => reloads++ }, navigator: { webdriver: false }, localStorage: { getItem: k => store.get(k) || null, setItem: (k,v) => store.set(k,v) }, document: { cookie: '', querySelector: () => null, getElementById: () => scripts[0], createElement: () => ({ dataset: {}, remove() { this.removed = true; } }), head: { appendChild: s => scripts.push(s) } } };
  const analytics = createAnalytics({ win, measurementId: 'G-N5KYTFYYG9', production: true, deployment: 'production', enabled: true, ...overrides });
  return { win, scripts, analytics, store, events: () => (win.dataLayer || []).map(v => Array.from(v)).filter(v => v[0] === 'event'), reloads: () => reloads };
}
const order = { _id: '6975ca688bfcea629f5f52f5', orderItems: [{ product, quantity: 2, price: 1000 }], totalPrice: 2000, paymentMethod: 'cod', shippingAddress: { email: 'secret@example.com', fullName: 'Private Name' }, bankTransferProof: 'private-file' };
test('cookie-free traffic counter loads once on approved public production pages without consent or SPA tracking', () => {
 const f=fixture();
 const traffic=createAutomaticTraffic({win:f.win, token:'a'.repeat(32), deployment:'production'});
 assert.equal(traffic.start(),true);assert.equal(traffic.start(),false);
 assert.equal(f.scripts.length,1);assert.equal(f.scripts[0].dataset.cfBeacon,JSON.stringify({token:'a'.repeat(32),spa:false}));
 assert.equal(f.scripts[0].src,'https://static.cloudflareinsights.com/beacon.min.js');
 assert.equal(f.analytics.preference(),null);assert.equal(f.win.gtag,undefined);
});
test('cookie-free counter excludes private paths, previews, admin and malformed tokens', () => {
 for(const path of ['/login','/register','/cart','/checkout','/order/123','/invoice/123','/my-orders','/product/name@example.com'])assert.equal(publicTrafficPath(path),false);
 for(const path of ['/','/product/iphone-16','/category/accessories'])assert.equal(publicTrafficPath(path),true);
 for(const change of [w=>w.location.pathname='/checkout',w=>w.location.hostname='admin.evolexx.lk',w=>w.navigator.webdriver=true]){
  const f=fixture();change(f.win);assert.equal(createAutomaticTraffic({win:f.win,token:'a'.repeat(32),deployment:'production'}).start(),false);assert.equal(f.scripts.length,0);
 }
 const f=fixture();assert.equal(createAutomaticTraffic({win:f.win,token:'bad',deployment:'production'}).start(),false);
 assert.equal(createAutomaticTraffic({win:f.win,token:'a'.repeat(32),deployment:'preview'}).start(),false);
 const privateReferrer=fixture();privateReferrer.win.document.referrer='https://www.evolexx.lk/order/private-order-id';
 assert.equal(createAutomaticTraffic({win:privateReferrer.win,token:'a'.repeat(32),deployment:'production'}).start(),false);
});
test('default loads Google without clicking accept, and opt-out prevents initialization', () => {
 const f=fixture(); assert.equal(f.analytics.preference(),null); f.analytics.page(); f.analytics.event('add_to_cart',{items:[item]});
 assert.equal(f.scripts.length,1); assert.equal(f.events().length,2);
 const optedOut=fixture(); optedOut.analytics.consent('denied'); optedOut.analytics.page(); optedOut.analytics.event('add_to_cart',{items:[item]}); optedOut.analytics.purchase(order,201);
 assert.equal(optedOut.scripts.length,0); assert.equal(optedOut.win.gtag,undefined); assert.deepEqual(optedOut.events(),[]);
});
test('accept initializes once, denied defaults before config, no ads or automatic pageviews',()=>{
 const f=fixture(); f.analytics.consent('granted'); f.analytics.page(); f.analytics.consent('granted');
 assert.equal(f.scripts.length,1); assert.equal(f.scripts[0].async,true); assert.equal(f.events().length,1);
 const commands=f.win.dataLayer.map(x=>Array.from(x)); assert.equal(commands[0][2].analytics_storage,'denied');
 const config=commands.find(x=>x[0]==='config')[2]; assert.equal(config.send_page_view,false); assert.equal(config.allow_google_signals,false); assert.equal(config.allow_ad_personalization_signals,false);
});
test('withdrawal disables tag, deletes GA cookies, unloads vendor code and preserves essential data',()=>{
 const f=fixture(); f.store.set('userInfo','essential'); f.analytics.consent('granted'); f.win.document.cookie='_ga=one'; f.analytics.consent('denied');
 assert.equal(f.win['ga-disable-G-N5KYTFYYG9'],true); assert.equal(f.scripts[0].removed,true); assert.equal(f.reloads(),1); assert.match(f.win.document.cookie,/Max-Age=0/); assert.equal(f.store.get('userInfo'),'essential');
 assert.equal(f.analytics.event('login',{method:'email'}),false);
});
test('persisted opt-out blocks GA across sessions; expired or malformed storage resets to default',()=>{
 const f=fixture(); f.analytics.consent('denied'); const next=fixture({},f.store); next.analytics.page(); assert.equal(next.scripts.length,0);
 for(const value of ['bad',JSON.stringify({version:1,value:'denied',time:0}),JSON.stringify({version:2,value:'denied',time:Date.now()})]) {const x=fixture();x.store.set(CONSENT_KEY,value);assert.equal(x.analytics.preference(),null);x.analytics.page();assert.equal(x.scripts.length,1);}
});
for(const [name,options,change] of [
 ['development',{production:false}],['preview',{deployment:'preview'}],['activation disabled',{enabled:false}],['missing ID',{measurementId:''}],
 ['localhost',{},w=>w.location.hostname='localhost'],['preview hostname',{},w=>w.location.hostname='evolexx-preview.vercel.app'],['admin domain',{},w=>w.location.hostname='admin.evolexx.lk'],['admin path',{},w=>w.location.pathname='/admin/login'],['bot',{},w=>w.navigator.webdriver=true],
]) test(`${name} never loads GA by default or after consent`,()=>{const f=fixture(options);change?.(f.win);f.analytics.page();f.analytics.consent('granted');assert.equal(f.scripts.length,0);});
test('both approved hosts work; SPA pageviews dedupe rerenders but count returning navigation',()=>{
 const f=fixture();f.win.location.hostname='evolexx.lk';f.analytics.consent('granted');f.analytics.page();f.win.location.pathname='/product/private-email@example.com';f.analytics.page();f.analytics.page();f.win.location.pathname='/';f.analytics.page();
 assert.equal(f.events().length,3);assert.equal(f.events()[1][2].page_location,'https://www.evolexx.lk/product/item');
 assert.equal(safePage('/invoice/private-token'),'/private');
});
test('strict e-commerce schema excludes every unrelated field and calculates LKR amounts',()=>{
 const f=fixture();f.analytics.consent('granted');
 for(const name of ['view_item_list','select_item','view_item','add_to_cart','remove_from_cart','view_cart','begin_checkout','add_shipping_info','add_payment_info']) assert.equal(f.analytics.event(name,{ items:[{...item,email:'secret@example.com'}],value:999,currency:'USD',payment_type:'bank_transfer',address:'private',item_list_id:'catalog' }),true);
 const events=f.events().slice(1); for(const [,name,payload] of events) {assert.equal(payload.currency,'LKR');assert.equal(payload.value,2000);assert.equal(payload.items[0].item_id,product._id);assert.equal(payload.items[0].item_brand,'Apple');assert.ok(!JSON.stringify(payload).includes('secret'));if(name==='add_payment_info')assert.equal(payload.payment_type,'bank_transfer');}
 assert.equal(f.analytics.event('unknown',{email:'private'}),false);
});
test('view payload dedup resets on navigation and does not suppress distinct cart actions',()=>{
 const f=fixture();f.analytics.consent('granted');for(let i=0;i<2;i++)f.analytics.event('view_item',{items:[item]},true);for(let i=0;i<2;i++)f.analytics.event('add_to_cart',{items:[item]});
 assert.equal(f.events().filter(x=>x[1]==='view_item').length,1);assert.equal(f.events().filter(x=>x[1]==='add_to_cart').length,2);
 f.win.location.pathname='/cart';f.analytics.page();f.win.location.pathname='/';f.analytics.page();f.analytics.event('view_item',{items:[item]},true);assert.equal(f.events().filter(x=>x[1]==='view_item').length,2);
});
test('search whitelist drops names, addresses, emails, tokens, phone numbers and arbitrary text',()=>{
 for(const term of ['Rahmi Muaz','secret@example.com','0771234567','433 Kandy Road','Bearer token','iphone secret@example.com','https://private.test','iphone 1234567'])assert.equal(safeSearch(term),undefined);
 assert.equal(safeSearch('  iPhone 16 Pro  '),'iphone 16 pro');const f=fixture();f.analytics.consent('granted');f.analytics.event('view_search_results',{search_term:'secret@example.com',result_count:0});assert.equal(f.events().at(-1)[2].search_term,undefined);
});
test('COD/bank purchases require 201, server price and valid items; persistent order ID dedup',()=>{
 for(const method of ['cod','bank_transfer']){
 const f=fixture();f.analytics.consent('granted');const data={...order,paymentMethod:method};assert.equal(f.analytics.purchase(data,500),false);assert.equal(f.analytics.purchase({...data,totalPrice:-1},201),false);assert.equal(f.analytics.purchase(data,201),true);assert.equal(f.analytics.purchase(data,201),false);
 const next=fixture({},f.store);assert.equal(next.analytics.purchase(data,201),false);const payload=f.events().at(-1)[2];assert.equal(payload.order_stage,'placed');assert.equal(payload.transaction_id,order._id);assert.equal(payload.payment_type,method);assert.ok(!JSON.stringify(payload).includes('Private'));assert.ok(!JSON.stringify(payload).includes('secret'));}
});
test('blocked storage, tag errors, malformed data and another tag cannot break the shop',()=>{
 const f=fixture();f.win.localStorage.setItem=()=>{throw new Error('denied');};assert.equal(f.analytics.consent('granted'),false);assert.equal(f.scripts.length,0);
 const x=fixture();x.analytics.consent('granted');x.scripts[0].onerror();assert.equal(x.analytics.event('login',{method:'email'}),false);
 assert.doesNotThrow(()=>x.analytics.purchase(null,201));assert.equal(itemFromProduct({...product,price:-1}),null);
 const y=fixture();y.win.gtag=()=>{};y.analytics.consent('granted');assert.equal(y.scripts.length,0);
});
test('withdrawal remains effective when preference storage starts failing',()=>{
 const f=fixture();f.analytics.consent('granted');f.win.localStorage.setItem=()=>{throw new Error('quota');};assert.equal(f.analytics.consent('denied'),false);assert.equal(f.win['ga-disable-G-N5KYTFYYG9'],true);assert.equal(f.reloads(),0);assert.equal(f.analytics.event('login',{method:'email'}),false);
});

test('campaign overrides forward only fixed source/medium enums and drop all free text',()=>{
 const result=safeCampaign('https://www.evolexx.lk/?utm_source=whatsapp&utm_medium=messaging&utm_campaign=private@example.com&utm_content=0771234567&utm_term=Private+Name&token=secret');
 assert.equal(result.campaign_source,'whatsapp');assert.equal(result.campaign_medium,'messaging');assert.equal(result.campaign_name,'(not set)');assert.ok(!JSON.stringify(result).includes('private'));
 assert.equal(safeCampaign('https://www.evolexx.lk/?utm_source=private@example.com').campaign_source,'(not set)');
});

test('grant after a failed-storage withdrawal restarts the stopped tag safely',()=>{
 const f=fixture();f.analytics.consent('granted');const save=f.win.localStorage.setItem;f.win.localStorage.setItem=()=>{throw new Error('quota');};f.analytics.consent('denied');f.win.localStorage.setItem=save;assert.equal(f.analytics.consent('granted'),true);assert.equal(f.reloads(),1);
});

test('purchase value uses checkout-resolved discounted prices, including variations', async () => {
 const { resolveSelection } = await import('../../backend/utils/productSelection.js');
 const discounted = { ...product, discountPrice: 800, stock: 10 };
 const variable = { ...product, _id: '6975ca688bfcea629f5f52f6', hasVariations: true, variations: [{ attributes: { storage: '128GB' }, price: 1500, discountPrice: 1200, stock: 5 }] };
 const rows = [
  { product: discounted, quantity: 2, price: resolveSelection(discounted, undefined, 2).price },
  { product: variable, quantity: 1, price: resolveSelection(variable, { attributes: { storage: '128GB' } }, 1).price },
 ];
 const f = fixture(); f.analytics.consent('granted');
 assert.equal(f.analytics.purchase({ ...order, orderItems: rows, totalPrice: 2800 }, 201), true);
 const payload = f.events().at(-1)[2]; assert.equal(payload.value, 2800);
 assert.deepEqual(payload.items.map(i => i.price), [800, 1200]);
 assert.equal(payload.shipping, undefined); assert.equal(payload.tax, undefined);
});
test('explicit shipping and tax are separate from merchandise; payable differences do not drop orders', () => {
 for (const paymentMethod of ['cod', 'bank_transfer']) {
  const f = fixture(); f.analytics.consent('granted');
  assert.equal(f.analytics.purchase({ ...order, paymentMethod, totalPrice: 2300, shippingPrice: 250, taxPrice: 50 }, 201), true);
  assert.equal(f.events().at(-1)[2].value, 2000);
  assert.equal(f.events().at(-1)[2].shipping, 250); assert.equal(f.events().at(-1)[2].tax, 50);
 }
 const f = fixture(); f.analytics.consent('granted');
 assert.equal(f.analytics.purchase({ ...order, totalPrice: 2250 }, 201), true);
 assert.equal(f.events().at(-1)[2].value, 2000); assert.equal(f.events().at(-1)[2].shipping, undefined);
});
test('purchase uses saved net prices rather than a changed catalog and omits invalid fee fields', () => {
 const f=fixture(); f.analytics.consent('granted');
 const saved={...order, orderItems:[{product:{...product, price:9000, discountPrice:500},quantity:2,price:800}], totalPrice:1600, shippingPrice:'private@example.com', taxPrice:-5};
 assert.equal(f.analytics.purchase(saved,201),true);const payload=f.events().at(-1)[2];
 assert.equal(payload.value,1600);assert.equal(payload.items[0].price,800);assert.equal(payload.shipping,undefined);assert.equal(payload.tax,undefined);
});
test('cookie config requests fixed 180-day expiry and browsing does not renew stored consent', () => {
 const f=fixture();f.analytics.consent('granted');
 const before=f.store.get(CONSENT_KEY);const config=f.win.dataLayer.map(v=>Array.from(v)).find(v=>v[0]==='config')[2];
 assert.equal(config.cookie_expires,180*86400);assert.equal(config.cookie_update,false);assert.equal(config.cookie_flags,'SameSite=Lax;Secure');
 f.win.location.pathname='/cart';f.analytics.page();f.analytics.event('view_cart',{items:[item]},true);
 assert.equal(f.store.get(CONSENT_KEY),before);
 // A returning page honors the same preference timestamp rather than refreshing it.
 const next=fixture({},f.store);next.analytics.page();assert.equal(next.store.get(CONSENT_KEY),before);
});
test('enabled flag gates consent UI availability independently of hostname checks', () => {
 assert.equal(fixture().analytics.enabled(), true);
 assert.equal(fixture({ enabled: false }).analytics.enabled(), false);
 assert.equal(fixture({ measurementId: '' }).analytics.enabled(), false);
 assert.equal(fixture({ measurementId: 'invalid-id' }).analytics.enabled(), false);
 const preview = fixture(); preview.win.location.hostname = 'preview.vercel.app';
 assert.equal(preview.analytics.enabled(), true);
 assert.equal(preview.analytics.supported(), false);
});

function metaFixture(overrides = {}, store = new Map()) {
 const scripts = []; let reloads = 0; let locked = false; let preLoadQueueLen = 0;
 let cookieStr = ''; const cookieWrites = []; const dispatched = [];
 const win = {
  location: { hostname: 'www.evolexx.lk', protocol: 'https:', pathname: '/', search: '', hash: '', origin: 'https://www.evolexx.lk', reload: () => reloads++ },
  navigator: { webdriver: false },
  localStorage: { getItem: k => store.get(k) || null, setItem: (k, v) => store.set(k, v) },
  document: {
   get cookie() { return cookieStr; },
   set cookie(v) { cookieStr = v; cookieWrites.push(v); },
   referrer: '',
   querySelector: () => null,
   getElementById: id => scripts.find(s => s.id === id) || null,
   createElement: () => ({ dataset: {}, remove() { this.removed = true; scripts.length = 0; } }),
   head: { appendChild: s => scripts.push(s) },
  },
 };
 const drain = () => {
  while (win.fbq?.queue?.length && !locked) {
   execute(win.fbq.queue.shift());
  }
 };
 const execute = (args) => {
  const arr = Array.from(args);
  if (arr[0] === 'consent') {
   if (arr[1] === 'revoke') { locked = true; dispatched.push(arr); return; }
   if (arr[1] === 'grant') { locked = false; dispatched.push(arr); drain(); return; }
  }
  if (locked) {
   win.fbq.queue.push(args);
   return;
  }
  dispatched.push(arr);
 };
 const meta = createMetaPixel({ win, pixelId: '2708545502919190', production: true, deployment: 'production', enabled: true, ...overrides });
 const loadLibrary = () => {
  const scriptEl = scripts[0];
  if (!scriptEl || !win.fbq) return false;
  preLoadQueueLen = win.fbq.queue.length;
  win.fbq.callMethod = function (...a) { execute(a); };
  drain();
  scriptEl.onload?.();
  return true;
 };
 const calls = () => dispatched.slice();
 const tracked = () => dispatched.filter(v => v[0] === 'track');
 const remainingQueue = () => (win.fbq?.queue || []).map(v => Array.from(v));
 return { win, scripts, meta, store, calls, tracked, cookieWrites, reloads: () => reloads, loadLibrary, isLocked: () => locked, preLoadQueueLen: () => preLoadQueueLen, remainingQueue };
}

test('Meta Pixel is disabled by default until explicit marketing opt-in and preserves independent GA4/Meta preferences', () => {
 const store = new Map();
 const ga = fixture({}, store);
 const m = metaFixture({}, store);
 assert.equal(m.meta.preference(), null);
 assert.equal(m.meta.page(), false);
 assert.equal(m.meta.event('view_item', { items: [item] }), false);
 assert.equal(m.meta.purchase(order, 201), false);
 assert.equal(m.scripts.length, 0);
 assert.equal(m.win.fbq, undefined);

 // GA4 opt-out does not block Meta Pixel when marketing is accepted, and vice versa.
 ga.analytics.consent('denied');
 assert.equal(m.meta.consent('granted'), true);
 assert.equal(m.scripts.length, 1);
 assert.equal(m.scripts[0].src, 'https://connect.facebook.net/en_US/fbevents.js');
 assert.equal(m.scripts[0].async, true);
 assert.equal(m.win.fbq.disablePushState, true);
 assert.equal(m.win.fbq.allowDuplicatePageViews, true);
 // Application buffers pending events instead of pushing lock-prone commands to fbq.queue before fbevents.js loads.
 assert.equal(m.win.fbq.queue.length, 0);
 assert.equal(m.loadLibrary(), true);
 assert.equal(m.preLoadQueueLen(), 0);
 assert.equal(m.isLocked(), false);
 assert.equal(m.remainingQueue().length, 0);
 assert.deepEqual(m.calls().slice(0, 2), [
  ['set', 'autoConfig', false, '2708545502919190'],
  ['init', '2708545502919190'],
 ]);
 assert.equal(m.tracked().length, 1);
 assert.equal(m.tracked()[0][1], 'PageView');
 assert.equal(ga.analytics.page(), false);
});

test('Meta Pixel withdrawal revokes consent, deletes _fbp/_fbc cookies, removes script and preserves essential storage', () => {
 const f = metaFixture();
 f.store.set('userInfo', 'essential');
 f.meta.consent('granted');
 f.loadLibrary();
 f.win.document.cookie = '_fbp=fb.1.123; _fbc=fb.1.456; essential=stay';
 assert.equal(f.meta.consent('denied'), true);
 assert.equal(f.reloads(), 1);
 assert.deepEqual(f.calls().at(-1), ['consent', 'revoke']);
 assert.ok(f.cookieWrites.some(c => /_fbp=;Max-Age=0/.test(c)));
 assert.ok(f.cookieWrites.some(c => /_fbc=;Max-Age=0/.test(c)));
 assert.equal(f.store.get('userInfo'), 'essential');
 assert.equal(f.meta.event('add_to_cart', { items: [item] }), false);
});

test('Meta Pixel expires after 180 days, malformed storage fails closed, and failed storage withdrawal still stops tracking', () => {
 for (const value of ['bad', JSON.stringify({ version: 1, value: 'granted', time: 0 }), JSON.stringify({ version: 2, value: 'granted', time: Date.now() })]) {
  const x = metaFixture();
  x.store.set(MARKETING_CONSENT_KEY, value);
  assert.equal(x.meta.preference(), null);
  assert.equal(x.meta.page(), false);
  assert.equal(x.scripts.length, 0);
 }
 const f = metaFixture();
 f.meta.consent('granted');
 f.loadLibrary();
 f.win.localStorage.setItem = () => { throw new Error('quota'); };
 assert.equal(f.meta.consent('denied'), false);
 assert.equal(f.reloads(), 0);
 assert.equal(f.meta.event('add_to_cart', { items: [item] }), false);
});

test('Meta Pixel excludes dev, preview, disabled flag, bad pixel IDs, admin, bots, sensitive routes, query params, hashes, and private referrers', () => {
 for (const [options, change] of [
  [{ production: false }],
  [{ deployment: 'preview' }],
  [{ enabled: false }],
  [{ pixelId: '' }],
  [{ pixelId: 'invalid-id' }],
  [{}, w => { w.location.hostname = 'localhost'; }],
  [{}, w => { w.location.hostname = 'preview.vercel.app'; }],
  [{}, w => { w.location.hostname = 'admin.evolexx.lk'; }],
  [{}, w => { w.location.pathname = '/admin/analytics'; }],
  [{}, w => { w.navigator.webdriver = true; }],
  [{}, w => { w.location.pathname = '/order/6975ca688bfcea629f5f52f5'; }],
  [{}, w => { w.location.pathname = '/invoice/123'; }],
  [{}, w => { w.location.pathname = '/my-orders'; }],
  [{}, w => { w.location.pathname = '/login'; }],
  [{}, w => { w.location.search = '?email=private@example.com'; }],
  [{}, w => { w.location.search = '?token=secret'; }],
  [{}, w => { w.location.hash = '#private'; }],
  [{}, w => { w.document.referrer = 'https://www.evolexx.lk/order/6975ca688bfcea629f5f52f5'; }],
 ]) {
  const f = metaFixture(options);
  f.store.set(MARKETING_CONSENT_KEY, JSON.stringify({ version: 1, value: 'granted', time: Date.now() }));
  change?.(f.win);
  assert.equal(f.meta.page(), false);
  assert.equal(f.scripts.length, 0);
 }
 assert.equal(safeMetaPath('/product/iphone-16'), true);
 assert.equal(safeMetaPath('/order/123'), false);
 assert.equal(safeMetaQuery('?fbclid=IwAR1234567890abcd&utm_source=facebook&utm_medium=paid_social'), true);
 assert.equal(safeMetaQuery('?email=secret@example.com'), false);
 for (const bad of ['?fbclid=0771234567890123', '?fbclid=onlylettersabcdef', '?fbclid=short12', '?utm_campaign=0771234567', '?utm_term=private', '?utm_content=secret', '?category=phones', '?sort=price', '?page=1']) {
  assert.equal(safeMetaQuery(bad), false);
 }
 const approved = metaFixture();
 approved.win.location.search = '?fbclid=IwAR1234567890abcd&utm_source=facebook&utm_medium=paid_social';
 assert.equal(safeMetaContext(approved.win), true);
});

test('Meta Pixel maps standard events with sanitized payloads, deduplicates SPA views and purchases, and blocks historical purchase replay', () => {
 const f = metaFixture();
 f.meta.consent('granted');
 f.loadLibrary();
 assert.equal(f.meta.page(), false); // Dedupes same pathname.
 f.win.location.pathname = '/product/iphone-16';
 assert.equal(f.meta.page(), true);
 assert.equal(f.meta.event('view_item', { items: [{ ...item, email: 'secret@example.com' }] }, true), true);
 assert.equal(f.meta.event('view_item', { items: [item] }, true), false); // Deduped once per path.
 assert.equal(f.meta.event('view_search_results', { search_term: 'secret@example.com' }), true);
 assert.deepEqual(f.tracked().at(-1), ['track', 'Search', {}]);
 assert.equal(f.meta.event('view_search_results', { search_term: '  iPhone 16  ' }), true);
 assert.deepEqual(f.tracked().at(-1), ['track', 'Search', { search_string: 'iphone 16' }]);
 assert.equal(f.meta.event('add_to_cart', { items: [item] }), true);
 assert.equal(f.meta.event('begin_checkout', { items: [item] }, true), true);
 assert.equal(f.meta.event('add_payment_info', { items: [item], payment_type: 'cod' }, true), true);
 assert.equal(f.meta.event('sign_up', { method: 'email' }), true);
 assert.equal(f.meta.event('whatsapp_click'), true);
 assert.equal(f.meta.event('unknown_event', {}), false);

 // Purchase requires 201, valid order ID, and deduplicates across sessions.
 assert.equal(f.meta.purchase(order, 500), false);
 assert.equal(f.meta.purchase({ ...order, totalPrice: -10 }, 201), false);
 assert.equal(f.meta.purchase(order, 201), true);
 assert.equal(f.meta.purchase(order, 201), false);
 const purchaseCall = f.tracked().at(-1);
 assert.equal(purchaseCall[1], 'Purchase');
 assert.deepEqual(purchaseCall[2], {
  content_ids: [product._id],
  contents: [{ id: product._id, quantity: 2, item_price: 1000 }],
  content_type: 'product',
  num_items: 2,
  value: 2000,
  currency: 'LKR',
 });
 assert.deepEqual(purchaseCall[3], { eventID: `purchase_${order._id}` });
 assert.ok(!JSON.stringify(f.tracked()).includes('secret'));
 assert.ok(!JSON.stringify(f.tracked()).includes('Private'));
 assert.ok(JSON.parse(f.store.get(META_PURCHASE_KEY)).includes(order._id));
});

test('already-initialized Meta Pixel revokes consent on sensitive SPA routes and re-grants on return to public routes', () => {
 const f = metaFixture();
 f.meta.consent('granted');
 f.loadLibrary();
 assert.equal(f.tracked().length, 1);
 f.win.location.pathname = '/order/6975ca688bfcea629f5f52f5';
 assert.equal(f.meta.page(), false);
 assert.deepEqual(f.calls().at(-1), ['consent', 'revoke']);
 assert.equal(f.isLocked(), true);
 assert.equal(f.meta.event('whatsapp_click'), false);
 f.win.location.pathname = '/';
 assert.equal(f.meta.page(), true);
 assert.equal(f.isLocked(), false);
 assert.deepEqual(f.calls().slice(-2), [['consent', 'grant'], ['track', 'PageView', {}]]);
});

test('delayed script load handles private routes, round-trips, withdrawal, expiry, errors and stale callbacks without deadlock', () => {
 // Delayed ViewContent on public page flushes in order after script loads.
 const delayed = metaFixture();
 delayed.win.location.pathname = '/product/iphone-16';
 delayed.meta.consent('granted');
 delayed.meta.event('view_item', { items: [item] }, true);
 assert.equal(delayed.calls().length, 0);
 delayed.loadLibrary();
 assert.deepEqual(delayed.calls().map(c => c[0]), ['set', 'init', 'track', 'track']);
 assert.deepEqual(delayed.tracked().map(t => t[1]), ['PageView', 'ViewContent']);

 // In-flight withdrawal cancels pending events; even a manually invoked stale onload cannot restart Meta.
 const withdrawn = metaFixture();
 withdrawn.meta.consent('granted');
 const savedOnload = withdrawn.scripts[0].onload;
 assert.equal(withdrawn.meta.consent('denied'), true);
 assert.equal(withdrawn.scripts.length, 0);
 assert.equal(withdrawn.win.fbq.queue.length, 0);
 withdrawn.win.fbq.callMethod = (...a) => withdrawn.calls().push(a);
 savedOnload?.();
 assert.equal(withdrawn.calls().length, 0);

 // Navigating to a private route before fbevents.js loads discards pending events and skips init on private route,
 // then later returning to a public route initializes once cleanly without any lock.
 const priv = metaFixture();
 priv.meta.consent('granted');
 priv.win.location.pathname = '/order/6975ca688bfcea629f5f52f5';
 assert.equal(priv.meta.page(), false);
 priv.loadLibrary();
 assert.equal(priv.calls().length, 0);
 assert.equal(priv.isLocked(), false);
 priv.win.location.pathname = '/';
 assert.equal(priv.meta.page(), true);
 assert.deepEqual(priv.calls().map(c => c[0]), ['set', 'init', 'track']);

 // Round-trip public -> private -> public ALL before script load discards stale pre-private events.
 const rt = metaFixture();
 rt.win.location.pathname = '/product/iphone-16';
 rt.meta.consent('granted');
 rt.meta.event('view_item', { items: [item] }, true);
 rt.win.location.pathname = '/order/6975ca688bfcea629f5f52f5';
 assert.equal(rt.meta.page(), false);
 rt.win.location.pathname = '/';
 assert.equal(rt.meta.page(), true);
 rt.loadLibrary();
 assert.deepEqual(rt.calls().map(c => c[0]), ['set', 'init', 'track']);
 assert.equal(rt.tracked().length, 1);
 assert.equal(rt.tracked()[0][1], 'PageView');

 // Mid-session expiry before script loads stops cleanly without init.
 const preExp = metaFixture();
 preExp.meta.consent('granted');
 preExp.store.set(MARKETING_CONSENT_KEY, JSON.stringify({ version: 1, value: 'granted', time: Date.now() - 181 * 86400000 }));
 preExp.loadLibrary();
 assert.equal(preExp.calls().length, 0);

 // Mid-session expiry after load: event stops without reload, page() reloads.
 const exp = metaFixture();
 exp.meta.consent('granted');
 exp.loadLibrary();
 exp.win.document.cookie = '_fbp=fb.1.999';
 exp.store.set(MARKETING_CONSENT_KEY, JSON.stringify({ version: 1, value: 'granted', time: Date.now() - 181 * 86400000 }));
 assert.equal(exp.meta.event('add_to_cart', { items: [item] }), false);
 assert.equal(exp.reloads(), 0);
 assert.ok(exp.cookieWrites.some(c => /_fbp=;Max-Age=0/.test(c)));
 assert.equal(exp.meta.page(), false);
 assert.equal(exp.reloads(), 1);

 // Script load failure clears state cleanly and blocks stale callbacks.
 const failedScript = metaFixture();
 failedScript.meta.consent('granted');
 const staleLoad = failedScript.scripts[0].onload;
 failedScript.scripts[0].onerror();
 staleLoad?.();
 assert.equal(failedScript.calls().length, 0);
 assert.equal(failedScript.meta.event('add_to_cart', { items: [item] }), false);

 // Throwing fbq.callMethod is contained safely without breaking callers.
 const broken = metaFixture();
 broken.meta.consent('granted');
 broken.loadLibrary();
 broken.win.fbq.callMethod = () => { throw new Error('Meta boom'); };
 assert.doesNotThrow(() => broken.meta.event('add_to_cart', { items: [item] }));
 assert.equal(broken.meta.event('add_to_cart', { items: [item] }), false);
});

test('fitMetaPayload keeps GET URLs under conservative CSP ceiling without truncating item arrays or altering totals', () => {
 const win = { location: { href: 'https://www.evolexx.lk/checkout' }, document: { referrer: '' } };
 const makeItems = count => Array.from({ length: count }, (_, i) => ({
  item_id: `6975ca688bfcea629f5f52${String(i).padStart(2, '0')}`,
  item_name: 'Phone',
  category: 'Phones',
  price: 1000,
  quantity: 1,
 }));

 const small = {
  content_ids: makeItems(1).map(i => i.item_id),
  contents: [{ id: makeItems(1)[0].item_id, quantity: 1, item_price: 1000 }],
  content_type: 'product',
  num_items: 1,
  value: 1000,
  currency: 'LKR',
 };
 const fittedSmall = fitMetaPayload(win, small);
 assert.deepEqual(fittedSmall, small);

 const medItems = makeItems(20);
 const medium = {
  content_ids: medItems.map(i => i.item_id),
  contents: medItems.map(i => ({ id: i.item_id, quantity: 1, item_price: 1000 })),
  content_type: 'product',
  num_items: 20,
  value: 20000,
  currency: 'LKR',
 };
 const fittedMedium = fitMetaPayload(win, medium);
 assert.equal('contents' in fittedMedium, false);
 assert.equal(fittedMedium.content_ids.length, 20);
 assert.equal(fittedMedium.num_items, 20);
 assert.equal(fittedMedium.value, 20000);
 assert.equal(fittedMedium.currency, 'LKR');
 assert.ok(estimateMetaGetLength(win, fittedMedium) < 1900);

 const largeItems = makeItems(50);
 const large = {
  content_ids: largeItems.map(i => i.item_id),
  contents: largeItems.map(i => ({ id: i.item_id, quantity: 1, item_price: 1000 })),
  content_type: 'product',
  num_items: 50,
  value: 50000,
  currency: 'LKR',
 };
 const fittedLarge = fitMetaPayload(win, large);
 assert.equal('contents' in fittedLarge, false);
 assert.equal('content_ids' in fittedLarge, false);
 assert.equal('content_type' in fittedLarge, false);
 assert.deepEqual(fittedLarge, { num_items: 50, value: 50000, currency: 'LKR' });
 assert.ok(estimateMetaGetLength(win, fittedLarge) < 1900);
});

test('Meta Pixel opt-out mode operates behind feature flag, preserves previous decline, and cleans cookies on opt-out', () => {
 assert.equal(metaFixture().meta.consentMode(), 'opt-in');
 assert.equal(metaFixture().meta.consented(), false);

 // Opt-out mode loads automatically on approved public routes when unset and saves granted without extra reload.
 const optOut = metaFixture({ consentMode: 'opt-out' });
 assert.equal(optOut.meta.consentMode(), 'opt-out');
 assert.equal(optOut.meta.consented(), true);
 assert.equal(optOut.meta.page(), true);
 optOut.loadLibrary();
 assert.deepEqual(optOut.calls().slice(0, 2), [['set', 'autoConfig', false, '2708545502919190'], ['init', '2708545502919190']]);
 assert.equal(optOut.tracked()[0][1], 'PageView');
 assert.equal(optOut.meta.consent('granted'), true);
 assert.equal(optOut.reloads(), 0);

 // Opting out stops Meta, deletes _fbp/_fbc, reloads, and stays off across future sessions.
 optOut.win.document.cookie = '_fbp=fb.1.111; _fbc=fb.1.222; essential=stay';
 assert.equal(optOut.meta.consent('denied'), true);
 assert.equal(optOut.reloads(), 1);
 assert.ok(optOut.cookieWrites.some(c => /_fbp=;Max-Age=0/.test(c)));
 assert.ok(optOut.cookieWrites.some(c => /_fbc=;Max-Age=0/.test(c)));
 assert.equal(optOut.meta.consented(), false);

 // Previous marketing decline is NEVER overridden even when consentMode is opt-out.
 const nextSession = metaFixture({ consentMode: 'opt-out' }, optOut.store);
 assert.equal(nextSession.meta.preference(), 'denied');
 assert.equal(nextSession.meta.consented(), false);
 assert.equal(nextSession.meta.page(), false);
 assert.equal(nextSession.scripts.length, 0);
 assert.equal(nextSession.win.fbq, undefined);

 // Sensitive routes remain excluded in opt-out mode.
 const privOptOut = metaFixture({ consentMode: 'opt-out' });
 privOptOut.win.location.pathname = '/order/6975ca688bfcea629f5f52f5';
 assert.equal(privOptOut.meta.page(), false);
 assert.equal(privOptOut.scripts.length, 0);
});

test('checkoutPreference reports version, mode, status and valid timestamp without inventing consent', () => {
 const f = metaFixture();
 assert.deepEqual(f.meta.checkoutPreference(), { version: 1, mode: 'opt-in', status: 'unset', updatedAt: null });

 f.meta.consent('granted');
 const granted = f.meta.checkoutPreference();
 assert.equal(granted.version, 1);
 assert.equal(granted.mode, 'opt-in');
 assert.equal(granted.status, 'granted');
 assert.equal(typeof granted.updatedAt, 'number');

 const optOut = metaFixture({ consentMode: 'opt-out' });
 assert.deepEqual(optOut.meta.checkoutPreference(), { version: 1, mode: 'opt-out', status: 'unset', updatedAt: null });
 optOut.meta.consent('denied');
 const declined = optOut.meta.checkoutPreference();
 assert.equal(declined.status, 'denied');
 assert.equal(declined.mode, 'opt-out');

 // Expired timestamps revert to unset.
 optOut.store.set(MARKETING_CONSENT_KEY, JSON.stringify({ version: 1, value: 'granted', time: Date.now() - 181 * 86400000 }));
 assert.deepEqual(optOut.meta.checkoutPreference(), { version: 1, mode: 'opt-out', status: 'unset', updatedAt: null });
});
