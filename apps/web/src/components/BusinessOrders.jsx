import React, { useCallback, useEffect, useState } from 'react';
import './BusinessOrders.css';

function money(value, currency) {
  try { return new Intl.NumberFormat(undefined, { style: 'currency', currency }).format(Number(value || 0)); }
  catch { return `${currency || ''} ${Number(value || 0).toFixed(2)}`; }
}
function pretty(value) { return String(value || '').replaceAll('_', ' ').toLowerCase().replace(/\b\w/g, c => c.toUpperCase()); }

export default function BusinessOrders({ apiRequest, business, mode = 'orders' }) {
  const [orders, setOrders] = useState([]);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState('');
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');

  const load = useCallback(async () => {
    if (!business?.id) { setOrders([]); setLoading(false); return; }
    setLoading(true); setError('');
    try {
      const result = await apiRequest(`/api/v1/commerce/businesses/${encodeURIComponent(business.id)}/orders`);
      setOrders(Array.isArray(result?.data) ? result.data : []);
    } catch (err) { setError(err.message || 'Unable to load business orders.'); }
    finally { setLoading(false); }
  }, [apiRequest, business?.id]);

  useEffect(() => { load(); }, [load]);

  function nextAction(order) {
    if (order.order?.status === 'PENDING_PAYMENT' || order.order?.status === 'CANCELLED') return null;
    if (order.status === 'PENDING') return { status: 'ACCEPTED', label: 'Accept order' };
    if (order.status === 'ACCEPTED') return { status: 'PROCESSING', label: 'Start preparing' };
    if (order.status === 'PROCESSING' && order.fulfilment === 'STORE_PICKUP' && !(order.items || []).some(item => item.backorderedQuantity > 0)) return { status: 'READY_FOR_COLLECTION', label: 'Ready for collection' };
    if (order.status === 'PROCESSING' && !order.fulfilment && !(order.items || []).some(item => item.backorderedQuantity > 0)) return { status: 'COMPLETED', label: 'Mark fulfilled' };
    if (order.status === 'READY_FOR_COLLECTION') return { status: 'COMPLETED', label: 'Mark collected' };
    if (order.status === 'SHIPPED') return { status: 'DELIVERED', label: 'Mark delivered' };
    if (order.status === 'DELIVERED') return { status: 'COMPLETED', label: 'Complete order' };
    return null;
  }

  async function fulfilBackorder(order, item) {
    setBusyId(order.id); setError(''); setMessage('');
    try {
      await apiRequest(`/api/v1/commerce/businesses/${encodeURIComponent(business.id)}/orders/${encodeURIComponent(order.id)}/items/${encodeURIComponent(item.id)}/fulfil-backorder`, { method: 'POST' });
      setMessage('Backorder allocation updated.');
      await load();
    } catch (err) { setError(err.message || 'Unable to fulfil backorder.'); }
    finally { setBusyId(''); }
  }

  async function update(order) {
    const action = nextAction(order);
    if (!action) return;
    setBusyId(order.id); setError(''); setMessage('');
    try {
      await apiRequest(`/api/v1/commerce/businesses/${encodeURIComponent(business.id)}/orders/${encodeURIComponent(order.id)}`, {
        method: 'PATCH', body: JSON.stringify({ status: action.status })
      });
      setMessage(`Order ${order.order?.orderNumber || ''} updated.`);
      await load();
    } catch (err) { setError(err.message || 'Unable to update order.'); }
    finally { setBusyId(''); }
  }

  const visible = mode === 'fulfilment'
    ? orders.filter(order => !['PENDING', 'COMPLETED', 'CANCELLED'].includes(order.status))
    : orders;

  if (!business) return <section className="bb-biz-orders-panel"><h2>Select a business</h2><p>Register or select a business to manage its orders.</p></section>;
  if (loading) return <section className="bb-biz-orders-panel"><p>Loading orders…</p></section>;

  return (
    <section className="bb-biz-orders-wrap">
      <header className="bb-biz-orders-heading"><div><p>BUSINESS WORKSPACE</p><h2>{mode === 'fulfilment' ? 'Fulfilment queue' : 'Customer orders'}</h2><span>{business.name} · {visible.length} order(s)</span></div><button type="button" onClick={load}>Refresh</button></header>
      {error && <div className="bb-biz-orders-alert error">{error}</div>}
      {message && <div className="bb-biz-orders-alert success">{message}</div>}
      {!visible.length ? <div className="bb-biz-orders-empty"><h3>{mode === 'fulfilment' ? 'Nothing to fulfil yet' : 'No customer orders yet'}</h3><p>New orders appear here with their payment status. Sellers can only accept and fulfil orders after payment is confirmed.</p></div> : <div className="bb-biz-orders-list">{visible.map(order => {
        const action = nextAction(order);
        const shipment = order.shipments?.[0];
        return <article className="bb-biz-order-card" key={order.id}>
          <div className="bb-biz-order-top"><div><small>{order.order?.orderNumber} · {new Date(order.createdAt).toLocaleString()}</small><h3>{order.order?.customerName || 'Customer'}</h3><span>{order.order?.customerPhone || ''}{order.order?.customerEmail ? ` · ${order.order.customerEmail}` : ''}</span></div><b>{order.order?.status === 'PENDING_PAYMENT' ? 'Awaiting payment' : pretty(order.status)}</b></div>
          {order.order?.payments?.[0] && <div className="bb-biz-order-payment">Payment: <strong>{pretty(order.order.payments[0].status)}</strong>{order.order.payments[0].provider === 'MOCK' ? ' · Test payment' : ''}</div>}
          <div className="bb-biz-order-lines">{(order.items || []).map(item => <div key={item.id}><span>{item.productTitleSnapshot}{item.variantTitleSnapshot ? ` · ${item.variantTitleSnapshot}` : ''} × {item.quantity}{item.resellerListingId ? ' · Reseller sale' : ''}{item.backorderedQuantity > 0 ? ` · Backorder ${item.backorderedQuantity}` : ''}</span><strong>{money(item.customerLineTotal, item.currency)}</strong></div>)}</div>
          {(order.items || []).filter(item => item.backorderedQuantity > 0).map(item => <div className="bb-biz-order-backorder" key={item.id}><span>{item.productTitleSnapshot}: {item.backorderedQuantity} unit(s) still on backorder.</span><button type="button" disabled={busyId === order.id} onClick={() => fulfilBackorder(order, item)}>Allocate received stock</button></div>)}
          <div className="bb-biz-order-meta"><span>Fulfilment: {pretty(order.fulfilment || 'Not selected')}</span>{shipment?.pickupLocation && <span>Pickup: {shipment.pickupLocation.label}{shipment.pickupLocation.city ? `, ${shipment.pickupLocation.city}` : ''}</span>}{shipment?.trackingNumber && <span>Tracking: {shipment.trackingNumber}</span>}</div>
          {order.fulfilment === 'SELLER_DELIVERY' && order.order?.shippingAddressLine1 && <p className="bb-biz-order-note"><strong>Delivery address:</strong> {[order.order.shippingAddressLine1, order.order.shippingAddressLine2, order.order.shippingCity, order.order.shippingRegion, order.order.shippingPostalCode, order.order.shippingCountryCode].filter(Boolean).join(', ')}</p>}
          {order.order?.customerNote && <p className="bb-biz-order-note">Customer note: {order.order.customerNote}</p>}
          <footer><strong>{money(order.total, order.currency)}</strong>{action && <button type="button" disabled={busyId === order.id} onClick={() => update(order)}>{busyId === order.id ? 'Updating…' : action.label}</button>}</footer>
        </article>;
      })}</div>}
    </section>
  );
}
