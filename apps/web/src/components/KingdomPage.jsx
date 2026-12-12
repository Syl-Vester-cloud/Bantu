
import React, { useEffect, useState } from 'react';
import './KingdomPage.css';

export default function KingdomPage({
  kingdomIdentifier,
  apiRequest,
  navigate
}) {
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
        if (!cancelled) {
          setError(err.message || 'Unable to load this kingdom.');
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }

    loadKingdom();

    return () => {
      cancelled = true;
    };
  }, [kingdomIdentifier, apiRequest]);

  if (loading) {
    return <div className="bb-kingdom-page">Loading kingdom...</div>;
  }

  if (error) {
    return (
      <div className="bb-kingdom-page">
        <p className="bb-kingdom-error">{error}</p>
      </div>
    );
  }

  if (!kingdom) {
    return (
      <div className="bb-kingdom-page">
        <p>This kingdom could not be found.</p>
      </div>
    );
  }

  return (
    <main className="bb-kingdom-page">
      <button
        type="button"
        className="bb-kingdom-back"
        onClick={() => navigate('/')}
      >
        ← Back to Bebantu
      </button>

      <section className="bb-kingdom-header">
        <span className="bb-kingdom-eyebrow">BEBANTU KINGDOM</span>
        <h1>{kingdom.name}</h1>
        {kingdom.countryCode && (
          <p>{kingdom.countryCode}</p>
        )}
      </section>

      <section className="bb-kingdom-section">
        <h2>King, Queen or Chief</h2>

        {kingdom.leadership?.length > 0 ? (
          <div className="bb-kingdom-leadership">
            {kingdom.leadership.map((leader) => (
              <article key={leader.id} className="bb-kingdom-leader">
                <span className="bb-kingdom-leader-title">
                  {leader.title}
                </span>
                <h3>{leader.leaderName}</h3>
                {leader.description && <p>{leader.description}</p>}
              </article>
            ))}
          </div>
        ) : (
          <p className="bb-kingdom-empty">
            No leadership information has been added yet.
          </p>
        )}
      </section>

      <section className="bb-kingdom-section">
        <div className="bb-kingdom-section-heading">
          <h2>Kingdom Subjects</h2>
          <span>{subjects.length}</span>
        </div>

        {subjects.length > 0 ? (
          <div className="bb-kingdom-subjects">
            {subjects.map((subject) => (
              <button
                type="button"
                className="bb-kingdom-subject"
                key={subject.id}
                onClick={() => navigate(
                  `/members/${encodeURIComponent(subject.username)}`
                )}
              >
                <span className="bb-kingdom-subject-avatar">
                  {(subject.displayName || subject.username || '?')
                    .charAt(0)
                    .toUpperCase()}
                </span>

                <span className="bb-kingdom-subject-details">
                  <strong>{subject.displayName || subject.username}</strong>
                  <small>@{subject.username}</small>
                </span>

                <span aria-hidden="true">›</span>
              </button>
            ))}
          </div>
        ) : (
          <p className="bb-kingdom-empty">
            No members have joined this kingdom directory yet.
          </p>
        )}
      </section>
    </main>
  );
}
