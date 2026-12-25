import dotenv from 'dotenv';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';

dotenv.config({
  path: fileURLToPath(new URL('../../../../.env', import.meta.url))
});

const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  API_PORT: z.coerce.number().int().min(1).max(65535).default(Number(process.env.PORT) || 4000),
  WEB_ORIGIN: z.string().url().default('http://localhost:5173'),
    SMTP_HOST: z.string().default('smtp-relay.brevo.com'),
  SMTP_PORT: z.coerce.number().int().default(587),
  SMTP_USER: z.string().optional(),
  SMTP_PASS: z.string().optional(),
  EMAIL_FROM: z.string().default('Bebantu <noreply@bebantu.com>'),
  BREVO_API_KEY: z.string().optional(),
  DATABASE_URL: z.string().min(1),
  MEDIA_STORAGE_PATH: z.string().min(1).optional(),

  LENCO_API_TOKEN: z.preprocess(
    value => value === '' ? undefined : value,
    z.string().min(1).optional()
  ),
  LENCO_BASE_URL: z.string().url().default('https://api.lenco.co/access/v2'),
  LENCO_FEE_BEARER: z.enum(['merchant', 'customer']).default('merchant'),

  LIPILA_API_KEY: z.preprocess(
    value => value === '' ? undefined : value,
    z.string().min(1).optional()
  ),
  LIPILA_WALLET_ID: z.preprocess(
  value => value === '' ? undefined : value,
  z.string().min(1).optional()
),
 LIPILA_BASE_URL: z.string().url().default('https://sandbox.lipila.tech'),
  LIPILA_WEBHOOK_SECRET: z.preprocess(
    value => value === '' ? undefined : value,
    z.string().min(1).optional()
  ),
  LIPILA_CALLBACK_URL: z.preprocess(
    value => value === '' ? undefined : value,
    z.string().url().optional()
  ),

  PAYMENT_MODE: z.enum(['lenco', 'lipila', 'mock']).default('mock'),

  SESSION_COOKIE_NAME: z.string().default('bebantu_session'),
  SESSION_TTL_DAYS: z.coerce.number().int().min(1).max(90).default(30),
  VAPID_PUBLIC_KEY: z.string().optional(),
  VAPID_PRIVATE_KEY: z.string().optional(),
  VAPID_SUBJECT: z.string().default('mailto:notifications@bebantu.com')
});

const parsed = schema.safeParse(process.env);

if (
  parsed.success &&
  parsed.data.PAYMENT_MODE === 'mock' &&
  parsed.data.NODE_ENV === 'production'
) {
  console.error(
    'Invalid environment configuration: PAYMENT_MODE=mock is not allowed in production.'
  );
  process.exit(1);
}

if (!parsed.success) {
  console.error(
    'Invalid environment configuration:',
    parsed.error.flatten().fieldErrors
  );
  process.exit(1);
}

export const env = parsed.data;