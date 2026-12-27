// My invoices: "orders" server function for Supabase.
// Shows a customer the items and prices behind their private link, saves their order,
// and sends the emails through your own mailbox.
//
// Setup: Edge Functions > Deploy a new function > name it orders > paste this > Deploy.
// In the function's settings, turn OFF "Verify JWT". It does its own checks, below.
// Secrets: SMTP_HOST, SMTP_USER, SMTP_PASS, ORDER_TO (who gets the order emails, with commas between).
import nodemailer from "npm:nodemailer@6.9.16";
import { createClient } from "jsr:@supabase/supabase-js@2";

const SITE = "https://kotze9-11.github.io";
// Only these accounts can send email through the mailbox or take orders.
const OWNERS = ["kotzeb@yahoo.com", "bernadkotze@gmail.com"];
const DAILY_LIMIT = 20; // orders per customer link in 24 hours

const CORS = {
  "Access-Control-Allow-Origin": SITE,
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const reply = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });
const env = (k: string) => (Deno.env.get(k) || "").trim();
const admin = createClient(env("SUPABASE_URL"), env("SUPABASE_SERVICE_ROLE_KEY"), { auth: { persistSession: false } });

const esc = (s: unknown) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));
const line = (s: unknown, n: number) => String(s ?? "").replace(/[\u0000-\u001f\u007f]+/g, " ").trim().slice(0, n);
const cents = (v: unknown) => { const n = Number(v); return v === "" || v == null || !isFinite(n) || n < 0 ? null : Math.round(n * 100) };
const rand = (c: number) => "R " + Math.floor(c / 100).toString().replace(/\B(?=(\d{3})+(?!\d))/g, " ") + "." + String(c % 100).padStart(2, "0");
const isMail = (s: unknown) => typeof s === "string" && s.length < 200 && /^[^\s@<>,;"]+@[^\s@<>,;"]+\.[^\s@<>,;"]+$/.test(s);
const isOwner = (u: { email?: string; email_confirmed_at?: string | null } | null | undefined) =>
  !!u?.email && !!u.email_confirmed_at && OWNERS.includes(u.email.toLowerCase());

async function send(mail: Record<string, unknown>, fromName: string) {
  const user = env("SMTP_USER");
  if (!env("SMTP_HOST") || !user || !env("SMTP_PASS")) throw new Error("setup");
  const t = nodemailer.createTransport({
    host: env("SMTP_HOST"), port: 465, secure: true, auth: { user, pass: Deno.env.get("SMTP_PASS")! },
    connectionTimeout: 12000, greetingTimeout: 12000, socketTimeout: 25000,
  });
  try { await t.sendMail({ from: { name: fromName, address: user }, ...mail }) } finally { t.close() }
}
const why = (e: unknown) => {
  const x = e as { message?: string; code?: string };
  console.error("mail", x.code || "", x.message);
  if (x.message === "setup") return "The email settings are not filled in yet in Supabase (Edge Functions, Secrets).";
  if (x.code === "EAUTH") return "The mailbox did not accept the email address or password in Supabase.";
  if (x.code === "ESOCKET" || x.code === "ETIMEDOUT" || x.code === "ECONNECTION" || x.code === "EDNS") return "Could not reach the mail server. Check SMTP_HOST in Supabase.";
  return "The email could not be sent.";
};

// Everything behind a customer's private link, or null when the link is wrong or switched off.
async function shop(key: unknown) {
  if (typeof key !== "string" || !/^[A-Za-z0-9_-]{24,80}$/.test(key)) return null;
  const { data: link, error } = await admin.from("order_links").select("user_id,client_id").eq("key", key).eq("active", true).maybeSingle();
  if (error) throw error;
  if (!link) return null;
  const { data: owner } = await admin.auth.admin.getUserById(link.user_id);
  if (!isOwner(owner?.user)) return null;
  const doc = (col: string, id: string) => admin.from("invoice_docs").select("data").eq("user_id", link.user_id).eq("col", col).eq("id", id).maybeSingle();
  const [c, b, i] = await Promise.all([doc("clients", link.client_id), doc("settings", "dm"),
    admin.from("invoice_docs").select("id,data").eq("user_id", link.user_id).eq("col", "items").eq("data->>shop", "true").limit(500)]);
  if (c.error || b.error || i.error) throw c.error || b.error || i.error;
  if (!c.data) return null;
  const client = c.data.data, special = client.prices || {};
  const items = i.data!.filter((r) => r.data.biz !== "hc").map((r) => ({ id: r.id, d: line(r.data.d, 200), n: String(r.data.n || "").slice(0, 1000), c: cents(special[r.id]) ?? cents(r.data.p) }))
    .sort((x, y) => x.d.localeCompare(y.d, undefined, { numeric: true }));
  const biz = b.data?.data || {};
  return { link, client, items, biz: { name: line(biz.name, 80) || "DM Energy", phone: line(biz.phone, 40), email: line(biz.email, 120) } };
}

async function place(body: Record<string, unknown>) {
  const s = await shop(body.key);
  if (!s) return reply({ error: "This order link does not work any more. Please ask for a new one." }, 404);
  const id = String(body.id || "");
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id) || !Array.isArray(body.lines) || body.lines.length > 200) return reply({ error: "Something went wrong. Please reload the page." }, 400);
  const want = new Map<string, number>();
  for (const l of body.lines) {
    const q = Number(l?.q);
    if (!Number.isInteger(q) || q < 1 || q > 999 || want.has(l.id)) return reply({ error: "Please check the quantities." }, 400);
    want.set(l.id, q);
  }
  // Prices always come from the database, never from the customer's page.
  const lines = s.items.filter((i) => want.has(i.id)).map((i) => ({ id: i.id, d: i.d, n: i.n, q: want.get(i.id)!, p: i.c == null ? "" : (i.c / 100).toFixed(2) }));
  if (!lines.length || lines.length !== want.size) return reply({ error: "An item is no longer available. Please reload the page and try again." }, 409);

  const old = await admin.from("orders").select("no,user_id,client_id").eq("id", id).maybeSingle();
  if (old.data) return old.data.user_id === s.link.user_id && old.data.client_id === s.link.client_id ? reply({ ok: true, no: old.data.no, mailed: true }) : reply({ error: "Please reload the page." }, 409);
  const { count, error: ce } = await admin.from("orders").select("id", { count: "exact", head: true }).eq("user_id", s.link.user_id).eq("client_id", s.link.client_id).gt("created_at", new Date(Date.now() - 864e5).toISOString());
  if (ce) throw ce;
  if ((count || 0) >= DAILY_LIMIT) return reply({ error: "Too many orders today. Please phone us." }, 429);

  const name = line(s.client.name, 120), note = String(body.note || "").slice(0, 1000).trim(), po = line(body.po, 60);
  const { data: saved, error } = await admin.from("orders").insert({ id, user_id: s.link.user_id, client_id: s.link.client_id, client_name: name, items: lines, note, po }).select("no").single();
  if (error?.code === "23505") return reply({ ok: true, mailed: true });
  if (error) throw error;

  const open = lines.some((l) => !l.p), total = lines.reduce((a, l) => a + Math.round(Number(l.p || 0) * 100) * l.q, 0);
  const list = lines.map((l) => `${l.q} x ${l.d}${l.p ? "  " + rand(Math.round(Number(l.p) * 100) * l.q) : "  (price to follow)"}`).join("\n");
  const sum = open ? "Total: to be confirmed" : "Total: " + rand(total);
  const extra = (po ? "\nTheir order number: " + po : "") + (note ? "\nNote: " + note : "");
  const table = `<table cellpadding="8" style="border-collapse:collapse;width:100%;max-width:560px">${lines.map((l) => `<tr style="border-bottom:1px solid #ddd"><td><b>${l.q} x ${esc(l.d)}</b><br><span style="color:#666;font-size:13px">${esc(l.n).replace(/\n/g, "<br>")}</span></td><td align="right" style="white-space:nowrap">${l.p ? rand(Math.round(Number(l.p) * 100) * l.q) : "Price to follow"}</td></tr>`).join("")}<tr><td><b>Total</b></td><td align="right"><b>${open ? "To be confirmed" : rand(total)}</b></td></tr></table>`;
  const wrap = (h: string, inner: string) => `<div style="font-family:Arial,sans-serif;color:#222;max-width:600px"><div style="background:#7a0a14;color:#f2d146;padding:16px 20px;font-size:20px;font-weight:bold;border-bottom:4px solid #f2d146">${esc(h)}</div><div style="padding:18px 20px;line-height:1.5">${inner}</div></div>`;
  const more = `${po ? `<p>Order number: <b>${esc(po)}</b></p>` : ""}${note ? `<p>Note: ${esc(note).replace(/\n/g, "<br>")}</p>` : ""}`;
  const to = env("ORDER_TO").split(/[,;\s]+/).filter(isMail), mine = isMail(s.client.email) ? s.client.email : "";
  const jobs = [send({
    to, replyTo: mine || undefined, subject: `New order ${saved.no} from ${name}`,
    text: `New order ${saved.no} from ${name}\n${[s.client.phone, mine].filter(Boolean).join(", ")}\n\n${list}\n${sum}\n${extra}\n\nOpen the app to approve it: ${SITE}/designer/invoices/`,
    html: wrap(`New order ${saved.no}`, `<p><b>${esc(name)}</b><br>${esc([s.client.phone, mine].filter(Boolean).join(", "))}</p>${table}${more}<p><a href="${SITE}/designer/invoices/">Open the app to approve it</a></p>`),
  }, s.biz.name + " orders")];
  if (mine) jobs.push(send({
    to: mine, replyTo: s.biz.email || undefined, subject: `We received your order ${saved.no}`,
    text: `Hi ${name},\n\nThank you, we received your order ${saved.no}:\n\n${list}\n${sum}\n${extra}\n\nWe will check it and then email your invoice.\n\n${s.biz.name}\n${s.biz.phone}`,
    html: wrap("We received your order", `<p>Hi ${esc(name)},</p><p>Thank you, we received your order <b>${saved.no}</b>.</p>${table}${more}<p>We will check it and then email your invoice.</p><p>${esc(s.biz.name)}<br>${esc(s.biz.phone)}</p>`),
  }, s.biz.name));
  const done = await Promise.allSettled(jobs);
  done.forEach((r) => r.status === "rejected" && why(r.reason));
  return reply({ ok: true, no: saved.no, mailed: !!mine && done[1]?.status === "fulfilled" });
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return reply({ error: "Use POST" }, 405);
  if (Number(req.headers.get("content-length") || 0) > 6e6) return reply({ error: "Too big" }, 413);
  let body: Record<string, unknown>;
  try { body = await req.json(); if (!body || typeof body !== "object") throw 0 } catch { return reply({ error: "Bad request" }, 400) }
  try {
    if (body.do === "shop") {
      const s = await shop(body.key);
      if (!s) return reply({ error: "This order link does not work any more. Please ask for a new one." }, 404);
      return reply({ customer: line(s.client.name, 120), hasEmail: isMail(s.client.email), business: s.biz, items: s.items });
    }
    if (body.do === "place") return await place(body);

    // From here on: the signed-in owner only.
    const { data } = await admin.auth.getUser((req.headers.get("Authorization") || "").replace(/^Bearer\s+/i, ""));
    if (!isOwner(data?.user)) return reply({ error: "This account can't send emails." }, 403);
    const from = line(body.from, 80) || "DM Energy";
    if (body.do === "test") {
      const to = env("ORDER_TO").split(/[,;\s]+/).filter(isMail);
      if (!to.length) return reply({ error: "ORDER_TO is not filled in yet in Supabase." }, 400);
      try { await send({ to, subject: "Test from My invoices", text: "This is a test. Order emails will arrive here." }, from) } catch (e) { return reply({ error: why(e) }, 502) }
      return reply({ ok: true, to });
    }
    if (body.do === "mail") {
      const pdf = String(body.pdf || "");
      if (!isMail(body.to) || !/^JVBERi[A-Za-z0-9+/=]+$/.test(pdf)) return reply({ error: "The email address or PDF is not right." }, 400);
      try {
        await send({ to: body.to, replyTo: isMail(body.replyTo) ? body.replyTo : undefined, subject: line(body.subject, 200), text: String(body.text || "").slice(0, 5000), attachments: [{ filename: line(body.filename, 120).replace(/[\\/:*?"<>|]/g, " ") || "Invoice.pdf", content: pdf, encoding: "base64", contentType: "application/pdf" }] }, from);
      } catch (e) { return reply({ error: why(e) }, 502) }
      return reply({ ok: true });
    }
    return reply({ error: "Unknown request" }, 400);
  } catch (e) {
    console.error(e);
    return reply({ error: "Something went wrong. Please try again." }, 500);
  }
});
