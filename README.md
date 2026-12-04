# Mobile Shop E-commerce Platform

A full-stack e-commerce platform for mobile devices and accessories built with the MERN stack.

## Project Structure

- `backend/` - Node.js/Express backend
- `admin/` - React admin dashboard
- `client/` - React client application

## Security Notice ⚠️

**IMPORTANT**: Never commit sensitive information like database credentials, API keys, or JWT secrets to version control. Always use environment variables for sensitive data.

## Setup Instructions

Use Node 24 (`nvm install && nvm use` from the repository root). The previous Node 18 deployment configuration has been replaced. Frontends now use Vite; builds still go into `build/`.

### Backend Setup

1. Navigate to the backend directory:
   ```bash
   cd backend
   ```

2. Install dependencies:
   ```bash
   npm ci
   ```

3. Create a `.env` file based on `.env.example`:
   ```bash
   cp .env.example .env
   ```

4. Update the `.env` file with your actual values:
   ```
   MONGODB_URI=your_mongodb_connection_string_here
   PORT=5001
   ALLOWED_ORIGINS=http://localhost:3000,http://localhost:3001
   ```

5. Start the backend server:
   ```bash
   npm run dev
   ```

### Database and administrator setup

Order creation uses MongoDB transactions to reserve inventory and save the order together. Use MongoDB Atlas or a replica set (including a single-node replica set for local development); a standalone MongoDB server does not support this checkout flow.

There is no automatic default administrator or public admin registration. For a new database with no administrators, set `BOOTSTRAP_ADMIN_EMAIL`, `BOOTSTRAP_ADMIN_USERNAME`, and `BOOTSTRAP_ADMIN_PASSWORD` (at least 12 characters) in your local environment, then run `npm run bootstrap-admin` from `backend/`. Remove these bootstrap variables afterward. Only administrators with the `super_admin` role can create accounts through **Customer Management → Add admin** without switching their own session.

Both frontends use same-origin `/api` requests. Vite proxies to localhost:5001 during development, and each frontend’s `vercel.json` forwards production API requests to Railway. `REACT_APP_API_BASE_URL` is deliberately ignored by the build to keep session cookies first-party. Deploy the client and backend changes together: cart updates now use the cart line's `_id` (`cartItemId`) instead of the product ID, so different variations remain independent.

Run backend regression tests with `cd backend && npm test`. Tests include an isolated, temporary MongoDB replica set and HTTP integration checks. The first run downloads MongoDB; no production database connection or email delivery is used.

Card payment is unavailable until a real payment provider is integrated. The footer links to social updates instead of claiming to save newsletter subscriptions.

### Admin Dashboard Setup

1. Navigate to the admin directory:
   ```bash
   cd admin
   ```

2. Install dependencies:
   ```bash
   npm ci
   ```

3. Start the admin dashboard:
   ```bash
   npm run dev
   ```

### Client Setup

1. Navigate to the client directory:
   ```bash
   cd client
   ```

2. Install dependencies:
   ```bash
   npm ci
   ```

3. Start the client application:
   ```bash
   npm run dev
   ```

## Security Best Practices

1. **Environment Variables**: Always use environment variables for sensitive data
2. **JWT Secrets**: Use strong, random JWT secrets (at least 32 characters)
3. **Database Security**: Use connection strings with proper authentication
4. **Input Validation**: All user inputs are validated on both frontend and backend
5. **Error Handling**: Proper error handling without exposing sensitive information
6. **CORS**: Configure CORS properly for production environments

## Features

### Admin Dashboard

- **Dashboard & Analytics**
  - Overview stats: total products, orders, pending orders, low stock, revenue
  - Orders line chart (last 7 days) with Chart.js
  - Clickable stat cards for quick navigation
  - Real-time notification bell with unread count (low stock, out of stock, new orders)

- **Product Management (Inventory)**
  - Multi-step product creation form (info, specs, pricing, media, review)
  - Category-specific fields and specifications (Electronics, Mobile Accessories, Pre-owned, etc.)
  - Product variations system (storage, color, RAM) with per-variation pricing, stock, and images
  - Markdown long description editor (SimpleMDE)
  - Drag-and-drop image upload (1-5 images per product)
  - Edit and delete products with confirmation modals
  - Search by name/ID and filter by category
  - Low stock and out of stock product views with alert banners
  - New Arrivals management with drag-and-drop ordering
  - Product display order management with drag-and-drop
  - KOKO Pay (3-installment) toggle per product
  - Warranty period selection

- **Order Management**
  - View all orders with expandable details (items, shipping, payment)
  - Advanced filtering: search by order ID, customer, product, or address
  - Filter by order status, payment status, and payment method
  - Sort by date, total, or status
  - Accept/decline orders with status tracking
  - Shipments view for accepted orders ready to ship
  - PDF shipping label generation with customer and order details

- **Local Sales (POS)**
  - Create in-store sales with customer info and item selection
  - Variation-aware product selection with editable pricing
  - Auto-calculated totals with tax and discount fields
  - Payment method selection (cash, card, bank transfer, other)
  - PDF invoice generation and download
  - QR code generation for invoice URLs
  - Local sales history list

- **User Management**
  - View all registered customers and admins
  - Customer/admin count stats
  - Search users by name or email
  - Delete users with confirmation
  - Register new admin accounts

- **Settings**
  - Hero video manager (upload/delete desktop and mobile videos)
  - Enable/disable hero video toggle
  - Cloudinary integration for video storage

- **Authentication**
  - Admin login with JWT token-based auth
  - Admin registration
  - Auto-redirect and session management

### Client Application

- **Product Browsing**
  - Homepage with hero video section (configurable desktop/mobile videos)
  - Product grid with pagination (12 per page)
  - New Arrivals carousel with swipe/touch support
  - Category pages with dedicated product listings
  - Sorting: default, price (low/high), newest, oldest
  - Filters: price range slider, brand dropdown, in-stock toggle
  - Real-time search with debounced suggestions and product previews

- **Product Details**
  - Image gallery with thumbnail navigation and arrow controls
  - Product variation selector (color swatches, storage/RAM buttons)
  - Variation-specific pricing, stock, and images
  - KOKO Pay installment display (3x payment breakdown)
  - Star ratings and review count
  - Quantity selector with stock validation
  - Add to Cart and Buy Now buttons
  - Tabbed content: Description (markdown), Details (specs table), Comments (reviews)
  - Review submission (purchase-verified users only)
  - Related products section
  - Policy accordions (Security, Delivery, Return)
  - SEO structured data (JSON-LD)
  - Breadcrumb navigation

- **Shopping Cart**
  - Persistent cart synced with backend
  - Cart item display with variation details and images
  - Quantity update and item removal
  - Auto-calculated totals
  - Cart icon badge with item count

- **Checkout & Payments**
  - Shipping address form with Sri Lankan city autocomplete
  - Payment methods: Cash on Delivery, Bank Transfer (with proof upload), Card Payment
  - Bank transfer modal with account details and file upload (PDF/image, max 5MB)
  - Order summary with item images and variation details
  - Form validation and error handling

- **User Authentication**
  - Email/password registration with strength validation (8+ chars, number, special char)
  - Email/password login
  - Google OAuth integration
  - Modal and standalone page versions
  - Persistent sessions with token management
  - Session expiration handling

- **Order Tracking**
  - My Orders page with all order history
  - Order status tracking: Pending, Approved, Shipped, Delivered, Declined
  - Payment status display
  - Color-coded status badges with icons
  - Detailed order view (shipping info, payment info, all items)
  - Track shipment link for shipped orders

- **Invoice**
  - Invoice view with full customer and item details
  - PDF invoice download (generated with jsPDF)

- **UI/UX**
  - Fully responsive design (desktop and mobile)
  - Auto-hide/show navbar on scroll
  - Dynamic theme switching (dark on hero, light when scrolled)
  - Loading spinners and skeleton screens
  - Toast notifications for user feedback
  - Reusable modals (click outside or ESC to close)
  - Floating WhatsApp chat button
  - Lazy loading and code splitting

- **Information Pages**
  - Contact page with business info and contact form
  - Terms & Conditions
  - Privacy Policy
  - Refund Policy
  - Footer with newsletter subscription, social media links, and navigation

## Technologies Used

- Frontend: React.js, Tailwind CSS
- Backend: Node.js, Express.js
- Database: MongoDB
- Authentication: JWT, Google OAuth
- File Upload: Multer, Cloudinary
- PDF Generation: jsPDF
- Charts: Chart.js
- Markdown Editor: SimpleMDE
- QR Codes: QR code generation for invoices

## Recent Security Fixes

- ✅ Removed hardcoded database credentials
- ✅ Fixed npm security vulnerabilities
- ✅ Removed debug console.log statements
- ✅ Improved authentication middleware
- ✅ Added proper error handling
- ✅ Created .env.example template


## Security update — 2026-12-03

Implemented controls:

- HttpOnly cookie sessions stored as hashes in MongoDB, expiring after 24 hours for customers and 8 hours for admins. Logout revokes the session. Local storage holds only a non-secret UI marker; previous JWTs are no longer accepted.
- Customer email verification and mandatory admin email codes. Codes expire after 10 minutes, allow five attempts, and are single use. Email delivery failures fail closed. Existing customers verify on their next successful password login; Google login requires a verified Google email.
- Exact allowed origins, CSRF protection for browser writes, shared MongoDB rate limits, bounded request bodies, operator rejection, escaped literal search, and escaped email HTML.
- Transactional stock reservation/restoration/local sales; terminal declined orders cannot be reopened. Pending, unpaid orders expire after 24 hours; the server checks every minute. Customers may hold at most three pending orders. `npm run expire-orders` runs one cleanup batch manually.
- Return quantities are positive integers with unique item indexes, checked against pending, approved, received, and refunded claims. Parent-order writes serialize simultaneous claims. Historical returns lacking item indexes require staff review before additional claims. Updating a return to “refunded” records an administrative status; it does not transfer money.
- Receipt signatures are checked, receipts are stored as authenticated Cloudinary assets, and ownership/one-time use is enforced at checkout. Admin receipt downloads are authorized and expire after 60 seconds. Receipt files never have permanent public URLs in new orders.
- Invoice links require a random share token and omit contact details, staff identities, and internal notes. Generating a new QR/share link invalidates the previous link. Existing untokenized links intentionally stop working; staff regenerate them from Local Sales.
- Vercel CSP, frame restrictions, no-sniff, referrer policy, and HTTPS headers. API security headers use Helmet. Production source maps are disabled.
- Vulnerable dependencies updated; Create React App and unused Firebase/storage/JWT dependencies removed. Exact direct package versions and lockfiles are committed for reproducibility.

### Required production actions

These actions have NOT been performed by the local code changes:

1. **Rotate exposed credentials before deployment.** Previously tracked `.env` files are removed from the Git index but preserved locally. Rotate the MongoDB database user password, Cloudinary API credentials, email app password, Google OAuth client secret, and any Resend or other secrets ever committed. Update Railway/hosting secrets and your local `.env` through the providers’ consoles. Revoke old credentials; changing Git files alone does not revoke them. JWT signing is no longer used, so remove the old JWT secret from deployment settings. Review provider audit logs for unauthorized access.
2. **Clean repository history after rotation.** Coordinate with collaborators, back up the repository, and use a fresh mirror with `git filter-repo --path backend/.env --path client/.env --path admin/.env --invert-paths`. Inspect the result before any force push; collaborators must reclone. No history rewrite or force push has been performed here. Check forks, CI logs, artifacts, and cached copies too.
3. **Configure the deployment together.** Use Node 24 and a MongoDB replica set/Atlas. Set `NODE_ENV=production`, exact storefront and admin origins in `ALLOWED_ORIGINS` (comma separated, no trailing slash), `CLIENT_URL`/`SITE_URL` to the storefront, and `SESSION_SAME_SITE=lax`. Verify the Railway destination in both frontend Vercel configs. Select Vite and `build/` for both frontend projects. Set the same strong, server-only `EDGE_PROXY_SECRET` in Railway and both Vercel projects. The Vercel middleware signs visitor IP, method, path and timestamp; Railway verifies the signature and groups IPv6 addresses for rate limiting. Keep Express proxy trust disabled. Deploy both frontend middleware functions before enabling `REQUIRE_SIGNED_PROXY=true` on Railway. With enforcement enabled, direct Railway API requests are rejected; use the same-origin storefront/admin API. Never prefix the secret with `VITE_` or `REACT_APP_`. Verify rate limiting from both public sites before release.
4. **Verify email delivery and the owner role.** Configure a production-capable email provider (Resend with a verified sender, or SMTP if supported by hosting). Admin login now requires email access. Ensure the correct existing administrator has `super_admin` before rollout; an authorized database operator can run `OWNER_ADMIN_EMAIL=owner@example.com node scripts/setOwner.js` from `backend/`. This targets one existing account and revokes its sessions. For a fresh database use `npm run bootstrap-admin` instead. Never leave bootstrap credentials in hosting settings.
5. **Reconcile historical data.** Existing public Cloudinary receipts remain public until migrated or removed at Cloudinary and caches invalidated. Move retained receipts to authenticated assets and create owner-bound `PaymentProof` records; replace matching order/shipment references. Reconcile older pending reservations lacking `reserveExpiresAt`, any inventory already affected by repeated decline/delete, and legacy return items without indexes. Back up and review before data changes. No production records or old Cloudinary assets have been changed.
6. **Staging verification before release.** Verify real email codes, Google login, product/video uploads, private receipt download, invoice PDF/share links, same-origin cookie forwarding, order creation/acceptance/shipping/returns, and headers through the deployed proxy. Local tests mock browser API traffic and do not validate real provider delivery or production hosting. Keep database backups and review application/provider access logs.

Cloudinary access configuration follows its [media access-control documentation](https://cloudinary.com/documentation/control_access_to_media). Router compatibility should be checked against the [official changelog](https://reactrouter.com/changelog) when upgrading further.

### Verified locally

On Node 24.23.0: **31 backend tests passed**, including real MongoDB transaction/concurrency tests; **3 customer browser tests and 1 admin browser test passed**, including invoice PDF export. Both production builds passed. `npm audit` reported **0 known vulnerabilities** for backend, client, and admin after the updates. `git diff --check` passed. These results apply to the local working tree, not to the currently deployed website; the GitHub workflow has been added but has not yet run remotely.

### Validation commands

```sh
cd backend
npm ci
npm test
npm audit
# Separate terminals/directories:
cd ../client
npm ci
npm run build
npm test
npm audit
cd ../admin
npm ci
npm run build
npm test
npm audit
```

Frontend tests use Playwright with a fresh Chrome profile, local preview server, and mocked API responses. Install Chrome, or run `npx playwright install chromium` and use `PLAYWRIGHT_CHANNEL=chromium npm test`. Backend integration tests download an isolated MongoDB binary on first run and require local loopback networking. Never point these tests at production.
