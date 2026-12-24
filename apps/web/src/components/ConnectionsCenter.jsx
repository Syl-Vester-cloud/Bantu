import React, { useCallback, useEffect, useState } from 'react';
import './ConnectionsCenter.css';

export default function ConnectionsCenter({ apiRequest, navigate }) {
  const [personal, setPersonal] = useState([]);
  const [businesses, setBusinesses] = useState([]);
  const [businessConnections, setBusinessConnections] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setLoading(true); setError('');
    try {
      const [personalResult, businessResult] = await Promise.all([
        apiRequest('/api/v1/connections/personal'),
        apiRequest('/api/v1/businesses/mine')
      ]);
      const owned = Array.isArray(businessResult?.data) ? businessResult.data : [];
      setPersonal(Array.isArray(personalResult?.data) ? personalResult.data : []);
      setBusinesses(owned);
      const connectionResults = await Promise.all(owned.map(item =>
        apiRequest(`/api/v1/connections/business/${encodeURIComponent(item.id)}`)
          .then(result => (result?.data || []).map(row => ({ ...row, ownedBusiness: item })))
          .catch(() => [])
      ));
      const unique = new Map();
      connectionResults.flat().forEach(item => unique.set(item.id, item));
      setBusinessConnections([...unique.values()]);
    } catch (err) { setError(err.message || 'Unable to load connections.'); }
    finally { setLoading(false); }
  }, [apiRequest]);

  useEffect(() => { load(); }, [load]);

  async function personalAction(item, action) {
    try {
      await apiRequest(`/api/v1/connections/personal/${encodeURIComponent(item.id)}`, {
        method: 'PATCH', body: JSON.stringify({ action })
      });
      await load();
    } catch (err) { setError(err.message || 'Unable to update connection.'); }
  }

  async function businessAction(item, action) {
    try {
      await apiRequest(`/api/v1/connections/business/${encodeURIComponent(item.id)}`, {
        method: 'PATCH', body: JSON.stringify({ action })
      });
      await load();
    } catch (err) { setError(err.message || 'Unable to update business connection.'); }
  }

  const incomingPersonal = personal.filter(item => item.status === 'PENDING' && item.direction === 'INCOMING');
  const otherPersonal = personal.filter(item => item.status !== 'PENDING' || item.direction !== 'INCOMING');

  return <main className="bb-center-page bb-connections-page">
    <div className="bb-center-heading"><div><p className="bb-eyebrow">YOUR NETWORK</p><h1>Connections</h1><p>Personal relationships and business relationships are managed separately.</p></div></div>
    {error && <p className="bb-inline-error" role="alert">{error}</p>}
    {loading ? <div className="bb-empty-state">Loading connections…</div> : <>
      <section className="bb-connections-section">
        <div className="bb-connections-heading"><div><p className="bb-eyebrow">PERSONAL</p><h2>People</h2><p>These connections belong to your personal profile only.</p></div></div>
        {incomingPersonal.length > 0 && <div className="bb-connections-list">{incomingPersonal.map(item => <article className="bb-connection-card" key={item.id}><div><strong>{item.member.displayName}</strong><span>@{item.member.username} · Request received</span></div><div className="bb-connection-actions"><button type="button" onClick={() => personalAction(item, 'ACCEPT')}>Accept</button><button type="button" onClick={() => personalAction(item, 'DECLINE')}>Decline</button></div></article>)}</div>}
        {otherPersonal.length > 0 ? <div className="bb-connections-list">{otherPersonal.map(item => <article className="bb-connection-card" key={item.id}><div><strong>{item.member.displayName}</strong><span>@{item.member.username} · {item.status === 'ACCEPTED' ? 'Connected' : 'Request sent'}</span></div><div className="bb-connection-actions">{item.status === 'ACCEPTED' && <button type="button" onClick={() => navigate(`/members/${encodeURIComponent(item.member.username)}`)}>View profile</button>}<button type="button" onClick={() => personalAction(item, 'REMOVE')}>{item.status === 'ACCEPTED' ? 'Remove' : 'Cancel request'}</button></div></article>)}</div> : incomingPersonal.length === 0 ? <p className="bb-connections-empty">No personal connection requests or connections yet.</p> : null}
      </section>

      <section className="bb-connections-section">
        <div className="bb-connections-heading"><div><p className="bb-eyebrow">BUSINESS</p><h2>Business relationships</h2><p>Each business has its own independent connection network.</p></div></div>
        {!businesses.length ? <p className="bb-connections-empty">Create a business to start connecting with other businesses.</p> : !businessConnections.length ? <p className="bb-connections-empty">No business connection requests or connections yet.</p> : <div className="bb-connections-list">{businessConnections.map(item => <article className="bb-connection-card" key={item.id}><div><strong>{item.business.name}</strong><span>{item.ownedBusiness.name} · {item.status.toLowerCase().replaceAll('_', ' ')}</span></div><div className="bb-connection-actions">{item.status === 'PENDING' && item.direction === 'INCOMING' && <><button type="button" onClick={() => businessAction(item, 'ACCEPT')}>Accept</button><button type="button" onClick={() => businessAction(item, 'DECLINE')}>Decline</button></>}{item.status === 'ACCEPTED' && <button type="button" onClick={() => businessAction(item, 'REMOVE')}>Remove</button>}{item.status === 'PENDING' && item.direction === 'OUTGOING' && <button type="button" onClick={() => businessAction(item, 'CANCEL')}>Cancel request</button>}</div></article>)}</div>}
      </section>
    </>}
  </main>;
}

