import React, { useCallback, useEffect, useState } from 'react';

export default function MessagingCenter({ apiRequest, currentUser, navigate }) {
  const [conversations, setConversations] = useState([]);
  const [selected, setSelected] = useState(null);
  const [messages, setMessages] = useState([]);
  const [recipient, setRecipient] = useState(() => new URLSearchParams(window.location.search).get('to') || '');
  const [firstMessage, setFirstMessage] = useState('');
  const [draft, setDraft] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const loadConversations = useCallback(async () => {
    try { const result = await apiRequest('/api/v1/messages/conversations'); setConversations(result?.data?.conversations || []); setError(''); }
    catch (err) { setError(err.message); }
    finally { setLoading(false); }
  }, [apiRequest]);

  const loadMessages = useCallback(async (id) => {
    if (!id) return;
    try { const result = await apiRequest(`/api/v1/messages/conversations/${encodeURIComponent(id)}/messages`); setMessages(result?.data?.messages || []); }
    catch (err) { setError(err.message); }
  }, [apiRequest]);

  useEffect(() => { loadConversations(); }, [loadConversations]);
  useEffect(() => { if (selected) loadMessages(selected.id); }, [selected, loadMessages]);
  useEffect(() => {
    const refresh = (event) => {
      loadConversations();
      if (selected && (!event.detail?.conversationId || event.detail.conversationId === selected.id)) loadMessages(selected.id);
    };
    window.addEventListener('bebantu:message', refresh);
    return () => window.removeEventListener('bebantu:message', refresh);
  }, [selected, loadConversations, loadMessages]);

  async function startConversation(event) {
    event.preventDefault(); setBusy(true); setError('');
    try {
      const result = await apiRequest('/api/v1/messages/conversations', { method: 'POST', body: JSON.stringify({ recipientUsername: recipient, firstMessage }) });
      const conversation = result?.data?.conversation;
      setRecipient(''); setFirstMessage(''); await loadConversations(); setSelected(conversation);
      if (conversation?.status === 'ACCEPTED') await loadMessages(conversation.id);
    } catch (err) { setError(err.message); }
    finally { setBusy(false); }
  }

  async function sendMessage(event) {
    event.preventDefault(); if (!draft.trim() || !selected) return;
    setBusy(true); setError('');
    try {
      const result = await apiRequest(`/api/v1/messages/conversations/${encodeURIComponent(selected.id)}/messages`, { method: 'POST', body: JSON.stringify({ body: draft }) });
      setMessages((items) => [...items, result.data.message]); setDraft(''); await loadConversations();
    } catch (err) { setError(err.message); }
    finally { setBusy(false); }
  }

  async function respondToRequest(action) {
    setBusy(true);
    try { await apiRequest(`/api/v1/messages/conversations/${encodeURIComponent(selected.id)}/${action}`, { method: 'POST' }); await loadConversations(); setSelected((current) => ({ ...current, status: action === 'accept' ? 'ACCEPTED' : 'DECLINED' })); }
    catch (err) { setError(err.message); }
    finally { setBusy(false); }
  }

  const otherMember = (conversation) => conversation?.members?.find((member) => member.id !== currentUser?.id);
  return <section className="bb-center-page bb-messaging-page">
    <div className="bb-center-heading"><div><p className="bb-eyebrow">YOUR PRIVATE SPACE</p><h1>Messages</h1><p>Connect directly with people in your community.</p></div></div>
    {error && <p className="bb-inline-error" role="alert">{error}</p>}
    <div className="bb-message-layout">
      <aside className="bb-conversation-panel">
        <form className="bb-new-conversation" onSubmit={startConversation}>
          <input aria-label="Member username" value={recipient} onChange={(event) => setRecipient(event.target.value)} placeholder="Member username" minLength={3} required />
          <input aria-label="First message" value={firstMessage} onChange={(event) => setFirstMessage(event.target.value)} placeholder="Write a message request…" maxLength={5000} required />
          <button type="submit" disabled={busy}>Send</button>
        </form>
        {loading ? <p className="bb-muted">Loading conversations…</p> : conversations.map((conversation) => {
          const person = otherMember(conversation);
          const personName = person?.displayName || person?.username || 'Member';
          return (
            <div key={conversation.id} className={`bb-conversation-row ${selected?.id === conversation.id ? 'selected' : ''}`}>
              {person?.username ? (
                <a
                  className="bb-avatar bb-conversation-profile-link"
                  href={`/members/${encodeURIComponent(person.username)}`}
                  onClick={(event) => {
                    event.stopPropagation();
                    if (navigate) { event.preventDefault(); navigate(`/members/${encodeURIComponent(person.username)}`); }
                  }}
                  aria-label={`View ${personName}'s profile`}
                >{personName.slice(0, 1).toUpperCase()}</a>
              ) : <span className="bb-avatar">{personName.slice(0, 1).toUpperCase()}</span>}
              <button type="button" className="bb-conversation-select" onClick={() => setSelected(conversation)}>
                <strong>{personName}</strong>
                <small>{conversation.status === 'PENDING' ? 'Message request' : conversation.lastMessage?.body || 'Start a conversation'}</small>
              </button>
            </div>
          );
        })}
      </aside>
      <div className="bb-chat-panel">
        {!selected ? (
          <div className="bb-empty-state"><strong>Your conversations</strong><span>Select a conversation or start a new message.</span></div>
        ) : <>
          <div className="bb-chat-heading">
            <div>
              {otherMember(selected)?.username ? (
                <a className="bb-chat-profile-link" href={`/members/${encodeURIComponent(otherMember(selected).username)}`} onClick={(event) => {
                  if (navigate) { event.preventDefault(); navigate(`/members/${encodeURIComponent(otherMember(selected).username)}`); }
                }}>{otherMember(selected)?.displayName || otherMember(selected)?.username}</a>
              ) : <strong>{otherMember(selected)?.displayName || 'Conversation'}</strong>}
              <small>{selected.status === 'PENDING' ? 'Message request' : selected.status.toLowerCase()}</small>
            </div>
          </div>
          {selected.status === 'PENDING' && selected.members?.some((member) => member.id === currentUser?.id && !member.accepted) ? (
            <div className="bb-request-actions"><p>This member wants to start a conversation with you.</p><button type="button" onClick={() => respondToRequest('accept')} disabled={busy}>Accept request</button><button type="button" className="bb-secondary-button" onClick={() => respondToRequest('decline')} disabled={busy}>Decline</button></div>
          ) : selected.status === 'PENDING' ? (
            <div className="bb-empty-state"><strong>Request sent</strong><span>You'll be able to chat when this member accepts your message request.</span></div>
          ) : selected.status === 'ACCEPTED' ? <>
            <div className="bb-chat-messages">{messages.map((message) => <div key={message.id} className={`bb-chat-bubble ${message.senderId === currentUser?.id ? 'mine' : ''}`}><span>{message.body}</span><small>{new Date(message.createdAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}</small></div>)}</div>
            <form className="bb-chat-compose" onSubmit={sendMessage}><input value={draft} onChange={(event) => setDraft(event.target.value)} placeholder="Write a message…" maxLength={5000} aria-label="Message" /><button type="submit" disabled={busy || !draft.trim()}>Send</button></form>
          </> : <div className="bb-empty-state">This conversation is not available.</div>}
        </>}
      </div>
    </div>
  </section>;
}
