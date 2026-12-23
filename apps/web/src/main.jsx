import React, { useEffect, useState } from 'react';
import { io } from 'socket.io-client';
import { createRoot } from 'react-dom/client';
import StoryGallery from './components/StoryGallery.jsx';
import PublishComposer from './components/PublishComposer.jsx';
import MemberProfile from './components/MemberProfile.jsx';
import KingdomPage from './components/KingdomPage.jsx';
import KingdomDirectory from './components/KingdomDirectory.jsx';
import BusinessCenter from './components/BusinessCenter.jsx';
import BusinessDiscovery from './components/BusinessDiscovery.jsx';
import ProductDetails from './components/ProductDetails.jsx';
import BusinessStorefront from './components/BusinessStorefront.jsx';
import CartPage from './components/CartPage.jsx';
import CheckoutPage from './components/CheckoutPage.jsx';
import OrdersPage from './components/OrdersPage.jsx';
import MessagingCenter from './components/MessagingCenter.jsx';
import NotificationCenter from './components/NotificationCenter.jsx';
import './styles.css';
import './components/AuthExperience.css';

const API_URL = import.meta.env.VITE_API_URL || 'http://localhost:4000';

function resolveApiMediaUrl(url) {
  if (!url) return '';
  return /^https?:\/\//i.test(url) ? url : `${API_URL}${url.startsWith('/') ? '' : '/'}${url}`;
}

async function apiRequest(path, options = {}) {
  const response = await fetch(`${API_URL}${path}`, {
    credentials: 'include',
    ...options,
    headers: {
      ...(options.body ? { 'Content-Type': 'application/json' } : {}),
      ...options.headers,
    },
  });

  const result = response.status === 204 ? null : await response.json().catch(() => null);

  if (!response.ok) {
    const error = new Error(
      result?.error?.message ||
      (response.status === 401 ? 'Please sign in to continue.' : 'Something went wrong. Please try again.')
    );
    error.status = response.status;
    error.code = result?.error?.code;
    throw error;
  }

  return result;
}

function navigate(path) {
  window.history.pushState({}, '', path);
  window.dispatchEvent(new PopStateEvent('popstate'));
  window.scrollTo(0, 0);
}

// Keep real href navigation for Safari, keyboard users and no-JS fallback,
// while retaining the app's client-side navigation for ordinary same-tab clicks.
function handleInternalNavigation(event) {
  if (
    event.defaultPrevented ||
    event.button !== 0 ||
    event.metaKey || event.ctrlKey || event.shiftKey || event.altKey
  ) return;

  const anchor = event.currentTarget;
  if (anchor.target && anchor.target !== '_self') return;
  if (anchor.hasAttribute('download')) return;

  const destination = new URL(anchor.href, window.location.href);
  if (destination.origin !== window.location.origin) return;

  event.preventDefault();
  navigate(`${destination.pathname}${destination.search}${destination.hash}`);
}

function AuthScreen({ initialMode, onAuthenticated }) {
  const [mode, setMode] = useState(initialMode);
  const [form, setForm] = useState({
    email: '',
    username: '',
    displayName: '',
    identifier: '',
    password: '',
    newPassword: '',
  });
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [verificationState, setVerificationState] = useState('loading');

  useEffect(() => {
    setMode(initialMode);
    setMessage('');
    setError('');
  }, [initialMode]);

  useEffect(() => {
    if (initialMode !== 'verify') return;

    const token = new URLSearchParams(window.location.search).get('token');
    if (!token) {
      setVerificationState('failed');
      setError('This verification link is missing its token. Please request another verification email.');
      return;
    }

    let cancelled = false;
    apiRequest('/api/v1/auth/verify-email', {
      method: 'POST',
      body: JSON.stringify({ token }),
    })
      .then((result) => {
        if (cancelled) return;
        setVerificationState('success');
        setMessage(result?.data?.message || 'Your email has been verified. You can now sign in.');
      })
      .catch((err) => {
        if (cancelled) return;
        setVerificationState('failed');
        setError(err.message);
      });

    return () => { cancelled = true; };
  }, [initialMode]);

  function update(field, value) {
    setForm((current) => ({ ...current, [field]: value }));
  }

  function switchMode(nextMode) {
    setError('');
    setMessage('');
    setMode(nextMode);
    const paths = {
      login: '/login',
      register: '/register',
      forgot: '/forgot-password',
      reset: '/reset-password',
      verify: '/verify-email',
    };
    navigate(paths[nextMode] || '/login');
  }

  async function handleSubmit(event) {
    event.preventDefault();
    setBusy(true);
    setError('');
    setMessage('');

    try {
      if (mode === 'register') {
        const result = await apiRequest('/api/v1/auth/register', {
          method: 'POST',
          body: JSON.stringify({
            email: form.email,
            username: form.username,
            displayName: form.displayName,
            password: form.password,
          }),
        });
        setMessage(
          result?.data?.message ||
          'Your account has been created. Verify your email before signing in. In development, the verification link appears in the API terminal.'
        );
      } else if (mode === 'login') {
        const result = await apiRequest('/api/v1/auth/login', {
          method: 'POST',
          body: JSON.stringify({
            identifier: form.identifier,
            password: form.password,
          }),
        });
        onAuthenticated(result?.data?.user || null);
      } else if (mode === 'forgot') {
        const result = await apiRequest('/api/v1/auth/forgot-password', {
          method: 'POST',
          body: JSON.stringify({ email: form.email }),
        });
        setMessage(
          result?.data?.message ||
          'If an eligible account exists, password-reset instructions have been sent. In development, check the API terminal.'
        );
      } else if (mode === 'reset') {
        const token = new URLSearchParams(window.location.search).get('token');
        if (!token) throw new Error('This password-reset link is missing its token. Request a new link.');
        const result = await apiRequest('/api/v1/auth/reset-password', {
          method: 'POST',
          body: JSON.stringify({ token, newPassword: form.newPassword }),
        });
        setMessage(result?.data?.message || 'Your password has been reset. You can now sign in.');
      }
    } catch (err) {
      setError(err.message);
      if (mode === 'register' && err.status === 503) {
        setMessage('The account may have been created, but the verification email could not be sent. Check the API terminal in development before trying to register again.');
      }
    } finally {
      setBusy(false);
    }
  }

  async function resendVerification() {
    setBusy(true);
    setError('');
    setMessage('');
    try {
      const result = await apiRequest('/api/v1/auth/resend-verification', {
        method: 'POST',
        body: JSON.stringify({ email: form.email }),
      });
      setMessage(result?.data?.message || 'If the account needs verification, a new link will be sent. In development, check the API terminal.');
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  const titles = {
    login: ['Welcome back', 'Sign in to continue to your Bebantu community.'],
    register: ['Create your account', 'One account. One community. Many opportunities.'],
    forgot: ['Reset your password', 'Enter the email address associated with your account.'],
    reset: ['Choose a new password', 'Use at least 12 characters for your new password.'],
    verify: ['Verify your email', 'We are checking your verification link.'],
  };

  return (
    <main className="bb-auth-page">
      <section className="bb-auth-card">
        <a className="bb-brand bb-auth-brand" href="/" onClick={(e) => { e.preventDefault(); navigate('/'); }}>
          <span className="bb-brand-mark">B</span>
          <span className="bb-brand-name">BANTU</span>
        </a>

        <p className="bb-eyebrow">A SOCIAL COMMERCE NETWORK</p>
        <h1>{titles[mode]?.[0] || titles.login[0]}</h1>
        <p className="bb-auth-intro">{titles[mode]?.[1] || titles.login[1]}</p>

        {error && <div className="bb-auth-alert bb-auth-error" role="alert">{error}</div>}
        {message && <div className="bb-auth-alert bb-auth-success" role="status">{message}</div>}

        {mode === 'verify' ? (
          <div className="bb-auth-verify">
            {verificationState === 'loading' && <p>Verifying your email…</p>}
            {verificationState === 'success' && <p>Your account is ready. Sign in to join the community.</p>}
            {verificationState === 'failed' && (
              <>
                <label htmlFor="verify-email">Email address</label>
                <input id="verify-email" type="email" autoComplete="email" value={form.email} onChange={(e) => update('email', e.target.value)} />
                <button className="bb-auth-button bb-auth-button-secondary" type="button" disabled={busy || !form.email} onClick={resendVerification}>
                  {busy ? 'Please wait…' : 'Resend verification email'}
                </button>
              </>
            )}
            <button className="bb-auth-button" type="button" onClick={() => switchMode('login')}>Continue to sign in</button>
          </div>
        ) : (
          <form className="bb-auth-form" onSubmit={handleSubmit}>
            {mode === 'register' && (
              <>
                <label htmlFor="displayName">Display name</label>
                <input id="displayName" autoComplete="name" required maxLength={80} value={form.displayName} onChange={(e) => update('displayName', e.target.value)} />

                <label htmlFor="username">Username</label>
                <input id="username" autoComplete="username" required minLength={3} maxLength={30} pattern="[A-Za-z0-9_]+" value={form.username} onChange={(e) => update('username', e.target.value)} />
                <small>3–30 characters. Letters, numbers, and underscores only.</small>
              </>
            )}

            {(mode === 'register' || mode === 'forgot') && (
              <>
                <label htmlFor="email">Email address</label>
                <input id="email" type="email" autoComplete="email" required maxLength={254} value={form.email} onChange={(e) => update('email', e.target.value)} />
              </>
            )}

            {mode === 'login' && (
              <>
                <label htmlFor="identifier">Email or username</label>
                <input id="identifier" autoComplete="username" required minLength={3} maxLength={254} value={form.identifier} onChange={(e) => update('identifier', e.target.value)} />
              </>
            )}

            {mode === 'register' || mode === 'login' ? (
              <>
                <label htmlFor="password">Password</label>
                <input id="password" type="password" autoComplete={mode === 'register' ? 'new-password' : 'current-password'} required minLength={mode === 'register' ? 12 : 1} maxLength={128} value={form.password} onChange={(e) => update('password', e.target.value)} />
                {mode === 'register' && <small>At least 12 characters.</small>}
              </>
            ) : null}

            {mode === 'reset' && (
              <>
                <label htmlFor="newPassword">New password</label>
                <input id="newPassword" type="password" autoComplete="new-password" required minLength={12} maxLength={128} value={form.newPassword} onChange={(e) => update('newPassword', e.target.value)} />
                <small>At least 12 characters.</small>
              </>
            )}

            <button className="bb-auth-button" type="submit" disabled={busy}>
              {busy ? 'Please wait…' : ({
                login: 'Sign in',
                register: 'Create account',
                forgot: 'Send reset instructions',
                reset: 'Save new password',
              }[mode])}
            </button>
          </form>
        )}

        {mode === 'register' && message && !error && (
          <button className="bb-auth-button bb-auth-button-secondary" type="button" disabled={busy || !form.email} onClick={resendVerification}>
            Resend verification email
          </button>
        )}

        <div className="bb-auth-links">
          {mode === 'login' && (
            <>
              <button type="button" onClick={() => switchMode('forgot')}>Forgot password?</button>
              <p>New to Bebantu? <button type="button" onClick={() => switchMode('register')}>Create an account</button></p>
            </>
          )}
          {mode === 'register' && <p>Already have an account? <button type="button" onClick={() => switchMode('login')}>Sign in</button></p>}
          {(mode === 'forgot' || mode === 'reset' || mode === 'verify') && <p><button type="button" onClick={() => switchMode('login')}>Back to sign in</button></p>}
        </div>

        <p className="bb-auth-footer">CONNECT. DISCOVER. BUILD. TRADE.</p>
      </section>
    </main>
  );
}
const ANIMAL_EMOJIS = [
  // Mammals
  '🐵','🐒','🦍','🦧','🐶','🐕','🦮','🐕‍🦺','🐩','🐺',
  '🦊','🦝','🐱','🐈','🐈‍⬛','🦁','🐯','🐅','🐆','🐴',
  '🫎','🫏','🦄','🦓','🦌','🦬','🐮','🐂','🐃','🐄',
  '🐷','🐖','🐗','🐽','🐏','🐑','🐐','🐪','🐫','🦙',
  '🦒','🐘','🦣','🦏','🦛','🐭','🐁','🐀','🐹','🐰',
  '🐇','🐿️','🦫','🦔','🦇','🐻','🐻‍❄️','🐨','🐼','🦥',
  '🦦','🦨','🦘','🦡','🐾',

  // Birds
  '🦃','🐔','🐓','🐣','🐤','🐥','🐦','🐧','🕊️','🦅',
  '🦆','🪿','🦢','🦉','🦤','🪶','🦩','🦚','🦜','🪽',
  '🐦‍⬛','🐦‍🔥',

  // Reptiles and amphibians
  '🐸','🐊','🐢','🦎','🐍','🐉','🐲',

  // Sea animals
  '🐳','🐋','🐬','🦭','🐟','🐠','🐡','🦈','🐙','🐚',
  '🪸','🪼','🦀','🦞','🦐','🦑','🦪',

  // Insects and other small animals
  '🐌','🦋','🐛','🐜','🐝','🪲','🐞','🦗','🪳','🕷️',
  '🕸️','🦂','🦟','🪰','🪱','🦠'
];

function PostInteractions({ postId, navigate }) {
  const [data, setData] = useState({
    reactionCounts: {},
    reactions: [],
    myReaction: null,
    comments: []
  });
  const [loading, setLoading] = useState(true);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [search, setSearch] = useState('');
  const [commentText, setCommentText] = useState('');
  const [replyText, setReplyText] = useState('');
  const [replyTo, setReplyTo] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function loadInteractions() {
    try {
      const result = await apiRequest(
        `/api/v1/posts/${encodeURIComponent(postId)}/interactions`
      );

      setData(result?.data || {
        reactionCounts: {},
        reactions: [],
        myReaction: null,
        comments: []
      });
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    let cancelled = false;

    async function load() {
      try {
        const result = await apiRequest(
          `/api/v1/posts/${encodeURIComponent(postId)}/interactions`
        );

        if (!cancelled) {
          setData(result?.data || {
            reactionCounts: {},
            reactions: [],
            myReaction: null,
            comments: []
          });
        }
      } catch (err) {
        if (!cancelled) setError(err.message);
      } finally {
        if (!cancelled) setLoading(false);
      }
    }

    load();

    return () => {
      cancelled = true;
    };
  }, [postId]);

  async function chooseReaction(emoji) {
    setBusy(true);
    setError('');

    try {
      if (data.myReaction === emoji) {
        await apiRequest(
          `/api/v1/posts/${encodeURIComponent(postId)}/reactions`,
          { method: 'DELETE' }
        );
      } else {
        await apiRequest(
          `/api/v1/posts/${encodeURIComponent(postId)}/reactions`,
          {
            method: 'POST',
            body: JSON.stringify({ kind: emoji })
          }
        );
      }

      setPickerOpen(false);
      setSearch('');
      await loadInteractions();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function submitComment(event, parentId = null) {
    event.preventDefault();

    const body = parentId ? replyText.trim() : commentText.trim();
    if (!body || busy) return;

    setBusy(true);
    setError('');

    try {
      await apiRequest(
        `/api/v1/posts/${encodeURIComponent(postId)}/comments`,
        {
          method: 'POST',
          body: JSON.stringify({ body, parentId })
        }
      );

      if (parentId) {
        setReplyText('');
        setReplyTo(null);
      } else {
        setCommentText('');
      }

      await loadInteractions();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  const filteredAnimals = ANIMAL_EMOJIS.filter(emoji =>
    emoji.includes(search.trim())
  );

  return (
    <div className="bb-post-interactions">
      <div className="bb-interaction-summary">
        <div className="bb-reaction-counts">
          {Object.entries(data.reactionCounts).map(([emoji, count]) => (
            <span key={emoji} title={`${count} reaction(s)`}>
              {emoji} {count}
            </span>
          ))}
        </div>

        <span>
          {data.comments.length} comment{data.comments.length === 1 ? '' : 's'}
        </span>
      </div>

      <div className="bb-interaction-actions">
        <button
          type="button"
          onClick={() => setPickerOpen(open => !open)}
          disabled={busy}
          className={data.myReaction ? 'bb-react-active' : ''}
        >
          {data.myReaction || '🐾'} {data.myReaction ? 'Reacted' : 'React'}
        </button>

        <button
          type="button"
          onClick={() => document.getElementById(`bb-comment-${postId}`)?.focus()}
        >
          Comment
        </button>

        {data.myReaction && (
          <button
            type="button"
            onClick={() => chooseReaction(data.myReaction)}
            disabled={busy}
          >
            Remove reaction
          </button>
        )}
      </div>

      {pickerOpen && (
        <div className="bb-animal-picker">
          <input
            type="search"
            value={search}
            onChange={event => setSearch(event.target.value)}
            placeholder="Find an animal emoji..."
            aria-label="Search animal emojis"
          />

          <div className="bb-animal-grid">
            {filteredAnimals.map((emoji, index) => (
              <button
                type="button"
                key={`${emoji}-${index}`}
                onClick={() => chooseReaction(emoji)}
                disabled={busy}
                aria-label={`React with ${emoji}`}
                className={data.myReaction === emoji ? 'selected' : ''}
              >
                {emoji}
              </button>
            ))}
          </div>

          {!filteredAnimals.length && (
            <p>No matching animal emoji.</p>
          )}
        </div>
      )}

      {data.reactions.length > 0 && (
        <details className="bb-who-reacted">
          <summary>See who reacted</summary>
          {data.reactions.map(reaction => (
            <div key={reaction.id}>
              <span>{reaction.kind}</span>
              {reaction.user.username ? (
                <a
                  href={`/members/${encodeURIComponent(reaction.user.username)}`}
                  onClick={handleInternalNavigation}
                  aria-label={`View ${reaction.user.displayName || reaction.user.username}'s profile`}
                >
                  {reaction.user.displayName || reaction.user.username}
                </a>
              ) : (
                <span>{reaction.user.displayName || 'Member'}</span>
              )}
            </div>
          ))}
        </details>
      )}

      <div className="bb-comments">
        <form onSubmit={event => submitComment(event)}>
          <input
            id={`bb-comment-${postId}`}
            value={commentText}
            onChange={event => setCommentText(event.target.value)}
            placeholder="Write a comment..."
            maxLength={2000}
          />
          <button type="submit" disabled={busy || !commentText.trim()}>
            Send
          </button>
        </form>

        {data.comments.map(comment => (
          <div className="bb-comment" key={comment.id}>
            {comment.author.username ? (
              <a
                className="bb-comment-author-link"
                href={`/members/${encodeURIComponent(comment.author.username)}`}
                onClick={handleInternalNavigation}
              >
                {comment.author.displayName || comment.author.username}
              </a>
            ) : (
              <strong>{comment.author.displayName || 'Member'}</strong>
            )}
            <p>{comment.body}</p>

            <button
              type="button"
              onClick={() => {
                setReplyTo(replyTo === comment.id ? null : comment.id);
                setReplyText('');
              }}
            >
              Reply
            </button>

            {replyTo === comment.id && (
              <form onSubmit={event => submitComment(event, comment.id)}>
                <input
                  value={replyText}
                  onChange={event => setReplyText(event.target.value)}
                  placeholder="Write a reply..."
                  maxLength={2000}
                />
                <button type="submit" disabled={busy || !replyText.trim()}>
                  Reply
                </button>
              </form>
            )}

            {comment.replies?.map(reply => (
              <div className="bb-comment bb-comment-reply" key={reply.id}>
                {reply.author.username ? (
                  <a
                    className="bb-comment-author-link"
                    href={`/members/${encodeURIComponent(reply.author.username)}`}
                    onClick={handleInternalNavigation}
                  >
                    {reply.author.displayName || reply.author.username}
                  </a>
                ) : (
                  <strong>{reply.author.displayName || 'Member'}</strong>
                )}
                <p>{reply.body}</p>
              </div>
            ))}
          </div>
        ))}
      </div>

      {error && <p className="bb-interaction-error">{error}</p>}
      {loading && <p className="bb-interaction-loading">Loading interactions…</p>}
    </div>
  );
}
function HomeFeed({ currentUser, onSignIn, onEditPost, refreshKey, onOpenProduct, navigate }) {
  const [posts, setPosts] = useState([]);
  const [loading, setLoading] = useState(Boolean(currentUser));
  const [error, setError] = useState('');
  const [openMenuPostId, setOpenMenuPostId] = useState(null);
  const [feedSearch, setFeedSearch] = useState('');
  const [imageViewer, setImageViewer] = useState(null);

  useEffect(() => {
    if (!imageViewer) return undefined;
    const onKeyDown = (event) => {
      if (event.key === 'Escape') setImageViewer(null);
      if (event.key === 'ArrowRight') setImageViewer(current => current ? { ...current, index: (current.index + 1) % current.images.length } : current);
      if (event.key === 'ArrowLeft') setImageViewer(current => current ? { ...current, index: (current.index - 1 + current.images.length) % current.images.length } : current);
    };
    document.addEventListener('keydown', onKeyDown);
    document.body.style.overflow = 'hidden';
    return () => { document.removeEventListener('keydown', onKeyDown); document.body.style.overflow = ''; };
  }, [imageViewer]);

  useEffect(() => {
    let cancelled = false;

    if (!currentUser) {
      setPosts([]);
      setLoading(false);
      setError('');
      return undefined;
    }

    async function loadFeed() {
      setLoading(true);
      setError('');

      try {
        const result = await apiRequest('/api/v1/posts/feed');
        const items = Array.isArray(result)
          ? result
          : result?.posts || result?.data || [];

        if (!cancelled) setPosts(items);
      } catch (err) {
        if (!cancelled) setError(err.message);
      } finally {
        if (!cancelled) setLoading(false);
      }
    }

    loadFeed();
    return () => { cancelled = true; };
  }, [currentUser, refreshKey]);

  async function deleteOwnPost(post) {
    const confirmed = window.confirm(
      'Delete this post? Its comments and reactions will no longer be visible.'
    );

    if (!confirmed) return;

    try {
      await apiRequest(`/api/v1/posts/${encodeURIComponent(post.id)}`, {
        method: 'DELETE'
      });

      setPosts(current => current.filter(item => item.id !== post.id));
    } catch (err) {
      window.alert(err.message || 'Unable to delete this post.');
    }
  }

  if (!currentUser) {
    return (
      <div className="bb-feed-message bb-visitor-prompt">
        <strong>Your community is waiting.</strong>
        <p>Sign in to see updates from your connections and the people you follow.</p>
        <button type="button" onClick={onSignIn}>Sign in to your account</button>
      </div>
    );
  }

  if (loading) return <div className="bb-feed-message">Loading your community…</div>;
  if (error) return <div className="bb-feed-message">{error}</div>;

  const normalizedSearch = feedSearch.trim().toLowerCase();
  const visiblePosts = normalizedSearch ? posts.filter(post => {
    const author = post.author || {};
    const business = post.resellerListing?.business || post.product?.business || {};
    return [post.body, author.displayName, author.username, business.name, post.product?.title]
      .filter(Boolean).some(value => String(value).toLowerCase().includes(normalizedSearch));
  }) : posts;

  if (!posts.length) {
    return (
      <div className="bb-empty-feed">
        <div className="bb-empty-icon">✦</div>
        <h3>Your community starts here</h3>
        <p>Connect with people and businesses. Their latest posts will appear here.</p>
      </div>
    );
  }

  return (
    <>
    <div className="bb-feed-search">
      <span aria-hidden="true">⌕</span>
      <input type="search" value={feedSearch} onChange={event => setFeedSearch(event.target.value)} placeholder="Search posts, people, businesses, products…" aria-label="Search your feed" />
      {feedSearch && <button type="button" onClick={() => setFeedSearch('')} aria-label="Clear search">×</button>}
    </div>
    {!visiblePosts.length ? <div className="bb-feed-message">No posts match “{feedSearch}”. Try another search.</div> : <div className="bb-post-list">
      {visiblePosts.map(post => {
        const author = post.author || {};
        const resellerBusiness = post.resellerListing?.business || null;
        const name = resellerBusiness?.name || author.displayName || author.username || 'Bebantu member';
        const media = post.media?.[0];
        const postImages = (post.media || []).filter(
          item => item?.url && item.mediaType !== 'VIDEO'
        );
const productImage = post.product?.images?.[0];

const displayMedia = media || (
  productImage
    ? {
        url: productImage.url,
        mediaType: productImage.mediaType || 'IMAGE'
      }
    : null
);

        return (
          <article className="bb-post-card" key={post.id}>
            <div className="bb-post-header">
              <div className="bb-post-author">
                {resellerBusiness?.slug ? (
                  <a
                    className="bb-avatar bb-profile-avatar-link"
                    href={`/stores/${encodeURIComponent(resellerBusiness.slug)}`}
                    onClick={handleInternalNavigation}
                    aria-label={`Visit ${resellerBusiness.name || 'business'} store`}
                  >
                    {name.charAt(0).toUpperCase()}
                  </a>
                ) : author.username ? (
                  <a
                    className="bb-avatar bb-profile-avatar-link"
                    href={`/members/${encodeURIComponent(author.username)}`}
                    onClick={handleInternalNavigation}
                    aria-label={`View ${name}'s profile`}
                  >
                    {name.charAt(0).toUpperCase()}
                  </a>
                ) : (
                  <div className="bb-avatar">{name.charAt(0).toUpperCase()}</div>
                )}
                <div>
                  {resellerBusiness?.slug ? (
                    <a className="bb-post-business-name" href={`/stores/${encodeURIComponent(resellerBusiness.slug)}`} onClick={handleInternalNavigation}>{name}</a>
                  ) : author.username ? (
                    <a className="bb-post-member-name" href={`/members/${encodeURIComponent(author.username)}`} onClick={handleInternalNavigation}>{name}</a>
                  ) : (
                    <strong>{name}</strong>
                  )}
                  <span>{resellerBusiness?.slug ? <a href={`/stores/${encodeURIComponent(resellerBusiness.slug)}`} onClick={handleInternalNavigation}>Visit Store →</a> : (author.username ? `@${author.username}` : 'Bebantu member')}</span>
                </div>
              </div>

              {author.id === currentUser.id && (
                <div className="bb-post-menu">
                <button
                  type="button"
                  className="bb-post-menu-trigger"
                  aria-label="Post options"
                  aria-haspopup="menu"
                  aria-expanded={openMenuPostId === post.id}
                  onClick={() => setOpenMenuPostId(
                    currentMenu => currentMenu === post.id ? null : post.id
                  )}
                >
                  <span aria-hidden="true">⋮</span>
                </button>

                {openMenuPostId === post.id && (
                  <div className="bb-post-menu-dropdown" role="menu">
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setOpenMenuPostId(null);
                        deleteOwnPost(post);
                      }}
                    >
                      Delete
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setOpenMenuPostId(null);
                        onEditPost?.(post);
                      }}
                    >
                      Edit
                    </button>
                  </div>
                )}
                </div>
              )}
            </div>

            {post.body && <p className="bb-post-body">{post.body}</p>}

           {displayMedia?.url && (
            displayMedia.mediaType === 'VIDEO' ? (
              <video className="bb-post-media" src={resolveApiMediaUrl(displayMedia.url)} controls playsInline />
            ) : (
              <button type="button" className="bb-post-image-button" onClick={() => setImageViewer({ images: postImages.length ? postImages.map(item => ({ url: item.url, alt: post.product?.title || 'Post image' })) : [{ url: displayMedia.url, alt: post.product?.title || 'Post image' }], index: 0 })} aria-label="Open image viewer">
                <img className="bb-post-media" src={resolveApiMediaUrl(displayMedia.url)} alt={post.product?.title || 'Post image'} loading="lazy" />
                <span className="bb-image-expand-hint" aria-hidden="true">⤢</span>
              </button>
            )
          )}

{post.product && (
  <div className="bb-post-product bb-post-product-link">
    <a
      className="bb-post-product-main-link"
      href={`/products/${encodeURIComponent(post.product.id)}${post.resellerListing?.id ? `?resellerListingId=${encodeURIComponent(post.resellerListing.id)}` : ''}`}
      onClick={handleInternalNavigation}
    >
      <strong>{post.product.title}</strong>
      <span>View product →</span>
    </a>
    {((post.resellerListing?.business) || post.product.business)?.slug && (
      <a className="bb-post-store-attribution" href={`/stores/${encodeURIComponent((post.resellerListing?.business || post.product.business).slug)}`} onClick={handleInternalNavigation}>
        Sold by {(post.resellerListing?.business || post.product.business).name} · Visit Store →
      </a>
    )}
  </div>
)}

            <PostInteractions postId={post.id} navigate={navigate} />
          </article>
        );
      })}
    </div>}
    {imageViewer && (
      <div className="bb-image-viewer" role="dialog" aria-modal="true" aria-label="Image viewer" onMouseDown={event => { if (event.target === event.currentTarget) setImageViewer(null); }}>
        <button type="button" className="bb-image-viewer-close" onClick={() => setImageViewer(null)} aria-label="Close image viewer">×</button>
        {imageViewer.images.length > 1 && <button type="button" className="bb-image-viewer-prev" onClick={() => setImageViewer(current => ({ ...current, index: (current.index - 1 + current.images.length) % current.images.length }))} aria-label="Previous image">‹</button>}
        <img src={resolveApiMediaUrl(imageViewer.images[imageViewer.index].url)} alt={imageViewer.images[imageViewer.index].alt} />
        {imageViewer.images.length > 1 && <><button type="button" className="bb-image-viewer-next" onClick={() => setImageViewer(current => ({ ...current, index: (current.index + 1) % current.images.length }))} aria-label="Next image">›</button><span className="bb-image-viewer-count">{imageViewer.index + 1} / {imageViewer.images.length}</span></>}
      </div>
    )}
    </>
  );
}

function NavIcon({ name }) {
  const common = {
    width: 22, height: 22, viewBox: '0 0 24 24', fill: 'none',
    stroke: 'currentColor', strokeWidth: 1.8, strokeLinecap: 'round',
    strokeLinejoin: 'round', 'aria-hidden': true,
  };
  const paths = {
    home: <><path d="m3 10 9-7 9 7" /><path d="M5 9v12h14V9" /><path d="M9 21v-7h6v7" /></>,
    explore: <><circle cx="12" cy="12" r="9" /><path d="m15.5 8.5-2.3 4.7-4.7 2.3 2.3-4.7 4.7-2.3Z" /></>,
    create: <><circle cx="12" cy="12" r="10" /><path d="M12 8v8M8 12h8" /></>,
    messages: <><path d="M21 11.5a8.4 8.4 0 0 1-9 8.5 9.5 9.5 0 0 1-4-.9L3 21l1.9-4.5A8.2 8.2 0 0 1 3 11.5 8.5 8.5 0 0 1 12 3a8.5 8.5 0 0 1 9 8.5Z" /></>,
    notifications: <><path d="M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9Z" /><path d="M10 21h4" /></>,
    business: <><path d="M3 21h18M5 21V7l7-4 7 4v14M9 21v-5h6v5M9 9h.01M15 9h.01M9 12h.01M15 12h.01" /></>,
  };
  return <svg {...common}>{paths[name]}</svg>;
}

function MobileNavigation({ activeNav, onNavigate }) {
  const items = [
    { label: 'Home', icon: 'home' },
    { label: 'Explore', icon: 'explore' },
    { label: 'Create', icon: 'create', featured: true },
    { label: 'Messages', icon: 'messages' },
    { label: 'Business', icon: 'business' },
  ];
  return (
    <nav className="bb-mobile-nav" aria-label="Mobile navigation">
      {items.map((item) => (
        <button key={item.label} type="button"
          className={['bb-mobile-nav-item', activeNav === item.label ? 'active' : '', item.featured ? 'featured' : ''].filter(Boolean).join(' ')}
          onClick={() => onNavigate(item.label)} aria-label={item.label}
          aria-current={activeNav === item.label ? 'page' : undefined}>
          <span className="bb-mobile-nav-icon"><NavIcon name={item.icon} /></span>
          <span>{item.label}</span>
        </button>
      ))}
    </nav>
  );
}
let messageAudioContext = null;

function playBebantuMessageSound() {
  console.log("inside sound...")
  try {
    const AudioContextClass =
      window.AudioContext || window.webkitAudioContext;

    if (!AudioContextClass) return;

    if (!messageAudioContext) {
      messageAudioContext = new AudioContextClass();
    }

    if (messageAudioContext.state !== 'running') return;

    const oscillator = messageAudioContext.createOscillator();
    const gain = messageAudioContext.createGain();

    oscillator.type = 'sine';
    oscillator.frequency.setValueAtTime(
      880,
      messageAudioContext.currentTime
    );
    oscillator.frequency.setValueAtTime(
      1174.66,
      messageAudioContext.currentTime + 0.12
    );

    gain.gain.setValueAtTime(
      0.0001,
      messageAudioContext.currentTime
    );
    gain.gain.exponentialRampToValueAtTime(
      0.12,
      messageAudioContext.currentTime + 0.025
    );
    gain.gain.exponentialRampToValueAtTime(
      0.0001,
      messageAudioContext.currentTime + 0.35
    );

    oscillator.connect(gain);
    gain.connect(messageAudioContext.destination);

    oscillator.start();
    oscillator.stop(messageAudioContext.currentTime + 0.36);
  } catch (error) {
    // Audio is optional; messaging must continue working.
  }
}
function App() {
  const [activeNav, setActiveNav] = useState('Home');
  const [currentUser, setCurrentUser] = useState(null);
  const [authLoading, setAuthLoading] = useState(true);
  const [pathname, setPathname] = useState(window.location.pathname);
  const [composerOpen, setComposerOpen] = useState(false);
  const [composerType, setComposerType] = useState('POST');
  const [editingPost, setEditingPost] = useState(null);
  const [feedRefreshKey, setFeedRefreshKey] = useState(0);
  const [storyRefreshKey, setStoryRefreshKey] = useState(0);
  const [cartCount, setCartCount] = useState(0);
  const [unreadNotifications, setUnreadNotifications] = useState(0);
  const [messageSoundEnabled, setMessageSoundEnabled] = useState(
  () => localStorage.getItem('bebantu_message_sound') !== 'false'
);
useEffect(() => {
  const unlockAudio = async () => {
    try {
      const AudioContextClass =
        window.AudioContext || window.webkitAudioContext;

      if (!AudioContextClass) return;

      if (!messageAudioContext) {
        messageAudioContext = new AudioContextClass();
      }

      if (messageAudioContext.state === 'suspended') {
        await messageAudioContext.resume();
      }
    } catch (error) {
      // Browser may block audio; messaging remains available.
    }
  };

  window.addEventListener('pointerdown', unlockAudio);
  window.addEventListener('keydown', unlockAudio);

  return () => {
    window.removeEventListener('pointerdown', unlockAudio);
    window.removeEventListener('keydown', unlockAudio);
  };
}, []);
  useEffect(() => {
    const handlePopState = () => setPathname(window.location.pathname);
    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, []);

  useEffect(() => {
    let cancelled = false;
    apiRequest('/api/v1/users/me')
      .then((result) => {
        if (!cancelled) setCurrentUser(result?.data?.user || null);
      })
      .catch(() => {
        if (!cancelled) setCurrentUser(null);
      })
      .finally(() => {
        if (!cancelled) setAuthLoading(false);
      });
    return () => { cancelled = true; };
  }, []);

  useEffect(() => {
    if (!currentUser) { setUnreadNotifications(0); return undefined; }
    let active = true;
    apiRequest('/api/v1/notifications?limit=1').then((result) => {
      if (active) setUnreadNotifications(result?.data?.unreadCount || 0);
    }).catch(() => {});
    const refreshUnread = () => apiRequest('/api/v1/notifications?limit=1').then((result) => {
      if (active) setUnreadNotifications(result?.data?.unreadCount || 0);
    }).catch(() => {});
    const socket = io(API_URL, {
  withCredentials: true,
  transports: ['polling', 'websocket'],
  upgrade: true,
  reconnection: true,
  reconnectionAttempts: Infinity,
  reconnectionDelay: 1000,
  reconnectionDelayMax: 5000
});

socket.on('connect', () => {
  console.log('BEBANTU SOCKET CONNECTED:', socket.id);
  console.log('BEBANTU SOCKET TRANSPORT:', socket.io.engine.transport.name);
});

socket.on('connect_error', (error) => {
  console.error('BEBANTU SOCKET ERROR:', error.message);
});

socket.on('disconnect', (reason) => {
  console.warn('BEBANTU SOCKET DISCONNECTED:', reason);
});

socket.onAny((eventName, ...args) => {
  console.log('BEBANTU SOCKET EVENT:', eventName, args);
});
    socket.on('notification:new', () => {
      console.log("new notification..")
  refreshUnread();
  window.dispatchEvent(new Event('bebantu:notification'));
});
 
  socket.on('message:new', (event) => {
  console.log('MESSAGE EVENT RECEIVED:', event);

  console.log('SOUND DIAGNOSTICS:', {
    messageSoundEnabled,
    visibilityState: document.visibilityState,
    audioContextState: messageAudioContext?.state
  });

  if (messageSoundEnabled) {
    console.log('PLAYING MESSAGE SOUND');
    playBebantuMessageSound();
  } else {
    console.warn('SOUND BLOCKED BY CONDITION');
  }

  window.dispatchEvent(
    new CustomEvent('bebantu:message', { detail: event })
  );
});
    socket.on('message:request', () => window.dispatchEvent(new Event('bebantu:notification')));
    socket.on('order:updated', (event) => {
  console.log('ORDER PAYMENT UPDATE RECEIVED:', event);

  window.dispatchEvent(
    new CustomEvent('bebantu:order-updated', { detail: event })
  );
});
    window.addEventListener('bebantu:notification-read', refreshUnread);
    return () => { active = false; window.removeEventListener('bebantu:notification-read', refreshUnread); socket.disconnect(); };
  }, [currentUser]);

useEffect(() => {
  let cancelled = false;

  if (!currentUser) {
    setCartCount(0);
    return;
  }

  apiRequest('/api/v1/cart')
    .then((result) => {
      if (!cancelled) {
        setCartCount(result?.data?.itemCount || 0);
      }
    })
    .catch(() => {
      if (!cancelled) setCartCount(0);
    });

  return () => {
    cancelled = true;
  };
}, [currentUser]);
  function handleAuthenticated(user) {
    setCurrentUser(user);
    setAuthLoading(false);
    navigate('/');
  }

  async function signOut() {
    try {
      await apiRequest('/api/v1/auth/logout', { method: 'POST' });
    } finally {
      setCurrentUser(null);
      navigate('/');
    }
  }

  const authModes = {
    '/login': 'login',
    '/register': 'register',
    '/verify-email': 'verify',
    '/forgot-password': 'forgot',
    '/reset-password': 'reset',
  };
  const authMode = authModes[pathname];
  useEffect(() => {
    if (pathname === '/messages') setActiveNav('Messages');
    else if (pathname === '/notifications') setActiveNav('Notifications');
    else if (pathname === '/business' || pathname === '/business/' || pathname === '/business-center' || pathname === '/business-center/') setActiveNav('Business');
    else if (pathname === '/explore' || pathname === '/explore/') setActiveNav('Explore');
    else if (pathname === '/') setActiveNav('Home');
  }, [pathname]);
  useEffect(() => {
    if (!authLoading && !currentUser && ['/messages', '/notifications', '/business-center'].includes(pathname)) navigate('/login');
  }, [authLoading, currentUser, pathname]);
  const memberProfileMatch = pathname.match(/^\/members\/([A-Za-z0-9_]+)\/?$/);
  const businessPage = pathname === '/business' || pathname === '/business/';
  const explorePage = pathname === '/explore' || pathname === '/explore/';
  const businessCenterPage = pathname === '/business-center' || pathname === '/business-center/';
  const storeMatch = pathname.match(/^\/stores\/([^/]+)\/?$/);
  const kingdomDirectoryPage = pathname === '/kingdoms' || pathname === '/kingdoms/';
  const kingdomMatch = pathname.match(/^\/kingdoms\/([^/]+)\/?$/);
  const productMatch = pathname.match(/^\/products\/([^/]+)\/?$/);
  const cartPage = pathname === '/cart' || pathname === '/cart/';
  const checkoutPage = pathname === '/checkout' || pathname === '/checkout/';
  const ordersPage = pathname === '/orders' || pathname === '/orders/';
  const messagesPage = pathname === '/messages' || pathname === '/messages/';
  const notificationsPage = pathname === '/notifications' || pathname === '/notifications/';
  const orderMatch = pathname.match(/^\/orders\/([^/]+)\/?$/);

  if (authMode) {
    return <AuthScreen key={pathname} initialMode={authMode} onAuthenticated={handleAuthenticated} />;
  }

  if (authLoading) {
    return <main className="bb-app bb-app-loading"><div className="bb-loading-mark">B</div><p>Preparing your Bebantu experience…</p></main>;
  }

  const navigation = ['Home', 'Explore', 'Create', 'Business', 'Messages'];
  const handleNavigation = (item) => {
  if (item === 'Business') {
    setActiveNav('Business');
    navigate('/business');
    return;
  }

  if (item === 'Create') {
    if (!currentUser) {
      navigate('/login');
      return;
    }

    setActiveNav('Create');
    setComposerType('POST');
    setComposerOpen(true);
    return;
  }

  if (item === 'Messages' || item === 'Notifications') {
    if (!currentUser) { navigate('/login'); return; }
    setActiveNav(item);
    navigate(item === 'Messages' ? '/messages' : '/notifications');
    return;
  }

  setActiveNav(item);
  if (item === 'Home') {
    navigate('/');
    return;
  }
  if (item === 'Explore') {
    navigate('/explore');
    return;
  }
};
const toggleMessageSound = () => {
  setMessageSoundEnabled((current) => {
    const next = !current;
    localStorage.setItem('bebantu_message_sound', String(next));
    return next;
  });
};
  return (
    <main className="bb-app">
      <header className="bb-header">
        <a className="bb-brand" href="/" aria-label="Bebantu home" onClick={(e) => { e.preventDefault(); navigate('/'); }}>
          <span className="bb-brand-mark">B</span><span className="bb-brand-name">BANTU</span>
        </a>
        <nav className="bb-nav" aria-label="Main navigation">
          {navigation.map((item) => (
            <button key={item} className={[activeNav === item ? 'active' : '', item === 'Create' ? 'bb-nav-create' : ''].filter(Boolean).join(' ')} onClick={() => handleNavigation(item)} type="button">{item === 'Create' ? '+ Create' : ['Messages', 'Notifications'].includes(item) ? <span className="bb-nav-icon-only" title={item}><NavIcon name={item.toLowerCase()} /></span> : item === 'Business' ? <><NavIcon name="business" /> <span>Business</span></> : item}</button>
          ))}
        </nav>
        {currentUser ? (
          <div className="bb-account-actions">
            <button
  type="button"
  className="bb-cart-header-button"
  onClick={() => {
    if (!currentUser) {
      navigate('/login');
      return;
    }
    navigate('/cart');
  }}
  aria-label={`Shopping cart, ${cartCount} items`}
>
  <svg viewBox="0 0 24 24" aria-hidden="true">
    <path d="M3 3h2l2.4 12.2a2 2 0 0 0 2 1.6h8.8a2 2 0 0 0 2-1.6L22 7H6" />
    <circle cx="10" cy="21" r="1" />
    <circle cx="18" cy="21" r="1" />
  </svg>
  <span>Cart</span>
  {cartCount > 0 && (
    <span className="bb-cart-count">
      {cartCount > 99 ? '99+' : cartCount}
    </span>
  )}
</button>
            <button type="button" className="bb-header-notification-button bb-icon-only-action" onClick={() => { setActiveNav('Notifications'); navigate('/notifications'); }} aria-label={`Notifications, ${unreadNotifications} unread`} title="Notifications" ><NavIcon name="notifications" />{unreadNotifications > 0 && <span>{unreadNotifications > 99 ? '99+' : unreadNotifications}</span>}
          </button>
          <button type="button" className="bb-header-notification-button bb-icon-only-action"  onClick={toggleMessageSound}
  aria-label={messageSoundEnabled ? 'Turn message sounds off' : 'Turn message sounds on'}
  title={messageSoundEnabled ? 'Message sounds on' : 'Message sounds off'}
>
  <span aria-hidden="true">{messageSoundEnabled ? '♪' : '♩'}</span>
</button>
            <button type="button" className="bb-orders-header-button" onClick={() => navigate('/orders')}>Orders</button>
            <span className="bb-account-name">{currentUser.displayName || currentUser.username}</span>
            <button className="bb-profile-button" type="button" onClick={() => navigate(`/members/${encodeURIComponent(currentUser.username)}`)}>
              <span className="bb-avatar bb-avatar-small">{(currentUser.displayName || currentUser.username || 'B').charAt(0).toUpperCase()}</span>
              <span>My profile</span>
            </button>
            <button className="bb-signout-button" type="button" onClick={signOut}>Sign out</button>
          </div>
        ) : (
          <div className="bb-auth-header-actions">
            <button type="button" onClick={() => navigate('/login')}>Sign in</button>
            <button type="button" className="bb-header-join" onClick={() => navigate('/register')}>Join Bebantu</button>
          </div>
        )}
      </header>

      <div className="bb-page">
        <aside className="bb-sidebar">
          <p className="bb-sidebar-label">YOUR SPACE</p>
          {currentUser && (
            <button className="bb-sidebar-link" type="button" onClick={() => navigate(`/members/${encodeURIComponent(currentUser.username)}`)}>◉ <span>My profile</span></button>
          )}
          <button className={`bb-sidebar-link ${pathname === '/' ? 'selected' : ''}`} type="button" onClick={() => handleNavigation('Home')}>⌂ <span>Home</span></button>
          <button className={`bb-sidebar-link ${explorePage ? 'selected' : ''}`} type="button" onClick={() => handleNavigation('Explore')}>◎ <span>Explore community</span></button>
          <button className="bb-sidebar-link" type="button" onClick={() => navigate('/kingdoms')}>♛ <span>Kingdoms</span></button>
          <button className="bb-sidebar-link" type="button" onClick={() => handleNavigation('Create')}>＋ <span>Create a post</span></button>
        <button className="bb-sidebar-link" type="button"  onClick={() => { if (!currentUser) navigate('/login'); else navigate('/business-center'); }}>▣ <span>My business</span>
</button>
          <button className="bb-sidebar-link" type="button" onClick={() => navigate('/business')}>◇ <span>Marketplace</span></button>
          <div className="bb-sidebar-note">
            <span className="bb-note-icon">✦</span><strong>Welcome to Bebantu</strong>
            <p>One place to connect, discover and grow.</p>
          </div>
        </aside>

        <section className="bb-home-content">
         {businessPage ? (
  <BusinessDiscovery apiRequest={apiRequest} navigate={navigate} currentUser={currentUser} />
) : explorePage ? (
  <>
    <div className="bb-explore-hero">
      <p className="bb-eyebrow">DISCOVER BEBANTU</p>
      <h1>Explore your community</h1>
      <p>Find conversations, people, products and ideas shared across Bebantu.</p>
      <button type="button" onClick={() => navigate('/business')}>Discover businesses <span aria-hidden="true">↗</span></button>
    </div>
    <section className="bb-feed-section">
      <div className="bb-section-heading"><div><h2>Discover posts</h2><p>Explore the latest community activity.</p></div></div>
      <HomeFeed currentUser={currentUser} onOpenProduct={(productId) => navigate(`/products/${encodeURIComponent(productId)}`)} refreshKey={feedRefreshKey} onSignIn={() => navigate('/login')} navigate={navigate} onEditPost={(post) => { setEditingPost(post); setComposerType(post.type === 'STORY' ? 'STORY' : 'POST'); setComposerOpen(true); }} />
    </section>
  </>
) : businessCenterPage ? (
  <BusinessCenter apiRequest={apiRequest} navigate={navigate} />
) : messagesPage ? (
  <MessagingCenter apiRequest={apiRequest} currentUser={currentUser} navigate={navigate} />
) : notificationsPage ? (
  <NotificationCenter apiRequest={apiRequest} navigate={navigate} />
) : checkoutPage ? (
  <CheckoutPage apiRequest={apiRequest} navigate={navigate} currentUser={currentUser} onCartChange={setCartCount} />
) : ordersPage || orderMatch ? (
  <OrdersPage apiRequest={apiRequest} navigate={navigate} currentUser={currentUser} orderId={orderMatch ? decodeURIComponent(orderMatch[1]) : null} onCartChange={setCartCount} />
) : cartPage ? (
  <CartPage
    apiRequest={apiRequest}
    navigate={navigate}
    currentUser={currentUser}
    onCartChange={setCartCount}
  />
) : productMatch ? (
  <ProductDetails
  productId={decodeURIComponent(productMatch[1])}
  apiRequest={apiRequest}
  navigate={navigate}
  currentUser={currentUser}
/>
) : storeMatch ? (
  <BusinessStorefront slug={decodeURIComponent(storeMatch[1])} apiRequest={apiRequest} navigate={navigate} />
) : kingdomDirectoryPage ? (
  <KingdomDirectory apiRequest={apiRequest} navigate={navigate} currentUser={currentUser} />
) : kingdomMatch ? (
  <KingdomPage
    kingdomIdentifier={decodeURIComponent(kingdomMatch[1])}
    apiRequest={apiRequest}
    navigate={navigate}
  />
) : memberProfileMatch ? (
  <MemberProfile
              username={decodeURIComponent(memberProfileMatch[1])}
              currentUser={currentUser}
              apiRequest={apiRequest}
              navigate={navigate}
            />
          ) : (
            <>
          <div className="bb-welcome">
            <div>
              <p className="bb-eyebrow">YOUR WORLD, CONNECTED</p>
              <h1>Community</h1>
              <p>See what people and businesses are sharing.</p>
              <button type="button" className="bb-welcome-kingdom-link" onClick={() => navigate('/kingdoms')}>
                Explore kingdoms <span aria-hidden="true">↗</span>
              </button>
            </div>
            <div className="bb-welcome-mark">B</div>
          </div>

          <section className="bb-stories-section">
            <div className="bb-section-heading">
              <div><h2>Stories</h2><p>Moments from your community</p></div>
              <span className="bb-live-label">24 HOURS</span>
            </div>
            <StoryGallery
              navigate={navigate}
              refreshKey={storyRefreshKey}
              onCreateStory={() => {
                if (!currentUser) { navigate('/login'); return; }
                setActiveNav('Create');
                setComposerType('STORY');
                setComposerOpen(true);
              }}
            />
          </section>

          <section className="bb-feed-section">
            <div className="bb-section-heading">
              <div><h2>{currentUser ? 'Your feed' : 'Community feed'}</h2><p>Updates from your community</p></div>
            </div>
            <HomeFeed
              currentUser={currentUser}
              onOpenProduct={(productId) => navigate(`/products/${encodeURIComponent(productId)}`)}
              refreshKey={feedRefreshKey}
              onSignIn={() => navigate('/login')}
              navigate={navigate}
              onEditPost={(post) => {
                setEditingPost(post);
                setComposerType(post.type === 'STORY' ? 'STORY' : 'POST');
                setComposerOpen(true);
              }}
            />
          </section>
            </>
          )}
        </section>

        <aside className="bb-right-sidebar">
          <div className="bb-discover-card">
            <span className="bb-discover-symbol">✦</span><p className="bb-eyebrow">DISCOVER MORE</p>
            <h3>Good things happen when we connect.</h3>
            <p>Explore people, ideas and businesses across the Bebantu community.</p>
            {!currentUser && <button className="bb-discover-join" type="button" onClick={() => navigate('/register')}>Join the community</button>}
          </div>
        </aside>
      </div>

      <MobileNavigation activeNav={activeNav} onNavigate={handleNavigation} />
      {composerOpen && currentUser && (
        <PublishComposer
          initialType={composerType}
          postToEdit={editingPost}
          onClose={() => {
            setComposerOpen(false);
            setEditingPost(null);
            setActiveNav('Home');
          }}
          onPublished={(publishedType) => {
            setFeedRefreshKey((value) => value + 1);
            if (publishedType === 'STORY') setStoryRefreshKey((value) => value + 1);
          }}
        />
      )}
      <footer className="bb-footer">BEBANTU 2.0 <span>·</span> CONNECT. DISCOVER. GROW.</footer>
    </main>
  );
}

createRoot(document.getElementById('root')).render(
  <React.StrictMode><App /></React.StrictMode>
);
