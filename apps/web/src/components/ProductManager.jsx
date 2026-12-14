import React, { useCallback, useEffect, useRef, useState } from 'react';

import './ProductManager.css';

const API_URL = import.meta.env.VITE_API_URL || 'http://localhost:4000';
const MAX_IMAGES = 10;
const MAX_IMAGE_BYTES = 15 * 1024 * 1024;

const ACCEPTED_IMAGE_TYPES = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/heic',
  'image/heif'
]);

async function readResponse(response) {
  const result = await response.json().catch(() => null);

  if (!response.ok) {
    const error = new Error(
      result?.error?.message ||
      (response.status === 401
        ? 'Your session has expired. Please sign in again.'
        : 'Something went wrong. Please try again.')
    );
    error.status = response.status;
    error.code = result?.error?.code;
    throw error;
  }

  return result;
}

function mediaUrl(url) {
  if (!url) return '';
  if (/^https?:\/\//i.test(url)) return url;
  return `${API_URL}${url.startsWith('/') ? '' : '/'}${url}`;
}

function formatPrice(price, currency) {
  if (price === undefined || price === null) return 'Price unavailable';
  return `${currency || ''} ${price}`.trim();
}

function getDefaultVariant(product) {
  return (product.variants || []).find(variant => variant.isDefault) ||
    product.variants?.[0] ||
    null;
}

export default function ProductManager({ selectedBusiness, apiRequest }) {
  const [existingImages, setExistingImages] = useState([]);
  const [products, setProducts] = useState([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [uploadProgress, setUploadProgress] = useState('');
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [showForm, setShowForm] = useState(false);
  const [editingProduct, setEditingProduct] = useState(null);
  const [files, setFiles] = useState([]);
  const [form, setForm] = useState({
    title: '',
    shortDescription: '',
    description: '',
    price: '',
    currency: 'USD',
    quantity: '1',
    allowReselling: false
  });
  const fileInputRef = useRef(null);

  const loadProducts = useCallback(async () => {
    if (!selectedBusiness?.id) {
      setProducts([]);
      setLoading(false);
      return;
    }

    setLoading(true);
    setError('');

    try {
      const response = await apiRequest(
        `/api/v1/businesses/${selectedBusiness.id}/products`
      );
      setProducts(Array.isArray(response?.data) ? response.data : []);
    } catch (err) {
      setError(err.message || 'Unable to load your products.');
    } finally {
      setLoading(false);
    }
  }, [selectedBusiness?.id, apiRequest]);

  useEffect(() => {
    loadProducts();
  }, [loadProducts]);

  function updateForm(field, value) {
    setForm(current => ({ ...current, [field]: value }));
  }

  function chooseImages(event) {
    const selected = Array.from(event.target.files || []);
    const accepted = [];
    let validationMessage = '';

    for (const file of selected) {
     if (existingImages.length + files.length + accepted.length >= MAX_IMAGES) {
        validationMessage = `You can add up to ${MAX_IMAGES} images.`;
        break;
      }

      if (!ACCEPTED_IMAGE_TYPES.has(file.type)) {
        validationMessage = 'Use JPEG, PNG, WebP, HEIC, or HEIF images.';
        continue;
      }

      if (file.size > MAX_IMAGE_BYTES) {
        validationMessage = 'Each image must be 15 MB or smaller.';
        continue;
      }

      accepted.push({
        key: `${file.name}-${file.size}-${file.lastModified}-${Math.random()}`,
        file,
        preview: URL.createObjectURL(file)
      });
    }

    if (accepted.length) {
      setFiles(current => [...current, ...accepted]);
    }

    setError(validationMessage);
    if (fileInputRef.current) fileInputRef.current.value = '';
  }

  function removeImage(key) {
    const selected = files.find(item => item.key === key);
    if (selected?.preview) URL.revokeObjectURL(selected.preview);
    setFiles(current => current.filter(item => item.key !== key));
  }
  function removeExistingImage(imageId) {
  setExistingImages(current =>
    current.filter(image => image.id !== imageId)
  );
}

  function startEditing(product) {
    const variant = getDefaultVariant(product);

    if (!variant) {
      setError('This product has no variant available for editing.');
      return;
    }

    setError('');
    setSuccess('');
    setFiles([]);
setExistingImages(
  (product.images || [])
    .slice()
    .sort((a, b) => a.position - b.position)
);
setEditingProduct(product);
    setShowForm(true);
    setForm({
      title: product.title || '',
      shortDescription: product.shortDescription || '',
      description: product.description || '',
      price: variant.price == null ? '' : Number(variant.price).toFixed(2),
      currency: product.currency || 'USD',
      quantity: String(variant.inventory?.onHand ?? 0),
      allowReselling: Boolean(product.allowReselling)
    });
  }

  function resetForm() {
    files.forEach(item => URL.revokeObjectURL(item.preview));
    setFiles([]);
    setExistingImages([]);
    setForm({
      title: '',
      shortDescription: '',
      description: '',
      price: '',
      currency: 'USD',
      quantity: '1',
      allowReselling: false
    });
    setShowForm(false);
    setEditingProduct(null);
    setUploadProgress('');
  }

  async function uploadImages() {
    const ids = [];
  console.log("creating new product..")
    for (let index = 0; index < files.length; index += 1) {
      const item = files[index];
      setUploadProgress(`Uploading image ${index + 1} of ${files.length}…`);

      const formData = new FormData();
      formData.append('file', item.file, item.file.name);

      const response = await fetch(`${API_URL}/api/v1/media/images`, {
        method: 'POST',
        credentials: 'include',
        body: formData
      });

      const result = await readResponse(response);
      console.log("result",result)
      const assetId = result?.data?.id;

      if (!assetId) {
        throw new Error('The image upload did not return an image ID.');
      }

      ids.push(assetId);
    }

    return ids;
  }

  async function updateProduct(event) {
    event.preventDefault();
    if (!editingProduct) return;

    setError('');
    setSuccess('');

    const title = form.title.trim();
    const price = form.price.trim();
    const quantity = Number(form.quantity);

    if (!title) {
      setError('Enter a product name.');
      return;
    }

    if (!/^\d+(?:\.\d{1,2})?$/.test(price)) {
      setError('Enter a valid price with no more than two decimal places.');
      return;
    }

    if (!/^[A-Za-z]{3}$/.test(form.currency.trim())) {
      setError('Enter a valid three-letter currency code.');
      return;
    }

    if (!/^\d+$/.test(form.quantity) ||
        !Number.isSafeInteger(quantity) || quantity < 0) {
      setError('Enter a whole-number stock quantity of zero or more.');
      return;
    }
  // console.log('STOCK INPUT DEBUG:', {
  //rawValue: form.quantity,
 // numericValue: Number(form.quantity),
 // editingProduct: editingProduct?.title
//});
    setSaving(true);

    try {
     const mediaAssetIds = await uploadImages();

setUploadProgress('Updating product images and details…');
console.log('FINAL PATCH PAYLOAD:', JSON.stringify({
  title,
  shortDescription: form.shortDescription.trim(),
  description: form.description.trim(),
  price,
  currency: form.currency.trim().toUpperCase(),
  quantity,
  allowReselling: form.allowReselling,
  existingImageIds: existingImages.map(image => image.id),
  mediaAssetIds
}, null, 2));

const response = await apiRequest(

  `/api/v1/businesses/${selectedBusiness.id}/products/${editingProduct.id}`,
  {
    method: 'PATCH',
    body: JSON.stringify({
      title,
      shortDescription: form.shortDescription.trim(),
      description: form.description.trim(),
      price,
      currency: form.currency.trim().toUpperCase(),
      quantity,
      allowReselling: form.allowReselling,
      existingImageIds: existingImages.map(image => image.id),
      mediaAssetIds
    })
  }
)
  
      if (!response?.data?.id) {
        throw new Error('The product could not be updated.');
      }

      resetForm();
      setSuccess('Product updated successfully.');
      await loadProducts();
    } catch (err) {
      setError(err.message || 'Unable to update this product.');
    } finally {
      setSaving(false);
      setUploadProgress('');
    }
  }

  
async function createProduct(event) {
  event.preventDefault();
  setError('');
  setSuccess('');

  const title = form.title.trim();
  const price = form.price.trim();
  const quantity = Number(form.quantity);

  if (!title) {
    setError('Enter a product name.');
    return;
  }

  if (!/^\d+(?:\.\d{1,2})?$/.test(price)) {
    setError('Enter a valid price with no more than two decimal places.');
    return;
  }

  if (!/^[A-Za-z]{3}$/.test(form.currency.trim())) {
    setError('Enter a valid three-letter currency code.');
    return;
  }

  if (
    !/^\d+$/.test(form.quantity) ||
    !Number.isSafeInteger(quantity) ||
    quantity < 0
  ) {
    setError('Enter a whole-number stock quantity of zero or more.');
    return;
  }

  setSaving(true);

  try {
    const mediaAssetIds = await uploadImages();

    setUploadProgress('Creating your product…');

    const response = await apiRequest(
      `/api/v1/businesses/${selectedBusiness.id}/products`,
      {
        method: 'POST',
        body: JSON.stringify({
          title,
          shortDescription: form.shortDescription.trim(),
          description: form.description.trim(),
          price,
          currency: form.currency.trim().toUpperCase(),
          quantity,
          allowReselling: form.allowReselling,
          mediaAssetIds
        })
      }
    );

    if (!response?.data?.id) {
      throw new Error('The product could not be saved.');
    }

    resetForm();
    setSuccess('Product created successfully and published to your social feed.');
    await loadProducts();
  } catch (err) {
    setError(err.message || 'Unable to create this product.');
  } finally {
    setSaving(false);
    setUploadProgress('');
  }
}


  if (!selectedBusiness) {
    return (
      <div className="product-manager-empty">
        <h2>Select a business</h2>
        <p>Choose a business to manage its products.</p>
      </div>
    );
  }

  return (
    <section className="product-manager">
      <div className="product-page-heading">
        <div>
          <span className="product-eyebrow">BUSINESS CATALOGUE</span>
          <h2>Products</h2>
          <p>Manage the products, pricing, stock, and reselling available through your business.</p>
        </div>
        <button
          type="button"
          className="product-primary-button"
          onClick={() => {
            setError('');
            setSuccess('');
            if (editingProduct) resetForm();
            else {
              setForm({
                title: '',
                shortDescription: '',
                description: '',
                price: '',
                currency: 'USD',
                quantity: '1',
                allowReselling: false
              });
              setShowForm(value => !value);
            }
          }}
        >
          {showForm ? 'Close form' : 'Add product'}
        </button>
      </div>

      {error && <div className="product-alert product-alert-error" role="alert">{error}</div>}
      {success && <div className="product-alert product-alert-success" role="status">{success}</div>}

      {showForm && (
        <form className="product-panel" onSubmit={editingProduct ? updateProduct : createProduct}>
          <div className="product-panel-heading">
            <div>
              <h3>{editingProduct ? 'Edit product' : 'New product'}</h3>
              <p>{editingProduct ? 'Update this product’s details, pricing, stock, and reselling settings.' : 'Add a product to your business catalogue. You can manage it here after creation.'}</p>
            </div>
          </div>

          <div className="product-form-grid">
            <label className="product-field product-field-full">
              <span>Product name *</span>
              <input
                value={form.title}
                onChange={event => updateForm('title', event.target.value)}
                maxLength={180}
                required
                placeholder="Enter product name"
              />
            </label>

            <label className="product-field product-field-full">
              <span>Short description</span>
              <input
                value={form.shortDescription}
                onChange={event => updateForm('shortDescription', event.target.value)}
                maxLength={500}
                placeholder="A brief summary customers will see"
              />
            </label>

            <label className="product-field product-field-full">
              <span>Full description</span>
              <textarea
                value={form.description}
                onChange={event => updateForm('description', event.target.value)}
                maxLength={20000}
                rows={5}
                placeholder="Describe the product, its features, and what customers should know."
              />
            </label>

            <label className="product-field">
              <span>Price *</span>
              <input
                value={form.price}
                onChange={event => updateForm('price', event.target.value)}
                inputMode="decimal"
                placeholder="0.00"
                required
              />
            </label>

            
<label className="product-field">
  <span>Currency *</span>
  <select
    value={form.currency}
    onChange={event => updateForm('currency', event.target.value)}
    required
  >
    {!['USD', 'ZMW'].includes(form.currency) && (
  <option value={form.currency}>
    {form.currency} — Existing currency
  </option>
)}
    <option value="USD">USD — US Dollar ($)</option>
    <option value="ZMW">ZMW — Zambian Kwacha (K)</option>
  </select>
</label>


            <label className="product-field">
              <span>{editingProduct ? 'Total stock quantity *' : 'Opening stock quantity *'}</span>
              <input
                type="number"
                min="0"
                step="1"
                value={form.quantity}
                onChange={event => updateForm('quantity', event.target.value)
                }
                required
              />
              <small style={{ color: '#888' }}>
  Debug — Input: {JSON.stringify(form.quantity)}
  | Numeric: {Number(form.quantity)}
</small>
            </label>

            <div className="product-field product-field-full">
  <span>Product images</span>

  <label className="product-upload-button">
    <input
      ref={fileInputRef}
      type="file"
      accept="image/jpeg,image/png,image/webp,image/heic,image/heif"
      multiple
      onChange={chooseImages}
      disabled={existingImages.length + files.length >= MAX_IMAGES || saving}
    />
    <span>
      <strong>Add images</strong> · {existingImages.length + files.length}/{MAX_IMAGES}
    </span>
  </label>

  <small>
    JPEG, PNG, WebP, HEIC, or HEIF. Maximum 15 MB per image.
    The first image is the primary product image.
  </small>
</div>

            <label className="product-reselling-option product-field-full">
              <input
                type="checkbox"
                checked={form.allowReselling}
                onChange={event => updateForm('allowReselling', event.target.checked)}
              />
              <span>
                <strong>Allow reselling</strong>
                <small>Allow eligible businesses to create reseller listings for this product.</small>
              </span>
            </label>
          </div>

          {(existingImages.length > 0 || files.length > 0) && (
  <div className="product-image-previews">
    {existingImages.map((item, index) => (
      <div className="product-image-preview" key={item.id}>
        <img src={mediaUrl(item.url)} alt={item.altText || `Product image ${index + 1}`} />
        {index === 0 && <span className="product-image-primary">Primary</span>}
        <button
          type="button"
          onClick={() => removeExistingImage(item.id)}
          disabled={saving}
          aria-label="Remove existing product image"
        >
          ×
        </button>
      </div>
    ))}

    {files.map(item => (
      <div className="product-image-preview" key={item.key}>
        <img src={item.preview} alt={item.file.name} />
        <button
          type="button"
          onClick={() => removeImage(item.key)}
          disabled={saving}
          aria-label={`Remove ${item.file.name}`}
        >
          ×
        </button>
      </div>
    ))}
  </div>
)}

          <div className="product-form-footer">
            <p>{uploadProgress || (editingProduct ? 'Existing product images will be preserved.' : 'New products are added to your catalogue as active products.')}</p>
            <button type="submit" disabled={saving}>
              {saving ? 'Saving…' : editingProduct ? 'Save changes' : 'Create product'}
            </button>
          </div>
        </form>
      )}

      <div className="product-catalogue-heading">
        <div>
          <h3>Your catalogue</h3>
          <p>{products.length} {products.length === 1 ? 'product' : 'products'}</p>
        </div>
        <button type="button" className="product-refresh-button" onClick={loadProducts} disabled={loading}>
          {loading ? 'Refreshing…' : 'Refresh'}
        </button>
      </div>

      {loading ? (
        <div className="product-panel product-loading">Loading your products…</div>
      ) : products.length === 0 ? (
        <div className="product-panel product-no-products">
          <h3>Your catalogue is ready</h3>
          <p>You haven't added any products yet. Create your first product to start building your store.</p>
          <button type="button" className="product-primary-button" onClick={() => setShowForm(true)}>
            Add your first product
          </button>
        </div>
      ) : (
        <div className="product-list">
          {products.map(product => {
            const variant = getDefaultVariant(product);
            const inventory = variant?.inventory || {};
            const image = product.images?.[0];

            return (
              <article className="product-card" key={product.id}>
                <div className="product-card-image">
                  {image?.url
                    ? <img src={mediaUrl(image.url)} alt={image.altText || product.title} />
                    : <span>No image</span>}
                </div>

                <div className="product-card-content">
                  <div className="product-card-title-row">
                    <div>
                      <h3>{product.title}</h3>
                      <p>{product.shortDescription || product.slug || 'No short description'}</p>
                    </div>
                    <span className={`product-status product-status-${String(product.status || 'draft').toLowerCase()}`}>
                      {product.status || 'DRAFT'}
                    </span>
                  </div>

                  <div className="product-card-meta">
                    <span><strong>{formatPrice(variant?.price, product.currency)}</strong></span>
                    <span>Available: <strong>{inventory.available ?? 0}</strong></span>
                    <span>On hand: {inventory.onHand ?? 0}</span>
                    <span>Reserved: {inventory.reserved ?? 0}</span>
                  </div>

                  <div className="product-card-footer">
                    <span>{product._count?.orderItems ?? 0} order items</span>
                    <span>{product._count?.resellerListings ?? 0} reseller listings</span>
                    <span className={product.allowReselling ? 'product-reselling-enabled' : 'product-reselling-disabled'}>
                      {product.allowReselling ? 'Reselling enabled' : 'Reselling disabled'}
                    </span>
                    <button
                      type="button"
                      className="product-refresh-button"
                      onClick={() => startEditing(product)}
                    >
                      Edit product
                    </button>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </section>
  );
}
