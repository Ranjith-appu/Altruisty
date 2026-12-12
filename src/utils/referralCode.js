const crypto = require('crypto');

// Same "no ambiguous characters" reasoning as the passkey generator —
// someone has to read this off a screen (or a WhatsApp message) and type
// it in correctly.
const REFERRAL_CHARS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';

function generateReferralCode(length = 6) {
  const bytes = crypto.randomBytes(length);
  let out = 'REF-';
  for (let i = 0; i < length; i++) {
    out += REFERRAL_CHARS[bytes[i] % REFERRAL_CHARS.length];
  }
  return out;
}

module.exports = { generateReferralCode };
