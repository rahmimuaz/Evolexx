import React, { useCallback, useEffect, useMemo, useState } from 'react';
import axios from '../../utils/api';
import { toast } from 'react-toastify';
import './Products.css';

const SPEC_TYPES = [
  { value: 'text', label: 'Text' },
  { value: 'number', label: 'Numeric' },
  { value: 'select', label: 'Dropdown (Select)' },
  { value: 'boolean', label: 'Boolean (Yes/No)' },
  { value: 'multiselect', label: 'Multi-Select' },
];

const emptyForm = () => ({
  _id: null,
  name: '',
  slug: '',
  parent: '',
  description: '',
  image: '',
  icon: '',
  displayOrder: 0,
  isActive: true,
  googleProductCategory: '',
  variationAttributesText: '',
  legacyAliasesText: '',
  specTemplates: [],
});

const slugify = (val = '') =>
  String(val)
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9\s-]/g, '')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-+|-+$/g, '');

const Categories = () => {
  const [categories, setCategories] = useState([]);
  const [loading, setLoading] = useState(true);
  const [statusFilter, setStatusFilter] = useState('all');
  const [search, setSearch] = useState('');
  const [expandedIds, setExpandedIds] = useState({});
  const [modalOpen, setModalOpen] = useState(false);
  const [form, setForm] = useState(emptyForm());
  const [slugTouched, setSlugTouched] = useState(false);
  const [saving, setSaving] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState(null);

  const API_BASE_URL = process.env.REACT_APP_API_BASE_URL;

  const fetchCategories = useCallback(async () => {
    try {
      setLoading(true);
      const token = localStorage.getItem('authToken');
      const { data } = await axios.get(`${API_BASE_URL}/api/categories/admin`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      const list = Array.isArray(data) ? data : [];
      setCategories(list);
      setExpandedIds((prev) => {
        if (Object.keys(prev).length > 0) return prev;
        const init = {};
        list.filter((c) => c.level === 0).forEach((c) => { init[c._id] = true; });
        return init;
      });
    } catch (err) {
      toast.error(err.response?.data?.message || 'Failed to load categories');
    } finally {
      setLoading(false);
    }
  }, [API_BASE_URL]);

  useEffect(() => {
    fetchCategories();
  }, [fetchCategories]);

  const mainCategories = useMemo(
    () => categories.filter((c) => c.level === 0 && !c.parent),
    [categories]
  );

  const matchesFilter = useCallback(
    (cat) => {
      if (statusFilter === 'active' && (!cat.isActive || cat.archivedAt)) return false;
      if (statusFilter === 'inactive' && (cat.isActive || cat.archivedAt)) return false;
      if (statusFilter === 'archived' && !cat.archivedAt) return false;
      if (search.trim()) {
        const q = search.trim().toLowerCase();
        const hit =
          (cat.name || '').toLowerCase().includes(q) ||
          (cat.slug || '').toLowerCase().includes(q);
        if (!hit) return false;
      }
      return true;
    },
    [statusFilter, search]
  );

  const tree = useMemo(() => {
    const subsByParent = new Map();
    for (const c of categories) {
      if (c.parent) {
        const pid = String(c.parent);
        if (!subsByParent.has(pid)) subsByParent.set(pid, []);
        subsByParent.get(pid).push(c);
      }
    }
    return mainCategories
      .map((main) => {
        const allSubs = subsByParent.get(String(main._id)) || [];
        const visibleSubs = allSubs.filter(matchesFilter);
        const mainMatches = matchesFilter(main);
        if (!mainMatches && visibleSubs.length === 0) return null;
        return { ...main, subcategories: mainMatches && !search.trim() && statusFilter === 'all' ? allSubs : visibleSubs, allSubCount: allSubs.length };
      })
      .filter(Boolean);
  }, [mainCategories, categories, matchesFilter, search, statusFilter]);

  const openCreateModal = (parentId = '') => {
    setForm({ ...emptyForm(), parent: parentId });
    setSlugTouched(false);
    setModalOpen(true);
  };

  const openEditModal = (cat) => {
    setForm({
      _id: cat._id,
      name: cat.name || '',
      slug: cat.slug || '',
      parent: cat.parent ? String(cat.parent) : '',
      description: cat.description || '',
      image: cat.image || '',
      icon: cat.icon || '',
      displayOrder: Number(cat.displayOrder || 0),
      isActive: cat.isActive !== false,
      googleProductCategory: cat.googleProductCategory || '',
      variationAttributesText: (cat.variationAttributes || []).join(', '),
      legacyAliasesText: (cat.legacyAliases || []).join(', '),
      specTemplates: (cat.specTemplates || []).map((s) => ({
        key: s.key || '',
        label: s.label || '',
        type: s.type || 'text',
        optionsText: (s.options || []).join(', '),
        unit: s.unit || '',
        filterable: s.filterable !== false,
        required: Boolean(s.required),
      })),
    });
    setSlugTouched(true);
    setModalOpen(true);
  };

  const handleSaveCategory = async (e) => {
    e.preventDefault();
    if (!form.name.trim()) {
      toast.error('Category name is required');
      return;
    }
    try {
      setSaving(true);
      const token = localStorage.getItem('authToken');
      const payload = {
        name: form.name.trim(),
        slug: (form.slug || slugify(form.name)).trim(),
        parent: form.parent || null,
        description: form.description.trim(),
        image: form.image.trim(),
        icon: form.icon.trim(),
        displayOrder: Number(form.displayOrder) || 0,
        isActive: Boolean(form.isActive),
        googleProductCategory: form.googleProductCategory.trim(),
        variationAttributes: form.variationAttributesText
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean),
        legacyAliases: form.legacyAliasesText
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean),
        specTemplates: form.specTemplates
          .filter((s) => s.key.trim() && s.label.trim())
          .map((s) => ({
            key: s.key.trim(),
            label: s.label.trim(),
            type: s.type,
            unit: s.unit.trim(),
            options: ['select', 'multiselect'].includes(s.type)
              ? s.optionsText.split(',').map((o) => o.trim()).filter(Boolean)
              : [],
            filterable: Boolean(s.filterable),
            required: Boolean(s.required),
          })),
      };

      if (form._id) {
        await axios.put(`${API_BASE_URL}/api/categories/admin/${form._id}`, payload, {
          headers: { Authorization: `Bearer ${token}` },
        });
        toast.success('Category updated');
      } else {
        await axios.post(`${API_BASE_URL}/api/categories/admin`, payload, {
          headers: { Authorization: `Bearer ${token}` },
        });
        toast.success('Category created');
      }
      setModalOpen(false);
      fetchCategories();
    } catch (err) {
      toast.error(err.response?.data?.message || 'Failed to save category');
    } finally {
      setSaving(false);
    }
  };

  const handleToggleStatus = async (cat, nextPayload) => {
    try {
      const token = localStorage.getItem('authToken');
      await axios.patch(`${API_BASE_URL}/api/categories/admin/${cat._id}/status`, nextPayload, {
        headers: { Authorization: `Bearer ${token}` },
      });
      toast.success('Category status updated (associated products preserved)');
      fetchCategories();
    } catch (err) {
      toast.error(err.response?.data?.message || 'Failed to update status');
    }
  };

  const handleDeleteConfirm = async () => {
    if (!deleteTarget) return;
    try {
      const token = localStorage.getItem('authToken');
      await axios.delete(`${API_BASE_URL}/api/categories/admin/${deleteTarget._id}`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      toast.success('Category deleted');
      setDeleteTarget(null);
      fetchCategories();
    } catch (err) {
      toast.error(err.response?.data?.message || 'Cannot delete referenced category');
    }
  };

  const addSpecRow = () => {
    setForm((prev) => ({
      ...prev,
      specTemplates: [
        ...prev.specTemplates,
        { key: '', label: '', type: 'text', optionsText: '', unit: '', filterable: true, required: false },
      ],
    }));
  };

  const updateSpecRow = (idx, field, value) => {
    setForm((prev) => {
      const next = [...prev.specTemplates];
      next[idx] = { ...next[idx], [field]: value };
      return { ...prev, specTemplates: next };
    });
  };

  const removeSpecRow = (idx) => {
    setForm((prev) => ({
      ...prev,
      specTemplates: prev.specTemplates.filter((_, i) => i !== idx),
    }));
  };

  const renderCategoryRow = (cat, isChild = false) => {
    const isExpanded = Boolean(expandedIds[cat._id]);
    const hasChildren = !isChild && (cat.allSubCount > 0 || (cat.subcategories || []).length > 0);
    return (
      <tr key={cat._id} style={{ backgroundColor: isChild ? '#f9fafb' : '#ffffff' }}>
        <td>
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px', paddingLeft: isChild ? '28px' : '0' }}>
            {!isChild && (
              <button
                type="button"
                className="btn-secondary"
                style={{ padding: '2px 8px', fontSize: '12px' }}
                onClick={() => setExpandedIds((p) => ({ ...p, [cat._id]: !p[cat._id] }))}
                aria-label={`Toggle ${cat.name}`}
              >
                {hasChildren ? (isExpanded ? '▾' : '▸') : '•'}
              </button>
            )}
            {cat.image && (
              <img
                src={cat.image}
                alt={cat.name}
                style={{ width: '28px', height: '28px', objectFit: 'cover', borderRadius: '6px' }}
              />
            )}
            <div>
              <div style={{ fontWeight: isChild ? 500 : 700, color: '#111827' }}>
                {cat.icon ? `${cat.icon} ` : ''}{cat.name}
              </div>
              <div style={{ fontSize: '12px', color: '#6b7280' }}>/{cat.slug}</div>
            </div>
          </div>
        </td>
        <td>{isChild ? 'Subcategory' : 'Main Category'}</td>
        <td>{cat.productCount || 0}</td>
        <td>{cat.displayOrder ?? 0}</td>
        <td>{(cat.specTemplates || []).length}</td>
        <td>
          <span
            style={{
              padding: '2px 8px',
              borderRadius: '999px',
              fontSize: '12px',
              fontWeight: 600,
              backgroundColor: cat.archivedAt ? '#f3f4f6' : cat.isActive ? '#ecfdf5' : '#fffbeb',
              color: cat.archivedAt ? '#4b5563' : cat.isActive ? '#047857' : '#b45309',
            }}
          >
            {cat.archivedAt ? 'Archived' : cat.isActive ? 'Active' : 'Inactive'}
          </span>
        </td>
        <td>
          <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
            {!isChild && (
              <button type="button" className="btn-secondary" onClick={() => openCreateModal(cat._id)}>
                + Sub
              </button>
            )}
            <button type="button" className="btn-secondary" onClick={() => openEditModal(cat)}>
              Edit
            </button>
            {!cat.archivedAt && (
              <button
                type="button"
                className="btn-secondary"
                onClick={() => handleToggleStatus(cat, { isActive: !cat.isActive })}
              >
                {cat.isActive ? 'Deactivate' : 'Activate'}
              </button>
            )}
            <button
              type="button"
              className="btn-secondary"
              onClick={() => handleToggleStatus(cat, { archived: !cat.archivedAt })}
            >
              {cat.archivedAt ? 'Restore' : 'Archive'}
            </button>
            <button
              type="button"
              className="btn-danger"
              onClick={() => setDeleteTarget(cat)}
            >
              Delete
            </button>
          </div>
        </td>
      </tr>
    );
  };

  return (
    <div className="products-page">
      <div className="products-header">
        <div>
          <h1>Categories</h1>
          <p className="products-subtitle">
            Manage main categories, subcategories, specification templates, and display order.
          </p>
        </div>
        <button type="button" className="btn-primary" onClick={() => openCreateModal('')}>
          + Add Main Category
        </button>
      </div>

      <div className="products-filters" style={{ marginBottom: '16px', flexWrap: 'wrap', gap: '10px' }}>
        <div className="filter-tabs">
          {[
            { key: 'all', label: 'All' },
            { key: 'active', label: 'Active' },
            { key: 'inactive', label: 'Inactive' },
            { key: 'archived', label: 'Archived' },
          ].map((tab) => (
            <button
              key={tab.key}
              type="button"
              className={`filter-tab ${statusFilter === tab.key ? 'active' : ''}`}
              onClick={() => setStatusFilter(tab.key)}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <input
          type="search"
          className="products-search-input"
          placeholder="Search categories by name or slug..."
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          style={{ minWidth: '240px', padding: '8px 12px', borderRadius: '8px', border: '1px solid #d1d5db' }}
        />
      </div>

      {loading ? (
        <div className="products-loading">Loading categories...</div>
      ) : tree.length === 0 ? (
        <div className="products-empty">No categories found.</div>
      ) : (
        <div className="products-table-wrapper">
          <table className="products-table">
            <thead>
              <tr>
                <th>Category</th>
                <th>Level</th>
                <th>Products</th>
                <th>Order</th>
                <th>Specs</th>
                <th>Status</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {tree.map((main) => (
                <React.Fragment key={main._id}>
                  {renderCategoryRow(main, false)}
                  {expandedIds[main._id] &&
                    (main.subcategories || []).map((sub) => renderCategoryRow(sub, true))}
                </React.Fragment>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {modalOpen && (
        <div className="modal-backdrop" style={{ position: 'fixed', inset: 0, background: 'rgba(15,23,42,0.45)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 1000, padding: '16px' }}>
          <div className="modal-card" style={{ background: '#fff', borderRadius: '12px', maxWidth: '680px', width: '100%', maxHeight: '90vh', overflowY: 'auto', padding: '24px' }}>
            <h2 style={{ marginTop: 0 }}>{form._id ? 'Edit Category' : 'Add Category'}</h2>
            <form onSubmit={handleSaveCategory} style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px' }}>
                <label>
                  Name *
                  <input
                    type="text"
                    required
                    value={form.name}
                    onChange={(e) => {
                      const val = e.target.value;
                      setForm((p) => ({
                        ...p,
                        name: val,
                        slug: slugTouched ? p.slug : slugify(val),
                      }));
                    }}
                    style={{ width: '100%', padding: '8px', marginTop: '4px' }}
                  />
                </label>
                <label>
                  Slug *
                  <input
                    type="text"
                    required
                    value={form.slug}
                    onChange={(e) => {
                      setSlugTouched(true);
                      setForm((p) => ({ ...p, slug: e.target.value }));
                    }}
                    style={{ width: '100%', padding: '8px', marginTop: '4px' }}
                  />
                </label>
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px' }}>
                <label>
                  Parent Category (optional)
                  <select
                    value={form.parent}
                    onChange={(e) => setForm((p) => ({ ...p, parent: e.target.value }))}
                    style={{ width: '100%', padding: '8px', marginTop: '4px' }}
                  >
                    <option value="">None (Main Category)</option>
                    {mainCategories
                      .filter((m) => m._id !== form._id)
                      .map((m) => (
                        <option key={m._id} value={m._id}>{m.name}</option>
                      ))}
                  </select>
                </label>
                <label>
                  Display Order
                  <input
                    type="number"
                    value={form.displayOrder}
                    onChange={(e) => setForm((p) => ({ ...p, displayOrder: e.target.value }))}
                    style={{ width: '100%', padding: '8px', marginTop: '4px' }}
                  />
                </label>
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px' }}>
                <label>
                  Image URL
                  <input
                    type="text"
                    value={form.image}
                    onChange={(e) => setForm((p) => ({ ...p, image: e.target.value }))}
                    placeholder="https://..."
                    style={{ width: '100%', padding: '8px', marginTop: '4px' }}
                  />
                </label>
                <label>
                  Icon (text/emoji/key)
                  <input
                    type="text"
                    value={form.icon}
                    onChange={(e) => setForm((p) => ({ ...p, icon: e.target.value }))}
                    style={{ width: '100%', padding: '8px', marginTop: '4px' }}
                  />
                </label>
              </div>

              <label>
                Google Product Category
                <input
                  type="text"
                  value={form.googleProductCategory}
                  onChange={(e) => setForm((p) => ({ ...p, googleProductCategory: e.target.value }))}
                  placeholder="Electronics > Audio > ..."
                  style={{ width: '100%', padding: '8px', marginTop: '4px' }}
                />
              </label>

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px' }}>
                <label>
                  Variation Attributes (comma-separated)
                  <input
                    type="text"
                    value={form.variationAttributesText}
                    onChange={(e) => setForm((p) => ({ ...p, variationAttributesText: e.target.value }))}
                    placeholder="storage, color"
                    style={{ width: '100%', padding: '8px', marginTop: '4px' }}
                  />
                </label>
                <label>
                  Legacy Aliases (comma-separated)
                  <input
                    type="text"
                    value={form.legacyAliasesText}
                    onChange={(e) => setForm((p) => ({ ...p, legacyAliasesText: e.target.value }))}
                    placeholder="Chargers, chargers"
                    style={{ width: '100%', padding: '8px', marginTop: '4px' }}
                  />
                </label>
              </div>

              <div style={{ borderTop: '1px solid #e5e7eb', paddingTop: '12px' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px' }}>
                  <strong>Specification Templates</strong>
                  <button type="button" className="btn-secondary" onClick={addSpecRow}>
                    + Add Spec Field
                  </button>
                </div>
                {form.specTemplates.map((spec, idx) => (
                  <div key={idx} style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr 1fr auto', gap: '6px', marginBottom: '8px', alignItems: 'center' }}>
                    <input
                      type="text"
                      placeholder="key (e.g. wattage)"
                      value={spec.key}
                      onChange={(e) => updateSpecRow(idx, 'key', e.target.value)}
                    />
                    <input
                      type="text"
                      placeholder="Label (e.g. Wattage)"
                      value={spec.label}
                      onChange={(e) => updateSpecRow(idx, 'label', e.target.value)}
                    />
                    <select
                      value={spec.type}
                      onChange={(e) => updateSpecRow(idx, 'type', e.target.value)}
                    >
                      {SPEC_TYPES.map((t) => (
                        <option key={t.value} value={t.value}>{t.label}</option>
                      ))}
                    </select>
                    {['select', 'multiselect'].includes(spec.type) ? (
                      <input
                        type="text"
                        placeholder="opt1, opt2"
                        value={spec.optionsText}
                        onChange={(e) => updateSpecRow(idx, 'optionsText', e.target.value)}
                      />
                    ) : spec.type === 'number' ? (
                      <input
                        type="text"
                        placeholder="unit (e.g. W, mAh)"
                        value={spec.unit}
                        onChange={(e) => updateSpecRow(idx, 'unit', e.target.value)}
                      />
                    ) : (
                      <span style={{ fontSize: '12px', color: '#6b7280' }}>
                        {spec.filterable ? 'Filterable' : 'Display only'}
                      </span>
                    )}
                    <button type="button" className="btn-danger" onClick={() => removeSpecRow(idx)}>
                      ×
                    </button>
                  </div>
                ))}
              </div>

              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px', marginTop: '8px' }}>
                <button type="button" className="btn-secondary" onClick={() => setModalOpen(false)}>
                  Cancel
                </button>
                <button type="submit" className="btn-primary" disabled={saving}>
                  {saving ? 'Saving...' : 'Save Category'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {deleteTarget && (
        <div className="modal-backdrop" style={{ position: 'fixed', inset: 0, background: 'rgba(15,23,42,0.45)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 1000, padding: '16px' }}>
          <div className="modal-card" style={{ background: '#fff', borderRadius: '12px', maxWidth: '440px', width: '100%', padding: '24px' }}>
            <h3 style={{ marginTop: 0 }}>Delete Category: {deleteTarget.name}</h3>
            {(deleteTarget.productCount > 0 || deleteTarget.allSubCount > 0) ? (
              <p style={{ color: '#b91c1c' }}>
                Warning: This category is referenced by {deleteTarget.productCount || 0} product(s) and {deleteTarget.allSubCount || 0} subcategory(ies). Deletion is blocked; use Archive instead.
              </p>
            ) : (
              <p>Are you sure you want to permanently delete this empty category?</p>
            )}
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px' }}>
              <button type="button" className="btn-secondary" onClick={() => setDeleteTarget(null)}>
                Cancel
              </button>
              {!(deleteTarget.productCount > 0 || deleteTarget.allSubCount > 0) && (
                <button type="button" className="btn-danger" onClick={handleDeleteConfirm}>
                  Confirm Delete
                </button>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default Categories;
