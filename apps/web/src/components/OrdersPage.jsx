import React, { useCallback, useEffect, useState } from 'react';
import './OrdersPage.css';

function money(value, currency) {
  try { return new Intl.NumberFormat(undefined, { style: 'currency', currency }).format(Number(value || 0)); }
  catch { return `${currency || ''} ${Number(value || 0).toFixed(2)}`; }
}
function date(value) { return value ? new Date(value).toLocaleString() : '—'; }
function label(value) { return String(value || '').replaceAll('_', ' ').toLowerCase().replace(/\b\w/g, c => c.toUpperCase()); }

export default function OrdersPage({ apiRequest, navigate, currentUser, orderId, onCartChange }) {
  const [orders, setOrders] = useState([]);
  const [order, setOrder] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [refreshing, setRefreshing] = useState(false);

  const syncCartCount = useCallback(async () => {
    try { const result = await apiRequest('/api/v1/cart'); onCartChange?.(result?.data?.itemCount || 0); }
    catch { /* Keep the existing header count if cart refresh is temporarily unavailable. */ }
  }, [apiRequest, onCartChange]);

  const load = useCallback(async () => {
    setLoading(true); setError('');
    try {
      if (orderId) {
        const result = await apiRequest(`/api/v1/commerce/orders/${encodeURIComponent(orderId)}`);
        setOrder(result?.data || null);
        if (result?.data?.status && result.data.status !== 'PENDING_PAYMENT' && result.data.status !== 'CANCELLED') await syncCartCount();
      } else {
        const result = await apiRequest('/api/v1/commerce/orders');
        setOrders(Array.isArray(result?.data) ? result.data : []);
      }
    } catch (err) { setError(err.message || 'Unable to load orders.'); }
    finally { setLoading(false); }
  }, [apiRequest, orderId, syncCartCount]);

  useEffect(() => { if (!currentUser) { navigate('/login'); return; } load(); }, [currentUser, navigate, load]);
  useEffect(() => {
  if (!orderId || !currentUser) return undefined;

  const handleOrderUpdate = (event) => {
    if (event.detail?.orderId !== orderId) return;

    load();
    syncCartCount();
  };

  window.addEventListener('bebantu:order-updated', handleOrderUpdate);

  return () => {
    window.removeEventListener('bebantu:order-updated', handleOrderUpdate);
  };
}, [orderId, currentUser, load, syncCartCount]);

  useEffect(() => {
    if (!orderId || !order?.payments?.some(payment => ['CREATED', 'PENDING'].includes(payment.status))) return undefined;
    const timer = setInterval(async () => {
      try {
        setRefreshing(true);
        await apiRequest(`/api/v1/commerce/orders/${encodeURIComponent(orderId)}/payment-status`);
        const result = await apiRequest(`/api/v1/commerce/orders/${encodeURIComponent(orderId)}`);
        setOrder(result?.data || null);
        if (result?.data?.status && result.data.status !== 'PENDING_PAYMENT' && result.data.status !== 'CANCELLED') await syncCartCount();
      } catch { /* The order remains available; the customer can retry manually. */ }
      finally { setRefreshing(false); }
    }, 30000);
    return () => clearInterval(timer);
  }, [apiRequest, orderId, order?.payments, syncCartCount]);

  async function refreshPayment() {
    setRefreshing(true); setError('');
    try {
      await apiRequest(`/api/v1/commerce/orders/${encodeURIComponent(orderId)}/payment-status`);
      await load();
    } catch (err) { setError(err.message || 'Unable to refresh payment status.'); }
    finally { setRefreshing(false); }
  }


  async function simulatePayment(result) {
    if (!orderId || refreshing) return;
    setRefreshing(true); setError('');
    try {
      await apiRequest(`/api/v1/commerce/orders/${encodeURIComponent(orderId)}/mock-payment`, {
        method: 'POST', body: JSON.stringify({ result })
      });
      await load();
      if (result === 'success') await syncCartCount();
    } catch (err) { setError(err.message || 'Unable to simulate test payment.'); }
    finally { setRefreshing(false); }
  }

  if (!currentUser) return null;
  if (loading) return <main className="bb-orders-page"><p className="bb-orders-loading">Loading your orders…</p></main>;

  if (orderId) return (
    <main className="bb-orders-page">
      <button className="bb-orders-back" type="button" onClick={() => navigate('/orders')}>← All orders</button>
      {error && <div className="bb-orders-alert">{error}</div>}
      {!order ? <p>Order not found.</p> : <>
        <header className="bb-orders-heading"><p>BEBANTU ORDERS</p><h1>Order {order.orderNumber}</h1><span>Placed {date(order.createdAt)}</span></header>
        <section className="bb-order-status-panel"><div><small>ORDER STATUS</small><strong>{label(order.status)}</strong></div><div><small>PAYMENT</small><strong>{label(order.payments?.[0]?.status || 'Not available')}</strong></div></section>
        {order.status === 'PENDING_PAYMENT' && <p className="bb-orders-payment-note">{order.payments?.[0]?.provider === 'MOCK' ? 'This is a test order. Simulate a payment result below; no real money will be collected.' : 'If you received a mobile-money prompt, approve it on your phone. Bebantu will update this order after Lipila confirms payment.'}</p>}
        {order.payments?.[0]?.provider === 'MOCK' && order.status === 'PENDING_PAYMENT' && <div className="bb-orders-mock-controls"><strong>Development payment simulator</strong><div><button type="button" disabled={refreshing} onClick={() => simulatePayment('success')}>Simulate successful payment</button><button type="button" disabled={refreshing} onClick={() => simulatePayment('failure')}>Simulate failed payment</button><button type="button" disabled={refreshing} onClick={() => simulatePayment('pending')}>Keep payment pending</button></div></div>}
        <section className="bb-orders-panel"><h2>Products</h2>{(order.items || []).map(item => <article className="bb-order-line" key={item.id}><div><strong>{item.productTitleSnapshot}</strong><small>{item.variantTitleSnapshot || 'Standard option'} · Quantity {item.quantity}{item.resellerListingId ? ' · Reseller sale' : ''}{item.backorderedQuantity > 0 ? ` · ${item.backorderedQuantity} on backorder` : ''}</small></div><b>{money(item.customerLineTotal, item.currency)}</b></article>)}<div className="bb-order-line"><span>Product subtotal</span><b>{money(order.productSubtotal, order.currency)}</b></div><div className="bb-order-line"><span>Shipping</span><b>—</b></div><div className="bb-order-line"><span>Tax</span><b>—</b></div><div className="bb-order-total"><span>Total paid / due</span><strong>{money(order.grandTotal, order.currency)}</strong></div></section>
        {(order.shippingAddressLine1 || order.shippingCity) && <section className="bb-orders-panel"><h2>Delivery address</h2><p>{[order.shippingAddressLine1, order.shippingAddressLine2, order.shippingCity, order.shippingRegion, order.shippingPostalCode, order.shippingCountryCode].filter(Boolean).join(', ')}</p></section>}
        <section className="bb-orders-panel"><h2>Seller fulfilment</h2>{(order.sellerOrders || []).map(sellerOrder => <article className="bb-order-seller" key={sellerOrder.id}><div><strong>{sellerOrder.business?.name || 'Seller'}</strong><span>{label(sellerOrder.status)}{sellerOrder.fulfilment ? ` · ${label(sellerOrder.fulfilment)}` : ''}</span></div>{(sellerOrder.shipments || []).map(shipment => <div className="bb-order-shipment" key={shipment.id}><b>{label(shipment.status)}</b>{shipment.pickupLocation && <span>Pickup: {shipment.pickupLocation.label}{shipment.pickupLocation.city ? `, ${shipment.pickupLocation.city}` : ''}</span>}{shipment.trackingNumber && <span>Tracking: {shipment.trackingNumber}</span>}</div>)}</article>)}</section>
      </>}
    </main>
  );

  return (
    <main className="bb-orders-page">
      <header className="bb-orders-heading"><p>BEBANTU MARKETPLACE</p><h1>Your orders</h1><span>Track payments, collections and seller fulfilment.</span></header>
      {error && <div className="bb-orders-alert">{error}</div>}
      {!orders.length ? <section className="bb-orders-empty"><h2>No orders yet</h2><p>Your completed checkouts will appear here.</p><button type="button" onClick={() => navigate('/')}>Explore marketplace</button></section> : <section className="bb-orders-list">{orders.map(item => <button className="bb-order-card" type="button" key={item.id} onClick={() => navigate(`/orders/${encodeURIComponent(item.id)}`)}><div><small>{item.orderNumber} · {date(item.createdAt)}</small><strong>{money(item.grandTotal, item.currency)}</strong></div><div><span>{(item.items || []).length} product line(s)</span><b>{label(item.status)}</b></div><p>{(item.sellerOrders || []).map(seller => seller.business?.name).filter(Boolean).join(' · ')}</p></button>)}</section>}
    </main>
  );
}
