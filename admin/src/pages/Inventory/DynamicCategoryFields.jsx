import React, { useEffect, useMemo, useState } from 'react';
import axios from '../../utils/api';

const CONDITION_OPTIONS = [
  { value: '', label: 'Not specified' },
  { value: 'new', label: 'Brand New' },
  { value: 'pre_owned', label: 'Pre-Owned' },
  { value: 'refurbished', label: 'Refurbished' },
];

const DynamicCategoryFields = ({
  mainCategoryId,
  subcategoryId,
  brand,
  condition,
  compatibilityText,
  connectorTypesText,
  specifications = {},
  onChange,
}) => {
  const [tree, setTree] = useState([]);
  const API_BASE_URL = process.env.REACT_APP_API_BASE_URL;

  useEffect(() => {
    axios
      .get(`${API_BASE_URL}/api/categories?includeEmpty=true`)
      .then((res) => setTree(Array.isArray(res.data) ? res.data : []))
      .catch(() => setTree([]));
  }, [API_BASE_URL]);

  const selectedMain = useMemo(
    () => tree.find((m) => String(m._id) === String(mainCategoryId)) || null,
    [tree, mainCategoryId]
  );

  const subcategories = useMemo(
    () => selectedMain?.subcategories || [],
    [selectedMain]
  );

  const selectedSub = useMemo(
    () => subcategories.find((s) => String(s._id) === String(subcategoryId)) || null,
    [subcategories, subcategoryId]
  );

  const specTemplates = useMemo(
    () => selectedSub?.specTemplates || selectedMain?.specTemplates || [],
    [selectedSub, selectedMain]
  );

  if (tree.length === 0) return null;

  return (
    <div
      className="dynamic-category-panel"
      data-testid="dynamic-category-panel"
      style={{
        marginTop: '14px',
        padding: '14px',
        borderRadius: '10px',
        border: '1px solid #e2e8f0',
        background: '#f8fafc',
      }}
    >
      <div style={{ fontWeight: 600, marginBottom: '10px', color: '#0f172a' }}>
        Structured Category &amp; Filter Attributes
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '10px' }}>
        <label style={{ fontSize: '13px', fontWeight: 500 }}>
          Main Category (Dynamic)
          <select
            className="modern-input"
            value={mainCategoryId || ''}
            onChange={(e) => {
              const nextMain = e.target.value;
              onChange({ mainCategory: nextMain, subcategory: '' });
            }}
          >
            <option value="">Select dynamic main category</option>
            {tree.map((m) => (
              <option key={m._id} value={m._id}>{m.name}</option>
            ))}
          </select>
        </label>

        <label style={{ fontSize: '13px', fontWeight: 500 }}>
          Subcategory (Dynamic)
          <select
            className="modern-input"
            value={subcategoryId || ''}
            disabled={!selectedMain}
            onChange={(e) => onChange({ subcategory: e.target.value })}
          >
            <option value="">Select subcategory</option>
            {subcategories.map((s) => (
              <option key={s._id} value={s._id}>{s.name}</option>
            ))}
          </select>
        </label>

        <label style={{ fontSize: '13px', fontWeight: 500 }}>
          Normalized Brand
          <input
            type="text"
            className="modern-input"
            placeholder="e.g. Apple, Anker, Baseus"
            value={brand || ''}
            onChange={(e) => onChange({ brand: e.target.value })}
          />
        </label>

        <label style={{ fontSize: '13px', fontWeight: 500 }}>
          Product Condition
          <select
            className="modern-input"
            value={condition || ''}
            onChange={(e) => onChange({ condition: e.target.value })}
          >
            {CONDITION_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>{opt.label}</option>
            ))}
          </select>
        </label>

        <label style={{ fontSize: '13px', fontWeight: 500 }}>
          Device Compatibility (comma-separated)
          <input
            type="text"
            className="modern-input"
            placeholder="e.g. iPhone, iPad, USB-C"
            value={compatibilityText || ''}
            onChange={(e) => onChange({ compatibilityText: e.target.value })}
          />
        </label>

        <label style={{ fontSize: '13px', fontWeight: 500 }}>
          Connector Types (comma-separated)
          <input
            type="text"
            className="modern-input"
            placeholder="e.g. USB-C, Lightning"
            value={connectorTypesText || ''}
            onChange={(e) => onChange({ connectorTypesText: e.target.value })}
          />
        </label>
      </div>

      {specTemplates.length > 0 && (
        <div style={{ marginTop: '12px', borderTop: '1px solid #e2e8f0', paddingTop: '10px' }}>
          <div style={{ fontSize: '13px', fontWeight: 600, marginBottom: '8px' }}>
            Category Specification Fields
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: '10px' }}>
            {specTemplates.map((spec) => {
              const val = specifications?.[spec.key] ?? '';
              return (
                <label key={spec.key} style={{ fontSize: '12px', fontWeight: 500 }}>
                  {spec.label}{spec.unit ? ` (${spec.unit})` : ''}
                  {spec.type === 'select' ? (
                    <select
                      className="modern-input"
                      value={val}
                      onChange={(e) =>
                        onChange({ specifications: { ...specifications, [spec.key]: e.target.value } })
                      }
                    >
                      <option value="">Select {spec.label}</option>
                      {(spec.options || []).map((opt) => (
                        <option key={opt} value={opt}>{opt}</option>
                      ))}
                    </select>
                  ) : spec.type === 'boolean' ? (
                    <select
                      className="modern-input"
                      value={val === true ? 'true' : val === false ? 'false' : ''}
                      onChange={(e) =>
                        onChange({
                          specifications: {
                            ...specifications,
                            [spec.key]: e.target.value === 'true' ? true : e.target.value === 'false' ? false : '',
                          },
                        })
                      }
                    >
                      <option value="">Not specified</option>
                      <option value="true">Yes</option>
                      <option value="false">No</option>
                    </select>
                  ) : (
                    <input
                      type={spec.type === 'number' ? 'number' : 'text'}
                      className="modern-input"
                      value={val}
                      onChange={(e) =>
                        onChange({ specifications: { ...specifications, [spec.key]: e.target.value } })
                      }
                    />
                  )}
                </label>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
};

export default DynamicCategoryFields;
