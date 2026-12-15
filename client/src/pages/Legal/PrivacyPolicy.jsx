import React from 'react';
import Footer from '../../components/Footer/Footer';
import { metaPixel } from '../../analytics';
import './Legal.css';

const PrivacyPolicy = () => {
  const metaOptOut = metaPixel.consentMode() === 'opt-out';
  const metaCapiEnabled = process.env.REACT_APP_META_CAPI_ENABLED === 'true';

  return (
    <div className="legal-page">
      <div className="legal-container">
        <div className="legal-header">
          <h1>Privacy Policy</h1>
          <p className="last-updated">Last updated: December 14, 2026</p>
        </div>

        <div className="legal-content">
          <section className="legal-section">
            <h2>1. Introduction</h2>
            <p>EVOLEXX ("we", "our" or "us") uses information to operate this online store, manage customer accounts and fulfil orders. This policy explains what information the website handles, why it is used and how you can contact us about it.</p>
            <p>
              You can opt out of Google Analytics at any time using Cookie settings at the bottom-left of any page.{' '}
              {metaOptOut
                ? 'When Meta Pixel marketing tracking is enabled, it operates unless you switch Marketing & advertising off in Cookie settings. '
                : 'Optional Meta Pixel marketing cookies are disabled by default and load only if you enable Marketing & advertising in Cookie settings. '}
              Cookie-free public visit counts are described below.
            </p>
          </section>

          <section className="legal-section">
            <h2>2. Information We Collect</h2>
            <h3>Account, Order and Payment Information</h3>
            <ul>
              <li>Your name, email address and account information when you register or sign in.</li>
              <li>Your delivery name, address, telephone number, ordered products, quantities, prices and order status when you shop with us.</li>
              <li>For email/password accounts, your password is processed to authenticate you and stored as a salted bcrypt hash, not as a plaintext password.</li>
              <li>If you choose Google sign-in, we use the verified name, email address and Google account identifier supplied for authentication. We do not receive your Google password.</li>
              <li>We currently offer Cash on Delivery (COD) and Bank Transfer. We record the selected payment method, order amount and payment status. For bank transfer, we also receive the image or PDF receipt you upload and link it to your account and order. A receipt may contain a transaction reference, bank or account information, amount and date, depending on what you upload. Please avoid including unrelated information.</li>
              <li>Information you choose to provide when contacting us about an order or support request.</li>
            </ul>
            <p>The current website checkout does not collect credit card numbers or card security codes.</p>
            <h3>Technical Information</h3>
            <p>Our website and service providers process technical information, such as IP addresses, request information and browser information, to deliver the website, maintain sessions and protect against misuse. Website analytics is described separately below.</p>
          </section>

          <section className="legal-section">
            <h2>3. How We Use Your Information</h2>
            <ul>
              <li>Create and authenticate accounts, verify email access and maintain your cart.</li>
              <li>Process orders, review bank-transfer receipts and arrange delivery.</li>
              <li>Send verification codes, order confirmations and order-status messages.</li>
              <li>Respond to customer enquiries and resolve payment or delivery issues.</li>
              <li>Operate and secure the website and meet applicable legal obligations.</li>
              <li>
                {metaOptOut
                  ? 'Count visits to public pages with cookie-free analytics, understand visits and shopping activity through Google Analytics unless you opt out, and measure Meta advertising performance unless you opt out of marketing.'
                  : 'Count visits to public pages with cookie-free analytics, understand visits and shopping activity through Google Analytics unless you opt out, and measure Meta advertising performance only if you separately opt in to marketing.'}
              </li>
            </ul>
          </section>

          <section className="legal-section">
            <h2>4. Service Providers and Information Sharing</h2>
            <p>We use the following services for the purposes described here:</p>
            <ul>
              <li><strong>Vercel and Railway:</strong> website and application hosting, including processing requests needed to use the store.</li>
              <li><strong>MongoDB Atlas:</strong> database hosting for account, cart, order and related application records.</li>
              <li><strong>Cloudinary:</strong> storage and delivery of product images and videos, and storage of uploaded bank-transfer receipts.</li>
              <li><strong>Cloudflare:</strong> DNS services and cookie-free Web Analytics for public storefront page loads, when enabled. Cloudflare provides aggregated visit and website performance reports without setting analytics cookies.</li>
              <li><strong>Google:</strong> optional Google sign-in, website fonts, and Google Analytics (with opt-out control) as described below. Google sign-in and font delivery are separate from website analytics.</li>
              <li><strong>Resend:</strong> delivery of verification codes and transactional messages, which may include your email address and relevant order details.</li>
              <li><strong>Third-party courier services:</strong> we use third-party couriers to fulfil orders. We may share necessary recipient information, including the delivery name, address and telephone number, together with necessary order and COD details, with courier providers to arrange and complete delivery. Contact us for the courier used for your order.</li>
              <li>
                <strong>Meta Platforms (Meta Pixel{metaCapiEnabled ? ' and Conversions API' : ''}):</strong>{' '}
                {metaOptOut
                  ? 'optional browser-side marketing pixel that operates on public storefront and checkout pages unless you switch Marketing & advertising off in Cookie settings.'
                  : 'optional browser-side marketing pixel that stays off unless you explicitly enable Marketing & advertising in Cookie settings.'}{' '}
                When active, it measures store visits, product interest and completed orders for advertising attribution.
                {metaCapiEnabled && ' When server-side Meta Conversions API is also active and your marketing preference permits, placed order Purchase events are sent directly from our server using a shared deduplication identifier.'}
              </li>
              <li><strong>WhatsApp (Meta):</strong> if you choose a WhatsApp contact link, you leave the website to use WhatsApp. Information you send there is also handled under WhatsApp's terms and privacy policy.</li>
            </ul>
            <p>Information may also be disclosed where required by applicable law or necessary to respond to a lawful request.</p>
            <p>Some providers may process or store information outside Sri Lanka. Their handling of information is also described in their own terms and privacy policies. Please contact us if you have questions about these services or international processing.</p>
          </section>

          <section className="legal-section">
            <h2>5. Website Analytics and Cookies</h2>
            <p>When enabled, Cloudflare Web Analytics automatically counts loads of public storefront pages without setting analytics cookies or identifying individual visitors. It reports aggregate visits and page performance. Its beacon can process the public page path, referring site, browser and device type, and approximate country. We configure it not to measure in-app navigation or load on account, login, cart, checkout, order or other private pages. It may undercount visits because some browsers block the beacon and in-app page changes are not counted. The beacon does not collect shopping events or order details.</p>
            <p>Essential cookies and browser storage support sign-in, your cart and your analytics preferences. Google Analytics 4 (GA4) loads automatically on public and shopping pages unless you opt out through Cookie settings. Opting out of Google Analytics does not prevent shopping or disable the separate cookie-free public visit counts.</p>
            <p>
              {metaOptOut
                ? 'When Meta Pixel is active in opt-out mode, browser tracking loads on public storefront and checkout pages unless you opt out by switching Marketing & advertising off in Cookie settings (a previous marketing decline is always respected and never overridden).'
                : 'Optional Meta Pixel browser tracking is disabled by default and loads only after you explicitly enable Marketing & advertising and save preferences in Cookie settings.'}{' '}
              When active, Meta Pixel may set browser cookies (such as <code>_fbp</code> and <code>_fbc</code>) and send standard storefront events (<code>PageView</code>, <code>ViewContent</code>, <code>Search</code>, <code>AddToCart</code>, <code>InitiateCheckout</code>, <code>AddPaymentInfo</code>, <code>CompleteRegistration</code>, <code>Contact</code> and <code>Purchase</code>) with sanitized product IDs, LKR order totals and an order-level deduplication ID. Automatic pixel configuration, automatic advanced matching and automatic form-field collection are disabled, and sensitive account, login, order confirmation and invoice routes are excluded. We do not send customer names, email addresses, telephone numbers, delivery addresses or payment receipts through the browser pixel. Read <a href="https://www.facebook.com/privacy/policy/" target="_blank" rel="noreferrer">Meta's privacy policy</a> for how Meta handles information.
            </p>
            {metaCapiEnabled && (
              <p>
                When server-side Meta Conversions API is enabled and permitted by your marketing preference, our backend sends server-verified <code>Purchase</code> events only for eligible placed COD and bank-transfer orders using the same <code>purchase_&lt;orderId&gt;</code> deduplication ID so browser and server events are not double-counted. To minimize personal data, server payloads include only SHA-256 hashed email address, SHA-256 hashed account ID, sanitized <code>_fbp</code>/<code>_fbc</code> browser identifiers, verified client IP address, browser user agent, product IDs and placed LKR order totals; telephone numbers, full names, street addresses, postal codes, bank-transfer receipts, passwords and authentication tokens are excluded. Switching Marketing &amp; advertising off in Cookie settings immediately disables local browser tracking and prevents future server-side events from this browser; for signed-in accounts, it also syncs the withdrawal to your EVOLEXX account and cancels pending delivery retries when a network connection is available.
              </p>
            )}
            <p>Unless you opt out, GA4 uses pseudonymous browser identifiers, sanitized page information, shopping events, limited device/browser categories and approximate country/region information where available. Page details are generalized and private URL information is removed. We do not send customer names, email addresses, telephone numbers, delivery addresses, passwords, authentication tokens, bank details or receipt files to GA4. Search terms and campaign values are omitted unless they match a limited approved set.</p>
            <p>Enhanced Measurement, Google Signals, user-provided data collection and advertising personalization are disabled. Granular location and device data collection is also disabled, so analytics is not configured to collect city-level location or detailed device attributes. All optional account data-sharing settings are off.</p>
            <p>Google processes IP addresses when analytics requests are received, including to derive approximate location. According to <a href="https://support.google.com/analytics/answer/2763052?hl=en" target="_blank" rel="noreferrer">Google's documentation on GA4 IP handling</a>, GA4 does not log or store IP addresses. This describes GA4; it does not mean our hosting or security services never process IP addresses.</p>
            <p>Use Cookie settings at the bottom-left of any page to toggle Google Analytics and {metaCapiEnabled ? 'Meta marketing' : 'Meta Pixel marketing'} consent independently, then save your preferences. Each browser preference is valid for 180 days from your most recent choice; ordinary browsing does not renew that period. We configure GA4 cookies with a 180-day lifetime and automatic expiry renewal on page loads disabled. Browser restrictions or clearing your cookies may shorten their lifetime. Browser preferences and cookies are separate from Google's data-retention settings below.</p>
            <p>Opting out or withdrawing disables the corresponding tracker, removes this site's GA4 cookies or Meta Pixel cookies (<code>_fbp</code> and <code>_fbc</code>) and reloads the page to stop the script; unsaved form entries may be lost. It does not erase information already received by Google or Meta. Consent preferences and order-event deduplication are stored in this browser, and when you are signed in and explicitly save a marketing preference change in Cookie settings, your marketing preference status and timestamp may also be stored on your EVOLEXX account so marketing opt-outs are respected across sessions and devices. If your device is offline or the account sync request cannot reach our server when you withdraw, your opt-out still takes effect immediately in this browser, but syncing that withdrawal to your EVOLEXX account for other devices or pending server retries requires saving again while online. Purchase analytics records the merchandise value of orders placed, rather than confirmed payment or delivered revenue; delivery charges are reported separately where available.</p>
            <p>Google may process analytics information outside Sri Lanka. Read <a href="https://policies.google.com/privacy" target="_blank" rel="noreferrer">Google's privacy policy</a> and <a href="https://policies.google.com/technologies/partner-sites" target="_blank" rel="noreferrer">how Google uses information from sites and apps that use its services</a>.</p>
          </section>

          <section className="legal-section">
            <h2>6. Data Security</h2>
            <p>The website uses HTTPS, password hashing, sign-in verification and access checks for private account and order information. New payment-receipt uploads use restricted access. These measures reduce risk, but no website, transmission method or storage system can be guaranteed completely secure.</p>
          </section>

          <section className="legal-section">
            <h2>7. Your Privacy Requests</h2>
            <p>You can contact us to request access to, correction of or deletion of personal information we hold about you, or to raise a concern about its use. We may need to verify your identity before acting on a request. We consider requests according to applicable law and any legitimate need to retain information for outstanding orders, disputes or legal obligations.</p>
            <p>You can opt out of Google Analytics or withdraw Meta Pixel marketing consent at any time through Cookie settings without losing access to essential shopping functions. Contact <strong>evolexxlk@gmail.com</strong> for other privacy requests.</p>
          </section>

          <section className="legal-section">
            <h2>8. Data Retention</h2>
            <p>We retain account, order, delivery, payment-receipt and support information for as long as needed to operate accounts, fulfil orders, resolve queries or disputes, maintain necessary business records and meet applicable legal obligations. The appropriate period depends on the information and its purpose.</p>
            <p>GA4 event data and user data retention are each configured to two months. Resetting retention on new activity is disabled. Google applies deletion through its retention processes. These settings do not affect standard aggregated reports, which may remain available beyond two months, as explained in <a href="https://support.google.com/analytics/answer/7667196" target="_blank" rel="noreferrer">Google's data-retention documentation</a>.</p>
            <p>The two-month Google-side retention settings are distinct from the 180-day validity of your browser analytics preference and the configured GA4 cookie lifetime. Opting out stops future analytics collection; requests about previously collected information can be sent to us.</p>
          </section>

          <section className="legal-section">
            <h2>9. Purchasing Eligibility and Children's Privacy</h2>
            <p>You must be at least 18 years old to purchase from EVOLEXX. This purchasing requirement is separate from general website browsing; it does not mean that everyone who visits the website is an adult or that we do not process any information relating to children. You can opt out of Google Analytics at any time in Cookie settings.</p>
            <p>If you are a parent or guardian and believe a child has provided personal information to this store, please contact us. We will review the circumstances and consider appropriate steps, including deletion where appropriate and consistent with applicable obligations.</p>
          </section>

          <section className="legal-section">
            <h2>10. Changes to This Policy</h2>
            <p>We may update this policy to reflect changes to the website or how information is handled. Updates will appear on this page with a revised date.</p>
          </section>

          <section className="legal-section">
            <h2>11. Contact Us</h2>
            <p>For privacy questions or requests, please contact EVOLEXX:</p>
            <ul className="contact-list">
              <li><strong>Business name:</strong> EVOLEXX</li>
              <li><strong>Address:</strong> 433/1, Kandy Road, Beligammana, Mawanella, Sri Lanka</li>
              <li><strong>Email:</strong> <a href="mailto:evolexxlk@gmail.com">evolexxlk@gmail.com</a></li>
              <li><strong>Phone:</strong> +94 75 603 1924</li>
            </ul>
          </section>
        </div>
      </div>
      <Footer />
    </div>
  );
};

export default PrivacyPolicy;
