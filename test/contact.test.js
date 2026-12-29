const { test } = require("node:test");
const assert = require("node:assert/strict");
const { createHmac } = require("node:crypto");
const handler = require("../api/contact");
process.env.RESEND_API_KEY = "fake-test-key";
process.env.CONTACT_TO_EMAIL = "owner@example.com";
process.env.CONTACT_FROM_EMAIL = "form@example.com";
process.env.CONTACT_FORM_SECRET = "unit-test-only-secret";
const emails = [];
global.fetch = async (url, options) => {
  assert.equal(url, "https://api.resend.com/emails");
  emails.push({ payload: JSON.parse(options.body), key: options.headers["Idempotency-Key"] });
  return { ok: true };
};
async function request(method, body, headers = {}) {
  const result = { headers: {} };
  const res = {
    setHeader(k, v) { result.headers[k] = v; return this; },
    status(code) { result.code = code; return this; },
    send(data) { result.data = data; },
    json(data) { result.data = data; },
    end() {}
  };
  await handler({ method, body, headers }, res);
  return result;
}
function agedToken(ageMs = 2000, nonce = "a".repeat(32)) {
  const data = `${Date.now() - ageMs}.${nonce}`;
  const signature = createHmac("sha256", process.env.CONTACT_FORM_SECRET).update(data).digest("hex");
  return `${data}.${signature}`;
}
function valid(overrides = {}) {
  return { name: "María José O’Connor", email: "visitor@example.com", message: "Hello Karine, I am interested in the workshop. Here is my website https://example.com/about.", inquiry_type: "workshop", reply_context: "workshop_waiting_list", form_token: agedToken(), ...overrides };
}

test("GET produces signed non-cacheable form token", async () => {
  const res = await request("GET");
  assert.equal(res.code, 200);
  assert.equal(res.headers["Cache-Control"], "no-store");
  assert.match(res.data.token, /^\d{13}\.[a-f0-9]{32}\.[a-f0-9]{64}$/);
  const [time, nonce, sig] = res.data.token.split(".");
  assert.equal(sig, createHmac("sha256", process.env.CONTACT_FORM_SECRET).update(time + "." + nonce).digest("hex"));
  assert.equal(emails.length, 0);
});

test("blocks the actual spam pattern, including URL names and shortened links", async () => {
  const bad = [
    { name: "https://share.google/example" },
    { name: "https://examplename.com" },
    { name: "www.example.com" },
    { name: "example.com" },
    { name: "Name\nBcc: bad@example.com" },
    { name: ["fake", "name"] },
    { message: "Claim your reward https://share.google/example" },
    { message: "Click bit.ly/example" },
    { email: "fake@example.com\nhello" },
    { inquiry_type: "unrecognized" },
    { message: "x".repeat(12001) }
  ];
  for (const delta of bad) assert.equal((await request("POST", valid(delta))).code, 400);
  assert.equal(emails.length, 0);
});

test("rejects missing, too fast, expired and tampered tokens", async () => {
  for (const form_token of ["", agedToken(0), agedToken(13 * 3600000), agedToken().replace(/[a-f0-9]$/, c => c === "0" ? "1" : "0")]) {
    assert.equal((await request("POST", valid({ form_token }))).code, 403);
  }
  assert.equal((await request("POST", valid(), { "sec-fetch-site": "cross-site" })).code, 403);
  assert.equal(emails.length, 0);
});

test("honeypot redirects without sending emails", async () => {
  assert.equal((await request("POST", valid({ website: "https://example.com" }))).code, 303);
  assert.equal(emails.length, 0);
});

test("genuine submissions keep their original flow for all form categories", async () => {
  const contexts = [
    ["contact", "Message received"],
    ["workshop", "Workshop waiting list confirmation"],
    ["coaching", "Coaching request confirmation"],
    ["testimonial", "Testimonial received"],
    ["disability", "Message received"],
    ["coaching_disability", "Message received"]
  ];
  for (const [type, subject] of contexts) {
    emails.length = 0;
    const body = valid({ inquiry_type: type, reply_context: "__proto__" });
    const res = await request("POST", new URLSearchParams(body).toString(), { "sec-fetch-site": "same-origin" });
    assert.equal(res.code, 303);
    assert.equal(res.headers.Location, "/thank-you.html?type=" + type);
    assert.equal(emails.length, 2);
    assert.equal(emails[0].payload.reply_to, body.email);
    assert.ok(emails[0].payload.subject.includes(body.name));
    assert.equal(emails[1].payload.subject, subject);
    assert.equal(emails[1].payload.to, body.email);
    assert.equal(emails[0].key, "contact-owner/" + "a".repeat(32));
    assert.equal(emails[1].key, "contact-confirmation/" + "a".repeat(32));
  }
});

test("international names remain valid", async () => {
  for (const name of ["李 小龍", "Ana-Maria de Souza", "J. Smith", "أحمد", "François D'Angelo"]) {
    assert.equal((await request("POST", valid({ name }))).code, 303);
  }
});
