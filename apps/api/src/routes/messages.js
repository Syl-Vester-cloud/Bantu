import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../config/database.js';
import { requireAuth } from '../middleware/require-auth.js';
import { createNotification } from '../services/notifications.js';

export const messagesRouter = Router();

messagesRouter.use(requireAuth);

const recipientSchema = z.object({
  recipientUsername: z.string().trim().min(3).max(30),
  firstMessage: z.string().trim().min(1).max(5000)
});

const messageSchema = z.object({
  body: z.string().trim().min(1).max(5000)
});

const businessConversationSchema = z.object({
  senderBusinessId: z.string().trim().min(1).optional().nullable(),
  recipientBusinessId: z.string().trim().min(1).optional().nullable(),
  recipientUsername: z.string().trim().min(3).max(30).optional().nullable(),
  firstMessage: z.string().trim().min(1).max(5000)
}).refine(
  (data) => Boolean(data.recipientBusinessId) !== Boolean(data.recipientUsername),
  { message: 'Choose either a recipient business or a recipient member.' }
);

const businessMessageSchema = z.object({
  body: z.string().trim().min(1).max(5000),
  businessId: z.string().trim().min(1).optional().nullable()
});

const memberInclude = {
  members: {
    include: {
      user: {
        select: { id: true, username: true, displayName: true }
      }
    }
  }
};

function serializeMembers(members) {
  return members.map(({ user, acceptedAt, declinedAt, blockedAt }) => ({
    ...user,
    accepted: Boolean(acceptedAt),
    declined: Boolean(declinedAt),
    blocked: Boolean(blockedAt)
  }));
}

function serializeConversation(conversation) {
  return {
    id: conversation.id,
    status: conversation.status,
    createdAt: conversation.createdAt,
    lastMessageAt: conversation.lastMessageAt,
    members: serializeMembers(conversation.members),
    lastMessage: conversation.messages?.[0] || null
  };
}

function businessSummary(business) {
  if (!business) return null;
  return {
    id: business.id,
    name: business.name,
    slug: business.slug,
    logoUrl: business.logoUrl
  };
}

function serializeBusinessConversation(conversation) {
  return {
    ...serializeConversation(conversation),
    isBusiness: true,
    initiatedByBusiness: businessSummary(conversation.initiatedByBusiness),
    recipientBusiness: businessSummary(conversation.recipientBusiness),
    lastMessage: conversation.messages?.[0]
      ? {
          ...conversation.messages[0],
          senderBusiness: businessSummary(conversation.messages[0].senderBusiness)
        }
      : null
  };
}

async function getOwnedActiveBusiness(businessId, ownerId) {
  if (!businessId) return null;

  return prisma.business.findFirst({
    where: {
      id: businessId,
      ownerId,
      status: 'ACTIVE'
    },
    select: { id: true, name: true, slug: true, logoUrl: true, ownerId: true }
  });
}

async function notifyNewMessage({ userId, conversationId, message, senderName }) {
  await createNotification({
    userId,
    type: 'NEW_MESSAGE',
    payload: {
      title: `New message from ${senderName}`,
      body: `${senderName}: ${message.body.slice(0, 120)}`,
      conversationId,
      messageId: message.id,
      url: '/messages'
    }
  });
}

/*
 * SOCIAL MESSAGING
 * Person-to-person conversations retain the message-request workflow.
 */

messagesRouter.get('/conversations', async (req, res, next) => {
  try {
    const conversations = await prisma.conversation.findMany({
      where: {
        initiatedByBusinessId: null,
        recipientBusinessId: null,
        members: { some: { userId: req.auth.user.id } }
      },
      include: {
        ...memberInclude,
        messages: {
          orderBy: { createdAt: 'desc' },
          take: 1,
          select: {
            id: true,
            body: true,
            senderId: true,
            createdAt: true,
            readAt: true
          }
        }
      },
      orderBy: [{ lastMessageAt: 'desc' }, { createdAt: 'desc' }],
      take: 100
    });

    res.json({
      data: {
        conversations: conversations.map(serializeConversation)
      }
    });
  } catch (error) {
    next(error);
  }
});

messagesRouter.post('/conversations', async (req, res, next) => {
  try {
    const parsed = recipientSchema.safeParse(req.body);

    if (!parsed.success) {
      return res.status(400).json({
        error: {
          code: 'INVALID_RECIPIENT',
          message: 'Enter a valid recipient username.'
        }
      });
    }

    const recipient = await prisma.user.findFirst({
      where: {
        username: parsed.data.recipientUsername.toLowerCase(),
        status: 'ACTIVE'
      },
      select: { id: true, username: true, displayName: true }
    });

    if (!recipient) {
      return res.status(404).json({
        error: {
          code: 'RECIPIENT_NOT_FOUND',
          message: 'That member could not be found.'
        }
      });
    }

    if (recipient.id === req.auth.user.id) {
      return res.status(400).json({
        error: {
          code: 'SELF_MESSAGE',
          message: 'You cannot start a conversation with yourself.'
        }
      });
    }

    const existing = await prisma.conversation.findFirst({
      where: {
        initiatedByBusinessId: null,
        recipientBusinessId: null,
        members: { some: { userId: req.auth.user.id } },
        AND: [{ members: { some: { userId: recipient.id } } }]
      },
      include: memberInclude
    });

    if (existing) {
      return res.json({
        data: {
          conversation: {
            id: existing.id,
            status: existing.status,
            members: serializeMembers(existing.members)
          }
        }
      });
    }

    const now = new Date();

    const conversation = await prisma.$transaction(async (tx) => {
      const created = await tx.conversation.create({
        data: {
          initiatedById: req.auth.user.id,
          status: 'PENDING',
          lastMessageAt: now,
          members: {
            create: [
              { userId: req.auth.user.id, acceptedAt: now },
              { userId: recipient.id }
            ]
          }
        },
        include: memberInclude
      });

      await tx.message.create({
        data: {
          conversationId: created.id,
          senderId: req.auth.user.id,
          body: parsed.data.firstMessage
        }
      });

      return created;
    });

    await createNotification({
      userId: recipient.id,
      type: 'MESSAGE_REQUEST',
      payload: {
        title: 'New message request',
        body: `${req.auth.user.displayName || req.auth.user.username}: ${parsed.data.firstMessage.slice(0, 120)}`,
        conversationId: conversation.id,
        url: '/messages'
      }
    });

    res.status(201).json({
      data: {
        conversation: {
          id: conversation.id,
          status: conversation.status,
          members: serializeMembers(conversation.members)
        }
      }
    });
  } catch (error) {
    next(error);
  }
});

messagesRouter.post('/conversations/:conversationId/accept', async (req, res, next) => {
  try {
    const conversation = await prisma.conversation.findFirst({
      where: {
        id: req.params.conversationId,
        status: 'PENDING',
        initiatedByBusinessId: null,
        recipientBusinessId: null,
        initiatedById: { not: req.auth.user.id },
        members: {
          some: {
            userId: req.auth.user.id,
            acceptedAt: null,
            declinedAt: null,
            blockedAt: null
          }
        }
      }
    });

    if (!conversation) {
      return res.status(404).json({
        error: {
          code: 'REQUEST_NOT_FOUND',
          message: 'Message request not found.'
        }
      });
    }

    const now = new Date();

    await prisma.$transaction([
      prisma.conversation.update({
        where: { id: conversation.id },
        data: { status: 'ACCEPTED', acceptedAt: now }
      }),
      prisma.conversationMember.updateMany({
        where: {
          conversationId: conversation.id,
          userId: req.auth.user.id
        },
        data: { acceptedAt: now }
      })
    ]);

    res.json({ data: { accepted: true } });
  } catch (error) {
    next(error);
  }
});

messagesRouter.post('/conversations/:conversationId/decline', async (req, res, next) => {
  try {
    const conversation = await prisma.conversation.findFirst({
      where: {
        id: req.params.conversationId,
        status: 'PENDING',
        initiatedByBusinessId: null,
        recipientBusinessId: null,
        initiatedById: { not: req.auth.user.id },
        members: { some: { userId: req.auth.user.id } }
      }
    });

    if (!conversation) {
      return res.status(404).json({
        error: {
          code: 'REQUEST_NOT_FOUND',
          message: 'Message request not found.'
        }
      });
    }

    const now = new Date();

    await prisma.$transaction([
      prisma.conversation.update({
        where: { id: conversation.id },
        data: { status: 'DECLINED', declinedAt: now }
      }),
      prisma.conversationMember.updateMany({
        where: {
          conversationId: conversation.id,
          userId: req.auth.user.id
        },
        data: { declinedAt: now }
      })
    ]);

    res.json({ data: { declined: true } });
  } catch (error) {
    next(error);
  }
});

messagesRouter.get('/conversations/:conversationId/messages', async (req, res, next) => {
  try {
    const member = await prisma.conversationMember.findUnique({
      where: {
        conversationId_userId: {
          conversationId: req.params.conversationId,
          userId: req.auth.user.id
        }
      },
      include: {
        conversation: {
          select: {
            status: true,
            initiatedById: true,
            initiatedByBusinessId: true,
            recipientBusinessId: true
          }
        }
      }
    });

    if (
      !member ||
      member.blockedAt ||
      member.declinedAt ||
      member.conversation.initiatedByBusinessId ||
      member.conversation.recipientBusinessId ||
      (member.conversation.status !== 'ACCEPTED' &&
        member.conversation.initiatedById !== req.auth.user.id)
    ) {
      return res.status(404).json({
        error: {
          code: 'CONVERSATION_NOT_FOUND',
          message: 'Conversation not found.'
        }
      });
    }

    const messages = await prisma.message.findMany({
      where: { conversationId: req.params.conversationId },
      orderBy: { createdAt: 'asc' },
      take: 200,
      include: {
        sender: {
          select: { id: true, username: true, displayName: true }
        }
      }
    });

    await prisma.message.updateMany({
      where: {
        conversationId: req.params.conversationId,
        senderId: { not: req.auth.user.id },
        readAt: null
      },
      data: { readAt: new Date() }
    });

    res.json({ data: { messages } });
  } catch (error) {
    next(error);
  }
});

messagesRouter.post('/conversations/:conversationId/messages', async (req, res, next) => {
  try {
    const parsed = messageSchema.safeParse(req.body);

    if (!parsed.success) {
      return res.status(400).json({
        error: {
          code: 'INVALID_MESSAGE',
          message: 'Messages must contain 1–5,000 characters.'
        }
      });
    }

    const conversation = await prisma.conversation.findFirst({
      where: {
        id: req.params.conversationId,
        status: 'ACCEPTED',
        initiatedByBusinessId: null,
        recipientBusinessId: null,
        members: {
          some: {
            userId: req.auth.user.id,
            acceptedAt: { not: null },
            blockedAt: null,
            declinedAt: null
          }
        }
      },
      include: { members: { select: { userId: true } } }
    });

    if (!conversation) {
      return res.status(404).json({
        error: {
          code: 'CONVERSATION_NOT_FOUND',
          message: 'Conversation not found or not accepted.'
        }
      });
    }

    const recipientIds = conversation.members
      .map((member) => member.userId)
      .filter((id) => id !== req.auth.user.id);

    const message = await prisma.$transaction(async (tx) => {
      const created = await tx.message.create({
        data: {
          conversationId: conversation.id,
          senderId: req.auth.user.id,
          body: parsed.data.body
        },
        include: {
          sender: {
            select: { id: true, username: true, displayName: true }
          }
        }
      });

      await tx.conversation.update({
        where: { id: conversation.id },
        data: { lastMessageAt: created.createdAt }
      });

      return created;
    });

    for (const userId of recipientIds) {
      await createNotification({
        userId,
        type: 'NEW_MESSAGE',
        payload: {
          title: 'New message',
          body: `${req.auth.user.displayName || req.auth.user.username}: ${parsed.data.body.slice(0, 120)}`,
          conversationId: conversation.id,
          messageId: message.id,
          url: '/messages'
        }
      });
    }

    res.status(201).json({ data: { message } });
  } catch (error) {
    next(error);
  }
});

/*
 * BUSINESS MESSAGING
 * Direct conversations between people and businesses, or two businesses.
 * These conversations are accepted immediately and do not create connections.
 */

messagesRouter.get('/business/conversations', async (req, res, next) => {
  try {
    const conversations = await prisma.conversation.findMany({
      where: {
        members: { some: { userId: req.auth.user.id } },
        OR: [
          { initiatedByBusinessId: { not: null } },
          { recipientBusinessId: { not: null } }
        ]
      },
      include: {
        ...memberInclude,
        initiatedByBusiness: {
          select: { id: true, name: true, slug: true, logoUrl: true }
        },
        recipientBusiness: {
          select: { id: true, name: true, slug: true, logoUrl: true }
        },
        messages: {
          orderBy: { createdAt: 'desc' },
          take: 1,
          include: {
            sender: {
              select: { id: true, username: true, displayName: true }
            },
            senderBusiness: {
              select: { id: true, name: true, slug: true, logoUrl: true }
            }
          }
        }
      },
      orderBy: [{ lastMessageAt: 'desc' }, { createdAt: 'desc' }],
      take: 200
    });

    res.json({
      data: {
        conversations: conversations.map(serializeBusinessConversation)
      }
    });
  } catch (error) {
    next(error);
  }
});

messagesRouter.post('/business/conversations', async (req, res, next) => {
  try {
    const parsed = businessConversationSchema.safeParse(req.body);

    if (!parsed.success) {
      return res.status(400).json({
        error: {
          code: 'INVALID_BUSINESS_CONVERSATION',
          message: 'Choose a recipient and enter a valid first message.'
        }
      });
    }

    const userId = req.auth.user.id;
    const senderBusinessId = parsed.data.senderBusinessId || null;
    const recipientBusinessId = parsed.data.recipientBusinessId || null;

    let senderBusiness = null;
    let recipientBusiness = null;
    let recipientUser = null;

    if (senderBusinessId) {
      senderBusiness = await getOwnedActiveBusiness(senderBusinessId, userId);

      if (!senderBusiness) {
        return res.status(403).json({
          error: {
            code: 'BUSINESS_NOT_AVAILABLE',
            message: 'You can only message on behalf of an active business you own.'
          }
        });
      }
    }

    if (recipientBusinessId) {
      recipientBusiness = await prisma.business.findFirst({
        where: { id: recipientBusinessId, status: 'ACTIVE' },
        select: {
          id: true,
          name: true,
          slug: true,
          logoUrl: true,
          ownerId: true
        }
      });

      if (!recipientBusiness) {
        return res.status(404).json({
          error: {
            code: 'BUSINESS_NOT_FOUND',
            message: 'That business could not be found.'
          }
        });
      }

      if (recipientBusiness.ownerId === userId) {
        return res.status(400).json({
          error: {
            code: 'SELF_MESSAGE',
            message: 'You cannot start a conversation with your own business.'
          }
        });
      }

      recipientUser = await prisma.user.findFirst({
        where: { id: recipientBusiness.ownerId, status: 'ACTIVE' },
        select: { id: true, username: true, displayName: true }
      });
    } else {
      recipientUser = await prisma.user.findFirst({
        where: {
          username: parsed.data.recipientUsername.toLowerCase(),
          status: 'ACTIVE'
        },
        select: { id: true, username: true, displayName: true }
      });

      if (!recipientUser) {
        return res.status(404).json({
          error: {
            code: 'RECIPIENT_NOT_FOUND',
            message: 'That member could not be found.'
          }
        });
      }

      if (recipientUser.id === userId) {
        return res.status(400).json({
          error: {
            code: 'SELF_MESSAGE',
            message: 'You cannot start a conversation with yourself.'
          }
        });
      }
    }

    if (!recipientUser) {
      return res.status(404).json({
        error: {
          code: 'RECIPIENT_NOT_FOUND',
          message: 'The recipient could not be found.'
        }
      });
    }

    const memberIds = [userId, recipientUser.id];

    const businessPairConditions = [
      {
        initiatedByBusinessId: senderBusinessId,
        recipientBusinessId
      },
      {
        initiatedByBusinessId: recipientBusinessId,
        recipientBusinessId: senderBusinessId
      }
    ];

    const existing = await prisma.conversation.findFirst({
      where: {
        AND: [
          { members: { some: { userId } } },
          { members: { some: { userId: recipientUser.id } } },
          { OR: businessPairConditions }
        ]
      },
      include: {
        ...memberInclude,
        initiatedByBusiness: {
          select: { id: true, name: true, slug: true, logoUrl: true }
        },
        recipientBusiness: {
          select: { id: true, name: true, slug: true, logoUrl: true }
        }
      }
    });

    const now = new Date();
    let conversation;
    let message;

    if (existing) {
      conversation = existing;

      message = await prisma.$transaction(async (tx) => {
        const created = await tx.message.create({
          data: {
            conversationId: existing.id,
            senderId: userId,
            senderBusinessId,
            body: parsed.data.firstMessage
          },
          include: {
            sender: {
              select: { id: true, username: true, displayName: true }
            },
            senderBusiness: {
              select: { id: true, name: true, slug: true, logoUrl: true }
            }
          }
        });

        await tx.conversation.update({
          where: { id: existing.id },
          data: { lastMessageAt: created.createdAt }
        });

        return created;
      });
    } else {
      const created = await prisma.$transaction(async (tx) => {
        const newConversation = await tx.conversation.create({
          data: {
            initiatedById: userId,
            initiatedByBusinessId: senderBusinessId,
            recipientBusinessId,
            status: 'ACCEPTED',
            acceptedAt: now,
            lastMessageAt: now,
            members: {
              create: memberIds.map((memberId) => ({
                userId: memberId,
                acceptedAt: now
              }))
            }
          },
          include: {
            ...memberInclude,
            initiatedByBusiness: {
              select: { id: true, name: true, slug: true, logoUrl: true }
            },
            recipientBusiness: {
              select: { id: true, name: true, slug: true, logoUrl: true }
            }
          }
        });

        const firstMessage = await tx.message.create({
          data: {
            conversationId: newConversation.id,
            senderId: userId,
            senderBusinessId,
            body: parsed.data.firstMessage
          },
          include: {
            sender: {
              select: { id: true, username: true, displayName: true }
            },
            senderBusiness: {
              select: { id: true, name: true, slug: true, logoUrl: true }
            }
          }
        });

        return { conversation: newConversation, message: firstMessage };
      });

      conversation = created.conversation;
      message = created.message;
    }

    const senderName = senderBusiness?.name ||
      req.auth.user.displayName ||
      req.auth.user.username;

    await notifyNewMessage({
      userId: recipientUser.id,
      conversationId: conversation.id,
      message,
      senderName
    });

    res.status(existing ? 200 : 201).json({
      data: {
        conversation: {
          ...serializeBusinessConversation({
            ...conversation,
            messages: [{ ...message, senderBusiness }]
          }),
          isBusiness: true
        },
        message
      }
    });
  } catch (error) {
    next(error);
  }
});

messagesRouter.get('/business/conversations/:conversationId/messages', async (req, res, next) => {
  try {
    const conversation = await prisma.conversation.findFirst({
      where: {
        id: req.params.conversationId,
        status: 'ACCEPTED',
        OR: [
          { initiatedByBusinessId: { not: null } },
          { recipientBusinessId: { not: null } }
        ],
        members: {
          some: {
            userId: req.auth.user.id,
            acceptedAt: { not: null },
            blockedAt: null,
            declinedAt: null
          }
        }
      }
    });

    if (!conversation) {
      return res.status(404).json({
        error: {
          code: 'CONVERSATION_NOT_FOUND',
          message: 'Business conversation not found.'
        }
      });
    }

    const messages = await prisma.message.findMany({
      where: { conversationId: conversation.id },
      orderBy: { createdAt: 'asc' },
      take: 200,
      include: {
        sender: {
          select: { id: true, username: true, displayName: true }
        },
        senderBusiness: {
          select: { id: true, name: true, slug: true, logoUrl: true }
        }
      }
    });

    await prisma.message.updateMany({
      where: {
        conversationId: conversation.id,
        senderId: { not: req.auth.user.id },
        readAt: null
      },
      data: { readAt: new Date() }
    });

    res.json({ data: { messages } });
  } catch (error) {
    next(error);
  }
});

messagesRouter.post('/business/conversations/:conversationId/messages', async (req, res, next) => {
  try {
    const parsed = businessMessageSchema.safeParse(req.body);

    if (!parsed.success) {
      return res.status(400).json({
        error: {
          code: 'INVALID_MESSAGE',
          message: 'Messages must contain 1–5,000 characters.'
        }
      });
    }

    const conversation = await prisma.conversation.findFirst({
      where: {
        id: req.params.conversationId,
        status: 'ACCEPTED',
        OR: [
          { initiatedByBusinessId: { not: null } },
          { recipientBusinessId: { not: null } }
        ],
        members: {
          some: {
            userId: req.auth.user.id,
            acceptedAt: { not: null },
            blockedAt: null,
            declinedAt: null
          }
        }
      },
      include: {
        members: { select: { userId: true } },
        initiatedByBusiness: {
          select: { id: true, name: true, ownerId: true }
        },
        recipientBusiness: {
          select: { id: true, name: true, ownerId: true }
        }
      }
    });

    if (!conversation) {
      return res.status(404).json({
        error: {
          code: 'CONVERSATION_NOT_FOUND',
          message: 'Business conversation not found.'
        }
      });
    }

    const ownedConversationBusinesses = [
      conversation.initiatedByBusiness,
      conversation.recipientBusiness
    ].filter((business) => business?.ownerId === req.auth.user.id);

    const requestedBusinessId = parsed.data.businessId || null;
    let senderBusiness = null;

    if (ownedConversationBusinesses.length) {
      if (
        !requestedBusinessId ||
        !ownedConversationBusinesses.some((business) => business.id === requestedBusinessId)
      ) {
        return res.status(403).json({
          error: {
            code: 'BUSINESS_IDENTITY_REQUIRED',
            message: 'Choose the business you are representing in this conversation.'
          }
        });
      }

      senderBusiness = await getOwnedActiveBusiness(requestedBusinessId, req.auth.user.id);

      if (!senderBusiness) {
        return res.status(403).json({
          error: {
            code: 'BUSINESS_NOT_AVAILABLE',
            message: 'That business is not available for messaging.'
          }
        });
      }
    } else if (requestedBusinessId) {
      return res.status(403).json({
        error: {
          code: 'BUSINESS_IDENTITY_NOT_ALLOWED',
          message: 'You cannot send as a business that is not part of this conversation.'
        }
      });
    }

    const recipientIds = conversation.members
      .map((member) => member.userId)
      .filter((id) => id !== req.auth.user.id);

    const message = await prisma.$transaction(async (tx) => {
      const created = await tx.message.create({
        data: {
          conversationId: conversation.id,
          senderId: req.auth.user.id,
          senderBusinessId: senderBusiness?.id || null,
          body: parsed.data.body
        },
        include: {
          sender: {
            select: { id: true, username: true, displayName: true }
          },
          senderBusiness: {
            select: { id: true, name: true, slug: true, logoUrl: true }
          }
        }
      });

      await tx.conversation.update({
        where: { id: conversation.id },
        data: { lastMessageAt: created.createdAt }
      });

      return created;
    });

    const senderName = senderBusiness?.name ||
      req.auth.user.displayName ||
      req.auth.user.username;

    for (const userId of recipientIds) {
      await notifyNewMessage({
        userId,
        conversationId: conversation.id,
        message,
        senderName
      });
    }

    res.status(201).json({ data: { message } });
  } catch (error) {
    next(error);
  }
});
