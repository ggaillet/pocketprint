// api/checkout.js  — Vercel Serverless Function
// POST /api/checkout  →  crée une session Stripe et retourne l'URL

const stripe = require('stripe')(process.env.STRIPE_SECRET_KEY);

const SITE_URL = process.env.SITE_URL || 'https://pocketprint.be';

module.exports = async function handler(req, res) {
  // CORS
  res.setHeader('Access-Control-Allow-Origin', SITE_URL);
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');

  if (req.method === 'OPTIONS') return res.status(200).end();
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });

  try {
    const body = typeof req.body === 'string' ? JSON.parse(req.body) : req.body || {};
    const quantity = Math.min(Math.max(parseInt(body.quantity) || 1, 1), 10);
    const color = body.color || 'white';

    const session = await stripe.checkout.sessions.create({
      payment_method_types: ['card', 'bancontact'],
      locale: 'fr',
      line_items: [
        {
          price_data: {
            currency: 'eur',
            unit_amount: 5499, // €54.99
            product_data: {
              name: 'PocketPrint — Mini Imprimante Thermique Bluetooth',
              description: `Sans encre · Bluetooth · iOS & Android · Couleur : ${color}`,
            },
          },
          quantity,
        },
      ],
      mode: 'payment',
      success_url: `${SITE_URL}/merci.html?session_id={CHECKOUT_SESSION_ID}`,
      cancel_url: `${SITE_URL}/#commander`,
      billing_address_collection: 'required',
      shipping_address_collection: {
        allowed_countries: ['BE', 'NL', 'LU', 'FR', 'DE'],
      },
      metadata: { color, source: 'pocketprint_web' },
      expires_at: Math.floor(Date.now() / 1000) + 1800,
    });

    return res.status(200).json({ url: session.url });

  } catch (err) {
    console.error('[checkout]', err.message);
    return res.status(500).json({ error: 'Erreur création paiement.' });
  }
};
