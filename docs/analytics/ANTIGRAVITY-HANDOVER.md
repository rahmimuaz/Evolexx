# EVOLEXX — Antigravity Handover

**Updated:** 14 December 2026, Asia/Colombo
**Purpose:** Preserve the project history and current status without repeating completed work. Historical release notes below describe earlier phases.

## 1. Current status

**Batch 3 was last verified live on `evolexx.lk` and `www.evolexx.lk` with GA4 enabled. Git `main` and `origin/main` currently match at `8b592d6f` (14 December local check). Current remote deployment state must be checked separately before changes.**

| Item | State |
|---|---|
| Live storefront | Batch 3 (`dpl_Ea8aWUsQ399U2JbRghN2jvhsY1zb`, Git `main` `19fdd30b`) |
| Prior manual promoted build | `dpl_6RJmV6fR61dQDesjyo4NbRgNKL7v` (Ready) |
| Rollback deployment retained | `dpl_2JQ45M7fjpHb4qa2FSS435h2oLPc` (Ready) |
| Promoted to live domains (`evolexx.lk`, `www.evolexx.lk`) | Yes (`dpl_Ea8aWUsQ399U2JbRghN2jvhsY1zb`) |
| GA4 tracking enabled | Yes (`REACT_APP_ANALYTICS_ENABLED=true`, `G-N5KYTFYYG9` on Vercel Production only) |
| Batch 3 pushed to GitHub | Yes (`19fdd30b` on `origin/main`) |
| Local working tree | Clean at the 14 December review, before the local dashboard range fixes described below |
| Backend deployment for Batch 3 | None (no backend paths changed) |

The Batch 3 source and this handover are now committed to GitHub. Preserve any later local changes and check Git status before resetting or switching branches.

## 2. Project and infrastructure

Repository: `/Users/rahmimuaz/Documents/GitHub/Evolexx`

| Component | Setup |
|---|---|
| Storefront | React with Vite |
| Admin | Separate React application |
| Backend | Node.js / Express |
| Database | MongoDB Atlas |
| Storefront/admin hosting | Vercel |
| Backend hosting | Railway, Singapore |
| Images and protected payment receipts | Cloudinary |
| DNS | Cloudflare Free, DNS-only |
| Transactional email | Resend |
| Payments | Cash on Delivery and Bank Transfer |
| Business timezone/currency | Asia/Colombo / LKR |

### Confirmed business details

- Name: EVOLEXX
- Address: 433/1, Kandy Road, Beligammana, Mawanella, Sri Lanka
- Email: evolexxlk@gmail.com
- Phone: +94 75 603 1924
- Purchasing eligibility: 18+, distinct from general browsing and children's privacy
- Delivery: Third-party courier services

Card payments were discussed but postponed. No new card-payment gateway was implemented.

## 3. Earlier security, authentication and email work

The earlier development phase strengthened authentication, authorization, checkout, uploads, dependencies and deployment protections.

Preserve:

- Signed storefront-to-backend proxy requests.
- Rate limiting and protected customer/admin routes.
- Secure password hashing; repository evidence identifies salted bcrypt with cost 12.
- Private, owner-bound bank-transfer receipt access.
- Server-authoritative pricing and order totals.
- Security headers and CSP.
- Customer verification and admin login codes.

Earlier validation recorded **34 backend tests and 4 browser tests passing**. These are historical results, not freshly rerun for this handover.

Resend setup and delivery were completed:

- Verified sending domain: `mail.evolexx.lk`.
- Sender: `EVOLEXX <orders@mail.evolexx.lk>`.
- Inbox delivery confirmed.
- Customer/order emails, admin verification codes, store notifications, order-status emails and low-stock alerts tested during previous work.
- Production owner account: `evolexxlk@gmail.com`.
- Production admin login confirmed after the password reset.

Local testing used an isolated database and a Local Test Product, explaining the different local catalog. Temporary test records were subsequently removed. Existing production products and stock were preserved.

## 4. Batch 1 — Frontend performance

**Completed and accepted in production.**

Changes:

- Public pages no longer wait unnecessarily for authentication initialization.
- Protected routes retain authentication checks.
- Responsive hero media selection loads the appropriate mobile or desktop source.
- Hero video design remains intact.
- Responsive Cloudinary delivery, image priorities and lazy loading improved.
- Primary product information renders independently of related-product requests.
- Registration layout stability addressed within the targeted scope.

### Recorded production homepage results

| Metric | Mobile before → after | Desktop before → after |
|---|---:|---:|
| Lighthouse score | 68 → 94 | 81 → 94 |
| LCP | 5.61s → 2.13s | 1.71s → 0.63s |
| FCP | 2.47s → 2.01s | 1.27s → 0.63s |
| CLS | 0.006 → 0.000 | 0.004 → 0.004 |
| TBT | 33ms → 8.5ms | 0ms → 0ms |
| Transferred bytes | 5,862,803 → 2,885,896 | 2,584,836 → 5,396,091 |
| Requests | 36 → 29 | 35 → 37 |

Lab measurements, not field INP. Baseline: one run/device. After: median of three runs/device. Desktop baseline recorded zero video bytes, so its transfer increase is not a like-for-like media comparison. CDN/network timing varies.

All 34 production products and the price/stock/variation fingerprint remained unchanged.

### Google sign-in repair

Changed applicable storefront Referrer-Policy from `no-referrer` to `strict-origin-when-cross-origin`, preserving other security controls. Owner confirmed **eight production authentication tests passed**.

## 5. Batch 2 — Backend/API performance

**Completed in production and synchronized to GitHub.**

Changes:

- Lightweight, bounded timing/error diagnostics.
- Timing separation for proxy signing, backend processing and MongoDB waiting.
- Combined two sequential category queries into one.
- Preserved legacy category compatibility and response formats.

### Recorded production median TTFB through storefront proxy

| API | Before | After |
|---|---:|---:|
| Catalog | 2,217ms | 1,906ms |
| Category | 2,509ms | 1,426ms |
| Search | 2,222ms | 1,975ms |

Small historical before/after samples, not controlled guarantees. Three samples per API/access path. No high-volume load testing.

Verification:

- All 18 benchmark requests returned 200.
- Diagnostic headers survived Vercel rewrites.
- Middleware runtime reported `sin1`; Railway remains Singapore.
- Counts, response hashes, prices, stock and variations unchanged.
- Unsigned/tampered direct requests remained blocked.
- Authentication/rate-limit protections preserved.
- Ten focused local tests reused.

No Redis, indexes, paid upgrades, region changes or sleeping-setting changes introduced.

**Unresolved:** historical intermittent HTTP 503 cause could not be established conclusively from available logs. Mongo timing includes connection/pool/network/driver/server waiting, not just query execution.

## 6. Batch 3 — GA4 implementation

**Implemented, tested, committed and subsequently activated on the storefront after owner approval.**

One centralized, dependency-free analytics service controls payload construction and tag loading. No new analytics backend endpoint, database writes, indexes or paid service.

Activation requires all of:

- Production build.
- Production deployment environment.
- `REACT_APP_ANALYTICS_ENABLED=true`.
- Valid measurement ID.
- HTTPS and exact approved hostname `evolexx.lk` or `www.evolexx.lk`.
- Explicit visitor analytics consent.

Localhost, previews, admin hosts/routes and webdriver sessions are excluded. Existing tags cause fail-closed behavior to avoid duplicate integrations. No GA4/GTM/Meta Pixel integration was found in relevant repository sources before this implementation; external account-level injection was not independently verified.

### Events implemented

- `page_view`
- `view_search_results`
- `sign_up`
- `login`
- `view_item_list`
- `select_item`
- `view_item`
- `add_to_cart`
- `remove_from_cart`
- `view_cart`
- `begin_checkout`
- `add_shipping_info`
- `add_payment_info`
- `purchase`
- `whatsapp_click`
- `contact_click`

Login/signup events occur after successful authentication/verification, not session restoration or initial OTP challenges. Cart events follow successful changes. Confirmation page reads do not generate purchases.

### Privacy and consent

- No GA script, preconnect or request before consent.
- Basic Consent Mode; denied by default; asynchronous single tag load after acceptance.
- Accept, reject and later change/withdraw controls.
- Versioned browser localStorage preference expires after 180 days.
- Withdrawal removes GA cookies/tag, disables collection and reloads; essential session storage remains.
- Cross-tab withdrawal honored; already-transmitted data is not erased.
- Consent is origin-specific; apex/www preferences are separate.
- No customer names, emails, phone numbers, addresses, passwords, tokens, bank details or receipt files in payloads.
- Route templates remove raw slugs/order IDs/private URL information; query strings/fragments removed.
- Conservative search vocabulary and campaign allowlists; arbitrary campaign details are omitted.
- No user ID, advertising personalization, remarketing or Google Signals configured.
- Analytics failures do not interrupt shopping.

Attribution and long-tail search insights are intentionally limited by privacy filtering. Product-list impressions represent rendered lists, not guaranteed viewability.

### Purchase semantics

- Only successful HTTP 201 order creation triggers purchase.
- COD and Bank Transfer supported.
- Stable opaque order ID used for transaction ID.
- Saved net merchandise prices include supported product/variation discounts.
- Value excludes shipping/tax; explicit numeric shipping/tax mapped separately when available.
- A payable/merchandise difference no longer silently rejects a valid purchase.
- Current checkout shipping is zero; nonzero shipping/tax are fixture coverage, not newly implemented fees.
- No order-level coupon/schema functionality added.
- Browser ledger of last 200 IDs plus creation-only triggering prevents refresh/navigation/rerender duplicates.
- Ledger storage failure suppresses tracking, not the order.
- Not cross-device/server-side exactly-once delivery; no unconsented replay.
- Revenue represents **placed-order merchandise value**, not collected cash, cleared transfers or delivered revenue.
- Refund/cancellation/delivery reconciliation is outside Batch 3.

### Environment

```env
REACT_APP_GA_MEASUREMENT_ID=G-N5KYTFYYG9
REACT_APP_ANALYTICS_ENABLED=false
```

Vercel supplies `VERCEL_ENV`; Vite derives `REACT_APP_DEPLOYMENT_ENV`. Do not manually set the derived variable. Measurement ID is public, not an API secret. The first Option B candidate used a disabled build override. A later approved release set the storefront Production analytics variables and enabled GA4.

## 7. Public policy and contact corrections

Privacy and Terms now reflect:

- Confirmed business details and full address.
- COD/Bank Transfer, removing unavailable card/gateway claims.
- 18+ purchasing eligibility, separate from general browsing/children's privacy.
- Password hashes, not plaintext retention.
- Actual service providers and necessary courier recipient/order information sharing.
- Consent-gated analytics and separate optional consent.
- Google IP processing versus GA4 not logging/storing IP addresses.
- Two-month event/user retention; standard aggregate reports may persist longer.
- 180-day browser preference disclosed separately.
- Operational/legal business retention without an invented seven-year duration.
- Removal of unsupported joint-promotion claims and continued-use privacy-consent language.
- Google Privacy Policy and partner-sites links.

No registered-company identity/registration number invented. Age policy is stated; no identity/age-verification system was added.

### Final owner-approved refunds

- COD refunds by bank transfer.
- Bank Transfer refunds to verified original payer bank account.
- Order ID, proof of purchase and inspection where applicable.
- Target: 7–10 working days after approval, subject to consumer protection requirements.
- Necessary bank details requested securely during approved refund processing.
- Existing eligibility, exclusions and customer rights retained.

No automatic payout or new bank-detail collection form was implemented. Updating refund status does not transfer money.

### Contact form

Root cause: old handler only displayed success and cleared fields; no network request or backend contact endpoint existed.

Corrected storefront:

- Confirmed email/phone/address only.
- Removed misleading success/form behavior.
- Explicit unavailable-online-submission notice with functional email/phone links.
- Email link opens the customer's mail application; it does not itself send a message.

Secure Resend endpoint proposal exists in the readiness report, including validation, fixed recipient, escaped content, strict delivery outcome, rate limiting and idempotent retries. **Owner deferred it. No backend implementation or deployment authorized.**

## 8. GA4 configuration and activation gates

| Setting | Confirmed value |
|---|---|
| Account/property | EVOLEXX / EVOLEXX Website |
| Property ID | 493465239 |
| Stream ID | 11355996528 |
| Measurement ID | G-N5KYTFYYG9 |
| Timezone/currency | Asia/Colombo / LKR |
| Event/user retention | Two months |
| Reset on new activity | Disabled |
| Enhanced Measurement | Disabled |
| Google Signals | Disabled |
| User-provided data collection | Disabled |
| Advertising personalization | Disabled in all 307 configured regions |
| Granular location/device collection | Disallowed in all 307 configured regions |
| Four optional sharing settings | Off |
| Internal traffic filter | Testing, not active exclusion |
| User Data Collection Acknowledgement | Owner reported completed before the later enabled candidate; verify in Google before changing configuration |
| Data Processing Terms | Owner reported completed before the later enabled candidate; verify in Google before changing configuration |

This table documents the transition from the earlier disabled candidate to the owner-approved enabled release. The later activation was reported and verified with a tag request; do not infer current live settings solely from this historical note.

GA cookies are configured with `cookie_expires=15552000` and `cookie_update=false`. Local tests verify config and deletion of seeded cookies. Actual vendor cookie expiry/refresh and live ingestion remain unverified: tests use a recorder instead of Google's script. Browser restrictions may shorten cookie lifetime.

## 9. Validation already completed

Reuse these results unless new changes justify rerunning:

- All 27 analytics unit tests passed (including `enabled()` gate check).
- Complete storefront browser suite: 30 Playwright tests passed in 18.4s (`auth.spec.cjs`, `performance.spec.cjs`, and `analytics.spec.cjs`, including the disabled-build check across `/`, `/cart`, `/checkout`, `/login`, and `/contact`).
- Disabled-analytics production build passed in 2.33s (`REACT_APP_ANALYTICS_ENABLED=false`).
- Diff whitespace checks (`git diff --check`) passed.
- Earlier candidate Vercel build (`dpl_HPWxuv8S3PWpkCTCkco1JS6seUu7`) predates the disabled-analytics banner fix below.

Do not add these browser counts together and call them a single full-suite run. Later runs were targeted; the complete suite was not rerun after every policy change.

Coverage includes consent, sanitization, deduplication, successful/failed checkout, discounts, shipping fixtures, login/registration, route guards, image/hero behavior and product-loading independence. Local browser tests intercept requests; no fake production orders or actual Google requests were generated by these tests.

Existing nonblocking diagnostics remain: middleware Node typings and Login/Register static/dynamic imports. No unrelated rewrite authorized.

Earlier Batch 3 build snapshot measured approximately 4.5kB additional initial gzip JS/CSS (3.6%). This predates final text corrections and is not a fresh final-candidate measurement. No Batch 3 Lighthouse or real Google tag performance claim is made.

## 10. Deployment details and verification

### Live deployment

- URL: https://evolexx-q202ruev9-rahmi-muazs-projects.vercel.app (Git-linked build of `19fdd30b`, using saved Production GA4 env vars)
- Live domains: `https://evolexx.lk` and `https://www.evolexx.lk` (both verified resolving to `dpl_Ea8aWUsQ399U2JbRghN2jvhsY1zb`)
- ID: `dpl_Ea8aWUsQ399U2JbRghN2jvhsY1zb` (preceded by promoted CLI build `dpl_6RJmV6fR61dQDesjyo4NbRgNKL7v`)
- Project: `evolexx` storefront
- Target/status: production / Ready
- Vercel Production env vars added: `REACT_APP_GA_MEASUREMENT_ID=G-N5KYTFYYG9`, `REACT_APP_ANALYTICS_ENABLED=true` (Production only; Preview untouched)
- GitHub `origin/main`: `19fdd30b82188cdf0ef402bc237d960d2399e8cf` (exact 32 manifest files). Note: restoring `createDeployments: 'enabled'` after push triggered `dpl_Ea8aWUsQ399U2JbRghN2jvhsY1zb` (`Ready`) on `evolexx` and `https://evolexx-admin-fy84309t6-rahmi-muazs-projects.vercel.app` (`Ready`) on `evolexx-admin`.

### Stable live/rollback deployment

- URL: https://evolexx-bgt26hw8j-rahmi-muazs-projects.vercel.app
- ID: `dpl_2JQ45M7fjpHb4qa2FSS435h2oLPc`
- Stable source: `0e002f093ca0fd8b6688d2dd3f9fe136f8d1b325`
- Last verified Ready and serving both `evolexx.lk` and `www.evolexx.lk` after candidate deployment.
- Recheck availability before promotion; do not delete it.

### Prepared export

`/tmp/evolexx-batch3-option-b-m5EPxY` (supersedes `/tmp/evolexx-batch3-option-b-dq7a24lo`)

225 exported files: tracked base plus exactly 32 approved working-tree manifest overlays (including the disabled-analytics banner fix). Real environment files, Git history, node_modules, generated artifacts and unrelated untracked Batch 2 reports excluded. Targeted credential-filename/recognizable-secret scans found no matches; this is not proof against every possible secret format.

Temporary directories can disappear. Do not depend on this export as the only copy. If source changes, reconcile/regenerate the export before another release.

### Candidate checks so far

- Owner screenshots confirm homepage and product page render, including hero, product images and price.
- Latest correct Network filter `/googletagmanager|google-analytics/` shows **0 matches among 197 captured requests**.
- Confirms no matching requests in that observed candidate session, not complete authentication/checkout verification or live canonical-domain testing.
- Candidate hostname itself is excluded from GA; the disabled build flag is also required for the intended live release.
- Anonymous `/api/users/me` 401 is expected when logged out.
- Manifest CSP errors show Vercel SSO redirect being blocked on protected candidate; do not weaken CSP to suppress them.
- Agent automated candidate access was blocked by Vercel protection/browser connection limitations. No bypass credential was created. User screenshots provide the runtime evidence.

### Remaining UI issue (resolved)

Previously, the analytics consent banner/settings appeared even when global analytics was disabled (`dpl_HPWxuv8S3PWpkCTCkco1JS6seUu7`). Resolved locally in `client/src/analytics/core.mjs` (`enabled()`) and `client/src/analytics/AnalyticsConsent.jsx` (returns `null` and skips consent listeners/page calls when `analytics.enabled()` is false), verified by the 27 unit tests and 30 Playwright tests, and included in GA4-enabled candidate `dpl_6RJmV6fR61dQDesjyo4NbRgNKL7v`.

## 11. Git history and deployment triggers

Relevant commits:

- `e82b5dc4` Harden authentication, checkout, uploads and deployment dependencies.
- `4273b9b1` Authenticate proxy identities for rate limits and preserve order tracking.
- `7d869418` Optimize storefront rendering and responsive media loading.
- `b4ef76b4` Fix Google sign-in origin verification policy.
- `0e002f09` Add bounded catalog diagnostics and combine category queries.

Current local HEAD is stable Batch 2. Remote main was last verified at the same full commit. Batch 3 remains uncommitted/unpushed locally; recheck remote read-only before future synchronization.

Previously verified triggers:

- Railway source: `rahmimuaz/Evolexx`, branch `main`, root `backend`, watch paths `["/backend/**"]`.
- Vercel storefront and admin: linked to `main`, automatic deployments enabled, no custom ignore command.
- Frontend-only pushes must not be assumed to avoid admin builds.
- GitHub `security.yml` runs tests/builds on push/PR; no deployment job in that file. External integrations are separate.

Direct storefront CLI deployment avoids Git-triggered builds. Git synchronization is a separate approval-controlled action; review triggers and any temporary settings change before pushing. Do not rely on `[skip ci]` to prevent hosting deployments.

## 12. Approved release manifest

Authoritative file: `docs/analytics/batch3-release-files.txt`.

```text
client/.env.example
client/package.json
client/src/App.jsx
client/src/analytics/AnalyticsConsent.css
client/src/analytics/AnalyticsConsent.jsx
client/src/analytics/core.mjs
client/src/analytics/index.js
client/src/analytics/useAnalyticsView.js
client/src/components/Navbar/MobileNavbar.jsx
client/src/components/Navbar/Navbar.jsx
client/src/context/CartContext.jsx
client/src/pages/CartPage/Cart.jsx
client/src/pages/Category/CategoryPage.jsx
client/src/pages/CheckOut/Checkout.jsx
client/src/pages/Home/Homepage.jsx
client/src/pages/Legal/Contact.jsx
client/src/pages/Legal/PrivacyPolicy.jsx
client/src/pages/Legal/RefundPolicy.jsx
client/src/pages/Legal/TermsConditions.jsx
client/src/pages/Login/Login.jsx
client/src/pages/Login/Register.jsx
client/src/pages/ProductDetails/ProductDetail.jsx
client/tests/analytics.node.mjs
client/tests/analytics.spec.cjs
client/vercel.json
client/vite.config.mjs
docs/analytics/batch3-build-metrics.json
docs/analytics/batch3-implementation-report.txt
docs/analytics/batch3-release-files.txt
docs/analytics/batch3-release-readiness.txt
docs/analytics/privacy-policy-review.txt
vercel.json
```

This handover and the Batch 2 production-result files were committed later in `8b592d6f`; they were not part of the original 32-file Batch 3 release.

## 13. Deferred and unresolved work

- Previously committed MongoDB, Cloudinary and Google OAuth credential rotation: owner postponed; unresolved.
- Secondary encrypted backup copy: pending.
- Recurring backup strategy: previously postponed due to budget/storage constraints. Do not enable a paid plan or local recurring backup without approval.
- Successfully verified recovery test: **53 documents, 15 collections, 33 indexes; zero document restoration failures; GZIP and SHA-256 passed.** This does not establish recurring backup protection or a secondary copy.
- Resend contact backend: owner-deferred.
- Historical intermittent 503 cause: unresolved.
- Owner reported a live Google tag request (200), collect request (204), and withdrawal silence after activation; full vendor cookie lifetime and long-term ingestion quality remain unverified.
- Internal traffic filter remains Testing.
- Batch 4 admin store and GA4 dashboard: implemented in `0809f4b6`; live backend/admin deployment and data availability require separate verification. The 14 December reporting-range correction is described in Section 17; confirm its release state from Git and hosting before relying on it.
- Card payment gateway: postponed.

## 14. Next plan

1. Read this handover, current working-tree status, manifest and existing reports. Preserve all local work. (Done)
2. Local validation of cart, checkout display, authentication, legal/contact pages, and disabled-banner behavior passed in the 30-test Playwright suite (`18.4s`).
3. Disabled-analytics banner fix implemented, verified, and included in GA4-enabled candidate `dpl_6RJmV6fR61dQDesjyo4NbRgNKL7v` (`https://evolexx-qp2u9raf4-rahmi-muazs-projects.vercel.app`, deployed after owner confirmed GA4 Data Processing Terms / User Data Collection Acknowledgement and approved `--prod --skip-domain` deployment).
4. Inspect candidate `dpl_6RJmV6fR61dQDesjyo4NbRgNKL7v` and obtain promotion approval. (Done; promoted to `evolexx.lk` and `www.evolexx.lk`)
5. Live verification on `https://evolexx.lk`: owner confirmed login/cart/checkout display, `gtag/js?id=G-N5KYTFYYG9` (`200`), `collect` (`204`), and withdrawal (`0` new GA requests after reload, session/cart preserved, `0` console errors).
6. Configured `REACT_APP_GA_MEASUREMENT_ID=G-N5KYTFYYG9` and `REACT_APP_ANALYTICS_ENABLED=true` on Vercel `evolexx` Production only, committed and pushed exact 32-file manifest (`19fdd30b`) to `origin/main`, and restored `createDeployments: 'enabled'`. (Done; resulting build `dpl_Ea8aWUsQ399U2JbRghN2jvhsY1zb` is `Ready` on `evolexx.lk` / `www.evolexx.lk`.)
7. Batch 4 implementation was committed in `0809f4b6`. Review its deployment and validate the local reporting corrections before any further rollout.

### Promotion/rollback reference

Promotion of `dpl_6RJmV6fR61dQDesjyo4NbRgNKL7v` was executed on 12 December 2026 after explicit owner approval. Rollback below remains NOT authorized unless explicitly requested by the owner:

```sh
# Only under owner-approved rollback authorization:
vercel rollback evolexx-bgt26hw8j-rahmi-muazs-projects.vercel.app \
  --scope rahmi-muazs-projects --yes
```

Use the correct storefront project context; do not target admin. The promotion described above occurred in December 2026; the rollback command is a reference only.

## 15. Read these existing reports

- [Release manifest](batch3-release-files.txt)
- [Implementation report](batch3-implementation-report.txt)
- [Readiness report / Option B preparation](batch3-release-readiness.txt)
- [Privacy policy review copy](privacy-policy-review.txt)
- [Build snapshot](batch3-build-metrics.json)
- [Batch 1 production results](../performance/batch1-production-results.txt)
- [Batch 2 production results](../performance/batch2-production-results.txt)

Reports contain chronological snapshots. Later corrections supersede earlier pending Terms/refund decisions. The later approved GA4 activation and Git release supersede the earlier Option B disabled-analytics plan. Current Git and deployment facts supersede older candidate-only or 'not deployed' status statements. Source JSX remains authoritative for page text.

## 16. Instruction for Antigravity

> Continue EVOLEXX from the current Git working tree. Batch 3 is committed and GA4 was enabled on the storefront after owner approval; Batch 4 dashboard code is also committed. Review the 14 December reporting-range corrections and verify their backend/admin deployment state before further rollout. Do not push, deploy, change production variables, modify database records, rotate credentials or change DNS/hosting plans without owner approval. Reuse existing test results and never expose secrets.

## 17. Local dashboard reporting corrections — 14 December 2026

The previous Batch 4 dashboard offered an unbounded “All” store range while GA4 began on 1 January 2024. The correction replaces “All” with a clearly labeled 365-day range. The 7-, 30-, 90- and 365-day windows now use identical Asia/Colombo start and end calendar dates for both store and GA4 reporting; store queries use inclusive start/exclusive next-day boundaries. Product inventory counts use database counts rather than loading every product document. The admin test checks the 365D control and the backend test checks Colombo boundaries and GA4 request dates. Focused backend tests (4/4), the admin dashboard browser test (1/1), and the admin production build passed locally. Verify Git and hosting before treating this correction as live. Inventory and total-customer counts describe current state, independent of the selected sales date range. Longer-range order/sales records are still loaded for calculation and may need database aggregation at higher volumes.
