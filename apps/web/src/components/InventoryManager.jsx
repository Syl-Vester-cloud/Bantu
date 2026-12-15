import React, { useCallback, useEffect, useMemo, useState } from 'react';
import './InventoryManager.css';

const API_URL = import.meta.env.VITE_API_URL || 'http://localhost:4000';

function mediaUrl(url) {
  if (!url) return '';
  return /^https?:\/\//i.test(url) ? url : `${API_URL}${url.startsWith('/') ? '' : '/'}${url}`;
}

function inventoryFor(variant) {
  if (variant.inventory) return variant.inventory;
  const locations = variant.inventoryLevels || [];
  const onHand = locations.reduce((sum, level) => sum + Number(level.onHand || 0), 0);
  const reserved = locations.reduce((sum, level) => sum + Number(level.reserved || 0), 0);
  return { onHand, reserved, available: onHand - reserved, locations };
}

export default function InventoryManager({ apiRequest, business }) {
  const [products, setProducts] = useState([]);
  const [quantities, setQuantities] = useState({});
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [savingId, setSavingId] = useState('');
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');

  const load = useCallback(async () => {
    if (!business?.id) {
      setProducts([]);
      setLoading(false);
      return;
    }
    setLoading(true);
    setError('');
    try {
      const result = await apiRequest(`/api/v1/businesses/${encodeURIComponent(business.id)}/products`);
      const rows = Array.isArray(result?.data) ? result.data : [];
      setProducts(rows);
      const next = {};
      rows.forEach(product => (product.variants || []).forEach(variant => {
        next[variant.id] = String(inventoryFor(variant).onHand);
      }));
      setQuantities(next);
    } catch (err) {
      setError(err.message || 'Unable to load inventory.');
    } finally {
      setLoading(false);
    }
  }, [apiRequest, business?.id]);

  useEffect(() => { load(); }, [load]);

  const rows = useMemo(() => {
    const query = search.trim().toLowerCase();
    return products.flatMap(product => (product.variants || []).map(variant => ({ product, variant, inventory: inventoryFor(variant) })))
      .filter(row => !query || [row.product.title, row.variant.title, row.variant.sku].filter(Boolean).some(value => String(value).toLowerCase().includes(query)));
  }, [products, search]);

  async function saveStock(row) {
    const quantity = Number(quantities[row.variant.id]);
    if (!Number.isSafeInteger(quantity) || quantity < 0) {
      setError('Enter a non-negative whole number for stock.');
      return;
    }
    setSavingId(row.variant.id);
    setError('');
    setMessage('');
    try {
      const result = await apiRequest(`/api/v1/businesses/${encodeURIComponent(business.id)}/inventory/${encodeURIComponent(row.variant.id)}`, {
        method: 'PATCH',
        body: JSON.stringify({ quantity })
      });
      const updated = result?.data;
      if (updated) {
        setProducts(current => current.map(product => product.id !== row.product.id ? product : {
          ...product,
          variants: product.variants.map(variant => variant.id === updated.id ? { ...variant, inventory: updated.inventory, inventoryLevels: updated.inventory.locations } : variant)
        }));
        setQuantities(current => ({ ...current, [row.variant.id]: String(updated.inventory.onHand) }));
      }
      setMessage(`Stock updated for ${row.product.title}${row.variant.title && row.variant.title !== 'Default' ? ` · ${row.variant.title}` : ''}.`);
    } catch (err) {
      setError(err.message || 'Unable to update stock.');
    } finally {
      setSavingId('');
    }
  }

  if (!business) return <section className="bb-inventory-panel"><h2>Select a business</h2><p>Register or select a business to manage its inventory.</p></section>;

  const totalUnits = rows.reduce((sum, row) => sum + row.inventory.onHand, 0);
  const reservedUnits = rows.reduce((sum, row) => sum + row.inventory.reserved, 0);
  const outOfStock = rows.filter(row => row.variant.manageStock !== false && row.inventory.available <= 0 && row.variant.allowBackorder !== true).length;

  return (
    <section className="bb-inventory-wrap">
      <header className="bb-inventory-heading">
        <div><span>BUSINESS WORKSPACE</span><h1>Inventory</h1><p>Track stock across your product variants and update quantities without editing the product listing.</p></div>
        <button type="button" onClick={load} disabled={loading}>Refresh inventory</button>
      </header>

      {error && <div className="bb-inventory-alert error" role="alert">{error}</div>}
      {message && <div className="bb-inventory-alert success" role="status">{message}</div>}

      <div className="bb-inventory-summary">
        <article><span>Units on hand</span><strong>{totalUnits.toLocaleString()}</strong></article>
        <article><span>Reserved for orders</span><strong>{reservedUnits.toLocaleString()}</strong></article>
        <article><span>Out of stock variants</span><strong>{outOfStock.toLocaleString()}</strong></article>
      </div>

      <div className="bb-inventory-toolbar">
        <label htmlFor="bb-inventory-search">Find a product or SKU</label>
        <input id="bb-inventory-search" value={search} onChange={event => setSearch(event.target.value)} placeholder="Search products, variants or SKU" />
        <span>{rows.length} variant{rows.length === 1 ? '' : 's'}</span>
      </div>

      {loading ? <div className="bb-inventory-empty">Loading inventory…</div> : !rows.length ? (
        <div className="bb-inventory-empty"><h2>{products.length ? 'No matching variants' : 'No products yet'}</h2><p>{products.length ? 'Try another search term.' : 'Create a product in the Products section. Its stock will appear here automatically.'}</p></div>
      ) : (
        <div className="bb-inventory-list">
          {rows.map(row => {
            const available = row.inventory.available;
            const status = row.variant.manageStock === false ? 'Stock not tracked' : available <= 0 && !row.variant.allowBackorder ? 'Out of stock' : available <= 5 ? 'Low stock' : 'In stock';
            return <article className="bb-inventory-item" key={row.variant.id}>
              <div className="bb-inventory-product">
                <div className="bb-inventory-image">{row.product.images?.[0]?.url ? <img src={mediaUrl(row.product.images[0].url)} alt={row.product.images[0].altText || row.product.title} /> : <span>◇</span>}</div>
                <div><h2>{row.product.title}</h2><p>{row.variant.title || 'Default variant'}{row.variant.sku ? ` · SKU ${row.variant.sku}` : ''}</p><small>{row.product.status || 'Product'}</small></div>
              </div>
              <div className="bb-inventory-levels">
                <div><span>On hand</span><strong>{row.inventory.onHand}</strong></div>
                <div><span>Reserved</span><strong>{row.inventory.reserved}</strong></div>
                <div><span>Available</span><strong>{available}</strong></div>
                <span className={`bb-inventory-status ${status === 'Out of stock' ? 'out' : status === 'Low stock' ? 'low' : ''}`}>{status}</span>
              </div>
              {row.inventory.locations?.length > 0 && <div className="bb-inventory-location-list">{row.inventory.locations.map(level => <span key={level.id}>{level.location?.name || 'Location'}: {level.onHand} on hand · {level.reserved} reserved</span>)}</div>}
              {row.variant.manageStock === false ? <p className="bb-inventory-untracked">Inventory tracking is disabled for this variant. Change that in product settings.</p> : (
                <div className="bb-inventory-adjust">
                  <label htmlFor={`bb-stock-${row.variant.id}`}>Set total stock</label>
                  <input id={`bb-stock-${row.variant.id}`} type="number" min="0" step="1" inputMode="numeric" value={quantities[row.variant.id] ?? String(row.inventory.onHand)} onChange={event => setQuantities(current => ({ ...current, [row.variant.id]: event.target.value }))} />
                  <button type="button" disabled={savingId === row.variant.id || String(row.inventory.onHand) === String(quantities[row.variant.id])} onClick={() => saveStock(row)}>{savingId === row.variant.id ? 'Saving…' : 'Update stock'}</button>
                </div>
              )}
            </article>;
          })}
        </div>
      )}
      <p className="bb-inventory-footnote">Stock changes are recorded in the inventory movement ledger. Quantities cannot be reduced below stock already reserved for customer orders.</p>
    </section>
  );
}
