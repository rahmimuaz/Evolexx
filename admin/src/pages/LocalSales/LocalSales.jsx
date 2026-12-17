import React, { useState, useEffect, useCallback } from 'react';
import axios from '../../utils/api';
import { useAuth } from '../../context/AuthContext';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import {
  faReceipt,
  faPlus,
  faTrash,
  faDownload,
  faQrcode,
  faEye,
  faBan,
  faBoxes,
  faMoneyBillWave,
  faExclamationTriangle,
  faSync,
} from '@fortawesome/free-solid-svg-icons';
import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import { QRCodeSVG } from 'qrcode.react';
import './LocalSales.css';

const POS_ATTEMPT_STORAGE_KEY = 'evolexx_pos_attempt_key';

const generateAttemptKey = () => {
  if (typeof window !== 'undefined' && window.crypto?.randomUUID) {
    return `pos-${window.crypto.randomUUID()}`;
  }
  return `pos-${Date.now()}-${Math.random().toString(36).slice(2, 14)}`;
};

const getOrCreateAttemptKey = () => {
  try {
    const existing = sessionStorage.getItem(POS_ATTEMPT_STORAGE_KEY);
    if (existing && existing.length >= 16) return existing;
    const fresh = generateAttemptKey();
    sessionStorage.setItem(POS_ATTEMPT_STORAGE_KEY, fresh);
    return fresh;
  } catch {
    return generateAttemptKey();
  }
};

const rotateAttemptKey = () => {
  const fresh = generateAttemptKey();
  try {
    sessionStorage.setItem(POS_ATTEMPT_STORAGE_KEY, fresh);
  } catch {
    /* ignore storage failures */
  }
  return fresh;
};

const formatAttrs = (attrs) => {
  if (!attrs) return '';
  const obj = attrs instanceof Map ? Object.fromEntries(attrs.entries()) : attrs;
  return Object.entries(obj)
    .map(([k, v]) => `${k}: ${v}`)
    .join(', ');
};

const getProductEffectiveStock = (product) => {
  if (!product) return 0;
  if (typeof product.effectiveStock === 'number') return product.effectiveStock;
  if (product.hasVariations && Array.isArray(product.variations)) {
    return product.variations
      .filter((v) => v && v.isActive !== false)
      .reduce((sum, v) => sum + Math.max(0, Number(v.stock) || 0), 0);
  }
  return Math.max(0, Number(product.stock) || 0);
};

const INITIAL_FORM = {
  customerName: '',
  customerPhone: '',
  customerEmail: '',
  customerAddress: '',
  paymentMethod: 'cash',
  paymentStatus: 'paid',
  collectedAmount: '',
  notes: '',
  items: [],
  subtotal: 0,
  tax: 0,
  discount: 0,
  totalAmount: 0,
};

const LocalSales = () => {
  const { token } = useAuth();
  const [sales, setSales] = useState([]);
  const [products, setProducts] = useState([]);
  const [loading, setLoading] = useState(true);
  const [showForm, setShowForm] = useState(false);
  const [selectedSale, setSelectedSale] = useState(null);
  const [showQRModal, setShowQRModal] = useState(false);

  const [formData, setFormData] = useState(INITIAL_FORM);
  const [attemptKey, setAttemptKey] = useState(getOrCreateAttemptKey);
  const [submitting, setSubmitting] = useState(false);
  const [recoveryNotice, setRecoveryNotice] = useState('');
  const [formError, setFormError] = useState('');

  const [voidModalSale, setVoidModalSale] = useState(null);
  const [voidReason, setVoidReason] = useState('');
  const [voidRefundRequired, setVoidRefundRequired] = useState(true);

  const [restockModalSale, setRestockModalSale] = useState(null);
  const [itemDispositions, setItemDispositions] = useState([]);
  const [restockNotes, setRestockNotes] = useState('');

  const [refundModalSale, setRefundModalSale] = useState(null);
  const [refundReference, setRefundReference] = useState('');
  const [refundNotes, setRefundNotes] = useState('');

  const [actionBusy, setActionBusy] = useState(false);
  const [modalError, setModalError] = useState('');

  const [currentItem, setCurrentItem] = useState({
    product: '',
    quantity: 1,
    unitPrice: 0,
    selectedVariation: null,
    variationIndex: '',
  });

  const API_BASE_URL = process.env.REACT_APP_API_BASE_URL || '';

  const fetchSales = useCallback(async () => {
    try {
      const response = await axios.get(`${API_BASE_URL}/api/local-sales`, {
        headers: token ? { Authorization: `Bearer ${token}` } : undefined,
      });
      setSales(Array.isArray(response.data) ? response.data : []);
    } catch {
      /* keep current list on transient fetch failure */
    } finally {
      setLoading(false);
    }
  }, [API_BASE_URL, token]);

  const fetchProducts = useCallback(async () => {
    try {
      const response = await axios.get(`${API_BASE_URL}/api/products/admin/list`);
      setProducts(Array.isArray(response.data) ? response.data : []);
    } catch {
      /* ignore */
    }
  }, [API_BASE_URL]);

  useEffect(() => {
    fetchSales();
    fetchProducts();
  }, [fetchSales, fetchProducts]);

  const activeProducts = products.filter(
    (p) => p.status !== 'archived' && p.status !== 'inactive' && p.isActive !== false && !p.archivedAt
  );

  const handleProductSelect = (productId) => {
    const product = products.find((p) => p._id === productId);
    if (product) {
      setCurrentItem({
        product: productId,
        quantity: 1,
        unitPrice: product.discountPrice || product.price || 0,
        selectedVariation: null,
        variationIndex: '',
      });
    } else {
      setCurrentItem({ product: '', quantity: 1, unitPrice: 0, selectedVariation: null, variationIndex: '' });
    }
  };

  const handleVariationSelect = (variation, idxStr) => {
    const attributes =
      variation.attributes instanceof Map
        ? Object.fromEntries(variation.attributes.entries())
        : variation.attributes || {};

    setCurrentItem({
      ...currentItem,
      variationIndex: idxStr,
      selectedVariation: {
        attributes,
        sku: variation.sku || '',
      },
      unitPrice: parseFloat(variation.discountPrice || variation.price || currentItem.unitPrice || 0),
    });
  };

  const addItem = () => {
    if (!currentItem.product || currentItem.quantity < 1) {
      setFormError('Please select a product and enter a valid quantity.');
      return;
    }
    const product = products.find((p) => p._id === currentItem.product);
    if (!product) return;
    if (product.hasVariations && !currentItem.selectedVariation) {
      setFormError('Please select a product variation.');
      return;
    }
    setFormError('');
    const itemTotal = currentItem.quantity * currentItem.unitPrice;
    const newItem = {
      product: currentItem.product,
      productName: product.name,
      productCode: product.productCode || product.productId || '',
      variationSku: currentItem.selectedVariation?.sku || '',
      quantity: parseInt(currentItem.quantity, 10),
      unitPrice: parseFloat(currentItem.unitPrice),
      totalPrice: itemTotal,
      selectedVariation:
        currentItem.selectedVariation && currentItem.selectedVariation.attributes
          ? { attributes: currentItem.selectedVariation.attributes }
          : null,
    };

    const nextItems = [...formData.items, newItem];
    const nextSubtotal = nextItems.reduce((sum, it) => sum + it.totalPrice, 0);
    setFormData((prev) => ({
      ...prev,
      items: nextItems,
      subtotal: nextSubtotal,
      totalAmount: Math.max(0, nextSubtotal + (Number(prev.tax) || 0) - (Number(prev.discount) || 0)),
    }));

    setCurrentItem({ product: '', quantity: 1, unitPrice: 0, selectedVariation: null, variationIndex: '' });
  };

  const removeItem = (index) => {
    const nextItems = formData.items.filter((_, i) => i !== index);
    const nextSubtotal = nextItems.reduce((sum, it) => sum + it.totalPrice, 0);
    setFormData((prev) => ({
      ...prev,
      items: nextItems,
      subtotal: nextSubtotal,
      totalAmount: Math.max(0, nextSubtotal + (Number(prev.tax) || 0) - (Number(prev.discount) || 0)),
    }));
  };

  useEffect(() => {
    const total = Math.max(0, formData.subtotal + (Number(formData.tax) || 0) - (Number(formData.discount) || 0));
    setFormData((prev) => (prev.totalAmount === total ? prev : { ...prev, totalAmount: total }));
  }, [formData.subtotal, formData.tax, formData.discount]);

  const effectiveCollected =
    formData.paymentStatus === 'paid'
      ? formData.totalAmount
      : formData.paymentStatus === 'unpaid'
        ? 0
        : Number(formData.collectedAmount || 0);
  const effectiveOutstanding = Math.max(0, Math.round((formData.totalAmount - effectiveCollected) * 100) / 100);

  const finalizeCreatedSale = (sale) => {
    setShowForm(false);
    setFormData(INITIAL_FORM);
    setFormError('');
    setRecoveryNotice('');
    setAttemptKey(rotateAttemptKey());
    fetchSales();
    fetchProducts();
    setSelectedSale(sale);
    setShowQRModal(true);
  };

  const handleCheckAttemptStatus = async () => {
    setFormError('');
    try {
      const { data } = await axios.get(`${API_BASE_URL}/api/local-sales/idempotency/${encodeURIComponent(attemptKey)}`);
      if (data?.status === 'completed' && data?.sale) {
        finalizeCreatedSale(data.sale);
        return;
      }
      if (data?.status === 'in_progress') {
        setRecoveryNotice('This POS submission is still processing on the server. Wait a moment and check again.');
      }
    } catch (err) {
      if (err?.response?.status === 404) {
        setRecoveryNotice('No committed sale was found for this attempt key yet. You can safely retry.');
      } else {
        setFormError(err?.response?.data?.message || 'Unable to verify POS attempt status.');
      }
    }
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (submitting) return;
    setFormError('');
    setRecoveryNotice('');

    if (!formData.customerName.trim() || !formData.customerPhone.trim() || formData.items.length === 0) {
      setFormError('Please fill in customer details and add at least one item.');
      return;
    }
    if (formData.paymentStatus === 'partial') {
      const col = Number(formData.collectedAmount);
      if (!Number.isFinite(col) || col <= 0 || col >= formData.totalAmount) {
        setFormError(`Partial payment requires collected amount strictly between 0 and Rs. ${formData.totalAmount}.`);
        return;
      }
    }

    const saleData = {
      customerName: formData.customerName.trim(),
      customerPhone: formData.customerPhone.trim(),
      customerEmail: formData.customerEmail || undefined,
      customerAddress: formData.customerAddress || undefined,
      paymentMethod: formData.paymentMethod,
      paymentStatus: formData.paymentStatus,
      ...(formData.paymentStatus === 'partial'
        ? { collectedAmount: Number(formData.collectedAmount) }
        : formData.paymentStatus === 'unpaid'
          ? { collectedAmount: 0 }
          : {}),
      notes: formData.notes || undefined,
      items: formData.items.map((item) => ({
        product: item.product,
        quantity: item.quantity,
        unitPrice: item.unitPrice,
        selectedVariation:
          item.selectedVariation && Object.keys(item.selectedVariation).length > 0
            ? { attributes: item.selectedVariation.attributes }
            : null,
      })),
      subtotal: formData.subtotal,
      tax: Number(formData.tax) || 0,
      discount: Number(formData.discount) || 0,
      totalAmount: formData.totalAmount,
    };

    setSubmitting(true);
    try {
      const response = await axios.post(`${API_BASE_URL}/api/local-sales`, saleData, {
        headers: {
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
          'Content-Type': 'application/json',
          'Idempotency-Key': attemptKey,
        },
      });
      finalizeCreatedSale(response.data);
    } catch (error) {
      const status = error?.response?.status;
      const msg = error?.response?.data?.message || error?.message || 'Error creating local sale.';
      setFormError(msg);
      if (!status || status >= 500 || status === 409) {
        setRecoveryNotice(
          'The response was uncertain or conflicted. Use "Check Attempt Status" or retry with the same key to avoid duplicate invoices.'
        );
      }
    } finally {
      setSubmitting(false);
    }
  };

  const openVoidModal = (sale) => {
    const collected =
      sale.collectedAmount !== undefined && sale.collectedAmount !== null
        ? Number(sale.collectedAmount) || 0
        : Number(sale.totalAmount) || 0;
    setVoidModalSale(sale);
    setVoidReason('');
    setVoidRefundRequired(collected > 0);
    setModalError('');
  };

  const handleConfirmVoid = async (e) => {
    e.preventDefault();
    if (!voidModalSale || actionBusy) return;
    setActionBusy(true);
    setModalError('');
    try {
      const { data } = await axios.post(`${API_BASE_URL}/api/local-sales/${voidModalSale._id}/void`, {
        reason: voidReason.trim(),
        refundRequired: voidRefundRequired,
      });
      setSales((prev) => prev.map((s) => (s._id === data._id ? data : s)));
      setVoidModalSale(null);
    } catch (err) {
      setModalError(err?.response?.data?.message || 'Failed to void local sale.');
    } finally {
      setActionBusy(false);
    }
  };

  const openRestockModal = (sale) => {
    setRestockModalSale(sale);
    setRestockNotes('');
    setModalError('');
    setItemDispositions(
      (sale.items || []).map((item, idx) => ({
        itemIndex: idx,
        label: `${item.productName}${item.variationSku ? ` (${item.variationSku})` : ''}`,
        quantity: item.quantity,
        sellableQty: item.quantity,
        damagedQty: 0,
        lostQty: 0,
        unreturnedQty: 0,
        notes: '',
      }))
    );
  };

  const updateItemDisposition = (idx, field, value) => {
    const num = field === 'notes' ? value : Math.max(0, parseInt(value, 10) || 0);
    setItemDispositions((prev) =>
      prev.map((row, i) => (i === idx ? { ...row, [field]: num } : row))
    );
  };

  const handleConfirmRestock = async (e) => {
    e.preventDefault();
    if (!restockModalSale || actionBusy) return;
    for (const row of itemDispositions) {
      const sum = row.sellableQty + row.damagedQty + row.lostQty + row.unreturnedQty;
      if (sum !== row.quantity) {
        setModalError(`Quantities for "${row.label}" must sum to ${row.quantity} (currently ${sum}).`);
        return;
      }
    }
    setActionBusy(true);
    setModalError('');
    try {
      const { data } = await axios.patch(`${API_BASE_URL}/api/local-sales/${restockModalSale._id}/restock`, {
        notes: restockNotes.trim(),
        itemDispositions: itemDispositions.map(({ itemIndex, sellableQty, damagedQty, lostQty, unreturnedQty, notes }) => ({
          itemIndex,
          sellableQty,
          damagedQty,
          lostQty,
          unreturnedQty,
          notes,
        })),
      });
      setSales((prev) => prev.map((s) => (s._id === data._id ? data : s)));
      fetchProducts();
      setRestockModalSale(null);
    } catch (err) {
      setModalError(err?.response?.data?.message || 'Failed to record physical inspection.');
      fetchSales();
    } finally {
      setActionBusy(false);
    }
  };

  const openRefundModal = (sale) => {
    setRefundModalSale(sale);
    setRefundReference('');
    setRefundNotes('');
    setModalError('');
  };

  const handleConfirmRefund = async (e) => {
    e.preventDefault();
    if (!refundModalSale || actionBusy) return;
    setActionBusy(true);
    setModalError('');
    const collected =
      refundModalSale.collectedAmount !== undefined && refundModalSale.collectedAmount !== null
        ? Number(refundModalSale.collectedAmount) || 0
        : Number(refundModalSale.totalAmount) || 0;
    try {
      const { data } = await axios.patch(`${API_BASE_URL}/api/local-sales/${refundModalSale._id}/refund`, {
        refundReference: refundReference.trim(),
        refundNotes: refundNotes.trim(),
        refundedAmount: collected,
      });
      setSales((prev) => prev.map((s) => (s._id === data._id ? data : s)));
      setRefundModalSale(null);
    } catch (err) {
      setModalError(err?.response?.data?.message || 'Failed to record refund.');
    } finally {
      setActionBusy(false);
    }
  };

  const downloadPDF = (sale) => {
    const doc = new jsPDF();
    const pageWidth = doc.internal.pageSize.width;
    const margin = 15;

    doc.setFillColor(15, 23, 42);
    doc.rect(0, 0, pageWidth, 40, 'F');
    doc.setTextColor(255, 255, 255);
    doc.setFontSize(20);
    doc.setFont('helvetica', 'bold');
    doc.text(sale.status === 'voided' ? 'INVOICE (VOIDED)' : 'INVOICE', pageWidth / 2, 20, { align: 'center' });
    doc.setFontSize(12);
    doc.text(`Invoice #: ${sale.invoiceNumber}`, pageWidth / 2, 30, { align: 'center' });

    let yPos = 50;
    doc.setTextColor(0, 0, 0);
    doc.setFontSize(11);
    doc.setFont('helvetica', 'bold');
    doc.text('CUSTOMER DETAILS', margin, yPos);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(10);
    yPos += 8;
    doc.text(`Name: ${sale.customerName}`, margin, yPos);
    yPos += 6;
    doc.text(`Phone: ${sale.customerPhone}`, margin, yPos);
    if (sale.customerEmail) {
      yPos += 6;
      doc.text(`Email: ${sale.customerEmail}`, margin, yPos);
    }
    if (sale.customerAddress) {
      yPos += 6;
      doc.text(`Address: ${sale.customerAddress}`, margin, yPos);
    }
    yPos += 10;

    const tableColumns = ['Product / SKU', 'Qty', 'Unit Price', 'Total'];
    const tableRows = (sale.items || []).map((item) => {
      let productName = item.productName;
      const attrStr = formatAttrs(item.selectedVariation?.attributes);
      if (attrStr) productName += ` (${attrStr})`;
      if (item.variationSku || item.productCode) {
        productName += ` [${item.variationSku || item.productCode}]`;
      }
      return [
        productName,
        String(item.quantity),
        `Rs. ${Number(item.unitPrice || 0).toLocaleString()}`,
        `Rs. ${Number(item.totalPrice || 0).toLocaleString()}`,
      ];
    });

    autoTable(doc, {
      head: [tableColumns],
      body: tableRows,
      startY: yPos,
      theme: 'striped',
      styles: { fontSize: 10, cellPadding: 5 },
      headStyles: { fillColor: [15, 23, 42], textColor: [255, 255, 255], fontStyle: 'bold' },
      margin: { left: margin, right: margin },
    });

    yPos = doc.lastAutoTable.finalY + 10;
    doc.setFontSize(10);
    doc.text(`Total: Rs. ${Number(sale.totalAmount || 0).toLocaleString()}`, pageWidth - margin, yPos, { align: 'right' });
    const colAmt = sale.collectedAmount ?? sale.totalAmount;
    yPos += 6;
    doc.text(
      `Payment (${(sale.paymentStatus || 'paid').toUpperCase()}): Collected Rs. ${Number(colAmt || 0).toLocaleString()} · Outstanding Rs. ${Number(sale.outstandingAmount || 0).toLocaleString()}`,
      pageWidth - margin,
      yPos,
      { align: 'right' }
    );

    doc.save(`Invoice_${sale.invoiceNumber}.pdf`);
  };

  const shareInvoice = async (sale) => {
    try {
      const { data } = await axios.post(`${API_BASE_URL}/api/local-sales/${sale._id}/share`);
      setSales((current) => current.map((item) => (item._id === data._id ? data : item)));
      setSelectedSale(data);
      setShowQRModal(true);
    } catch {
      alert('Unable to generate invoice link. Please try again.');
    }
  };

  const getInvoiceUrl = (saleId) => {
    const clientUrl = process.env.REACT_APP_CLIENT_URL || 'http://localhost:3000';
    const sale = sales.find((s) => s._id === saleId) || selectedSale;
    return `${clientUrl}/invoice/${saleId}?token=${sale?.shareToken || ''}`;
  };

  if (loading) {
    return (
      <div className="loading-container">
        <div className="loading-spinner"></div>
        <p className="loading-text">Loading local sales...</p>
      </div>
    );
  }

  return (
    <div className="local-sales-container">
      <div className="page-header">
        <h1 className="page-title">
          <FontAwesomeIcon icon={faReceipt} /> Local Sales (POS)
        </h1>
        <button type="button" className="btn btn-primary" onClick={() => setShowForm(!showForm)}>
          <FontAwesomeIcon icon={faPlus} /> {showForm ? 'Cancel' : 'New Sale'}
        </button>
      </div>

      {showForm && (
        <div className="local-sales-form-card">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.5rem', marginBottom: '0.75rem' }}>
            <h2 style={{ margin: 0 }}>Create New Local Sale</h2>
            <span style={{ fontSize: '0.75rem', color: '#64748b', fontFamily: 'monospace' }}>
              Attempt Key: {attemptKey.slice(0, 18)}...
            </span>
          </div>

          {formError && <div className="alert alert-error" style={{ marginBottom: '0.75rem' }}>{formError}</div>}
          {recoveryNotice && (
            <div className="alert alert-warning" style={{ marginBottom: '0.75rem', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap' }}>
              <span>{recoveryNotice}</span>
              <div style={{ display: 'flex', gap: '0.4rem' }}>
                <button type="button" className="btn btn-sm btn-secondary" onClick={handleCheckAttemptStatus}>
                  <FontAwesomeIcon icon={faSync} /> Check Attempt Status
                </button>
                <button
                  type="button"
                  className="btn btn-sm btn-secondary"
                  onClick={() => {
                    setAttemptKey(rotateAttemptKey());
                    setRecoveryNotice('');
                    setFormError('');
                  }}
                >
                  New Attempt Key
                </button>
              </div>
            </div>
          )}

          <form onSubmit={handleSubmit}>
            <div className="form-row">
              <div className="form-group">
                <label>Customer Name *</label>
                <input
                  type="text"
                  value={formData.customerName}
                  onChange={(e) => setFormData({ ...formData, customerName: e.target.value })}
                  required
                />
              </div>
              <div className="form-group">
                <label>Customer Phone *</label>
                <input
                  type="text"
                  value={formData.customerPhone}
                  onChange={(e) => setFormData({ ...formData, customerPhone: e.target.value })}
                  required
                />
              </div>
            </div>

            <div className="form-row">
              <div className="form-group">
                <label>Customer Email</label>
                <input
                  type="email"
                  value={formData.customerEmail}
                  onChange={(e) => setFormData({ ...formData, customerEmail: e.target.value })}
                />
              </div>
              <div className="form-group">
                <label>Customer Address</label>
                <input
                  type="text"
                  value={formData.customerAddress}
                  onChange={(e) => setFormData({ ...formData, customerAddress: e.target.value })}
                />
              </div>
            </div>

            <div className="form-row">
              <div className="form-group">
                <label>Payment Method</label>
                <select
                  value={formData.paymentMethod}
                  onChange={(e) => setFormData({ ...formData, paymentMethod: e.target.value })}
                >
                  <option value="cash">Cash</option>
                  <option value="card">Card</option>
                  <option value="bank_transfer">Bank Transfer</option>
                  <option value="other">Other</option>
                </select>
              </div>
              <div className="form-group">
                <label>Payment Status</label>
                <select
                  value={formData.paymentStatus}
                  onChange={(e) =>
                    setFormData({
                      ...formData,
                      paymentStatus: e.target.value,
                      collectedAmount: e.target.value === 'partial' ? formData.collectedAmount : '',
                    })
                  }
                >
                  <option value="paid">Paid in Full</option>
                  <option value="partial">Partially Paid (Deposit)</option>
                  <option value="unpaid">Unpaid (Credit / Pay Later)</option>
                </select>
              </div>
              {formData.paymentStatus === 'partial' && (
                <div className="form-group">
                  <label>Collected Amount (Rs.) *</label>
                  <input
                    type="number"
                    min="1"
                    step="0.01"
                    value={formData.collectedAmount}
                    onChange={(e) => setFormData({ ...formData, collectedAmount: e.target.value })}
                    required
                  />
                </div>
              )}
              <div className="form-group">
                <label>Notes</label>
                <input
                  type="text"
                  value={formData.notes}
                  onChange={(e) => setFormData({ ...formData, notes: e.target.value })}
                  placeholder="Optional notes"
                />
              </div>
            </div>

            <div className="items-section">
              <h3>Add Items</h3>
              <div className="add-item-form">
                <div className="form-group">
                  <label>Product</label>
                  <select value={currentItem.product} onChange={(e) => handleProductSelect(e.target.value)}>
                    <option value="">Select Product</option>
                    {activeProducts.map((product) => (
                      <option key={product._id} value={product._id}>
                        {product.productCode ? `[${product.productCode}] ` : ''}
                        {product.name} — Stock: {getProductEffectiveStock(product)}
                      </option>
                    ))}
                  </select>
                </div>

                {currentItem.product &&
                  (() => {
                    const product = products.find((p) => p._id === currentItem.product);
                    if (product && product.hasVariations && product.variations?.length > 0) {
                      const activeVars = product.variations.filter((v) => v && v.isActive !== false);
                      return (
                        <div className="form-group">
                          <label>Variation</label>
                          <select
                            value={currentItem.variationIndex}
                            onChange={(e) => {
                              const idxStr = e.target.value;
                              if (idxStr !== '') {
                                const variation = activeVars[parseInt(idxStr, 10)];
                                if (variation) handleVariationSelect(variation, idxStr);
                              } else {
                                setCurrentItem({
                                  ...currentItem,
                                  variationIndex: '',
                                  selectedVariation: null,
                                  unitPrice: product.discountPrice || product.price || 0,
                                });
                              }
                            }}
                          >
                            <option value="">Select Variation</option>
                            {activeVars.map((v, idx) => (
                              <option key={v._id || idx} value={String(idx)}>
                                {formatAttrs(v.attributes)}
                                {v.sku ? ` [${v.sku}]` : ''} — Stock: {v.stock} — Rs. {v.discountPrice || v.price || product.price}
                              </option>
                            ))}
                          </select>
                        </div>
                      );
                    }
                    return null;
                  })()}

                <div className="form-group">
                  <label>Quantity</label>
                  <input
                    type="number"
                    min="1"
                    value={currentItem.quantity}
                    onChange={(e) => setCurrentItem({ ...currentItem, quantity: parseInt(e.target.value, 10) || 1 })}
                  />
                </div>

                <div className="form-group">
                  <label>Unit Price (Rs.)</label>
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    value={currentItem.unitPrice}
                    onChange={(e) => setCurrentItem({ ...currentItem, unitPrice: parseFloat(e.target.value) || 0 })}
                  />
                </div>

                <button type="button" className="btn btn-secondary" onClick={addItem}>
                  Add Item
                </button>
              </div>

              {formData.items.length > 0 && (
                <div className="items-list">
                  <table className="items-table">
                    <thead>
                      <tr>
                        <th>Product / Code / SKU</th>
                        <th>Qty</th>
                        <th>Unit Price</th>
                        <th>Total</th>
                        <th>Action</th>
                      </tr>
                    </thead>
                    <tbody>
                      {formData.items.map((item, index) => (
                        <tr key={index}>
                          <td>
                            <div>{item.productName}</div>
                            <small style={{ color: '#64748b' }}>
                              {[item.productCode, item.variationSku, formatAttrs(item.selectedVariation?.attributes)].filter(Boolean).join(' · ')}
                            </small>
                          </td>
                          <td>{item.quantity}</td>
                          <td>Rs. {item.unitPrice.toLocaleString()}</td>
                          <td>Rs. {item.totalPrice.toLocaleString()}</td>
                          <td>
                            <button type="button" className="btn btn-sm btn-danger" onClick={() => removeItem(index)}>
                              <FontAwesomeIcon icon={faTrash} />
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            <div className="totals-section">
              <div className="form-row">
                <div className="form-group">
                  <label>Subtotal (Rs.)</label>
                  <input type="number" value={formData.subtotal} readOnly className="readonly" />
                </div>
                <div className="form-group">
                  <label>Tax (Rs.)</label>
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    value={formData.tax}
                    onChange={(e) => setFormData({ ...formData, tax: parseFloat(e.target.value) || 0 })}
                  />
                </div>
                <div className="form-group">
                  <label>Discount (Rs.)</label>
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    value={formData.discount}
                    onChange={(e) => setFormData({ ...formData, discount: parseFloat(e.target.value) || 0 })}
                  />
                </div>
                <div className="form-group">
                  <label>Total Amount (Rs.)</label>
                  <input type="number" value={formData.totalAmount} readOnly className="readonly total-amount" />
                </div>
              </div>
              <div style={{ fontSize: '0.85rem', color: '#334155', marginTop: '0.35rem' }}>
                Collected Now: <strong>Rs. {effectiveCollected.toLocaleString()}</strong> · Outstanding Balance:{' '}
                <strong>Rs. {effectiveOutstanding.toLocaleString()}</strong>
              </div>
            </div>

            <div className="form-actions">
              <button type="submit" className="btn btn-primary" disabled={submitting}>
                {submitting ? 'Creating Sale...' : 'Create Sale & Generate Invoice'}
              </button>
            </div>
          </form>
        </div>
      )}

      <div className="sales-list">
        <h2>Recent Sales</h2>
        {sales.length === 0 ? (
          <div className="empty-state">
            <p>No local sales yet. Create your first sale!</p>
          </div>
        ) : (
          <div className="sales-table-container">
            <div className="admin-table-scroll">
              <table className="admin-table">
                <thead>
                  <tr>
                    <th>Invoice #</th>
                    <th>Customer</th>
                    <th>Items &amp; SKUs</th>
                    <th>Totals &amp; Payment</th>
                    <th>Status / Restock / Refund</th>
                    <th>Date</th>
                    <th>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {sales.map((sale) => {
                    const isVoided = sale.status === 'voided';
                    const collected =
                      sale.collectedAmount !== undefined && sale.collectedAmount !== null
                        ? Number(sale.collectedAmount) || 0
                        : Number(sale.totalAmount) || 0;
                    const outstanding = Number(sale.outstandingAmount) || 0;
                    const needsRestock = isVoided && !sale.restockResolved && !sale.stockRestored;
                    const needsRefund = isVoided && sale.refundRequired && sale.refundStatus !== 'issued';

                    return (
                      <tr key={sale._id} style={isVoided ? { background: '#fafafa' } : undefined}>
                        <td>
                          <strong>{sale.invoiceNumber}</strong>
                          {isVoided && (
                            <div style={{ fontSize: '0.72rem', fontWeight: 700, color: '#991b1b' }}>VOIDED</div>
                          )}
                        </td>
                        <td>
                          <div>{sale.customerName}</div>
                          <small style={{ color: '#64748b' }}>{sale.customerPhone}</small>
                        </td>
                        <td>
                          {(sale.items || []).map((it, idx) => (
                            <div key={idx} style={{ fontSize: '0.8rem', marginBottom: '0.15rem' }}>
                              {it.productName} × {it.quantity}
                              {(it.variationSku || it.productCode) && (
                                <span style={{ color: '#64748b', marginLeft: '0.3rem', fontFamily: 'monospace', fontSize: '0.72rem' }}>
                                  [{it.variationSku || it.productCode}]
                                </span>
                              )}
                            </div>
                          ))}
                        </td>
                        <td>
                          <div><strong>Rs. {Number(sale.totalAmount || 0).toLocaleString()}</strong></div>
                          <div style={{ fontSize: '0.75rem', color: '#475569' }}>
                            {(sale.paymentStatus || 'paid').toUpperCase()} · Col: Rs. {collected.toLocaleString()}
                            {outstanding > 0 ? ` · Out: Rs. ${outstanding.toLocaleString()}` : ''}
                          </div>
                        </td>
                        <td>
                          {isVoided ? (
                            <div style={{ fontSize: '0.76rem' }}>
                              <div>Restock: <strong>{(sale.restockDisposition || 'pending_inspection').replace(/_/g, ' ')}</strong></div>
                              <div>Refund: <strong>{sale.refundStatus || 'none'}</strong></div>
                              {sale.manualReconciliationRequired && (
                                <div style={{ color: '#991b1b', fontWeight: 700, marginTop: '0.2rem' }}>
                                  <FontAwesomeIcon icon={faExclamationTriangle} /> Manual reconciliation required
                                </div>
                              )}
                            </div>
                          ) : (
                            <span className="status-badge status-delivered">Completed</span>
                          )}
                        </td>
                        <td>{sale.saleDate ? new Date(sale.saleDate).toLocaleDateString() : '—'}</td>
                        <td>
                          <div className="table-actions" style={{ flexWrap: 'wrap' }}>
                            <button
                              type="button"
                              className="btn btn-sm btn-primary"
                              onClick={() => downloadPDF(sale)}
                              title="Download PDF"
                            >
                              <FontAwesomeIcon icon={faDownload} />
                            </button>
                            <button
                              type="button"
                              className="btn btn-sm btn-info"
                              onClick={() => shareInvoice(sale)}
                              title="View QR Code"
                            >
                              <FontAwesomeIcon icon={faQrcode} />
                            </button>
                            <a
                              href={sale.shareToken ? getInvoiceUrl(sale._id) : undefined}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="btn btn-sm btn-secondary"
                              title="View Invoice"
                            >
                              <FontAwesomeIcon icon={faEye} />
                            </a>
                            {!isVoided && (
                              <button
                                type="button"
                                className="btn btn-sm btn-danger"
                                onClick={() => openVoidModal(sale)}
                                title="Void Sale"
                              >
                                <FontAwesomeIcon icon={faBan} /> Void
                              </button>
                            )}
                            {needsRestock && (
                              <button
                                type="button"
                                className="btn btn-sm btn-secondary"
                                onClick={() => openRestockModal(sale)}
                              >
                                <FontAwesomeIcon icon={faBoxes} /> Inspect
                              </button>
                            )}
                            {needsRefund && (
                              <button
                                type="button"
                                className="btn btn-sm btn-primary"
                                onClick={() => openRefundModal(sale)}
                              >
                                <FontAwesomeIcon icon={faMoneyBillWave} /> Refund
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>

      {/* Void Sale Modal */}
      {voidModalSale && (
        <div className="modal-overlay" role="dialog" aria-modal="true" aria-label="Void local sale">
          <div className="modal-content" onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <h3>Void Sale — {voidModalSale.invoiceNumber}</h3>
              <button type="button" className="modal-close" onClick={() => setVoidModalSale(null)}>×</button>
            </div>
            <form onSubmit={handleConfirmVoid} className="modal-body">
              {modalError && <div className="alert alert-error">{modalError}</div>}
              <p style={{ fontSize: '0.85rem', color: '#475569' }}>
                Voiding preserves this invoice number and QR link for audit integrity without automatically restocking items or issuing a refund.
              </p>
              <div className="form-group">
                <label>Void Reason *</label>
                <input
                  type="text"
                  value={voidReason}
                  onChange={(e) => setVoidReason(e.target.value)}
                  required
                  maxLength={500}
                  placeholder="e.g., Customer returned unopened item"
                />
              </div>
              {(voidModalSale.collectedAmount ?? voidModalSale.totalAmount) > 0 && (
                <label style={{ display: 'flex', alignItems: 'center', gap: '0.45rem', marginBottom: '0.75rem', fontSize: '0.85rem' }}>
                  <input
                    type="checkbox"
                    checked={voidRefundRequired}
                    onChange={(e) => setVoidRefundRequired(e.target.checked)}
                  />
                  Flag collected funds (Rs. {Number(voidModalSale.collectedAmount ?? voidModalSale.totalAmount).toLocaleString()}) as refund required
                </label>
              )}
              <div className="modal-actions">
                <button type="button" className="btn btn-secondary" onClick={() => setVoidModalSale(null)}>Cancel</button>
                <button type="submit" className="btn btn-danger" disabled={actionBusy}>
                  {actionBusy ? 'Voiding...' : 'Confirm Void'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Per-Item Physical Restock Modal */}
      {restockModalSale && (
        <div className="modal-overlay" role="dialog" aria-modal="true" aria-label="Inspect voided sale items">
          <div className="modal-content" style={{ maxWidth: '680px' }} onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <h3>Physical Inspection — {restockModalSale.invoiceNumber}</h3>
              <button type="button" className="modal-close" onClick={() => setRestockModalSale(null)}>×</button>
            </div>
            <form onSubmit={handleConfirmRestock} className="modal-body">
              {modalError && <div className="alert alert-error">{modalError}</div>}
              <p style={{ fontSize: '0.83rem', color: '#475569', marginBottom: '0.75rem' }}>
                Only <strong>Sellable</strong> units are restored to available inventory. Damaged, lost, and unreturned units are logged without restocking.
              </p>
              {itemDispositions.map((row, idx) => (
                <div key={row.itemIndex} style={{ border: '1px solid #e2e8f0', borderRadius: '0.5rem', padding: '0.75rem', marginBottom: '0.65rem' }}>
                  <div style={{ fontWeight: 700, fontSize: '0.85rem', marginBottom: '0.5rem' }}>
                    {row.label} (Sold Qty: {row.quantity})
                  </div>
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: '0.5rem' }}>
                    <div>
                      <label style={{ fontSize: '0.72rem' }}>Sellable</label>
                      <input type="number" min="0" max={row.quantity} value={row.sellableQty} onChange={(e) => updateItemDisposition(idx, 'sellableQty', e.target.value)} />
                    </div>
                    <div>
                      <label style={{ fontSize: '0.72rem' }}>Damaged</label>
                      <input type="number" min="0" max={row.quantity} value={row.damagedQty} onChange={(e) => updateItemDisposition(idx, 'damagedQty', e.target.value)} />
                    </div>
                    <div>
                      <label style={{ fontSize: '0.72rem' }}>Lost</label>
                      <input type="number" min="0" max={row.quantity} value={row.lostQty} onChange={(e) => updateItemDisposition(idx, 'lostQty', e.target.value)} />
                    </div>
                    <div>
                      <label style={{ fontSize: '0.72rem' }}>Unreturned</label>
                      <input type="number" min="0" max={row.quantity} value={row.unreturnedQty} onChange={(e) => updateItemDisposition(idx, 'unreturnedQty', e.target.value)} />
                    </div>
                  </div>
                </div>
              ))}
              <div className="form-group">
                <label>Inspection Notes (Optional)</label>
                <input type="text" value={restockNotes} onChange={(e) => setRestockNotes(e.target.value)} maxLength={500} />
              </div>
              <div className="modal-actions">
                <button type="button" className="btn btn-secondary" onClick={() => setRestockModalSale(null)}>Cancel</button>
                <button type="submit" className="btn btn-primary" disabled={actionBusy}>
                  {actionBusy ? 'Saving...' : 'Save Inspection & Restock'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Refund Recording Modal */}
      {refundModalSale && (
        <div className="modal-overlay" role="dialog" aria-modal="true" aria-label="Record voided sale refund">
          <div className="modal-content" onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <h3>Record Refund — {refundModalSale.invoiceNumber}</h3>
              <button type="button" className="modal-close" onClick={() => setRefundModalSale(null)}>×</button>
            </div>
            <form onSubmit={handleConfirmRefund} className="modal-body">
              {modalError && <div className="alert alert-error">{modalError}</div>}
              <p style={{ fontSize: '0.85rem' }}>
                Verified refundable collected amount:{' '}
                <strong>Rs. {Number(refundModalSale.collectedAmount ?? refundModalSale.totalAmount).toLocaleString()}</strong>
              </p>
              <div className="form-group">
                <label>Refund Reference *</label>
                <input
                  type="text"
                  value={refundReference}
                  onChange={(e) => setRefundReference(e.target.value)}
                  required
                  maxLength={120}
                  placeholder="Receipt / transfer reference"
                />
              </div>
              <div className="form-group">
                <label>Refund Notes (Optional)</label>
                <input type="text" value={refundNotes} onChange={(e) => setRefundNotes(e.target.value)} maxLength={500} />
              </div>
              <div className="modal-actions">
                <button type="button" className="btn btn-secondary" onClick={() => setRefundModalSale(null)}>Cancel</button>
                <button type="submit" className="btn btn-primary" disabled={actionBusy}>
                  {actionBusy ? 'Recording...' : 'Confirm Refund'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* QR Modal */}
      {showQRModal && selectedSale && (
        <div className="modal-overlay" onClick={() => setShowQRModal(false)}>
          <div className="modal-content" onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <h3>Invoice QR Code</h3>
              <button type="button" className="modal-close" onClick={() => setShowQRModal(false)}>×</button>
            </div>
            <div className="modal-body">
              <p>Scan this QR code to view the invoice:</p>
              <div className="qr-code-container">
                <QRCodeSVG value={getInvoiceUrl(selectedSale._id)} size={256} />
              </div>
              <p className="invoice-number">Invoice #: {selectedSale.invoiceNumber}</p>
              <div className="modal-actions">
                <button type="button" className="btn btn-primary" onClick={() => downloadPDF(selectedSale)}>
                  <FontAwesomeIcon icon={faDownload} /> Download PDF
                </button>
                <a
                  href={getInvoiceUrl(selectedSale._id)}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="btn btn-secondary"
                >
                  <FontAwesomeIcon icon={faEye} /> View Invoice
                </a>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default LocalSales;
