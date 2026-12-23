import { z } from 'zod';

export const email = z.string().trim().toLowerCase().email().max(254);
export const phone = z.string().trim().regex(/^(?:\+91)?[6-9]\d{9}$/, 'Enter a valid 10-digit Indian mobile number.');
const text = (min, max) => z.string().trim().min(min).max(max).regex(/^[^<>\u0000-\u001f]*$/, 'Invalid characters.');

export const addressSchema = z.object({
  name: text(2, 80),
  phone,
  line1: text(5, 120),
  line2: text(0, 120).optional().default(''),
  city: text(2, 60),
  state: text(2, 60),
  pincode: z.string().trim().regex(/^[1-9]\d{5}$/, 'Enter a valid 6-digit PIN code.'),
}).strict();

const code6 = z.string().trim().regex(/^\d{6}$/, 'Enter the 6-digit code.');
export const registerSchema = z.object({            // production: mobile number + OTP
  name: text(2, 60), phone, otp: code6, email: email.optional(), password: z.string().min(1).max(128),
}).strict();
export const legacyRegisterSchema = z.object({      // automated tests only (REQUIRE_OTP=0, never in production)
  name: text(2, 60), email, phone: phone.optional(), password: z.string().min(1).max(128),
}).strict();
export const otpRequestSchema = z.object({ phone, purpose: z.enum(['register', 'reset']) }).strict();
export const resetSchema = z.object({ phone, otp: code6, password: z.string().min(1).max(128) }).strict();
export const loginSchema = z.object({
  login: z.string().trim().toLowerCase().min(3).max(254).optional(), email: email.optional(),   // "login" = mobile number or e-mail
  password: z.string().min(1).max(128), otp: z.string().trim().regex(/^\d{6}$/).optional(),
}).strict().refine((d) => d.login || d.email, { message: 'Enter your mobile number or e-mail.' });
export const passwordSchema = z.object({
  current: z.string().min(1).max(128), next: z.string().min(1).max(128),
}).strict();

export const itemsSchema = z.array(z.object({
  id: z.number().int().positive(), qty: z.number().int().min(1).max(5),
}).strict()).min(1).max(20);

export const orderSchema = z.object({
  items: itemsSchema, address: addressSchema, payment_method: z.enum(['cod', 'online']),
}).strict();

export const productSchema = z.object({
  name: text(3, 120),
  slug: z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/).max(80),
  category: z.enum(['rings', 'necklaces', 'earrings', 'bangles', 'pendants', 'mangalsutra']),
  metal: z.enum(['Gold', 'Rose Gold', 'White Gold', 'Silver', 'Platinum']),
  purity: text(2, 20),
  description: text(10, 1200),
  price_paise: z.number().int().min(100).max(100_000_000),
  mrp_paise: z.number().int().min(100).max(100_000_000).nullable().optional(),
  stock: z.number().int().min(0).max(10000),
  weight_g: z.number().min(0.1).max(2000).nullable().optional(),
  featured: z.boolean().optional(),
  active: z.boolean().optional(),
}).strict();

/** Express helper: parse or answer 400 with a safe message. */
export function parse(schema, data, res) {
  const r = schema.safeParse(data);
  if (r.success) return r.data;
  res.status(400).json({ error: r.error.issues[0]?.message || 'Invalid input.' });
  return null;
}
