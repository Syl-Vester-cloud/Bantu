
import React, { useEffect, useState } from 'react';
import './MemberProfile.css';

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
  const [visibility, setVisibility] = useState('PRIVATE');
  const [directory, setDirectory] = useState(false);
  const [editing, setEditing] = useState(false);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');

  const isOwner = Boolean(profile && currentUser && profile.id === currentUser.id);
  const kingdomChoices = [
  ...new Map(
    [fields.fatherKingdomName, fields.motherKingdomName]
      .map((name) => name.trim())
      .filter(Boolean)
      .map((name) => [name.toLocaleLowerCase(), name])
  ).values()
];

const selectedPrimaryKingdom =
  kingdomChoices.find(
    (name) =>
      name.toLocaleLowerCase() ===
      primaryKingdomName.trim().toLocaleLowerCase()
  ) || '';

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

      if (currentUser && member?.id === currentUser.id) {
        const ownResult = await apiRequest('/api/v1/users/me/tribal-identity');
        const ownIdentity = ownResult?.data?.tribalIdentity;

        setIdentity(ownIdentity || null);
        setPrimaryKingdomName(ownIdentity?.primaryKingdomName || '');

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
  }, [username, currentUser?.id]);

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
  primaryKingdomName:
    kingdomChoices.length > 1
      ? selectedPrimaryKingdom || null
      : kingdomChoices[0] || null,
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
          <button className="bb-member-message-button" type="button" onClick={() => navigate(`/messages?to=${encodeURIComponent(profile.username)}`)} aria-label={`Message ${profile.displayName || profile.username}`} title="Message">
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M21 11.5a8.4 8.4 0 0 1-9 8.5 9.5 9.5 0 0 1-4-.9L3 21l1.9-4.5A8.2 8.2 0 0 1 3 11.5 8.5 8.5 0 0 1 12 3a8.5 8.5 0 0 1 9 8.5Z"/></svg>
          </button>
        )}
      </header>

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
              id="father-kingdom"
              label="Father's kingdom"
              value={fields.fatherKingdomName}
              onChange={(value) => updateField('fatherKingdomName', value)}
              placeholder="Enter father's kingdom"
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
              id="mother-kingdom"
              label="Mother's kingdom"
              value={fields.motherKingdomName}
              onChange={(value) => updateField('motherKingdomName', value)}
              placeholder="Enter mother's kingdom"
            />

            <IdentityInput
              id="mother-country"
              label="Mother's country"
              value={fields.motherCountry}
              onChange={(value) => updateField('motherCountry', value)}
              placeholder="e.g. Zambia"
            />
{kingdomChoices.length > 1 && (
  <div className="bb-identity-field">
    <label htmlFor="primary-kingdom">
      Choose your primary kingdom
    </label>

    <select
      id="primary-kingdom"
      value={selectedPrimaryKingdom}
      onChange={(event) =>
        setPrimaryKingdomName(event.target.value)
      }
      required
    >
      <option value="">Select your primary kingdom</option>

      {kingdomChoices.map((kingdom) => (
        <option key={kingdom} value={kingdom}>
          {kingdom}
        </option>
      ))}
    </select>

    <small>
      Your other parental kingdom remains part of your heritage.
    </small>
  </div>
)}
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
              <h3>Kingdom affiliations</h3>

              {identity.kingdomAffiliations?.length ? (
                <div className="bb-affiliation-list">
                  {identity.kingdomAffiliations.map((kingdom, index) => (
                    <div key={kingdom.id || kingdom.name || index}>
                      <KingdomLink kingdom={kingdom} />
                      <VerificationLabel status={kingdom.verificationStatus} />
                    </div>
                  ))}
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
      </section>
    </section>
  );
}
