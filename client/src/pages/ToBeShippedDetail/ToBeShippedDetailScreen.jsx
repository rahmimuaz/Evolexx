// screens/ToBeShippedDetailScreen.jsx
import React, { useEffect, useState } from 'react';
import axios from '../../utils/api.js';
import { useParams, useNavigate } from 'react-router-dom';
import { useUser } from '../../context/UserContext';
import { toast } from 'react-toastify';
import {
  getCustomerOrderStatusMeta,
  getCustomerPaymentMethodLabel,
  getCustomerPaymentStatusMeta,
  getCustomerReasonText,
  getCustomerRefundMeta,
} from '../../utils/orderStatus';
import '../../components/OrderDetails/OrderDetails.css'; // Adjust the path as needed

const API_BASE_URL = process.env.REACT_APP_API_BASE_URL;

// Utility function for getting image URLs, copied from OrderList/OrderDetails
const getImageUrl = (imagePath) => {
  if (!imagePath) return '';
  if (imagePath.startsWith('http://') || imagePath.startsWith('https://')) return imagePath;
  if (imagePath.startsWith('/uploads/')) return `${API_BASE_URL}${imagePath}`;
  if (imagePath.startsWith('uploads/')) return `${API_BASE_URL}/${imagePath}`;
  return `${API_BASE_URL}/uploads/${imagePath}`; // Default fallback if no prefix
};

const ToBeShippedDetailScreen = () => {
  const { id } = useParams(); // This 'id' is the _id of the ToBeShipped document
  const { user } = useUser();
  const navigate = useNavigate();
  const [order, setOrder] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  useEffect(() => {
    const fetchToBeShippedOrder = async () => {
      try {
        setLoading(true);
        const { data } = await axios.get(`${API_BASE_URL}/api/tobeshipped/order/${id}`);
        setOrder(data);
        setLoading(false);
      } catch (err) {
        const errorMessage = err.response?.data?.message || 'Failed to load shipment details.';
        toast.error(errorMessage);
        setError(errorMessage);
        setLoading(false);
        navigate('/my-orders');
      }
    };

    if (user) {
      fetchToBeShippedOrder();
    } else {
      setLoading(false);
      navigate('/login');
    }
  }, [id, user, navigate]);

  // Image error handler for product images
  const handleImageError = (e) => {
    e.target.style.display = 'none'; // Hide the broken image
    e.target.nextSibling.style.display = 'flex'; // Show the placeholder
  };

  if (loading) {
    return (
      <div className="order-details-page-container">
        <div className="order-details-max-width-wrapper">
          <p style={{ textAlign: 'center', padding: '50px 0', fontSize: '1.1rem', color: '#555' }}>
            Loading shipment details...
          </p>
        </div>
      </div>
    );
  }

  if (error && !order) {
    return (
      <div className="order-details-page-container">
        <div className="order-details-max-width-wrapper">
          <div className="not-found-center-text">
            <h2 className="not-found-title">{error}</h2>
            <button onClick={() => navigate('/my-orders')} className="btn btn-primary mt-4">
              Back to My Orders
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (!order) {
    return (
      <div className="order-details-page-container">
        <div className="order-details-max-width-wrapper">
          <div className="not-found-center-text">
            <h2 className="not-found-title">Shipment details not found.</h2>
            <button onClick={() => navigate('/my-orders')} className="btn btn-primary mt-4">
              Back to My Orders
            </button>
          </div>
        </div>
      </div>
    );
  }

  const statusMeta = getCustomerOrderStatusMeta(order.status);
  const paymentMeta = getCustomerPaymentStatusMeta(order);
  const reasonText = getCustomerReasonText(order);
  const refundMeta = getCustomerRefundMeta(order);

  return (
    <div className="order-details-page-container">
      <div className="order-details-max-width-wrapper">
        <div className="order-details-card">
          {/* Order Header */}
          <div className="order-header">
            <div className="order-header-content">
              <h1 className="order-id-title">Shipment Details for Order #{order.orderNumber || 'N/A'}</h1>
              <div className="order-status-badges">
                <span className={`order-status-badge ${statusMeta.tbsBadgeClass}`}>
                  {statusMeta.detailLabel}
                </span>
                <span className={`payment-status-badge ${paymentMeta.tbsClass}`}>
                  Payment: {paymentMeta.label}
                </span>
              </div>
            </div>
            <p className="order-placed-date">
              Placed on {new Date(order.placedAt || order.createdAt).toLocaleDateString()}
            </p>
            <div className="back-home-button-wrapper">
              <button className="back-home-btn" onClick={() => navigate('/my-orders')}>
                Back to My Orders
              </button>
            </div>
          </div>

          {(reasonText || refundMeta) && (
            <div className="od-notices-stack" style={{ padding: '0 1.5rem', marginTop: '1rem' }}>
              {reasonText && (
                <div className="od-notice-banner" data-testid="tbs-reason-banner">
                  <strong>Update Note:</strong> {reasonText}
                </div>
              )}
              {refundMeta && (
                <div className={`od-notice-banner ${refundMeta.state === 'issued' ? 'od-refund-issued' : 'od-refund-required'}`} data-testid="tbs-refund-banner">
                  <strong>{refundMeta.title}: Rs. {refundMeta.amount.toLocaleString('en-LK', { minimumFractionDigits: 2 })}</strong>
                  <div>{refundMeta.message}</div>
                  {refundMeta.date && (
                    <small>
                      Updated {new Date(refundMeta.date).toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric' })}
                    </small>
                  )}
                </div>
              )}
            </div>
          )}

          {/* Shipping and Payment Info */}
          <div className="info-section">
            <div className="info-grid">
              <div className="info-card">
                <h2 className="info-heading">Shipping Information</h2>
                <div className="info-details-group">
                  <p><span className="font-medium">Name:</span> {order.customerName || 'N/A'}</p>
                  <p><span className="font-medium">Email:</span> {order.email || 'N/A'}</p>
                  <p><span className="font-medium">Phone:</span> {order.mobileNumber || 'N/A'}</p>
                  <p><span className="font-medium">Address:</span> {order.address || 'N/A'}</p>
                  <p><span className="font-medium">City:</span> {order.city || 'N/A'}</p>
                  <p><span className="font-medium">Postal Code:</span> {order.postalCode || 'N/A'}</p>
                </div>
              </div>

              <div className="info-card">
                <h2 className="info-heading">Payment Information</h2>
                <div className="info-details-group">
                  <p><span className="font-medium">Method:</span> {getCustomerPaymentMethodLabel(order.paymentMethod)}</p>
                  <p><span className="font-medium">Status:</span> {paymentMeta.label}</p>
                </div>
              </div>
            </div>
          </div>

          {/* Order Items - NOW UNCOMMENTED AND POPULATED */}
          {order.orderItems && order.orderItems.length > 0 ? (
            <div className="order-items-section">
              <h2 className="info-heading">Order Items</h2>
              <div className="order-items-list">
                {order.orderItems.map((item) => {
                  // Handle variation attributes - convert Map to object if needed
                  const variationAttrs = item.selectedVariation?.attributes || {};
                  const attrsObj = variationAttrs instanceof Map 
                    ? Object.fromEntries(variationAttrs.entries())
                    : variationAttrs;
                  
                  // Get variation image if available, otherwise use item.image
                  let imageUrl = null;
                  if (item.selectedVariation?.images && item.selectedVariation.images.length > 0) {
                    // Use variation image first (from selectedVariation.images)
                    imageUrl = item.selectedVariation.images[0];
                  } else if (item.image) {
                    // Fallback to item.image (which should be the variation image if set correctly)
                    imageUrl = item.image;
                  }
                  
                  return (
                    <div key={item._id || item.product} className="order-item">
                      <div className="order-item-details">
                        <div className="product-image-wrapper-sm">
                          {imageUrl ? (
                            <>
                              <img
                                src={getImageUrl(imageUrl)}
                                alt={item.name}
                                className="product-image"
                                onError={handleImageError}
                              />
                              <div className="product-image-placeholder-small" style={{ display: 'none' }}>
                                  <svg className="h-6 w-6 text-gray-400" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M4 16l4.586-4.586a2 2 0 012.828 0L16 16m-2-2l1.586-1.586a2 2 0 012.828 0L20 14m-6-6h.01M6 20h12a2 2 0 002-2V6a2 2 0 00-2-2H6a2 2 0 00-2 2v12a2 2 0 002 2z" />
                                  </svg>
                              </div>
                            </>
                          ) : (
                            <div className="product-image-placeholder-small">
                              <svg className="h-6 w-6 text-gray-400" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M4 16l4.586-4.586a2 2 0 012.828 0L16 16m-2-2l1.586-1.586a2 2 0 012.828 0L20 14m-6-6h.01M6 20h12a2 2 0 002-2V6a2 2 0 00-2-2H6a2 2 0 00-2 2v12a2 2 0 002 2z" />
                              </svg>
                            </div>
                          )}
                        </div>
                        <div className="product-info">
                          <h3 className="product-name">{item.name}</h3>
                          {item.selectedVariation && Object.keys(attrsObj).length > 0 && (
                            <div className="product-variation">
                              {Object.entries(attrsObj).map(([key, value]) => (
                                <span key={key} className="variation-attr">
                                  {key}: <strong>{value}</strong>
                                </span>
                              ))}
                            </div>
                          )}
                          {item.selectedColor && !item.selectedVariation && (
                            <p className="product-color">Color: {item.selectedColor}</p>
                          )}
                          <p className="product-quantity">Quantity: {item.quantity}</p>
                        </div>
                      </div>
                      <p className="item-total-price">
                        Rs. {(item.price * item.quantity).toLocaleString('en-LK', { minimumFractionDigits: 2 })}
                      </p>
                    </div>
                  );
                })}
              </div>
            </div>
          ) : (
            <div className="order-items-section">
              <h2 className="info-heading">Order Items</h2>
              <p className="no-items-message">No product items found for this shipment.</p>
            </div>
          )}


          {/* Order Summary */}
          <div className="order-summary-section">
            <div className="order-summary-content">
              <h2 className="summary-heading">Total</h2>
              <p className="total-price">Rs. {order.totalPrice?.toLocaleString('en-LK', { minimumFractionDigits: 2 }) || 'N/A'}</p>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};

export default ToBeShippedDetailScreen;