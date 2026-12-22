
import React,{ useEffect, useMemo, useState } from 'react';
import './StoryGallery.css';

const API_URL =
  import.meta.env.VITE_API_URL || 'http://localhost:4000';

function getAuthorName(author) {
  return author?.displayName || author?.username || 'Member';
}

function getStoryImage(story) {
  const url = story.media?.[0]?.url || story.product?.images?.[0]?.url || null;
  if (!url) return null;
  return /^https?:\/\//i.test(url) ? url : `${API_URL}${url.startsWith('/') ? '' : '/'}${url}`;
}

function groupStories(stories) {
  const groups = new Map();

  for (const story of stories) {
    const authorId = story.author?.id;
    if (!authorId) continue;

    if (!groups.has(authorId)) {
      groups.set(authorId, {
        author: story.author,
        stories: []
      });
    }

    groups.get(authorId).stories.push(story);
  }

  return [...groups.values()]
    .map(group => ({
      ...group,
      stories: group.stories.sort(
        (a, b) => new Date(a.createdAt) - new Date(b.createdAt)
      )
    }))
    .sort((a, b) =>
      new Date(b.stories.at(-1).createdAt) -
      new Date(a.stories.at(-1).createdAt)
    );
}

export default function StoryGallery({ onCreateStory, refreshKey = 0, navigate }) {
  const [stories, setStories] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [galleryOpen, setGalleryOpen] = useState(false);
  const [activeGroup, setActiveGroup] = useState(null);
  const [activeStoryIndex, setActiveStoryIndex] = useState(0);

  const groups = useMemo(
    () => groupStories(stories),
    [stories]
  );

  async function loadStories() {
    try {
      setError('');

      const response = await fetch(
        `${API_URL}/api/v1/posts/stories`,
        { credentials: 'include' }
      );

      if (!response.ok) {
        throw new Error(
          response.status === 401
            ? 'Please sign in to view stories.'
            : 'Unable to load stories.'
        );
      }

      const result = await response.json();
      setStories(result.data || []);
    } catch (err) {
      setError(err.message || 'Unable to load stories.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadStories();
  }, [refreshKey]);

  useEffect(() => {
    if (!galleryOpen && !activeGroup) return;

    function handleKeyDown(event) {
      if (event.key === 'Escape') {
        if (activeGroup) {
          setActiveGroup(null);
        } else {
          setGalleryOpen(false);
        }
      }

      if (activeGroup && event.key === 'ArrowRight') {
        nextStory();
      }

      if (activeGroup && event.key === 'ArrowLeft') {
        previousStory();
      }
    }

    document.addEventListener('keydown', handleKeyDown);
    document.body.style.overflow = 'hidden';

    return () => {
      document.removeEventListener('keydown', handleKeyDown);
      document.body.style.overflow = '';
    };
  }, [galleryOpen, activeGroup, activeStoryIndex]);

  function openStory(group) {
    setActiveGroup(group);
    setActiveStoryIndex(0);
  }

  function nextStory() {
    if (!activeGroup) return;

    if (activeStoryIndex < activeGroup.stories.length - 1) {
      setActiveStoryIndex(index => index + 1);
    } else {
      setActiveGroup(null);
    }
  }

  function previousStory() {
    setActiveStoryIndex(index => Math.max(0, index - 1));
  }

  const activeStory = activeGroup?.stories[activeStoryIndex];

  return (
    <>
      <section className="bebantu-stories">
       <div className="stories-heading">
  <h2>Stories</h2>

  <button
    className="stories-see-all"
    onClick={() => setGalleryOpen(true)}
    disabled={!groups.length}
  >
    See all <span>→</span>
  </button>
</div>
        <div className="stories-strip">
          <button
            className="story-create"
            onClick={() => onCreateStory ? onCreateStory() : setGalleryOpen(true)}
          >
            <span className="story-create-icon">+</span>
            <span>Your story</span>
          </button>

          {groups.slice(0, 8).map(group => {
            const preview = getStoryImage(
              group.stories[group.stories.length - 1]
            );

            return (
              <button
                className="story-avatar"
                key={group.author.id}
                onClick={() => {
                  setGalleryOpen(true);
                  openStory(group);
                }}
              >
                <span className="story-avatar-ring">
                  {preview ? (
                    <img src={preview} alt="" />
                  ) : (
                    <span className="story-avatar-fallback">
                      {getAuthorName(group.author).charAt(0).toUpperCase()}
                    </span>
                  )}
                </span>
                <span className="story-avatar-name">
                  {getAuthorName(group.author)}
                </span>
              </button>
            );
          })}
        </div>

        {error && <p className="stories-error">{error}</p>}
        {!loading && !error && !groups.length && (
          <p className="stories-empty">
            Your community is quiet for now. Stories from your connections
            will appear here.
          </p>
        )}
      </section>

      {galleryOpen && (
        <div
          className="story-gallery-backdrop"
          onMouseDown={event => {
            if (event.target === event.currentTarget) {
              setGalleryOpen(false);
            }
          }}
        >
          <section
            className="story-gallery-dialog"
            role="dialog"
            aria-modal="true"
            aria-label="Community stories"
          >
            <header className="story-gallery-header">
              <div>
                <span className="stories-eyebrow">BEBANTU COMMUNITY</span>
                <h2>Discover stories</h2>
                <p>Updates from people in your community.</p>
              </div>

              <button
                className="story-close-button"
                onClick={() => setGalleryOpen(false)}
                aria-label="Close stories"
              >
                ×
              </button>
            </header>

            {loading ? (
              <div className="story-gallery-message">
                Loading stories...
              </div>
            ) : groups.length ? (
              <div className="story-gallery-grid">
                {groups.map((group, index) => {
                  const latest = group.stories[group.stories.length - 1];
                  const preview = getStoryImage(latest);

                  return (
                    <button
                      key={group.author.id}
                      className={`story-gallery-card story-card-${index % 4}`}
                      onClick={() => openStory(group)}
                    >
                      {preview ? (
                        <img
                          className="story-gallery-image"
                          src={preview}
                          alt=""
                        />
                      ) : (
                        <div className="story-gallery-placeholder">
                          {getAuthorName(group.author).charAt(0)}
                        </div>
                      )}

                      <span className="story-gallery-shade" />

                      <span className="story-gallery-author">
                        <span className="story-mini-avatar">
                          {getAuthorName(group.author).charAt(0)}
                        </span>
                        <span>
                          <strong>{getAuthorName(group.author)}</strong>
                          <small>
                            {group.stories.length}{' '}
                            {group.stories.length === 1 ? 'story' : 'stories'}
                          </small>
                        </span>
                      </span>

                      <span className="story-gallery-play">▶</span>
                    </button>
                  );
                })}
              </div>
            ) : (
              <div className="story-gallery-message">
                No active stories yet. Be the first to share something.
              </div>
            )}
          </section>
        </div>
      )}

      {activeGroup && activeStory && (
        <div className="story-viewer-backdrop">
          <section
            className="story-viewer"
            role="dialog"
            aria-modal="true"
            aria-label={`${getAuthorName(activeGroup.author)}'s story`}
          >
            <header className="story-viewer-top">
              <div className="story-progress-list">
                {activeGroup.stories.map((story, index) => (
                  <span
                    key={story.id}
                    className={
                      index <= activeStoryIndex
                        ? 'story-progress active'
                        : 'story-progress'
                    }
                  />
                ))}
              </div>

              <div className="story-viewer-author">
                {activeGroup.author.username ? (
                  <a
                    className="story-mini-avatar story-profile-avatar-link"
                    href={`/members/${encodeURIComponent(activeGroup.author.username)}`}
                    onClick={event => {
                      event.stopPropagation();
                      if (navigate) {
                        event.preventDefault();
                        navigate(`/members/${encodeURIComponent(activeGroup.author.username)}`);
                      }
                      setActiveGroup(null);
                    }}
                    aria-label={`View ${getAuthorName(activeGroup.author)}'s profile`}
                  >
                    {getAuthorName(activeGroup.author).charAt(0)}
                  </a>
                ) : (
                  <span className="story-mini-avatar">{getAuthorName(activeGroup.author).charAt(0)}</span>
                )}
                {activeGroup.author.username ? (
                  <a
                    className="story-viewer-author-link"
                    href={`/members/${encodeURIComponent(activeGroup.author.username)}`}
                    onClick={event => {
                      event.stopPropagation();
                      if (navigate) {
                        event.preventDefault();
                        navigate(`/members/${encodeURIComponent(activeGroup.author.username)}`);
                      }
                      setActiveGroup(null);
                    }}
                  >{getAuthorName(activeGroup.author)}</a>
                ) : <strong>{getAuthorName(activeGroup.author)}</strong>}
                <button
                  className="story-close-button"
                  onClick={() => setActiveGroup(null)}
                  aria-label="Close viewer"
                >
                  ×
                </button>
              </div>
            </header>

            <div className="story-viewer-content">
              {activeStory.media?.[0]?.mediaType === 'VIDEO' ? (
                <video
                  src={activeStory.media[0].url}
                  controls
                  autoPlay
                  playsInline
                />
              ) : (
                <img
                  src={getStoryImage(activeStory)}
                  alt={activeStory.body || 'Community story'}
                />
              )}

              {activeStory.body && (
                <p className="story-viewer-caption">
                  {activeStory.body}
                </p>
              )}

              <button
                className="story-viewer-hit story-hit-left"
                onClick={previousStory}
                aria-label="Previous story"
              />

              <button
                className="story-viewer-hit story-hit-right"
                onClick={nextStory}
                aria-label="Next story"
              />
            </div>

            {activeStory.product && (
              <div className="story-catalog-footer">
                <div className="story-catalog-actions">
                  {(activeStory.resellerListing?.business?.slug || activeStory.product?.business?.slug) && (
                    <a className="story-business-link" href={`/stores/${encodeURIComponent((activeStory.resellerListing?.business || activeStory.product.business).slug)}`}>Visit { (activeStory.resellerListing?.business || activeStory.product.business).name }’s store →</a>
                  )}
                  <a
                    className="story-product-link"
                    href={activeStory.resellerListing
                      ? `/products/${encodeURIComponent(activeStory.product.id)}?resellerListingId=${encodeURIComponent(activeStory.resellerListing.id)}`
                      : `/products/${encodeURIComponent(activeStory.product.id)}`}
                  >
                    View product in catalog <span aria-hidden="true">→</span>
                  </a>
                </div>
              </div>
            )}
          </section>
        </div>
      )}
    </>
  );
}
