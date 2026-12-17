import React, { useCallback, useEffect, useState } from 'react';
import axios from '../../utils/api';
import { toast } from 'react-toastify';
import { Link } from 'react-router-dom';
import './Products.css';

const STATUS_TABS = [
  { key: 'all', label: 'All' },
  { key: 'pending', label: 'Pending' },
  { key: 'failed', label: 'Failed' },
  { key: 'notified', label: 'Notified' },
  { key: 'cancelled', label: 'Cancelled' },
];

const STATUS_BADGE = {
  pending: { label: 'Pending', bg: '#fffbeb', color: '#b45309', border: '#fde68a' },
  sending: { label: 'Sending', bg: '#eff6ff', color: '#1d4ed8', border: '#bfdbfe' },
  notified: { label: 'Notified', bg: '#ecfdf5', color: '#047857', border: '#a7f3d0' },
  failed: { label: 'Failed', bg: '#fef2f2', color: '#b91c1c', border: '#fecaca' },
  cancelled: { label: 'Cancelled', bg: '#f3f4f6', color: '#4b5563', border: '#d1d5db' },
};

const RestockRequests = () => {
  const [items, setItems] = useState([]);
  const [counts, setCounts] = useState({ pending: 0, failed: 0, notified: 0, cancelled: 0, total: 0 });
  const [emailEnabled, setEmailEnabled] = useState(false);
  const [statusFilter, setStatusFilter] = useState('all');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState(null);

  const API_BASE_URL = process.env.REACT_APP_API_BASE_URL;

  const fetchRequests = useCallback(async () => {
    try {
      setLoading(true);
      const token = localStorage.getItem('authToken');
      const { data } = await axios.get(`${API_BASE_URL}/api/restock-requests/admin`, {
        headers: { Authorization: `Bearer ${token}` },
        params: { status: statusFilter, search: search.trim(), page, limit: 25 },
      });
      setItems(data.items || []);
      setCounts(data.counts || { pending: 0, failed: 0, notified: 0, cancelled: 0, total: 0 });
      setEmailEnabled(Boolean(data.emailNotificationsEnabled));
      setTotalPages(data.totalPages || 1);
    } catch (err) {
      toast.error(err.response?.data?.message || 'Failed to load restock requests');
    } finally {
      setLoading(false);
    }
  }, [API_BASE_URL, statusFilter, search, page]);

  useEffect(() => {
    fetchRequests();
  }, [fetchRequests]);

  const handleCancel = async (id) => {
    try {
      setBusyId(id);
      const token = localStorage.getItem('authToken');
      await axios.patch(
        `${API_BASE_URL}/api/restock-requests/admin/${id}/cancel`,
        {},
        { headers: { Authorization: `Bearer ${token}` } }
      );
      toast.success('Restock notification cancelled');
      fetchRequests();
    } catch (err) {
      toast.error(err.response?.data?.message || 'Failed to cancel request');
    } finally {
      setBusyId(null);
    }
  };

  const handleRetry = async (id) => {
    try {
      setBusyId(id);
      const token = localStorage.getItem('authToken');
      const { data } = await axios.post(
        `${API_BASE_URL}/api/restock-requests/admin/${id}/retry`,
        {},
        { headers: { Authorization: `Bearer ${token}` } }
      );
      toast.success(data.message || 'Retry queued');
      fetchRequests();
    } catch (err) {
      toast.error(err.response?.data?.message || 'Failed to retry request');
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="products-page">
      <div className="products-header">
        <div>
          <h1>Restock Requests</h1>
          <p className="products-subtitle">
            Customer back-in-stock email alerts (separate from orders, revenue, and marketing lists).
          </p>
        </div>
        <div
          data-testid="restock-sending-flag"
          style={{
            padding: '8px 14px',
            borderRadius: '8px',
            fontSize: '13px',
            fontWeight: 600,
            backgroundColor: emailEnabled ? '#ecfdf5' : '#fffbeb',
            color: emailEnabled ? '#047857' : '#b45309',
            border: `1px solid ${emailEnabled ? '#a7f3d0' : '#fde68a'}`,
          }}
        >
          Auto-Email Sending: {emailEnabled ? 'Enabled' : 'Disabled (Flag Off)'}
        </div>
      </div>

      <div className="products-filters" style={{ marginBottom: '16px', flexWrap: 'wrap', gap: '10px' }}>
        <div className="filter-tabs">
          {STATUS_TABS.map((tab) => (
            <button
              key={tab.key}
              type="button"
              className={`filter-tab ${statusFilter === tab.key ? 'active' : ''}`}
              onClick={() => {
                setStatusFilter(tab.key);
                setPage(1);
              }}
            >
              {tab.label} ({tab.key === 'all' ? counts.total : counts[tab.key] || 0})
            </button>
          ))}
        </div>

        <input
          type="search"
          className="products-search-input"
          placeholder="Search product, code, SKU, or email..."
          value={search}
          onChange={(e) => {
            setSearch(e.target.value);
            setPage(1);
          }}
          style={{ minWidth: '260px', padding: '8px 12px', borderRadius: '8px', border: '1px solid #d1d5db' }}
        />
      </div>

      {loading ? (
        <div className="products-loading">Loading restock requests...</div>
      ) : items.length === 0 ? (
        <div className="products-empty">No restock requests match the current filter.</div>
      ) : (
        <div className="products-table-wrapper">
          <table className="products-table">
            <thead>
              <tr>
                <th>Product</th>
                <th>Product Code</th>
                <th>Variation / SKU</th>
                <th>Customer Email</th>
                <th>Active Demand</th>
                <th>Requested</th>
                <th>Status</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {items.map((item) => {
                const badge = STATUS_BADGE[item.status] || STATUS_BADGE.pending;
                return (
                  <tr key={item._id}>
                    <td>
                      <Link to={`/EditProduct/${item.product}`} style={{ fontWeight: 600, color: '#111827' }}>
                        {item.productName}
                      </Link>
                      {item.variationLabel && (
                        <div style={{ fontSize: '12px', color: '#6b7280' }}>{item.variationLabel}</div>
                      )}
                    </td>
                    <td>{item.productCode || '—'}</td>
                    <td>{item.variationSku || '—'}</td>
                    <td>{item.email}</td>
                    <td>{item.requestCount || 1}</td>
                    <td>{item.createdAt ? new Date(item.createdAt).toLocaleString() : '—'}</td>
                    <td>
                      <span
                        style={{
                          display: 'inline-block',
                          padding: '2px 10px',
                          borderRadius: '999px',
                          fontSize: '12px',
                          fontWeight: 600,
                          backgroundColor: badge.bg,
                          color: badge.color,
                          border: `1px solid ${badge.border}`,
                        }}
                      >
                        {badge.label}
                      </span>
                      {item.status === 'failed' && item.lastError && (
                        <div style={{ fontSize: '11px', color: '#b91c1c', marginTop: '4px' }}>
                          {item.lastError}
                        </div>
                      )}
                    </td>
                    <td>
                      <div style={{ display: 'flex', gap: '8px' }}>
                        {['pending', 'failed'].includes(item.status) && (
                          <button
                            type="button"
                            className="btn-secondary"
                            disabled={busyId === item._id}
                            onClick={() => handleCancel(item._id)}
                          >
                            Cancel
                          </button>
                        )}
                        {item.status === 'failed' && (
                          <button
                            type="button"
                            className="btn-primary"
                            disabled={busyId === item._id}
                            onClick={() => handleRetry(item._id)}
                          >
                            Retry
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
      )}

      {totalPages > 1 && (
        <div className="products-pagination" style={{ marginTop: '16px', display: 'flex', gap: '8px', alignItems: 'center' }}>
          <button type="button" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>
            Previous
          </button>
          <span>Page {page} of {totalPages}</span>
          <button type="button" disabled={page >= totalPages} onClick={() => setPage((p) => p + 1)}>
            Next
          </button>
        </div>
      )}
    </div>
  );
};

export default RestockRequests;
