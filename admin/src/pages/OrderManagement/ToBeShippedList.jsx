import React, { useEffect, useState, useCallback } from 'react';
import { useAuth } from '../../context/AuthContext';
import { toast } from 'react-toastify';
import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faBox } from '@fortawesome/free-solid-svg-icons';
import {
  VerifyPaymentModal,
  DeclineOrCancelModal,
  formatDateTime,
  getSafeReceiptUrl,
  isOrderPaid,
  getPaymentMethodLabel,
  getPaymentStatusMeta,
} from './FulfillmentModals';

const getImageUrl = (imagePath) => {
  const baseUrl = process.env.REACT_APP_API_BASE_URL;
  if (!imagePath) return '';
  if (imagePath.startsWith('http://') || imagePath.startsWith('https://')) return imagePath;
  if (imagePath.startsWith('/uploads/')) return `${baseUrl}${imagePath}`;
  if (imagePath.startsWith('uploads/')) return `${baseUrl}/${imagePath}`;
  return `${baseUrl}/uploads/${imagePath}`;
};

const ToBeShippedList = () => {
  const { token, fulfillmentCapabilities } = useAuth();
  const [orders, setOrders] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [actionError, setActionError] = useState('');
  const [expandedOrders, setExpandedOrders] = useState({});
  const [submittingId, setSubmittingId] = useState(null);
  const [verifyModalOrder, setVerifyModalOrder] = useState(null);
  const [cancelModalOrder, setCancelModalOrder] = useState(null);

  const API_BASE_URL = process.env.REACT_APP_API_BASE_URL || '';
  const requireBankVerification = Boolean(fulfillmentCapabilities?.requireVerifiedBankTransferPayment);
  const extendedEnabled = Boolean(fulfillmentCapabilities?.extendedFulfillmentEnabled);

  const fetchToBeShipped = useCallback(async () => {
    if (!token) {
      setError('Not authenticated. Please log in.');
      setLoading(false);
      return;
    }

    setLoading(true);
    setError('');

    try {
      const response = await fetch(`${API_BASE_URL}/api/tobeshipped/list?status=accepted`, {
        credentials: 'include',
        headers: {
          'Authorization': `Bearer ${token}`,
        },
      });

      if (!response.ok) {
        const errorData = await response.json().catch(() => ({}));
        throw new Error(errorData.message || 'Failed to fetch to-be-shipped orders.');
      }

      const data = await response.json();
      setOrders(data);
    } catch (err) {
      setError(err.message || 'Error fetching to-be-shipped orders. Please try again.');
    } finally {
      setLoading(false);
    }
  }, [token, API_BASE_URL]);

  useEffect(() => {
    fetchToBeShipped();
  }, [fetchToBeShipped]);

  const downloadPdf = (order) => {
    try {
      
      // Create new PDF instance
      const doc = new jsPDF();
      const pageWidth = doc.internal.pageSize.width;
      const pageHeight = doc.internal.pageSize.height;
      const margin = 15;

      // Header Section with background
      doc.setFillColor(15, 23, 42); // Dark background
      doc.rect(0, 0, pageWidth, 35, 'F');
      
      // Company/Header Text
      doc.setTextColor(255, 255, 255);
      doc.setFontSize(22);
      doc.setFont('helvetica', 'bold');
      doc.text('SHIPPING LABEL', pageWidth / 2, 15, { align: 'center' });
      
      doc.setFontSize(12);
      doc.setFont('helvetica', 'normal');
      doc.text(`Order #${order.orderNumber || 'N/A'}`, pageWidth / 2, 25, { align: 'center' });

      let yPos = 45;

      // Customer Details Box
      doc.setFillColor(248, 250, 252);
      doc.rect(margin, yPos, pageWidth - (margin * 2), 40, 'F');
      doc.setDrawColor(226, 232, 240);
      doc.rect(margin, yPos, pageWidth - (margin * 2), 40);
      
      doc.setTextColor(15, 23, 42);
      doc.setFontSize(11);
      doc.setFont('helvetica', 'bold');
      doc.text('CUSTOMER DETAILS', margin + 5, yPos + 8);
      
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(10);
      doc.setTextColor(71, 85, 105);
      doc.text(`Name: ${order.customerName || 'N/A'}`, margin + 5, yPos + 18);
      doc.text(`Email: ${order.email || 'N/A'}`, margin + 5, yPos + 26);
      doc.text(`Phone: ${order.mobileNumber || 'N/A'}`, margin + 5, yPos + 34);

      yPos += 48;

      // Shipping Address Box
      doc.setFillColor(248, 250, 252);
      doc.rect(margin, yPos, pageWidth - (margin * 2), 40, 'F');
      doc.setDrawColor(226, 232, 240);
      doc.rect(margin, yPos, pageWidth - (margin * 2), 40);
      
      doc.setTextColor(15, 23, 42);
      doc.setFontSize(11);
      doc.setFont('helvetica', 'bold');
      doc.text('SHIPPING ADDRESS', margin + 5, yPos + 8);
      
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(10);
      doc.setTextColor(71, 85, 105);
      doc.text(`Address: ${order.address || 'N/A'}`, margin + 5, yPos + 18);
      doc.text(`City: ${order.city || 'N/A'}`, margin + 5, yPos + 26);
      doc.text(`Postal Code: ${order.postalCode || 'N/A'}`, margin + 5, yPos + 34);

      yPos += 48;

      // Order Information Box
      doc.setFillColor(248, 250, 252);
      doc.rect(margin, yPos, pageWidth - (margin * 2), 40, 'F');
      doc.setDrawColor(226, 232, 240);
      doc.rect(margin, yPos, pageWidth - (margin * 2), 40);
      
      doc.setTextColor(15, 23, 42);
      doc.setFontSize(11);
      doc.setFont('helvetica', 'bold');
      doc.text('ORDER INFORMATION', margin + 5, yPos + 8);
      
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(10);
      doc.setTextColor(71, 85, 105);
      doc.text(`Order Number: ${order.orderNumber || 'N/A'}`, margin + 5, yPos + 18);
      
      const totalPrice = order.totalPrice ? order.totalPrice.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ",") : 'N/A';
      doc.text(`Total Price: LKR ${totalPrice}`, margin + 5, yPos + 26);
      
      const paymentMethod = order.paymentMethod === 'cod' ? 'Cash on Delivery' : 
                           order.paymentMethod === 'bank_transfer' ? 'Bank Transfer' : 
                           order.paymentMethod === 'card' ? 'Card Payment' : 
                           order.paymentMethod || 'N/A';
      doc.text(`Payment Method: ${paymentMethod}`, margin + 5, yPos + 34);

      yPos += 48;

      // Order Items Header
      doc.setTextColor(15, 23, 42);
      doc.setFontSize(11);
      doc.setFont('helvetica', 'bold');
      doc.text('ORDER ITEMS', margin, yPos);
      yPos += 5;

      // Prepare table data
      const tableColumn = ["Product", "Qty", "Unit Price"];
      const tableRows = [];

      if (order.orderItems && Array.isArray(order.orderItems) && order.orderItems.length > 0) {
        order.orderItems.forEach(item => {
          const productName = item.name || 'N/A';
          // Get variation details
          let variationInfo = '';
          if (item.selectedVariation && item.selectedVariation.attributes) {
            let attrs = {};
            if (item.selectedVariation.attributes instanceof Map) {
              for (const [key, value] of item.selectedVariation.attributes.entries()) {
                attrs[key] = value;
              }
            } else {
              attrs = item.selectedVariation.attributes;
            }
            const attrStrings = Object.entries(attrs).map(([key, value]) => `${key}: ${value}`);
            variationInfo = attrStrings.length > 0 ? ` (${attrStrings.join(', ')})` : '';
          } else if (item.selectedColor) {
            variationInfo = ` (${item.selectedColor})`;
          }
          const quantity = item.quantity ? item.quantity.toString() : '0';
          const price = item.price ? `LKR ${item.price.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ",")}` : 'LKR 0';
          
          tableRows.push([
            productName + variationInfo,
            quantity,
            price
          ]);
        });
      }

      // Add table using autoTable
      autoTable(doc, {
        head: [tableColumn],
        body: tableRows,
        startY: yPos,
        theme: 'striped',
        styles: {
          fontSize: 10,
          cellPadding: 5,
          lineColor: [226, 232, 240],
          lineWidth: 0.1,
        },
        headStyles: {
          fillColor: [15, 23, 42],
          textColor: [255, 255, 255],
          fontStyle: 'bold',
          fontSize: 11,
        },
        alternateRowStyles: {
          fillColor: [248, 250, 252],
        },
        bodyStyles: {
          textColor: [71, 85, 105],
        },
        columnStyles: {
          0: { cellWidth: 'auto', fontStyle: 'normal' },
          1: { cellWidth: 30, halign: 'center', fontStyle: 'bold' },
          2: { cellWidth: 45, halign: 'right', fontStyle: 'bold', textColor: [15, 23, 42] },
        },
        margin: { left: margin, right: margin },
      });

      // Footer
      const finalY = doc.lastAutoTable.finalY + 15;
      if (finalY < pageHeight - 30) {
        doc.setDrawColor(226, 232, 240);
        doc.line(margin, finalY, pageWidth - margin, finalY);
        
        doc.setTextColor(148, 163, 184);
        doc.setFontSize(9);
        doc.setFont('helvetica', 'normal');
        doc.text('Thank you for your order!', pageWidth / 2, finalY + 10, { align: 'center' });
        
        // Add date
        const currentDate = new Date().toLocaleDateString('en-US', { 
          year: 'numeric', 
          month: 'long', 
          day: 'numeric' 
        });
        doc.text(`Generated on: ${currentDate}`, pageWidth / 2, finalY + 18, { align: 'center' });
      }

      // Save the PDF
      const filename = `Shipping_Label_${order.orderNumber || 'Unknown'}.pdf`;
      doc.save(filename);
    } catch (error) {
      alert(`Failed to generate PDF: ${error.message || 'Unknown error'}.`);
    }
  };

  const getStatusBadge = (status) => {
    const badges = {
      accepted: 'badge badge-success',
      shipped: 'badge badge-info',
      delivered: 'badge badge-success',
    };
    return badges[status] || 'badge badge-gray';
  };

  const handleMarkShipped = async (order) => {
    if (!token || submittingId) return;
    if (requireBankVerification && order.paymentMethod === 'bank_transfer' && !isOrderPaid(order)) {
      const msg = 'Unverified bank transfer orders cannot be dispatched.';
      setActionError(msg);
      toast.error(msg);
      return;
    }
    setSubmittingId(order._id);
    setActionError('');
    try {
      const response = await fetch(`${API_BASE_URL}/api/tobeshipped/${order._id}/status`, {
        credentials: 'include',
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${token}`,
        },
        body: JSON.stringify({ status: 'shipped' }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        if (response.status === 409) await fetchToBeShipped();
        throw new Error(data.message || 'Failed to update status.');
      }
      setOrders(prev => prev.filter(o => o._id !== order._id));
      toast.success('Order marked as shipped and moved to Transit.');
    } catch (err) {
      setActionError(err.message || 'Failed to mark as shipped.');
      toast.error(err.message || 'Failed to mark as shipped.');
    } finally {
      setSubmittingId(null);
    }
  };

  const handleVerifyPayment = async ({ paymentStatus, paymentReference, paymentNotes }) => {
    if (!token || !verifyModalOrder || submittingId) return;
    const orderId = verifyModalOrder._id;
    setSubmittingId(orderId);
    setActionError('');
    try {
      const response = await fetch(`${API_BASE_URL}/api/tobeshipped/${orderId}/payment`, {
        credentials: 'include',
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${token}`,
        },
        body: JSON.stringify({ paymentStatus, paymentReference, paymentNotes }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        if (response.status === 409) await fetchToBeShipped();
        throw new Error(data.message || 'Failed to verify payment.');
      }
      setOrders(prev => prev.map(o => (o._id === orderId ? data : o)));
      setVerifyModalOrder(null);
      toast.success(paymentStatus === 'completed' ? 'Bank transfer verified.' : 'Bank transfer marked failed.');
    } catch (err) {
      setActionError(err.message || 'Failed to verify payment.');
      toast.error(err.message || 'Failed to verify payment.');
    } finally {
      setSubmittingId(null);
    }
  };

  const handleCancelOrder = async ({ reason, notifyCustomer }) => {
    if (!token || !cancelModalOrder || submittingId) return;
    const orderId = cancelModalOrder._id;
    setSubmittingId(orderId);
    setActionError('');
    try {
      const response = await fetch(`${API_BASE_URL}/api/tobeshipped/${orderId}/status`, {
        credentials: 'include',
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${token}`,
        },
        body: JSON.stringify({ status: 'cancelled', reason, notifyCustomer }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        if (response.status === 409) await fetchToBeShipped();
        if (data?.manualReconciliationRequired) {
          setOrders(prev => prev.map(o => (o._id === orderId ? { ...o, manualReconciliationRequired: true, manualReconciliationReason: data.message } : o)));
        }
        throw new Error(data.message || 'Failed to cancel shipment.');
      }
      setOrders(prev => prev.filter(o => o._id !== orderId));
      setCancelModalOrder(null);
      toast.success('Order cancelled pre-dispatch and reserved inventory restored.');
    } catch (err) {
      setActionError(err.message || 'Failed to cancel order.');
      toast.error(err.message || 'Failed to cancel order.');
    } finally {
      setSubmittingId(null);
    }
  };

  const toggleExpand = (orderId) => {
    setExpandedOrders(prev => ({
      ...prev,
      [orderId]: !prev[orderId]
    }));
  };

  const handleImageError = (e) => {
    e.target.style.display = 'none';
    if (e.target.nextElementSibling) {
      e.target.nextElementSibling.style.display = 'flex';
    }
  };

  if (loading) {
    return (
      <div className="loading-container">
        <div className="loading-spinner"></div>
        <p className="loading-text">Loading Ready to ship...</p>
      </div>
    );
  }

  if (error) {
    return (
      <div className="alert alert-error">
        {error}
      </div>
    );
  }

  return (
    <div>
      {/* Page Header */}
      <div style={{ marginBottom: '1.5rem', display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.75rem' }}>
        <div>
          <h1 className="page-title">Ready to ship</h1>
          <p className="page-subtitle" style={{ marginBottom: 0 }}>{orders.length} orders ready for shipment</p>
        </div>
        <button onClick={fetchToBeShipped} className="admin-btn">Refresh</button>
      </div>

      {actionError && (
        <div className="alert alert-error" style={{ marginBottom: '1rem', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.75rem' }}>
          <span>{actionError}</span>
          <button type="button" onClick={() => setActionError('')} className="admin-btn" style={{ padding: '0.2rem 0.5rem' }}>Dismiss</button>
        </div>
      )}

      {/* Orders Table */}
      {orders.length === 0 ? (
        <div className="admin-card">
          <div className="empty-state">
            <div className="empty-state-icon"><FontAwesomeIcon icon={faBox} /></div>
            <div className="empty-state-title">No orders to ship</div>
            <div className="empty-state-text">Orders will appear here once they are accepted</div>
          </div>
        </div>
      ) : (
        <div className="admin-table-container">
          <div className="admin-table-scroll">
          <table className="admin-table">
            <thead>
              <tr>
                <th style={{ width: '130px' }}>Order ID</th>
                <th>Customer</th>
                <th>Contact</th>
                <th>Shipping Address</th>
                <th style={{ width: '120px' }}>Status</th>
                <th style={{ width: '160px' }}>Payment</th>
                <th style={{ width: '130px' }}>Total Price</th>
                <th style={{ width: '260px', textAlign: 'right' }}>Actions</th>
              </tr>
            </thead>
            <tbody>
              {orders.map((order) => {
                const paid = isOrderPaid(order);
                const dispatchBlocked = requireBankVerification && order.paymentMethod === 'bank_transfer' && !paid;
                const payMeta = getPaymentStatusMeta(order);
                const receiptUrl = getSafeReceiptUrl(API_BASE_URL, order.bankTransferProof);
                return (
                <React.Fragment key={order._id}>
                  <tr>
                    <td>
                      <span style={{ fontWeight: '600', color: '#0f172a', whiteSpace: 'nowrap' }}>
                        #{order.orderNumber || 'N/A'}
                      </span>
                    </td>
                    <td>
                      <span style={{ fontWeight: '600', color: '#0f172a' }}>
                        {order.customerName || 'N/A'}
                      </span>
                    </td>
                    <td style={{ color: '#64748b', fontSize: '0.875rem' }}>
                      {order.mobileNumber || 'N/A'}
                    </td>
                    <td style={{ color: '#64748b', fontSize: '0.875rem' }}>
                      <div>{order.address || 'N/A'}</div>
                      <div style={{ fontSize: '0.8125rem', color: '#94a3b8', marginTop: '0.125rem' }}>
                        {order.city}, {order.postalCode}
                      </div>
                    </td>
                    <td>
                      <span className={getStatusBadge(order.status)}>
                        {order.status || 'accepted'}
                      </span>
                      {order.manualReconciliationRequired && (
                        <div style={{ marginTop: '0.35rem' }}>
                          <span className="badge badge-error" title={order.manualReconciliationReason || ''}>Manual Reconciliation</span>
                        </div>
                      )}
                    </td>
                    <td>
                      <div style={{ display: 'flex', flexDirection: 'column', gap: '0.25rem', alignItems: 'flex-start' }}>
                        <span style={{ fontSize: '0.75rem', fontWeight: 600, color: '#475569' }}>{getPaymentMethodLabel(order.paymentMethod)}</span>
                        <span className={payMeta.className}>{payMeta.label}</span>
                        {receiptUrl && (
                          <a href={receiptUrl} target="_blank" rel="noopener noreferrer" style={{ fontSize: '0.75rem', color: '#2563eb' }}>Receipt ↗</a>
                        )}
                        {order.paidAt && <span style={{ fontSize: '0.7rem', color: '#64748b' }}>{formatDateTime(order.paidAt)}</span>}
                      </div>
                    </td>
                    <td style={{ fontWeight: '600', color: '#0f172a', whiteSpace: 'nowrap' }}>
                      LKR {order.totalPrice?.toLocaleString() || 'N/A'}
                    </td>
                    <td>
                      <div className="table-actions" style={{ justifyContent: 'flex-end', gap: '0.5rem', flexWrap: 'wrap' }}>
                        {order.paymentMethod === 'bank_transfer' && !paid && (
                          <button
                            type="button"
                            onClick={() => setVerifyModalOrder(order)}
                            disabled={submittingId === order._id}
                            className="admin-btn admin-btn-primary"
                          >
                            Verify Payment
                          </button>
                        )}
                        <button
                          onClick={() => handleMarkShipped(order)}
                          disabled={submittingId === order._id || dispatchBlocked}
                          className="admin-btn"
                          title={dispatchBlocked ? 'Verify bank transfer payment before dispatch' : 'Mark as Shipped (move to Transit)'}
                        >
                          Mark as Shipped
                        </button>
                        <button
                          type="button"
                          onClick={() => setCancelModalOrder(order)}
                          disabled={submittingId === order._id || !extendedEnabled}
                          className="admin-btn admin-btn-delete"
                          title={extendedEnabled ? 'Cancel accepted order before dispatch' : 'Disabled until FULFILLMENT_EXTENDED_ACTIONS_ENABLED=true on backend'}
                        >
                          Cancel Order
                        </button>
                        <button onClick={() => toggleExpand(order._id)} className="admin-btn" title={expandedOrders[order._id] ? 'Hide Items' : 'View Items'}>{expandedOrders[order._id] ? 'Hide' : 'View'}</button>
                        <button onClick={() => downloadPdf(order)} className="admin-btn" title="Download Shipping Label">PDF</button>
                      </div>
                    </td>
                  </tr>

                  {expandedOrders[order._id] && order.orderItems && order.orderItems.length > 0 && (
                    <tr>
                      <td colSpan="8" style={{ backgroundColor: '#f8fafc', padding: '1.5rem' }}>
                        {order.manualReconciliationRequired && (
                          <div className="alert alert-error" style={{ marginBottom: '1rem' }}>
                            <strong>Manual reconciliation required:</strong> {order.manualReconciliationReason}
                          </div>
                        )}
                        <h4 style={{ fontWeight: 600, marginBottom: '1rem', color: '#0f172a', fontSize: '0.9375rem' }}>
                          Products in this order:
                        </h4>
                        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(250px, 1fr))', gap: '1rem' }}>
                          {order.orderItems.map((item, index) => {
                            // Get variation image if available, otherwise use item.image
                            const variationImage = item.selectedVariation?.images && item.selectedVariation.images.length > 0
                              ? item.selectedVariation.images[0]
                              : null;
                            const displayImage = variationImage || item.image;
                            
                            // Get variation attributes
                            let variationAttrs = {};
                            if (item.selectedVariation && item.selectedVariation.attributes) {
                              if (item.selectedVariation.attributes instanceof Map) {
                                for (const [key, value] of item.selectedVariation.attributes.entries()) {
                                  variationAttrs[key] = value;
                                }
                              } else {
                                variationAttrs = item.selectedVariation.attributes;
                              }
                            }
                            
                            return (
                              <div key={index} style={{
                                display: 'flex',
                                gap: '1rem',
                                padding: '1rem',
                                backgroundColor: 'white',
                                borderRadius: 'var(--border-radius-sm)',
                                border: '1px solid var(--border-color)'
                              }}>
                                <div style={{ flexShrink: 0 }}>
                                  {displayImage ? (
                                    <>
                                      <img
                                        src={getImageUrl(displayImage)}
                                        alt={item.name}
                                        style={{
                                          width: '60px',
                                          height: '60px',
                                          objectFit: 'cover',
                                          borderRadius: 'var(--border-radius-sm)',
                                          border: '1px solid var(--border-color)'
                                        }}
                                        onError={handleImageError}
                                      />
                                      <div style={{
                                        display: 'none',
                                        width: '60px',
                                        height: '60px',
                                        alignItems: 'center',
                                        justifyContent: 'center',
                                        backgroundColor: 'var(--gray-100)',
                                        borderRadius: 'var(--border-radius-sm)',
                                        border: '1px solid var(--border-color)'
                                      }}>
                                        📷
                                      </div>
                                    </>
                                  ) : (
                                    <div style={{
                                      width: '60px',
                                      height: '60px',
                                      display: 'flex',
                                      alignItems: 'center',
                                      justifyContent: 'center',
                                      backgroundColor: 'var(--gray-100)',
                                      borderRadius: 'var(--border-radius-sm)',
                                      border: '1px solid var(--border-color)'
                                    }}>
                                      📷
                                    </div>
                                  )}
                                </div>
                                <div style={{ flex: 1, fontSize: '0.9rem' }}>
                                  <div className="text-bold" style={{ marginBottom: '0.25rem' }}>{item.name}</div>
                                  
                                  {/* Show variation attributes if available */}
                                  {Object.keys(variationAttrs).length > 0 ? (
                                    <div className="text-secondary" style={{ marginBottom: '0.25rem', fontSize: '0.8125rem' }}>
                                      {Object.entries(variationAttrs).map(([key, value], attrIdx) => (
                                        <span key={attrIdx} style={{ marginRight: '0.75rem' }}>
                                          <strong>{key.charAt(0).toUpperCase() + key.slice(1)}:</strong> {value}
                                        </span>
                                      ))}
                                    </div>
                                  ) : item.selectedColor ? (
                                    <div className="text-secondary" style={{ marginBottom: '0.25rem' }}>
                                      Color: {item.selectedColor}
                                    </div>
                                  ) : null}
                                  
                                  <div className="text-secondary">Quantity: <strong>{item.quantity}</strong></div>
                                  <div className="text-bold" style={{ marginTop: '0.25rem' }}>
                                    Rs. {item.price?.toLocaleString('en-LK', { minimumFractionDigits: 2 })} × {item.quantity} = Rs. {(item.price * item.quantity)?.toLocaleString('en-LK', { minimumFractionDigits: 2 })}
                                  </div>
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      </td>
                    </tr>
                  )}
                </React.Fragment>
                );
              })}
            </tbody>
          </table>
          </div>
        </div>
      )}

      {verifyModalOrder && (
        <VerifyPaymentModal
          order={verifyModalOrder}
          mode="bank_transfer"
          apiBaseUrl={API_BASE_URL}
          submitting={submittingId === verifyModalOrder._id}
          onClose={() => setVerifyModalOrder(null)}
          onSubmit={handleVerifyPayment}
        />
      )}

      {cancelModalOrder && (
        <DeclineOrCancelModal
          order={cancelModalOrder}
          actionType="cancel"
          submitting={submittingId === cancelModalOrder._id}
          onClose={() => setCancelModalOrder(null)}
          onSubmit={handleCancelOrder}
        />
      )}
    </div>
  );
};

export default ToBeShippedList;
