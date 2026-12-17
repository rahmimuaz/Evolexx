import React, { useState, useEffect, useCallback } from 'react';
import axios from '../../utils/api';
import { useParams, useNavigate } from 'react-router-dom';
import SimpleMDE from 'react-simplemde-editor';
import 'easymde/dist/easymde.min.css';
import './EditProduct.css';
import DynamicCategoryFields from './DynamicCategoryFields';

// Hierarchical categories structure - moved outside component to prevent recreation
const categoryHierarchy = {
  'Electronics': ['Mobile Phone', 'Laptops', 'Tablets', 'Smartwatches', 'Power Banks', 'Speakers'],
  'Mobile Accessories': ['Chargers', 'Phone Covers', 'Screen Protectors', 'Cables', 'Headphones', 'Earbuds', 'Other Accessories'],
  'Pre-owned Devices': ['Preowned Phones', 'Preowned Laptops', 'Preowned Tablets'],
  'Other': []
};

const categories = Object.keys(categoryHierarchy);

// Category-based suggested variation attributes
const categoryVariationAttributes = {
  'Mobile Phone': ['storage', 'color', 'ram'],
  'Laptops': ['storage', 'ram', 'color'],
  'Tablets': ['storage', 'color', 'ram'],
  'Smartwatches': ['size', 'color', 'bandMaterial'],
  'Preowned Phones': ['storage', 'color', 'condition'],
  'Preowned Laptops': ['storage', 'ram', 'condition'],
  'Preowned Tablets': ['storage', 'color', 'condition'],
  'Chargers': ['type', 'wattage', 'color'],
  'Phone Covers': ['compatibility', 'color', 'material'],
  'Screen Protectors': ['compatibility', 'type', 'material'],
  'Cables': ['type', 'length', 'color'],
  'Headphones': ['color', 'type', 'connectivity'],
  'Earbuds': ['color', 'type', 'connectivity'],
  'Other Accessories': ['color', 'type', 'compatibility'],
  'Power Banks': ['capacity', 'color', 'connectors'],
  'Speakers': ['color', 'type', 'connectivity']
};

const EditProduct = () => {
  const { id } = useParams();
  const navigate = useNavigate();

  const [formData, setFormData] = useState({
    name: '',
    category: '',
    subcategory: '',
    mainCategoryId: '',
    subcategoryId: '',
    brand: '',
    condition: '',
    compatibilityText: '',
    connectorTypesText: '',
    specifications: {},
    price: '',
    description: '',
    longDescription: '',
    stock: '',
    details: {},
    images: [],
    warrantyPeriod: 'No Warranty',
    discountPrice: '',
    kokoPay: false,
    productCode: '',
    barcode: '',
    gtin: '',
    mpn: '',
    modelNumber: '',
    requiresSerialTracking: false,
    isFeatured: false
  });

  const [customSpecs, setCustomSpecs] = useState([]);
  const [newImages, setNewImages] = useState([]);
  const [previewUrls, setPreviewUrls] = useState([]);
  const [imageKeys, setImageKeys] = useState([]); // Track unique keys for each image
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState(null);
  const [discountError, setDiscountError] = useState('');
  const [hasVariations, setHasVariations] = useState(false);
  const [variations, setVariations] = useState([]);
  const [variationAttributes, setVariationAttributes] = useState(['storage', 'color']); // Default attributes
  const [variationImages, setVariationImages] = useState({}); // { variationId: { files: [], previews: [] } }

  const API_BASE_URL = process.env.REACT_APP_API_BASE_URL;

  const categoryFields = {
    'Mobile Phone': [
      { name: 'model', label: 'Model', type: 'text' },
      { name: 'ram', label: 'RAM', type: 'select', options: ['4GB', '6GB', '8GB', '12GB', '16GB'] },
      { name: 'screenSize', label: 'Screen Size', type: 'text', placeholder: 'e.g., 6.1 inches' },
      { name: 'batteryCapacity', label: 'Battery Capacity', type: 'text', placeholder: 'e.g., 4500mAh' },
      { name: 'processor', label: 'Processor', type: 'text' },
      { name: 'camera', label: 'Camera', type: 'text', placeholder: 'e.g., 48MP + 12MP' },
      { name: 'operatingSystem', label: 'Operating System', type: 'select', options: ['iOS', 'Android', 'HarmonyOS'] }
    ],
    'Smartwatches': [
      { name: 'model', label: 'Model', type: 'text' },
      { name: 'screenType', label: 'Screen Type', type: 'select', options: ['AMOLED', 'LCD', 'OLED', 'Retina'] },
      { name: 'caseMaterial', label: 'Case Material', type: 'select', options: ['Aluminum', 'Stainless Steel', 'Titanium', 'Plastic'] },
      { name: 'heartRateMonitor', label: 'Heart Rate Monitor', type: 'toggle' },
      { name: 'waterResistance', label: 'Water Resistance', type: 'text', placeholder: 'e.g., 50 meters' },
      { name: 'batteryLife', label: 'Battery Life', type: 'text', placeholder: 'e.g., 7 days' },
      { name: 'operatingSystem', label: 'Operating System', type: 'text', placeholder: 'e.g., WatchOS, Wear OS' }
    ],
    'Chargers': [
      { name: 'type', label: 'Charger Type', type: 'select', options: ['Wall Charger', 'Car Charger', 'Wireless Charger', 'Power Bank'] },
      { name: 'wattage', label: 'Wattage', type: 'text', placeholder: 'e.g., 20W' },
      { name: 'compatibility', label: 'Compatibility', type: 'text', placeholder: 'e.g., iPhone, Android' },
      { name: 'cableLength', label: 'Cable Length', type: 'text', placeholder: 'e.g., 1 meter' },
      { name: 'material', label: 'Material', type: 'text' }
    ],
    'Phone Covers': [
      { name: 'type', label: 'Cover Type', type: 'select', options: ['Silicone Case', 'Hard Case', 'Leather Case', 'Flip Case'] },
      { name: 'compatibility', label: 'Compatibility', type: 'text', placeholder: 'e.g., iPhone 14 Pro' },
      { name: 'material', label: 'Material', type: 'text' }
    ],
    'Preowned Phones': [
      { name: 'model', label: 'Model', type: 'text' },
      { name: 'condition', label: 'Condition', type: 'select', options: ['Excellent', 'Good', 'Fair', 'Poor'] },
      { name: 'ram', label: 'RAM', type: 'select', options: ['4GB', '6GB', '8GB', '12GB', '16GB'] },
      { name: 'batteryHealth', label: 'Battery Health', type: 'text', placeholder: 'e.g., 85%' },
      { name: 'warranty', label: 'Warranty', type: 'text' }
    ],
    'Laptops': [
      { name: 'model', label: 'Model', type: 'text' },
      { name: 'processor', label: 'Processor', type: 'text', placeholder: 'e.g., Intel i7 13th Gen' },
      { name: 'ram', label: 'RAM', type: 'select', options: ['8GB', '16GB', '32GB', '64GB'] },
      { name: 'display', label: 'Display', type: 'text', placeholder: 'e.g., 15.6" FHD' },
      { name: 'graphics', label: 'Graphics', type: 'text', placeholder: 'e.g., NVIDIA RTX 3060' },
      { name: 'operatingSystem', label: 'Operating System', type: 'select', options: ['Windows 11', 'macOS', 'Linux', 'Chrome OS'] }
    ],
    'Power Banks': [
      { name: 'modelNumber', label: 'Model Number', type: 'text', placeholder: 'e.g., P1008210C213-00' },
      { name: 'capacity', label: 'Capacity', type: 'text', placeholder: 'e.g., 10,000 mAh' },
      { name: 'maximumOutputPower', label: 'Maximum Output Power', type: 'text', placeholder: 'e.g., Up to ~15 W' },
      { name: 'connectors', label: 'Connectors', type: 'text', placeholder: 'e.g., Type-C (input/output)' },
      { name: 'includedCable', label: 'Included Cable', type: 'text', placeholder: 'e.g., Type-C to Type-C 20 V/3 A, 30 cm Black' },
      { name: 'colour', label: 'Colour', type: 'text', placeholder: 'e.g., Moon White' }
    ],
    'Speakers': [
      { name: 'model', label: 'Model', type: 'text' },
      { name: 'type', label: 'Type', type: 'select', options: ['Portable', 'Bluetooth', 'Smart Speaker', 'Soundbar', 'Bookshelf'] },
      { name: 'connectivity', label: 'Connectivity', type: 'select', options: ['Bluetooth', 'Wi-Fi', 'Aux', 'USB', 'Wireless'] },
      { name: 'batteryLife', label: 'Battery Life', type: 'text', placeholder: 'e.g., 12 hours' },
      { name: 'driverSize', label: 'Driver Size', type: 'text', placeholder: 'e.g., 40mm' }
    ]
  };

  const brandOptions = {
    'Mobile Phone': ['Apple', 'Samsung', 'Google', 'OnePlus', 'Xiaomi', 'Oppo', 'Vivo', 'Huawei', 'Nokia', 'Motorola', 'Other'],
    'Smartwatches': ['Apple', 'Samsung', 'Garmin', 'Fitbit', 'Amazfit', 'Huawei', 'Fossil', 'TicWatch', 'Other'],
    'Laptops': ['Apple', 'Dell', 'HP', 'Lenovo', 'Asus', 'Acer', 'MSI', 'Razer', 'Microsoft', 'Other'],
    'Chargers': ['Anker', 'Belkin', 'Samsung', 'Apple', 'RAVPower', 'Aukey', 'Other'],
    'Phone Covers': ['Spigen', 'OtterBox', 'Case-Mate', 'UAG', 'Ringke', 'Other'],
    'Preowned Phones': ['Apple', 'Samsung', 'Google', 'OnePlus', 'Xiaomi', 'Other'],
    'Headphones': ['Sony', 'Bose', 'Apple', 'Samsung', 'JBL', 'Sennheiser', 'Audio-Technica', 'Beats', 'Skullcandy', 'Anker', 'Other'],
    'Earbuds': ['Apple', 'Samsung', 'Sony', 'JBL', 'Jabra', 'Beats', 'Anker', 'Xiaomi', 'OnePlus', 'Nothing', 'Other'],
    'Screen Protectors': ['Spigen', 'ESR', 'ZAGG', 'amFilm', 'JETech', 'Belkin', 'Other'],
    'Cables': ['Anker', 'Belkin', 'Apple', 'Samsung', 'Baseus', 'Ugreen', 'Native Union', 'Other'],
    'Other Accessories': ['Anker', 'Belkin', 'Spigen', 'PopSockets', 'Other'],
    'Tablets': ['Apple', 'Samsung', 'Microsoft', 'Lenovo', 'Amazon', 'Huawei', 'Other'],
    'Power Banks': ['Anker', 'Samsung', 'Xiaomi', 'RAVPower', 'Baseus', 'Ugreen', 'Belkin', 'Mophie', 'EcoFlow', 'Other'],
    'Speakers': ['JBL', 'Sony', 'Bose', 'Anker', 'Marshall', 'Bang & Olufsen', 'UE', 'Tribit', 'Other'],
    'Preowned Laptops': ['Apple', 'Dell', 'HP', 'Lenovo', 'Asus', 'Acer', 'MSI', 'Other'],
    'Preowned Tablets': ['Apple', 'Samsung', 'Microsoft', 'Lenovo', 'Other']
  };

  // Extract custom specs from details when product is loaded
  const extractCustomSpecs = (details) => {
    if (!details) return [];
    
    const standardFields = new Set([
      'brand', 'model', 'storage', 'ram', 'color', 'screenSize', 'batteryCapacity',
      'processor', 'camera', 'operatingSystem', 'type', 'compatibility', 'material',
      'condition', 'batteryHealth', 'warranty', 'display', 'graphics', 'screenType',
      'caseMaterial', 'heartRateMonitor', 'waterResistance', 'batteryLife', 'wattage',
      'cableLength', 'modelNumber', 'capacity', 'maximumOutputPower', 'connectors',
      'includedCable', 'colour', 'connectivity', 'driverSize'
    ]);

    const customSpecsList = [];
    Object.entries(details).forEach(([key, value]) => {
      if (!standardFields.has(key) && key !== 'brand') {
        const parts = String(value).split(' ');
        const hasUnit = parts.length > 1;
        customSpecsList.push({
          id: Date.now() + Math.random(),
          name: key,
          value: hasUnit ? parts.slice(0, -1).join(' ') : value,
          unit: hasUnit ? parts[parts.length - 1] : ''
        });
      }
    });

    return customSpecsList;
  };

  const fetchProduct = useCallback(async () => {
    try {
      const response = await axios.get(`${API_BASE_URL}/api/products/${id}`);
      const product = response.data;
      
      // Determine main category and subcategory
      // Check if the product category is a main category first
      let mainCategory = '';
      let subCategory = '';
      
      // Check if product category is a main category
      const mainCategories = Object.keys(categoryHierarchy);
      if (mainCategories.includes(product.category)) {
        // Product was saved with a main category
        mainCategory = product.category;
        subCategory = ''; // No subcategory for main categories
      } else {
        // Product was saved with a subcategory, find the main category
        for (const [main, subs] of Object.entries(categoryHierarchy)) {
          if (subs.includes(product.category)) {
            mainCategory = main;
            subCategory = product.category;
            break;
          }
        }
        // If not found in hierarchy, it might be a legacy category
        if (!mainCategory) {
          mainCategory = product.category;
          subCategory = '';
        }
      }

      // Store original image URLs (as they are in the database)
      const originalImages = product.images || [];
      
      setFormData({
        ...product,
        category: mainCategory || product.category,
        subcategory: subCategory,
        mainCategoryId: product.mainCategory ? String(product.mainCategory._id || product.mainCategory) : '',
        subcategoryId: product.subcategory ? String(product.subcategory._id || product.subcategory) : '',
        brand: product.brand || product.details?.brand || '',
        condition: product.condition || '',
        compatibilityText: Array.isArray(product.compatibility) ? product.compatibility.join(', ') : '',
        connectorTypesText: Array.isArray(product.connectorTypes) ? product.connectorTypes.join(', ') : '',
        specifications: product.specifications || {},
        kokoPay: product.kokoPay || false,
        productCode: product.productCode || '',
        barcode: product.barcode || '',
        gtin: product.gtin || '',
        mpn: product.mpn || '',
        modelNumber: product.modelNumber || '',
        requiresSerialTracking: Boolean(product.requiresSerialTracking),
        isFeatured: Boolean(product.isFeatured),
        images: originalImages // Store original URLs exactly as they are in DB
      });

      // Extract custom specifications
      const customSpecsFromDetails = extractCustomSpecs(product.details);
      setCustomSpecs(customSpecsFromDetails);

      // Load variations if product has them
      if (product.hasVariations && product.variations && product.variations.length > 0) {
        setHasVariations(true);
        // Convert variations from Map to object format for editing
        const variationsForEdit = product.variations.map((v, idx) => ({
          id: `var-${idx}-${Date.now()}`,
          attributes: v.attributes instanceof Map 
            ? Object.fromEntries(v.attributes.entries())
            : (v.attributes || {}),
          stock: v.stock || 0,
          price: v.price || '',
          discountPrice: v.discountPrice || '',
          images: v.images || []
        }));
        setVariations(variationsForEdit);

        // Load variation images
        const varImages = {};
        variationsForEdit.forEach(v => {
          if (v.images && v.images.length > 0) {
            varImages[v.id] = {
              files: [],
              previews: v.images // Use existing image URLs as previews
            };
          }
        });
        setVariationImages(varImages);

        // Extract variation attributes from first variation
        if (variationsForEdit.length > 0 && variationsForEdit[0].attributes) {
          const attrs = Object.keys(variationsForEdit[0].attributes);
          if (attrs.length > 0) {
            setVariationAttributes(attrs);
          }
        }
      }

      // Create preview URLs for display (add API_BASE_URL prefix if needed)
      const previewList = originalImages.map(img => {
        if (img.startsWith('http')) {
          return img; // Already a full URL (Cloudinary)
        } else {
          return `${API_BASE_URL}/${img.replace(/^\//, '')}`; // Add base URL for relative paths
        }
      });
      setPreviewUrls(previewList);
      
      // Create unique keys for each image (use image URL as key for existing, timestamp for new)
      const keys = originalImages.map((img, idx) => `existing-${idx}-${img}`);
      setImageKeys(keys);
      setLoading(false);
    } catch (err) {
      setError('Failed to load product');
      setLoading(false);
    }
  }, [id, API_BASE_URL]);

  useEffect(() => {
    fetchProduct();
  }, [fetchProduct]);

  // Update variation attributes based on category/subcategory (only if no existing variations)
  useEffect(() => {
    if (hasVariations && formData.subcategory && variations.length === 0) {
      const suggestedAttrs = categoryVariationAttributes[formData.subcategory] || ['color'];
      // Only update if current attributes don't match suggested
      const currentAttrsSet = new Set(variationAttributes);
      const isDifferent = suggestedAttrs.length !== variationAttributes.length || 
                         !suggestedAttrs.every(attr => currentAttrsSet.has(attr));
      
      if (isDifferent) {
        setVariationAttributes(suggestedAttrs);
      }
    } else if (hasVariations && !formData.subcategory && variationAttributes.length === 0 && variations.length === 0) {
      // Default attributes if no subcategory selected
      setVariationAttributes(['color']);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [formData.subcategory, hasVariations]);

  const handleInputChange = (e) => {
    const { name, value, type, checked } = e.target;
    const newValue = type === 'checkbox' ? checked : value;
    
    setFormData(prev => {
      const updated = {
        ...prev,
        [name]: newValue
      };
      return updated;
    });

    if (name === 'discountPrice') {
      if (value && Number(value) > Number(formData.price)) {
        setDiscountError('Discount/Offer price cannot be greater than Price.');
      } else {
        setDiscountError('');
      }
    }
    if (name === 'price' && formData.discountPrice) {
      if (Number(formData.discountPrice) > Number(value)) {
        setDiscountError('Discount/Offer price cannot be greater than Price.');
      } else {
        setDiscountError('');
      }
    }

    // Reset subcategory when main category changes (only if category actually changed)
    if (name === 'category' && value !== formData.category) {
      setFormData(prev => ({ 
        ...prev, 
        subcategory: ''
        // Don't reset details - preserve all existing details when category changes
      }));
    }
  };

  const handleDetailChange = (e) => {
    const { name, value, type, checked } = e.target;
    setFormData(prev => ({
      ...prev,
      details: {
        ...prev.details,
        [name]: type === 'checkbox' ? checked : value
      }
    }));
  };

  // Custom specifications handlers
  const addCustomSpec = () => {
    setCustomSpecs(prev => [...prev, { id: Date.now(), name: '', value: '', unit: '' }]);
  };

  const removeCustomSpec = (id) => {
    setCustomSpecs(prev => prev.filter(spec => spec.id !== id));
  };

  const updateCustomSpec = (id, field, value) => {
    setCustomSpecs(prev => prev.map(spec => 
      spec.id === id ? { ...spec, [field]: value } : spec
    ));
  };

  // Variation attributes management functions
  const addVariationAttribute = () => {
    const newAttr = prompt('Enter attribute name (e.g., size, material, type):');
    if (newAttr && newAttr.trim() && !variationAttributes.includes(newAttr.trim().toLowerCase())) {
      const attrName = newAttr.trim().toLowerCase();
      setVariationAttributes(prev => [...prev, attrName]);
      // Update existing variations to include new attribute
      setVariations(prev => prev.map(v => ({
        ...v,
        attributes: { ...v.attributes, [attrName]: '' }
      })));
    } else if (newAttr && variationAttributes.includes(newAttr.trim().toLowerCase())) {
      alert('This attribute already exists.');
    }
  };

  const removeVariationAttribute = (attrToRemove) => {
    if (variationAttributes.length <= 1) {
      alert('You must have at least one variation attribute.');
      return;
    }
    if (window.confirm(`Remove "${attrToRemove}" attribute? This will remove this attribute from all variations.`)) {
      setVariationAttributes(prev => prev.filter(attr => attr !== attrToRemove));
      // Remove attribute from existing variations
      setVariations(prev => prev.map(v => {
        const newAttrs = { ...v.attributes };
        delete newAttrs[attrToRemove];
        return { ...v, attributes: newAttrs };
      }));
    }
  };

  // Variations management functions
  const addVariation = () => {
    const newVariation = {
      id: `var-${Date.now()}-${Math.random()}`,
      attributes: {},
      stock: 0,
      price: '',
      discountPrice: '',
      images: []
    };
    // Initialize attributes based on variationAttributes
    variationAttributes.forEach(attr => {
      newVariation.attributes[attr] = '';
    });
    setVariations(prev => [...prev, newVariation]);
  };

  const removeVariation = (id) => {
    // Clean up image URLs
    if (variationImages[id]) {
      variationImages[id].previews.forEach(url => {
        if (url.startsWith('blob:')) {
          URL.revokeObjectURL(url);
        }
      });
      setVariationImages(prev => {
        const newImages = { ...prev };
        delete newImages[id];
        return newImages;
      });
    }
    setVariations(prev => prev.filter(v => v.id !== id));
  };

  const updateVariation = (id, field, value) => {
    setVariations(prev => prev.map(v => {
      if (v.id === id) {
        if (field.startsWith('attr.')) {
          const attrName = field.replace('attr.', '');
          return {
            ...v,
            attributes: {
              ...v.attributes,
              [attrName]: value
            }
          };
        }
        return { ...v, [field]: value };
      }
      return v;
    }));
  };

  // Handle variation image upload (single image only)
  const handleVariationImageChange = (variationId, e) => {
    const files = Array.from(e.target.files);
    if (files.length > 1) {
      alert('You can only upload 1 image per variation.');
      return;
    }

    if (files.length === 0) return;

    // Replace existing image with new one (single image only)
    const file = files[0];
    const preview = URL.createObjectURL(file);

    // Clean up old preview URL if exists (only if it's a blob URL)
    const currentImages = variationImages[variationId];
    if (currentImages && currentImages.previews.length > 0) {
      const oldPreview = currentImages.previews[0];
      if (oldPreview.startsWith('blob:')) {
        URL.revokeObjectURL(oldPreview);
      }
    }

    setVariationImages(prev => ({
      ...prev,
      [variationId]: {
        files: [file],
        previews: [preview]
      }
    }));
  };

  // Remove variation image
  const removeVariationImage = (variationId, index) => {
    const currentImages = variationImages[variationId] || { files: [], previews: [] };
    const newFiles = currentImages.files.filter((_, i) => i !== index);
    const newPreviews = currentImages.previews.filter((_, i) => i !== index);

    // Revoke object URL to free memory (only if it's a blob URL)
    const previewToRemove = currentImages.previews[index];
    if (previewToRemove && previewToRemove.startsWith('blob:')) {
      URL.revokeObjectURL(previewToRemove);
    }

    setVariationImages(prev => ({
      ...prev,
      [variationId]: {
        files: newFiles,
        previews: newPreviews
      }
    }));
  };

  const handleImageChange = (e) => {
    const files = Array.from(e.target.files);
    const totalCurrentImages = formData.images.length + newImages.length;
    const maxImages = 5;

    if (totalCurrentImages >= maxImages) {
      alert(`You have reached the maximum of ${maxImages} images.`);
      return;
    }

    const filesToAdd = Math.min(files.length, maxImages - totalCurrentImages);

    if (filesToAdd < files.length) {
      alert(`Only ${maxImages - totalCurrentImages} more image(s) can be added.`);
    }

    const validFiles = files.slice(0, filesToAdd);

    const newFiles = [...validFiles];
    const newPreviewUrls = newFiles.map(file => URL.createObjectURL(file));
    const newKeys = newFiles.map((file, idx) => `new-${Date.now()}-${idx}-${file.name}`);
    
    setNewImages(prev => [...prev, ...newFiles]);
    setPreviewUrls(prev => [...prev, ...newPreviewUrls]);
    setImageKeys(prev => [...prev, ...newKeys]);
  };

  const removeImage = (index) => {
    const totalExisting = formData.images.length;

    if (index < totalExisting) {
      // Remove existing image from database
      const updatedExistingImages = formData.images.filter((_, i) => i !== index);
      
      // Remove corresponding preview URL and key
      const updatedPreviews = previewUrls.filter((_, i) => i !== index);
      const updatedKeys = imageKeys.filter((_, i) => i !== index);
      
      // Update all states
      setFormData(prev => ({ ...prev, images: updatedExistingImages }));
      setPreviewUrls(updatedPreviews);
      setImageKeys(updatedKeys);
    } else {
      // Remove new image (not yet uploaded)
      const newImageIndex = index - totalExisting;
      const updatedNewImages = newImages.filter((_, i) => i !== newImageIndex);
      
      // Revoke blob URL before removing
      const urlToRevoke = previewUrls[index];
      if (urlToRevoke && urlToRevoke.startsWith('blob:')) {
        URL.revokeObjectURL(urlToRevoke);
      }
      
      // Remove corresponding preview URL and key
      const updatedPreviews = previewUrls.filter((_, i) => i !== index);
      const updatedKeys = imageKeys.filter((_, i) => i !== index);
      
      // Update all states
      setNewImages(updatedNewImages);
      setPreviewUrls(updatedPreviews);
      setImageKeys(updatedKeys);
    }
  };

  const renderFieldByType = (field) => {
    const fieldValue = formData.details[field.name] || '';
    
    // Check if this is a color field (by name, not type)
    if (field.name.toLowerCase() === 'color') {
      return (
        <input
          type="text"
          name={field.name}
          value={fieldValue}
          onChange={handleDetailChange}
          className="modern-input"
          placeholder={field.placeholder || "e.g., White, Black, Blue"}
        />
      );
    }
    
    switch (field.type) {
      case 'select':
        return (
          <select
            name={field.name}
            value={fieldValue}
            onChange={handleDetailChange}
            className="modern-input"
          >
            <option value="">Select {field.label}</option>
            {field.options.map(option => (
              <option key={option} value={option}>{option}</option>
            ))}
          </select>
        );
      
      case 'toggle':
        return (
          <label className="toggle-switch">
            <input
              type="checkbox"
              name={field.name}
              checked={!!fieldValue}
              onChange={handleDetailChange}
              className="toggle-input"
            />
            <span className="toggle-slider"></span>
          </label>
        );
      
      default:
        return (
          <input
            type="text"
            name={field.name}
            value={fieldValue}
            onChange={handleDetailChange}
            className="modern-input"
            placeholder={field.placeholder || `Enter ${field.label.toLowerCase()}`}
          />
        );
    }
  };

  const handleSubmit = async (e) => {
    e.preventDefault();

    if (formData.discountPrice && Number(formData.discountPrice) > Number(formData.price)) {
      alert('Discount/Offer price cannot be greater than Price.');
      return;
    }

    // Validate that we have at least one image
    if (formData.images.length === 0 && newImages.length === 0) {
      alert('Product must have at least one image.');
      return;
    }

    // Validate total images count
    if (formData.images.length + newImages.length > 5) {
      alert('Product cannot have more than 5 images.');
      return;
    }

    setSubmitting(true);
    try {
      // Merge custom specs into details
      const customSpecsObj = {};
      customSpecs.forEach(spec => {
        if (spec.name && spec.value) {
          customSpecsObj[spec.name] = spec.unit ? `${spec.value} ${spec.unit}` : spec.value;
        }
      });

      const combinedDetails = {
        ...formData.details,
        ...customSpecsObj
      };

      // Add brand to details
      if (formData.brand) {
        combinedDetails.brand = formData.brand;
      }

      const formDataToSend = new FormData();
      formDataToSend.append('name', formData.name);
      formDataToSend.append('category', formData.subcategory || formData.category);
      formDataToSend.append('price', formData.price.toString());
      formDataToSend.append('description', formData.description);
      formDataToSend.append('longDescription', formData.longDescription || '');
      formDataToSend.append('warrantyPeriod', formData.warrantyPeriod);
      formDataToSend.append('discountPrice', formData.discountPrice || '');
      formDataToSend.append('stock', formData.stock.toString());
      formDataToSend.append('details', JSON.stringify(combinedDetails));
      formDataToSend.append('kokoPay', formData.kokoPay.toString());
      formDataToSend.append('requiresSerialTracking', Boolean(formData.requiresSerialTracking).toString());
      formDataToSend.append('isFeatured', Boolean(formData.isFeatured).toString());
      formDataToSend.append('barcode', formData.barcode || '');
      formDataToSend.append('gtin', formData.gtin || '');
      formDataToSend.append('mpn', formData.mpn || '');
      formDataToSend.append('modelNumber', formData.modelNumber || '');
      formDataToSend.append('mainCategory', formData.mainCategoryId || '');
      formDataToSend.append('subcategory', formData.subcategoryId || '');
      formDataToSend.append('brand', formData.brand || '');
      formDataToSend.append('condition', formData.condition || '');
      formDataToSend.append('compatibility', formData.compatibilityText || '');
      formDataToSend.append('connectorTypes', formData.connectorTypesText || '');
      formDataToSend.append('specifications', JSON.stringify(formData.specifications || {}));

      // Handle variations
      if (hasVariations && variations.length > 0) {
        // Validate variations
        const validVariations = variations.filter(v => {
          // Check if at least one attribute has a value
          return Object.values(v.attributes).some(val => val && val.trim() !== '');
        });

        if (validVariations.length === 0) {
          alert('Please add at least one valid variation with attributes.');
          setSubmitting(false);
          return;
        }

        // Upload variation images and get URLs
        validVariations.forEach((v) => {
          const varImages = variationImages[v.id];
          if (varImages && varImages.files.length > 0) {
            varImages.files.forEach((file) => {
              formDataToSend.append(`variation-${v.id}-images`, file);
            });
          }
        });

        // Include variation image file references in variation data
        const variationsWithImageRefs = validVariations.map(v => {
          const varImages = variationImages[v.id];
          // If new image uploaded, mark it; otherwise keep existing images
          const existingImages = varImages && varImages.previews.length > 0 && !varImages.files.length
            ? varImages.previews.filter(url => !url.startsWith('blob:')) // Keep only non-blob URLs (existing images)
            : [];

          return {
            attributes: v.attributes,
            stock: parseInt(v.stock) || 0,
            price: v.price ? parseFloat(v.price) : undefined,
            discountPrice: v.discountPrice ? parseFloat(v.discountPrice) : undefined,
            images: existingImages, // Keep existing images if no new upload
            _hasImages: varImages?.files.length > 0,
            _variationId: v.id // Temporary ID for backend to match files
          };
        });

        formDataToSend.append('hasVariations', 'true');
        formDataToSend.append('variations', JSON.stringify(variationsWithImageRefs));
      }

      // Send existing images exactly as they are stored in formData.images
      // These are the original URLs from the database
      formDataToSend.append('existingImages', JSON.stringify(formData.images));

      newImages.forEach(file => {
        formDataToSend.append('images', file);
      });

      const response = await axios.put(`${API_BASE_URL}/api/products/${id}`, formDataToSend, {
        headers: {
          'Content-Type': 'multipart/form-data'
        }
      });
      
      if (response.data) {
        alert('Product updated successfully!');
        navigate('/Products');
      } else {
        throw new Error('No response data received');
      }
    } catch (err) {
      const errorMessage = err.response?.data?.message || err.message || 'Error updating product. Please try again.';
      alert(errorMessage);
    } finally {
      setSubmitting(false);
    }
  };

  if (loading) {
    return (
      <div className="loading-container">
        <div className="loading-spinner"></div>
        <p className="loading-text">Loading product...</p>
      </div>
    );
  }
  
  if (error) return <div className="error-message">{error}</div>;

  return (
    <div className="modern-edit-product-page">
      <div className="page-header">
        <h1 className="page-title">Edit Product</h1>
        <p className="page-subtitle">Update product information and specifications</p>
      </div>

      <div className="edit-content-wrapper">
        <form onSubmit={handleSubmit} className="edit-product-form">
          
          {/* Product Information Section */}
          <div className="form-section-card">
            <h2 className="form-section-title">Product Information</h2>
            <p className="form-section-subtitle">Update basic product details</p>

            <div className="form-section-content">
              <div className="form-field-group">
                <label className="modern-label">
                  Product Name <span className="required-star">*</span>
                </label>
                <input
                  type="text"
                  name="name"
                  value={formData.name}
                  onChange={handleInputChange}
                  required
                  className="modern-input"
                  placeholder="Enter product name"
                />
              </div>

              <div className="form-row-2col">
                <div className="form-field-group">
                  <label className="modern-label">
                    Category <span className="required-star">*</span>
                  </label>
                  <div className="category-flow">
                    <select
                      name="category"
                      value={formData.category}
                      onChange={handleInputChange}
                      required
                      className="modern-input category-select-first"
                    >
                      <option value="">Select main category</option>
                      {categories.map(category => (
                        <option key={category} value={category}>{category}</option>
                      ))}
                    </select>
                    
                    {formData.category && formData.category !== 'Other' && (
                      <>
                        <div className="category-arrow">→</div>
                        <select
                          name="subcategory"
                          value={formData.subcategory}
                          onChange={handleInputChange}
                          className="modern-input category-select-second"
                        >
                          <option value="">Select subcategory (optional)</option>
                          {categoryHierarchy[formData.category]?.map(subcat => (
                            <option key={subcat} value={subcat}>{subcat}</option>
                          ))}
                        </select>
                      </>
                    )}
                  </div>
                  <small className="field-hint">
                    {formData.category === 'Other' 
                      ? 'No subcategory needed for "Other" category' 
                      : 'Subcategory is optional - main category is used for filtering'}
                  </small>
                </div>
              </div>

              <DynamicCategoryFields
                mainCategoryId={formData.mainCategoryId}
                subcategoryId={formData.subcategoryId}
                brand={formData.brand}
                condition={formData.condition}
                compatibilityText={formData.compatibilityText}
                connectorTypesText={formData.connectorTypesText}
                specifications={formData.specifications}
                onChange={(patch) =>
                  setFormData((prev) => ({
                    ...prev,
                    ...(patch.mainCategory !== undefined ? { mainCategoryId: patch.mainCategory } : {}),
                    ...(patch.subcategory !== undefined ? { subcategoryId: patch.subcategory } : {}),
                    ...(patch.brand !== undefined ? { brand: patch.brand } : {}),
                    ...(patch.condition !== undefined ? { condition: patch.condition } : {}),
                    ...(patch.compatibilityText !== undefined ? { compatibilityText: patch.compatibilityText } : {}),
                    ...(patch.connectorTypesText !== undefined ? { connectorTypesText: patch.connectorTypesText } : {}),
                    ...(patch.specifications !== undefined ? { specifications: patch.specifications } : {}),
                  }))
                }
              />

              {formData.category === 'Other' ? (
                <div className="form-field-group">
                  <label className="modern-label">
                    Brand <span className="required-star">*</span>
                  </label>
                  <input
                    type="text"
                    name="brand"
                    value={formData.brand}
                    onChange={handleInputChange}
                    required
                    className="modern-input"
                    placeholder="Enter brand name"
                  />
                </div>
              ) : formData.subcategory && brandOptions[formData.subcategory] ? (
                <div className="form-field-group">
                  <label className="modern-label">
                    Brand <span className="required-star">*</span>
                  </label>
                  <select
                    name="brand"
                    value={formData.brand}
                    onChange={handleInputChange}
                    required
                    className="modern-input"
                  >
                    <option value="">Select brand</option>
                    {brandOptions[formData.subcategory]?.map(brand => (
                      <option key={brand} value={brand}>{brand}</option>
                    ))}
                  </select>
                </div>
              ) : null}

              <div className="form-field-group">
                <label className="modern-label">
                  Short Description <span className="required-star">*</span>
                </label>
                <textarea
                  name="description"
                  value={formData.description}
                  onChange={handleInputChange}
                  required
                  rows="3"
                  className="modern-textarea"
                  placeholder="Brief product description"
                />
              </div>

              <div className="form-field-group">
                <label className="modern-label">Long Description</label>
                <div className="rich-text-editor-wrapper">
                  <SimpleMDE
                    value={formData.longDescription || ''}
                    onChange={(value) => {
                      setFormData(prev => ({
                        ...prev,
                        longDescription: value
                      }));
                    }}
                    options={{
                      placeholder: 'Enter a detailed description of the product...',
                      spellChecker: false,
                      toolbar: [
                        'bold', 'italic', 'heading', '|',
                        'quote', 'unordered-list', 'ordered-list', '|',
                        'link', 'image', '|',
                        'preview', 'side-by-side', 'fullscreen', '|',
                        'guide'
                      ],
                      minHeight: '300px',
                      status: false,
                      autofocus: false
                  }}
                />
                </div>
                <small style={{ display: 'block', marginTop: '0.5rem', color: '#64748b', fontSize: '0.8125rem' }}>
                  Use the toolbar above to format your text. Supports markdown formatting.
                </small>
              </div>
            </div>
          </div>

          {/* Specifications Section */}
          <div className="form-section-card">
            <h2 className="form-section-title">Specifications & Attributes</h2>
            <p className="form-section-subtitle">Update product-specific details</p>

            <div className="form-section-content">
              {formData.subcategory && categoryFields[formData.subcategory] ? (
                <>
                  <h3 className="subsection-title">
                    <span className="subsection-icon">⚙️</span>
                    Category-Specific Specifications
                  </h3>
                  <p className="subsection-hint">
                    These fields are automatically loaded based on your selected category: <strong>{formData.subcategory}</strong>
                  </p>

                  <div className="specs-grid">
                    {categoryFields[formData.subcategory].map(field => (
                      <div key={field.name} className="form-field-group">
                        <label className="modern-label">
                          {field.label}
                        </label>
                        {renderFieldByType(field)}
                      </div>
                    ))}
                  </div>
                </>
              ) : formData.category ? (
                <div className="empty-state">
                  <p>Subcategory-specific fields are optional. You can add custom specifications below or proceed without them.</p>
                  <p className="empty-state-hint">If you want category-specific fields, please select a subcategory above.</p>
                </div>
              ) : (
                <div className="empty-state">
                  <p>Please select a category to see category-specific fields</p>
                </div>
              )}

              {/* Custom Specifications */}
              <div className="custom-specs-section">
                <h3 className="subsection-title">
                  <span className="subsection-icon">➕</span>
                  Additional Specifications (Optional)
                </h3>
                <p className="subsection-hint">Add custom product specifications</p>

                <button
                  type="button"
                  onClick={addCustomSpec}
                  className="btn-add-spec"
                >
                  <span className="btn-icon">+</span> Add Custom Specification
                </button>

                {customSpecs.length > 0 && (
                  <div className="custom-specs-list">
                    {customSpecs.map(spec => (
                      <div key={spec.id} className="custom-spec-row">
                        <input
                          type="text"
                          value={spec.name}
                          onChange={(e) => updateCustomSpec(spec.id, 'name', e.target.value)}
                          placeholder="Specification Name"
                          className="spec-input spec-name"
                        />
                        <input
                          type="text"
                          value={spec.value}
                          onChange={(e) => updateCustomSpec(spec.id, 'value', e.target.value)}
                          placeholder="Value"
                          className="spec-input spec-value"
                        />
                        <input
                          type="text"
                          value={spec.unit}
                          onChange={(e) => updateCustomSpec(spec.id, 'unit', e.target.value)}
                          placeholder="Unit (optional)"
                          className="spec-input spec-unit"
                        />
                        <button
                          type="button"
                          onClick={() => removeCustomSpec(spec.id)}
                          className="btn-delete-spec"
                          title="Remove specification"
                        >
                          🗑️
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* Pricing & Stock Section */}
          <div className="form-section-card">
            <h2 className="form-section-title">Pricing & Stock</h2>
            <p className="form-section-subtitle">Update pricing and inventory</p>

            <div className="form-section-content">
              <div className="form-row-2col">
                <div className="form-field-group">
                  <label className="modern-label">
                    Regular Price <span className="required-star">*</span>
                  </label>
                  <div className="input-with-prefix">
                    <span className="input-prefix">LKR</span>
                    <input
                      type="number"
                      name="price"
                      value={formData.price}
                      onChange={handleInputChange}
                      required
                      className="modern-input with-prefix"
                      placeholder="0.00"
                      min="0"
                      step="0.01"
                    />
                  </div>
                </div>

                <div className="form-field-group">
                  <label className="modern-label">Discount/Sale Price</label>
                  <div className="input-with-prefix">
                    <span className="input-prefix">LKR</span>
                    <input
                      type="number"
                      name="discountPrice"
                      value={formData.discountPrice}
                      onChange={handleInputChange}
                      className="modern-input with-prefix"
                      placeholder="0.00"
                      min="0"
                      step="0.01"
                    />
                  </div>
                  {discountError && <span className="error-text">{discountError}</span>}
                </div>
              </div>

              <div className="form-row-2col">
                <div className="form-field-group">
                  <label className="modern-label">
                    Stock Quantity {!hasVariations && <span className="required-star">*</span>}
                  </label>
                  <input
                    type="number"
                    name="stock"
                    value={formData.stock}
                    onChange={handleInputChange}
                    required={!hasVariations}
                    disabled={hasVariations}
                    className="modern-input"
                    placeholder={hasVariations ? "Calculated from variations" : "0"}
                    min="0"
                    style={hasVariations ? { background: '#f3f4f6', cursor: 'not-allowed' } : {}}
                  />
                  {hasVariations && (
                    <small style={{ display: 'block', marginTop: '0.25rem', color: '#6b7280', fontSize: '0.75rem' }}>
                      Stock will be calculated automatically from your variations
                    </small>
                  )}
                </div>

                <div className="form-field-group">
                  <label className="modern-label">Warranty Period</label>
                  <select
                    name="warrantyPeriod"
                    value={formData.warrantyPeriod}
                    onChange={handleInputChange}
                    className="modern-input"
                  >
                    <option value="No Warranty">No Warranty</option>
                    <option value="6 months">6 months</option>
                    <option value="1 year">1 year</option>
                    <option value="2 years">2 years</option>
                    <option value="3 years">3 years</option>
                  </select>
                </div>
              </div>

              <div className="form-field-group">
                <label className="modern-label checkbox-label">
                  <input
                    type="checkbox"
                    name="kokoPay"
                    checked={formData.kokoPay}
                    onChange={handleInputChange}
                    className="modern-checkbox"
                  />
                  <span className="checkbox-text">
                    Enable KOKO Pay (Allow customers to pay in 3 installments)
                  </span>
                </label>
              </div>

              {/* Product Codes & Manufacturer Identifiers */}
              <div style={{ marginTop: '1.25rem', paddingTop: '1.25rem', borderTop: '1px solid #e5e7eb' }}>
                <h3 style={{ fontSize: '0.95rem', fontWeight: 600, color: '#1f2937', marginBottom: '0.75rem' }}>
                  Product Codes & Manufacturer Identifiers
                </h3>
                <div className="form-row-2col" style={{ marginBottom: '0.75rem' }}>
                  <div className="form-field-group">
                    <label className="modern-label">Product Code (Immutable)</label>
                    <input
                      type="text"
                      value={formData.productCode || 'Auto-assigned on save'}
                      readOnly
                      className="modern-input"
                      style={{ background: '#f8fafc', color: '#475569' }}
                    />
                  </div>
                  <div className="form-field-group">
                    <label className="modern-label">Model Number</label>
                    <input
                      type="text"
                      name="modelNumber"
                      value={formData.modelNumber || ''}
                      onChange={handleInputChange}
                      className="modern-input"
                      placeholder="Manufacturer model #"
                    />
                  </div>
                </div>
                <div className="form-row-2col" style={{ marginBottom: '0.75rem' }}>
                  <div className="form-field-group">
                    <label className="modern-label">Barcode</label>
                    <input
                      type="text"
                      name="barcode"
                      value={formData.barcode || ''}
                      onChange={handleInputChange}
                      className="modern-input"
                      placeholder="Optional EAN/UPC/code"
                    />
                  </div>
                  <div className="form-field-group">
                    <label className="modern-label">GTIN</label>
                    <input
                      type="text"
                      name="gtin"
                      value={formData.gtin || ''}
                      onChange={handleInputChange}
                      className="modern-input"
                      placeholder="8–14 digit GTIN"
                    />
                  </div>
                </div>
                <div className="form-row-2col" style={{ marginBottom: '0.75rem' }}>
                  <div className="form-field-group">
                    <label className="modern-label">MPN (Manufacturer Part #)</label>
                    <input
                      type="text"
                      name="mpn"
                      value={formData.mpn || ''}
                      onChange={handleInputChange}
                      className="modern-input"
                      placeholder="Optional MPN"
                    />
                  </div>
                  <div className="form-field-group" style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem', justifyContent: 'center' }}>
                    <label className="modern-label checkbox-label">
                      <input
                        type="checkbox"
                        name="requiresSerialTracking"
                        checked={Boolean(formData.requiresSerialTracking)}
                        onChange={handleInputChange}
                        className="modern-checkbox"
                      />
                      <span className="checkbox-text">Requires Serial / IMEI Tracking</span>
                    </label>
                    <label className="modern-label checkbox-label">
                      <input
                        type="checkbox"
                        name="isFeatured"
                        checked={Boolean(formData.isFeatured)}
                        onChange={handleInputChange}
                        className="modern-checkbox"
                      />
                      <span className="checkbox-text">Mark as Featured Product</span>
                    </label>
                  </div>
                </div>
              </div>

              {/* Variations Section */}
              <div className="variations-section" style={{ marginTop: '2rem', paddingTop: '2rem', borderTop: '2px solid #e5e7eb' }}>
                <div className="form-field-group">
                  <label className="modern-label checkbox-label">
                    <input
                      type="checkbox"
                      checked={hasVariations}
                      onChange={(e) => {
                        setHasVariations(e.target.checked);
                        if (!e.target.checked) {
                          setVariations([]);
                          setVariationImages({});
                        } else if (variations.length === 0) {
                          addVariation();
                        }
                      }}
                      className="modern-checkbox"
                    />
                    <span className="checkbox-text" style={{ fontWeight: 600, fontSize: '1rem' }}>
                      This product has variations (e.g., different storage sizes, colors)
                    </span>
                  </label>
                  <small style={{ display: 'block', marginTop: '0.5rem', color: '#64748b' }}>
                    Enable this if you want to manage different variants (like iPhone 13 128GB Black, iPhone 13 256GB Pink) under one product
                  </small>
                </div>

                {hasVariations && (
                  <div style={{ marginTop: '1.5rem' }}>
                    {/* Variation Attributes Management */}
                    <div style={{ marginBottom: '1.5rem', padding: '1rem', background: '#f9fafb', borderRadius: '8px', border: '1px solid #e5e7eb' }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.75rem' }}>
                        <label style={{ fontSize: '0.875rem', fontWeight: 600, color: '#374151' }}>
                          Variation Attributes
                        </label>
                        <button
                          type="button"
                          onClick={addVariationAttribute}
                          style={{
                            padding: '0.375rem 0.75rem',
                            background: '#10b981',
                            color: 'white',
                            border: 'none',
                            borderRadius: '4px',
                            cursor: 'pointer',
                            fontSize: '0.8125rem',
                            fontWeight: 500
                          }}
                        >
                          + Add Attribute
                        </button>
                      </div>
                      <p style={{ fontSize: '0.75rem', color: '#6b7280', marginBottom: '0.75rem' }}>
                        Define which attributes vary (e.g., storage, color, size). These will be used to create variations.
                      </p>
                      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem' }}>
                        {variationAttributes.map(attr => (
                          <div
                            key={attr}
                            style={{
                              display: 'flex',
                              alignItems: 'center',
                              gap: '0.5rem',
                              padding: '0.5rem 0.75rem',
                              background: 'white',
                              border: '1px solid #d1d5db',
                              borderRadius: '4px',
                              fontSize: '0.8125rem'
                            }}
                          >
                            <span style={{ fontWeight: 500, color: '#374151' }}>
                              {attr.charAt(0).toUpperCase() + attr.slice(1)}
                            </span>
                            {variationAttributes.length > 1 && (
                              <button
                                type="button"
                                onClick={() => removeVariationAttribute(attr)}
                                style={{
                                  padding: '0.125rem 0.375rem',
                                  background: '#ef4444',
                                  color: 'white',
                                  border: 'none',
                                  borderRadius: '3px',
                                  cursor: 'pointer',
                                  fontSize: '0.75rem',
                                  lineHeight: 1
                                }}
                                title="Remove attribute"
                              >
                                ×
                              </button>
                            )}
                          </div>
                        ))}
                      </div>
                    </div>

                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1rem' }}>
                      <h3 style={{ fontSize: '1rem', fontWeight: 600, color: '#1f2937' }}>Product Variations</h3>
                      <div style={{ display: 'flex', gap: '0.5rem' }}>
                        <button
                          type="button"
                          onClick={addVariation}
                          style={{
                            padding: '0.5rem 1rem',
                            background: '#3b82f6',
                            color: 'white',
                            border: 'none',
                            borderRadius: '4px',
                            cursor: 'pointer',
                            fontSize: '0.875rem'
                          }}
                        >
                          + Add Variation
                        </button>
                      </div>
                    </div>

                    {variations.length === 0 ? (
                      <div style={{ padding: '2rem', textAlign: 'center', background: '#f9fafb', borderRadius: '8px', color: '#6b7280' }}>
                        <p>No variations added yet. Click "Add Variation" to create your first variation.</p>
                      </div>
                    ) : (
                      <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
                        {variations.map((variation, idx) => (
                          <div
                            key={variation.id}
                            style={{
                              padding: '1.5rem',
                              border: '1px solid #e5e7eb',
                              borderRadius: '8px',
                              background: '#fff'
                            }}
                          >
                            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1rem' }}>
                              <h4 style={{ fontSize: '0.9375rem', fontWeight: 600, color: '#1f2937' }}>
                                Variation #{idx + 1}
                              </h4>
                              <button
                                type="button"
                                onClick={() => removeVariation(variation.id)}
                                style={{
                                  padding: '0.25rem 0.75rem',
                                  background: '#ef4444',
                                  color: 'white',
                                  border: 'none',
                                  borderRadius: '4px',
                                  cursor: 'pointer',
                                  fontSize: '0.8125rem'
                                }}
                              >
                                Remove
                              </button>
                            </div>

                            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '1rem', marginBottom: '1rem' }}>
                              {variationAttributes.map(attr => (
                                <div key={attr}>
                                  <label style={{ display: 'block', fontSize: '0.8125rem', fontWeight: 500, marginBottom: '0.25rem', color: '#374151' }}>
                                    {attr.charAt(0).toUpperCase() + attr.slice(1)}
                                  </label>
                                  {attr.toLowerCase() === 'color' ? (
                                    <input
                                      type="text"
                                      value={variation.attributes[attr] || ''}
                                      onChange={(e) => updateVariation(variation.id, `attr.${attr}`, e.target.value)}
                                      placeholder="e.g., Blue"
                                      style={{
                                        width: '100%',
                                        padding: '0.5rem',
                                        border: '1px solid #d1d5db',
                                        borderRadius: '4px',
                                        fontSize: '0.875rem'
                                      }}
                                    />
                                  ) : (
                                    <input
                                      type="text"
                                      value={variation.attributes[attr] || ''}
                                      onChange={(e) => updateVariation(variation.id, `attr.${attr}`, e.target.value)}
                                      placeholder={`e.g., ${attr === 'storage' ? '128GB' : 'Value'}`}
                                      style={{
                                        width: '100%',
                                        padding: '0.5rem',
                                        border: '1px solid #d1d5db',
                                        borderRadius: '4px',
                                        fontSize: '0.875rem'
                                      }}
                                    />
                                  )}
                                </div>
                              ))}
                            </div>

                            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: '1rem', marginBottom: '1rem' }}>
                              <div>
                                <label style={{ display: 'block', fontSize: '0.8125rem', fontWeight: 500, marginBottom: '0.25rem', color: '#374151' }}>
                                  Stock <span style={{ color: '#ef4444' }}>*</span>
                                </label>
                                <input
                                  type="number"
                                  value={variation.stock}
                                  onChange={(e) => updateVariation(variation.id, 'stock', e.target.value)}
                                  min="0"
                                  required
                                  style={{
                                    width: '100%',
                                    padding: '0.5rem',
                                    border: '1px solid #d1d5db',
                                    borderRadius: '4px',
                                    fontSize: '0.875rem'
                                  }}
                                />
                              </div>
                              <div>
                                <label style={{ display: 'block', fontSize: '0.8125rem', fontWeight: 500, marginBottom: '0.25rem', color: '#374151' }}>
                                  Price (Optional)
                                </label>
                                <input
                                  type="number"
                                  value={variation.price}
                                  onChange={(e) => updateVariation(variation.id, 'price', e.target.value)}
                                  min="0"
                                  step="0.01"
                                  placeholder="Uses base price if empty"
                                  style={{
                                    width: '100%',
                                    padding: '0.5rem',
                                    border: '1px solid #d1d5db',
                                    borderRadius: '4px',
                                    fontSize: '0.875rem'
                                  }}
                                />
                              </div>
                              <div>
                                <label style={{ display: 'block', fontSize: '0.8125rem', fontWeight: 500, marginBottom: '0.25rem', color: '#374151' }}>
                                  Discount Price (Optional)
                                </label>
                                <input
                                  type="number"
                                  value={variation.discountPrice}
                                  onChange={(e) => updateVariation(variation.id, 'discountPrice', e.target.value)}
                                  min="0"
                                  step="0.01"
                                  placeholder="Optional"
                                  style={{
                                    width: '100%',
                                    padding: '0.5rem',
                                    border: '1px solid #d1d5db',
                                    borderRadius: '4px',
                                    fontSize: '0.875rem'
                                  }}
                                />
                              </div>
                            </div>

                            {/* Variation Images Section */}
                            <div style={{ marginTop: '1rem', paddingTop: '1rem', borderTop: '1px solid #e5e7eb' }}>
                              <label style={{ display: 'block', fontSize: '0.875rem', fontWeight: 600, marginBottom: '0.5rem', color: '#1f2937' }}>
                                Variation Image (Optional)
                              </label>
                              <small style={{ display: 'block', marginBottom: '0.75rem', color: '#6b7280', fontSize: '0.75rem' }}>
                                Upload a specific image for this variation. If not provided, main product images will be used.
                              </small>
                              
                              <input
                                type="file"
                                accept="image/*"
                                onChange={(e) => handleVariationImageChange(variation.id, e)}
                                style={{ display: 'none' }}
                                id={`variation-image-input-${variation.id}`}
                              />
                              <label
                                htmlFor={`variation-image-input-${variation.id}`}
                                style={{
                                  display: 'inline-block',
                                  padding: '0.5rem 1rem',
                                  background: '#f3f4f6',
                                  border: '1px dashed #d1d5db',
                                  borderRadius: '4px',
                                  cursor: 'pointer',
                                  fontSize: '0.875rem',
                                  color: '#374151',
                                  marginBottom: '0.75rem'
                                }}
                              >
                                + Upload Image (1 image only)
                              </label>

                              {/* Image Preview (Single Image) */}
                              {variationImages[variation.id]?.previews && variationImages[variation.id].previews.length > 0 && (
                                <div style={{ marginTop: '0.75rem' }}>
                                  <div
                                    style={{
                                      position: 'relative',
                                      width: '150px',
                                      height: '150px',
                                      border: '1px solid #e5e7eb',
                                      borderRadius: '4px',
                                      overflow: 'hidden',
                                      background: '#f9fafb'
                                    }}
                                  >
                                    <img
                                      src={variationImages[variation.id].previews[0]}
                                      alt={`Variation ${idx + 1}`}
                                      style={{
                                        width: '100%',
                                        height: '100%',
                                        objectFit: 'cover'
                                      }}
                                    />
                                    <button
                                      type="button"
                                      onClick={() => removeVariationImage(variation.id, 0)}
                                      style={{
                                        position: 'absolute',
                                        top: '0.25rem',
                                        right: '0.25rem',
                                        background: '#ef4444',
                                        color: 'white',
                                        border: 'none',
                                        borderRadius: '50%',
                                        width: '24px',
                                        height: '24px',
                                        cursor: 'pointer',
                                        fontSize: '0.75rem',
                                        display: 'flex',
                                        alignItems: 'center',
                                        justifyContent: 'center'
                                      }}
                                      title="Remove image"
                                    >
                                      ×
                                    </button>
                                  </div>
                                </div>
                              )}
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* Images Section */}
          <div className="form-section-card">
            <h2 className="form-section-title">Product Images</h2>
            <p className="form-section-subtitle">Manage product images (1-5 images)</p>

            <div className="form-section-content">
              {previewUrls.length > 0 && (
                <div className="images-grid">
                  {previewUrls.map((url, index) => (
                    <div key={imageKeys[index] || `img-${index}`} className="image-card">
                      <img src={url} alt={`Preview ${index + 1}`} className="preview-image" />
                      <button
                        type="button"
                        onClick={() => removeImage(index)}
                        className="image-remove-btn"
                      >
                        ×
                      </button>
                      {index === 0 && <span className="primary-badge">Primary</span>}
                    </div>
                  ))}
                </div>
              )}

              <div className="image-upload-zone">
                <label className="upload-area">
                  <input
                    type="file"
                    multiple
                    accept="image/*"
                    onChange={handleImageChange}
                    className="upload-input-hidden"
                    disabled={formData.images.length + newImages.length >= 5}
                  />
                  <div className="upload-content">
                    <div className="upload-icon">📷</div>
                    <p className="upload-text">
                      {formData.images.length + newImages.length >= 5 
                        ? 'Maximum 5 images reached'
                        : 'Click to add more images'
                      }
                    </p>
                    <p className="upload-hint">PNG, JPG, JPEG (Max 5 images total)</p>
                  </div>
                </label>
              </div>
            </div>
          </div>

          {/* Submit Button */}
          <div className="form-footer">
            <button
              type="button"
              onClick={() => navigate('/Products')}
              className="btn-secondary"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="btn-primary"
              disabled={submitting}
            >
              {submitting ? (
                <>
                  <div className="loading-spinner" style={{ width: '16px', height: '16px', borderWidth: '2px', marginRight: '8px', display: 'inline-block' }}></div>
                  Updating...
                </>
              ) : 'Update Product'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};

export default EditProduct;
