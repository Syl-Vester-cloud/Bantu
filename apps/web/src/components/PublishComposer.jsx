import React, { useEffect, useRef, useState } from 'react';
import './PublishComposer.css';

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
    throw error;
  }

  return result;
}

function formatPrice(price, currency) {
  if (price === undefined || price === null) return '';

  return `${currency || ''} ${price}`.trim();
}

export default function PublishComposer({
  initialType = 'POST',
  postToEdit = null,
  onClose,
  onPublished
}) {
  const isEditing = Boolean(postToEdit);
  const [editLoading, setEditLoading] = useState(Boolean(postToEdit));
  const [existingMedia, setExistingMedia] = useState([]);
  const [editingPost, setEditingPost] = useState(null);
  const [type, setType] = useState(
    initialType === 'STORY' ? 'STORY' : 'POST'
  );
  const [body, setBody] = useState('');
  const [audience, setAudience] = useState('CONNECTIONS');
  const [files, setFiles] = useState([]);
  const [uploadedIds, setUploadedIds] = useState({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [progress, setProgress] = useState('');

  const [catalog, setCatalog] = useState({
    myProducts: [],
    myResellerListings: []
  });
  const [catalogLoading, setCatalogLoading] = useState(true);
  const [catalogError, setCatalogError] = useState('');
  const [showProductPicker, setShowProductPicker] = useState(false);
  const [productTab, setProductTab] = useState('PRODUCTS');
  const [selectedProduct, setSelectedProduct] = useState(null);
  const [contentMode, setContentMode] = useState('NORMAL');
  const [businesses, setBusinesses] = useState([]);
  const [businessesLoading, setBusinessesLoading] = useState(true);
  const [businessesError, setBusinessesError] = useState('');
  const [businessId, setBusinessId] = useState('');
  const [creatingProduct, setCreatingProduct] = useState(false);
  const [productTitle, setProductTitle] = useState('');
  const [productPrice, setProductPrice] = useState('');
  const [productCurrency, setProductCurrency] = useState('USD');
  const [productQuantity, setProductQuantity] = useState('1');
  const [allowSocialSharing, setAllowSocialSharing] = useState(false);
  const [allowResharingToSell, setAllowResharingToSell] = useState(false);

  const inputRef = useRef(null);
  const previewUrls = useRef(new Set());
  const busyRef = useRef(busy);
  const onCloseRef = useRef(onClose);

  busyRef.current = busy;
  onCloseRef.current = onClose;

  useEffect(() => {
    let active = true;

    async function loadCatalog() {
      try {
        const response = await fetch(`${API_URL}/api/v1/posts/catalog`, {
          credentials: 'include'
        });

        const result = await readResponse(response);

        if (!active) return;

        setCatalog({
          myProducts: result?.data?.myProducts || [],
          myResellerListings: result?.data?.myResellerListings || []
        });
      } catch (err) {
        if (active) {
          setCatalogError(err.message || 'Unable to load your products.');
        }
      } finally {
        if (active) setCatalogLoading(false);
      }
    }

    loadCatalog();

    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    let active = true;

    async function loadBusinesses() {
      try {
        const response = await fetch(`${API_URL}/api/v1/businesses/mine`, {
          credentials: 'include'
        });
        const result = await readResponse(response);
        if (!active) return;
        const activeBusinesses = (result?.data?.businesses || result?.data || [])
          .filter((business) => business.status === 'ACTIVE');
        setBusinesses(activeBusinesses);
        setBusinessId((current) =>
          activeBusinesses.some((business) => business.id === current)
            ? current
            : (activeBusinesses[0]?.id || '')
        );
      } catch (err) {
        if (active) setBusinessesError(err.message || 'Unable to load your businesses.');
      } finally {
        if (active) setBusinessesLoading(false);
      }
    }

    loadBusinesses();
    return () => { active = false; };
  }, []);

  useEffect(() => {
    if (!postToEdit?.id) {
      setEditLoading(false);
      return;
    }

    let active = true;

    async function loadPostForEditing() {
      try {
        const response = await fetch(
          `${API_URL}/api/v1/posts/${encodeURIComponent(postToEdit.id)}/edit`,
          { credentials: 'include' }
        );
        const result = await readResponse(response);
        if (!active) return;

        const post = result?.data;
        if (!post) throw new Error('The post could not be loaded.');

        setEditingPost(post);
        setType(post.type === 'STORY' ? 'STORY' : 'POST');
        setBody(post.body || '');
        setAudience(post.audience || 'CONNECTIONS');
        setAllowSocialSharing(Boolean(post.allowSocialSharing));
        setAllowResharingToSell(Boolean(post.allowResharingToSell));
        setExistingMedia(Array.isArray(post.media) ? post.media : []);
        // Product attachments are preserved by the API and cannot be
        // changed from the post editor.
        setContentMode('NORMAL');
      } catch (err) {
        if (active) {
          setError(err.message || 'Unable to load this post for editing.');
        }
      } finally {
        if (active) setEditLoading(false);
      }
    }

    loadPostForEditing();

    return () => {
      active = false;
    };
  }, [postToEdit?.id]);

  useEffect(() => {
    function onKeyDown(event) {
      if (event.key === 'Escape' && !busyRef.current) {
        onCloseRef.current?.();
      }
    }

    document.addEventListener('keydown', onKeyDown);
    document.body.style.overflow = 'hidden';

    return () => {
      document.removeEventListener('keydown', onKeyDown);
      document.body.style.overflow = '';

      previewUrls.current.forEach((url) => URL.revokeObjectURL(url));
      previewUrls.current.clear();
    };
  }, []);

  function addFiles(fileList) {
    setError('');

    const incoming = Array.from(fileList || []);
    const available = MAX_IMAGES - files.length;

    if (incoming.length > available) {
      setError(
        `You can add up to ${MAX_IMAGES} images to one ${
          type === 'STORY' ? 'story' : 'post'
        }.`
      );
    }

    const accepted = [];

    for (const file of incoming.slice(0, Math.max(0, available))) {
      if (!ACCEPTED_IMAGE_TYPES.has(file.type)) {
        setError(`${file.name}: use a JPEG, PNG, WebP, HEIC or HEIF image.`);
        continue;
      }

      if (file.size <= 0 || file.size > MAX_IMAGE_BYTES) {
        setError(`${file.name}: each image must be smaller than 15 MB.`);
        continue;
      }

      const preview = URL.createObjectURL(file);
      previewUrls.current.add(preview);

      accepted.push({
        key: `${Date.now()}-${Math.random().toString(36).slice(2)}`,
        file,
        preview
      });
    }

    if (accepted.length) {
      setFiles((current) => [...current, ...accepted]);
    }

    if (inputRef.current) inputRef.current.value = '';
  }

  function removeFile(key) {
    const selected = files.find((item) => item.key === key);

    if (selected?.preview) {
      URL.revokeObjectURL(selected.preview);
      previewUrls.current.delete(selected.preview);
    }

    setFiles((current) => current.filter((item) => item.key !== key));

    setUploadedIds((current) => {
      const next = { ...current };
      delete next[key];
      return next;
    });
  }

  async function uploadPendingImages() {
    const ids = [];
    const alreadyUploaded = { ...uploadedIds };
    let completed = Object.keys(alreadyUploaded).length;

    for (const item of files) {
      if (alreadyUploaded[item.key]) {
        ids.push(alreadyUploaded[item.key]);
        continue;
      }

      setProgress(`Uploading image ${completed + 1} of ${files.length}…`);

      const formData = new FormData();
      formData.append('file', item.file, item.file.name);

      const response = await fetch(`${API_URL}/api/v1/media/images`, {
        method: 'POST',
        credentials: 'include',
        body: formData
      });

      const result = await readResponse(response);
      const assetId = result?.data?.id;

      if (!assetId) {
        throw new Error(
          'The image upload completed without returning an image ID.'
        );
      }

      alreadyUploaded[item.key] = assetId;
      ids.push(assetId);
      completed += 1;

      setUploadedIds({ ...alreadyUploaded });
    }

    return ids;
  }

  function chooseMyProduct(product) {
    setCreatingProduct(false);
    const available = (product.variants || []).some(
      (variant) => variant.available
    );

    if (!available) return;

    setSelectedProduct({
      kind: 'PRODUCT',
      productId: product.id,
      resellerListingId: null,
      title: product.title,
      image: product.image,
      businessName: product.business?.name || '',
      currency: product.currency,
      variants: product.variants || []
    });

    setShowProductPicker(false);
    setError('');
  }

  function chooseResellerListing(listing) {
    setCreatingProduct(false);
    if (!listing.variant?.available) return;

    setSelectedProduct({
      kind: 'RESELLER',
      productId: listing.productId,
      resellerListingId: listing.id,
      title: listing.product?.title || 'Product',
      image: listing.product?.image,
      businessName: listing.product?.business?.name || '',
      variantTitle: listing.variant?.title || '',
      retailPrice: listing.retailPrice,
      currency: listing.currency,
      available: listing.variant?.available
    });

    setShowProductPicker(false);
    setError('');
  }

  function clearSelectedProduct() {
    setSelectedProduct(null);
  }

  async function publish(event) {
    event.preventDefault();
    setError('');

    if (isEditing) {
      const hasExistingProduct = Boolean(
        editingPost?.product || editingPost?.resellerListing
      );

      if (
        !body.trim() &&
        files.length === 0 &&
        existingMedia.length === 0 &&
        !hasExistingProduct
      ) {
        setError('Add text or a photo before saving these changes.');
        return;
      }

      if (body.length > 5000) {
        setError('Your text must be 5,000 characters or fewer.');
        return;
      }
    } else {
      if (!body.trim() && files.length === 0 && !selectedProduct && !creatingProduct) {
        setError('Write something, add a photo, or attach a product before publishing.');
        return;
      }

      if (contentMode === 'PRODUCT' && businesses.length === 0) {
        setError('An approved, active business is required to publish product content.');
        return;
      }

      if (contentMode === 'PRODUCT' && !creatingProduct && !selectedProduct) {
        setError('Create a new catalogue product or select an existing product before publishing.');
        return;
      }

      if (creatingProduct) {
        if (!businessId) {
          setError('Choose an active business before creating a product.');
          return;
        }
        if (!productTitle.trim()) {
          setError('Enter a product name.');
          return;
        }
        if (productTitle.trim().length > 180) {
          setError('Product name must be 180 characters or fewer.');
          return;
        }
        if (body.trim().length > 500) {
          setError('Product description must be 500 characters or fewer.');
          return;
        }
        if (productPrice === '' || !Number.isFinite(Number(productPrice)) || Number(productPrice) < 0) {
          setError('Enter a valid product price.');
          return;
        }
        if (!/^\d+$/.test(productQuantity) || !Number.isSafeInteger(Number(productQuantity))) {
          setError('Stock quantity must be a whole number of zero or more.');
          return;
        }
      } else if (body.length > 5000) {
        setError('Your text must be 5,000 characters or fewer.');
        return;
      }
    }

    setBusy(true);

    try {
      const mediaAssetIds = files.length
        ? await uploadPendingImages()
        : [];

      if (isEditing) {
        setProgress('Saving changes…');

        const payload = {
          body: body.trim(),
          audience,
          allowSocialSharing,
          allowResharingToSell
        };

        // Omit mediaAssetIds when no new images were uploaded.
        // The API then preserves the post's existing media.
        if (files.length) {
          payload.mediaAssetIds = mediaAssetIds;
        }

        const response = await fetch(
          `${API_URL}/api/v1/posts/${encodeURIComponent(postToEdit.id)}`,
          {
            method: 'PATCH',
            credentials: 'include',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload)
          }
        );

        await readResponse(response);
      } else {
        setProgress('Publishing…');

        const endpoint = creatingProduct
          ? `${API_URL}/api/v1/posts/composer/product`
          : `${API_URL}/api/v1/posts`;

        const payload = creatingProduct
          ? {
              type,
              body: body.trim(),
              audience,
              mediaAssetIds,
              businessId,
              title: productTitle.trim(),
              price: productPrice,
              currency: productCurrency,
              quantity: Number(productQuantity),
              allowSocialSharing,
              allowResharingToSell
            }
          : {
              type,
              body: body.trim(),
              audience,
              mediaAssetIds,
              productId: selectedProduct?.productId || null,
              resellerListingId: selectedProduct?.resellerListingId || null,
              allowSocialSharing,
              allowResharingToSell
            };

        const response = await fetch(endpoint, {
          method: 'POST',
          credentials: 'include',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload)
        });

        await readResponse(response);
      }

      onPublished?.(type);
      onClose();
    } catch (err) {
      setError(err.message || (isEditing
        ? 'Unable to save your changes. Please try again.'
        : 'Unable to publish. Please try again.'));
    } finally {
      setBusy(false);
      setProgress('');
    }
  }

  const hasContent = Boolean(
    isEditing || body.trim() || files.length > 0 || selectedProduct || creatingProduct
  );

  return (
    <div
      className="bb-composer-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !busy) onClose();
      }}
    >
      <section
        className="bb-composer"
        role="dialog"
        aria-modal="true"
        aria-labelledby="bb-composer-title"
      >
        <header className="bb-composer-header">
          <div>
            <span className="bb-composer-eyebrow">BEBANTU COMMUNITY</span>
            <h2 id="bb-composer-title">{isEditing ? `Edit ${type === 'STORY' ? 'story' : 'post'}` : 'Create something'}</h2>
          </div>

          <button
            className="bb-composer-close"
            type="button"
            onClick={onClose}
            disabled={busy}
            aria-label="Close composer"
          >
            ×
          </button>
        </header>

        {!isEditing && <div
          className="bb-composer-tabs"
          role="tablist"
          aria-label="What would you like to publish?"
        >
          <button
            type="button"
            role="tab"
            aria-selected={type === 'POST'}
            className={type === 'POST' ? 'active' : ''}
            disabled={busy}
            onClick={() => setType('POST')}
          >
            <span aria-hidden="true">▤</span> Post
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={type === 'STORY'}
            className={type === 'STORY' ? 'active' : ''}
            disabled={busy}
            onClick={() => setType('STORY')}
          >
            <span aria-hidden="true">◉</span> Story <small>24 hours</small>
          </button>
        </div>}

        {!isEditing && <div className="bb-composer-mode-tabs" role="tablist" aria-label="Content type">
          <button
            type="button"
            role="tab"
            aria-selected={contentMode === 'NORMAL'}
            className={contentMode === 'NORMAL' ? 'active' : ''}
            disabled={busy}
            onClick={() => {
              setContentMode('NORMAL');
              setCreatingProduct(false);
              setSelectedProduct(null);
              setAllowResharingToSell(false);
              setError('');
            }}
          >
            Regular content
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={contentMode === 'PRODUCT'}
            className={contentMode === 'PRODUCT' ? 'active' : ''}
            disabled={busy}
            onClick={() => {
              setContentMode('PRODUCT');
              setError('');
            }}
          >
            Product content
          </button>
        </div>}

        <form onSubmit={publish}>
          <label className="bb-composer-label" htmlFor="bb-composer-body">
            {creatingProduct ? 'Product description and caption' : "What's happening?"}
          </label>

          <textarea
            id="bb-composer-body"
            value={body}
            onChange={(event) => setBody(event.target.value)}
            placeholder={
              creatingProduct
                ? 'Describe your product. This will also appear as the social caption…'
                : type === 'STORY'
                  ? 'Share a moment with your community…'
                  : 'Write something worth sharing…'
            }
            maxLength={creatingProduct ? 500 : 5000}
            rows={5}
            disabled={busy}
          />

          <div className="bb-composer-count">
            {body.length.toLocaleString()} / {creatingProduct ? '500' : '5,000'}
          </div>

          {/* Product publishing and catalogue attachment */}
          {contentMode === 'PRODUCT' && (
          <div className="bb-composer-product-section">
            <div className="bb-composer-product-heading">
              <div>
                <strong>Product content</strong>
                <span>
                  Publish a catalogue product or share an existing listing.
                </span>
              </div>

              {!selectedProduct && !creatingProduct && (
                <button
                  type="button"
                  className="bb-composer-add-product"
                  onClick={() => {
                    setShowProductPicker((current) => !current);
                    setError('');
                  }}
                  disabled={busy}
                >
                  {showProductPicker ? 'Close' : 'Select existing'}
                </button>
              )}
              {!selectedProduct && (
                <button
                  type="button"
                  className="bb-composer-add-product"
                  onClick={() => {
                    setCreatingProduct(true);
                    setShowProductPicker(false);
                    setSelectedProduct(null);
                    setError('');
                  }}
                  disabled={busy || businessesLoading || businesses.length === 0}
                >
                  + Create new
                </button>
              )}
            </div>

            {businessesLoading && (
              <p className="bb-composer-catalog-message">Loading your businesses…</p>
            )}
            {!businessesLoading && businessesError && (
              <p className="bb-composer-catalog-error" role="alert">{businessesError}</p>
            )}
            {!businessesLoading && !businessesError && businesses.length === 0 && (
              <p className="bb-composer-catalog-message">
                Product posts and stories require an approved, active business. You can still publish regular posts and stories.
              </p>
            )}

            {creatingProduct && (
              <div className="bb-composer-new-product">
                <label>
                  Business
                  <select value={businessId} onChange={(event) => setBusinessId(event.target.value)} disabled={busy}>
                    {businesses.map((business) => (
                      <option key={business.id} value={business.id}>{business.name}</option>
                    ))}
                  </select>
                </label>
                <label>
                  Product name
                  <input value={productTitle} onChange={(event) => setProductTitle(event.target.value)} maxLength={180} placeholder="Enter product name" disabled={busy} />
                </label>
                <div className="bb-composer-product-fields">
                  <label>
                    Price
                    <input type="number" min="0" step="0.01" value={productPrice} onChange={(event) => setProductPrice(event.target.value)} placeholder="0.00" disabled={busy} />
                  </label>
                  <label>
                    Currency
                    <select value={productCurrency} onChange={(event) => setProductCurrency(event.target.value)} disabled={busy}>
                      <option value="USD">USD</option>
                      <option value="ZMW">ZMW</option>
                    </select>
                  </label>
                  <label>
                    Stock quantity
                    <input type="number" min="0" step="1" value={productQuantity} onChange={(event) => setProductQuantity(event.target.value)} disabled={busy} />
                  </label>
                </div>
                <p className="bb-composer-privacy-note">
                  The product is added to this business's catalogue. Stock defaults to 1 and can be changed later in Business Center.
                </p>
                <button type="button" className="bb-composer-cancel bb-composer-product-cancel" onClick={() => setCreatingProduct(false)} disabled={busy}>
                  Cancel new product
                </button>
              </div>
            )}

            {selectedProduct && (
              <div className="bb-composer-selected-product">
                {selectedProduct.image?.url ? (
                  <img
                    src={selectedProduct.image.url}
                    alt={selectedProduct.image.altText || selectedProduct.title}
                  />
                ) : (
                  <div className="bb-composer-product-placeholder">▧</div>
                )}

                <div className="bb-composer-selected-product-info">
                  <strong>{selectedProduct.title}</strong>

                  {selectedProduct.businessName && (
                    <span>{selectedProduct.businessName}</span>
                  )}

                  {selectedProduct.kind === 'RESELLER' ? (
                    <>
                      <span>{selectedProduct.variantTitle}</span>
                      <strong>
                        {formatPrice(
                          selectedProduct.retailPrice,
                          selectedProduct.currency
                        )}
                      </strong>
                      <small>Reseller listing</small>
                    </>
                  ) : (
                    <>
                      <small>My product</small>
                      {(selectedProduct.variants || []).map((variant) => (
                        <span key={variant.id}>
                          {variant.title}: {formatPrice(
                            variant.price,
                            selectedProduct.currency
                          )}{' '}
                          · {variant.available ? 'In stock' : 'Unavailable'}
                        </span>
                      ))}
                    </>
                  )}
                </div>

                <button
                  type="button"
                  className="bb-composer-remove-product"
                  onClick={clearSelectedProduct}
                  disabled={busy}
                  aria-label="Remove selected product"
                >
                  ×
                </button>
              </div>
            )}

            {showProductPicker && !selectedProduct && !creatingProduct && (
              <div className="bb-composer-product-picker">
                <div
                  className="bb-composer-product-tabs"
                  role="tablist"
                  aria-label="Choose product source"
                >
                  <button
                    type="button"
                    role="tab"
                    aria-selected={productTab === 'PRODUCTS'}
                    className={productTab === 'PRODUCTS' ? 'active' : ''}
                    onClick={() => setProductTab('PRODUCTS')}
                    disabled={busy}
                  >
                    My Products ({catalog.myProducts.length})
                  </button>

                  <button
                    type="button"
                    role="tab"
                    aria-selected={productTab === 'RESELLER'}
                    className={productTab === 'RESELLER' ? 'active' : ''}
                    onClick={() => setProductTab('RESELLER')}
                    disabled={busy}
                  >
                    My Reseller Listings ({catalog.myResellerListings.length})
                  </button>
                </div>

                {catalogLoading && (
                  <p className="bb-composer-catalog-message">
                    Loading your products…
                  </p>
                )}

                {!catalogLoading && catalogError && (
                  <p className="bb-composer-catalog-error">
                    {catalogError}
                  </p>
                )}

                {!catalogLoading && !catalogError && productTab === 'PRODUCTS' && (
                  <div className="bb-composer-product-list">
                    {catalog.myProducts.length === 0 ? (
                      <p className="bb-composer-catalog-message">
                        You don't have any active products in your businesses yet.
                      </p>
                    ) : (
                      catalog.myProducts.map((product) => {
                        const available = (product.variants || []).some(
                          (variant) => variant.available
                        );

                        return (
                          <button
                            type="button"
                            className="bb-composer-product-option"
                            key={product.id}
                            disabled={busy || !available}
                            onClick={() => chooseMyProduct(product)}
                          >
                            {product.image?.url ? (
                              <img
                                src={product.image.url}
                                alt={product.image.altText || product.title}
                              />
                            ) : (
                              <div className="bb-composer-product-placeholder">
                                ▧
                              </div>
                            )}

                            <span className="bb-composer-product-option-info">
                              <strong>{product.title}</strong>
                              <small>{product.business?.name || 'My business'}</small>

                              {(product.variants || []).map((variant) => (
                                <small key={variant.id}>
                                  {variant.title} ·{' '}
                                  {formatPrice(variant.price, product.currency)}
                                  {' · '}
                                  {variant.available ? 'In stock' : 'Unavailable'}
                                </small>
                              ))}
                            </span>

                            <span className="bb-composer-product-option-action">
                              {available ? 'Select' : 'Out of stock'}
                            </span>
                          </button>
                        );
                      })
                    )}
                  </div>
                )}

                {!catalogLoading && !catalogError && productTab === 'RESELLER' && (
                  <div className="bb-composer-product-list">
                    {catalog.myResellerListings.length === 0 ? (
                      <p className="bb-composer-catalog-message">
                        You don't have any active reseller listings yet.
                      </p>
                    ) : (
                      catalog.myResellerListings.map((listing) => (
                        <button
                          type="button"
                          className="bb-composer-product-option"
                          key={listing.id}
                          disabled={busy || !listing.variant?.available}
                          onClick={() => chooseResellerListing(listing)}
                        >
                          {listing.product?.image?.url ? (
                            <img
                              src={listing.product.image.url}
                              alt={
                                listing.product.image.altText ||
                                listing.product.title
                              }
                            />
                          ) : (
                            <div className="bb-composer-product-placeholder">
                              ▧
                            </div>
                          )}

                          <span className="bb-composer-product-option-info">
                            <strong>{listing.product?.title}</strong>
                            <small>
                              Source: {listing.product?.business?.name || 'Original seller'}
                            </small>
                            <small>{listing.variant?.title}</small>
                            <small>
                              Your price:{' '}
                              {formatPrice(
                                listing.retailPrice,
                                listing.currency
                              )}
                            </small>
                          </span>

                          <span className="bb-composer-product-option-action">
                            {listing.variant?.available
                              ? 'Select'
                              : 'Out of stock'}
                          </span>
                        </button>
                      ))
                    )}
                  </div>
                )}

                <p className="bb-composer-catalog-note">
                  Product sharing does not reserve or reduce inventory.
                  Availability is checked again when an order is placed.
                </p>
              </div>
            )}
          </div>
          )}

          {/* Photos */}
          <div className="bb-composer-photo-row">
            <div>
              <strong>Photos</strong>
              <span>
                JPEG, PNG, WebP, HEIC or HEIF · up to 15 MB each
              </span>
            </div>

            <button
              type="button"
              className="bb-composer-add-photo"
              onClick={() => inputRef.current?.click()}
              disabled={busy || files.length >= MAX_IMAGES}
            >
              + Add photos
            </button>

            <input
              ref={inputRef}
              type="file"
              accept="image/jpeg,image/png,image/webp,image/heic,image/heif"
              multiple
              hidden
              onChange={(event) => addFiles(event.target.files)}
            />
          </div>

          {files.length > 0 && (
            <div className="bb-composer-previews">
              {files.map((item) => (
                <div className="bb-composer-preview" key={item.key}>
                  <img src={item.preview} alt={item.file.name} />

                  <button
                    type="button"
                    onClick={() => removeFile(item.key)}
                    disabled={busy}
                    aria-label={`Remove ${item.file.name}`}
                  >
                    ×
                  </button>

                  {uploadedIds[item.key] && <span>Uploaded</span>}
                </div>
              ))}
            </div>
          )}

          <div className="bb-composer-sharing">
            <strong>Sharing permissions</strong>
            <label>
              <input
                type="checkbox"
                checked={allowSocialSharing}
                onChange={(event) => setAllowSocialSharing(event.target.checked)}
                disabled={busy}
              />
              Allow others to share this {type === 'STORY' ? 'story' : 'post'} socially
            </label>
            {(contentMode === 'PRODUCT' || (isEditing && (editingPost?.product || editingPost?.resellerListing))) && (
              <label>
                <input
                  type="checkbox"
                  checked={allowResharingToSell}
                  onChange={(event) => setAllowResharingToSell(event.target.checked)}
                  disabled={busy}
                />
                Allow others to reshare this product to sell
              </label>
            )}
            <p>Both permissions are off by default. Product resale also depends on the product's resale settings.</p>
          </div>

          <div className="bb-composer-audience">
            <label htmlFor="bb-composer-audience">
              Who can see this {type === 'STORY' ? 'story' : 'post'}?
            </label>

            <select
              id="bb-composer-audience"
              value={audience}
              onChange={(event) => setAudience(event.target.value)}
              disabled={busy}
            >
              <option value="PUBLIC">Public — everyone</option>
              <option value="CONNECTIONS">Connections</option>
              <option value="ONLY_ME">Only me</option>
            </select>
          </div>

          <p className="bb-composer-privacy-note">
            {type === 'STORY'
              ? 'Your story automatically expires after 24 hours. '
              : ''}
            You can change the audience before publishing.
          </p>

          {error && (
            <p className="bb-composer-error" role="alert">
              {error}
            </p>
          )}

          {progress && (
            <p className="bb-composer-progress" role="status">
              {progress}
            </p>
          )}

          <footer className="bb-composer-footer">
            <button
              type="button"
              className="bb-composer-cancel"
              onClick={onClose}
              disabled={busy}
            >
              Cancel
            </button>

            <button
              type="submit"
              className="bb-composer-publish"
              disabled={busy || editLoading || (!isEditing && (!hasContent || (contentMode === 'PRODUCT' && (!businesses.length || (!creatingProduct && !selectedProduct)))))}
            >
              {busy
                ? (isEditing ? 'Saving…' : 'Publishing…')
                : isEditing
                  ? 'Save changes'
                  : type === 'STORY'
                    ? 'Share story'
                    : 'Publish post'}
            </button>
          </footer>
        </form>
      </section>
    </div>
  );
}