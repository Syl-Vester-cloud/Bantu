import React, { useCallback, useEffect, useMemo, useState } from 'react';

export default function MessagingCenter({ apiRequest, currentUser, navigate }) {
  const [activeTab, setActiveTab] = useState('social');

  const [socialConversations, setSocialConversations] = useState([]);
  const [businessConversations, setBusinessConversations] = useState([]);
  const [businesses, setBusinesses] = useState([]);

  const [selectedSocial, setSelectedSocial] = useState(null);
  const [selectedBusiness, setSelectedBusiness] = useState(null);
  const [messages, setMessages] = useState([]);

  const [recipient, setRecipient] = useState(
    () => new URLSearchParams(window.location.search).get('to') || ''
  );
  const [firstMessage, setFirstMessage] = useState('');
  const [senderBusinessId, setSenderBusinessId] = useState('');
  const [recipientType, setRecipientType] = useState('person');
  const [businessSearch, setBusinessSearch] = useState('');
  const [businessResults, setBusinessResults] = useState([]);
  const [chosenRecipientBusiness, setChosenRecipientBusiness] = useState(null);

  const [draft, setDraft] = useState('');
  const [loading, setLoading] = useState(true);
  const [messagesLoading, setMessagesLoading] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const selected = activeTab === 'social' ? selectedSocial : selectedBusiness;

  const loadSocialConversations = useCallback(async () => {
    const result = await apiRequest('/api/v1/messages/conversations');
    const items = result?.data?.conversations || [];
    setSocialConversations(items);
    return items;
  }, [apiRequest]);

  const loadBusinessConversations = useCallback(async () => {
    const result = await apiRequest('/api/v1/messages/business/conversations');
    const items = result?.data?.conversations || [];
    setBusinessConversations(items);
    return items;
  }, [apiRequest]);

  const loadBusinesses = useCallback(async () => {
    try {
      const result = await apiRequest('/api/v1/businesses/mine');
      setBusinesses(result?.data?.businesses || []);
    } catch (err) {
      setError(err.message);
    }
  }, [apiRequest]);

  const loadAllConversations = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      await Promise.all([
        loadSocialConversations(),
        loadBusinessConversations(),
        loadBusinesses()
      ]);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }, [loadSocialConversations, loadBusinessConversations, loadBusinesses]);

  const loadMessages = useCallback(async (conversation, type) => {
    if (!conversation?.id) return;

    setMessagesLoading(true);
    setError('');

    try {
      const base = type === 'business'
        ? '/api/v1/messages/business/conversations'
        : '/api/v1/messages/conversations';

      const result = await apiRequest(
        `${base}/${encodeURIComponent(conversation.id)}/messages`
      );

      setMessages(result?.data?.messages || []);
    } catch (err) {
      setError(err.message);
      setMessages([]);
    } finally {
      setMessagesLoading(false);
    }
  }, [apiRequest]);

  useEffect(() => {
    loadAllConversations();
  }, [loadAllConversations]);

  useEffect(() => {
    if (selected) {
      loadMessages(selected, activeTab);
    } else {
      setMessages([]);
    }
  }, [selected?.id, activeTab, loadMessages]);

  useEffect(() => {
    const refresh = (event) => {
      const conversationId = event.detail?.conversationId;

      if (activeTab === 'social') {
        loadSocialConversations();
        if (!conversationId || conversationId === selectedSocial?.id) {
          if (selectedSocial) loadMessages(selectedSocial, 'social');
        }
      } else {
        loadBusinessConversations();
        if (!conversationId || conversationId === selectedBusiness?.id) {
          if (selectedBusiness) loadMessages(selectedBusiness, 'business');
        }
      }
    };

    window.addEventListener('bebantu:message', refresh);
    return () => window.removeEventListener('bebantu:message', refresh);
  }, [
    activeTab,
    selectedSocial,
    selectedBusiness,
    loadSocialConversations,
    loadBusinessConversations,
    loadMessages
  ]);

  const searchBusinesses = useCallback(async (value) => {
    setBusinessSearch(value);
    setChosenRecipientBusiness(null);

    if (value.trim().length < 2) {
      setBusinessResults([]);
      return;
    }

    try {
      const result = await apiRequest(
        `/api/v1/businesses/discover?search=${encodeURIComponent(value.trim())}`
      );
      setBusinessResults(result?.data?.businesses || []);
    } catch (err) {
      setError(err.message);
    }
  }, [apiRequest]);

  async function startSocialConversation(event) {
    event.preventDefault();
    setBusy(true);
    setError('');

    try {
      const result = await apiRequest('/api/v1/messages/conversations', {
        method: 'POST',
        body: JSON.stringify({
          recipientUsername: recipient.trim(),
          firstMessage: firstMessage.trim()
        })
      });

      const conversation = result?.data?.conversation;
      setRecipient('');
      setFirstMessage('');
      await loadSocialConversations();

      if (conversation) {
        setSelectedSocial(conversation);
        setActiveTab('social');
      }
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function startBusinessConversation(event) {
    event.preventDefault();
    setBusy(true);
    setError('');

    try {
      const payload = {
        senderBusinessId: senderBusinessId || null,
        firstMessage: firstMessage.trim()
      };

      if (recipientType === 'business') {
        if (!chosenRecipientBusiness?.id) {
          throw new Error('Choose a business to message.');
        }
        payload.recipientBusinessId = chosenRecipientBusiness.id;
      } else {
        if (!recipient.trim()) {
          throw new Error('Enter the member username.');
        }
        payload.recipientUsername = recipient.trim();
      }

      const result = await apiRequest('/api/v1/messages/business/conversations', {
        method: 'POST',
        body: JSON.stringify(payload)
      });

      const conversation = result?.data?.conversation;

      setRecipient('');
      setFirstMessage('');
      setBusinessSearch('');
      setBusinessResults([]);
      setChosenRecipientBusiness(null);

      await loadBusinessConversations();

      if (conversation) {
        setSelectedBusiness(conversation);
        setActiveTab('business');
      }
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function sendMessage(event) {
    event.preventDefault();
    if (!draft.trim() || !selected) return;

    setBusy(true);
    setError('');

    try {
      const base = activeTab === 'business'
        ? '/api/v1/messages/business/conversations'
        : '/api/v1/messages/conversations';

      const payload = { body: draft.trim() };

      if (activeTab === 'business' && senderBusinessId) {
        payload.businessId = senderBusinessId;
      }

      const result = await apiRequest(
        `${base}/${encodeURIComponent(selected.id)}/messages`,
        {
          method: 'POST',
          body: JSON.stringify(payload)
        }
      );

      if (result?.data?.message) {
        setMessages((items) => [...items, result.data.message]);
      }

      setDraft('');

      if (activeTab === 'business') {
        await loadBusinessConversations();
      } else {
        await loadSocialConversations();
      }
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function respondToRequest(action) {
    if (!selectedSocial) return;

    setBusy(true);
    setError('');

    try {
      await apiRequest(
        `/api/v1/messages/conversations/${encodeURIComponent(selectedSocial.id)}/${action}`,
        { method: 'POST' }
      );

      await loadSocialConversations();

      setSelectedSocial((current) => ({
        ...current,
        status: action === 'accept' ? 'ACCEPTED' : 'DECLINED'
      }));
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  const otherMember = (conversation) =>
    conversation?.members?.find((member) => member.id !== currentUser?.id);

  const getBusinessIdentity = (conversation) => {
    if (!conversation) return null;

    const ownedIds = businesses.map((business) => business.id);

    if (
      conversation.initiatedByBusiness &&
      ownedIds.includes(conversation.initiatedByBusiness.id)
    ) {
      return conversation.initiatedByBusiness;
    }

    if (
      conversation.recipientBusiness &&
      ownedIds.includes(conversation.recipientBusiness.id)
    ) {
      return conversation.recipientBusiness;
    }

    return conversation.initiatedByBusiness || conversation.recipientBusiness || null;
  };

  const getBusinessCounterpart = (conversation) => {
    if (!conversation) return null;

    const ownedIds = businesses.map((business) => business.id);

    if (
      conversation.initiatedByBusiness &&
      !ownedIds.includes(conversation.initiatedByBusiness.id)
    ) {
      return conversation.initiatedByBusiness;
    }

    if (
      conversation.recipientBusiness &&
      !ownedIds.includes(conversation.recipientBusiness.id)
    ) {
      return conversation.recipientBusiness;
    }

    return null;
  };

  const conversationCount = useMemo(
    () => ({
      social: socialConversations.length,
      business: businessConversations.length
    }),
    [socialConversations.length, businessConversations.length]
  );

  function openSocialConversation(conversation) {
    setSelectedSocial(conversation);
  }

  function openBusinessConversation(conversation) {
    setSelectedBusiness(conversation);

    const identity = getBusinessIdentity(conversation);
    setSenderBusinessId(identity?.id || '');
  }

  function renderSocialConversation(conversation) {
    const person = otherMember(conversation);
    const name = person?.displayName || person?.username || 'Member';

    return (
      <div
        key={conversation.id}
        className={`bb-conversation-row bb-message-list-item ${
          selectedSocial?.id === conversation.id ? 'selected' : ''
        }`}
      >
        {person?.username ? (
          <a
            className="bb-avatar bb-conversation-profile-link"
            href={`/members/${encodeURIComponent(person.username)}`}
            onClick={(event) => {
              event.stopPropagation();
              if (navigate) {
                event.preventDefault();
                navigate(`/members/${encodeURIComponent(person.username)}`);
              }
            }}
            aria-label={`View ${name}'s profile`}
          >
            {name.slice(0, 1).toUpperCase()}
          </a>
        ) : (
          <span className="bb-avatar">{name.slice(0, 1).toUpperCase()}</span>
        )}

        <button
          type="button"
          className="bb-conversation-select"
          onClick={() => openSocialConversation(conversation)}
        >
          <strong>{name}</strong>
          <small>
            {conversation.status === 'PENDING'
              ? 'Message request'
              : conversation.lastMessage?.body || 'Start a conversation'}
          </small>
        </button>
        {conversation.status === 'PENDING' && (
          <span className="bb-message-status-dot" title="Pending request" />
        )}
      </div>
    );
  }

  function renderBusinessConversation(conversation) {
    const identity = getBusinessIdentity(conversation);
    const counterpart = getBusinessCounterpart(conversation);
    const person = otherMember(conversation);

    const title = counterpart?.name ||
      person?.displayName ||
      person?.username ||
      'Business conversation';

    const subtitle = identity?.name
      ? `For ${identity.name}`
      : 'Personal business conversation';

    return (
      <button
        key={conversation.id}
        type="button"
        className={`bb-business-conversation ${
          selectedBusiness?.id === conversation.id ? 'selected' : ''
        }`}
        onClick={() => openBusinessConversation(conversation)}
      >
        <span className="bb-business-avatar">
          {(counterpart?.name || person?.displayName || person?.username || 'B')
            .slice(0, 1)
            .toUpperCase()}
        </span>
        <span className="bb-business-conversation-copy">
          <strong>{title}</strong>
          <small>{subtitle}</small>
          <small className="bb-business-last-message">
            {conversation.lastMessage?.body || 'Start a conversation'}
          </small>
        </span>
      </button>
    );
  }

  const businessIdentity = activeTab === 'business'
    ? getBusinessIdentity(selectedBusiness)
    : null;

  const businessCounterpart = activeTab === 'business'
    ? getBusinessCounterpart(selectedBusiness)
    : null;

  const socialPerson = activeTab === 'social'
    ? otherMember(selectedSocial)
    : null;

  const chatTitle = activeTab === 'social'
    ? socialPerson?.displayName || socialPerson?.username || 'Conversation'
    : businessCounterpart?.name ||
      socialPerson?.displayName ||
      socialPerson?.username ||
      'Business conversation';

  const socialRequestPending = activeTab === 'social' &&
    selectedSocial?.status === 'PENDING';

  const isIncomingSocialRequest = socialRequestPending &&
    selectedSocial?.members?.some(
      (member) => member.id === currentUser?.id && !member.accepted
    );

  return (
    <section className="bb-center-page bb-messaging-page bb-messaging-premium">
      <div className="bb-center-heading bb-message-page-heading">
        <div>
          <p className="bb-eyebrow">YOUR PRIVATE SPACE</p>
          <h1>Messages</h1>
          <p>Conversations with your community and business network.</p>
        </div>
      </div>

      {error && (
        <p className="bb-inline-error" role="alert">{error}</p>
      )}

      <div className="bb-message-tabs" role="tablist" aria-label="Message inbox">
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'social'}
          className={activeTab === 'social' ? 'active' : ''}
          onClick={() => {
            setActiveTab('social');
            setError('');
          }}
        >
          <span>Social</span>
          <small>{conversationCount.social}</small>
        </button>

        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'business'}
          className={activeTab === 'business' ? 'active' : ''}
          onClick={() => {
            setActiveTab('business');
            setError('');
          }}
        >
          <span>Business</span>
          <small>{conversationCount.business}</small>
        </button>
      </div>

      <div className="bb-message-layout bb-message-layout-premium">
        <aside className="bb-conversation-panel bb-conversation-panel-premium">
          {activeTab === 'social' ? (
            <>
              <div className="bb-message-panel-heading">
                <div>
                  <strong>Social inbox</strong>
                  <small>People in your community</small>
                </div>
              </div>

              <form
                className="bb-new-conversation bb-message-compose-start"
                onSubmit={startSocialConversation}
              >
                <input
                  aria-label="Member username"
                  value={recipient}
                  onChange={(event) => setRecipient(event.target.value)}
                  placeholder="Member username"
                  minLength={3}
                  required
                />
                <input
                  aria-label="First message"
                  value={firstMessage}
                  onChange={(event) => setFirstMessage(event.target.value)}
                  placeholder="Write your first message…"
                  maxLength={5000}
                  required
                />
                <button type="submit" disabled={busy}>
                  Start chat
                </button>
              </form>

              <div className="bb-message-list-heading">YOUR CONVERSATIONS</div>

              {loading ? (
                <p className="bb-muted">Loading conversations…</p>
              ) : socialConversations.length ? (
                socialConversations.map(renderSocialConversation)
              ) : (
                <div className="bb-message-list-empty">
                  <strong>No social messages yet</strong>
                  <span>Start a conversation with someone in your community.</span>
                </div>
              )}
            </>
          ) : (
            <>
              <div className="bb-message-panel-heading">
                <div>
                  <strong>Business inbox</strong>
                  <small>Customers, partners and businesses</small>
                </div>
              </div>

              <form
                className="bb-business-start-form"
                onSubmit={startBusinessConversation}
              >
                <label htmlFor="bb-message-sender-business">
                  SEND AS
                </label>
                <select
                  id="bb-message-sender-business"
                  value={senderBusinessId}
                  onChange={(event) => setSenderBusinessId(event.target.value)}
                >
                  <option value="">My personal account</option>
                  {businesses.map((business) => (
                    <option key={business.id} value={business.id}>
                      {business.name}
                    </option>
                  ))}
                </select>

                <label>RECIPIENT TYPE</label>
                <div className="bb-recipient-type">
                  <button
                    type="button"
                    className={recipientType === 'person' ? 'active' : ''}
                    onClick={() => {
                      setRecipientType('person');
                      setChosenRecipientBusiness(null);
                    }}
                  >
                    Person
                  </button>
                  <button
                    type="button"
                    className={recipientType === 'business' ? 'active' : ''}
                    onClick={() => {
                      setRecipientType('business');
                      setRecipient('');
                    }}
                  >
                    Business
                  </button>
                </div>

                {recipientType === 'person' ? (
                  <input
                    aria-label="Recipient username"
                    value={recipient}
                    onChange={(event) => setRecipient(event.target.value)}
                    placeholder="Member username"
                    minLength={3}
                    required
                  />
                ) : (
                  <div className="bb-business-discovery">
                    {chosenRecipientBusiness ? (
                      <div className="bb-chosen-business">
                        <span>{chosenRecipientBusiness.name}</span>
                        <button
                          type="button"
                          onClick={() => setChosenRecipientBusiness(null)}
                        >
                          Change
                        </button>
                      </div>
                    ) : (
                      <>
                        <input
                          aria-label="Search businesses"
                          value={businessSearch}
                          onChange={(event) => searchBusinesses(event.target.value)}
                          placeholder="Search businesses…"
                        />
                        {businessResults.length > 0 && (
                          <div className="bb-business-search-results">
                            {businessResults.map((business) => (
                              <button
                                key={business.id}
                                type="button"
                                onClick={() => {
                                  setChosenRecipientBusiness(business);
                                  setBusinessResults([]);
                                  setBusinessSearch(business.name);
                                }}
                              >
                                <strong>{business.name}</strong>
                                <small>{business.description || 'Business'}</small>
                              </button>
                            ))}
                          </div>
                        )}
                      </>
                    )}
                  </div>
                )}

                <textarea
                  aria-label="First business message"
                  value={firstMessage}
                  onChange={(event) => setFirstMessage(event.target.value)}
                  placeholder="Write your first message…"
                  maxLength={5000}
                  required
                />

                <button
                  className="bb-business-start-button"
                  type="submit"
                  disabled={
                    busy ||
                    !firstMessage.trim() ||
                    (recipientType === 'person' && !recipient.trim()) ||
                    (recipientType === 'business' && !chosenRecipientBusiness)
                  }
                >
                  Start business chat
                </button>
              </form>

              <div className="bb-message-list-heading">BUSINESS CONVERSATIONS</div>

              {loading ? (
                <p className="bb-muted">Loading conversations…</p>
              ) : businessConversations.length ? (
                businessConversations.map(renderBusinessConversation)
              ) : (
                <div className="bb-message-list-empty">
                  <strong>No business messages yet</strong>
                  <span>Start a conversation with a customer or another business.</span>
                </div>
              )}
            </>
          )}
        </aside>

        <div className="bb-chat-panel bb-chat-panel-premium">
          {!selected ? (
            <div className="bb-message-welcome">
              <div className="bb-message-welcome-icon">
                {activeTab === 'social' ? '✦' : '◇'}
              </div>
              <strong>
                {activeTab === 'social'
                  ? 'Your conversations, together.'
                  : 'Your business network starts here.'}
              </strong>
              <span>
                {activeTab === 'social'
                  ? 'Choose a conversation or start a new message.'
                  : 'Talk to customers, partners and other businesses in one place.'}
              </span>
            </div>
          ) : (
            <>
              <div className="bb-chat-heading bb-chat-heading-premium">
                <div className="bb-chat-heading-identity">
                  <span className="bb-chat-heading-avatar">
                    {chatTitle.slice(0, 1).toUpperCase()}
                  </span>
                  <div>
                    {activeTab === 'social' && socialPerson?.username ? (
                      <a
                        className="bb-chat-profile-link"
                        href={`/members/${encodeURIComponent(socialPerson.username)}`}
                        onClick={(event) => {
                          if (navigate) {
                            event.preventDefault();
                            navigate(`/members/${encodeURIComponent(socialPerson.username)}`);
                          }
                        }}
                      >
                        {chatTitle}
                      </a>
                    ) : (
                      <strong>{chatTitle}</strong>
                    )}

                    <small>
                      {activeTab === 'social'
                        ? selectedSocial.status === 'PENDING'
                          ? 'Message request'
                          : 'Social conversation'
                        : businessIdentity?.name
                          ? `You are replying as ${businessIdentity.name}`
                          : 'You are replying as yourself'}
                    </small>
                  </div>
                </div>

                {activeTab === 'business' && businesses.length > 0 && (
                  <div className="bb-chat-business-switch">
                    <label htmlFor="bb-chat-business-identity">REPLY AS</label>
                    <select
                      id="bb-chat-business-identity"
                      value={senderBusinessId}
                      onChange={(event) => setSenderBusinessId(event.target.value)}
                    >
                      <option value="">Personal account</option>
                      {businesses.map((business) => (
                        <option key={business.id} value={business.id}>
                          {business.name}
                        </option>
                      ))}
                    </select>
                  </div>
                )}
              </div>

              {isIncomingSocialRequest ? (
                <div className="bb-request-actions bb-request-actions-premium">
                  <strong>Message request</strong>
                  <p>This member wants to start a conversation with you.</p>
                  <div>
                    <button
                      type="button"
                      onClick={() => respondToRequest('accept')}
                      disabled={busy}
                    >
                      Accept request
                    </button>
                    <button
                      type="button"
                      className="bb-secondary-button"
                      onClick={() => respondToRequest('decline')}
                      disabled={busy}
                    >
                      Decline
                    </button>
                  </div>
                </div>
              ) : socialRequestPending ? (
                <div className="bb-message-welcome">
                  <strong>Request sent</strong>
                  <span>
                    You can chat when this member accepts your message request.
                  </span>
                </div>
              ) : selected.status === 'ACCEPTED' ? (
                <>
                  <div className="bb-chat-messages bb-chat-messages-premium">
                    {messagesLoading ? (
                      <p className="bb-muted">Loading messages…</p>
                    ) : messages.length ? (
                      messages.map((message) => {
                        const mine = message.senderId === currentUser?.id;
                        return (
                          <div
                            key={message.id}
                            className={`bb-chat-bubble bb-chat-bubble-premium ${
                              mine ? 'mine' : ''
                            }`}
                          >
                            {activeTab === 'business' && message.senderBusiness?.name && (
                              <small className="bb-message-sender-business">
                                {message.senderBusiness.name}
                              </small>
                            )}
                            <span>{message.body}</span>
                            <small>
                              {new Date(message.createdAt).toLocaleTimeString([], {
                                hour: 'numeric',
                                minute: '2-digit'
                              })}
                            </small>
                          </div>
                        );
                      })
                    ) : (
                      <div className="bb-message-first-hint">
                        <span>✦</span>
                        <p>This is the beginning of your conversation.</p>
                      </div>
                    )}
                  </div>

                  <form className="bb-chat-compose bb-chat-compose-premium" onSubmit={sendMessage}>
                    <input
                      value={draft}
                      onChange={(event) => setDraft(event.target.value)}
                      placeholder="Write a message…"
                      maxLength={5000}
                      aria-label="Message"
                    />
                    <button type="submit" disabled={busy || !draft.trim()}>
                      Send <span>↗</span>
                    </button>
                  </form>
                </>
              ) : (
                <div className="bb-message-welcome">
                  <strong>Conversation unavailable</strong>
                  <span>This conversation cannot currently receive messages.</span>
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </section>
  );
}
