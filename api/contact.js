const { createHmac, randomBytes, timingSafeEqual } = require("node:crypto");

const RESEND_ENDPOINT = "https://api.resend.com/emails";
const SITE_URL = "https://www.luciddreamingamsterdam.nl/";
const PROFILE_IMAGE_URL = `${SITE_URL}figures/karine-miras-lucid-dreaming-amsterdam-portrait.png`;

const replyCopy = {
  workshop_waiting_list: {
    subject: "Workshop waiting list confirmation",
    text: (name) =>
      `Dear ${name},\n\nThank you for joining the Lucid Dreaming Workshop waiting list.\n\nI will let you know when the workshop date is available.\n\nWarmly,\nKarine Miras\n\n${SITE_URL}`,
    html: (name) =>
      confirmationHtml(name, "Thank you for joining the Lucid Dreaming Workshop waiting list.", "I will let you know when the workshop date is available.")
  },
  coaching_availability: {
    subject: "Coaching request confirmation",
    text: (name) =>
      `Dear ${name},\n\nThank you for your interest in lucid dreaming coaching.\n\nI will let you know when I am available for coaching.\n\nWarmly,\nKarine Miras\n\n${SITE_URL}`,
    html: (name) =>
      confirmationHtml(name, "Thank you for your interest in lucid dreaming coaching.", "I will let you know when I am available for coaching.")
  },
  testimonial_submission: {
    subject: "Testimonial received",
    text: (name) =>
      `Dear ${name},\n\nThank you for sharing your experience with me.\n\nI truly appreciate your testimonial.\n\nWarmly,\nKarine Miras\n\n${SITE_URL}`,
    html: (name) =>
      confirmationHtml(name, "Thank you for sharing your experience with me.", "I truly appreciate your testimonial.")
  },
  general_contact: {
    subject: "Message received",
    text: (name) =>
      `Dear ${name},\n\nThank you for your message.\n\nI will get back to you when I can.\n\nWarmly,\nKarine Miras\n\n${SITE_URL}`,
    html: (name) =>
      confirmationHtml(name, "Thank you for your message.", "I will get back to you when I can.")
  }
};

function parseBody(req) {
  if (req.body && typeof req.body === "object") {
    return req.body;
  }

  if (typeof req.body === "string") {
    return Object.fromEntries(new URLSearchParams(req.body));
  }

  return {};
}

function clean(value) {
  return typeof value === "string" ? value.trim() : "";
}

const MAX_TOKEN_AGE_MS = 12 * 60 * 60 * 1000;
const MIN_TOKEN_AGE_MS = 1000;
const inquiryContexts = new Map([
  ["contact", "general_contact"],
  ["workshop", "workshop_waiting_list"],
  ["coaching", "coaching_availability"],
  ["testimonial", "testimonial_submission"],
  ["disability", "disability_workshop_place"],
  ["coaching_disability", "disability_coaching_sessions"]
]);

// A short-lived, signed form token blocks simple requests sent directly to
// the API. It is a lightweight anti-automation layer, not a CAPTCHA.
function tokenKey(apiKey) {
  return process.env.CONTACT_FORM_SECRET ||
    createHmac("sha256", apiKey).update("lucid-contact-form/v1").digest();
}

function createFormToken(key) {
  const data = `${Date.now()}.${randomBytes(16).toString("hex")}`;
  const signature = createHmac("sha256", key).update(data).digest("hex");
  return `${data}.${signature}`;
}

function validateFormToken(token, key) {
  if (!/^\d{13}\.[a-f0-9]{32}\.[a-f0-9]{64}$/.test(token)) return null;
  const [issuedAt, nonce, signature] = token.split(".");
  const age = Date.now() - Number(issuedAt);
  if (age < MIN_TOKEN_AGE_MS || age > MAX_TOKEN_AGE_MS) return null;
  const expected = createHmac("sha256", key)
    .update(`${issuedAt}.${nonce}`).digest();
  if (!timingSafeEqual(expected, Buffer.from(signature, "hex"))) return null;
  return nonce;
}

function isValidName(value) {
  return value.length > 0 && value.length <= 120 &&
    /\p{L}/u.test(value) &&
    !/[\x00-\x1f\x7f<>@/\\]/u.test(value) &&
    !/\b(?:https?:|www\.|(?:[a-z0-9-]+\.)+(?:com|net|org|nl|io|co|me|ly|app|dev|google)\b)/i.test(value);
}

function hasShortenedLink(message) {
  return /\b(?:share\.google|bit\.ly|tinyurl\.com|t\.co|cutt\.ly|is\.gd|rb\.gy)\//i.test(message);
}

function escapeHtml(value) {
  return clean(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}

function isEmail(value) {
  return value.length <= 254 && /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(value);
}

function confirmationHtml(name, firstLine, secondLine) {
  const safeName = escapeHtml(name);
  const safeFirstLine = escapeHtml(firstLine);
  const safeSecondLine = escapeHtml(secondLine);

  return `
    <div style="margin:0;padding:28px;background:#faf5ef;color:#2d2926;font-family:Arial,sans-serif;line-height:1.6;">
      <div style="max-width:560px;margin:0 auto;padding:28px;border-radius:18px;background:#fffaf5;border:1px solid rgba(74,57,42,0.12);">
        <p style="margin:0 0 16px;font-size:18px;">Dear ${safeName},</p>
        <p style="margin:0 0 12px;">${safeFirstLine}</p>
        <p style="margin:0 0 22px;">${safeSecondLine}</p>
        <p style="margin:0 0 22px;">Warmly,<br />Karine Miras</p>
        <img src="${PROFILE_IMAGE_URL}" alt="Karine Miras" style="display:block;width:140px;max-width:100%;border-radius:90px 90px 16px 16px;margin:0 0 18px;" />
        <p style="margin:0;"><a href="${SITE_URL}" style="color:#8e542f;text-decoration:underline;">${SITE_URL}</a></p>
      </div>
    </div>
  `;
}

async function sendEmail(apiKey, payload, idempotencyKey) {
  const response = await fetch(RESEND_ENDPOINT, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Idempotency-Key": idempotencyKey,
      "Content-Type": "application/json"
    },
    body: JSON.stringify(payload)
  });

  if (!response.ok) {
    const detail = await response.text();
    throw new Error(`Email provider rejected the message: ${detail}`);
  }
}

module.exports = async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  if (req.method !== "POST" && req.method !== "GET") {
    res.setHeader("Allow", "GET, POST");
    res.status(405).send("Method Not Allowed");
    return;
  }

  const apiKey = process.env.RESEND_API_KEY;
  const toEmail = process.env.CONTACT_TO_EMAIL;
  const fromEmail = process.env.CONTACT_FROM_EMAIL;

  if (!apiKey || !toEmail || !fromEmail) {
    res.status(500).send("Email delivery is not configured yet.");
    return;
  }

  const key = tokenKey(apiKey);
  if (req.method === "GET") {
    res.status(200).json({ token: createFormToken(key) });
    return;
  }

  // A normal same-origin form never makes a cross-site POST. Missing
  // Fetch Metadata headers are permitted for older browsers.
  if (req.headers?.["sec-fetch-site"] === "cross-site") {
    res.status(403).send("Please submit the contact form from this website.");
    return;
  }

  const body = parseBody(req);
  const name = clean(body.name);
  const email = clean(body.email);
  const message = clean(body.message);
  const inquiryType = clean(body.inquiry_type) || "contact";
  const replyContext = inquiryContexts.get(inquiryType);
  const trap = clean(body.website);

  if (trap) {
    res.status(303).setHeader("Location", `/thank-you.html?type=${encodeURIComponent(inquiryType)}`);
    res.end();
    return;
  }

  if (!replyContext || !isValidName(name) || !isEmail(email) || !message || message.length > 12000) {
    res.status(400).send("Please enter a name (not a URL or email), a valid email, and a message of up to 12,000 characters.");
    return;
  }
  if (hasShortenedLink(message)) {
    res.status(400).send("Please remove shortened links from your message and use the original website URL instead.");
    return;
  }

  const nonce = validateFormToken(clean(body.form_token), key);
  if (!nonce) {
    res.status(403).send("The form verification expired or was missing. Please return to the contact form and try again.");
    return;
  }

  const confirmation = replyCopy[replyContext] || replyCopy.general_contact;
  const safeType = escapeHtml(inquiryType);
  const safeName = escapeHtml(name);
  const safeEmail = escapeHtml(email);
  const safeMessage = escapeHtml(message).replace(/\n/g, "<br />");

  try {
    await sendEmail(apiKey, {
      from: fromEmail,
      to: toEmail,
      reply_to: email,
      subject: `New ${inquiryType} message from ${name}`,
      text: `Type: ${inquiryType}\nName: ${name}\nEmail: ${email}\n\n${message}`,
      html: `<p><strong>Type:</strong> ${safeType}</p><p><strong>Name:</strong> ${safeName}</p><p><strong>Email:</strong> ${safeEmail}</p><p>${safeMessage}</p>`
    }, `contact-owner/${nonce}`);

    await sendEmail(apiKey, {
      from: fromEmail,
      to: email,
      subject: confirmation.subject,
      text: confirmation.text(name),
      html: confirmation.html(name)
    }, `contact-confirmation/${nonce}`);

    res.status(303).setHeader("Location", `/thank-you.html?type=${encodeURIComponent(inquiryType)}`);
    res.end();
  } catch (error) {
    console.error(error);
    res.status(500).send("The message could not be sent right now.");
  }
};
