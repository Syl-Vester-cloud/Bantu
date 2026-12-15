import React, { useCallback, useEffect, useMemo, useState } from 'react';
import './CartPage.css';

const API_URL = import.meta.env.VITE_API_URL || 'http://localhost:4000';

function formatPrice(value, currency) {
  const amount = Number(value || 0);
  try {
    return new Intl.NumberFormat(undefined, {
      style: 'currency',
      currency: currency || 'USD',
    }).format(amount);
  } catch {
    return `${currency || ''} ${amount.toFixed(2)}`;
  }
}

function mediaUrl(url) {
  if (!url) return '';
  return /^https?:\/\//i.test(url)
    ? url
    : `${API_URL}${url.startsWith('/') ? '' : '/'}${url}`;
}

export default function CartPage({ apiRequest, navigate, currentUser, onCartChange }) {
  const [cart, setCart] = useState(null);
  const [loading, setLoading] = useState(true);
  const [busyItemId, setBusyItemId] = useState('');
  const [clearing, setClearing] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const loadCart = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const result = await apiRequest('/api/v1/cart');
      const nextCart = result?.data || { items: [], itemCount: 0 };
      setCart(nextCart);
      onCartChange?.(nextCart.itemCount || 0);
    } catch (err) {
      setError(err.message || 'Unable to load your cart.');
    } finally {
      setLoading(false);
    }
  }, [apiRequest, onCartChange]);

  useEffect(() => {
    if (!currentUser) {
      navigate('/login');
      return;
    }
    loadCart();
  }, [currentUser, navigate, loadCart]);

  const items = cart?.items || [];
  const currencies = useMemo(
    () => [...new Set(items.map((item) => item.pricing?.currency).filter(Boolean))],
    [items]
  );
  const currencyMismatch = currencies.length > 1;
  const subtotalByCurrency = useMemo(() => {
    return items.reduce((totals, item) => {
      const currency = item.pricing?.currency || 'USD';
      totals[currency] = (totals[currency] || 0) + Number(item.pricing?.lineTotal || 0);
      return totals;
    }, {});
  }, [items]);
  const unavailableItems = items.filter(
    (item) => !item.availability?.available ||
      Number(item.availability?.availableQuantity ?? item.quantity) < item.quantity
  );

  async function updateQuantity(item, quantity) {
    if (!Number.isInteger(quantity) || quantity < 1 || quantity > 99) return;
    setBusyItemId(item.id);
    setError('');
    setNotice('');
    try {
      await apiRequest(`/api/v1/cart/items/${encodeURIComponent(item.id)}`, {
        method: 'PATCH',
        body: JSON.stringify({ quantity }),
      });
      await loadCart();
    } catch (err) {
      setError(err.message || 'Unable to update this item.');
      await loadCart();
    } finally {
      setBusyItemId('');
    }
  }

  async function removeItem(item) {
    setBusyItemId(item.id);
    setError('');
    setNotice('');
    try {
      await apiRequest(`/api/v1/cart/items/${encodeURIComponent(item.id)}`, {
        method: 'DELETE',
      });
      setCart((current) => {
        const nextItems = (current?.items || []).filter((entry) => entry.id !== item.id);
        const next = { ...current, items: nextItems, itemCount: nextItems.reduce((sum, entry) => sum + entry.quantity, 0) };
        onCartChange?.(next.itemCount);
        return next;
      });
      setNotice('Item removed from your cart.');
    } catch (err) {
      setError(err.message || 'Unable to remove this item.');
    } finally {
      setBusyItemId('');
    }
  }

  async function clearCart() {
    if (!items.length || clearing) return;
    setClearing(true);
    setError('');
    setNotice('');
    try {
      await apiRequest('/api/v1/cart', { method: 'DELETE' });
      setCart((current) => ({ ...current, items: [], itemCount: 0 }));
      onCartChange?.(0);
      setNotice('Your cart has been cleared.');
    } catch (err) {
      setError(err.message || 'Unable to clear your cart.');
    } finally {
      setClearing(false);
    }
  }

  if (!currentUser) return null;

  if (loading) {
    return (
      <main className="bb-cart-page">
        <div className="bb-cart-state"><span className="bb-cart-spinner" /><p>Loading your cart…</p></div>
      </main>
    );
  }

  return (
    <main className="bb-cart-page">
      <button type="button" className="bb-cart-back" onClick={() => navigate('/')}>
        <span aria-hidden="true">←</span> Continue shopping
      </button>

      <header className="bb-cart-heading">
        <div>
          <p className="bb-cart-eyebrow">BEBANTU MARKETPLACE</p>
          <h1>Your cart</h1>
          <p>{items.length} {items.length === 1 ? 'product' : 'products'} · {cart?.itemCount || 0} items</p>
        </div>
        {items.length > 0 && (
          <button type="button" className="bb-cart-clear" onClick={clearCart} disabled={clearing || Boolean(busyItemId)}>
            {clearing ? 'Clearing…' : 'Clear cart'}
          </button>
        )}
      </header>

      {error && <div className="bb-cart-alert error" role="alert">{error}</div>}
      {notice && <div className="bb-cart-alert success" role="status">{notice}</div>}

      {!items.length ? (
        <section className="bb-cart-empty">
          <div className="bb-cart-empty-icon" aria-hidden="true">🛍</div>
          <h2>Your cart is waiting</h2>
          <p>Products you add from the marketplace will appear here.</p>
          <button type="button" onClick={() => navigate('/')}>Explore Bebantu</button>
        </section>
      ) : (
        <div className="bb-cart-layout">
          <section className="bb-cart-items" aria-label="Cart items">
            {items.map((item) => {
              const image = item.product?.image;
              const imageSrc = typeof image === 'string' ? image : image?.url;
              const isBusy = busyItemId === item.id;
              const availableQuantity = item.availability?.availableQuantity;
              const unavailable = !item.availability?.available;
              return (
                <article className="bb-cart-item" key={item.id}>
                  <div className="bb-cart-item-image">
                    {imageSrc ? <img src={mediaUrl(imageSrc)} alt={item.product?.title || 'Product'} /> : <span>No image</span>}
                  </div>
                  <div className="bb-cart-item-main">
                    <div className="bb-cart-item-title-row">
                      <div>
                        <h2>{item.product?.title || 'Product'}</h2>
                        <p className="bb-cart-item-variant">{item.variant?.title || 'Standard option'}</p>
                      </div>
                      <strong className="bb-cart-line-total">
                        {formatPrice(item.pricing?.lineTotal, item.pricing?.currency)}
                      </strong>
                    </div>
                    {item.reseller?.business?.name ? (
                      <p className="bb-cart-seller">Sold by {item.reseller.business.name}</p>
                    ) : item.product?.originalSeller?.businessName ? (
                      <p className="bb-cart-seller">Sold by {item.product.originalSeller.businessName}</p>
                    ) : null}
                    {unavailable && (
                      <p className="bb-cart-stock-warning">
                        {item.availability?.unavailableReason || 'This item is currently unavailable.'}
                      </p>
                    )}
                    {!unavailable && availableQuantity != null && item.quantity > availableQuantity && (
                      <p className="bb-cart-stock-warning">Only {availableQuantity} available. Update the quantity to continue.</p>
                    )}
                    <div className="bb-cart-item-controls">
                      <div className="bb-cart-quantity" aria-label="Quantity">
                        <button type="button" aria-label="Decrease quantity" disabled={isBusy || item.quantity <= 1} onClick={() => updateQuantity(item, item.quantity - 1)}>−</button>
                        <span>{item.quantity}</span>
                        <button type="button" aria-label="Increase quantity" disabled={isBusy || item.quantity >= 99 || (availableQuantity != null && item.quantity >= availableQuantity)} onClick={() => updateQuantity(item, item.quantity + 1)}>+</button>
                      </div>
                      <button type="button" className="bb-cart-remove" disabled={isBusy} onClick={() => removeItem(item)}>
                        {isBusy ? 'Updating…' : 'Remove'}
                      </button>
                    </div>
                    <p className="bb-cart-unit-price">{formatPrice(item.pricing?.unitPrice, item.pricing?.currency)} each</p>
                  </div>
                </article>
              );
            })}
          </section>

          <aside className="bb-cart-summary">
            <h2>Order summary</h2>
            <div className="bb-cart-summary-row"><span>Items</span><span>{cart?.itemCount || 0}</span></div>
            {Object.entries(subtotalByCurrency).map(([currency, total]) => (
              <div className="bb-cart-summary-row" key={currency}>
                <span>Subtotal ({currency})</span><strong>{formatPrice(total, currency)}</strong>
              </div>
            ))}
            <p className="bb-cart-summary-note">Shipping and tax amounts will remain blank until carrier and tax integrations are connected. Choose delivery or available pickup during checkout.</p>
            {currencyMismatch && (
              <p className="bb-cart-stock-warning">Your cart contains more than one currency. Checkout must be completed separately for each currency.</p>
            )}
            {unavailableItems.length > 0 && (
              <p className="bb-cart-stock-warning">Resolve unavailable or over-quantity items before checkout.</p>
            )}
            <button
              type="button"
              className="bb-cart-checkout-button"
              disabled={currencyMismatch || unavailableItems.length > 0 || items.length === 0}
              onClick={() => navigate('/checkout')}
            >
              Continue to checkout
            </button>
            <p className="bb-cart-secure-note">Your cart is saved to your Bebantu account.</p>
          </aside>
        </div>
      )}
    </main>
  );
}
