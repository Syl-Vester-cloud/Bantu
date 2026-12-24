import React, { useCallback, useEffect, useState } from 'react';
import './BusinessCenter.css';
import StoreManager from './StoreManager';
import ProductManager from './ProductManager';
import BusinessOrders from './BusinessOrders';
import InventoryManager from './InventoryManager';

class StoreManagerErrorBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { error: null };
  }

  static getDerivedStateFromError(error) {
    return { error };
  }

  componentDidCatch(error, info) {
    console.error('StoreManager runtime error:', error, info);
  }

  render() {
    if (this.state.error) {
      return (
        <div style={{ padding: 24, color: '#b42318', overflowWrap: 'anywhere' }}>
          <h2>Store Manager error</h2>
          <pre style={{ whiteSpace: 'pre-wrap' }}>
            {this.state.error.stack || this.state.error.message}
          </pre>
        </div>
      );
    }
    return this.props.children;
  }
}

const sections = [
  { id: 'overview', label: 'Overview', icon: '⌂', description: 'Your business performance and activity at a glance.' },
  { id: 'store', label: 'My Store', icon: '▣', description: 'Manage your storefront, business details and locations.' },
  { id: 'products', label: 'Products', icon: '◇', description: 'Create, edit and manage your product listings.' },
  { id: 'inventory', label: 'Inventory', icon: '▤', description: 'Manage stock, product variants and stock locations.' },
  { id: 'orders', label: 'Orders', icon: '▧', description: 'View and manage customer orders.' },
  { id: 'fulfilment', label: 'Fulfilment', icon: '⇢', description: 'Coordinate deliveries, collections and fulfilment.' },
  { id: 'resellers', label: 'Resellers', icon: '♧', description: 'Manage reseller relationships and reseller listings.' },
  { id: 'earnings', label: 'Earnings', icon: '◈', description: 'Track business earnings and transactions.' },
  { id: 'reports', label: 'Reports', icon: '▥', description: 'Understand sales and business performance.' },
  { id: 'settings', label: 'Settings', icon: '⚙', description: 'Manage your business preferences and configuration.' }
];

const statusDetails = {
  DRAFT: ['Pending approval', 'Your application is awaiting manual review.', 'pending'],
  ACTIVE: ['Approved', 'Your business is approved to publish product posts and stories.', 'approved'],
  SUSPENDED: ['Suspended', 'Product publishing is currently unavailable.', 'suspended'],
  CLOSED: ['Closed', 'This business is closed.', 'closed']
};

export default function BusinessCenter({ apiRequest, navigate }) {
  const [businesses, setBusinesses] = useState([]);
  const [selectedBusinessId, setSelectedBusinessId] = useState('');
  const [activeSection, setActiveSection] = useState('overview');
  const [showRegistration, setShowRegistration] = useState(false);
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [resellerListings, setResellerListings] = useState([]);
  const [resellerLoading, setResellerLoading] = useState(false);
  const [editingListingId, setEditingListingId] = useState('');
  const [editRetailPrice, setEditRetailPrice] = useState('');
  const [editDescription, setEditDescription] = useState('');
  const [listingSaving, setListingSaving] = useState(false);
  const [sharingListingId, setSharingListingId] = useState('');

  const loadBusinesses = useCallback(async () => {
    setLoading(true);
    setError('');

    try {
      const result = await apiRequest('/api/v1/businesses/mine');
      const items = Array.isArray(result?.data) ? result.data : [];
      console.log(items,"items in business")
      setBusinesses(items);
      setSelectedBusinessId(current =>
        items.some(item => item.id === current) ? current : (items[0]?.id || '')
      );
    } catch (err) {
      setError(err.message || 'Unable to load your businesses.');
    } finally {
      setLoading(false);
    }
  }, [apiRequest]);

  useEffect(() => {
    loadBusinesses();
  }, [loadBusinesses]);

  const selectedBusiness = businesses.find(
    business => business.id === selectedBusinessId
  );

  const loadResellerListings = useCallback(async () => {
    setResellerLoading(true);
    try {
      const result = await apiRequest('/api/v1/products/reseller-listings/mine');
      setResellerListings(Array.isArray(result?.data) ? result.data : []);
    } catch (err) {
      setError(err.message || 'Unable to load your reseller listings.');
    } finally {
      setResellerLoading(false);
    }
  }, [apiRequest]);

  useEffect(() => {
    if (activeSection === 'resellers') loadResellerListings();
  }, [activeSection, loadResellerListings]);

  function beginListingEdit(listing) {
    setEditingListingId(listing.id);
    setEditRetailPrice(listing.retailPrice);
    setEditDescription(listing.description || '');
  }

  async function saveListingEdit(listingId) {
    setListingSaving(true);
    setError('');
    setMessage('');
    try {
      await apiRequest(`/api/v1/products/reseller-listings/${listingId}`, {
        method: 'PATCH',
        body: JSON.stringify({ retailPrice: editRetailPrice, description: editDescription })
      });
      setEditingListingId('');
      await loadResellerListings();
      setMessage('Your reseller listing changes have been saved. They have not been published as a new feed post.');
    } catch (err) {
      setError(err.message || 'Unable to save this reseller listing.');
    } finally {
      setListingSaving(false);
    }
  }

  async function shareListingToFeed(listing) {
    setSharingListingId(listing.id);
    setError('');
    setMessage('');
    try {
      await apiRequest('/api/v1/posts', {
        method: 'POST',
        body: JSON.stringify({
          type: 'POST',
          productId: listing.productId,
          resellerListingId: listing.id,
          body: listing.description?.trim() || `Available from ${listing.business?.name || 'my business'}.`,
          audience: 'PUBLIC'
        })
      });
      await loadResellerListings();
      setMessage(listing.isSharedToFeed ? 'Your existing feed post has been updated.' : 'Your reseller listing has been shared to the feed.');
    } catch (err) {
      setError(err.message || 'Unable to share this listing to the feed.');
    } finally {
      setSharingListingId('');
    }
  }

  const approvedCount = businesses.filter(b => b.status === 'ACTIVE').length;
  const pendingCount = businesses.filter(b => b.status === 'DRAFT').length;
  const currentSection = sections.find(item => item.id === activeSection) || sections[0];

  async function handleSubmit(event) {
    event.preventDefault();

    if (!name.trim() || submitting) return;

    setSubmitting(true);
    setError('');
    setMessage('');

    try {
      const result = await apiRequest('/api/v1/businesses', {
        method: 'POST',
        body: JSON.stringify({
          name: name.trim(),
          description: description.trim()
        })
      });

      const created = result?.data?.business;

      if (created) {
        setBusinesses(current => [created, ...current]);
        setSelectedBusinessId(created.id);
      } else {
        await loadBusinesses();
      }

      setName('');
      setDescription('');
      setShowRegistration(false);
      setActiveSection('overview');
      setMessage('Your business is active. You can now manage products and accept customer orders.');
    } catch (err) {
      setError(err.message || 'Unable to submit your application.');
    } finally {
      setSubmitting(false);
    }
  }

  function selectSection(section) {
    setActiveSection(section);
    setMobileMenuOpen(false);
    setError('');
  }

  function renderRegistration() {
    return (
      <section className="bb-business-panel bb-registration-panel">
        <div className="bb-business-panel-heading">
          <div>
            <span className="bb-business-kicker">GET STARTED</span>
            <h2>Register a business</h2>
            <p>Start with a few details. You can complete your business profile later.</p>
          </div>
          <button
            className="bb-business-text-button"
            type="button"
            onClick={() => setShowRegistration(false)}
          >
            Cancel
          </button>
        </div>

        <form className="bb-business-form" onSubmit={handleSubmit}>
          <label htmlFor="bb-business-name">Business name</label>
          <input
            id="bb-business-name"
            value={name}
            onChange={event => setName(event.target.value)}
            placeholder="Enter your business name"
            maxLength={120}
            required
          />

          <label htmlFor="bb-business-description">
            Short description <span>(optional)</span>
          </label>
          <textarea
            id="bb-business-description"
            value={description}
            onChange={event => setDescription(event.target.value)}
            placeholder="What does your business do?"
            maxLength={2000}
            rows={4}
          />

          <p className="bb-business-form-note">
Your business becomes active after registration in the current launch setup. You can then manage your catalogue and publish product posts and stories.
          </p>

          <button className="bb-business-primary" type="submit" disabled={submitting || !name.trim()}>
            {submitting ? 'Submitting…' : 'Submit business application'}
          </button>
        </form>
      </section>
    );
  }

  function renderOverview() {
    return (
      <>
        <div className="bb-business-welcome">
          <div>
            <span className="bb-business-kicker">YOUR BUSINESS WORKSPACE</span>
            <h1>Business overview</h1>
            <p>Manage your business and everything connected to it, all in one place.</p>
          </div>
          <button className="bb-business-primary" onClick={() => setShowRegistration(true)} type="button">
            + Add a business
          </button>
        </div>

        <div className="bb-business-stat-grid">
          <article className="bb-business-stat">
            <span className="bb-stat-icon">▣</span>
            <span className="bb-stat-label">My businesses</span>
            <strong>{businesses.length}</strong>
            <small>Registered businesses</small>
          </article>
          <article className="bb-business-stat">
            <span className="bb-stat-icon">✓</span>
            <span className="bb-stat-label">Approved</span>
            <strong>{approvedCount}</strong>
            <small>Active businesses</small>
          </article>
          <article className="bb-business-stat">
            <span className="bb-stat-icon">◷</span>
            <span className="bb-stat-label">Pending review</span>
            <strong>{pendingCount}</strong>
            <small>Awaiting approval</small>
          </article>
        </div>

        <section className="bb-business-panel">
          <div className="bb-business-panel-heading">
            <div>
              <h2>Your businesses</h2>
              <p>Select a business to manage its activities.</p>
            </div>
            <button className="bb-business-text-button" type="button" onClick={() => setShowRegistration(true)}>
              + Register another
            </button>
          </div>

          {businesses.length === 0 ? (
            <div className="bb-business-empty">
              <span className="bb-business-empty-icon">▣</span>
              <h3>Your business journey starts here</h3>
              <p>Register your first business to create your storefront and manage your products.</p>
              <button className="bb-business-primary" type="button" onClick={() => setShowRegistration(true)}>
                Register your business
              </button>
            </div>
          ) : (
            <div className="bb-business-list">
              {businesses.map(business => {
                const [label, explanation, statusClass] =
                  statusDetails[business.status] || statusDetails.DRAFT;

                return (
                  <button
                    type="button"
                    key={business.id}
                    className={`bb-business-card ${selectedBusinessId === business.id ? 'selected' : ''}`}
                    onClick={() => setSelectedBusinessId(business.id)}
                  >
                    <span className="bb-business-avatar">▣</span>
                    <span className="bb-business-card-info">
                      <strong>{business.name}</strong>
                      <small>{explanation}</small>
                    </span>
                    <span className={`bb-business-status ${statusClass}`}>{label}</span>
                    <span className="bb-business-card-arrow">›</span>
                  </button>
                );
              })}
            </div>
          )}
        </section>

        {selectedBusiness && (
          <section className="bb-business-panel">
            <div className="bb-business-panel-heading">
              <div>
                <span className="bb-business-kicker">SELECTED BUSINESS</span>
                <h2>{selectedBusiness.name}</h2>
                <p>{selectedBusiness.description || 'No business description added yet.'}</p>
              </div>
              <span className={`bb-business-status ${statusDetails[selectedBusiness.status]?.[2] || 'pending'}`}>
                {statusDetails[selectedBusiness.status]?.[0] || 'Pending approval'}
              </span>
            </div>

            {selectedBusiness.status === 'ACTIVE' ? (
              <div className="bb-business-notice approved">
                Your business is approved. Product publishing is enabled for this business.
              </div>
            ) : (
              <div className="bb-business-notice pending">
                Your business is not yet approved. You can prepare your business information, but product posts and product stories remain unavailable until approval.
              </div>
            )}

            <div className="bb-business-quick-links">
              <button type="button" onClick={() => selectSection('store')}>Manage store <span>→</span></button>
              <button type="button" onClick={() => selectSection('products')}>Manage products <span>→</span></button>
              <button type="button" onClick={() => selectSection('orders')}>View orders <span>→</span></button>
            </div>
          </section>
        )}
      </>
    );
  }

  function renderResellers() {
    return (
      <>
        <div className="bb-business-welcome">
          <div>
            <span className="bb-business-kicker">YOUR RESELLER CATALOG</span>
            <h1>Reseller listings</h1>
            <p>Save and customize products here. Share to your feed only when you are ready.</p>
          </div>
          <button className="bb-business-text-button" type="button" onClick={loadResellerListings}>Refresh listings</button>
        </div>
        {resellerLoading ? <div className="bb-business-loading">Loading reseller listings…</div> : resellerListings.length === 0 ? (
          <section className="bb-business-panel"><div className="bb-business-empty"><h3>No reseller listings yet</h3><p>Open a product that allows reselling and choose “Resell this product”. Your saved listing will appear here.</p><button className="bb-business-primary" type="button" onClick={() => navigate('/')}>Discover products</button></div></section>
        ) : (
          <div className="bb-reseller-listings">
            {resellerListings.map(listing => (
              <article className="bb-business-panel bb-reseller-listing" key={listing.id}>
                <div className="bb-reseller-listing-main">
                  {listing.product?.images?.[0]?.url ? <img src={listing.product.images[0].url} alt={listing.product.images[0].altText || listing.product.title} /> : <div className="bb-reseller-image-placeholder">◇</div>}
                  <div className="bb-reseller-listing-info">
                    <h2>{listing.product?.title || 'Product'}</h2>
                    <p>{listing.variant?.title || 'Standard option'} · Original seller: {listing.product?.business?.name || 'Original business'}</p>
                    <strong>{listing.currency} {listing.retailPrice}</strong>
                    <small>Reseller business: {listing.business?.name || 'Business not selected'} · {listing.isSharedToFeed ? 'Shared to feed' : 'Not yet shared'}</small>
                  </div>
                </div>
                {editingListingId === listing.id ? (
                  <div className="bb-reseller-edit-form">
                    <label>Resale price ({listing.currency})</label>
                    <input value={editRetailPrice} onChange={event => setEditRetailPrice(event.target.value)} inputMode="decimal" />
                    <label>Your product description</label>
                    <textarea value={editDescription} onChange={event => setEditDescription(event.target.value)} rows={3} maxLength={5000} />
                    <div className="bb-reseller-actions"><button type="button" className="bb-business-primary" disabled={listingSaving} onClick={() => saveListingEdit(listing.id)}>{listingSaving ? 'Saving…' : 'Save changes'}</button><button type="button" className="bb-business-text-button" onClick={() => setEditingListingId('')}>Cancel</button></div>
                  </div>
                ) : (
                  <>
                    {listing.description && <p className="bb-reseller-description">{listing.description}</p>}
                    <div className="bb-reseller-actions"><button type="button" className="bb-business-text-button" onClick={() => beginListingEdit(listing)}>Edit listing</button><button type="button" className="bb-business-primary" disabled={sharingListingId === listing.id || listing.status !== 'ACTIVE' || listing.business?.status !== 'ACTIVE'} onClick={() => shareListingToFeed(listing)}>{sharingListingId === listing.id ? 'Sharing…' : listing.isSharedToFeed ? 'Update Feed Post' : 'Share to Feed'}</button></div>
                  </>
                )}
              </article>
            ))}
          </div>
        )}
      </>
    );
  }

  function renderModulePlaceholder() {
    return (
      <section className="bb-business-panel bb-module-placeholder">
        <span className="bb-module-icon">{currentSection.icon}</span>
        <span className="bb-business-kicker">BUSINESS MANAGEMENT</span>
        <h2>{currentSection.label}</h2>
        <p>{currentSection.description}</p>
        {selectedBusiness ? (
          <div className="bb-business-selected-context">
            Managing: <strong>{selectedBusiness.name}</strong>
          </div>
        ) : (
          <div className="bb-business-notice pending">
            Register a business first to use this section.
          </div>
        )}
        <p className="bb-module-coming-soon">
          This module will be connected to the business management system as we build out its real functionality.
        </p>
        <button className="bb-business-text-button" type="button" onClick={() => selectSection('overview')}>
          ← Back to overview
        </button>
      </section>
    );
  }

  return (
    <div className="bb-business-center">
      <header className="bb-business-topbar">
        <button className="bb-business-brand" type="button" onClick={() => selectSection('overview')}>
          <span className="bb-business-brand-mark">B</span>
          <span>Bebantu <small>BUSINESS CENTER</small></span>
        </button>

        <div className="bb-business-topbar-actions">
          {businesses.length > 0 && (
            <select
              aria-label="Select business"
              className="bb-business-selector"
              value={selectedBusinessId}
              onChange={event => setSelectedBusinessId(event.target.value)}
            >
              {businesses.map(business => (
                <option key={business.id} value={business.id}>{business.name}</option>
              ))}
            </select>
          )}
          {selectedBusiness?.slug && selectedBusiness.status === 'ACTIVE' && (
            <button className="bb-business-community-link" type="button" onClick={() => navigate(`/stores/${encodeURIComponent(selectedBusiness.slug)}`)}>
              View Store ↗
            </button>
          )}
          <button className="bb-business-community-link" type="button" onClick={() => navigate('/')}>
            Back to community
          </button>
        </div>

        <button
          className="bb-business-mobile-menu"
          type="button"
          onClick={() => setMobileMenuOpen(open => !open)}
          aria-label="Toggle business navigation"
        >
          ☰
        </button>
      </header>

      <div className="bb-business-layout">
        <aside className={`bb-business-sidebar ${mobileMenuOpen ? 'open' : ''}`}>
          <div className="bb-business-sidebar-label">WORKSPACE</div>
          <nav aria-label="Business management">
            {sections.map(section => (
              <button
                key={section.id}
                type="button"
                className={`bb-business-nav-item ${activeSection === section.id ? 'active' : ''}`}
                onClick={() => selectSection(section.id)}
              >
                <span className="bb-business-nav-icon">{section.icon}</span>
                <span>{section.label}</span>
                {activeSection === section.id && <span className="bb-business-nav-indicator" />}
              </button>
            ))}
          </nav>
          <div className="bb-business-sidebar-footer">
            <span>BUSINESS TOOLS</span>
            <p>One place to manage your Bebantu business.</p>
          </div>
        </aside>

        <main className="bb-business-main">
          {error && <div className="bb-business-alert error" role="alert">{error}</div>}
          {message && <div className="bb-business-alert success" role="status">{message}</div>}

          {loading ? (
            <div className="bb-business-loading">Loading your business workspace…</div>
          ) : showRegistration ? (
            renderRegistration()
          ) : activeSection === 'overview' ? (
            renderOverview()
          ) : activeSection === 'store' ? (
            <StoreManagerErrorBoundary>
              <StoreManager
                selectedBusiness={selectedBusiness}
                apiRequest={apiRequest}
                onBusinessUpdated={loadBusinesses}
              />
            </StoreManagerErrorBoundary>
          ) : activeSection === 'products' ? (
            <ProductManager
              selectedBusiness={selectedBusiness}
              apiRequest={apiRequest}
            />
          ) : activeSection === 'inventory' ? (
            <InventoryManager business={selectedBusiness} apiRequest={apiRequest} />
          ) : activeSection === 'resellers' ? (
            renderResellers()
          ) : activeSection === 'orders' || activeSection === 'fulfilment' ? (
            <BusinessOrders
              apiRequest={apiRequest}
              business={selectedBusiness}
              mode={activeSection}
            />
          ) : (
            <>
              <div className="bb-business-welcome">
                <div>
                  <span className="bb-business-kicker">BUSINESS WORKSPACE</span>
                  <h1>{currentSection.label}</h1>
                  <p>{currentSection.description}</p>
                </div>
                <button type="button" className="bb-business-text-button" onClick={() => navigate('/connections')}>Business connections ↗</button>
              </div>
              {renderModulePlaceholder()}
            </>
          )}
        </main>
      </div>
    </div>
  );
}
