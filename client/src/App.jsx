import AnalyticsConsent from './analytics/AnalyticsConsent';
import React, { Suspense, lazy } from 'react';
import { BrowserRouter as Router, Routes, Route } from 'react-router-dom';
import { ToastContainer } from 'react-toastify';
import ScrollToTop from './components/ScrollToTop/ScrollToTop';
import 'react-toastify/dist/ReactToastify.css';
import './index.css';
import ResponsiveNavbar from './components/Navbar/ResponsiveNavbar';
import { UserProvider, useUser } from './context/UserContext';
import { CartProvider } from './context/CartContext';
import Homepage from './pages/Home/Homepage'; // Keep Homepage eager loaded (main entry)
import WhatsAppButton from './components/WhatsAppButton/WhatsAppButton';

// Lazy load heavy components for better performance
const ProductDetail = lazy(() => import('./pages/ProductDetails/ProductDetail'));
const Cart = lazy(() => import('./pages/CartPage/Cart'));
const Checkout = lazy(() => import('./pages/CheckOut/Checkout'));
const OrderDetails = lazy(() => import('./components/OrderDetails/OrderDetails'));
const Login = lazy(() => import('./pages/Login/Login'));
const Register = lazy(() => import('./pages/Login/Register'));
const CardPaymentPage = lazy(() => import('./pages/Payment/CardPaymentPage'));
const CategoryPage = lazy(() => import('./pages/Category/CategoryPage'));
const MyOrders = lazy(() => import('./pages/MyOrders/MyOrders'));
const ToBeShippedDetailScreen = lazy(() => import('./pages/ToBeShippedDetail/ToBeShippedDetailScreen'));
const Contact = lazy(() => import('./pages/Legal/Contact'));
const RefundPolicy = lazy(() => import('./pages/Legal/RefundPolicy'));
const PrivacyPolicy = lazy(() => import('./pages/Legal/PrivacyPolicy'));
const TermsConditions = lazy(() => import('./pages/Legal/TermsConditions'));
const InvoiceView = lazy(() => import('./pages/Invoice/InvoiceView'));

const LoadingFallback = () => (
  <div className="skeleton-page">
    <div className="skeleton-page-content">
      <div className="skeleton skeleton-title" style={{ width: '40%', height: '24px' }} />
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(220px, 1fr))', gap: '20px' }}>
        {Array.from({ length: 8 }).map((_, i) => (
          <div className="skeleton-card" key={i}>
            <div className="skeleton skeleton-image" />
            <div className="skeleton-card-body">
              <div className="skeleton skeleton-title" />
              <div className="skeleton skeleton-text" />
              <div className="skeleton skeleton-price" />
            </div>
          </div>
        ))}
      </div>
    </div>
  </div>
);

// Preserve session initialization before mounting pages with private requests/redirects.
function SessionReady({ children }) {
  const { loading } = useUser();
  return loading ? <LoadingFallback /> : children;
}

function App() {
  return (
    <Router>
      <ScrollToTop />
      <AnalyticsConsent />
      <UserProvider>
        <CartProvider>
          <div className="app">
            <ResponsiveNavbar />
            <Suspense fallback={<LoadingFallback />}>
              <Routes>
                <Route path="/" element={<Homepage />} />
                <Route path="/product/:slug" element={<ProductDetail />} />
                {/* Legacy ID-based routes for backwards compatibility */}
                <Route path="/products/:id" element={<ProductDetail />} />
                <Route path="/category/:slug" element={<CategoryPage />} />
                <Route path="/cart" element={<SessionReady><Cart /></SessionReady>} />
                <Route path="/checkout" element={<SessionReady><Checkout /></SessionReady>} />
                <Route path="/card-payment" element={<SessionReady><CardPaymentPage /></SessionReady>} />
                <Route path="/order/:id" element={<SessionReady><OrderDetails /></SessionReady>} />
                <Route path="/login" element={<Login />} />
                <Route path="/register" element={<Register />} />
                <Route path="/homepage" element={<Homepage />} />
                <Route path="/my-orders" element={<SessionReady><MyOrders /></SessionReady>} />
                <Route path="/tobeshipped/order/:id" element={<SessionReady><ToBeShippedDetailScreen /></SessionReady>} />
                {/* Legal/Policy Pages */}
                <Route path="/contact" element={<Contact />} />
                <Route path="/refund-policy" element={<RefundPolicy />} />
                <Route path="/privacy-policy" element={<PrivacyPolicy />} />
                <Route path="/terms" element={<TermsConditions />} />
                <Route path="/invoice/:id" element={<InvoiceView />} />
              </Routes>
            </Suspense>
            <WhatsAppButton />
            <ToastContainer position="top-right" autoClose={5000} />
          </div>
        </CartProvider>
      </UserProvider>
    </Router>
  );
}
export default App;