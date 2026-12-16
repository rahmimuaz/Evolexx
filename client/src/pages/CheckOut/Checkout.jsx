import { analytics, cartAnalyticsItems, metaPixel } from '../../analytics';
import { useAnalyticsView } from '../../analytics/useAnalyticsView';
import React, { useState, useEffect, useRef } from 'react';
import { useCart } from '../../context/CartContext';
import { useUser } from '../../context/UserContext';
import { useNavigate, Link } from 'react-router-dom';
import axios from '../../utils/api.js';
import { toast } from 'react-toastify';
import { FaMoneyBillWave, FaCreditCard, FaUniversity, FaCheck } from 'react-icons/fa';
import BankTransferModal from '../Payment/BankTransferModal';
import './Checkout.css';
import { getItemPrice } from '../../utils/cartSelection';
import {
  clearCheckoutAttempt,
  computeCartFingerprint,
  computeCheckoutIntentHash,
  generateIdempotencyKey,
  loadCheckoutAttempt,
  saveCheckoutAttempt,
} from '../../utils/checkoutAttempt';
import Footer from '../../components/Footer/Footer';

const API_BASE_URL = process.env.REACT_APP_API_BASE_URL;

const sriLankaCities = [
  "Colombo",
  "Kandy",
  "Galle",
  "Jaffna",
  "Negombo",
  "Batticaloa",
  "Trincomalee",
  "Matara",
  "Anuradhapura",
  "Ratnapura",
  "Badulla",
  "Kurunegala",
  "Hambantota",
  "Vavuniya",
  "Nuwara Eliya",
  // Add more cities here if needed
];

const Checkout = () => {
  const { cartItems, clearCart } = useCart();
  const { user } = useUser();
  const navigate = useNavigate();
  useAnalyticsView('begin_checkout', user ? cartAnalyticsItems(cartItems) : []);

  const [formData, setFormData] = useState({
    fullName: user?.name || '',
    email: user?.email || '',
    address: '',
    city: '',
    postalCode: '',
    phone: '',
    paymentMethod: 'cod'
  });

  const [cityInput, setCityInput] = useState(formData.city);
  const [citySuggestions, setCitySuggestions] = useState([]);
  const cityRef = useRef(null);

  const [isLoading, setIsLoading] = useState(false);
  const [showBankTransferModal, setShowBankTransferModal] = useState(false);
  const [bankTransferProofUrl, setBankTransferProofUrl] = useState(null);
  const [activeAttempt, setActiveAttempt] = useState(null);
  const [attemptNotice, setAttemptNotice] = useState('');
  const [showResetConfirm, setShowResetConfirm] = useState(false);
  const [checkingAttempt, setCheckingAttempt] = useState(false);
  const submittingRef = useRef(false);
  const recoveredKeyRef = useRef(null);

  const completeRecoveredOrder = async (orderData) => {
    analytics.purchase(orderData, 200);
    if (typeof window !== 'undefined') clearCheckoutAttempt(window.sessionStorage);
    recoveredKeyRef.current = null;
    setActiveAttempt(null);
    setAttemptNotice('');
    setShowResetConfirm(false);
    setBankTransferProofUrl(null);
    if (cartItems.length > 0) {
      await clearCart();
    }
    toast.success('Your order was already confirmed! Redirecting to order details.');
    navigate(`/order/${orderData._id}`);
  };

  const checkAttemptStatus = async (key, { silentIfNotFound = false } = {}) => {
    if (!key) return 'not_found';
    setCheckingAttempt(true);
    try {
      const { data } = await axios.get(
        `${API_BASE_URL}/api/orders/idempotency/${encodeURIComponent(key)}`
      );
      if (data?.status === 'completed' && data?.order?._id) {
        await completeRecoveredOrder(data.order);
        return 'completed';
      }
      if (data?.status === 'in_progress') {
        setAttemptNotice(
          'Your previous order is currently being processed by the server. Please wait a moment and check again before submitting a new order.'
        );
        return 'in_progress';
      }
      return 'unknown';
    } catch (error) {
      const status = error.response?.status;
      if (status === 404) {
        if (!silentIfNotFound) {
          setAttemptNotice(
            'No completed order was found for this attempt. You can safely retry placing your order or discard this attempt.'
          );
        }
        return 'not_found';
      }
      if (status === 409 && error.response?.data?.status === 'deleted') {
        setAttemptNotice(
          'An order for this checkout attempt was already processed. Please check My Orders before placing another order.'
        );
        return 'deleted';
      }
      return 'unknown';
    } finally {
      setCheckingAttempt(false);
    }
  };

  useEffect(() => {
    if (!user?._id || typeof window === 'undefined') {
      recoveredKeyRef.current = null;
      setActiveAttempt(null);
      setAttemptNotice('');
      setShowResetConfirm(false);
      setBankTransferProofUrl(null);
      return;
    }
    const currentFingerprint = cartItems.length > 0 ? computeCartFingerprint(cartItems) : null;
    const saved = loadCheckoutAttempt(window.sessionStorage, user._id, currentFingerprint);
    if (!saved) {
      setActiveAttempt(null);
      return;
    }
    setActiveAttempt(saved);
    if (saved.state === 'uncertain') {
      if (saved.paymentMethod === 'bank_transfer' && saved.proofId) {
        setBankTransferProofUrl(prev => prev || saved.proofId);
        setFormData(prev => (
          prev.paymentMethod === 'bank_transfer' ? prev : { ...prev, paymentMethod: 'bank_transfer' }
        ));
      }
      setAttemptNotice(
        saved.cartChanged
          ? 'Your cart changed while a previous checkout submission had an uncertain result. Checking status or viewing My Orders is recommended before placing a new order.'
          : 'Your previous checkout attempt did not finish confirming. Re-submitting with the same details will safely recover it without creating a duplicate order.'
      );
      if (recoveredKeyRef.current !== saved.key) {
        recoveredKeyRef.current = saved.key;
        void checkAttemptStatus(saved.key, { silentIfNotFound: true });
      }
    }
  }, [user?._id, cartItems]);

  // Update form data fields
  const handleInputChange = (e) => {
    const { name, value } = e.target;
    setFormData(prev => ({ ...prev, [name]: value }));
  };

  // Restrict phone input to digits only
  const handlePhoneChange = (e) => {
    const value = e.target.value;
    if (/^\d*$/.test(value)) { // only digits allowed
      setFormData(prev => ({ ...prev, phone: value }));
    }
  };

  // City input handler with autocomplete suggestions
  const handleCityChange = (e) => {
    const value = e.target.value;
    setCityInput(value);
    setFormData(prev => ({ ...prev, city: value }));

    if (value.length > 0) {
      const filteredCities = sriLankaCities.filter(city =>
        city.toLowerCase().startsWith(value.toLowerCase())
      );
      setCitySuggestions(filteredCities);
    } else {
      setCitySuggestions([]);
    }
  };

  // When user selects city from suggestions
  const handleCitySelect = (city) => {
    setCityInput(city);
    setFormData(prev => ({ ...prev, city }));
    setCitySuggestions([]);
  };

  // Close city suggestions dropdown when clicking outside
  useEffect(() => {
    const handleClickOutside = (event) => {
      if (cityRef.current && !cityRef.current.contains(event.target)) {
        setCitySuggestions([]);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  // Payment method change handler
  const handlePaymentMethodChange = (e) => {
    if (submittingRef.current || isLoading) return;
    const selectedMethod = e.target.value;
    if (selectedMethod === 'card') return; // prevent card selection
    setFormData(prev => ({ ...prev, paymentMethod: selectedMethod }));
    if (selectedMethod !== 'bank_transfer') setBankTransferProofUrl(null);
  };

  const handleResetAttempt = () => {
    if (submittingRef.current || isLoading || checkingAttempt) return;
    setShowResetConfirm(true);
  };

  const confirmResetAttempt = async () => {
    if (submittingRef.current || isLoading || checkingAttempt) return;
    if (activeAttempt?.key) {
      const outcome = await checkAttemptStatus(activeAttempt.key, { silentIfNotFound: true });
      if (outcome === 'completed' || outcome === 'in_progress') {
        setShowResetConfirm(false);
        return;
      }
    }
    if (typeof window !== 'undefined') clearCheckoutAttempt(window.sessionStorage);
    recoveredKeyRef.current = null;
    setActiveAttempt(null);
    setAttemptNotice('');
    setShowResetConfirm(false);
    setBankTransferProofUrl(null);
  };

  // Validation before submitting
  const validateForm = () => {
  const { fullName, email, address, city, postalCode, phone } = formData;

  if (!fullName.trim()) {
    toast.error('Full name is required');
    return false;
  }
  if (!email.trim() || !/\S+@\S+\.\S+/.test(email)) {
    toast.error('Valid email is required');
    return false;
  }
  if (!phone.trim() || phone.length < 7) {
    toast.error('Valid phone number is required');
    return false;
  }
  if (!city.trim()) {
    toast.error('City is required');
    return false;
  }
  if (!address.trim()) {
    toast.error('Address is required');
    return false;
  }
  if (!postalCode.trim()) {
    toast.error('Postal code is required');
    return false;
  }
  return true;
};


  const submitOrderWithLock = async (proofUrl = null) => {
    if (submittingRef.current) return false;
    submittingRef.current = true;
    setIsLoading(true);
    try {
      return await placeOrder(proofUrl);
    } finally {
      submittingRef.current = false;
      setIsLoading(false);
    }
  };

  // Submit handler
  const handleSubmit = async (e) => {
    e.preventDefault();
    if (submittingRef.current || isLoading) return;

    if (!validateForm()) return;

    if (!user) {
      toast.error('Please login to place an order');
      navigate('/login');
      return;
    }
    if (activeAttempt?.state === 'uncertain' && activeAttempt?.key) {
      const outcome = await checkAttemptStatus(activeAttempt.key, { silentIfNotFound: true });
      if (outcome === 'completed' || outcome === 'in_progress') {
        return;
      }
    }
    if (cartItems.length === 0) {
      toast.error('Your cart is empty');
      navigate('/cart');
      return;
    }
    analytics.event('add_shipping_info', { items: cartAnalyticsItems(cartItems) }, true);
    analytics.event('add_payment_info', { items: cartAnalyticsItems(cartItems), payment_type: formData.paymentMethod }, true);
    if (formData.paymentMethod === 'bank_transfer') {
      if (bankTransferProofUrl) {
        await submitOrderWithLock(bankTransferProofUrl);
        return;
      }
      setShowBankTransferModal(true);
      return;
    }

    await submitOrderWithLock(null);
  };

  // Place order API call
  const placeOrder = async (proofUrl = null) => {
    const effectiveProof =
      formData.paymentMethod === 'bank_transfer' ? (proofUrl || bankTransferProofUrl) : null;

    const shippingAddress = {
      fullName: formData.fullName,
      email: formData.email,
      address: formData.address,
      city: formData.city,
      postalCode: formData.postalCode,
      phone: formData.phone
    };

    const orderItems = cartItems.map(item => {
      const orderItem = {
        product: item.product._id,
        quantity: item.quantity
      };

      // Send only the selected attributes; the server determines price and stock.
      if (item.product?.hasVariations && item.selectedVariation) {
        orderItem.selectedVariation = {
          attributes: item.selectedVariation.attributes
        };
      }

      return orderItem;
    });

    const cartFingerprint = computeCartFingerprint(cartItems);
    const intentHash = computeCheckoutIntentHash({
      shippingAddress,
      paymentMethod: formData.paymentMethod,
      bankTransferProof: effectiveProof,
      orderItems,
    });

    const canReuseAttempt =
      activeAttempt &&
      activeAttempt.userId === String(user._id) &&
      (
        activeAttempt.state === 'uncertain' ||
        activeAttempt.state === 'in_flight' ||
        (activeAttempt.state === 'draft' && activeAttempt.intentHash === intentHash)
      );

    const attemptKey = canReuseAttempt ? activeAttempt.key : generateIdempotencyKey();

    if (typeof window !== 'undefined') {
      const inFlightAttempt = saveCheckoutAttempt(window.sessionStorage, {
        version: 1,
        userId: String(user._id),
        key: attemptKey,
        cartFingerprint,
        intentHash,
        proofId: effectiveProof,
        paymentMethod: formData.paymentMethod,
        state: 'in_flight',
        updatedAt: Date.now(),
      });
      setActiveAttempt(inFlightAttempt);
    }

    try {
      const config = {
        headers: {
          'Content-Type': 'application/json',
          'Idempotency-Key': attemptKey,
        },
      };

      const orderData = {
        shippingAddress,
        paymentMethod: formData.paymentMethod,
        bankTransferProof: effectiveProof,
        orderItems,
        marketingPreference: metaPixel.checkoutPreference(),
      };

      const { data, status } = await axios.post(
        `${API_BASE_URL}/api/orders`,
        orderData,
        config
      );

      analytics.purchase(data, status);
      if (typeof window !== 'undefined') clearCheckoutAttempt(window.sessionStorage);
      setActiveAttempt(null);
      setAttemptNotice('');
      setBankTransferProofUrl(null);
      await clearCart();
      toast.success(
        status === 200
          ? 'Your order was already confirmed! Redirecting to order details.'
          : 'Order placed successfully!'
      );
      navigate(`/order/${data._id}`);
      return true;
    } catch (error) {
      const responseStatus = error.response?.status;
      const message = error.response?.data?.message || 'Failed to place order';

      if (responseStatus === 400) {
        if (typeof window !== 'undefined') clearCheckoutAttempt(window.sessionStorage);
        setActiveAttempt(null);
        setAttemptNotice('');
        if (/receipt/i.test(message)) {
          setBankTransferProofUrl(null);
        }
      } else {
        if (typeof window !== 'undefined') {
          const uncertainAttempt = saveCheckoutAttempt(window.sessionStorage, {
            version: 1,
            userId: String(user._id),
            key: attemptKey,
            cartFingerprint,
            intentHash,
            proofId: effectiveProof,
            paymentMethod: formData.paymentMethod,
            state: 'uncertain',
            updatedAt: Date.now(),
          });
          setActiveAttempt(uncertainAttempt);
        }
        setAttemptNotice(
          responseStatus === 409
            ? message
            : 'The server did not confirm your order before the connection was interrupted. Click Place Order again with the same details to safely recover or retry without creating a duplicate.'
        );
      }

      toast.error(message);
      return false;
    }
  };

  // Handle bank transfer modal submission
  const handleBankTransferSubmit = async (fileUrl) => {
    setBankTransferProofUrl(fileUrl);
    if (typeof window !== 'undefined' && user?._id) {
      const currentFingerprint = computeCartFingerprint(cartItems);
      const savedProofAttempt = saveCheckoutAttempt(window.sessionStorage, {
        version: 1,
        userId: String(user._id),
        key:
          activeAttempt?.userId === String(user._id) && activeAttempt?.key
            ? activeAttempt.key
            : generateIdempotencyKey(),
        cartFingerprint: currentFingerprint,
        intentHash: activeAttempt?.intentHash || '',
        proofId: fileUrl,
        paymentMethod: 'bank_transfer',
        state: activeAttempt?.state === 'uncertain' ? 'uncertain' : 'draft',
        updatedAt: Date.now(),
      });
      if (savedProofAttempt) setActiveAttempt(savedProofAttempt);
    }
    toast.info('Bank transfer proof attached. Proceeding to place order.');
    try {
      await submitOrderWithLock(fileUrl);
    } finally {
      setShowBankTransferModal(false);
    }
  };

  // Image URL helper
  const getImageUrl = (imagePath) => {
    if (!imagePath) return '';
    if (imagePath.startsWith('http://') || imagePath.startsWith('https://')) return imagePath;
    if (imagePath.startsWith('/uploads/')) return `${API_BASE_URL}${imagePath}`;
    if (imagePath.startsWith('uploads/')) return `${API_BASE_URL}/${imagePath}`;
    return `${API_BASE_URL}/uploads/${imagePath}`;
  };

  // Handle product image load error
  const handleImageError = (e) => {
    e.target.style.display = 'none';
    e.target.nextSibling.style.display = 'flex';
  };

  // Calculate totals - use variation price if available
  const subtotal = cartItems.reduce(
    (acc, item) => {
      if (!item.product) return acc;
      return acc + getItemPrice(item) * item.quantity;
    },
    0
  );
  const shipping = 0;
  const total = subtotal + shipping;

  return (
    <div className="checkout-page-container">
      <div className="checkout-max-width-wrapper">
        <h1 className="checkout-title">Checkout</h1>
        <div className="checkout-grid">
          <div className="shipping-info-section">
            <form onSubmit={handleSubmit} className="checkout-form">
              <div className="checkout-form-cards">
                <div className="checkout-info-card">
                  <div className="checkout-card-header">
                    <h2 className="section-heading">Customer Info</h2>
                    {!(formData.email?.trim() && formData.phone?.trim()) && (
                      <span className="required-indicator">* Required</span>
                    )}
                  </div>
                  <div className="form-grid form-grid-mobile">
                    <div className="form-group">
                      <label htmlFor="email" className="form-label">Email *</label>
                      <input
                        type="email"
                        id="email"
                        name="email"
                        value={formData.email}
                        onChange={handleInputChange}
                        className="form-input"
                        placeholder="your.email@example.com"
                        required
                      />
                    </div>
                    <div className="form-group">
                      <label htmlFor="phone" className="form-label">Phone *</label>
                      <input
                        type="text"
                        id="phone"
                        name="phone"
                        value={formData.phone}
                        onChange={handlePhoneChange}
                        className="form-input"
                        placeholder="07X XXX XXXX"
                        required
                      />
                    </div>
                  </div>
                </div>

                <div className="checkout-info-card">
                  <div className="checkout-card-header">
                    <h2 className="section-heading">Shipping Address</h2>
                    {!(formData.fullName?.trim() && formData.address?.trim() && cityInput?.trim() && formData.postalCode?.trim()) && (
                      <span className="required-indicator">* Required</span>
                    )}
                  </div>
                  <div className="form-grid form-grid-mobile">
                    <div className="form-group">
                      <label htmlFor="fullName" className="form-label">Full Name *</label>
                      <input
                        type="text"
                        id="fullName"
                        name="fullName"
                        value={formData.fullName}
                        onChange={handleInputChange}
                        className="form-input"
                        placeholder="Enter your full name"
                        required
                      />
                    </div>
                    <div className="form-group">
                      <label htmlFor="address" className="form-label">Street Address *</label>
                      <input
                        type="text"
                        id="address"
                        name="address"
                        value={formData.address}
                        onChange={handleInputChange}
                        className="form-input"
                        placeholder="123 Main Street, Apartment 4B"
                        required
                      />
                    </div>
                    <div className="form-group form-group-city-row">
                      <label htmlFor="city" className="form-label">City *</label>
                      <div ref={cityRef} style={{ position: 'relative' }}>
                        <input
                          type="text"
                          id="city"
                          name="city"
                          value={cityInput}
                          onChange={handleCityChange}
                          className="form-input"
                          placeholder="Start typing city name (e.g., Colombo, Kandy)"
                          autoComplete="off"
                          required
                        />
                        {citySuggestions.length > 0 && (
                          <ul className="autocomplete-suggestions">
                            {citySuggestions.map((city) => (
                              <li
                                key={city}
                                onClick={() => handleCitySelect(city)}
                                className="autocomplete-suggestion"
                              >
                                {city}
                              </li>
                            ))}
                          </ul>
                        )}
                      </div>
                    </div>
                    <div className="form-group form-group-zip">
                      <label htmlFor="postalCode" className="form-label">Zip/Postal Code *</label>
                      <input
                        type="text"
                        id="postalCode"
                        name="postalCode"
                        value={formData.postalCode}
                        onChange={handleInputChange}
                        className="form-input"
                        placeholder="10100"
                        required
                      />
                    </div>
                  </div>
                </div>

                <div className="checkout-info-card">
                  <div className="checkout-card-header">
                    <h2 className="section-heading">Payment Method</h2>
                  </div>
                  <div className="payment-method-section">
                    <div className="payment-options-list">
                      {[
                        { id: 'cod', label: 'Cash on Delivery', subtext: 'Pay when your order arrives', icon: FaMoneyBillWave },
                        { id: 'card', label: 'Card Payment', subtext: 'Coming soon', icon: FaCreditCard, disabled: true },
                        { id: 'bank_transfer', label: 'Bank Transfer', subtext: 'Transfer to our bank account', icon: FaUniversity }
                      ].map((method) => {
                        const isSelected = formData.paymentMethod === method.id;
                        const IconComponent = method.icon;
                        return (
                          <label
                            key={method.id}
                            htmlFor={method.id}
                            className={`payment-option-row ${method.disabled ? 'disabled' : ''} ${isSelected ? 'selected' : ''}`}
                          >
                            <div className="payment-option-icon">
                              <IconComponent size={24} />
                            </div>
                            <div className="payment-option-content">
                              <span className="payment-option-label">{method.label}</span>
                              {method.subtext && (
                                <span className="payment-option-subtext">{method.subtext}</span>
                              )}
                            </div>
                            <div className="payment-option-radio">
                              <input
                                type="radio"
                                id={method.id}
                                name="paymentMethod"
                                value={method.id}
                                checked={isSelected}
                                onChange={handlePaymentMethodChange}
                                className="payment-radio-input"
                                disabled={method.disabled}
                              />
                              <span className={`payment-radio-custom ${isSelected ? 'selected' : ''}`}>
                                {isSelected && <FaCheck size={12} />}
                              </span>
                            </div>
                          </label>
                        );
                      })}
                    </div>
                  </div>
                  {attemptNotice && (
                    <div
                      role="status"
                      style={{
                        marginTop: '12px',
                        padding: '12px 14px',
                        borderRadius: '8px',
                        backgroundColor: '#fef3c7',
                        border: '1px solid #f59e0b',
                        color: '#78350f',
                        fontSize: '0.875rem',
                        lineHeight: 1.5,
                      }}
                    >
                      <p style={{ margin: 0 }}>{attemptNotice}</p>
                      <div style={{ display: 'flex', gap: '12px', flexWrap: 'wrap', marginTop: '8px' }}>
                        {activeAttempt?.key && (
                          <button
                            type="button"
                            onClick={() => checkAttemptStatus(activeAttempt.key)}
                            disabled={isLoading || checkingAttempt}
                            style={{
                              background: 'none',
                              border: 'none',
                              padding: 0,
                              color: '#92400e',
                              fontWeight: 600,
                              textDecoration: 'underline',
                              cursor: isLoading || checkingAttempt ? 'not-allowed' : 'pointer',
                            }}
                          >
                            {checkingAttempt ? 'Checking Status...' : 'Check Status Now'}
                          </button>
                        )}
                        <Link to="/my-orders" style={{ color: '#92400e', fontWeight: 600, textDecoration: 'underline' }}>
                          Check My Orders
                        </Link>
                        {!showResetConfirm && (
                          <button
                            type="button"
                            onClick={handleResetAttempt}
                            disabled={isLoading || checkingAttempt}
                            style={{
                              background: 'none',
                              border: 'none',
                              padding: 0,
                              color: '#92400e',
                              fontWeight: 600,
                              textDecoration: 'underline',
                              cursor: isLoading || checkingAttempt ? 'not-allowed' : 'pointer',
                            }}
                          >
                            Start a new checkout attempt
                          </button>
                        )}
                      </div>
                      {showResetConfirm && (
                        <div
                          role="alertdialog"
                          aria-label="Confirm starting a new checkout attempt"
                          style={{
                            marginTop: '10px',
                            padding: '10px 12px',
                            borderRadius: '6px',
                            backgroundColor: '#fffbeb',
                            border: '1px solid #d97706',
                          }}
                        >
                          <p style={{ margin: '0 0 8px', fontWeight: 600 }}>
                            Are you sure? An unresolved order may already exist. Check My Orders or run Check Status Now first so you do not place a duplicate order.
                          </p>
                          <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap' }}>
                            <button
                              type="button"
                              onClick={confirmResetAttempt}
                              disabled={isLoading || checkingAttempt}
                              style={{
                                backgroundColor: '#b45309',
                                color: '#ffffff',
                                border: 'none',
                                borderRadius: '4px',
                                padding: '6px 10px',
                                fontSize: '0.8rem',
                                fontWeight: 600,
                                cursor: isLoading || checkingAttempt ? 'not-allowed' : 'pointer',
                              }}
                            >
                              {checkingAttempt ? 'Verifying...' : 'Yes, discard and start new attempt'}
                            </button>
                            <button
                              type="button"
                              onClick={() => setShowResetConfirm(false)}
                              disabled={isLoading || checkingAttempt}
                              style={{
                                backgroundColor: '#ffffff',
                                color: '#78350f',
                                border: '1px solid #d97706',
                                borderRadius: '4px',
                                padding: '6px 10px',
                                fontSize: '0.8rem',
                                fontWeight: 600,
                                cursor: isLoading || checkingAttempt ? 'not-allowed' : 'pointer',
                              }}
                            >
                              Cancel
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  )}
                  {formData.paymentMethod === 'bank_transfer' && bankTransferProofUrl && (
                    <div
                      style={{
                        marginTop: '10px',
                        padding: '10px 12px',
                        borderRadius: '8px',
                        backgroundColor: '#ecfdf5',
                        border: '1px solid #10b981',
                        color: '#065f46',
                        fontSize: '0.85rem',
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                        gap: '10px',
                      }}
                    >
                      <span>Bank transfer receipt already attached.</span>
                      <button
                        type="button"
                        onClick={() => setBankTransferProofUrl(null)}
                        disabled={isLoading}
                        style={{
                          background: 'none',
                          border: 'none',
                          padding: 0,
                          color: '#065f46',
                          fontWeight: 600,
                          textDecoration: 'underline',
                          cursor: isLoading ? 'not-allowed' : 'pointer',
                        }}
                      >
                        Upload different receipt
                      </button>
                    </div>
                  )}
                  <div className="place-order-button-container">
                      <button
                        type="submit"
                        className="place-order-button"
                        disabled={isLoading}
                      >
                        {isLoading ? <div className="spinner-button" /> : 'Place Order'}
                      </button>
                    </div>
                </div>
              </div>
            </form>
          </div>

          <div className="order-summary-section">
            <div className="checkout-card">
              <h2 className="section-heading">Order Summary</h2>
              <div className="summary-items-list">
                {cartItems.map((item) => {
                  // Get variation image if available (use directly from selectedVariation)
                  let imageUrl = null;
                  if (item.product?.hasVariations && item.selectedVariation) {
                    // Use variation images directly from selectedVariation
                    if (item.selectedVariation.images && item.selectedVariation.images.length > 0) {
                      imageUrl = item.selectedVariation.images[0];
                    }
                  }
                  if (!imageUrl && item.product?.images?.length > 0) {
                    imageUrl = item.product.images[0];
                  }
                  
                  return (
                    <div key={item._id} className="summary-item">
                      <div className="summary-item-content">
                        <div className="summary-item-image-container">
                          {imageUrl ? (
                            <>
                              <img
                                src={getImageUrl(imageUrl)}
                                alt={item.product.name}
                                className="summary-item-image"
                                onError={handleImageError}
                              />
                              <div className="summary-item-image-placeholder" style={{ display: 'none' }} />
                            </>
                          ) : (
                            <div className="summary-item-image-placeholder" />
                          )}
                        </div>
                        <div className="summary-item-details">
                          <p className="summary-item-name">{item.product.name}</p>
                          {item.selectedVariation && item.selectedVariation.attributes && (
                            <p className="summary-item-variation" style={{ fontSize: '0.8125rem', color: '#64748b', marginTop: '0.25rem' }}>
                              {Object.entries(item.selectedVariation.attributes).map(([key, value], idx) => (
                                <span key={key} style={{ marginRight: '0.75rem' }}>
                                  <strong>{key.charAt(0).toUpperCase() + key.slice(1)}:</strong> {value}
                                </span>
                              ))}
                            </p>
                          )}
                          <p className="summary-item-quantity" style={{ marginTop: '0.25rem' }}>Quantity: <strong>{item.quantity}</strong></p>
                        </div>
                      </div>
                      <p className="summary-item-price">
                        <span>Rs. {(getItemPrice(item) * item.quantity).toLocaleString()}</span>
                      </p>
                    </div>
                  );
                })}
              </div>

              <div className="summary-totals">
                <div className="summary-line">
                  <p className="summary-label">Subtotal</p>
                  <p className="summary-value">Rs. {subtotal.toLocaleString()}</p>
                </div>
                <div className="summary-line">
                  <p className="summary-label">Shipping</p>
                  <p className="summary-value">Free</p>
                </div>
                <div className="summary-line total-line">
                  <p>Total</p>
                  <p>Rs. {total.toLocaleString()}</p>
                </div>
              </div>
            </div>
          </div>
        </div>
        <Footer />
      </div>

      {showBankTransferModal && (
        <BankTransferModal
          onClose={() => setShowBankTransferModal(false)}
          onSubmit={handleBankTransferSubmit}
          isSubmitting={isLoading}
        />
      )}
    </div>
  );
};

export default Checkout;
