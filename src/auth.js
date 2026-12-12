import crypto from "node:crypto";
import { db } from "./db.js";

export const token = (bytes = 24) => crypto.randomBytes(bytes).toString("base64url");
const BASE_URL = (process.env.BASE_URL || "http://localhost:3000").replace(/\/$/, "");
export const baseUrl = () => BASE_URL;
const COOKIE = "bp_session";
const secure = BASE_URL.startsWith("https://");

export function createUser(name, email, isAdmin = false) {
  const info = db.prepare("INSERT INTO users(name,email,login_key,is_admin) VALUES (?,?,?,?)").run(name.trim().slice(0, 40), email.trim().toLowerCase(), token(), isAdmin ? 1 : 0);
  return db.prepare("SELECT * FROM users WHERE id=?").get(info.lastInsertRowid);
}

export function startSession(res, userId) {
  const t = token(32);
  db.prepare("INSERT INTO sessions(token,user_id) VALUES (?,?)").run(t, userId);
  res.cookie(COOKIE, t, { httpOnly: true, sameSite: "lax", secure, maxAge: 1000 * 60 * 60 * 24 * 180 });
}

export function endSession(req, res) {
  const t = req.cookies?.[COOKIE];
  if (t) db.prepare("DELETE FROM sessions WHERE token=?").run(t);
  res.clearCookie(COOKIE);
}

export function loadUser(req, _res, next) {
  const t = req.cookies?.[COOKIE];
  req.user = t ? db.prepare("SELECT u.* FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token=?").get(t) : null;
  next();
}

export const loginLink = (user) => `${BASE_URL}/k/${user.login_key}`;

export function createMagicLink(userId) {
  const t = token(32);
  db.prepare("INSERT INTO magic_links(token,user_id,expires_at) VALUES (?,?,?)").run(t, userId, Date.now() + 1000 * 60 * 30);
  return `${BASE_URL}/auth/${t}`;
}

export function consumeMagicLink(t) {
  const row = db.prepare("SELECT * FROM magic_links WHERE token=?").get(t);
  if (!row) return null;
  db.prepare("DELETE FROM magic_links WHERE token=?").run(t);
  if (row.expires_at < Date.now()) return null;
  return row.user_id;
}

export const emailEnabled = () => !!process.env.RESEND_API_KEY;

export async function sendMagicLink(user) {
  const link = createMagicLink(user.id);
  if (!emailEnabled()) return false;
  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { authorization: `Bearer ${process.env.RESEND_API_KEY}`, "content-type": "application/json" },
    body: JSON.stringify({
      from: process.env.EMAIL_FROM || process.env.RESEND_FROM_EMAIL || "Bowl Pick 'Em <picks@example.com>",
      to: [user.email],
      subject: "Your Bowl Pick 'Em sign-in link",
      text: `Hey ${user.name},\n\nTap to sign in: ${link}\n\nThis link works once and expires in 30 minutes.`,
    }),
  });
  if (!res.ok) throw new Error(`email failed: ${res.status}`);
  return true;
}
