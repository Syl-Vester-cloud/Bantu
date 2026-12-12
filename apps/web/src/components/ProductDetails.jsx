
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
  const [product, setProduct] = useState(null);
  const [selectedVariantId, setSelectedVariantId] = useState('');
  const [selectedImageIndex, setSelectedImageIndex] = useState(0);
  const [quantity, setQuantity] = useState(1);
  const [loading, setLoading] = useState(true);
  const [actionLoading, setActionLoading] = useState('');
  const [notice, setNotice] = useState(null);
  const [error, setError] = useState('');

  useEffect(() => {
    let cancelled = false;

    setLoading(true);
    setError('');
    setProduct(null);
    setSelectedVariantId('');
    setSelectedImageIndex(0);
    setQuantity(1);
    setNotice(null);

    apiRequest(`/api/v1/products/${encodeURIComponent(productId)}`)
      .then((result) => {
        if (cancelled) return;

        const item = result?.data;

        if (!item) {
          throw new Error('This product could not be found.');
        }

        setProduct(item);

        const defaultVariant =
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
  }, [productId, apiRequest]);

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
          quantity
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
              {formatPrice(selectedVariant.price, product.currency)}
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

          {product.variants?.length > 1 && (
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

            <button
              type="button"
              className="bb-product-buy-button"
              disabled={!available || Boolean(actionLoading)}
              onClick={() => purchaseAction('buy')}
            >
              {actionLoading === 'buy' ? 'Please wait…' : 'Buy Now'}
            </button>
          </div>

          {!currentUser && (
            <p className="bb-product-signin-note">
              Sign in to add products to your cart and purchase on Bebantu.
            </p>
          )}

          {product.business && (
            <div className="bb-product-seller">
              <span className="bb-product-seller-mark">
                {(product.business.name || 'B').charAt(0).toUpperCase()}
              </span>
              <div>
                <span className="bb-product-seller-label">Sold by</span>
                <strong>{product.business.name}</strong>
              </div>
            </div>
          )}

          {product.allowReselling && (
            <p className="bb-product-reselling">
              This product is available for reselling.
            </p>
          )}
        </section>
      </div>

      {product.description && (
        <section className="bb-product-description">
          <h2>About this product</h2>
          <div>{product.description}</div>
        </section>
      )}
    </main>
  );
}
