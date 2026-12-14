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

// A kid player: name only. The placeholder email is random and never shown or emailed.
export function createKid(parentId, name) {
  const info = db.prepare("INSERT INTO users(name,email,login_key,parent_id) VALUES (?,?,?,?)").run(name.trim().slice(0, 40), `kid-${token(9)}@kid.invalid`, token(), parentId);
  return db.prepare("SELECT * FROM users WHERE id=?").get(info.lastInsertRowid);
}
const BACK = "bp_back";
// Parent hands the device to a kid: remember the parent's session so they can switch back.
export function switchToKid(req, res, kidId) {
  const t = token(32);
  db.prepare("INSERT INTO sessions(token,user_id) VALUES (?,?)").run(t, kidId);
  res.cookie(BACK, req.cookies?.[COOKIE], { httpOnly: true, sameSite: "lax", secure, maxAge: 1000 * 60 * 60 * 24 * 180 });
  res.cookie(COOKIE, t, { httpOnly: true, sameSite: "lax", secure, maxAge: 1000 * 60 * 60 * 24 * 180 });
}
export function backUser(req) {
  const b = req.cookies?.[BACK];
  if (!b || !req.user?.parent_id) return null;
  return db.prepare("SELECT u.* FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token=? AND u.id=?").get(b, req.user.parent_id) || null;
}
export function switchBack(req, res) {
  const parent = backUser(req);
  if (!parent) return false;
  const kidT = req.cookies?.[COOKIE];
  if (kidT) db.prepare("DELETE FROM sessions WHERE token=?").run(kidT);
  res.cookie(COOKIE, req.cookies[BACK], { httpOnly: true, sameSite: "lax", secure, maxAge: 1000 * 60 * 60 * 24 * 180 });
  res.clearCookie(BACK);
  return true;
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

// Reuses another app's sending address, but always shows our own name.
function fromAddress() {
  const raw = process.env.EMAIL_FROM || process.env.RESEND_FROM_EMAIL || "picks@example.com";
  const addr = (/<([^>]+)>/.exec(raw)?.[1] || raw).trim();
  return `Bowl Madness <${addr}>`;
}

// Peek without using it up, so email link scanners can't burn the link.
export const magicLinkValid = (t) => !!db.prepare("SELECT 1 FROM magic_links WHERE token=? AND expires_at>?").get(t, Date.now());

export async function sendEmail(to, subject, text) {
  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { authorization: `Bearer ${process.env.RESEND_API_KEY}`, "content-type": "application/json" },
    body: JSON.stringify({ from: fromAddress(), to: [to], subject, text }),
  });
  if (!res.ok) throw new Error(`email failed: ${res.status}`);
}

export async function sendMagicLink(user) {
  const link = createMagicLink(user.id);
  if (!emailEnabled()) return false;
  // A time in the subject keeps each email out of the same Gmail thread. Gmail hides text that repeats
  // an earlier email in a thread, which can leave just "Hey Zac," showing.
  const at = new Date().toLocaleTimeString("en-US", { timeZone: "America/New_York", hour: "numeric", minute: "2-digit" });
  const esc = (t) => String(t).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { authorization: `Bearer ${process.env.RESEND_API_KEY}`, "content-type": "application/json" },
    body: JSON.stringify({
      from: fromAddress(),
      to: [user.email],
      subject: `Your Bowl Madness sign-in link (${at})`,
      text: `Tap to sign in to Bowl Madness, ${user.name}: ${link}\n\nThis link works once and expires in 30 minutes.`,
      html: `<div style="font-family:Arial,sans-serif;font-size:16px;color:#17150F">
        <p>Tap to sign in to Bowl Madness, ${esc(user.name)}.</p>
        <p><a href="${esc(link)}" style="display:inline-block;background:#1D5C35;color:#fff;padding:12px 22px;border-radius:6px;text-decoration:none;font-weight:bold">Sign me in</a></p>
        <p style="font-size:13px;color:#5E574A">Or paste this link: ${esc(link)}<br>It works once and expires in 30 minutes. Sent ${esc(at)} ET.</p></div>`,
    }),
  });
  if (!res.ok) throw new Error(`email failed: ${res.status}`);
  return true;
}
