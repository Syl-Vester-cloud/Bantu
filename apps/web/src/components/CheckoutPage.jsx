
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import './CheckoutPage.css';

const CONFIGURED_PAYMENT_PROVIDER = String(
  import.meta.env.VITE_PAYMENT_MODE || 'mock'
).toLowerCase();

const DEFAULT_PAYMENT_PROVIDER = import.meta.env.PROD
  ? (CONFIGURED_PAYMENT_PROVIDER === 'lipila' ? 'lipila' : 'lenco')
  : CONFIGURED_PAYMENT_PROVIDER;

function money(value, currency) {
  try {
    return new Intl.NumberFormat(undefined, {
      style: 'currency',
      currency
    }).format(Number(value || 0));
  } catch {
    return `${currency || ''} ${Number(value || 0).toFixed(2)}`;
  }
}

export default function CheckoutPage({
  apiRequest,
  navigate,
  currentUser,
  onCartChange
}) {
  const [cart, setCart] = useState(null);
  const [locations, setLocations] = useState({});
  const [choices, setChoices] = useState({});
  const [name, setName] = useState(currentUser?.displayName || '');
  const [email, setEmail] = useState(currentUser?.email || '');
  const [phone, setPhone] = useState('');
  const [country, setCountry] = useState('');
  const [operator, setOperator] = useState('');
  const [paymentProvider, setPaymentProvider] = useState(
    DEFAULT_PAYMENT_PROVIDER
  );
  const [note, setNote] = useState('');

  const [shippingAddress, setShippingAddress] = useState({
    addressLine1: '',
    addressLine2: '',
    city: '',
    region: '',
    postalCode: '',
    countryCode: ''
  });

  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  const [checkoutKey, setCheckoutKey] = useState(
    () => globalThis.crypto?.randomUUID?.() ||
      `bb-${Date.now()}-${Math.random().toString(36).slice(2)}`
  );

  const isMockPayment = paymentProvider === 'mock';
  const isLenco = paymentProvider === 'lenco';
  const isLipila = paymentProvider === 'lipila';

  const load = useCallback(async () => {
    setLoading(true);
    setError('');

    try {
      const result = await apiRequest('/api/v1/cart');
      const nextCart = result?.data || {
        items: [],
        itemCount: 0
      };

      setCart(nextCart);
      onCartChange?.(nextCart.itemCount || 0);

      const sellerIds = [
        ...new Set(
          (nextCart.items || [])
            .filter(
              item =>
                item.product?.kind === 'PHYSICAL' &&
                item.product?.requiresShipping
            )
            .map(item => item.product.originalSeller.businessId)
        )
      ];

      const loaded = {};

      await Promise.all(
        sellerIds.map(async id => {
          const businessResult = await apiRequest(
            `/api/v1/businesses/${encodeURIComponent(id)}/pickup-locations`
          );

          loaded[id] = (
            businessResult?.data?.business?.locations ||
            businessResult?.data?.locations ||
            []
          ).filter(location => location.pickupEnabled);
        })
      );

      setLocations(loaded);

      setChoices(current => {
        const next = { ...current };

        for (const id of sellerIds) {
          const options = loaded[id] || [];

          if (!next[id] || typeof next[id] !== 'object') {
            next[id] = {
              method: 'SELLER_DELIVERY',
              pickupLocationId: options[0]?.id || ''
            };
          }
        }

        return next;
      });
    } catch (err) {
      setError(err.message || 'Unable to prepare checkout.');
    } finally {
      setLoading(false);
    }
  }, [apiRequest, onCartChange]);

  useEffect(() => {
    if (!currentUser) {
      navigate('/login');
      return;
    }

    load();
  }, [currentUser, navigate, load]);

  const items = cart?.items || [];

  const currencies = useMemo(
    () => [
      ...new Set(
        items.map(item => item.pricing?.currency).filter(Boolean)
      )
    ],
    [items]
  );

  const subtotalByCurrency = useMemo(
    () =>
      items.reduce((totals, item) => {
        const code = item.pricing?.currency || 'USD';

        totals[code] =
          (totals[code] || 0) +
          Number(item.pricing?.lineTotal || 0);

        return totals;
      }, {}),
    [items]
  );

  const subtotal =
    currencies.length === 1
      ? subtotalByCurrency[currencies[0]] || 0
      : null;

  const sellerGroups = useMemo(() => {
    const map = new Map();

    for (const item of items) {
      const seller = item.product?.originalSeller;

      if (!seller?.businessId) continue;

      if (!map.has(seller.businessId)) {
        map.set(seller.businessId, {
          id: seller.businessId,
          name: seller.businessName,
          requiresShipping: false
        });
      }

      if (
        item.product?.kind === 'PHYSICAL' &&
        item.product?.requiresShipping
      ) {
        map.get(seller.businessId).requiresShipping = true;
      }
    }

    return [...map.values()];
  }, [items]);

  const unavailable = items.some(
    item =>
      !item.availability?.available ||
      (
        item.availability?.availableQuantity != null &&
        item.quantity > item.availability.availableQuantity
      )
  );

  const currency = currencies[0] || '';

  async function submit(event) {
    event.preventDefault();

    if (submitting) return;

    setError('');

    if (currencies.length !== 1) {
      return setError(
        'Checkout requires one currency. Remove items in other currencies and check out separately.'
      );
    }

    const expectedCurrency =
      country === 'zm'
        ? 'ZMW'
        : country === 'mw'
          ? 'MWK'
          : '';

    if (isLenco && currency !== expectedCurrency) {
      return setError(
        `Select the Lenco country that matches your ${currency} cart, or use a cart in the selected country's currency.`
      );
    }

    if (unavailable) {
      return setError(
        'One or more cart items are unavailable. Return to your cart and resolve them first.'
      );
    }

    if (
      !name.trim() ||
      (
        !isMockPayment &&
        (!phone.trim() ||
          !country ||
          (isLenco && !operator) ||
          (isLipila && country === 'zm' && !operator))
      ) ||
      (isMockPayment && !phone.trim())
    ) {
      return setError(
        isMockPayment
          ? 'Complete your name and contact phone.'
          : 'Complete your name, mobile-money number and country.'
      );
    }

    for (const seller of sellerGroups) {
      if (
        seller.requiresShipping &&
        !['SELLER_DELIVERY', 'STORE_PICKUP'].includes(
          choices[seller.id]?.method || 'SELLER_DELIVERY'
        )
      ) {
        return setError(
          `Choose delivery or pickup for ${seller.name}.`
        );
      }

      if (
        seller.requiresShipping &&
        choices[seller.id]?.method === 'STORE_PICKUP' &&
        !(locations[seller.id] || []).some(
          location =>
            location.id === choices[seller.id]?.pickupLocationId
        )
      ) {
        return setError(
          `Choose an available pickup location for ${seller.name}.`
        );
      }
    }

    const needsDelivery = sellerGroups.some(
      seller =>
        seller.requiresShipping &&
        (choices[seller.id]?.method || 'SELLER_DELIVERY') ===
          'SELLER_DELIVERY'
    );

    if (
      needsDelivery &&
      (
        !shippingAddress.addressLine1.trim() ||
        !shippingAddress.city.trim() ||
        !shippingAddress.countryCode
      )
    ) {
      return setError(
        'Enter the delivery address, city and country for this order.'
      );
    }

    setSubmitting(true);

    try {
      const result = await apiRequest(
        '/api/v1/commerce/checkout',
        {
          method: 'POST',
          headers: {
            'Idempotency-Key': checkoutKey
          },
          body: JSON.stringify({
            customer: {
              name: name.trim(),
              email: email.trim(),
              note: note.trim(),
              shippingAddress: needsDelivery
                ? shippingAddress
                : null
            },

            payment: {
              provider: paymentProvider,
              phone: phone.trim(),
              country,
              operator: (isLenco || isLipila) ? operator : '',
              email: email.trim()
            },

            fulfilment: sellerGroups
              .filter(seller => seller.requiresShipping)
              .map(seller => ({
                businessId: seller.id,
                method:
                  choices[seller.id]?.method ||
                  'SELLER_DELIVERY',
                pickupLocationId:
                  choices[seller.id]?.method === 'STORE_PICKUP'
                    ? choices[seller.id]?.pickupLocationId
                    : null
              }))
          })
        }
      );

      const orderId = result?.data?.orderId;

      if (orderId) {
        if (
          result?.data?.payment?.status === 'SUCCEEDED' ||
          result?.data?.status === 'PAID'
        ) {
          try {
            const cartResult = await apiRequest('/api/v1/cart');

            onCartChange?.(
              cartResult?.data?.itemCount || 0
            );
          } catch {
            // Order confirmation takes priority over refreshing the cart badge.
          }
        }

        navigate(`/orders/${encodeURIComponent(orderId)}`);
      } else {
        throw new Error(
          'Checkout was submitted, but the order reference was not returned. Check your orders before trying again.'
        );
      }
    } catch (err) {
      if (
        [
          'PAYMENTS_NOT_CONFIGURED',
          'LENCO_COLLECTION_FAILED',
          'LIPILA_COLLECTION_FAILED'
        ].includes(err.code)
      ) {
        setCheckoutKey(
          globalThis.crypto?.randomUUID?.() ||
          `bb-${Date.now()}-${Math.random().toString(36).slice(2)}`
        );
      }

      setError(err.message || 'Unable to submit checkout.');
    } finally {
      setSubmitting(false);
    }
  }

  if (!currentUser) return null;

  if (loading) {
    return (
      <main className="bb-checkout-page">
        <div className="bb-checkout-state">
          Preparing your checkout…
        </div>
      </main>
    );
  }

  return (
    <main className="bb-checkout-page">
      <button
        className="bb-checkout-back"
        type="button"
        onClick={() => navigate('/cart')}
      >
        ← Back to cart
      </button>

      <header className="bb-checkout-heading">
        <p>BEBANTU MARKETPLACE</p>
        <h1>Checkout</h1>
        <span>
          Confirm your details and complete payment securely.
        </span>
      </header>

      {error && (
        <div className="bb-checkout-alert" role="alert">
          {error}
        </div>
      )}

      {!items.length ? (
        <section className="bb-checkout-empty">
          <h2>Your cart is empty</h2>
          <p>Add products before starting checkout.</p>
          <button
            type="button"
            onClick={() => navigate('/')}
          >
            Continue shopping
          </button>
        </section>
      ) : (
        <form
          className="bb-checkout-layout"
          onSubmit={submit}
        >
          <div className="bb-checkout-form-column">
            <section className="bb-checkout-panel">
              <div className="bb-checkout-section-title">
                <span>01</span>
                <div>
                  <h2>Customer details</h2>
                  <p>
                    Who should the order be registered to?
                  </p>
                </div>
              </div>

              <label>
                Full name
                <input
                  value={name}
                  onChange={e => setName(e.target.value)}
                  autoComplete="name"
                  maxLength={120}
                  required
                />
              </label>

              <div className="bb-checkout-two-col">
                <label>
                  Email address <small>Optional</small>
                  <input
                    type="email"
                    value={email}
                    onChange={e => setEmail(e.target.value)}
                    autoComplete="email"
                    maxLength={254}
                  />
                </label>

                <label>
                  {isMockPayment
                    ? 'Customer contact phone'
                    : 'Mobile-money phone'}
                  <input
                    value={phone}
                    onChange={e => setPhone(e.target.value)}
                    autoComplete="tel"
                    placeholder={
                      isMockPayment
                        ? 'Customer phone number'
                        : 'e.g. 097…'
                    }
                    maxLength={40}
                    required
                  />
                </label>
              </div>
            </section>

            {sellerGroups.some(
              seller => seller.requiresShipping
            ) && (
              <section className="bb-checkout-panel">
                <div className="bb-checkout-section-title">
                  <span>02</span>
                  <div>
                    <h2>Shipping and collection</h2>
                    <p>
                      Choose how each original seller should fulfil your products.
                    </p>
                  </div>
                </div>

                {sellerGroups
                  .filter(seller => seller.requiresShipping)
                  .map(seller => {
                    const selected = choices[seller.id] || {
                      method: 'SELLER_DELIVERY',
                      pickupLocationId: ''
                    };

                    const pickupOptions =
                      locations[seller.id] || [];

                    return (
                      <div
                        className="bb-checkout-seller-choice"
                        key={seller.id}
                      >
                        <strong>{seller.name}</strong>

                        <label>
                          Fulfilment method
                          <select
                            value={
                              selected.method ||
                              'SELLER_DELIVERY'
                            }
                            onChange={e =>
                              setChoices(current => ({
                                ...current,
                                [seller.id]: {
                                  method: e.target.value,
                                  pickupLocationId:
                                    e.target.value === 'STORE_PICKUP'
                                      ? (
                                          current[seller.id]
                                            ?.pickupLocationId ||
                                          pickupOptions[0]?.id ||
                                          ''
                                        )
                                      : ''
                                }
                              }))
                            }
                          >
                            <option value="SELLER_DELIVERY">
                              Delivery to my address
                            </option>

                            {pickupOptions.length > 0 && (
                              <option value="STORE_PICKUP">
                                Pick up from seller
                              </option>
                            )}
                          </select>
                        </label>

                        {selected.method === 'STORE_PICKUP' &&
                          pickupOptions.length > 0 && (
                            <label>
                              Pickup location
                              <select
                                value={
                                  selected.pickupLocationId || ''
                                }
                                onChange={e =>
                                  setChoices(current => ({
                                    ...current,
                                    [seller.id]: {
                                      ...current[seller.id],
                                      pickupLocationId: e.target.value
                                    }
                                  }))
                                }
                              >
                                {pickupOptions.map(location => (
                                  <option
                                    key={location.id}
                                    value={location.id}
                                  >
                                    {location.label}
                                    {location.addressLine
                                      ? ` · ${location.addressLine}`
                                      : ''}
                                    {location.city
                                      ? ` · ${location.city}`
                                      : ''}
                                    {location.countryCode
                                      ? ` · ${location.countryCode}`
                                      : ''}
                                  </option>
                                ))}
                              </select>
                            </label>
                          )}

                        {selected.method === 'STORE_PICKUP' &&
                          pickupOptions.length > 0 && (
                            <p className="bb-checkout-location-detail">
                              {pickupOptions.find(
                                location =>
                                  location.id ===
                                  selected.pickupLocationId
                              )?.phone
                                ? `Seller contact: ${
                                    pickupOptions.find(
                                      location =>
                                        location.id ===
                                        selected.pickupLocationId
                                    ).phone
                                  }`
                                : 'Pickup details will be confirmed by the seller.'}
                            </p>
                          )}

                        {!pickupOptions.length && (
                          <p className="bb-checkout-policy-note">
                            This seller has not enabled customer pickup. Delivery is available.
                          </p>
                        )}
                      </div>
                    );
                  })}

                {sellerGroups.some(
                  seller =>
                    seller.requiresShipping &&
                    (
                      choices[seller.id]?.method ||
                      'SELLER_DELIVERY'
                    ) === 'SELLER_DELIVERY'
                ) && (
                  <div className="bb-checkout-address">
                    <h3>Delivery address</h3>

                    <label>
                      Address line 1
                      <input
                        value={shippingAddress.addressLine1}
                        onChange={e =>
                          setShippingAddress(current => ({
                            ...current,
                            addressLine1: e.target.value
                          }))
                        }
                        autoComplete="address-line1"
                        maxLength={180}
                        required
                      />
                    </label>

                    <label>
                      Address line 2 <small>Optional</small>
                      <input
                        value={shippingAddress.addressLine2}
                        onChange={e =>
                          setShippingAddress(current => ({
                            ...current,
                            addressLine2: e.target.value
                          }))
                        }
                        autoComplete="address-line2"
                        maxLength={180}
                      />
                    </label>

                    <div className="bb-checkout-two-col">
                      <label>
                        City
                        <input
                          value={shippingAddress.city}
                          onChange={e =>
                            setShippingAddress(current => ({
                              ...current,
                              city: e.target.value
                            }))
                          }
                          autoComplete="address-level2"
                          maxLength={100}
                          required
                        />
                      </label>

                      <label>
                        State / Province / Region
                        <input
                          value={shippingAddress.region}
                          onChange={e =>
                            setShippingAddress(current => ({
                              ...current,
                              region: e.target.value
                            }))
                          }
                          autoComplete="address-level1"
                          maxLength={100}
                        />
                      </label>
                    </div>

                    <div className="bb-checkout-two-col">
                      <label>
                        Postal code <small>Optional</small>
                        <input
                          value={shippingAddress.postalCode}
                          onChange={e =>
                            setShippingAddress(current => ({
                              ...current,
                              postalCode: e.target.value
                            }))
                          }
                          autoComplete="postal-code"
                          maxLength={30}
                        />
                      </label>

                      <label>
                        Country
                        <select
                          value={shippingAddress.countryCode}
                          onChange={e =>
                            setShippingAddress(current => ({
                              ...current,
                              countryCode: e.target.value
                            }))
                          }
                          autoComplete="country"
                          required
                        >
                          <option value="">Choose country</option>
                          <option value="ZM">Zambia</option>
                          <option value="US">United States</option>
                          <option value="MW">Malawi</option>
                          <option value="GB">United Kingdom</option>
                          <option value="ZA">South Africa</option>
                          <option value="OTHER">Other</option>
                        </select>
                      </label>
                    </div>
                  </div>
                )}

                <p className="bb-checkout-policy-note">
                  Shipping is reserved for carrier integration. Its amount is intentionally blank; no delivery charge is being invented during this simulation.
                </p>
              </section>
            )}

            <section className="bb-checkout-panel">
              <div className="bb-checkout-section-title">
                <span>
                  {sellerGroups.some(
                    seller => seller.requiresShipping
                  ) ? '03' : '02'}
                </span>
                <div>
                  <h2>Payment method</h2>
                  <p>Choose how you want to pay.</p>
                </div>
              </div>

              <label>
                Payment provider
                <select
                  value={paymentProvider}
                  onChange={e => {
                    setPaymentProvider(e.target.value);
                    setCountry('');
                    setOperator('');
                  }}
                >
                  {!import.meta.env.PROD && (
                    <option value="mock">
                      Test payment (simulation)
                    </option>
                  )}
                  <option value="lenco">Lenco</option>
                  <option value="lipila">Lipila</option>
                </select>
              </label>

              {isMockPayment ? (
                <p className="bb-checkout-policy-note">
                  Development payment simulation is enabled. After placing the order, choose whether the test payment succeeds, fails or remains pending on the order page. No real money is collected.
                </p>
              ) : (
                <>
                  <p className="bb-checkout-policy-note">
                    {isLenco
                      ? 'Approve the Lenco mobile-money collection request on your phone.'
                      : 'Approve the Lipila mobile-money collection request on your phone.'}
                  </p>

                  <label>
                    Country
                    <select
                      value={country}
                      onChange={e => {
                        setCountry(e.target.value);
                        setOperator('');
                      }}
                      required
                    >
                      <option value="">Choose country</option>
                      <option value="zm">Zambia</option>
                      {isLenco && <option value="mw">Malawi</option>}
                    </select>
                  </label>

                  {(isLenco || (isLipila && country === 'zm')) && (
                    <label>
                      Mobile-money network
                      <select
                        value={operator}
                        onChange={e => setOperator(e.target.value)}
                        required
                        disabled={!country}
                      >
                        <option value="">Choose network</option>
                        {(country === 'zm'
                          ? ['airtel', 'mtn', 'zamtel']
                          : country === 'mw'
                            ? ['airtel', 'tnm']
                            : []
                        ).map(value => (
                          <option key={value} value={value}>
                            {value.toUpperCase()}
                          </option>
                        ))}
                      </select>
                    </label>
                  )}

                  {country && currency && isLenco && (
                    <p className="bb-checkout-policy-note">
                      Your cart is in {currency}. Lenco payment country must match the checkout currency.
                    </p>
                  )}

                  {isLipila && (
                    <p className="bb-checkout-policy-note">
                      Your payment will be processed through Lipila using your cart currency ({currency}).
                    </p>
                  )}
                </>
              )}

              <label>
                Order note <small>Optional</small>
                <textarea
                  value={note}
                  onChange={e => setNote(e.target.value)}
                  maxLength={1000}
                  rows={3}
                  placeholder="Any useful information for the seller"
                />
              </label>
            </section>
          </div>

          <aside className="bb-checkout-summary">
            <h2>Order summary</h2>

            <div className="bb-checkout-summary-items">
              {items.map(item => (
                <div
                  className="bb-checkout-summary-item"
                  key={item.id}
                >
                  <div>
                    <strong>{item.product?.title}</strong>
                    <small>
                      {item.variant?.title} · Qty {item.quantity}
                    </small>
                  </div>
                  <b>
                    {money(
                      item.pricing?.lineTotal,
                      item.pricing?.currency
                    )}
                  </b>
                </div>
              ))}
            </div>

            {Object.entries(subtotalByCurrency).map(
              ([code, amount]) => (
                <div
                  className="bb-checkout-total-row"
                  key={code}
                >
                  <span>Product subtotal ({code})</span>
                  <strong>{money(amount, code)}</strong>
                </div>
              )
            )}

            <div className="bb-checkout-total-row">
              <span>Shipping</span>
              <span className="bb-checkout-blank-amount">—</span>
            </div>

            <div className="bb-checkout-total-row">
              <span>Tax</span>
              <span className="bb-checkout-blank-amount">—</span>
            </div>

            <div className="bb-checkout-grand-total">
              <span>Total due</span>
              <strong>
                {currencies.length === 1
                  ? money(subtotal, currency)
                  : 'Separate checkouts required'}
              </strong>
            </div>

            <p className="bb-checkout-policy-note">
              Shipping and tax are shown for the complete checkout experience. Amounts remain blank until carrier and tax integrations are connected; the checkout total includes products only.
            </p>

            <button
              className="bb-checkout-submit"
              type="submit"
              disabled={
                submitting ||
                unavailable ||
                currencies.length !== 1 ||
                (
                  !isMockPayment &&
                  (
                    !country ||
                    (isLenco && !operator) ||
                    (isLipila && country === 'zm' && !operator) ||
                    (
                      isLenco &&
                      country === 'zm' &&
                      currency !== 'ZMW'
                    ) ||
                    (
                      isLenco &&
                      country === 'mw' &&
                      currency !== 'MWK'
                    )
                  )
                )
              }
            >
              {submitting
                ? 'Submitting order…'
                : isMockPayment
                  ? 'Place test order'
                  : 'Place order and pay'}
            </button>

            <p className="bb-checkout-secure">
              {isMockPayment
                ? 'Test mode only: no real payment is taken.'
                : `Payment is confirmed by ${isLenco ? 'Lenco' : 'Lipila'} on the server. A browser redirect alone never marks an order as paid.`}
            </p>
          </aside>
        </form>
      )}
    </main>
  );
}
