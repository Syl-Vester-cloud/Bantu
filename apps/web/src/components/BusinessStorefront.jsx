import React, { useEffect, useState } from 'react';
import './BusinessStorefront.css';

const API_URL = import.meta.env.VITE_API_URL || 'http://localhost:4000';
function mediaUrl(url) {
  if (!url) return '';
  return /^https?:\/\//i.test(url) ? url : `${API_URL}${url.startsWith('/') ? '' : '/'}${url}`;
}
function money(value, currency) {
  const amount = Number(value);
  try { return new Intl.NumberFormat(undefined, { style: 'currency', currency: currency || 'USD' }).format(amount); }
  catch { return `${currency || ''} ${amount.toFixed(2)}`; }
}

export default function BusinessStorefront({ slug, apiRequest, navigate, currentUser }) {
  const [store, setStore] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [ownedBusinesses, setOwnedBusinesses] = useState([]);
  const [selectedBusinessId, setSelectedBusinessId] = useState('');
  const [connectionMessage, setConnectionMessage] = useState('');
  const [connectionBusy, setConnectionBusy] = useState(false);
  const [showMessageForm, setShowMessageForm] = useState(false);
  const [messageDraft, setMessageDraft] = useState('');
  const [messageBusy, setMessageBusy] = useState(false);
  const [messageStatus, setMessageStatus] = useState('');

  useEffect(() => {
    if (!currentUser) { setOwnedBusinesses([]); return; }
    apiRequest('/api/v1/businesses/mine').then(result => {
      const items = Array.isArray(result?.data) ? result.data : [];
      setOwnedBusinesses(items);
      setSelectedBusinessId(current => current || items.find(item => item.status === 'ACTIVE')?.id || '');
    }).catch(() => setOwnedBusinesses([]));
  }, [currentUser?.id, apiRequest]);

  async function requestBusinessConnection() {
    if (!selectedBusinessId || !store?.business?.id) return;
    setConnectionBusy(true); setConnectionMessage('');
    try {
      await apiRequest('/api/v1/connections/business/request', {
        method: 'POST',
        body: JSON.stringify({ businessId: selectedBusinessId, targetBusinessId: store.business.id })
      });
      setConnectionMessage('Business connection request sent.');
    } catch (err) { setConnectionMessage(err.message || 'Unable to send business connection request.'); }
    finally { setConnectionBusy(false); }
  }

  async function startStoreMessage(event) {
    event.preventDefault();

    if (!currentUser) {
      navigate('/login');
      return;
    }

    if (!store?.business?.id || !messageDraft.trim()) return;

    setMessageBusy(true);
    setMessageStatus('');

    try {
      const result = await apiRequest('/api/v1/messages/business/conversations', {
        method: 'POST',
        body: JSON.stringify({
          recipientBusinessId: store.business.id,
          firstMessage: messageDraft.trim()
        })
      });

      const conversation = result?.data?.conversation;

      if (!conversation?.id) {
        throw new Error('The conversation could not be created.');
      }

      navigate(`/messages?businessConversationId=${encodeURIComponent(conversation.id)}`);
    } catch (err) {
      setMessageStatus(err.message || 'Unable to message this business.');
    } finally {
      setMessageBusy(false);
    }
  }

  useEffect(() => {
    let cancelled = false;
    setLoading(true); setError(''); setStore(null);
    apiRequest(`/api/v1/businesses/store/${encodeURIComponent(slug)}`)
      .then(result => { if (!cancelled) setStore(result?.data || null); })
      .catch(err => { if (!cancelled) setError(err.message || 'Unable to load this storefront.'); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [slug, apiRequest]);

  if (loading) return <main className="bb-store-page"><p className="bb-store-state">Loading storefront…</p></main>;
  if (error || !store) return <main className="bb-store-page"><div className="bb-store-state"><h1>Store unavailable</h1><p>{error || 'This business storefront could not be found.'}</p><button onClick={() => navigate('/')}>Back to community</button></div></main>;

  const { business, products = [], resellerListings = [] } = store;
  const items = [
    ...products.map(item => ({ ...item, href: `/products/${encodeURIComponent(item.id)}` })),
    ...resellerListings.map(item => ({
      ...item, title: item.product?.title || 'Product', image: item.product?.images?.[0] || null,
      shortDescription: item.description || item.product?.shortDescription,
      href: `/products/${encodeURIComponent(item.product.id)}?resellerListingId=${encodeURIComponent(item.id)}`,
      price: item.retailPrice
    }))
  ];

  return (
    <main className="bb-store-page">
      <button className="bb-store-back" onClick={() => navigate('/')}>← Back to community</button>
      <header className="bb-store-hero">
        {business.coverUrl && <img className="bb-store-cover" src={mediaUrl(business.coverUrl)} alt="" />}
        <div className="bb-store-identity">
          <div className="bb-store-logo">{business.logoUrl ? <img src={mediaUrl(business.logoUrl)} alt={`${business.name} logo`} /> : business.name.slice(0, 1).toUpperCase()}</div>
          <div><span className="bb-store-kicker">BEBANTU BUSINESS</span><h1>{business.name}</h1><p>{business.description || 'Discover products from this business.'}</p>
            {currentUser && !ownedBusinesses.some(item => item.id === business.id) && ownedBusinesses.some(item => item.status === 'ACTIVE') && <div className="bb-store-connect-actions"><select aria-label="Choose your business" value={selectedBusinessId} onChange={event => setSelectedBusinessId(event.target.value)}>{ownedBusinesses.filter(item => item.id !== business.id && item.status === 'ACTIVE').map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select><button type="button" disabled={connectionBusy || !selectedBusinessId} onClick={requestBusinessConnection}>{connectionBusy ? 'Sending…' : 'Connect businesses'}</button></div>}
            {connectionMessage && <small role="status">{connectionMessage}</small>}

            <div className="bb-store-connect-actions">
              <button
                type="button"
                onClick={() => {
                  if (!currentUser) {
                    navigate('/login');
                    return;
                  }
                  setShowMessageForm(value => !value);
                  setMessageStatus('');
                }}
              >
                {showMessageForm ? 'Close message' : 'Message Business'}
              </button>
            </div>

            {showMessageForm && (
              <form className="bb-store-message-form" onSubmit={startStoreMessage}>
                <textarea
                  aria-label="Your first message to this business"
                  value={messageDraft}
                  onChange={event => setMessageDraft(event.target.value)}
                  placeholder={`Write a message to ${business.name}…`}
                  maxLength={5000}
                  required
                />
                <button type="submit" disabled={messageBusy || !messageDraft.trim()}>
                  {messageBusy ? 'Sending…' : 'Send message'}
                </button>
                {messageStatus && <small role="alert">{messageStatus}</small>}
              </form>
            )}
          </div>
        </div>
      </header>
      <section className="bb-store-catalogue">
        <div className="bb-store-section-heading"><div><span className="bb-store-kicker">THE CATALOGUE</span><h2>Shop this store</h2></div><span>{items.length} {items.length === 1 ? 'item' : 'items'}</span></div>
        {!items.length ? <div className="bb-store-empty"><h3>This store is getting ready</h3><p>Products will appear here when they are available.</p></div> : (
          <div className="bb-store-grid">
            {items.map((item, index) => <a className="bb-store-product" href={item.href} key={`${item.kind}-${item.id}`} onClick={event => { event.preventDefault(); navigate(item.href); }}>
              <div className="bb-store-product-image">{item.image?.url ? <img src={mediaUrl(item.image.url)} alt={item.image.altText || item.title} /> : <span>◇</span>}</div>
              <div className="bb-store-product-copy"><span className="bb-store-product-type">{item.kind === 'RESELLER' ? 'RESELLER PICK' : 'STORE PRODUCT'}</span><h3>{item.title}</h3><p>{item.shortDescription || item.description || 'Explore this product.'}</p><strong>{money(item.price ?? item.variant?.price, item.currency)}</strong></div>
            </a>)}
          </div>
        )}
      </section>
    </main>
  );
}
