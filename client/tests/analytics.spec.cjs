const { test, expect } = require('@playwright/test');
const fs = require('node:fs');
const path = require('node:path');
let build, disabledBuild, optOutBuild, capiDisclosedBuild;
test.beforeAll(() => {
 const viteBin = path.join(path.dirname(require.resolve('vite/package.json')), 'bin/vite.js');
 const runBuild = (outDir, enabled, extra = {}) => require('node:child_process').execFileSync(process.execPath, [viteBin, 'build', '--outDir', outDir], {
  cwd: path.resolve(__dirname, '..'),
  env: { ...process.env, VERCEL_ENV: 'production', REACT_APP_ANALYTICS_ENABLED: enabled, REACT_APP_GA_MEASUREMENT_ID: 'G-N5KYTFYYG9', REACT_APP_CLOUDFLARE_WEB_ANALYTICS_TOKEN: 'a'.repeat(32), REACT_APP_META_PIXEL_ID: '2708545502919190', REACT_APP_META_PIXEL_ENABLED: enabled, ...extra },
  stdio: 'pipe',
 });
 build = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'evolexx-ga4-tests-'));
 disabledBuild = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'evolexx-ga4-disabled-'));
 optOutBuild = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'evolexx-meta-optout-'));
 capiDisclosedBuild = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'evolexx-meta-capi-disclosed-'));
 runBuild(build, 'true');
 runBuild(disabledBuild, 'false');
 runBuild(optOutBuild, 'true', { REACT_APP_META_PIXEL_CONSENT_MODE: 'opt-out' });
 runBuild(capiDisclosedBuild, 'true', { REACT_APP_META_CAPI_ENABLED: 'true' });
});
test.afterAll(() => {
 if (build) fs.rmSync(build, { recursive: true, force: true });
 if (disabledBuild) fs.rmSync(disabledBuild, { recursive: true, force: true });
 if (optOutBuild) fs.rmSync(optOutBuild, { recursive: true, force: true });
 if (capiDisclosedBuild) fs.rmSync(capiDisclosedBuild, { recursive: true, force: true });
});
const product = { _id: '6975ca688bfcea629f5f52f4', name: 'Fixture phone', slug: 'fixture-phone', category: 'Electronics', price: 1000, stock: 3, images: ['/logo192.png'], reviews: [], details: { brand: 'Apple' }, description: 'Fixture description', variations: [] };
const user = { _id: '6975ca688bfcea629f5f52f1', name: 'Private Shopper', email: 'private@example.com', token: 'user-session' };
const origin = 'https://www.evolexx.lk';
const consentKey = 'evolexx.analytics-consent.v1';
const marketingKey = 'evolexx.marketing-consent.v1';
const headers = Object.fromEntries(require('../vercel.json').headers.find(h=>h.source==='/(.*)').headers.map(h=>[h.key,h.value]));
const mime = { '.js':'application/javascript', '.css':'text/css', '.png':'image/png', '.svg':'image/svg+xml', '.ico':'image/x-icon', '.html':'text/html' };
const metaMockScript = `(() => {
 if (!window.fbq) return;
 let locked = false;
 const exec = (a) => {
  const args = Array.from(a);
  if (args[0] === 'consent') {
   if (args[1] === 'revoke') { locked = true; window.__recordMeta(args); return; }
   if (args[1] === 'grant') { locked = false; window.__recordMeta(args); drain(); return; }
  }
  if (locked) { window.fbq.queue.push(a); return; }
  window.__recordMeta(args);
 };
 const drain = () => { while (window.fbq.queue && window.fbq.queue.length && !locked) exec(window.fbq.queue.shift()); };
 window.fbq.callMethod = (...args) => exec(args);
 drain();
})();`;
// Every request is intercepted. Approved host names here are virtual origins served
// from client/build, not the real storefront. The Google tag is a local recorder.
async function setup(page, options = {}) {
 const rootDir = options.rootDir || build;
 const state = { tags: 0, metaTags: 0, traffic: 0, writes: 0, hits: [], metaHits: [], prefSyncCalls: [], errors: [], cart: [{ _id:'6975ca688bfcea629f5f52f2', product, quantity:1 }], ...options };
 await page.addInitScript(() => Object.defineProperty(navigator,'webdriver',{get:()=>false}));
 await page.exposeFunction('__recordAnalytics', command => state.hits.push(command));
 await page.exposeFunction('__recordMeta', command => state.metaHits.push(command));
 page.on('pageerror', e=>state.errors.push(e.message));
 await page.route('**/*', async route => {
  const request=route.request(), url=new URL(request.url());
  if (url.hostname==='www.googletagmanager.com') {
   state.tags++;
   return route.fulfill({contentType:'application/javascript',body:`(() => { const record = c => { const a=Array.from(c); if(a[0]==='event') window.__recordAnalytics(a); }; const q=window.dataLayer; q.forEach(record); const push=q.push.bind(q); q.push=function(c){record(c);return push(c);}; })();`});
  }
  if (url.hostname==='connect.facebook.net') {
   state.metaTags++;
   return route.fulfill({contentType:'application/javascript',body:metaMockScript});
  }
  if (url.hostname==='www.facebook.com') {
   state.metaHits.push(['network', url.pathname]);
   return route.fulfill({status:204,body:''});
  }
  if (url.hostname==='static.cloudflareinsights.com') {
   state.traffic++;
   return route.fulfill({contentType:'application/javascript',headers:{'access-control-allow-origin':'*'},body:''});
  }
  if (!['www.evolexx.lk','evolexx.lk','localhost','preview.vercel.app','admin.evolexx.lk'].includes(url.hostname)) return route.abort();
  const p=url.pathname;
  if(p.startsWith('/api/')) {
   let status=200,json=[];
   if(p.endsWith('/me')) {
    status=state.loggedIn?200:401;
    json=state.loggedIn?(state.accountMarketingConsent?{...user,marketingConsent:state.accountMarketingConsent}:user):{message:'Sign in'};
   }
   else if(p==='/api/users/marketing-preference'&&request.method()==='PUT') {
    state.prefSyncCalls.push(request.postDataJSON());
    status=state.failPrefSync?500:200;
    json=state.failPrefSync?{message:'Sync failed'}:{status:request.postDataJSON().status};
   }
   else if(p.endsWith('/hero-video')) json={enabled:false};
   else if(p==='/api/users/cart') {if(request.method()==='DELETE')state.cart=[];if(request.method()==='POST')state.cart=[{_id:'6975ca688bfcea629f5f52f2',product,quantity:request.postDataJSON().quantity}];json=state.cart;}
   else if(p.startsWith('/api/users/cart/')) {state.cart=[];json=[];}
   else if(p==='/api/users/login'||(p==='/api/users'&&request.method()==='POST'))json={requiresVerification:true,challengeId:'6975ca688bfcea629f5f52f3'};
   else if(p==='/api/users/verify-email'){state.loggedIn=true;json=user;}
   else if(p==='/api/upload/bank-transfer-proof')json={fileUrl:'6975ca688bfcea629f5f52f8'};
   else if(p==='/api/orders'&&request.method()==='POST') {
    state.writes++;status=state.failOrder?503:201;
    state.order={_id:'6975ca688bfcea629f5f52f5',orderNumber:'OID-FIXTURE',createdAt:new Date().toISOString(),orderItems:[{product,name:product.name,quantity:1,price:1000}],totalPrice:1000,paymentMethod:request.postDataJSON().paymentMethod,shippingAddress:request.postDataJSON().shippingAddress,status:'pending'};
    json=state.failOrder?{message:'Fixture failure'}:state.order;
   } else if(p.startsWith('/api/orders/'))json=state.order;
   else if(p.includes('/products/p/'))json=p.endsWith('fixture-phone-2')?{...product,_id:'6975ca688bfcea629f5f52f9',slug:'fixture-phone-2',name:'Second phone'}:product;
   else if(p.startsWith('/api/products'))json=url.searchParams.get('query')?.includes('@')?[]:[product];
   return route.fulfill({status,json});
  }
  let filename=path.join(rootDir,p==='/'?'index.html':p);
  if(!filename.startsWith(rootDir+path.sep))return route.abort();
  if(!fs.existsSync(filename)||fs.statSync(filename).isDirectory())filename=path.join(rootDir,'index.html');
  return route.fulfill({status:200,body:fs.readFileSync(filename),contentType:mime[path.extname(filename)]||'application/octet-stream',headers:filename.endsWith('index.html')?headers:{}});
 });
 return state;
}
const named=(state,name)=>state.hits.filter(x=>x[1]===name);
const metaTracked=(state,name)=>state.metaHits.filter(x=>x[0]==='track'&&x[1]===name);
async function openPreferences(page){
 const dialog=page.getByRole('dialog',{name:'Cookie & privacy preferences'});
 if(!(await dialog.isVisible()))await page.getByRole('button',{name:'Cookie settings',exact:true}).click();
 return dialog;
}
async function setSwitch(page,testId,target){
 const sw=page.getByTestId(testId);
 const checked=(await sw.getAttribute('aria-checked'))==='true';
 if(checked!==target)await sw.click();
}
async function savePreferences(page,{ga,meta}={}){
 await openPreferences(page);
 if(typeof ga==='boolean')await setSwitch(page,'analytics-toggle',ga);
 if(typeof meta==='boolean')await setSwitch(page,'marketing-toggle',meta);
 await page.getByTestId('save-cookie-preferences').click();
}
async function accept(page){ await savePreferences(page,{ga:true}); }
async function optOutAnalytics(page){ await savePreferences(page,{ga:false}); }
async function acceptMarketing(page){ await savePreferences(page,{meta:true}); }
async function withdrawMarketing(page){ await savePreferences(page,{meta:false}); }
async function navigate(page,route){await page.evaluate(p=>{history.pushState({},'',p);window.dispatchEvent(new PopStateEvent('popstate'));},route);}
async function shipping(page){for(const [id,value] of Object.entries({fullName:'Private Shopper',email:'private@example.com',phone:'0771234567',address:'Private Street',city:'Colombo',postalCode:'00100'}))await page.locator('#'+id).fill(value);}
function privateFree(state){const text=JSON.stringify(state.hits);for(const value of ['private@example.com','Private Shopper','0771234567','Private Street','secret-token','receipt.pdf','bankTransferProof','user-session'])expect(text).not.toContain(value);}

test('auto-loads GA4 without clicking accept; SPA URLs are sanitized; opt-out stops tracking and persists',async({page})=>{
 const state=await setup(page);
 await page.goto(origin+'/?email=private@example.com&utm_campaign=secret-token#private');
 await expect(page.getByRole('dialog',{name:'Cookie & privacy preferences'})).toBeHidden();
 await expect.poll(()=>state.traffic).toBe(1);
 await expect.poll(()=>named(state,'page_view').length).toBe(1);expect(state.tags).toBe(1);
 await navigate(page,'/product/fixture-phone?token=secret-token');
 await expect.poll(()=>named(state,'view_item').length).toBe(1);expect(named(state,'page_view').at(-1)[2].page_location).toBe(origin+'/product/item');
 await navigate(page,'/cart');await expect.poll(()=>named(state,'page_view').length).toBe(3);expect(state.tags).toBe(1);privateFree(state);
 await optOutAnalytics(page);
 await expect.poll(()=>page.evaluate(k=>JSON.parse(localStorage.getItem(k)).value,consentKey)).toBe('denied');
 await page.waitForLoadState();await page.reload();expect(state.tags).toBe(1);
 await accept(page);await expect.poll(()=>state.tags).toBe(2);expect(state.errors).toEqual([]);
});
for(const host of ['http://localhost:4173','https://preview.vercel.app','https://admin.evolexx.lk'])test(`tracking excluded at ${host}`,async({page})=>{
 const state=await setup(page);await page.goto(host+'/');await accept(page);await page.reload();expect(state.tags).toBe(0);expect(state.hits).toEqual([]);
});
for(const mode of ['login','register'])test(`${mode} sends one event only after email verification without clicking accept`,async({page})=>{
 const state=await setup(page);await page.goto(origin+'/'+mode);
 if(mode==='register'){await page.locator('form #name').fill('Private Shopper');await page.locator('#confirmPassword').fill('test-password-long');}
 await page.locator('form #email').fill('private@example.com');await page.locator('form #password').fill('test-password-long');await page.locator('form button[type=submit]').click();
 await expect(page.locator('#verification-code')).toBeVisible();expect(named(state,mode==='login'?'login':'sign_up')).toHaveLength(0);
 await page.locator('#verification-code').fill('123456');await page.locator('form button[type=submit]').click();
 await expect.poll(()=>named(state,mode==='login'?'login':'sign_up').length).toBe(1);privateFree(state);expect(state.errors).toEqual([]);
});
for(const method of ['cod','bank_transfer'])test(`${method} checkout sends one placed-order purchase after success without clicking accept; reload does not duplicate`,async({page})=>{
 const state=await setup(page,{loggedIn:true});await page.goto(origin+'/checkout');await shipping(page);
 expect(state.traffic).toBe(0);
 if(method==='bank_transfer')await page.locator('label[for="bank_transfer"]').click();
 await page.getByRole('button',{name:'Place Order',exact:true}).click();
 if(method==='bank_transfer'){
  expect(named(state,'purchase')).toHaveLength(0);await page.locator('#transferProof').setInputFiles({name:'receipt.pdf',mimeType:'application/pdf',buffer:Buffer.from('%PDF-1.4 local fixture')});await page.getByRole('button',{name:'Confirm Transfer'}).click();
 }
 await expect.poll(()=>named(state,'purchase').length).toBe(1);expect(state.writes).toBe(1);
 const purchase=named(state,'purchase')[0][2];expect(purchase).toMatchObject({currency:'LKR',value:1000,payment_type:method,order_stage:'placed',transaction_id:'6975ca688bfcea629f5f52f5'});
 for(const event of ['begin_checkout','add_shipping_info','add_payment_info'])expect(named(state,event)).toHaveLength(1);
 await expect(page).toHaveURL(/\/order\//);await page.reload();await expect(page.getByText('Order Placed',{exact:true})).toBeVisible();expect(named(state,'purchase')).toHaveLength(1);privateFree(state);expect(state.errors).toEqual([]);
});
test('failed checkout and opted-out success never send a purchase; shopping still works',async({page})=>{
 const state=await setup(page,{loggedIn:true,failOrder:true});await page.goto(origin+'/checkout');await shipping(page);await page.getByRole('button',{name:'Place Order',exact:true}).click();
 await expect(page.getByText('Fixture failure')).toBeVisible();expect(named(state,'purchase')).toHaveLength(0);expect(state.cart).toHaveLength(1);
 await optOutAnalytics(page);await page.waitForLoadState();
 state.failOrder=false;await shipping(page);await page.getByRole('button',{name:'Place Order',exact:true}).click();await expect(page).toHaveURL(/\/order\//);expect(state.writes).toBe(2);expect(named(state,'purchase')).toHaveLength(0);
});
test('cart, product clicks and custom contact events use safe payloads without clicking accept',async({page})=>{
 const state=await setup(page,{loggedIn:true});await page.goto(origin+'/');
 await page.locator('.product-card').first().click();await expect.poll(()=>named(state,'select_item').length).toBe(1);
 await page.getByRole('button',{name:'ADD TO CART',exact:true}).click();await expect.poll(()=>named(state,'add_to_cart').length).toBe(1);
 await navigate(page,'/cart');await expect.poll(()=>named(state,'view_cart').length).toBeGreaterThan(0);
 await page.getByRole('button',{name:'Remove',exact:true}).click();
 await expect.poll(()=>named(state,'remove_from_cart').length).toBe(1);
 // Click real contact/WhatsApp links without following the external destination.
 await page.evaluate(()=>{const a=document.createElement('a');a.href='https://wa.me/0771234567?text=private@example.com';a.onclick=e=>e.preventDefault();document.body.append(a);a.click();a.href='mailto:private@example.com';a.click();a.remove();});
 await expect.poll(()=>named(state,'whatsapp_click').length).toBe(1);expect(named(state,'contact_click')).toHaveLength(1);privateFree(state);expect(state.errors).toEqual([]);
});

test('search reports safe terms, zero results and product selection without free-text PII or clicking accept',async({page})=>{
 const state=await setup(page);await page.goto(origin+'/');
 await page.getByRole('button',{name:'Open search'}).click();await page.getByPlaceholder('Search...', {exact:true}).fill('private@example.com');
 await expect.poll(()=>named(state,'view_search_results').length).toBe(1);expect(named(state,'view_search_results')[0][2]).toMatchObject({result_count:0,search_term_redacted:true});
 await page.getByPlaceholder('Search...', {exact:true}).fill('iphone 16');await expect.poll(()=>named(state,'view_search_results').length).toBe(2);
 expect(named(state,'view_search_results')[1][2].search_term).toBe('iphone 16');
 await page.locator('.search-suggestions-dropdown').getByText('Fixture phone').click();await expect.poll(()=>named(state,'select_item').length).toBe(1);expect(named(state,'select_item')[0][2].item_list_id).toBe('search');privateFree(state);
});
test('opt-out propagates across tabs and mobile preference controls fit the viewport',async({page,context})=>{
 await page.setViewportSize({width:390,height:844});const state=await setup(page);await page.goto(origin+'/');
 const dialog=page.getByRole('dialog',{name:'Cookie & privacy preferences'});await expect(dialog).toBeHidden();
 await page.getByRole('button',{name:'Cookie settings',exact:true}).click();await expect(dialog).toBeVisible();
 const box=await dialog.boundingBox();expect(box.x).toBeGreaterThanOrEqual(0);expect(box.x+box.width).toBeLessThanOrEqual(390);
 expect(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth)).toBe(true);
 await expect.poll(()=>state.tags).toBe(1);const other=await context.newPage();const second=await setup(other);await other.goto(origin+'/');await expect.poll(()=>second.tags).toBe(1);
 await optOutAnalytics(page);
 await expect.poll(()=>other.evaluate(k=>JSON.parse(localStorage.getItem(k)).value,consentKey)).toBe('denied');
 await expect.poll(()=>other.evaluate(()=>!!window.gtag)).toBe(false);
 await other.reload();expect(second.tags).toBe(1);expect(state.errors).toEqual([]);await other.close();
});

test('changing product/category routes does not count stale data as a new view',async({page})=>{
 const state=await setup(page);await page.goto(origin+'/product/fixture-phone');
 await expect.poll(()=>named(state,'view_item').length).toBe(1);await navigate(page,'/product/fixture-phone-2');
 await expect(page.getByRole('heading',{name:'Second phone'})).toBeVisible();await expect.poll(()=>named(state,'view_item').length).toBe(2);
 expect(named(state,'view_item').map(x=>x[2].items[0].item_id)).toEqual([product._id,'6975ca688bfcea629f5f52f9']);
 await navigate(page,'/category/electronics');await expect.poll(()=>named(state,'view_item_list').filter(x=>x[2].item_list_id==='category').length).toBe(1);
 await navigate(page,'/category/mobile-accessories');await expect.poll(()=>named(state,'view_item_list').filter(x=>x[2].item_list_id==='category').length).toBe(2);
 expect(state.errors).toEqual([]);
});

test('privacy policy describes verified payment, hashing, providers and separate retention periods', async ({page}) => {
 await setup(page);await page.setViewportSize({width:390,height:844});await page.goto(origin+'/privacy-policy');
 await optOutAnalytics(page);
 const content=page.locator('.legal-content');await expect(content).toBeVisible();
 await expect(content.getByRole('link',{name:'evolexxlk@gmail.com',exact:true})).toHaveAttribute('href','mailto:evolexxlk@gmail.com');
 for(const text of ['Cash on Delivery (COD) and Bank Transfer','salted bcrypt hash','Vercel and Railway','MongoDB Atlas','Cloudinary','Resend','Third-party courier services','country/region','two months','180 days','does not log or store IP addresses','at least 18 years old to purchase','separate from general website browsing','433/1, Kandy Road, Beligammana, Mawanella, Sri Lanka','+94 75 603 1924'])await expect(content).toContainText(text);
 for(const text of ['retained for 7 years','under 16 years','Business Partners','constitutes acceptance'])await expect(content).not.toContainText(text);
 await expect(content.getByRole('link',{name:'how Google uses information from sites and apps that use its services'})).toHaveAttribute('href','https://policies.google.com/technologies/partner-sites');
 await expect(content).toContainText('Meta Platforms (Meta Pixel)');
 await expect(content.getByRole('link',{name:"Meta's privacy policy"})).toHaveAttribute('href','https://www.facebook.com/privacy/policy/');
 await expect(content).not.toContainText('Conversions API');
 expect(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth)).toBe(true);
});
test('opt-out deletes actual browser GA cookies without removing the essential session cookie', async ({page,context}) => {
 const state=await setup(page);await page.goto(origin+'/');await expect.poll(()=>state.tags).toBe(1);
 // Seed browser cookies to test our deletion code, not to simulate Google expiry behavior.
 await context.addCookies([
  {name:'_ga',value:'fixture',domain:'.evolexx.lk',path:'/',secure:true,expires:Math.floor(Date.now()/1000)+180*86400},
  {name:'_ga_N5KYTFYYG9',value:'fixture',domain:'.evolexx.lk',path:'/',secure:true,expires:Math.floor(Date.now()/1000)+180*86400},
  {name:'essential_fixture',value:'session',url:origin,secure:true,httpOnly:true},
 ]);
 await optOutAnalytics(page);
 await expect.poll(async()=> (await context.cookies(origin)).filter(c=>c.name.startsWith('_ga')).length).toBe(0);
 expect((await context.cookies(origin)).some(c=>c.name==='essential_fixture')).toBe(true);
});

test('terms match purchasing eligibility, implemented payments and confirmed address', async ({page}) => {
 const state=await setup(page);await page.setViewportSize({width:390,height:844});await page.goto(origin+'/terms');
 const content=page.locator('.legal-content');await expect(content).toBeVisible();
 for(const text of ['at least 18 years old to purchase','separate from general website browsing','Website analytics and opt-out choices are explained','Cash on Delivery (COD)','Bank Transfer','Payment remains subject to verification','433/1, Kandy Road, Beligammana, Mawanella, Sri Lanka'])await expect(content).toContainText(text);
 for(const text of ['Credit and Debit Cards','Visa','MasterCard','American Express','credit card information'])await expect(content).not.toContainText(text);
 await expect(content.getByRole('link',{name:'Privacy Policy',exact:true})).toHaveAttribute('href','/privacy-policy');
 await expect.poll(()=>state.tags).toBe(1);expect(state.errors).toEqual([]);
 expect(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth)).toBe(true);
});

test('contact page uses confirmed details and does not pretend to submit messages', async ({page}) => {
 const state=await setup(page);const writes=[];
 page.on('request',request=>{if(['POST','PUT','PATCH','DELETE'].includes(request.method()))writes.push(request.url());});
 await page.setViewportSize({width:390,height:844});await page.goto(origin+'/contact');
 const content=page.locator('.legal-container');
 await expect(content).toContainText('433/1, Kandy Road, Beligammana, Mawanella, Sri Lanka');
 await expect(content).toContainText('Online message submission is currently unavailable');
 await expect(content).toContainText('clicking the link does not send a message');
 for(const text of ['+94 76 555 6598','rahmimuaz10@gmail.com','Thank you for your message'])await expect(content).not.toContainText(text);
 await expect(content.locator('form, input, textarea, button[type="submit"]')).toHaveCount(0);
 await expect(content.getByRole('link',{name:'Email EVOLEXX',exact:true})).toHaveAttribute('href','mailto:evolexxlk@gmail.com');
 await expect(content.getByRole('link',{name:'Call EVOLEXX',exact:true})).toHaveAttribute('href','tel:+94756031924');
 await expect.poll(()=>state.tags).toBe(1);expect(writes).toEqual([]);expect(state.errors).toEqual([]);
 expect(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth)).toBe(true);
});
test('refund policy reflects approved payout methods, verification and processing target', async ({page}) => {
 const state=await setup(page);await page.setViewportSize({width:390,height:844});await page.goto(origin+'/refund-policy');
 const content=page.locator('.legal-content');
 for(const text of ['Cash on Delivery (COD) and Bank Transfer','Refunds are made by bank transfer',"verified original payer's bank account",'order ID and proof of purchase','inspect the product where applicable','7–10 working days after approval','subject to applicable consumer protection requirements','securely request only the bank details necessary','Nothing in this policy limits your rights','433/1, Kandy Road, Beligammana, Mawanella, Sri Lanka','14 days','48 hours'])await expect(content).toContainText(text);
 for(const text of ['Credit/Debit Card','same payment method','Return Authorization Number','7-10 business days','5-7 business days'])await expect(content).not.toContainText(text);
 await expect.poll(()=>state.tags).toBe(1);expect(state.errors).toEqual([]);
 expect(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth)).toBe(true);
});
test('disabled analytics build hides consent banner and cookie settings across storefront pages', async ({page}) => {
 const state=await setup(page,{rootDir:disabledBuild,loggedIn:true});
 for(const route of ['/','/cart','/checkout','/login','/contact']){
  await page.goto(origin+route);
  await expect(page.getByRole('dialog',{name:'Cookie & privacy preferences'})).toHaveCount(0);
  await expect(page.getByRole('button',{name:'Cookie settings'})).toHaveCount(0);
 }
  expect(state.tags).toBe(0);expect(state.metaTags).toBe(0);expect(state.hits).toEqual([]);expect(state.metaHits).toEqual([]);expect(state.errors).toEqual([]);
});

test('Meta Pixel stays off before marketing opt-in, initializes once on consent, tracks sanitized events and COD/bank purchases, and excludes sensitive URLs', async ({page, context, browser}) => {
 const state=await setup(page,{loggedIn:true});
 await page.goto(origin+'/');
 await expect.poll(()=>state.tags).toBe(1);
 expect(state.metaTags).toBe(0);expect(state.metaHits).toEqual([]);
 expect((await context.cookies(origin)).filter(c=>c.name==='_fbp'||c.name==='_fbc')).toHaveLength(0);

 // GA4 opted out independently still lets Meta Pixel run once marketing is opted in.
 await optOutAnalytics(page);
 await page.waitForLoadState();
 await acceptMarketing(page);
 await expect.poll(()=>state.metaTags).toBe(1);
 await expect.poll(()=>metaTracked(state,'PageView').length).toBe(1);
 expect(state.metaHits[0]).toEqual(['set','autoConfig',false,'2708545502919190']);
 expect(state.metaHits[1]).toEqual(['init','2708545502919190']);
 expect(await page.evaluate(()=>window.fbq?.queue?.length)).toBe(0);
 expect(await page.evaluate(()=>window.fbq?.disablePushState)).toBe(true);
 expect(await page.evaluate(()=>window.fbq?.allowDuplicatePageViews)).toBe(true);

 await navigate(page,'/product/fixture-phone');
 await expect.poll(()=>metaTracked(state,'ViewContent').length).toBe(1);
 expect(metaTracked(state,'ViewContent')[0][2]).toMatchObject({content_ids:[product._id],content_type:'product',currency:'LKR',value:1000});

 await page.getByRole('button',{name:'ADD TO CART',exact:true}).click();
 await expect.poll(()=>metaTracked(state,'AddToCart').length).toBe(1);

 await page.getByRole('button',{name:'Open search'}).click();
 await page.getByPlaceholder('Search...', {exact:true}).fill('iphone 16');
 await expect.poll(()=>metaTracked(state,'Search').length).toBe(1);
 expect(metaTracked(state,'Search')[0][2]).toEqual({search_string:'iphone 16'});

 await page.evaluate(()=>{const a=document.createElement('a');a.href='https://wa.me/0771234567?text=private@example.com';a.onclick=e=>e.preventDefault();document.body.append(a);a.click();a.remove();});
 await expect.poll(()=>metaTracked(state,'Contact').length).toBe(1);

 await navigate(page,'/checkout');
 await expect.poll(()=>metaTracked(state,'InitiateCheckout').length).toBe(1);
 await shipping(page);
 await page.getByRole('button',{name:'Place Order',exact:true}).click();
 await expect.poll(()=>metaTracked(state,'AddPaymentInfo').length).toBe(1);
 await expect.poll(()=>metaTracked(state,'Purchase').length).toBe(1);
 expect(metaTracked(state,'Purchase')[0][2]).toMatchObject({content_ids:[product._id],content_type:'product',num_items:1,value:1000,currency:'LKR'});
 expect(metaTracked(state,'Purchase')[0][3]).toEqual({eventID:'purchase_6975ca688bfcea629f5f52f5'});
 await expect(page).toHaveURL(/\/order\//);
 // Sensitive /order/ route must never emit a Meta PageView.
 const pageViewsBeforeReload=metaTracked(state,'PageView').length;
 await page.reload();
 await page.waitForLoadState();
 expect(metaTracked(state,'PageView').length).toBe(pageViewsBeforeReload);
 expect(metaTracked(state,'Purchase').length).toBe(1);

 // Bank transfer + failed order suppression + CompleteRegistration in a fresh Meta-enabled context.
 const bankCtx=await browser.newContext();
 const bankPage=await bankCtx.newPage();
 const bankState=await setup(bankPage,{loggedIn:true,failOrder:true});
 await bankPage.goto(origin+'/register');
 await acceptMarketing(bankPage);
 await bankPage.locator('form #name').fill('Private Shopper');
 await bankPage.locator('#confirmPassword').fill('test-password-long');
 await bankPage.locator('form #email').fill('private@example.com');
 await bankPage.locator('form #password').fill('test-password-long');
 await bankPage.locator('form button[type=submit]').click();
 await expect(bankPage.locator('#verification-code')).toBeVisible();
 await bankPage.locator('#verification-code').fill('123456');
 await bankPage.locator('form button[type=submit]').click();
 await expect.poll(()=>metaTracked(bankState,'CompleteRegistration').length).toBe(1);

 await bankPage.goto(origin+'/checkout');
 await shipping(bankPage);
 await bankPage.locator('label[for="bank_transfer"]').click();
 await bankPage.getByRole('button',{name:'Place Order',exact:true}).click();
 await bankPage.locator('#transferProof').setInputFiles({name:'receipt.pdf',mimeType:'application/pdf',buffer:Buffer.from('%PDF-1.4 local fixture')});
 await bankPage.getByRole('button',{name:'Confirm Transfer'}).click();
 await expect(bankPage.getByText('Fixture failure')).toBeVisible();
 expect(metaTracked(bankState,'Purchase')).toHaveLength(0);
 bankState.failOrder=false;
 await bankPage.getByRole('button',{name:'Place Order',exact:true}).click();
 await bankPage.locator('#transferProof').setInputFiles({name:'receipt.pdf',mimeType:'application/pdf',buffer:Buffer.from('%PDF-1.4 local fixture')});
 await bankPage.getByRole('button',{name:'Confirm Transfer'}).click();
 await expect.poll(()=>metaTracked(bankState,'Purchase').length).toBe(1);
 expect(metaTracked(bankState,'Purchase')[0][3]).toEqual({eventID:'purchase_6975ca688bfcea629f5f52f5'});
 await bankCtx.close();

 // Sensitive query params / hashes block Meta initialization even with consent granted.
 const sensCtx=await browser.newContext();
 const sensitive=await sensCtx.newPage();
 const sensState=await setup(sensitive);
 await sensitive.goto(origin+'/');
 await acceptMarketing(sensitive);
 await sensitive.goto(origin+'/?email=private@example.com&token=secret#private');
 await expect.poll(()=>sensState.tags).toBe(2);
 expect(sensState.metaTags).toBe(1);
 await sensCtx.close();
 expect(state.errors).toEqual([]);
});

test('Meta marketing withdrawal deletes _fbp/_fbc cookies, propagates across tabs, and keeps essential session cookie', async ({page, context}) => {
 const state=await setup(page);
 await page.goto(origin+'/');
 await acceptMarketing(page);
 await expect.poll(()=>state.metaTags).toBe(1);
 await context.addCookies([
  {name:'_fbp',value:'fb.1.12345',domain:'.evolexx.lk',path:'/',secure:true,expires:Math.floor(Date.now()/1000)+86400},
  {name:'_fbc',value:'fb.1.67890',domain:'.evolexx.lk',path:'/',secure:true,expires:Math.floor(Date.now()/1000)+86400},
  {name:'essential_fixture',value:'session',url:origin,secure:true,httpOnly:true},
 ]);
 const other=await context.newPage();
 const second=await setup(other);
 await other.goto(origin+'/');
 await expect.poll(()=>second.metaTags).toBe(1);
 await withdrawMarketing(page);
 await expect.poll(()=>page.evaluate(k=>JSON.parse(localStorage.getItem(k)).value,marketingKey)).toBe('denied');
 await expect.poll(async()=> (await context.cookies(origin)).filter(c=>c.name==='_fbp'||c.name==='_fbc').length).toBe(0);
 expect((await context.cookies(origin)).some(c=>c.name==='essential_fixture')).toBe(true);
 await expect.poll(()=>other.evaluate(()=>!window.fbq && !document.getElementById('evolexx-meta-pixel'))).toBe(true);
 await other.reload();
 expect(second.metaTags).toBe(1);
 await other.close();
});

test('in-flight Meta script withdrawal sends no events, Meta errors never break GA4/checkout, and repeated order responses never duplicate Purchase', async ({page, context, browser}) => {
 let releaseMetaScript;
 const delayedScript = new Promise(resolve => { releaseMetaScript = resolve; });
 const state = await setup(page, { loggedIn: true });
 await page.route('https://connect.facebook.net/**', async route => {
  state.metaTags++;
  await delayedScript;
  return route.fulfill({
   contentType: 'application/javascript',
   body: `(() => { const q = window.fbq?.queue || []; const rec = a => window.__recordMeta(Array.from(a)); q.forEach(rec); if (window.fbq) window.fbq.callMethod = (...args) => rec(args); })();`,
  });
 });

 await page.goto(origin + '/');
 await acceptMarketing(page);
 await expect.poll(() => state.metaTags).toBe(1);
 // Withdraw before external fbevents.js resolves.
 await withdrawMarketing(page);
 releaseMetaScript();
 await page.waitForLoadState();
 expect(metaTracked(state, 'PageView')).toHaveLength(0);

 // Re-accept marketing, place an order, and confirm repeated identical order submission never duplicates Purchase.
 await acceptMarketing(page);
 await expect.poll(() => metaTracked(state, 'PageView').length).toBe(1);
 await navigate(page, '/checkout');
 await shipping(page);
 await page.getByRole('button', { name: 'Place Order', exact: true }).click();
 await expect(page).toHaveURL(/\/order\//);
 await expect.poll(() => metaTracked(state, 'Purchase').length).toBe(1);

 const dupPage = await context.newPage();
 const dupState = await setup(dupPage, { loggedIn: true });
 await dupPage.goto(origin + '/checkout');
 await shipping(dupPage);
 await dupPage.getByRole('button', { name: 'Place Order', exact: true }).click();
 await expect(dupPage).toHaveURL(/\/order\//);
 expect(dupState.writes).toBe(1);
 expect(metaTracked(dupState, 'Purchase')).toHaveLength(0);

 // Meta callMethod throwing during AddToCart/Purchase never blocks GA4, cart, or checkout.
 await dupPage.close();
 const errCtx = await browser.newContext();
 const errPage = await errCtx.newPage();
 const errState = await setup(errPage, { loggedIn: true });
 await errPage.goto(origin + '/product/fixture-phone');
 await acceptMarketing(errPage);
 await expect.poll(() => errState.metaTags).toBe(1);
 await expect.poll(() => metaTracked(errState, 'ViewContent').length).toBe(1);
 await errPage.evaluate(() => { if (window.fbq) window.fbq.callMethod = () => { throw new Error('Simulated Meta failure'); }; });
 await errPage.getByRole('button', { name: 'ADD TO CART', exact: true }).click();
 await expect.poll(() => named(errState, 'add_to_cart').length).toBe(1);
 await navigate(errPage, '/checkout');
 await shipping(errPage);
 await errPage.getByRole('button', { name: 'Place Order', exact: true }).click();
 await expect(errPage).toHaveURL(/\/order\//);
 await expect.poll(() => named(errState, 'purchase').length).toBe(1);
 expect(errState.errors).toEqual([]);
 expect(state.errors).toEqual([]);
 await errCtx.close();
});

test('delayed script handles private navigation, round-trip re-entry, mid-flight expiry, and script load failure safely', async ({ browser }) => {
 // 1. Navigate to private /order/ before fbevents.js loads: zero init/events on private route.
 const ctx1 = await browser.newContext();
 const p1 = await ctx1.newPage();
 let rel1;
 const wait1 = new Promise(r => { rel1 = r; });
 const s1 = await setup(p1, { loggedIn: true });
 await p1.route('https://connect.facebook.net/**', async r => { s1.metaTags++; await wait1; return r.fulfill({ contentType: 'application/javascript', body: metaMockScript }); });
 await p1.goto(origin + '/');
 await acceptMarketing(p1);
 await expect.poll(() => s1.metaTags).toBe(1);
 await navigate(p1, '/order/6975ca688bfcea629f5f52f5');
 rel1();
 await p1.waitForTimeout(300);
 expect(s1.metaHits).toEqual([]);
 expect(s1.errors).toEqual([]);
 await ctx1.close();

 // 2. Round-trip /product/fixture-phone -> /order/... -> / before script load: discards stale product events and initializes cleanly on /.
 const ctx2 = await browser.newContext();
 const p2 = await ctx2.newPage();
 let rel2;
 const wait2 = new Promise(r => { rel2 = r; });
 const s2 = await setup(p2, { loggedIn: true });
 await p2.route('https://connect.facebook.net/**', async r => { s2.metaTags++; await wait2; return r.fulfill({ contentType: 'application/javascript', body: metaMockScript }); });
 await p2.goto(origin + '/product/fixture-phone');
 await acceptMarketing(p2);
 await expect.poll(() => s2.metaTags).toBe(1);
 await navigate(p2, '/order/6975ca688bfcea629f5f52f5');
 await navigate(p2, '/');
 rel2();
 await expect.poll(() => metaTracked(s2, 'PageView').length).toBe(1);
 expect(metaTracked(s2, 'ViewContent')).toHaveLength(0);
 expect(s2.metaHits.slice(0, 2)).toEqual([['set', 'autoConfig', false, '2708545502919190'], ['init', '2708545502919190']]);
 expect(await p2.evaluate(() => window.fbq?.queue?.length)).toBe(0);
 expect(s2.errors).toEqual([]);
 await ctx2.close();

 // 3. Consent expires before delayed script resolves: zero init/events.
 const ctx3 = await browser.newContext();
 const p3 = await ctx3.newPage();
 let rel3;
 const wait3 = new Promise(r => { rel3 = r; });
 const s3 = await setup(p3);
 await p3.route('https://connect.facebook.net/**', async r => { s3.metaTags++; await wait3; return r.fulfill({ contentType: 'application/javascript', body: metaMockScript }); });
 await p3.goto(origin + '/');
 await acceptMarketing(p3);
 await expect.poll(() => s3.metaTags).toBe(1);
 await p3.evaluate(k => localStorage.setItem(k, JSON.stringify({ version: 1, value: 'granted', time: Date.now() - 181 * 86400000 })), marketingKey);
 rel3();
 await p3.waitForTimeout(300);
 expect(s3.metaHits).toEqual([]);
 await ctx3.close();

 // 4. Script loading failure leaves GA4, Cloudflare, cart, and checkout completely functional.
 const ctx4 = await browser.newContext();
 const p4 = await ctx4.newPage();
 const s4 = await setup(p4, { loggedIn: true });
 await p4.route('https://connect.facebook.net/**', r => { s4.metaTags++; return r.abort('failed'); });
 await p4.goto(origin + '/product/fixture-phone');
 await acceptMarketing(p4);
 await expect.poll(() => s4.metaTags).toBe(1);
 await p4.getByRole('button', { name: 'ADD TO CART', exact: true }).click();
 await expect.poll(() => named(s4, 'add_to_cart').length).toBe(1);
 await navigate(p4, '/checkout');
 await shipping(p4);
 await p4.getByRole('button', { name: 'Place Order', exact: true }).click();
 await expect(p4).toHaveURL(/\/order\//);
 await expect.poll(() => named(s4, 'purchase').length).toBe(1);
 expect(s4.metaHits).toEqual([]);
 expect(s4.traffic).toBe(1);
 expect(s4.errors).toEqual([]);
 await ctx4.close();
});

test('Meta opt-out mode operates behind feature flag, preserves previous declines, removes cookies on opt-out, and updates Privacy Policy', async ({ page, context }) => {
 const state = await setup(page, { rootDir: optOutBuild });
 await page.goto(origin + '/');
 await expect.poll(() => state.metaTags).toBe(1);
 await expect.poll(() => metaTracked(state, 'PageView').length).toBe(1);

 await openPreferences(page);
 await expect(page.getByTestId('marketing-toggle')).toHaveAttribute('aria-checked', 'true');
 await expect(page.getByTestId('cookie-preferences-modal')).toContainText('unless switched off here');
 await page.getByRole('button', { name: 'Close', exact: true }).click();

 await context.addCookies([
  { name: '_fbp', value: 'fb.1.99999', domain: '.evolexx.lk', path: '/', secure: true, expires: Math.floor(Date.now() / 1000) + 86400 },
  { name: '_fbc', value: 'fb.1.88888', domain: '.evolexx.lk', path: '/', secure: true, expires: Math.floor(Date.now() / 1000) + 86400 },
 ]);
 await withdrawMarketing(page);
 await expect.poll(() => page.evaluate(k => JSON.parse(localStorage.getItem(k)).value, marketingKey)).toBe('denied');
 await expect.poll(async () => (await context.cookies(origin)).filter(c => c.name === '_fbp' || c.name === '_fbc').length).toBe(0);

 // Reloading must NEVER override the visitor's prior marketing decline in opt-out mode.
 await page.reload();
 await page.waitForLoadState();
 expect(state.metaTags).toBe(1);
 await openPreferences(page);
 await expect(page.getByTestId('marketing-toggle')).toHaveAttribute('aria-checked', 'false');

 await page.getByRole('link', { name: 'Privacy policy', exact: true }).click();
 await expect(page.locator('.legal-content')).toContainText('operates on public storefront and checkout pages unless you switch Marketing & advertising off');
 expect(state.errors).toEqual([]);
});

test('glassmorphism cookie modal supports Escape, keyboard switches, backdrop close, and unobstructed desktop/mobile layout', async ({ page }) => {
 await setup(page);
 await page.goto(origin + '/');
 const trigger = page.getByTestId('cookie-settings-trigger');
 await expect(trigger).toBeVisible();
 await trigger.focus();
 await page.keyboard.press('Enter');
 const dialog = page.getByTestId('cookie-preferences-modal');
 await expect(dialog).toBeVisible();

 // Backdrop click closes without saving changes.
 await page.getByTestId('marketing-toggle').focus();
 await page.keyboard.press('Space');
 await expect(page.getByTestId('marketing-toggle')).toHaveAttribute('aria-checked', 'true');
 await page.locator('.analytics-backdrop').click({ position: { x: 10, y: 10 } });
 await expect(dialog).toBeHidden();
 expect(await page.evaluate(k => localStorage.getItem(k), marketingKey)).toBeNull();

 // Escape closes and restores focus to the trigger button.
 await trigger.click();
 await expect(dialog).toBeVisible();
 await page.keyboard.press('Escape');
 await expect(dialog).toBeHidden();
 await expect(trigger).toBeFocused();

 // Frosted glassmorphism blur and desktop positioning at bottom-left.
 const triggerStyle = await trigger.evaluate(el => {
  const cs = getComputedStyle(el);
  return { backdropFilter: cs.backdropFilter || cs.webkitBackdropFilter, borderRadius: cs.borderRadius, left: el.getBoundingClientRect().left };
 });
 expect(triggerStyle.backdropFilter).toContain('blur(');
 expect(triggerStyle.left).toBeLessThan(40);
});

test('privacy policy and cookie settings modal disclose server-side Conversions API only when REACT_APP_META_CAPI_ENABLED=true', async ({ page }) => {
 const state = await setup(page, { rootDir: capiDisclosedBuild });
 await page.goto(origin + '/privacy-policy');
 const content = page.locator('.legal-content');
 await expect(content).toContainText('Meta Platforms (Meta Pixel and Conversions API)');
 await expect(content).toContainText('purchase_<orderId>');
 await expect(content).toContainText('telephone numbers, full names, street addresses');
 await expect(content).toContainText('syncs the withdrawal to your EVOLEXX account and cancels pending delivery retries when a network connection is available');
 await expect(content).toContainText('offline or the account sync request cannot reach our server');

 await openPreferences(page);
 const modal = page.getByTestId('cookie-preferences-modal');
 await expect(modal.locator('#marketing-group-heading')).toHaveText('Marketing & advertising (Meta Pixel & Conversions API)');
 await expect(modal).toContainText('browser-side visits, product interest and completed orders');
 await expect(modal).toContainText('server-side Purchase events');
 await expect(modal).toContainText('hashed customer matching information (SHA-256 hashed email and account ID)');
 await expect(modal).toContainText('syncs to your account when online');
 await acceptMarketing(page);
 await expect.poll(() => metaTracked(state, 'PageView').length).toBe(1);
 await withdrawMarketing(page);
 await expect.poll(() => page.evaluate(k => JSON.parse(localStorage.getItem(k)).value, marketingKey)).toBe('denied');
 expect(state.errors).toEqual([]);
});

test('GA4 changes never implicitly grant marketing; round-trip toggle is ignored; account-level declines apply across devices; failed sync keeps local decline', async ({ browser, page, context }) => {
 // 1. In opt-out mode, changing ONLY GA4 never writes an explicit marketing grant or calls /api/users/marketing-preference
 const s1 = await setup(page, { rootDir: optOutBuild, loggedIn: true });
 await page.goto(origin + '/');
 await expect.poll(() => s1.metaTags).toBe(1);
 await optOutAnalytics(page);
 await page.waitForLoadState();
 expect(s1.prefSyncCalls).toEqual([]);
 expect(await page.evaluate(k => localStorage.getItem(k), marketingKey)).toBeNull();

 // 2. Toggling marketing OFF then back ON in the same modal before Save is treated as unchanged (no implicit grant)
 await openPreferences(page);
 await setSwitch(page, 'marketing-toggle', false);
 await setSwitch(page, 'marketing-toggle', true);
 await page.getByTestId('save-cookie-preferences').click();
 expect(s1.prefSyncCalls).toEqual([]);
 expect(await page.evaluate(k => localStorage.getItem(k), marketingKey)).toBeNull();

 // 3. Even if PUT /api/users/marketing-preference fails (500), local withdrawal persists 'denied' and deletes cookies
 await context.addCookies([
  { name: '_fbp', value: 'fb.1.77777', domain: '.evolexx.lk', path: '/', secure: true, expires: Math.floor(Date.now() / 1000) + 86400 },
 ]);
 s1.failPrefSync = true;
 await withdrawMarketing(page);
 await page.waitForLoadState();
 expect(s1.prefSyncCalls).toEqual([{ status: 'denied' }]);
 expect(await page.evaluate(k => JSON.parse(localStorage.getItem(k)).value, marketingKey)).toBe('denied');
 expect((await context.cookies(origin)).filter(c => c.name === '_fbp')).toHaveLength(0);

 // 4. Explicitly re-accepting marketing sends { status: 'granted' }
 s1.failPrefSync = false;
 await acceptMarketing(page);
 await expect.poll(() => s1.prefSyncCalls.length).toBe(2);
 expect(s1.prefSyncCalls[1]).toEqual({ status: 'granted' });
 expect(s1.errors).toEqual([]);

 // 5. Signed-in user identified on a fresh browser/device with account-level marketingConsent='denied' overrides opt-out default immediately
 const ctx2 = await browser.newContext();
 const p2 = await ctx2.newPage();
 await ctx2.addCookies([
  { name: '_fbp', value: 'fb.1.88888', domain: '.evolexx.lk', path: '/', secure: true, expires: Math.floor(Date.now() / 1000) + 86400 },
 ]);
 const s2 = await setup(p2, {
  rootDir: optOutBuild,
  loggedIn: true,
  accountMarketingConsent: { status: 'denied', updatedAt: new Date(Date.now() + 60_000).toISOString() },
 });
 await p2.goto(origin + '/');
 await expect.poll(() => p2.evaluate(k => JSON.parse(localStorage.getItem(k) || 'null')?.value, marketingKey)).toBe('denied');
 expect((await ctx2.cookies(origin)).filter(c => c.name === '_fbp')).toHaveLength(0);
 await p2.reload();
 await expect.poll(() => s2.tags).toBe(2);
 expect(s2.metaTags).toBe(1); // Only from initial pre-me load; reload skips Meta Pixel completely.
 expect(s2.errors).toEqual([]);
 await ctx2.close();

 // 6. Dark-launch Privacy Policy discloses account-level preference storage and offline sync limitation while omitting Conversions API
 const ctx3 = await browser.newContext();
 const p3 = await ctx3.newPage();
 await setup(p3);
 await p3.goto(origin + '/privacy-policy');
 const pp = p3.locator('.legal-content');
 await expect(pp).toContainText('your marketing preference status and timestamp may also be stored on your EVOLEXX account');
 await expect(pp).toContainText('offline or the account sync request cannot reach our server');
 await expect(pp).not.toContainText('Conversions API');
 await openPreferences(p3);
 await expect(p3.locator('#marketing-group-heading')).toHaveText('Marketing & advertising (Meta Pixel)');
 await ctx3.close();
});
