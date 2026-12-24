
import React, { useEffect, useState } from 'react';
import './MemberProfile.css';

function formatOrderAmount(value, currency) {
  try { return new Intl.NumberFormat(undefined, { style: 'currency', currency: currency || 'USD' }).format(Number(value || 0)); }
  catch { return `${currency || ''} ${Number(value || 0).toFixed(2)}`.trim(); }
}

const emptyIdentity = {
  fatherTribeName: '',
  fatherKingdomName: '',
  fatherCountry: '',
  motherTribeName: '',
  motherKingdomName: '',
  motherCountry: ''
};

export default function MemberProfile({ username, currentUser, apiRequest, navigate }) {
  const [profile, setProfile] = useState(null);
  const [identity, setIdentity] = useState(null);
  const [fields, setFields] = useState(emptyIdentity);
  const [primaryKingdomName, setPrimaryKingdomName] = useState('');
  const [citizenshipCountryCode, setCitizenshipCountryCode] = useState('');
  const [kingdomRegistry, setKingdomRegistry] = useState([]);
  const [visibility, setVisibility] = useState('PRIVATE');
  const [directory, setDirectory] = useState(false);
  const [editing, setEditing] = useState(false);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [customerOrders, setCustomerOrders] = useState([]);
  const [ordersLoading, setOrdersLoading] = useState(false);
  const [ordersError, setOrdersError] = useState('');
  const [connection, setConnection] = useState({ status: 'NONE', connectionId: null });
  const [connectionBusy, setConnectionBusy] = useState(false);
  const [ownedBusinesses, setOwnedBusinesses] = useState([]);

  const isOwner = Boolean(profile && currentUser && profile.id === currentUser.id);
  const kingdomChoices = [
    ...new Map([
      ...kingdomRegistry.map((kingdom) => [kingdom.name.toLocaleLowerCase(), kingdom.name]),
      ...[fields.fatherKingdomName, fields.motherKingdomName, primaryKingdomName]
        .filter((name) => name?.trim())
        .map((name) => [name.trim().toLocaleLowerCase(), name.trim()])
    ]).values()
  ];


  async function loadProfile() {
    setLoading(true);
    setError('');

    try {
      const result = await apiRequest(
        `/api/v1/users/${encodeURIComponent(username)}`
      );

      const member = result?.data?.user;
      setProfile(member);
      setIdentity(result?.data?.tribalIdentity || null);
      if (currentUser && member?.id !== currentUser.id) {
        const connectionResult = await apiRequest(`/api/v1/connections/personal/${encodeURIComponent(member.username)}`);
        setConnection(connectionResult?.data || { status: 'NONE', connectionId: null });
      } else {
        setConnection({ status: 'SELF', connectionId: null });
      }

      if (currentUser && member?.id === currentUser.id) {
        const ownResult = await apiRequest('/api/v1/users/me/tribal-identity');
        const ownIdentity = ownResult?.data?.tribalIdentity;

        setIdentity(ownIdentity || null);
        setPrimaryKingdomName(ownIdentity?.primaryKingdomName || '');
        setCitizenshipCountryCode(ownIdentity?.citizenshipCountryCode || '');

        setFields({
          fatherTribeName: ownIdentity?.father?.tribe?.name || '',
          fatherKingdomName: ownIdentity?.father?.kingdom?.name || '',
          fatherCountry: ownIdentity?.father?.country || '',
          motherTribeName: ownIdentity?.mother?.tribe?.name || '',
          motherKingdomName: ownIdentity?.mother?.kingdom?.name || '',
          motherCountry: ownIdentity?.mother?.country || ''
        });

        setVisibility(ownIdentity?.tribalIdentityVisibility || 'PRIVATE');
        setDirectory(Boolean(ownIdentity?.showInKingdomDirectory));
      }
    } catch (err) {
      setError(err.message || 'Unable to load this profile.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadProfile();
    apiRequest('/api/v1/kingdoms?limit=200')
      .then((result) => setKingdomRegistry(result?.data || []))
      .catch(() => setKingdomRegistry([]));
  }, [username, currentUser?.id]);

  useEffect(() => {
    if (!isOwner) { setOwnedBusinesses([]); return undefined; }
    apiRequest('/api/v1/businesses/mine')
      .then(result => setOwnedBusinesses(Array.isArray(result?.data) ? result.data : []))
      .catch(() => setOwnedBusinesses([]));
  }, [isOwner, apiRequest]);

  async function updateConnection(action) {
    if (!connection.connectionId && action === 'REQUEST') {
      setConnectionBusy(true);
      try {
        const result = await apiRequest('/api/v1/connections/personal/request', {
          method: 'POST', body: JSON.stringify({ username: profile.username })
        });
        setConnection({ status: result?.data?.status || 'PENDING_OUTGOING', connectionId: result?.data?.connectionId || null });
      } catch (err) { setError(err.message || 'Unable to send connection request.'); }
      finally { setConnectionBusy(false); }
      return;
    }
    if (!connection.connectionId) return;
    setConnectionBusy(true);
    try {
      const result = await apiRequest(`/api/v1/connections/personal/${encodeURIComponent(connection.connectionId)}`, {
        method: 'PATCH', body: JSON.stringify({ action })
      });
      if (action === 'ACCEPT') setConnection({ ...connection, status: 'ACCEPTED' });
      else if (action === 'DECLINE' || action === 'REMOVE') setConnection({ status: 'NONE', connectionId: null });
      return result;
    } catch (err) { setError(err.message || 'Unable to update this connection.'); }
    finally { setConnectionBusy(false); }
  }

  useEffect(() => {
    if (!isOwner) { setCustomerOrders([]); return undefined; }
    let cancelled = false;
    setOrdersLoading(true);
    setOrdersError('');
    apiRequest('/api/v1/commerce/orders')
      .then((result) => { if (!cancelled) setCustomerOrders(Array.isArray(result?.data) ? result.data : []); })
      .catch((err) => { if (!cancelled) setOrdersError(err.message || 'Your orders could not be loaded.'); })
      .finally(() => { if (!cancelled) setOrdersLoading(false); });
    return () => { cancelled = true; };
  }, [isOwner, username, apiRequest]);

  function updateField(field, value) {
    setFields((previous) => ({
      ...previous,
      [field]: value
    }));
  }

  async function saveIdentity(event) {
    event.preventDefault();
    setSaving(true);
    setError('');
    setMessage('');

    try {
      const result = await apiRequest('/api/v1/users/me/tribal-identity', {
        method: 'PUT',
        body: JSON.stringify({
  ...fields,
  fatherKingdomName: null,
  motherKingdomName: null,
  primaryKingdomName: null,
  citizenshipCountryCode: citizenshipCountryCode.trim().toUpperCase() || null,
  tribalIdentityVisibility: visibility,
  showInKingdomDirectory: directory
})
      });

      setIdentity(result?.data?.tribalIdentity || null);
      setEditing(false);
      setMessage('Your cultural identity settings have been saved.');
      await loadProfile();
    } catch (err) {
      setError(err.message || 'Unable to save your identity.');
    } finally {
      setSaving(false);
    }
  }

  function KingdomLink({ kingdom }) {
  if (!kingdom?.name) return null;

  const destination = kingdom.slug || kingdom.name;

  return (
    <button
      type="button"
      className="bb-kingdom-link"
      onClick={() => navigate(`/kingdoms/${encodeURIComponent(destination)}`)}
    >
      {kingdom.name} <span aria-hidden="true">↗</span>
    </button>
  );
}

  function VerificationLabel({ status }) {
    return (
      <span className="bb-identity-pending">
        {status === 'VERIFIED' ? 'Verified' : 'Self-reported · Not yet verified'}
      </span>
    );
  }

  function IdentityBranch({ label, branch }) {
    const hasInformation = Boolean(
      branch?.tribe || branch?.kingdom || branch?.country
    );

    return (
      <div className="bb-identity-branch">
        <span className="bb-identity-parent">{label}</span>

        {hasInformation ? (
          <>
            {branch.tribe && (
              <div>
                <strong>{branch.tribe.name}</strong>
                <VerificationLabel status={branch.tribe.verificationStatus} />
              </div>
            )}

            {branch.kingdom && (
              <div className="bb-identity-kingdom">
                Kingdom: <KingdomLink kingdom={branch.kingdom} />
                <VerificationLabel status={branch.kingdom.verificationStatus} />
              </div>
            )}

            {branch.country && (
              <span className="bb-identity-country">
                Country: {branch.country}
              </span>
            )}
          </>
        ) : (
          <span className="bb-identity-empty">Not provided</span>
        )}
      </div>
    );
  }

  function IdentityInput({ id, label, value, onChange, placeholder }) {
    return (
      <>
        <label htmlFor={id}>{label}</label>
        <input
          id={id}
          type="text"
          maxLength={140}
          value={value}
          onChange={(event) => onChange(event.target.value)}
          placeholder={placeholder}
        />
      </>
    );
  }

  if (loading) return <div className="bb-profile-state">Loading profile…</div>;

  if (error && !profile) {
    return (
      <div className="bb-profile-state">
        <p>{error}</p>
        <button type="button" onClick={() => navigate('/')}>Return home</button>
      </div>
    );
  }

  if (!profile) return null;

  return (
    <section className="bb-member-profile">
      <button className="bb-profile-back" type="button" onClick={() => navigate('/')}>
        ← Back to community
      </button>

      <header className="bb-member-hero">
        <div className="bb-member-avatar">
          {(profile.displayName || profile.username || 'B').charAt(0).toUpperCase()}
        </div>

        <div className="bb-member-heading">
          <p className="bb-eyebrow">BEBANTU MEMBER</p>
          <h1>{profile.displayName || profile.username}</h1>
          <span>@{profile.username}</span>
        </div>

        {isOwner ? <span className="bb-owner-label">Your profile</span> : currentUser && profile.username && (
          <div className="bb-profile-connection-actions">
            {connection.status === 'NONE' && <button className="bb-profile-connect-button" type="button" disabled={connectionBusy} onClick={() => updateConnection('REQUEST')}>{connectionBusy ? 'Sending…' : 'Connect'}</button>}
            {connection.status === 'PENDING_OUTGOING' && <button className="bb-profile-connect-button" type="button" disabled={connectionBusy} onClick={() => updateConnection('REMOVE')}>Request sent · Cancel</button>}
            {connection.status === 'PENDING_INCOMING' && <><button className="bb-profile-connect-button" type="button" disabled={connectionBusy} onClick={() => updateConnection('ACCEPT')}>Accept request</button><button className="bb-profile-connect-secondary" type="button" disabled={connectionBusy} onClick={() => updateConnection('DECLINE')}>Decline</button></>}
            {connection.status === 'ACCEPTED' && <button className="bb-profile-connect-secondary" type="button" disabled={connectionBusy} onClick={() => updateConnection('REMOVE')}>Connected · Remove</button>}
            <button className="bb-member-message-button" type="button" onClick={() => navigate(`/messages?to=${encodeURIComponent(profile.username)}`)} aria-label={`Message ${profile.displayName || profile.username}`} title="Message">
              <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M21 11.5a8.4 8.4 0 0 1-9 8.5 9.5 9.5 0 0 1-4-.9L3 21l1.9-4.5A8.2 8.2 0 0 1 3 11.5 8.5 8.5 0 0 1 12 3a8.5 8.5 0 0 1 9 8.5Z"/></svg>
            </button>
          </div>
        )}
      </header>

      {isOwner && (
        <section className="bb-profile-panel bb-customer-orders-panel">
          <div className="bb-profile-panel-heading">
            <div><p className="bb-eyebrow">YOUR SHOPPING</p><h2>My orders</h2><p>Track purchases, payments and deliveries from your account.</p></div>
            <button className="bb-profile-edit" type="button" onClick={() => navigate('/orders')}>View all orders <span aria-hidden="true">↗</span></button>
          </div>
          {ordersLoading ? <p className="bb-orders-profile-state">Loading your orders…</p> : ordersError ? <p className="bb-profile-error" role="alert">{ordersError}</p> : customerOrders.length ? (
            <div className="bb-profile-orders-list">
              {customerOrders.slice(0, 3).map((item) => (
                <button className="bb-profile-order-card" type="button" key={item.id} onClick={() => navigate(`/orders/${encodeURIComponent(item.id)}`)}>
                  <span><strong>{item.orderNumber || 'Order'}</strong><small>{new Date(item.createdAt).toLocaleDateString()} · {(item.items || []).length} item line(s)</small></span>
                  <span className="bb-profile-order-meta"><strong>{formatOrderAmount(item.grandTotal, item.currency)}</strong><small>{String(item.status || '').replaceAll('_', ' ')}</small></span>
                  <span className="bb-profile-order-arrow" aria-hidden="true">›</span>
                </button>
              ))}
            </div>
          ) : <div className="bb-profile-orders-empty"><p>You haven't placed an order yet.</p><button type="button" onClick={() => navigate('/business')}>Explore businesses</button></div>}
        </section>
      )}

      {isOwner && ownedBusinesses.length > 0 && (
        <section className="bb-profile-panel bb-profile-businesses-panel">
          <div className="bb-profile-panel-heading"><div><p className="bb-eyebrow">YOUR BUSINESS IDENTITY</p><h2>My businesses</h2><p>Your storefronts remain separate from your personal profile and connections.</p></div></div>
          <div className="bb-profile-business-links">
            {ownedBusinesses.map(business => <button type="button" key={business.id} onClick={() => navigate(`/stores/${encodeURIComponent(business.slug)}`)}><strong>{business.name}</strong><span>Visit storefront ↗</span></button>)}
          </div>
        </section>
      )}

      {isOwner && <button type="button" className="bb-kingdom-directory-link" onClick={() => navigate('/connections')}>Manage my connections ↗</button>}

      <section className="bb-profile-panel">
        <div className="bb-profile-panel-heading">
          <div>
            <p className="bb-eyebrow">CULTURAL HERITAGE</p>
            <h2>Tribal identity</h2>
            <p>Your identity through your parents' tribes.</p>
          </div>

          {isOwner && (
            <button
              className="bb-profile-edit"
              type="button"
              onClick={() => {
                setEditing((value) => !value);
                setMessage('');
                setError('');
              }}
            >
              {editing ? 'Cancel' : 'Edit identity'}
            </button>
          )}
        </div>

        {error && <p className="bb-profile-error" role="alert">{error}</p>}
        {message && <p className="bb-profile-success" role="status">{message}</p>}

        {editing && isOwner ? (
          <form className="bb-identity-form" onSubmit={saveIdentity}>
            <h3>Father's side</h3>

            <IdentityInput
              id="father-tribe"
              label="Father's tribe"
              value={fields.fatherTribeName}
              onChange={(value) => updateField('fatherTribeName', value)}
              placeholder="Enter father's tribe"
            />

            <IdentityInput
              id="father-country"
              label="Father's country"
              value={fields.fatherCountry}
              onChange={(value) => updateField('fatherCountry', value)}
              placeholder="e.g. Zambia"
            />

            <h3>Mother's side</h3>

            <IdentityInput
              id="mother-tribe"
              label="Mother's tribe"
              value={fields.motherTribeName}
              onChange={(value) => updateField('motherTribeName', value)}
              placeholder="Enter mother's tribe"
            />

            <IdentityInput
              id="mother-country"
              label="Mother's country"
              value={fields.motherCountry}
              onChange={(value) => updateField('motherCountry', value)}
              placeholder="e.g. Zambia"
            />
<div className="bb-identity-field">
  <label htmlFor="citizenship-country">Your citizenship (national kingdom)</label>
  <input
    id="citizenship-country"
    type="text"
    inputMode="text"
    maxLength={2}
    autoCapitalize="characters"
    value={citizenshipCountryCode}
    onChange={(event) => setCitizenshipCountryCode(event.target.value.toUpperCase())}
    placeholder="Two-letter country code, e.g. US or ZM"
    aria-describedby="citizenship-help"
  />
  <small id="citizenship-help">Your citizenship determines your national kingdom. Enter the two-letter ISO country code (for example, US for United States or ZM for Zambia). Your current country of residence does not change this.</small>
</div>
            <p className="bb-identity-notice">
              Your entries are self-reported. They are not official or verified
              kingdom records. You can update them later.
            </p>

            <label htmlFor="identity-visibility">
              Who can see your tribal identity?
            </label>

            <select
              id="identity-visibility"
              value={visibility}
              onChange={(event) => setVisibility(event.target.value)}
            >
              <option value="PRIVATE">Only me</option>
              <option value="CONNECTIONS">My connections</option>
              <option value="PUBLIC">Everyone</option>
            </select>

            <label className="bb-directory-option">
              <input
                type="checkbox"
                checked={directory}
                onChange={(event) => setDirectory(event.target.checked)}
              />
              Allow my profile to appear in kingdom subject directories
            </label>

            <button className="bb-profile-save" type="submit" disabled={saving}>
              {saving ? 'Saving…' : 'Save identity settings'}
            </button>
          </form>
        ) : identity ? (
          <>
            <div className="bb-identity-grid">
              <IdentityBranch label="Father's side" branch={identity.father} />
              <IdentityBranch label="Mother's side" branch={identity.mother} />
            </div>

            <div className="bb-affiliations">
              <h3>My kingdom</h3>

              {identity.primaryKingdomName || identity.kingdomAffiliations?.[0]?.name ? (
                <div className="bb-affiliation-list">
                  <div>
                    <KingdomLink kingdom={{ name: identity.primaryKingdomName || identity.kingdomAffiliations?.[0]?.name }} />
                    <span className="bb-identity-pending">One selected kingdom</span>
                  </div>
                </div>
              ) : (
                <p>No kingdom affiliations provided yet.</p>
              )}
            </div>
          </>
        ) : (
          <p className="bb-identity-private">
            This member has chosen not to share their tribal identity.
          </p>
        )}
        <button
          type="button"
          className="bb-kingdom-directory-link"
          onClick={() => navigate('/kingdoms')}
        >
          Explore the kingdom directory <span aria-hidden="true">↗</span>
        </button>
      </section>
    </section>
  );
}
