import React from 'react';
import Footer from '../../components/Footer/Footer';
import './Legal.css';

const PrivacyPolicy = () => {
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
            <p>Google Analytics remains optional and requires your separate consent. Using the website, creating an account or placing an order does not by itself grant Google Analytics consent. Cookie-free public visit counts are described below.</p>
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
            <p>Our website and service providers process technical information, such as IP addresses, request information and browser information, to deliver the website, maintain sessions and protect against misuse. Optional analytics is described separately below.</p>
          </section>

          <section className="legal-section">
            <h2>3. How We Use Your Information</h2>
            <ul>
              <li>Create and authenticate accounts, verify email access and maintain your cart.</li>
              <li>Process orders, review bank-transfer receipts and arrange delivery.</li>
              <li>Send verification codes, order confirmations and order-status messages.</li>
              <li>Respond to customer enquiries and resolve payment or delivery issues.</li>
              <li>Operate and secure the website and meet applicable legal obligations.</li>
              <li>Count visits to public pages with cookie-free analytics and understand shopping activity through optional Google Analytics only with your consent.</li>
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
              <li><strong>Google:</strong> optional Google sign-in, website fonts, and consent-gated Google Analytics as described below. Google sign-in and font delivery are separate from optional analytics.</li>
              <li><strong>Resend:</strong> delivery of verification codes and transactional messages, which may include your email address and relevant order details.</li>
              <li><strong>Third-party courier services:</strong> we use third-party couriers to fulfil orders. We may share necessary recipient information, including the delivery name, address and telephone number, together with necessary order and COD details, with courier providers to arrange and complete delivery. Contact us for the courier used for your order.</li>
              <li><strong>WhatsApp (Meta):</strong> if you choose a WhatsApp contact link, you leave the website to use WhatsApp. Information you send there is also handled under WhatsApp's terms and privacy policy.</li>
            </ul>
            <p>Information may also be disclosed where required by applicable law or necessary to respond to a lawful request.</p>
            <p>Some providers may process or store information outside Sri Lanka. Their handling of information is also described in their own terms and privacy policies. Please contact us if you have questions about these services or international processing.</p>
          </section>

          <section className="legal-section">
            <h2>5. Website Analytics and Cookies</h2>
            <p>When enabled, Cloudflare Web Analytics automatically counts loads of public storefront pages without setting analytics cookies or identifying individual visitors. It reports aggregate visits and page performance. Its beacon can process the public page path, referring site, browser and device type, and approximate country. We configure it not to measure in-app navigation or load on account, login, cart, checkout, order or other private pages. It may undercount visits because some browsers block the beacon and in-app page changes are not counted. The beacon does not collect shopping events or order details.</p>
            <p>Essential cookies and browser storage support sign-in, your cart and your cookie preferences. Optional Google Analytics 4 (GA4) loads only after you accept it through Cookie settings; there is no automatic GA4 opt-in. Rejecting Google Analytics does not prevent shopping or disable the separate cookie-free public visit counts.</p>
            <p>With consent, analytics uses pseudonymous browser identifiers, sanitized page information, shopping events, limited device/browser categories and approximate country/region information where available. Page details are generalized and private URL information is removed. We do not send customer names, email addresses, telephone numbers, delivery addresses, passwords, authentication tokens, bank details or receipt files to GA4. Search terms and campaign values are omitted unless they match a limited approved set.</p>
            <p>Enhanced Measurement, Google Signals, user-provided data collection and advertising personalization are disabled. Granular location and device data collection is also disabled, so analytics is not configured to collect city-level location or detailed device attributes. All optional account data-sharing settings are off.</p>
            <p>Google processes IP addresses when analytics requests are received, including to derive approximate location. According to <a href="https://support.google.com/analytics/answer/2763052?hl=en" target="_blank" rel="noreferrer">Google's documentation on GA4 IP handling</a>, GA4 does not log or store IP addresses. This describes GA4; it does not mean our hosting or security services never process IP addresses.</p>
            <p>Use Cookie settings at the bottom of any page to accept, reject or withdraw analytics consent. Your browser preference is valid for 180 days from your most recent choice; ordinary browsing does not renew that period. We configure GA4 cookies with a 180-day lifetime and automatic expiry renewal on page loads disabled. Browser restrictions or clearing your cookies may shorten their lifetime. Browser preferences and cookies are separate from Google's data-retention settings below.</p>
            <p>Withdrawal disables analytics, removes this site's GA4 cookies and reloads the page to stop the tag; unsaved form entries may be lost. It does not erase information already received by Google. Consent and order-event deduplication are stored in this browser. Purchase analytics records the merchandise value of orders placed, rather than confirmed payment or delivered revenue; delivery charges are reported separately where available.</p>
            <p>Google may process analytics information outside Sri Lanka. Read <a href="https://policies.google.com/privacy" target="_blank" rel="noreferrer">Google's privacy policy</a> and <a href="https://policies.google.com/technologies/partner-sites" target="_blank" rel="noreferrer">how Google uses information from sites and apps that use its services</a>.</p>
          </section>

          <section className="legal-section">
            <h2>6. Data Security</h2>
            <p>The website uses HTTPS, password hashing, sign-in verification and access checks for private account and order information. New payment-receipt uploads use restricted access. These measures reduce risk, but no website, transmission method or storage system can be guaranteed completely secure.</p>
          </section>

          <section className="legal-section">
            <h2>7. Your Privacy Requests</h2>
            <p>You can contact us to request access to, correction of or deletion of personal information we hold about you, or to raise a concern about its use. We may need to verify your identity before acting on a request. We consider requests according to applicable law and any legitimate need to retain information for outstanding orders, disputes or legal obligations.</p>
            <p>You can withdraw optional Google Analytics consent at any time through Cookie settings without losing access to essential shopping functions. Contact <strong>evolexxlk@gmail.com</strong> for other privacy requests.</p>
          </section>

          <section className="legal-section">
            <h2>8. Data Retention</h2>
            <p>We retain account, order, delivery, payment-receipt and support information for as long as needed to operate accounts, fulfil orders, resolve queries or disputes, maintain necessary business records and meet applicable legal obligations. The appropriate period depends on the information and its purpose.</p>
            <p>GA4 event data and user data retention are each configured to two months. Resetting retention on new activity is disabled. Google applies deletion through its retention processes. These settings do not affect standard aggregated reports, which may remain available beyond two months, as explained in <a href="https://support.google.com/analytics/answer/7667196" target="_blank" rel="noreferrer">Google's data-retention documentation</a>.</p>
            <p>The two-month Google-side retention settings are distinct from the 180-day validity of your browser consent preference and the configured GA4 cookie lifetime. Withdrawing consent stops future analytics collection; requests about previously collected information can be sent to us.</p>
          </section>

          <section className="legal-section">
            <h2>9. Purchasing Eligibility and Children's Privacy</h2>
            <p>You must be at least 18 years old to purchase from EVOLEXX. This purchasing requirement is separate from general website browsing; it does not mean that everyone who visits the website is an adult or that we do not process any information relating to children. Optional Google Analytics still requires separate consent.</p>
            <p>If you are a parent or guardian and believe a child has provided personal information to this store, please contact us. We will review the circumstances and consider appropriate steps, including deletion where appropriate and consistent with applicable obligations.</p>
          </section>

          <section className="legal-section">
            <h2>10. Changes to This Policy</h2>
            <p>We may update this policy to reflect changes to the website or how information is handled. Updates will appear on this page with a revised date. Continued website use does not grant optional analytics consent or replace your separate analytics choice.</p>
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
