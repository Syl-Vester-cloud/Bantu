import React, { useEffect, useMemo, useState } from 'react';
import './BusinessDiscovery.css';

const API_URL = import.meta.env.VITE_API_URL || 'http://localhost:4000';
function mediaUrl(url) {
  if (!url) return '';
  return /^https?:\/\//i.test(url) ? url : `${API_URL}${url.startsWith('/') ? '' : '/'}${url}`;
}

export default function BusinessDiscovery({ apiRequest, navigate, currentUser }) {
  const [businesses, setBusinesses] = useState([]);
  const [searchOpen, setSearchOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [selected, setSelected] = useState(null);
  const [store, setStore] = useState(null);
  const [profileLoading, setProfileLoading] = useState(false);

  useEffect(() => {
    let cancelled = false;
    const timer = setTimeout(async () => {
      setLoading(true);
      try {
        const params = new URLSearchParams({ limit: '36' });
        if (query.trim()) params.set('search', query.trim());
        const result = await apiRequest(`/api/v1/businesses/discover?${params.toString()}`);
        if (!cancelled) { setBusinesses(result?.data || []); setError(''); }
      } catch (err) {
        if (!cancelled) setError(err.message || 'Businesses could not be loaded.');
      } finally { if (!cancelled) setLoading(false); }
    }, query.trim() ? 220 : 0);
    return () => { cancelled = true; clearTimeout(timer); };
  }, [query, apiRequest]);

  async function openBusiness(business) {
    setSelected(business); setStore(null); setProfileLoading(true);
    try {
      const result = await apiRequest(`/api/v1/businesses/store/${encodeURIComponent(business.slug)}`);
      setStore(result?.data || null);
    } catch { setStore(null); }
    finally { setProfileLoading(false); }
  }

  const previewItems = useMemo(() => {
    if (!store) return [];
    return [
      ...(store.products || []).map(item => ({ id: item.id, title: item.title, image: item.images?.[0]?.url, price: item.variants?.[0]?.price, currency: item.currency })),
      ...(store.resellerListings || []).map(item => ({ id: item.id, title: item.product?.title || 'Product', image: item.product?.images?.[0]?.url, price: item.retailPrice, currency: item.currency }))
    ].slice(0, 4);
  }, [store]);

  function messageBusiness() {
    if (!currentUser) { navigate('/login'); return; }
    if (!selected?.ownerUsername) return;
    navigate(`/messages?to=${encodeURIComponent(selected.ownerUsername)}`);
  }

  return <main className="bb-discovery-page">
    <header className="bb-discovery-heading">
      <div><span className="bb-discovery-eyebrow">THE BEBANTU MARKETPLACE</span><h1>Discover businesses</h1><p>Find brands, independent sellers and stores from across the community.</p></div>
      <div className="bb-discovery-header-actions">
        <button type="button" className="bb-discovery-my-business" onClick={() => navigate(currentUser ? '/business-center' : '/login')}>
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 21h18M5 21V7l7-4 7 4v14M9 21v-5h6v5M9 9h.01M15 9h.01M9 12h.01M15 12h.01"/></svg>
          <span>{currentUser ? 'My Business' : 'Start a Business'}</span>
        </button>
        <button type="button" className="bb-discovery-search-trigger" onClick={() => setSearchOpen(true)} aria-label="Search businesses" title="Search businesses"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="10.8" cy="10.8" r="6.8"/><path d="m16 16 5 5"/></svg></button>
      </div>
    </header>

    {searchOpen && <div className="bb-business-search-backdrop" role="presentation" onMouseDown={event => { if (event.target === event.currentTarget) setSearchOpen(false); }}>
      <section className="bb-business-search-dialog" role="dialog" aria-modal="true" aria-label="Search businesses">
        <div className="bb-business-search-field"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="10.8" cy="10.8" r="6.8"/><path d="m16 16 5 5"/></svg><input autoFocus type="search" value={query} onChange={event => setQuery(event.target.value)} placeholder="Search business names…" aria-label="Search business names"/><button type="button" onClick={() => { setSearchOpen(false); setQuery(''); }} aria-label="Close search">×</button></div>
        <p>Search active businesses by name. Select a result to preview its profile.</p>
        {query.trim() && <div className="bb-business-search-results">{loading ? <span>Searching…</span> : businesses.length ? businesses.slice(0, 6).map(item => <button type="button" key={item.id} onClick={() => { setSearchOpen(false); openBusiness(item); }}><span className="bb-business-avatar">{item.logoUrl ? <img src={mediaUrl(item.logoUrl)} alt=""/> : item.name.slice(0, 1).toUpperCase()}</span><span><strong>{item.name}</strong><small>{item.description || 'Bebantu business'}</small></span><span className="bb-business-result-arrow">›</span></button>) : <span>No matching businesses found.</span>}</div>}
      </section>
    </div>}

    <div className="bb-discovery-section-title"><div><h2>Explore the community</h2><p>Businesses to discover</p></div><span>{businesses.length} {businesses.length === 1 ? 'business' : 'businesses'}</span></div>
    {error && <p className="bb-discovery-error" role="alert">{error}</p>}
    {loading ? <div className="bb-discovery-loading">Finding businesses…</div> : businesses.length ? <div className="bb-business-grid">{businesses.map(business => <button type="button" className="bb-business-card" key={business.id} onClick={() => openBusiness(business)}>
      <span className="bb-business-card-cover">{business.coverUrl ? <img src={mediaUrl(business.coverUrl)} alt=""/> : <span className="bb-business-cover-mark">B</span>}</span>
      <span className="bb-business-card-logo">{business.logoUrl ? <img src={mediaUrl(business.logoUrl)} alt=""/> : business.name.slice(0, 1).toUpperCase()}</span>
      <span className="bb-business-card-copy"><strong>{business.name}</strong><small>{business.description || 'Discover this Bebantu business.'}</small><span className="bb-business-card-meta">{business.productCount || 0} products <span>View profile <b>↗</b></span></span></span>
    </button>)}</div> : <div className="bb-discovery-empty"><span className="bb-discovery-empty-icon">⌕</span><h3>{query ? 'No businesses found' : 'Your business community is growing'}</h3><p>{query ? 'Try another business name.' : 'New businesses will appear here as sellers join Bebantu.'}</p>{!query && currentUser && <button type="button" onClick={() => navigate('/business-center')}>Manage your business</button>}</div>}

    {selected && <div className="bb-business-profile-backdrop" role="presentation" onMouseDown={event => { if (event.target === event.currentTarget) setSelected(null); }}>
      <section className="bb-business-profile-modal" role="dialog" aria-modal="true" aria-label={`${selected.name} business profile`}>
        <button className="bb-business-profile-close" type="button" onClick={() => setSelected(null)} aria-label="Close business profile">×</button>
        <div className="bb-business-profile-cover">{selected.coverUrl && <img src={mediaUrl(selected.coverUrl)} alt=""/>}</div>
        <div className="bb-business-profile-content">
          <div className="bb-business-profile-logo">{selected.logoUrl ? <img src={mediaUrl(selected.logoUrl)} alt={`${selected.name} logo`}/> : selected.name.slice(0, 1).toUpperCase()}</div>
          <span className="bb-discovery-eyebrow">BEBANTU BUSINESS</span><h2>{selected.name}</h2>
          <p>{selected.description || 'Discover products and connect with this business on Bebantu.'}</p>
          <div className="bb-business-profile-actions"><button type="button" className="bb-business-visit" onClick={() => { setSelected(null); navigate(`/stores/${encodeURIComponent(selected.slug)}`); }}>Visit store</button><button type="button" className="bb-business-message" onClick={messageBusiness} disabled={!selected.ownerUsername}>Message</button></div>
          <div className="bb-business-profile-products"><div><h3>Featured products</h3><span>{store ? `${previewItems.length} shown` : ''}</span></div>
            {profileLoading ? <p className="bb-discovery-muted">Loading business profile…</p> : previewItems.length ? <div className="bb-business-preview-grid">{previewItems.map(item => <button type="button" key={item.id} onClick={() => { setSelected(null); navigate(`/stores/${encodeURIComponent(selected.slug)}`); }}><span>{item.image ? <img src={mediaUrl(item.image)} alt=""/> : '◇'}</span><strong>{item.title}</strong></button>)}</div> : <p className="bb-discovery-muted">No products are available yet.</p>}
          </div>
        </div>
      </section>
    </div>}
  </main>;
}
