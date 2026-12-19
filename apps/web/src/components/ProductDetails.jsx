
import React, { useEffect, useState } from 'react';
import './ProductDetails.css';

function formatPrice(price, currency) {
  const amount = Number(price);

  if (!Number.isFinite(amount)) return `${price} ${currency || ''}`;

  try {
    return new Intl.NumberFormat(undefined, {
      style: 'currency',
      currency: currency || 'USD'
    }).format(amount);
  } catch {
    return `${currency || ''} ${amount.toFixed(2)}`;
  }
}

export default function ProductDetails({
  productId,
  apiRequest,
  navigate,
  currentUser
}) {
  const resellerListingId = new URLSearchParams(window.location.search).get('resellerListingId') || '';
  const [product, setProduct] = useState(null);
  const [selectedVariantId, setSelectedVariantId] = useState('');
  const [selectedImageIndex, setSelectedImageIndex] = useState(0);
  const [quantity, setQuantity] = useState(1);
  const [loading, setLoading] = useState(true);
  const [actionLoading, setActionLoading] = useState('');
  const [notice, setNotice] = useState(null);
  const [error, setError] = useState('');
  const [resellOpen, setResellOpen] = useState(false);
  const [businesses, setBusinesses] = useState([]);
  const [resellBusinessId, setResellBusinessId] = useState('');
  const [resellPrice, setResellPrice] = useState('');
  const [resellDescription, setResellDescription] = useState('');
  const [resellLoading, setResellLoading] = useState(false);

  useEffect(() => {
    let cancelled = false;

    setLoading(true);
    setError('');
    setProduct(null);
    setSelectedVariantId('');
    setSelectedImageIndex(0);
    setQuantity(1);
    setNotice(null);

    apiRequest(`/api/v1/products/${encodeURIComponent(productId)}${resellerListingId ? `?resellerListingId=${encodeURIComponent(resellerListingId)}` : ''}`)
      .then((result) => {
        if (cancelled) return;

        const item = result?.data;

        if (!item) {
          throw new Error('This product could not be found.');
        }

        setProduct(item);

        const defaultVariant =
          (item.resellerListing?.variantId
            ? item.variants?.find((variant) => variant.id === item.resellerListing.variantId)
            : null) ||
          item.variants?.find((variant) => variant.isDefault) ||
          item.variants?.[0];

        setSelectedVariantId(defaultVariant?.id || '');
      })
      .catch((err) => {
        if (!cancelled) {
          setError(err.message || 'Unable to load this product.');
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [productId, resellerListingId, apiRequest]);

  if (loading) {
    return (
      <div className="bb-product-state">
        <div className="bb-product-loader" />
        <p>Loading product…</p>
      </div>
    );
  }

  if (error || !product) {
    return (
      <div className="bb-product-state">
        <h2>Product unavailable</h2>
        <p>{error || 'This product may no longer be available.'}</p>
        <button type="button" onClick={() => navigate('/')}>
          Return to community
        </button>
      </div>
    );
  }

  const selectedVariant =
    product.variants?.find((variant) => variant.id === selectedVariantId) ||
    product.variants?.[0];

  const variantImages = selectedVariant?.images || [];
  const productImages = product.images || [];

  const images = variantImages.length
    ? [
        ...variantImages,
        ...productImages.filter(
          (image) =>
            !variantImages.some(
              (variantImage) => variantImage.id === image.id
            )
        )
      ]
    : productImages;

  const selectedImage = images[selectedImageIndex] || images[0];
  const available = selectedVariant?.available ?? false;
  const sellingBusiness = product.resellerListing?.business || product.business;
  const displayedPrice = product.resellerListing?.variantId === selectedVariant?.id
    ? product.resellerListing.retailPrice : selectedVariant?.price;
  const maximumQuantity = selectedVariant?.availableQuantity == null
    ? 99
    : Math.min(99, selectedVariant.availableQuantity);

  function imageUrl(url) {
    if (!url) return '';
    return url.startsWith('http')
      ? url
      : `${import.meta.env.VITE_API_URL || 'http://localhost:4000'}${url}`;
  }

  async function purchaseAction(action) {
    if (!currentUser) {
      setNotice({
        type: 'error',
        message: 'Please sign in to add items to your cart.'
      });
      navigate('/login');
      return;
    }

    if (!selectedVariant || !available) {
      setNotice({
        type: 'error',
        message: 'This product option is currently unavailable.'
      });
      return;
    }

    setActionLoading(action);
    setNotice(null);

    try {
      await apiRequest('/api/v1/cart/items', {
        method: 'POST',
        body: JSON.stringify({
          productId: product.id,
          variantId: selectedVariant.id,
          quantity,
          ...(product.resellerListing?.id ? { resellerListingId: product.resellerListing.id } : {})
        })
      });

      if (action === 'buy') {
        navigate('/cart');
        return;
      }

      setNotice({
        type: 'success',
        message: `${product.title} added to your cart.`
      });
    } catch (err) {
      setNotice({
        type: 'error',
        message: err.message || 'Unable to add this product to your cart.'
      });
    } finally {
      setActionLoading('');
    }
  }

  async function openResell() {
    if (!currentUser) {
      navigate('/login');
      return;
    }
    setNotice(null);
    setResellLoading(true);
    try {
      const result = await apiRequest('/api/v1/businesses/mine');
      const activeBusinesses = (result?.data || []).filter((business) => business.status === 'ACTIVE');
      setBusinesses(activeBusinesses);
      setResellBusinessId(activeBusinesses[0]?.id || '');
      setResellPrice(selectedVariant?.price || '');
      setResellDescription('');
      setResellOpen(true);
    } catch (err) {
      setNotice({ type: 'error', message: err.message || 'Unable to load your businesses.' });
    } finally {
      setResellLoading(false);
    }
  }

  async function submitResell(event) {
    event.preventDefault();
    if (!selectedVariant || !resellBusinessId) return;
    setResellLoading(true);
    setNotice(null);
    try {
      const result = await apiRequest(`/api/v1/products/${encodeURIComponent(product.id)}/resell`, {
        method: 'POST',
        body: JSON.stringify({
          variantId: selectedVariant.id,
          businessId: resellBusinessId,
          retailPrice: resellPrice,
          description: resellDescription
        })
      });
      setResellOpen(false);
      setNotice({ type: 'success', message: result?.data?.message || 'Your reseller listing has been saved. Open Business Center → Resellers to edit it and share it to your feed when ready.' });
    } catch (err) {
      setNotice({ type: 'error', message: err.message || 'Unable to create your reseller listing.' });
    } finally {
      setResellLoading(false);
    }
  }

  return (
    <main className="bb-product-details">
      <button
        type="button"
        className="bb-product-back"
        onClick={() => navigate('/')}
      >
        <span aria-hidden="true">←</span> Back to community
      </button>

      <div className="bb-product-layout">
        <section className="bb-product-gallery" aria-label="Product images">
          <div className="bb-product-main-image">
            {selectedImage?.url ? (
              <img
                src={imageUrl(selectedImage.url)}
                alt={selectedImage.altText || product.title}
              />
            ) : (
              <div className="bb-product-no-image">No product image</div>
            )}
          </div>

          {images.length > 1 && (
            <div className="bb-product-thumbnails">
              {images.map((image, index) => (
                <button
                  type="button"
                  key={image.id || index}
                  className={selectedImageIndex === index ? 'selected' : ''}
                  onClick={() => setSelectedImageIndex(index)}
                  aria-label={`View product image ${index + 1}`}
                >
                  <img
                    src={imageUrl(image.url)}
                    alt={image.altText || `${product.title} ${index + 1}`}
                  />
                </button>
              ))}
            </div>
          )}
        </section>

        <section className="bb-product-information">
          <p className="bb-product-eyebrow">BEBANTU MARKETPLACE</p>
          <h1>{product.title}</h1>

          {product.shortDescription && (
            <p className="bb-product-short-description">
              {product.shortDescription}
            </p>
          )}

          {selectedVariant && (
            <p className="bb-product-price">
              {formatPrice(displayedPrice, product.currency)}
              {selectedVariant.compareAtPrice && (
                <span className="bb-product-compare-price">
                  {formatPrice(
                    selectedVariant.compareAtPrice,
                    product.currency
                  )}
                </span>
              )}
            </p>
          )}

          {product.variants?.length > 1 && !product.resellerListing && (
            <div className="bb-product-variant-field">
              <label htmlFor="bb-product-variant">Choose an option</label>
              <select
                id="bb-product-variant"
                value={selectedVariantId}
                onChange={(event) => {
                  setSelectedVariantId(event.target.value);
                  setSelectedImageIndex(0);
                  setQuantity(1);
                  setNotice(null);
                }}
              >
                {product.variants.map((variant) => (
                  <option key={variant.id} value={variant.id}>
                    {variant.title} — {formatPrice(
                      variant.price,
                      product.currency
                    )}
                    {variant.available === false ? ' (Unavailable)' : ''}
                  </option>
                ))}
              </select>
            </div>
          )}

          <p className={`bb-product-availability ${available ? 'available' : 'unavailable'}`}>
            <span />
            {available ? 'Available' : 'Currently unavailable'}
          </p>

          {available && (
            <div className="bb-product-quantity">
              <label htmlFor="bb-product-quantity">Quantity</label>
              <div className="bb-product-quantity-control">
                <button
                  type="button"
                  aria-label="Decrease quantity"
                  disabled={quantity <= 1}
                  onClick={() => setQuantity((value) => Math.max(1, value - 1))}
                >
                  −
                </button>

                <input
                  id="bb-product-quantity"
                  type="number"
                  min="1"
                  max={maximumQuantity}
                  value={quantity}
                  onChange={(event) => {
                    const next = Number(event.target.value);
                    if (Number.isInteger(next) && next >= 1) {
                      setQuantity(Math.min(next, maximumQuantity));
                    }
                  }}
                />

                <button
                  type="button"
                  aria-label="Increase quantity"
                  disabled={quantity >= maximumQuantity}
                  onClick={() =>
                    setQuantity((value) =>
                      Math.min(maximumQuantity, value + 1)
                    )
                  }
                >
                  +
                </button>
              </div>
              {selectedVariant?.availableQuantity != null && (
                <small>
                  {selectedVariant.availableQuantity} available
                </small>
              )}
            </div>
          )}

          {notice && (
            <div
              className={`bb-product-notice ${notice.type}`}
              role="status"
              aria-live="polite"
            >
              {notice.message}
            </div>
          )}

          <div className="bb-product-purchase-actions">
            <button
              type="button"
              className="bb-product-add-button"
              disabled={!available || Boolean(actionLoading)}
              onClick={() => purchaseAction('add')}
            >
              {actionLoading === 'add' ? 'Adding…' : 'Add to Cart'}
            </button>
            <div className="bb-product-secondary-actions">
              <button
                type="button"
                className="bb-product-buy-button"
                disabled={!available || Boolean(actionLoading)}
                onClick={() => purchaseAction('buy')}
              >
                {actionLoading === 'buy' ? 'Please wait…' : 'Buy Now'}
              </button>
              {!product.resellerListing && product.allowReselling && product.business?.ownerId !== currentUser?.id && (
                <button
                  type="button"
                  className="bb-product-resell-button"
                  disabled={Boolean(actionLoading)}
                  onClick={openResell}
                >
                  Resell
                </button>
              )}
            </div>
          </div>

          {!currentUser && (
            <p className="bb-product-signin-note">
              Sign in to add products to your cart and purchase on Bebantu.
            </p>
          )}

          {sellingBusiness && (
            <div className="bb-product-seller">
              <span className="bb-product-seller-mark">
                {(sellingBusiness.name || 'B').charAt(0).toUpperCase()}
              </span>
              <div>
                <span className="bb-product-seller-label">Sold by</span>
                <a className="bb-product-store-link" href={`/stores/${encodeURIComponent(sellingBusiness.slug)}`} onClick={(event) => { event.preventDefault(); navigate(`/stores/${encodeURIComponent(sellingBusiness.slug)}`); }}>{sellingBusiness.name}</a>
                <a className="bb-product-visit-store" href={`/stores/${encodeURIComponent(sellingBusiness.slug)}`} onClick={(event) => { event.preventDefault(); navigate(`/stores/${encodeURIComponent(sellingBusiness.slug)}`); }}>Visit Store →</a>
              </div>
            </div>
          )}

          {product.resellerListing && product.business && (
            <p className="bb-product-original-seller">Original product from <a href={`/stores/${encodeURIComponent(product.business.slug)}`} onClick={(event) => { event.preventDefault(); navigate(`/stores/${encodeURIComponent(product.business.slug)}`); }}>{product.business.name}</a></p>
          )}

          {product.allowReselling && !product.resellerListing && (
            <p className="bb-product-reselling">
              This product is available for reselling.
            </p>
          )}
        </section>
      </div>

      {resellOpen && (
        <div className="bb-resell-modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setResellOpen(false); }}>
          <form className="bb-resell-modal" onSubmit={submitResell} aria-labelledby="bb-resell-title">
            <div className="bb-resell-modal-heading">
              <div><p className="bb-product-eyebrow">BEBANTU RESELLING</p><h2 id="bb-resell-title">Resell this product</h2></div>
              <button type="button" className="bb-resell-close" onClick={() => setResellOpen(false)} aria-label="Close">×</button>
            </div>
            <p className="bb-resell-original-price">Original price: <strong>{formatPrice(selectedVariant?.price, product.currency)}</strong></p>
            {businesses.length ? (
              <>
                <label htmlFor="bb-resell-business">Sell through your business</label>
                <select id="bb-resell-business" value={resellBusinessId} onChange={(event) => setResellBusinessId(event.target.value)} required>
                  {businesses.map((business) => <option key={business.id} value={business.id}>{business.name}</option>)}
                </select>
                <label htmlFor="bb-resell-price">Your selling price ({product.currency})</label>
                <input id="bb-resell-price" type="number" min={selectedVariant?.price || 0} step="0.01" value={resellPrice} onChange={(event) => setResellPrice(event.target.value)} required />
                <small className="bb-resell-help">Your price must be at least the original seller’s price.</small>
                <label htmlFor="bb-resell-description">Your product description (optional)</label>
                <textarea id="bb-resell-description" rows="4" maxLength="5000" value={resellDescription} onChange={(event) => setResellDescription(event.target.value)} placeholder="Describe this product to your customers…" />
                <button className="bb-resell-submit" type="submit" disabled={resellLoading || !resellBusinessId || Number(resellPrice) < Number(selectedVariant?.price)}>{resellLoading ? 'Saving…' : 'Save Reseller Listing'}</button>
              </>
            ) : (
              <div className="bb-resell-no-business"><p>You need an active business before you can resell products.</p><button type="button" onClick={() => navigate('/business-center')}>Go to Business Center</button></div>
            )}
          </form>
        </div>
      )}

      {(product.resellerListing?.description || product.description) && (
        <section className="bb-product-description">
          <h2>About this product</h2>
          <div>{product.resellerListing?.description || product.description}</div>
        </section>
      )}
    </main>
  );
}
