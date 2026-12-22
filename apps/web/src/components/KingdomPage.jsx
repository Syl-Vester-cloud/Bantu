import React, { useEffect, useState } from 'react';
import './KingdomPage.css';

export default function KingdomPage({ kingdomIdentifier, apiRequest, navigate }) {
  const [kingdom, setKingdom] = useState(null);
  const [subjects, setSubjects] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    let cancelled = false;

    async function loadKingdom() {
      setLoading(true);
      setError('');
      try {
        const identifier = encodeURIComponent(kingdomIdentifier);
        const [kingdomResult, subjectsResult] = await Promise.all([
          apiRequest(`/api/v1/kingdoms/${identifier}`),
          apiRequest(`/api/v1/kingdoms/${identifier}/subjects`)
        ]);
        if (cancelled) return;
        setKingdom(kingdomResult?.data?.kingdom || null);
        setSubjects(subjectsResult?.data?.subjects || []);
      } catch (err) {
        if (!cancelled) setError(err.message || 'Unable to load this kingdom.');
      } finally {
        if (!cancelled) setLoading(false);
      }
    }

    loadKingdom();
    return () => { cancelled = true; };
  }, [kingdomIdentifier, apiRequest]);

  if (loading) return <div className="bb-kingdom-page">Loading kingdom…</div>;
  if (error) return <div className="bb-kingdom-page"><p className="bb-kingdom-error">{error}</p></div>;
  if (!kingdom) return <div className="bb-kingdom-page"><p>This kingdom could not be found.</p></div>;

  return (
    <main className="bb-kingdom-page">
      <button type="button" className="bb-kingdom-back" onClick={() => navigate('/kingdoms')}>
        ← Kingdom directory
      </button>

      <section className="bb-kingdom-header">
        <span className="bb-kingdom-eyebrow">BEBANTU KINGDOM</span>
        <h1>{kingdom.name}</h1>
        {kingdom.description && <p>{kingdom.description}</p>}
        {kingdom.countryCode && <span className="bb-kingdom-country">{kingdom.countryCode}</span>}
        {!kingdom.id && <span className="bb-kingdom-community-label">Community-reported kingdom</span>}
      </section>

      <section className="bb-kingdom-section">
        <div className="bb-kingdom-section-heading">
          <h2>King, Queen or Chief</h2>
          <span>{kingdom.leadership?.length || 0}</span>
        </div>
        {kingdom.leadership?.length ? (
          <div className="bb-kingdom-leadership">
            {kingdom.leadership.map((leader) => (
              <article key={leader.id} className="bb-kingdom-leader">
                <span className="bb-kingdom-leader-title">{leader.title}</span>
                <h3>{leader.leaderName}</h3>
                {leader.description && <p>{leader.description}</p>}
                {leader.status === 'VERIFIED' ? (
                  <span className="bb-kingdom-verified-leader" title="Verified against the linked source">♛ <span>Verified {leader.title.toLowerCase()}</span></span>
                ) : <small>Community-submitted · not verified</small>}
                {leader.sourceUrl && <a href={leader.sourceUrl} target="_blank" rel="noreferrer">View source</a>}
              </article>
            ))}
          </div>
        ) : (
          <p className="bb-kingdom-empty">Leadership information has not been added yet.</p>
        )}
      </section>

      <section className="bb-kingdom-section">
        <div className="bb-kingdom-section-heading">
          <div>
            <h2>Kingdom subjects</h2>
            <p>National membership follows citizenship. Public subject listings remain controlled by each member’s profile visibility settings.</p>
          </div>
          <span>{subjects.length}</span>
        </div>
        {subjects.length ? (
          <div className="bb-kingdom-subjects">
            {subjects.map((subject) => (
              <button
                type="button"
                className="bb-kingdom-subject"
                key={subject.id}
                onClick={() => navigate(`/members/${encodeURIComponent(subject.username)}`)}
              >
                <span className="bb-kingdom-subject-avatar">{(subject.displayName || subject.username || '?').charAt(0).toUpperCase()}</span>
                <span className="bb-kingdom-subject-details">
                  <strong>{subject.displayName || subject.username}</strong>
                  <small>@{subject.username}</small>
                </span>
                <span aria-hidden="true">›</span>
              </button>
            ))}
          </div>
        ) : (
          <p className="bb-kingdom-empty">No members have opted into this kingdom directory yet.</p>
        )}
      </section>
    </main>
  );
}
