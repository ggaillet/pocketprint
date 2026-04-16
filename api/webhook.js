// api/webhook.js  — Vercel Serverless Function
// POST /api/webhook  ←  Stripe webhook (paiement confirmé)
// → Passe la commande CJDropshipping
// → Envoie l'email de confirmation via Brevo

const stripe = require('stripe')(process.env.STRIPE_SECRET_KEY);
const https = require('https');
const { buffer } = require('micro');

// Désactive le body parsing auto de Vercel — Stripe a besoin du raw body
export const config = { api: { bodyParser: false } };

// ── HTTP helper ──────────────────────────────────────────────────────────────
function post(hostname, path, data, extraHeaders = {}) {
  return new Promise((resolve, reject) => {
    const body = JSON.stringify(data);
    const req = https.request(
      { hostname, path, method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body), ...extraHeaders } },
      (res) => {
        let raw = '';
        res.on('data', c => raw += c);
        res.on('end', () => {
          try { resolve({ status: res.statusCode, data: JSON.parse(raw) }); }
          catch { resolve({ status: res.statusCode, data: raw }); }
        });
      }
    );
    req.on('error', reject);
    req.write(body);
    req.end();
  });
}

// ── CJDropshipping ───────────────────────────────────────────────────────────
async function getCJToken() {
  const r = await post('developers.cjdropshipping.com', '/api/authentication/getAccessToken', {
    email: process.env.CJ_EMAIL,
    password: process.env.CJ_PASSWORD,
  });
  if (r.data?.data?.accessToken) return r.data.data.accessToken;
  throw new Error('CJ auth failed: ' + JSON.stringify(r.data));
}

async function createCJOrder(session, items) {
  const token = await getCJToken();
  const addr = session.shipping_details?.address || {};
  const cust = session.customer_details || {};

  const r = await post(
    'developers.cjdropshipping.com',
    '/api/shopping/order/createOrder',
    {
      orderNumber: 'PP-' + session.id.slice(-8).toUpperCase(),
      shippingName: cust.name || '',
      shippingPhone: cust.phone || '0000000000',
      shippingEmail: cust.email || '',
      shippingCountry: addr.country || 'BE',
      shippingAddress: addr.line1 || '',
      shippingAddress2: addr.line2 || '',
      shippingCity: addr.city || '',
      shippingZip: addr.postal_code || '',
      shippingProvince: addr.state || '',
      products: [{
        vid: process.env.CJ_VARIANT_ID,
        pid: process.env.CJ_PRODUCT_ID,
        quantity: items?.[0]?.quantity || 1,
        shippingName: 'CJPacket Sensitive Line',
      }],
      orderRemark: `Color:${session.metadata?.color || 'white'}`,
    },
    { 'CJ-Access-Token': token }
  );

  if (r.data?.code === 200) {
    console.log('✅ CJ order:', r.data.data?.cjOrderId);
    return r.data.data;
  }
  throw new Error('CJ order failed: ' + JSON.stringify(r.data));
}

// ── Email confirmation (Brevo) ────────────────────────────────────────────────
async function sendEmail(session) {
  const cust = session.customer_details || {};
  const addr = session.shipping_details?.address || {};
  const amount = (session.amount_total / 100).toFixed(2);
  const ref = 'PP-' + session.id.slice(-8).toUpperCase();
  const firstName = cust.name?.split(' ')[0] || 'toi';

  await post('api.brevo.com', '/v3/smtp/email', {
    sender: { name: 'PocketPrint', email: process.env.FROM_EMAIL || 'contact@pocketprint.be' },
    to: [{ email: cust.email, name: cust.name }],
    subject: '🖨️ Ta commande PocketPrint est confirmée !',
    htmlContent: `
<!DOCTYPE html><html><body style="font-family:Arial,sans-serif;background:#F7F4EE;margin:0;padding:20px">
<div style="max-width:560px;margin:0 auto;background:#fff;border-radius:16px;overflow:hidden">
  <div style="background:#2A6049;padding:32px 40px;text-align:center">
    <h1 style="color:#fff;font-size:24px;margin:0">Commande confirmée ✓</h1>
    <p style="color:rgba(255,255,255,.7);margin:8px 0 0;font-size:14px">Réf. ${ref}</p>
  </div>
  <div style="padding:32px 40px">
    <p style="color:#4A4840;font-size:16px;margin:0 0 16px">Salut ${firstName} 👋</p>
    <p style="color:#4A4840;font-size:15px;line-height:1.6;margin:0 0 24px">
      Ton <strong>PocketPrint</strong> est en préparation et sera expédié dans 24–48h.
      Tu recevras un email avec le numéro de suivi dès l'expédition.
    </p>
    <div style="background:#F7F4EE;border-radius:12px;padding:20px;margin-bottom:24px">
      <p style="margin:0 0 8px;font-size:13px;color:#8A8880;text-transform:uppercase;letter-spacing:1px">Ta commande</p>
      <p style="margin:0;font-size:15px;color:#1C1B18;font-weight:600">Mini Imprimante Thermique Bluetooth</p>
      <p style="margin:4px 0 0;font-size:13px;color:#4A4840">Couleur : ${session.metadata?.color || 'blanc'}</p>
    </div>
    <div style="display:flex;justify-content:space-between;border-top:1px solid #EDEAE2;padding-top:16px;margin-bottom:24px">
      <div>
        <p style="margin:0;font-size:13px;color:#8A8880">Livraison</p>
        <p style="margin:4px 0 0;font-size:14px;color:#1C1B18">${addr.line1 || ''}, ${addr.city || ''} ${addr.postal_code || ''}</p>
      </div>
      <div style="text-align:right">
        <p style="margin:0;font-size:13px;color:#8A8880">Total</p>
        <p style="margin:4px 0 0;font-size:18px;color:#1C1B18;font-weight:600">€${amount}</p>
      </div>
    </div>
    <div style="background:#EAF3EE;border-radius:10px;padding:16px;text-align:center;margin-bottom:24px">
      <p style="margin:0;font-size:14px;color:#2A6049">⏱️ <strong>Livraison estimée : 2–5 jours en Belgique</strong></p>
    </div>
    <p style="color:#8A8880;font-size:13px;line-height:1.6;margin:0">
      Des questions ? <a href="mailto:contact@pocketprint.be" style="color:#2A6049">contact@pocketprint.be</a>
    </p>
  </div>
  <div style="background:#F7F4EE;padding:20px;text-align:center">
    <p style="margin:0;font-size:12px;color:#8A8880">© 2026 PocketPrint · Belgique</p>
  </div>
</div>
</body></html>`,
  }, { 'api-key': process.env.BREVO_API_KEY });

  console.log('✅ Email envoyé à', cust.email);
}

// ── Handler principal ─────────────────────────────────────────────────────────
module.exports = async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).end('Method not allowed');

  // Lire le raw body pour vérifier la signature Stripe
  let rawBody;
  try {
    rawBody = await buffer(req);
  } catch (e) {
    return res.status(400).send('Cannot read body');
  }

  const sig = req.headers['stripe-signature'];
  let event;
  try {
    event = stripe.webhooks.constructEvent(rawBody, sig, process.env.STRIPE_WEBHOOK_SECRET);
  } catch (err) {
    console.error('⚠️ Webhook sig error:', err.message);
    return res.status(400).send('Webhook Error: ' + err.message);
  }

  if (event.type !== 'checkout.session.completed') {
    return res.status(200).json({ received: true, skipped: true });
  }

  const session = event.data.object;
  if (session.payment_status !== 'paid') {
    return res.status(200).json({ received: true, unpaid: true });
  }

  console.log(`💳 Paiement reçu — ${session.id} — €${session.amount_total / 100}`);

  // Récupère les items
  const lineItems = await stripe.checkout.sessions.listLineItems(session.id);
  const items = lineItems.data;

  // CJ order + email en parallèle
  const [cjResult, emailResult] = await Promise.allSettled([
    createCJOrder(session, items),
    sendEmail(session),
  ]);

  if (cjResult.status === 'rejected') console.error('❌ CJ:', cjResult.reason?.message);
  if (emailResult.status === 'rejected') console.error('❌ Email:', emailResult.reason?.message);

  return res.status(200).json({
    received: true,
    cj: cjResult.status,
    email: emailResult.status,
  });
};
