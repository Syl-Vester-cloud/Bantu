import { randomBytes } from 'node:crypto';

import express from 'express';

import { prisma } from '../config/database.js';
import { requireAuth,optionalAuth } from '../middleware/require-auth.js';
import { createNotification } from '../services/notifications.js';

export const postsRouter = express.Router();

const STORY_DURATION_MS = 24 * 60 * 60 * 1000;
const MAX_BODY_LENGTH = 5000;
const FEED_LIMIT = 30;
const STORY_LIMIT = 50;


function calculateVariantAvailability(variant) {
  const stock = (variant.inventoryLevels || []).reduce(
    (total, level) => total + Math.max(0, level.onHand - level.reserved),
    0
  );

  return !variant.manageStock || variant.allowBackorder || stock > 0;
}

function catalogVariantSelect() {
  return {
    id: true,
    title: true,
    price: true,
    isActive: true,
    manageStock: true,
    allowBackorder: true,
    inventoryLevels: {
      where: {
        location: {
          isActive: true
        }
      },
      select: {
        onHand: true,
        reserved: true
      }
    }
  };
}

// Authenticated product catalog for the post/story composer.
postsRouter.get('/catalog', requireAuth, async (req, res, next) => {
  try {
    const userId = req.auth.user.id;

    const [products, resellerListings] = await Promise.all([
      prisma.product.findMany({
        where: {
          status: 'ACTIVE',
          business: {
            ownerId: userId
          }
        },
        orderBy: {
          createdAt: 'desc'
        },
        select: {
          id: true,
          title: true,
          description: true,
          currency: true,
          slug: true,
          business: {
            select: {
              id: true,
              name: true,
              slug: true
            }
          },
          images: {
            orderBy: [
              { isPrimary: 'desc' },
              { position: 'asc' }
            ],
            take: 1,
            select: {
              url: true,
              altText: true
            }
          },
          variants: {
            where: {
              isActive: true
            },
            select: catalogVariantSelect()
          }
        }
      }),

      prisma.resellerListing.findMany({
        where: {
          resellerId: userId,
          status: 'ACTIVE',
          product: {
            status: 'ACTIVE',
            allowReselling: true
          },
          variant: {
            isActive: true
          }
        },
        orderBy: {
          createdAt: 'desc'
        },
        select: {
          id: true,
          productId: true,
          retailPrice: true,
          currency: true,
          publicSlug: true,
          product: {
            select: {
              id: true,
              title: true,
              description: true,
              images: {
                orderBy: [
                  { isPrimary: 'desc' },
                  { position: 'asc' }
                ],
                take: 1,
                select: {
                  url: true,
                  altText: true
                }
              },
              business: {
                select: {
                  id: true,
                  name: true,
                  slug: true
                }
              }
            }
          },
          variant: {
            select: catalogVariantSelect()
          }
        }
      })
    ]);

    return res.json({
      data: {
        myProducts: products.map((product) => ({
          id: product.id,
          title: product.title,
          description: product.description,
          currency: product.currency,
          slug: product.slug,
          business: product.business,
          image: product.images[0] || null,
          variants: product.variants.map((variant) => ({
            id: variant.id,
            title: variant.title,
            price: variant.price.toString(),
            available: calculateVariantAvailability(variant)
          }))
        })),

        myResellerListings: resellerListings.map((listing) => ({
          id: listing.id,
          productId: listing.productId,
          retailPrice: listing.retailPrice.toString(),
          currency: listing.currency,
          publicSlug: listing.publicSlug,
          product: {
            id: listing.product.id,
            title: listing.product.title,
            description: listing.product.description,
            image: listing.product.images[0] || null,
            business: listing.product.business
          },
          variant: {
            id: listing.variant.id,
            title: listing.variant.title,
            available: calculateVariantAvailability(listing.variant)
          }
        }))
      }
    });
  } catch (error) {
    next(error);
  }
});


const authorSelect = {
  id: true,
  username: true,
  displayName: true
};

const postInclude = {
  author: {
    select: authorSelect
  },
  media: {
    orderBy: {
      position: 'asc'
    }
  },
  product: {
    select: {
      id: true,
      title: true,
      shortDescription: true,
      description: true,
      currency: true,
      status: true,
      business: { select: { id: true, name: true, slug: true, logoUrl: true } },
      variants: {
        where: { isActive: true },
        orderBy: { isDefault: 'desc' },
        select: {
          id: true,
          title: true,
          price: true,
          isDefault: true
        }
      },
      images: {
        orderBy: [
          { isPrimary: 'desc' },
          { position: 'asc' }
        ],
        select: {
          id: true,
          mediaType: true,
          url: true,
          altText: true,
          isPrimary: true,
          position: true
        }
      }
    }
  },
  resellerListing: {
    select: {
      id: true,
      variantId: true,
      retailPrice: true,
      currency: true,
      publicSlug: true,
      status: true,
      description: true,
      business: { select: { id: true, name: true, slug: true, logoUrl: true } }
    }
  }
};

function publicPost(post) {
  const isResellerPost = Boolean(post.resellerListingId);

  return {
    id: post.id,
    type: post.type,
    body: post.body,
    createdAt: post.createdAt,
    expiresAt: post.expiresAt,
    allowSocialSharing: post.allowSocialSharing,
    allowResharingToSell: post.allowResharingToSell,
    author: post.author,
    media: post.media,
    product: post.product
      ? {
          id: post.product.id,
          title: post.product.title,
          shortDescription: isResellerPost ? null : post.product.shortDescription,
          description: isResellerPost ? (post.resellerListing?.description || null) : post.product.description,
          currency: post.product.currency,
          business: isResellerPost ? null : post.product.business,
          variants: post.product.variants
            .filter(variant => !isResellerPost || variant.id === post.resellerListing?.variantId)
            .map(variant => ({
              ...variant,
              price: isResellerPost ? post.resellerListing.retailPrice.toString() : variant.price.toString()
            })),
          images: post.product.images
        }
      : null,
    resellerListing: isResellerPost && post.resellerListing
      ? {
          id: post.resellerListing.id,
          retailPrice: post.resellerListing.retailPrice,
          currency: post.resellerListing.currency,
          publicSlug: post.resellerListing.publicSlug,
          description: post.resellerListing.description,
          business: post.resellerListing.business
        }
      : null
  };
}

async function getVisibleAuthorIds(userId) {
  const connections = await prisma.connection.findMany({
    where: {
      acceptedAt: { not: null },
      OR: [
        { userAId: userId },
        { userBId: userId }
      ]
    },
    select: {
      userAId: true,
      userBId: true
    }
  });

  const ids = new Set([userId]);

  for (const connection of connections) {
    ids.add(connection.userAId);
    ids.add(connection.userBId);
  }

  return [...ids];
}
async function getAccessiblePost(postId, userId) {
  const post = await prisma.post.findFirst({
    where: {
      id: postId,
      type: 'POST',
      status: 'PUBLISHED'
    },
    select: {
      id: true,
      authorId: true,
      audience: true,
      selectedViewers: {
        select: { userId: true }
      },
      productId: true,
      product: {
        select: { status: true }
      },
      resellerListingId: true,
      resellerListing: {
        select: { status: true }
      }
    }
  });

  if (!post) return null;

  if (post.productId && post.product?.status !== 'ACTIVE') {
    return null;
  }

  if (
    post.resellerListingId &&
    post.resellerListing?.status !== 'ACTIVE'
  ) {
    return null;
  }

  if (post.authorId === userId || post.audience === 'PUBLIC') {
    return post;
  }

  if (post.audience === 'SELECTED_PEOPLE') {
    return post.selectedViewers.some(
      viewer => viewer.userId === userId
    ) ? post : null;
  }

  if (post.audience === 'CONNECTIONS') {
    const visibleAuthors = await getVisibleAuthorIds(userId);
    return visibleAuthors.includes(post.authorId) ? post : null;
  }

  return null;
}
function visiblePostFilter(post) {
  if (post.productId && post.product?.status !== 'ACTIVE') {
    return false;
  }

  if (
    post.resellerListingId &&
    post.resellerListing?.status !== 'ACTIVE'
  ) {
    return false;
  }

  return true;
}

// Create a permanent post or 24-hour story.
postsRouter.post('/', requireAuth, async (req, res, next) => {
  try {
    const userId = req.auth.user.id;

    const {
  type = 'POST',
  body,
  productId = null,
  resellerListingId = null,
  audience,
  selectedViewerIds = [],
  mediaAssetIds = []
} = req.body ?? {};

    if (!['POST', 'STORY'].includes(type)) {
      return res.status(400).json({
        error: {
          code: 'INVALID_POST_TYPE',
          message: 'Choose POST or STORY.'
        }
      });
    }
    
const hasProduct = Boolean(productId || resellerListingId);
// Product posts and product stories require the member to own
// at least one active business.
if (hasProduct) {
  const activeBusiness = await prisma.business.findFirst({
    where: {
      ownerId: userId,
      status: 'ACTIVE'
    },
    select: {
      id: true
    }
  });

  if (!activeBusiness) {
    return res.status(403).json({
      error: {
        code: 'ACTIVE_BUSINESS_REQUIRED',
        message: 'Register an active business before publishing product posts or stories.'
      }
    });
  }
}

const postAudience = audience ??
  (hasProduct ? 'PUBLIC' : 'CONNECTIONS');

const validAudiences = [
  'PUBLIC',
  'CONNECTIONS',
  'SELECTED_PEOPLE',
  'ONLY_ME'
];

if (!validAudiences.includes(postAudience)) {
  return res.status(400).json({
    error: {
      code: 'INVALID_POST_AUDIENCE',
      message: 'Choose a valid audience.'
    }
  });
}

if (
  !Array.isArray(selectedViewerIds) ||
  selectedViewerIds.length > 100 ||
  selectedViewerIds.some(
    id => typeof id !== 'string' || !id.trim()
  ) ||
  new Set(selectedViewerIds).size !== selectedViewerIds.length
) {
  return res.status(400).json({
    error: {
      code: 'INVALID_SELECTED_VIEWERS',
      message: 'Choose up to 100 unique valid accounts.'
    }
  });
}

if (
  !Array.isArray(mediaAssetIds) ||
  mediaAssetIds.length > 10 ||
  mediaAssetIds.some(
    id => typeof id !== 'string' || !id.trim()
  ) ||
  new Set(mediaAssetIds).size !== mediaAssetIds.length
) {
  return res.status(400).json({
    error: {
      code: 'INVALID_MEDIA_ASSETS',
      message: 'Choose up to 10 unique valid uploaded images.'
    }
  });
}

if (mediaAssetIds.length > 0) {
  const ownedAssets = await prisma.mediaAsset.findMany({
    where: {
      id: { in: mediaAssetIds },
      ownerId: userId,
      mediaType: 'IMAGE',
      status: 'READY'
    },
    select: { id: true }
  });

  if (ownedAssets.length !== mediaAssetIds.length) {
    return res.status(400).json({
      error: {
        code: 'INVALID_MEDIA_ASSETS',
        message: 'One or more images are unavailable or do not belong to you.'
      }
    });
  }
}

if (
  postAudience === 'SELECTED_PEOPLE' &&
  selectedViewerIds.length === 0
) {
  return res.status(400).json({
    error: {
      code: 'SELECTED_VIEWERS_REQUIRED',
      message: 'Choose at least one person.'
    }
  });
}

if (
  postAudience !== 'SELECTED_PEOPLE' &&
  selectedViewerIds.length > 0
) {
  return res.status(400).json({
    error: {
      code: 'UNEXPECTED_SELECTED_VIEWERS',
      message: 'Selected people are only allowed with that audience option.'
    }
  });
}

if (postAudience === 'SELECTED_PEOPLE') {
  const activeViewers = await prisma.user.findMany({
    where: {
      id: { in: selectedViewerIds },
      status: 'ACTIVE'
    },
    select: { id: true }
  });

  if (activeViewers.length !== selectedViewerIds.length) {
    return res.status(400).json({
      error: {
        code: 'INVALID_SELECTED_VIEWERS',
        message: 'One or more selected accounts are unavailable.'
      }
    });
  }
}


    const cleanBody = typeof body === 'string'
      ? body.trim()
      : '';

    if (cleanBody.length > MAX_BODY_LENGTH) {
      return res.status(400).json({
        error: {
          code: 'BODY_TOO_LONG',
          message: 'Post content cannot exceed 5000 characters.'
        }
      });
    }

    if (
      !cleanBody &&
      !productId &&
      !resellerListingId &&
      mediaAssetIds.length === 0
    ) {
      return res.status(400).json({
        error: {
          code: 'EMPTY_POST',
          message: 'Add some text or attach a product.'
        }
      });
    }

    if (
      (productId !== null && typeof productId !== 'string') ||
      (resellerListingId !== null && typeof resellerListingId !== 'string')
    ) {
      return res.status(400).json({
        error: {
          code: 'INVALID_PRODUCT_REFERENCE',
          message: 'Invalid product or reseller listing.'
        }
      });
    }

    if (resellerListingId && !productId) {
      return res.status(400).json({
        error: {
          code: 'PRODUCT_REQUIRED',
          message: 'A reseller post must reference its original product.'
        }
      });
    }
if (productId) {
  if (resellerListingId) {
    // Validate the reseller listing and its original seller's product.
    const listing = await prisma.resellerListing.findUnique({
      where: {
        id: resellerListingId
      },
      include: {
        product: {
          select: {
            id: true,
            status: true,
            allowReselling: true,
            business: {
              select: {
                status: true
              }
            }
          }
        },
        business: { select: { id: true, name: true, status: true } },
        variant: {
          select: {
            id: true,
            productId: true,
            isActive: true,
            manageStock: true,
            allowBackorder: true,
            inventoryLevels: {
              where: {
                location: {
                  isActive: true
                }
              },
              select: {
                onHand: true,
                reserved: true
              }
            }
          }
        }
      }
    });

    if (
      !listing ||
      listing.resellerId !== userId ||
      listing.productId !== productId ||
      listing.status !== 'ACTIVE' ||
      listing.product.status !== 'ACTIVE' ||
      listing.product.business.status !== 'ACTIVE' ||
      !listing.product.allowReselling ||
      !listing.business ||
      listing.business.status !== 'ACTIVE' ||
      !listing.variant.isActive ||
      listing.variant.productId !== productId
    ) {
      return res.status(403).json({
        error: {
          code: 'INVALID_RESELLER_LISTING',
          message: 'This reseller listing is no longer available for publishing.'
        }
      });
    }

    if (!calculateVariantAvailability(listing.variant)) {
      return res.status(409).json({
        error: {
          code: 'PRODUCT_OUT_OF_STOCK',
          message: 'The original seller currently has no available stock for this product variant.'
        }
      });
    }
  } else {
    // Validate that the product belongs to the member's active business.
    const product = await prisma.product.findFirst({
      where: {
        id: productId,
        status: 'ACTIVE',
        business: {
          ownerId: userId,
          status: 'ACTIVE'
        }
      },
      select: {
        id: true,
        variants: {
          where: {
            isActive: true
          },
          select: catalogVariantSelect()
        }
      }
    });

    if (!product) {
      return res.status(403).json({
        error: {
          code: 'PRODUCT_NOT_OWNED',
          message: 'You can only publish products belonging to your active business.'
        }
      });
    }

    const hasAvailableVariant = product.variants.some(
      calculateVariantAvailability
    );

    if (!hasAvailableVariant) {
      return res.status(409).json({
        error: {
          code: 'PRODUCT_OUT_OF_STOCK',
          message: 'This product has no currently available variants.'
        }
      });
    }
  }
}

    // A reseller listing has one feed post. Re-sharing updates that post rather than duplicating it.
    if (resellerListingId && type === 'POST') {
      const existingShare = await prisma.post.findFirst({
        where: { resellerListingId, type: 'POST', status: 'PUBLISHED' },
        include: postInclude
      });
      if (existingShare) {
        const updatedShare = await prisma.post.update({
          where: { id: existingShare.id },
          data: { body: cleanBody || null, audience: postAudience },
          include: postInclude
        });
        return res.json({ data: publicPost(updatedShare), message: 'Your existing feed post has been updated.' });
      }
    }

    const now = new Date();


const post = await prisma.post.create({
  data: {
    authorId: userId,
    type,
    body: cleanBody || null,
    productId,
    resellerListingId,
    audience: postAudience,

    ...(mediaAssetIds.length > 0
      ? {
          media: {
            create: mediaAssetIds.map((mediaAssetId, position) => ({
              mediaType: 'IMAGE',
              url: `/api/v1/media/assets/${mediaAssetId}/variants/display`,
              position,
              mediaAsset: {
                connect: { id: mediaAssetId }
              }
            }))
          }
        }
      : {}),

    ...(postAudience === 'SELECTED_PEOPLE'
      ? {
          selectedViewers: {
            create: selectedViewerIds.map(viewerId => ({
              user: {
                connect: { id: viewerId }
              }
            }))
          }
        }
      : {}),

    expiresAt: type === 'STORY'
      ? new Date(now.getTime() + STORY_DURATION_MS)
      : null
  },
  include: postInclude
});

return res.status(201).json({
  data: publicPost(post)
});
} catch (error) {
  next(error);
}
});



// Retrieve permanent posts according to audience permissions.
postsRouter.get('/feed', requireAuth, async (req, res, next) => {
  try {
    const userId = req.auth.user.id;
    const visibleAuthorIds = await getVisibleAuthorIds(userId);

    const posts = await prisma.post.findMany({
      where: {
        type: 'POST',
        status: 'PUBLISHED',
        OR: [
          // Public posts.
          { audience: 'PUBLIC' },

          // The creator can always see their own posts,
          // including ONLY_ME posts.
          { authorId: userId },

          // Posts shared with accepted connections.
          {
            audience: 'CONNECTIONS',
            authorId: { in: visibleAuthorIds }
          },

          // Posts shared with this specific viewer.
          {
            audience: 'SELECTED_PEOPLE',
            selectedViewers: {
              some: { userId }
            }
          }
        ]
      },
      include: postInclude,
      orderBy: {
        createdAt: 'desc'
      },
      take: FEED_LIMIT
    });
  console.log(posts,"feeds")
    return res.json({
      data: posts
        .filter(visiblePostFilter)
        .map(publicPost)
    });
  } catch (error) {
    next(error);
  }
});
// Retrieve stories according to their audience permissions.
postsRouter.get('/stories', optionalAuth, async (req, res, next) => {
  try {
    const userId = req.auth?.user?.id ?? null;
    const now = new Date();

    let audienceFilter = {
      audience: 'PUBLIC'
    };

    if (userId) {
      const visibleAuthorIds = await getVisibleAuthorIds(userId);

      audienceFilter = {
        OR: [
          // Public stories.
          { audience: 'PUBLIC' },

          // The creator can always see their own stories.
          { authorId: userId },

          // Stories shared with accepted connections.
          {
            audience: 'CONNECTIONS',
            authorId: { in: visibleAuthorIds }
          },

          // Stories shared with this specific viewer.
          {
            audience: 'SELECTED_PEOPLE',
            selectedViewers: {
              some: { userId }
            }
          }
        ]
      };
    }

    const stories = await prisma.post.findMany({
      where: {
        type: 'STORY',
        status: 'PUBLISHED',
        expiresAt: {
          gt: now
        },
        ...audienceFilter
      },
      include: postInclude,
      orderBy: {
        createdAt: 'desc'
      },
      take: STORY_LIMIT
    });

    return res.json({
      data: stories
        .filter(visiblePostFilter)
        .map(publicPost)
    });
  } catch (error) {
    next(error);
  }
});
// Get animal reactions and comments for a post.
postsRouter.get('/:postId/interactions', requireAuth, async (req, res, next) => {
  try {
    const userId = req.auth.user.id;
    const { postId } = req.params;

    const post = await getAccessiblePost(postId, userId);

    if (!post) {
      return res.status(404).json({
        error: { message: 'Post not found.' }
      });
    }

    const reactions = await prisma.reaction.findMany({
      where: { postId },
      include: {
        user: {
          select: authorSelect
        }
      },
      orderBy: { createdAt: 'asc' }
    });

    const comments = await prisma.comment.findMany({
      where: {
        postId,
        parentId: null
      },
      include: {
        author: { select: authorSelect },
        replies: {
          include: {
            author: { select: authorSelect }
          },
          orderBy: { createdAt: 'asc' }
        }
      },
      orderBy: { createdAt: 'asc' }
    });

    const counts = {};

    for (const reaction of reactions) {
      counts[reaction.kind] = (counts[reaction.kind] || 0) + 1;
    }

    return res.json({
      data: {
        reactionCounts: counts,
        reactions: reactions.map(reaction => ({
          id: reaction.id,
          kind: reaction.kind,
          user: reaction.user
        })),
        myReaction: reactions.find(
          reaction => reaction.userId === userId
        )?.kind ?? null,
        comments
      }
    });
  } catch (error) {
    next(error);
  }
});


// Add or change a member's animal reaction.
postsRouter.post('/:postId/reactions', requireAuth, async (req, res, next) => {
  try {
    const userId = req.auth.user.id;
    const { postId } = req.params;
    const { kind } = req.body ?? {};

    const post = await getAccessiblePost(postId, userId);

    if (!post) {
      return res.status(404).json({
        error: { message: 'Post not found.' }
      });
    }

    if (
      typeof kind !== 'string' ||
      !kind.trim() ||
      Array.from(kind).length > 32 ||
      !/\p{Extended_Pictographic}/u.test(kind)
    ) {
      return res.status(400).json({
        error: { message: 'Choose a valid animal emoji reaction.' }
      });
    }

    const reaction = await prisma.reaction.upsert({
      where: {
        postId_userId: { postId, userId }
      },
      create: {
        postId,
        userId,
        kind
      },
      update: {
        kind
      }
    });

    if (post.authorId !== userId) {
      await createNotification({
        userId: post.authorId,
        type: 'POST_REACTION',
        payload: { title: 'New reaction', body: `${req.auth.user.displayName || req.auth.user.username} reacted to your post.`, postId, url: '/' }
      });
    }

    return res.json({ data: reaction });
  } catch (error) {
    next(error);
  }
});


// Remove a member's reaction.
postsRouter.delete('/:postId/reactions', requireAuth, async (req, res, next) => {
  try {
    const userId = req.auth.user.id;
    const { postId } = req.params;

    const post = await getAccessiblePost(postId, userId);

    if (!post) {
      return res.status(404).json({
        error: { message: 'Post not found.' }
      });
    }

    await prisma.reaction.deleteMany({
      where: { postId, userId }
    });

    return res.json({
      data: { removed: true }
    });
  } catch (error) {
    next(error);
  }
});


// Add a comment or reply.
postsRouter.post('/:postId/comments', requireAuth, async (req, res, next) => {
  try {
    const userId = req.auth.user.id;
    const { postId } = req.params;
    const { body, parentId = null } = req.body ?? {};

    const post = await getAccessiblePost(postId, userId);

    if (!post) {
      return res.status(404).json({
        error: { message: 'Post not found.' }
      });
    }

    const cleanBody = typeof body === 'string' ? body.trim() : '';

    if (!cleanBody || cleanBody.length > 2000) {
      return res.status(400).json({
        error: {
          message: 'Comments must contain between 1 and 2000 characters.'
        }
      });
    }

    if (parentId !== null && typeof parentId !== 'string') {
      return res.status(400).json({
        error: { message: 'Invalid reply reference.' }
      });
    }

    let parentAuthorId = null;
    if (parentId) {
      const parent = await prisma.comment.findFirst({
        where: {
          id: parentId,
          postId
        },
        select: { id: true, authorId: true }
      });

      if (!parent) {
        return res.status(400).json({
          error: { message: 'The comment you are replying to was not found.' }
        });
      }
      parentAuthorId = parent.authorId;
    }

    const comment = await prisma.comment.create({
      data: {
        postId,
        authorId: userId,
        parentId,
        body: cleanBody
      },
      include: {
        author: { select: authorSelect }
      }
    });

    const notificationRecipients = new Set([post.authorId, parentAuthorId].filter((id) => id && id !== userId));
    for (const recipientId of notificationRecipients) {
      const isReply = recipientId === parentAuthorId;
      await createNotification({
        userId: recipientId,
        type: isReply ? 'COMMENT_REPLY' : 'POST_COMMENT',
        payload: { title: isReply ? 'New reply to your comment' : 'New comment on your post', body: `${req.auth.user.displayName || req.auth.user.username}: ${cleanBody.slice(0, 120)}`, postId, commentId: comment.id, url: '/' }
      });
    }

    return res.status(201).json({ data: comment });
  } catch (error) {
    next(error);
  }
});


// Delete your own comment or reply.
postsRouter.delete('/:postId/comments/:commentId', requireAuth, async (req, res, next) => {
  try {
    const userId = req.auth.user.id;
    const { postId, commentId } = req.params;

    const post = await getAccessiblePost(postId, userId);

    if (!post) {
      return res.status(404).json({
        error: { message: 'Post not found.' }
      });
    }

    const result = await prisma.comment.deleteMany({
      where: {
        id: commentId,
        postId,
        authorId: userId
      }
    });

    if (result.count === 0) {
      return res.status(404).json({
        error: { message: 'Comment not found or you cannot delete it.' }
      });
    }

    return res.json({
      data: { deleted: true }
    });
  } catch (error) {
    next(error);
  }
});
// Atomically create a catalogue product and publish its social post or story.
postsRouter.post('/composer/product', requireAuth, async (req, res, next) => {
  try {
    const userId = req.auth.user.id;
    const {
      businessId,
      title,
      body,
      price,
      currency,
      quantity = 1,
      type = 'POST',
      audience,
      selectedViewerIds = [],
      mediaAssetIds = [],
      allowSocialSharing = false,
      allowResharingToSell = false
    } = req.body ?? {};

    const cleanTitle = typeof title === 'string' ? title.trim() : '';
    const cleanBody = typeof body === 'string' ? body.trim() : '';
    const cleanCurrency = typeof currency === 'string' ? currency.trim().toUpperCase() : '';
    const priceText = String(price ?? '');
    const stock = Number(quantity);

    if (!businessId || !cleanTitle || cleanTitle.length > 180) {
      return res.status(400).json({
        error: { code: 'INVALID_PRODUCT', message: 'Choose a business and provide a product name of no more than 180 characters.' }
      });
    }

    if (cleanBody.length > 500) {
      return res.status(400).json({
        error: { code: 'DESCRIPTION_TOO_LONG', message: 'The product description must not exceed 500 characters.' }
      });
    }

    if (!/^\d{1,12}(\.\d{1,2})?$/.test(priceText) || !Number.isFinite(Number(priceText))) {
      return res.status(400).json({
        error: { code: 'INVALID_PRICE', message: 'Enter a valid non-negative price with no more than two decimal places.' }
      });
    }

    if (!/^[A-Z]{3}$/.test(cleanCurrency)) {
      return res.status(400).json({
        error: { code: 'INVALID_CURRENCY', message: 'Choose a valid three-letter currency code.' }
      });
    }

    if (!Number.isSafeInteger(stock) || stock < 0) {
      return res.status(400).json({
        error: { code: 'INVALID_STOCK', message: 'Stock must be a non-negative whole number.' }
      });
    }

    if (!['POST', 'STORY'].includes(type)) {
      return res.status(400).json({
        error: { code: 'INVALID_TYPE', message: 'Content type must be POST or STORY.' }
      });
    }

    if (typeof allowSocialSharing !== 'boolean' || typeof allowResharingToSell !== 'boolean') {
      return res.status(400).json({
        error: { code: 'INVALID_SHARING_PERMISSION', message: 'Sharing permissions must be true or false.' }
      });
    }

    if (!Array.isArray(mediaAssetIds) || mediaAssetIds.length > 10 ||
        mediaAssetIds.some(id => typeof id !== 'string') ||
        new Set(mediaAssetIds).size !== mediaAssetIds.length) {
      return res.status(400).json({
        error: { code: 'INVALID_MEDIA', message: 'Choose up to 10 valid, unique images.' }
      });
    }

    if (!Array.isArray(selectedViewerIds) ||
        selectedViewerIds.some(id => typeof id !== 'string') ||
        new Set(selectedViewerIds).size !== selectedViewerIds.length ||
        selectedViewerIds.length > 100) {
      return res.status(400).json({
        error: { code: 'INVALID_VIEWERS', message: 'The selected audience is invalid.' }
      });
    }

    const postAudience = audience || 'PUBLIC';
    if (!['PUBLIC', 'CONNECTIONS', 'SELECTED_PEOPLE', 'ONLY_ME'].includes(postAudience)) {
      return res.status(400).json({
        error: { code: 'INVALID_AUDIENCE', message: 'Choose a valid audience.' }
      });
    }

    if ((postAudience === 'SELECTED_PEOPLE' && selectedViewerIds.length === 0) ||
        (postAudience !== 'SELECTED_PEOPLE' && selectedViewerIds.length > 0)) {
      return res.status(400).json({
        error: { code: 'INVALID_VIEWERS', message: 'Selected people are required only for a selected-people audience.' }
      });
    }

    const now = new Date();

    const post = await prisma.$transaction(async tx => {
      const business = await tx.business.findFirst({
        where: {
          id: businessId,
          ownerId: userId,
          status: 'ACTIVE'
        },
        select: { id: true }
      });

      if (!business) {
        const error = new Error('You need an active business to publish product content.');
        error.status = 403;
        error.code = 'ACTIVE_BUSINESS_REQUIRED';
        throw error;
      }

      if (selectedViewerIds.length) {
        const viewers = await tx.user.findMany({
          where: {
            id: { in: selectedViewerIds },
            status: 'ACTIVE'
          },
          select: { id: true }
        });

        if (viewers.length !== selectedViewerIds.length) {
          const error = new Error('One or more selected viewers are unavailable.');
          error.status = 400;
          error.code = 'INVALID_VIEWERS';
          throw error;
        }
      }

      let assets = [];
      if (mediaAssetIds.length) {
        assets = await tx.mediaAsset.findMany({
          where: {
            id: { in: mediaAssetIds },
            ownerId: userId,
            mediaType: 'IMAGE',
            status: 'READY'
          },
          include: {
            variants: {
              where: { variantKey: 'display' }
            }
          }
        });

        if (assets.length !== mediaAssetIds.length ||
            assets.some(asset => !asset.variants.length)) {
          const error = new Error('One or more uploaded images are unavailable.');
          error.status = 400;
          error.code = 'INVALID_MEDIA';
          throw error;
        }
      }

      const baseSlug = cleanTitle
        .toLowerCase()
        .normalize('NFKD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-|-$/g, '')
        .slice(0, 170) || 'product';

      let slug = baseSlug;
      for (let attempt = 0; attempt < 5; attempt++) {
        const existing = await tx.product.findUnique({
          where: { businessId_slug: { businessId, slug } },
          select: { id: true }
        });
        if (!existing) break;
        slug = `${baseSlug}-${randomBytes(4).toString('hex')}`;
      }

      const product = await tx.product.create({
        data: {
          businessId,
          title: cleanTitle,
          shortDescription: cleanBody || null,
          slug,
          type: 'SIMPLE',
          kind: 'PHYSICAL',
          currency: cleanCurrency,
          status: 'ACTIVE',
          allowReselling: allowResharingToSell,
          requiresShipping: true,
          publishedAt: now
        }
      });

      const variant = await tx.productVariant.create({
        data: {
          productId: product.id,
          title: 'Default',
          optionSignature: '{}',
          price: priceText,
          isDefault: true,
          isActive: true,
          manageStock: true,
          allowBackorder: false
        }
      });

      const location = await tx.inventoryLocation.findFirst({
        where: { businessId, isActive: true, isDefault: true }
      }) || await tx.inventoryLocation.findFirst({
        where: { businessId, code: 'MAIN' }
      });

      let inventoryLocation;
      if (location) {
        inventoryLocation = await tx.inventoryLocation.update({
          where: { id: location.id },
          data: { isActive: true, isDefault: true }
        });
      } else {
        inventoryLocation = await tx.inventoryLocation.create({
          data: {
            businessId,
            name: 'Main Location',
            code: 'MAIN',
            isDefault: true,
            isActive: true
          }
        });
      }

      const inventoryLevel = await tx.inventoryLevel.create({
        data: {
          variantId: variant.id,
          locationId: inventoryLocation.id,
          onHand: stock,
          reserved: 0
        }
      });

      await tx.inventoryMovement.create({
        data: {
          variantId: variant.id,
          inventoryLevelId: inventoryLevel.id,
          type: 'OPENING_STOCK',
          quantity: stock,
          referenceType: 'PRODUCT_CREATION',
          referenceId: product.id,
          note: 'Opening stock created with product.'
        }
      });

      for (let position = 0; position < mediaAssetIds.length; position++) {
        const asset = assets.find(item => item.id === mediaAssetIds[position]);
        const display = asset.variants[0];

        await tx.productImage.create({
          data: {
            productId: product.id,
            mediaType: 'IMAGE',
            url: `/api/v1/media/assets/${asset.id}/variants/display`,
            storageKey: display.storageKey,
            mimeType: display.mimeType,
            fileSize: display.sizeBytes,
            width: display.width,
            height: display.height,
            isPrimary: position === 0,
            position
          }
        });
      }

      return tx.post.create({
        data: {
          authorId: userId,
          type,
          body: cleanBody || null,
          productId: product.id,
          audience: postAudience,
          allowSocialSharing,
          allowResharingToSell,
          ...(mediaAssetIds.length ? {
            media: {
              create: mediaAssetIds.map((mediaAssetId, position) => ({
                mediaType: 'IMAGE',
                url: `/api/v1/media/assets/${mediaAssetId}/variants/display`,
                position,
                mediaAsset: { connect: { id: mediaAssetId } }
              }))
            }
          } : {}),
          ...(postAudience === 'SELECTED_PEOPLE' ? {
            selectedViewers: {
              create: selectedViewerIds.map(viewerId => ({
                user: { connect: { id: viewerId } }
              }))
            }
          } : {}),
          expiresAt: type === 'STORY'
            ? new Date(now.getTime() + STORY_DURATION_MS)
            : null
        },
        include: postInclude
      });
    });

    return res.status(201).json({ data: publicPost(post) });
  } catch (error) {
    if (error.status) {
      return res.status(error.status).json({
        error: { code: error.code || 'PUBLISH_FAILED', message: error.message }
      });
    }
    next(error);
  }
});
// Return private editing details for the post owner only.
postsRouter.get('/:postId/edit', requireAuth, async (req, res, next) => {
  try {
    const post = await prisma.post.findFirst({
      where: {
        id: req.params.postId,
        authorId: req.auth.user.id,
        status: 'PUBLISHED'
      },
      include: {
        ...postInclude,
        selectedViewers: {
          select: { userId: true }
        }
      }
    });

    if (!post) {
      return res.status(404).json({
        error: { message: 'Post not found or you cannot edit it.' }
      });
    }

    return res.json({
      data: {
        ...publicPost(post),
        audience: post.audience,
        selectedViewerIds: post.selectedViewers.map(viewer => viewer.userId)
      }
    });
  } catch (error) {
    next(error);
  }
});

// Edit your own published post or story.
postsRouter.patch('/:postId', requireAuth, async (req, res, next) => {
  try {
    const userId = req.auth.user.id;
    const { postId } = req.params;

    const {
      body,
      audience,
      selectedViewerIds,
      mediaAssetIds,
      allowSocialSharing,
      allowResharingToSell
    } = req.body ?? {};

    const existing = await prisma.post.findFirst({
      where: {
        id: postId,
        authorId: userId,
        status: 'PUBLISHED'
      },
      include: {
        selectedViewers: {
          select: { userId: true }
        },
        product: {
          select: {
            id: true,
            business: {
              select: { ownerId: true }
            }
          }
        },
        resellerListing: {
          select: { resellerId: true }
        }
      }
    });

    if (!existing) {
      return res.status(404).json({
        error: { message: 'Post not found or you cannot edit it.' }
      });
    }

    const cleanBody = body === undefined
      ? existing.body
      : typeof body === 'string'
        ? body.trim()
        : null;

    if (cleanBody === null || cleanBody.length > MAX_BODY_LENGTH) {
      return res.status(400).json({
        error: { message: 'Post content cannot exceed 5000 characters.' }
      });
    }

    const nextAudience = audience ?? existing.audience;
    const validAudiences = [
      'PUBLIC',
      'CONNECTIONS',
      'SELECTED_PEOPLE',
      'ONLY_ME'
    ];

    if (!validAudiences.includes(nextAudience)) {
      return res.status(400).json({
        error: { message: 'Choose a valid audience.' }
      });
    }

    const viewerIds = nextAudience === 'SELECTED_PEOPLE'
      ? (selectedViewerIds ??
        existing.selectedViewers.map(viewer => viewer.userId))
      : (selectedViewerIds ?? []);

    if (
      !Array.isArray(viewerIds) ||
      viewerIds.length > 100 ||
      viewerIds.some(id => typeof id !== 'string' || !id.trim()) ||
      new Set(viewerIds).size !== viewerIds.length ||
      (nextAudience === 'SELECTED_PEOPLE' && viewerIds.length === 0) ||
      (nextAudience !== 'SELECTED_PEOPLE' && viewerIds.length > 0)
    ) {
      return res.status(400).json({
        error: { message: 'The selected audience is invalid.' }
      });
    }

    if (nextAudience === 'SELECTED_PEOPLE') {
      const viewers = await prisma.user.findMany({
        where: {
          id: { in: viewerIds },
          status: 'ACTIVE'
        },
        select: { id: true }
      });

      if (viewers.length !== viewerIds.length) {
        return res.status(400).json({
          error: { message: 'One or more selected viewers are unavailable.' }
        });
      }
    }

    if (
      mediaAssetIds !== undefined &&
      (
        !Array.isArray(mediaAssetIds) ||
        mediaAssetIds.length > 10 ||
        mediaAssetIds.some(id => typeof id !== 'string' || !id.trim()) ||
        new Set(mediaAssetIds).size !== mediaAssetIds.length
      )
    ) {
      return res.status(400).json({
        error: { message: 'Choose up to 10 unique valid images.' }
      });
    }

    if (
      (allowSocialSharing !== undefined &&
        typeof allowSocialSharing !== 'boolean') ||
      (allowResharingToSell !== undefined &&
        typeof allowResharingToSell !== 'boolean')
    ) {
      return res.status(400).json({
        error: { message: 'Sharing permissions must be true or false.' }
      });
    }

    const isResellerPost = Boolean(existing.resellerListingId);
    const ownsProduct =
      existing.product?.business.ownerId === userId && !isResellerPost;

    const result = await prisma.$transaction(async tx => {
      let assets = [];

      if (mediaAssetIds !== undefined && mediaAssetIds.length > 0) {
        assets = await tx.mediaAsset.findMany({
          where: {
            id: { in: mediaAssetIds },
            ownerId: userId,
            mediaType: 'IMAGE',
            status: 'READY'
          },
          include: {
            variants: {
              where: { variantKey: 'display' }
            }
          }
        });

        if (
          assets.length !== mediaAssetIds.length ||
          assets.some(asset => asset.variants.length !== 1)
        ) {
          const error = new Error(
            'One or more uploaded images are unavailable.'
          );
          error.status = 400;
          throw error;
        }
      }

      const updateData = {
        body: cleanBody || null,
        audience: nextAudience
      };

      if (allowSocialSharing !== undefined) {
        updateData.allowSocialSharing = allowSocialSharing;
      }

      if (allowResharingToSell !== undefined) {
        updateData.allowResharingToSell = allowResharingToSell;
      }

      if (mediaAssetIds !== undefined) {
        await tx.postMedia.deleteMany({ where: { postId } });

        if (mediaAssetIds.length) {
          await tx.postMedia.createMany({
            data: mediaAssetIds.map((assetId, position) => ({
              postId,
              mediaAssetId: assetId,
              mediaType: 'IMAGE',
              url: `/api/v1/media/assets/${assetId}/variants/display`,
              position
            }))
          });
        }

        // Only the original product owner can update catalogue images.
        if (ownsProduct) {
          const oldImages = await tx.productImage.findMany({
            where: { productId: existing.productId },
            orderBy: { position: 'asc' }
          });

          for (let position = 0; position < assets.length; position++) {
            const asset = assets.find(
              item => item.id === mediaAssetIds[position]
            );
            const display = asset.variants[0];

            const imageData = {
              mediaType: 'IMAGE',
              url: `/api/v1/media/assets/${asset.id}/variants/display`,
              storageKey: display.storageKey,
              mimeType: display.mimeType,
              fileSize: display.sizeBytes,
              width: display.width,
              height: display.height,
              isPrimary: position === 0,
              position
            };

            if (oldImages[position]) {
              await tx.productImage.update({
                where: { id: oldImages[position].id },
                data: imageData
              });
            } else {
              await tx.productImage.create({
                data: {
                  productId: existing.productId,
                  ...imageData
                }
              });
            }
          }

          const obsoleteImages = oldImages.slice(assets.length);

          if (obsoleteImages.length) {
            const obsoleteIds = obsoleteImages.map(image => image.id);

            await tx.productVariantImage.deleteMany({
              where: { imageId: { in: obsoleteIds } }
            });

            await tx.productImage.deleteMany({
              where: { id: { in: obsoleteIds } }
            });
          }
        }
      }

      await tx.postAudienceRecipient.deleteMany({
        where: { postId }
      });

      if (nextAudience === 'SELECTED_PEOPLE') {
        await tx.postAudienceRecipient.createMany({
          data: viewerIds.map(viewerId => ({
            postId,
            userId: viewerId
          }))
        });
      }

      // Do not change the story's original expiration time.
      return tx.post.update({
        where: { id: postId },
        data: updateData,
        include: postInclude
      });
    });

    return res.json({ data: publicPost(result) });
  } catch (error) {
    if (error.status) {
      return res.status(error.status).json({
        error: { message: error.message }
      });
    }
    next(error);
  }
});


// Soft-delete your own post or story.
postsRouter.delete('/:postId', requireAuth, async (req, res, next) => {
  try {
    const userId = req.auth.user.id;
    const { postId } = req.params;

    const result = await prisma.post.updateMany({
      where: {
        id: postId,
        authorId: userId,
        status: 'PUBLISHED'
      },
      data: {
        status: 'DELETED'
      }
    });

    if (result.count === 0) {
      return res.status(404).json({
        error: { message: 'Post not found or you cannot delete it.' }
      });
    }

    return res.json({
      data: { deleted: true }
    });
  } catch (error) {
    next(error);
  }
});