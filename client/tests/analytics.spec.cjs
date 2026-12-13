const { test, expect } = require('@playwright/test');
const fs = require('node:fs');
const path = require('node:path');
let build, disabledBuild;
test.beforeAll(() => {
 const viteBin = path.join(path.dirname(require.resolve('vite/package.json')), 'bin/vite.js');
 const runBuild = (outDir, enabled) => require('node:child_process').execFileSync(process.execPath, [viteBin, 'build', '--outDir', outDir], {
  cwd: path.resolve(__dirname, '..'),
  env: { ...process.env, VERCEL_ENV: 'production', REACT_APP_ANALYTICS_ENABLED: enabled, REACT_APP_GA_MEASUREMENT_ID: 'G-N5KYTFYYG9', REACT_APP_CLOUDFLARE_WEB_ANALYTICS_TOKEN: 'a'.repeat(32) },
  stdio: 'pipe',
 });
 build = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'evolexx-ga4-tests-'));
 disabledBuild = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'evolexx-ga4-disabled-'));
 runBuild(build, 'true');
 runBuild(disabledBuild, 'false');
});
test.afterAll(() => {
 if (build) fs.rmSync(build, { recursive: true, force: true });
 if (disabledBuild) fs.rmSync(disabledBuild, { recursive: true, force: true });
});
const product = { _id: '6975ca688bfcea629f5f52f4', name: 'Fixture phone', slug: 'fixture-phone', category: 'Electronics', price: 1000, stock: 3, images: ['/logo192.png'], reviews: [], details: { brand: 'Apple' }, description: 'Fixture description', variations: [] };
const user = { _id: '6975ca688bfcea629f5f52f1', name: 'Private Shopper', email: 'private@example.com', token: 'user-session' };
const origin = 'https://www.evolexx.lk';
const consentKey = 'evolexx.analytics-consent.v1';
const headers = Object.fromEntries(require('../vercel.json').headers.find(h=>h.source==='/(.*)').headers.map(h=>[h.key,h.value]));
const mime = { '.js':'application/javascript', '.css':'text/css', '.png':'image/png', '.svg':'image/svg+xml', '.ico':'image/x-icon', '.html':'text/html' };
// Every request is intercepted. Approved host names here are virtual origins served
// from client/build, not the real storefront. The Google tag is a local recorder.
async function setup(page, options = {}) {
 const rootDir = options.rootDir || build;
 const state = { tags: 0, traffic: 0, writes: 0, hits: [], errors: [], cart: [{ _id:'6975ca688bfcea629f5f52f2', product, quantity:1 }], ...options };
 await page.addInitScript(() => Object.defineProperty(navigator,'webdriver',{get:()=>false}));
 await page.exposeFunction('__recordAnalytics', command => state.hits.push(command));
 page.on('pageerror', e=>state.errors.push(e.message));
 await page.route('**/*', async route => {
  const request=route.request(), url=new URL(request.url());
  if (url.hostname==='www.googletagmanager.com') {
   state.tags++;
   return route.fulfill({contentType:'application/javascript',body:`(() => { const record = c => { const a=Array.from(c); if(a[0]==='event') window.__recordAnalytics(a); }; const q=window.dataLayer; q.forEach(record); const push=q.push.bind(q); q.push=function(c){record(c);return push(c);}; })();`});
  }
  if (url.hostname==='static.cloudflareinsights.com') {
   state.traffic++;
   return route.fulfill({contentType:'application/javascript',headers:{'access-control-allow-origin':'*'},body:''});
  }
  if (!['www.evolexx.lk','evolexx.lk','localhost','preview.vercel.app','admin.evolexx.lk'].includes(url.hostname)) return route.abort();
  const p=url.pathname;
  if(p.startsWith('/api/')) {
   let status=200,json=[];
   if(p.endsWith('/me')) {status=state.loggedIn?200:401;json=state.loggedIn?user:{message:'Sign in'};}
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
async function accept(page){
 if(!(await page.getByRole('region',{name:'Analytics cookie preferences'}).isVisible()))await page.getByRole('button',{name:'Cookie settings',exact:true}).click();
 await page.getByRole('button',{name:'Accept analytics',exact:true}).click();
}
async function navigate(page,route){await page.evaluate(p=>{history.pushState({},'',p);window.dispatchEvent(new PopStateEvent('popstate'));},route);}
async function shipping(page){for(const [id,value] of Object.entries({fullName:'Private Shopper',email:'private@example.com',phone:'0771234567',address:'Private Street',city:'Colombo',postalCode:'00100'}))await page.locator('#'+id).fill(value);}
function privateFree(state){const text=JSON.stringify(state.hits);for(const value of ['private@example.com','Private Shopper','0771234567','Private Street','secret-token','receipt.pdf','bankTransferProof','user-session'])expect(text).not.toContain(value);}

test('no tag before consent/rejection; acceptance loads once; SPA URLs are sanitized; withdrawal persists',async({page})=>{
 const state=await setup(page);
 await page.goto(origin+'/?email=private@example.com&utm_campaign=secret-token#private');
 await expect(page.getByRole('region',{name:'Analytics cookie preferences'})).toBeHidden();
 await expect.poll(()=>state.traffic).toBe(1);expect(state.tags).toBe(0);
 await page.getByRole('button',{name:'Cookie settings',exact:true}).click();
 await page.getByRole('button',{name:'Reject optional cookies'}).click();await page.reload();expect(state.tags).toBe(0);
 await page.getByRole('button',{name:'Cookie settings',exact:true}).click();await accept(page);
 await expect.poll(()=>named(state,'page_view').length).toBe(1);expect(state.tags).toBe(1);
 await navigate(page,'/product/fixture-phone?token=secret-token');
 await expect.poll(()=>named(state,'view_item').length).toBe(1);expect(named(state,'page_view').at(-1)[2].page_location).toBe(origin+'/product/item');
 await navigate(page,'/cart');await expect.poll(()=>named(state,'page_view').length).toBe(3);expect(state.tags).toBe(1);privateFree(state);
 await page.getByRole('button',{name:'Cookie settings',exact:true}).click();await page.getByRole('button',{name:'Withdraw analytics consent'}).click();
 await expect.poll(()=>page.evaluate(k=>JSON.parse(localStorage.getItem(k)).value,consentKey)).toBe('denied');
 await page.reload();expect(state.tags).toBe(1);expect(state.errors).toEqual([]);
});
for(const host of ['http://localhost:4173','https://preview.vercel.app','https://admin.evolexx.lk'])test(`tracking excluded at ${host}`,async({page})=>{
 const state=await setup(page);await page.goto(host+'/');await accept(page);await page.reload();expect(state.tags).toBe(0);expect(state.hits).toEqual([]);
});
for(const mode of ['login','register'])test(`${mode} sends one event only after email verification`,async({page})=>{
 const state=await setup(page);await page.goto(origin+'/'+mode);await accept(page);
 if(mode==='register'){await page.locator('form #name').fill('Private Shopper');await page.locator('#confirmPassword').fill('test-password-long');}
 await page.locator('form #email').fill('private@example.com');await page.locator('form #password').fill('test-password-long');await page.locator('form button[type=submit]').click();
 await expect(page.locator('#verification-code')).toBeVisible();expect(named(state,mode==='login'?'login':'sign_up')).toHaveLength(0);
 await page.locator('#verification-code').fill('123456');await page.locator('form button[type=submit]').click();
 await expect.poll(()=>named(state,mode==='login'?'login':'sign_up').length).toBe(1);privateFree(state);expect(state.errors).toEqual([]);
});
for(const method of ['cod','bank_transfer'])test(`${method} checkout sends one placed-order purchase after success; reload does not duplicate`,async({page})=>{
 const state=await setup(page,{loggedIn:true});await page.goto(origin+'/checkout');await accept(page);await shipping(page);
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
test('failed checkout and denied-consent success never send a purchase; shopping still works',async({page})=>{
 const state=await setup(page,{loggedIn:true,failOrder:true});await page.goto(origin+'/checkout');await accept(page);await shipping(page);await page.getByRole('button',{name:'Place Order',exact:true}).click();
 await expect(page.getByText('Fixture failure')).toBeVisible();expect(named(state,'purchase')).toHaveLength(0);expect(state.cart).toHaveLength(1);
 await page.getByRole('button',{name:'Cookie settings',exact:true}).click();await page.getByRole('button',{name:'Withdraw analytics consent'}).click();await page.waitForLoadState();
 state.failOrder=false;await shipping(page);await page.getByRole('button',{name:'Place Order',exact:true}).click();await expect(page).toHaveURL(/\/order\//);expect(state.writes).toBe(2);expect(named(state,'purchase')).toHaveLength(0);
});
test('cart, product clicks and custom contact events use safe payloads',async({page})=>{
 const state=await setup(page,{loggedIn:true});await page.goto(origin+'/');await accept(page);
 await page.locator('.product-card').first().click();await expect.poll(()=>named(state,'select_item').length).toBe(1);
 await page.getByRole('button',{name:'ADD TO CART',exact:true}).click();await expect.poll(()=>named(state,'add_to_cart').length).toBe(1);
 await navigate(page,'/cart');await expect.poll(()=>named(state,'view_cart').length).toBeGreaterThan(0);
 await page.getByRole('button',{name:'Remove',exact:true}).click();
 await expect.poll(()=>named(state,'remove_from_cart').length).toBe(1);
 // Click real contact/WhatsApp links without following the external destination.
 await page.evaluate(()=>{const a=document.createElement('a');a.href='https://wa.me/0771234567?text=private@example.com';a.onclick=e=>e.preventDefault();document.body.append(a);a.click();a.href='mailto:private@example.com';a.click();a.remove();});
 await expect.poll(()=>named(state,'whatsapp_click').length).toBe(1);expect(named(state,'contact_click')).toHaveLength(1);privateFree(state);expect(state.errors).toEqual([]);
});

test('search reports safe terms, zero results and product selection without free-text PII',async({page})=>{
 const state=await setup(page);await page.goto(origin+'/');await accept(page);
 await page.getByRole('button',{name:'Open search'}).click();await page.getByPlaceholder('Search...', {exact:true}).fill('private@example.com');
 await expect.poll(()=>named(state,'view_search_results').length).toBe(1);expect(named(state,'view_search_results')[0][2]).toMatchObject({result_count:0,search_term_redacted:true});
 await page.getByPlaceholder('Search...', {exact:true}).fill('iphone 16');await expect.poll(()=>named(state,'view_search_results').length).toBe(2);
 expect(named(state,'view_search_results')[1][2].search_term).toBe('iphone 16');
 await page.locator('.search-suggestions-dropdown').getByText('Fixture phone').click();await expect.poll(()=>named(state,'select_item').length).toBe(1);expect(named(state,'select_item')[0][2].item_list_id).toBe('search');privateFree(state);
});
test('withdrawal propagates across tabs and mobile preference controls fit the viewport',async({page,context})=>{
 await page.setViewportSize({width:390,height:844});const state=await setup(page);await page.goto(origin+'/');
 const region=page.getByRole('region',{name:'Analytics cookie preferences'});await expect(region).toBeHidden();
 await page.getByRole('button',{name:'Cookie settings',exact:true}).click();await expect(region).toBeVisible();
 const box=await region.boundingBox();expect(box.x).toBeGreaterThanOrEqual(0);expect(box.x+box.width).toBeLessThanOrEqual(390);await page.screenshot({path:'/tmp/evolexx-batch3-consent-mobile.png'});
 await accept(page);const other=await context.newPage();const second=await setup(other);await other.goto(origin+'/');await expect.poll(()=>second.tags).toBe(1);
 await page.getByRole('button',{name:'Cookie settings',exact:true}).click();await page.getByRole('button',{name:'Withdraw analytics consent'}).click();
 await expect.poll(()=>other.evaluate(k=>JSON.parse(localStorage.getItem(k)).value,consentKey)).toBe('denied');await other.reload();expect(second.tags).toBe(1);expect(state.errors).toEqual([]);await other.close();
});

test('changing product/category routes does not count stale data as a new view',async({page})=>{
 const state=await setup(page);await page.goto(origin+'/product/fixture-phone');await accept(page);
 await expect.poll(()=>named(state,'view_item').length).toBe(1);await navigate(page,'/product/fixture-phone-2');
 await expect(page.getByRole('heading',{name:'Second phone'})).toBeVisible();await expect.poll(()=>named(state,'view_item').length).toBe(2);
 expect(named(state,'view_item').map(x=>x[2].items[0].item_id)).toEqual([product._id,'6975ca688bfcea629f5f52f9']);
 await navigate(page,'/category/electronics');await expect.poll(()=>named(state,'view_item_list').filter(x=>x[2].item_list_id==='category').length).toBe(1);
 await navigate(page,'/category/mobile-accessories');await expect.poll(()=>named(state,'view_item_list').filter(x=>x[2].item_list_id==='category').length).toBe(2);
 expect(state.errors).toEqual([]);
});

test('privacy policy describes verified payment, hashing, providers and separate retention periods', async ({page}) => {
 await setup(page);await page.setViewportSize({width:390,height:844});await page.goto(origin+'/privacy-policy');
 await page.getByRole('button',{name:'Cookie settings',exact:true}).click();
 await page.getByRole('button',{name:'Reject optional cookies'}).click();
 const content=page.locator('.legal-content');await expect(content).toBeVisible();
 await expect(content.getByRole('link',{name:'evolexxlk@gmail.com',exact:true})).toHaveAttribute('href','mailto:evolexxlk@gmail.com');
 for(const text of ['Cash on Delivery (COD) and Bank Transfer','salted bcrypt hash','Vercel and Railway','MongoDB Atlas','Cloudinary','Resend','Third-party courier services','country/region','two months','180 days','does not log or store IP addresses','at least 18 years old to purchase','separate from general website browsing','433/1, Kandy Road, Beligammana, Mawanella, Sri Lanka','+94 75 603 1924'])await expect(content).toContainText(text);
 for(const text of ['retained for 7 years','under 16 years','Business Partners','constitutes acceptance'])await expect(content).not.toContainText(text);
 await expect(content.getByRole('link',{name:'how Google uses information from sites and apps that use its services'})).toHaveAttribute('href','https://policies.google.com/technologies/partner-sites');
 expect(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth)).toBe(true);
});
test('withdrawal deletes actual browser GA cookies without removing the essential session cookie', async ({page,context}) => {
 await setup(page);await page.goto(origin+'/');await accept(page);
 // Seed browser cookies to test our deletion code, not to simulate Google expiry behavior.
 await context.addCookies([
  {name:'_ga',value:'fixture',domain:'.evolexx.lk',path:'/',secure:true,expires:Math.floor(Date.now()/1000)+180*86400},
  {name:'_ga_N5KYTFYYG9',value:'fixture',domain:'.evolexx.lk',path:'/',secure:true,expires:Math.floor(Date.now()/1000)+180*86400},
  {name:'essential_fixture',value:'session',url:origin,secure:true,httpOnly:true},
 ]);
 await page.getByRole('button',{name:'Cookie settings',exact:true}).click();await page.getByRole('button',{name:'Withdraw analytics consent'}).click();
 await expect.poll(async()=> (await context.cookies(origin)).filter(c=>c.name.startsWith('_ga')).length).toBe(0);
 expect((await context.cookies(origin)).some(c=>c.name==='essential_fixture')).toBe(true);
});

test('terms match purchasing eligibility, implemented payments and confirmed address', async ({page}) => {
 const state=await setup(page);await page.setViewportSize({width:390,height:844});await page.goto(origin+'/terms');
 const content=page.locator('.legal-content');await expect(content).toBeVisible();
 for(const text of ['at least 18 years old to purchase','separate from general website browsing','Optional analytics requires separate consent','Cash on Delivery (COD)','Bank Transfer','Payment remains subject to verification','433/1, Kandy Road, Beligammana, Mawanella, Sri Lanka'])await expect(content).toContainText(text);
 for(const text of ['Credit and Debit Cards','Visa','MasterCard','American Express','credit card information'])await expect(content).not.toContainText(text);
 await expect(content.getByRole('link',{name:'Privacy Policy',exact:true})).toHaveAttribute('href','/privacy-policy');
 expect(state.tags).toBe(0);expect(state.errors).toEqual([]);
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
 expect(writes).toEqual([]);expect(state.tags).toBe(0);expect(state.errors).toEqual([]);
 expect(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth)).toBe(true);
});
test('refund policy reflects approved payout methods, verification and processing target', async ({page}) => {
 const state=await setup(page);await page.setViewportSize({width:390,height:844});await page.goto(origin+'/refund-policy');
 const content=page.locator('.legal-content');
 for(const text of ['Cash on Delivery (COD) and Bank Transfer','Refunds are made by bank transfer',"verified original payer's bank account",'order ID and proof of purchase','inspect the product where applicable','7–10 working days after approval','subject to applicable consumer protection requirements','securely request only the bank details necessary','Nothing in this policy limits your rights','433/1, Kandy Road, Beligammana, Mawanella, Sri Lanka','14 days','48 hours'])await expect(content).toContainText(text);
 for(const text of ['Credit/Debit Card','same payment method','Return Authorization Number','7-10 business days','5-7 business days'])await expect(content).not.toContainText(text);
 expect(state.errors).toEqual([]);expect(state.tags).toBe(0);
 expect(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth)).toBe(true);
});
test('disabled analytics build hides consent banner and cookie settings across storefront pages', async ({page}) => {
 const state=await setup(page,{rootDir:disabledBuild,loggedIn:true});
 for(const route of ['/','/cart','/checkout','/login','/contact']){
  await page.goto(origin+route);
  await expect(page.getByRole('region',{name:'Analytics cookie preferences'})).toHaveCount(0);
  await expect(page.getByRole('button',{name:'Cookie settings'})).toHaveCount(0);
 }
 expect(state.tags).toBe(0);expect(state.hits).toEqual([]);expect(state.errors).toEqual([]);
});
