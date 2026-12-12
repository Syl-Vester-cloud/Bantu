import React ,{ useEffect, useState } from 'react';
import './StoreManager.css';

export default function StoreManager({
  selectedBusiness,
  apiRequest,
  onBusinessUpdated
}) {
  const [business, setBusiness] = useState(null);
  const [profile, setProfile] = useState({
    name: '',
    description: '',
    logoUrl: '',
    coverUrl: ''
  });
  const [locations, setLocations] = useState([]);
  const [locationForm, setLocationForm] = useState({
    label: '',
    addressLine: '',
    city: '',
    region: '',
    countryCode: '',
    phone: '',
    pickupEnabled: false
  });
  const [editingLocationId, setEditingLocationId] = useState(null);
  const [loading, setLoading] = useState(false);
  const [savingProfile, setSavingProfile] = useState(false);
  const [savingLocation, setSavingLocation] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');

  useEffect(() => {
    if (!selectedBusiness?.id) {
      setBusiness(null);
      setLocations([]);
      return;
    }

    let cancelled = false;

    async function loadStore() {
      setLoading(true);
      setError('');
      setSuccess('');

      try {
        const response = await apiRequest(
          `/api/v1/businesses/${selectedBusiness.id}`
        );

        if (cancelled) return;

        const data = response?.data;

        if (!data) {
          throw new Error('The store details could not be loaded.');
        }

        setBusiness(data);
        setProfile({
          name: data.name || '',
          description: data.description || '',
          logoUrl: data.logoUrl || '',
          coverUrl: data.coverUrl || ''
        });
        setLocations(data.locations || []);
      } catch (err) {
        if (!cancelled) {
          setError(err.message || 'Unable to load your store.');
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }

    loadStore();

    return () => {
      cancelled = true;
    };
  }, [selectedBusiness?.id, apiRequest]);

  function updateProfile(field, value) {
    setProfile(current => ({ ...current, [field]: value }));
  }

  function updateLocation(field, value) {
    setLocationForm(current => ({ ...current, [field]: value }));
  }

  async function saveProfile(event) {
    event.preventDefault();
    setSavingProfile(true);
    setError('');
    setSuccess('');

    try {
      const response = await apiRequest(
        `/api/v1/businesses/${selectedBusiness.id}`,
        {
          method: 'PATCH',
          body: JSON.stringify({
            name: profile.name.trim(),
            description: profile.description,
            logoUrl: profile.logoUrl.trim() || null,
            coverUrl: profile.coverUrl.trim() || null
          })
        }
      );

      const updated = response?.data;

      if (!updated) {
        throw new Error('The store profile was not updated.');
      }

      setBusiness(current => ({ ...current, ...updated }));
      setProfile({
        name: updated.name || '',
        description: updated.description || '',
        logoUrl: updated.logoUrl || '',
        coverUrl: updated.coverUrl || ''
      });

      if (onBusinessUpdated) await onBusinessUpdated();
      setSuccess('Store profile saved successfully.');
    } catch (err) {
      setError(err.message || 'Unable to save your store profile.');
    } finally {
      setSavingProfile(false);
    }
  }

  function resetLocationForm() {
    setEditingLocationId(null);
    setLocationForm({
      label: '',
      addressLine: '',
      city: '',
      region: '',
      countryCode: '',
      phone: '',
      pickupEnabled: false
    });
  }

  function editLocation(location) {
    setEditingLocationId(location.id);
    setLocationForm({
      label: location.label || '',
      addressLine: location.addressLine || '',
      city: location.city || '',
      region: location.region || '',
      countryCode: location.countryCode || '',
      phone: location.phone || '',
      pickupEnabled: Boolean(location.pickupEnabled)
    });
    setError('');
    setSuccess('');
  }

  async function saveLocation(event) {
    event.preventDefault();
    setSavingLocation(true);
    setError('');
    setSuccess('');

    const payload = {
      label: locationForm.label.trim(),
      addressLine: locationForm.addressLine.trim() || null,
      city: locationForm.city.trim() || null,
      region: locationForm.region.trim() || null,
      countryCode: locationForm.countryCode.trim().toUpperCase(),
      phone: locationForm.phone.trim() || null,
      pickupEnabled: locationForm.pickupEnabled
    };

    try {
      const isEditing = Boolean(editingLocationId);
      const path = isEditing
        ? `/api/v1/businesses/${selectedBusiness.id}/locations/${editingLocationId}`
        : `/api/v1/businesses/${selectedBusiness.id}/locations`;

      const response = await apiRequest(path, {
        method: isEditing ? 'PATCH' : 'POST',
        body: JSON.stringify(payload)
      });

      if (!response?.data) {
        throw new Error('The location could not be saved.');
      }

      setLocations(current => {
        if (isEditing) {
          return current.map(item =>
            item.id === editingLocationId ? response.data : item
          );
        }

        return [...current, response.data];
      });

      resetLocationForm();
      setSuccess(isEditing ? 'Location updated.' : 'Location added.');
    } catch (err) {
      setError(err.message || 'Unable to save this location.');
    } finally {
      setSavingLocation(false);
    }
  }

  if (!selectedBusiness) {
    return (
      <div className="store-empty">
        <h2>Select a business</h2>
        <p>Choose a business from the Business Center to manage its store.</p>
      </div>
    );
  }

  if (loading) {
    return <div className="store-loading">Loading your store...</div>;
  }

  if (!business) {
    return (
      <div className="store-empty">
        <h2>Store details unavailable</h2>
        <p>{error || 'We could not load this business.'}</p>
      </div>
    );
  }

  return (
    <div className="store-manager">
      <div className="store-page-heading">
        <div>
          <span className="store-eyebrow">BUSINESS CENTER</span>
          <h2>My Store</h2>
          <p>Manage your storefront identity and business locations.</p>
        </div>
        <span className={`store-status store-status-${business.status?.toLowerCase()}`}>
          {business.status === 'ACTIVE'
            ? 'Approved'
            : business.status === 'SUSPENDED'
              ? 'Suspended'
              : business.status === 'CLOSED'
                ? 'Closed'
                : 'Pending approval'}
        </span>
      </div>

      {error && <div className="store-alert store-alert-error">{error}</div>}
      {success && <div className="store-alert store-alert-success">{success}</div>}

      <form className="store-panel" onSubmit={saveProfile}>
        <div className="store-panel-heading">
          <div>
            <h3>Store identity</h3>
            <p>These details appear on your public business storefront.</p>
          </div>
        </div>

        <div className="store-form-grid">
          <label className="store-field store-field-full">
            <span>Business name</span>
            <input
              value={profile.name}
              onChange={event => updateProfile('name', event.target.value)}
              maxLength={120}
              required
              placeholder="Your business name"
            />
          </label>

          <label className="store-field store-field-full">
            <span>Description</span>
            <textarea
              value={profile.description}
              onChange={event => updateProfile('description', event.target.value)}
              maxLength={2000}
              rows={4}
              placeholder="Tell customers about your business..."
            />
          </label>

          <label className="store-field">
            <span>Logo image URL</span>
            <input
              type="url"
              value={profile.logoUrl}
              onChange={event => updateProfile('logoUrl', event.target.value)}
              placeholder="https://..."
            />
          </label>

          <label className="store-field">
            <span>Cover image URL</span>
            <input
              type="url"
              value={profile.coverUrl}
              onChange={event => updateProfile('coverUrl', event.target.value)}
              placeholder="https://..."
            />
          </label>
        </div>

        <div className="store-form-footer">
          <p>Image uploads will be connected when the media manager is integrated.</p>
          <button type="submit" disabled={savingProfile}>
            {savingProfile ? 'Saving...' : 'Save store details'}
          </button>
        </div>
      </form>

      <section className="store-panel">
        <div className="store-panel-heading">
          <div>
            <h3>Business locations</h3>
            <p>Add the places where your business operates or offers collection.</p>
          </div>
          <span className="store-count">{locations.length} locations</span>
        </div>

        {locations.length > 0 ? (
          <div className="store-location-list">
            {locations.map(location => (
              <article className="store-location-card" key={location.id}>
                <div className="store-location-icon">⌖</div>
                <div className="store-location-info">
                  <h4>{location.label}</h4>
                  <p>
                    {[location.addressLine, location.city, location.region, location.countryCode]
                      .filter(Boolean)
                      .join(', ') || 'No address provided'}
                  </p>
                  {location.phone && <span>{location.phone}</span>}
                  <div className="store-location-tags">
                    {location.pickupEnabled && <span>Customer pickup</span>}
                  </div>
                </div>
                <button
                  type="button"
                  className="store-secondary-button"
                  onClick={() => editLocation(location)}
                >
                  Edit
                </button>
              </article>
            ))}
          </div>
        ) : (
          <div className="store-no-locations">
            <span className="store-no-location-icon">⌖</span>
            <h4>No business locations yet</h4>
            <p>Add your first location to manage your business address and pickup availability.</p>
          </div>
        )}

        <form className="store-location-form" onSubmit={saveLocation}>
          <div className="store-form-subheading">
            <h4>{editingLocationId ? 'Edit location' : 'Add a location'}</h4>
            {editingLocationId && (
              <button type="button" className="store-text-button" onClick={resetLocationForm}>
                Cancel editing
              </button>
            )}
          </div>

          <div className="store-form-grid">
            <label className="store-field">
              <span>Location name</span>
              <input
                value={locationForm.label}
                onChange={event => updateLocation('label', event.target.value)}
                required
                maxLength={80}
                placeholder="e.g. Main branch"
              />
            </label>

            <label className="store-field">
              <span>Phone number</span>
              <input
                value={locationForm.phone}
                onChange={event => updateLocation('phone', event.target.value)}
                placeholder="Business contact number"
              />
            </label>

            <label className="store-field store-field-full">
              <span>Street address</span>
              <input
                value={locationForm.addressLine}
                onChange={event => updateLocation('addressLine', event.target.value)}
                placeholder="Street, building, or area"
              />
            </label>

            <label className="store-field">
              <span>City / Town</span>
              <input
                value={locationForm.city}
                onChange={event => updateLocation('city', event.target.value)}
                placeholder="City or town"
              />
            </label>

            <label className="store-field">
              <span>Province / State / Region</span>
              <input
                value={locationForm.region}
                onChange={event => updateLocation('region', event.target.value)}
                placeholder="Region"
              />
            </label>

            <label className="store-field">
              <span>Country code (2 letters)</span>
              <input
                value={locationForm.countryCode}
                onChange={event => updateLocation('countryCode', event.target.value.toUpperCase())}
                maxLength={2}
                minLength={2}
                required
                placeholder="ZM"
              />
            </label>
          </div>

          <label className="store-checkbox-field">
            <input
              type="checkbox"
              checked={locationForm.pickupEnabled}
              onChange={event => updateLocation('pickupEnabled', event.target.checked)}
            />
            <span>
              <strong>Enable customer pickup</strong>
              <small>Customers can collect eligible orders from this location.</small>
            </span>
          </label>

          <div className="store-form-footer">
            <span />
            <button type="submit" disabled={savingLocation}>
              {savingLocation
                ? 'Saving...'
                : editingLocationId
                  ? 'Update location'
                  : 'Add location'}
            </button>
          </div>
        </form>
      </section>
    </div>
  );
}
