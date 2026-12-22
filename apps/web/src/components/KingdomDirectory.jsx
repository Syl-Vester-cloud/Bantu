import React, { useEffect, useState } from 'react';
import './KingdomDirectory.css';

export default function KingdomDirectory({ apiRequest, navigate, currentUser }) {
  const [search, setSearch] = useState('');
  const [kingdoms, setKingdoms] = useState([]);
  const [tribes, setTribes] = useState([]);
  const [nationalLeaders, setNationalLeaders] = useState([]);
  const [activeTab, setActiveTab] = useState('kingdoms');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    let cancelled = false;
    const controller = new AbortController();

    async function loadKingdoms() {
      setLoading(true);
      setError('');
      try {
        const query = search.trim()
          ? `?search=${encodeURIComponent(search.trim())}&limit=200`
          : '?limit=200';
        const [result, tribeResult, leaderResult] = await Promise.all([
          apiRequest(`/api/v1/kingdoms${query}`, { signal: controller.signal }),
          apiRequest(`/api/v1/kingdoms/tribes${query}`, { signal: controller.signal }),
          apiRequest(`/api/v1/kingdoms/national-leaders${query}`, { signal: controller.signal })
        ]);
        if (!cancelled) {
          setKingdoms(result?.data || []);
          setTribes(tribeResult?.data || []);
          setNationalLeaders(leaderResult?.data || []);
        }
      } catch (err) {
        if (!cancelled && err.name !== 'AbortError') {
          setError(err.message || 'Unable to load kingdoms.');
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }

    loadKingdoms();
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [search, apiRequest]);

  return (
    <main className="bb-kingdom-directory">
      <header className="bb-kingdom-directory-hero">
        <span className="bb-kingdom-directory-eyebrow">OUR HERITAGE · OUR COMMUNITIES</span>
        <h1>African heritage</h1>
        <p>Explore kingdoms, tribes and peoples across Africa. This is a growing community registry, not a claim that every people or tradition has already been catalogued.</p>
        <label className="bb-kingdom-search">
          <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m16 16 5 5"/></svg>
          <input
            type="search"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder="Search kingdom names"
            aria-label="Search kingdom names"
          />
          {search && <button type="button" onClick={() => setSearch('')} aria-label="Clear search">×</button>}
        </label>
      </header>

      <section className="bb-kingdom-directory-results" aria-live="polite">
        <div className="bb-kingdom-directory-heading">
          <div>
            <h2>{search ? 'Search results' : 'Explore heritage'}</h2>
            <p>{loading ? 'Searching the registry…' : activeTab === 'kingdoms' ? `${kingdoms.length} kingdoms` : activeTab === 'tribes' ? `${tribes.length} tribes and peoples` : `${nationalLeaders.length} verified national leaders`}</p>
          </div>
          <button type="button" className="bb-kingdom-directory-profile-link" onClick={() => currentUser?.username ? navigate(`/members/${encodeURIComponent(currentUser.username)}`) : navigate('/login')}>My heritage</button>
        </div>

        <div className="bb-kingdom-tabs" role="tablist" aria-label="Heritage categories">
          <button type="button" role="tab" aria-selected={activeTab === 'kingdoms'} className={activeTab === 'kingdoms' ? 'is-active' : ''} onClick={() => setActiveTab('kingdoms')}>Kingdoms</button>
          <button type="button" role="tab" aria-selected={activeTab === 'tribes'} className={activeTab === 'tribes' ? 'is-active' : ''} onClick={() => setActiveTab('tribes')}>Tribes &amp; peoples</button>
          <button type="button" role="tab" aria-selected={activeTab === 'leaders'} className={activeTab === 'leaders' ? 'is-active' : ''} onClick={() => setActiveTab('leaders')}>National leaders</button>
        </div>
        {error && <p className="bb-kingdom-directory-error" role="alert">{error}</p>}
        {loading ? (
          <div className="bb-kingdom-directory-empty">Loading African heritage registry…</div>
        ) : activeTab === 'kingdoms' && kingdoms.length ? (
          <div className="bb-kingdom-directory-grid">
            {kingdoms.map((kingdom) => (
              <button
                type="button"
                className="bb-kingdom-directory-card"
                key={kingdom.id || kingdom.name.toLocaleLowerCase()}
                onClick={() => navigate(`/kingdoms/${encodeURIComponent(kingdom.slug || kingdom.name)}`)}
              >
                <span className="bb-kingdom-card-mark" aria-hidden="true">♛</span>
                <span className="bb-kingdom-card-copy">
                  <strong>{kingdom.name}</strong>
                  <small>{kingdom.subjectCount || 0} {kingdom.subjectCount === 1 ? 'visible subject' : 'visible subjects'}</small>
                  {kingdom.registryStatus === 'VERIFIED' ? <em className="is-verified">Registry verified</em> : <em>Community registry · not verified</em>}
                  {kingdom.countryCode && <small>{kingdom.countryCode}</small>}
                </span>
                <span className="bb-kingdom-card-arrow" aria-hidden="true">↗</span>
              </button>
            ))}
          </div>
        ) : activeTab === 'tribes' && tribes.length ? (
          <div className="bb-kingdom-directory-grid">
            {tribes.map((tribe) => (
              <article className="bb-kingdom-directory-card bb-tribe-card" key={tribe.id}>
                <span className="bb-kingdom-card-mark" aria-hidden="true">✦</span>
                <span className="bb-kingdom-card-copy">
                  <strong>{tribe.name}</strong>
                  <small>{tribe.countryCode || 'Africa'}</small>
                  <em>{tribe.registryStatus === 'VERIFIED' ? 'Registry verified' : 'Community registry · not verified'}</em>
                  {tribe.kingdom?.name && <small>Associated kingdom: {tribe.kingdom.name}</small>}
                </span>
              </article>
            ))}
          </div>
        ) : activeTab === 'leaders' && nationalLeaders.length ? (
          <div className="bb-kingdom-directory-grid">
            {nationalLeaders.map((leader) => (
              <article className="bb-kingdom-directory-card bb-tribe-card" key={leader.id} role="button" tabIndex={0} onClick={() => navigate(`/kingdoms/${encodeURIComponent(leader.countryCode)}`)} onKeyDown={(event) => { if (event.key === 'Enter' || event.key === ' ') navigate(`/kingdoms/${encodeURIComponent(leader.countryCode)}`); }}>
                <span className="bb-kingdom-card-mark" aria-hidden="true">♛</span>
                <span className="bb-kingdom-card-copy">
                  <strong>{leader.leaderName}</strong>
                  <small>{leader.officeTitle} · {leader.countryName}</small>
                  <em className="is-verified">♛✓ Verified King/Queen badge</em>
                  <a href={leader.sourceUrl} target="_blank" rel="noreferrer">View official source</a>
                </span>
              </article>
            ))}
          </div>
        ) : (
          <div className="bb-kingdom-directory-empty">
            <span aria-hidden="true">♛</span>
            <strong>{search ? 'No matching entries yet' : 'The directory is growing'}</strong>
            <p>{search ? 'Try another spelling or search term.' : 'Community submissions and source-backed records will expand this registry over time.'}</p>
          </div>
        )}
      </section>
    </main>
  );
}
