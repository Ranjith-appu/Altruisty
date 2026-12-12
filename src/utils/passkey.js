const crypto = require('crypto');

// Excludes visually ambiguous characters (0/O, 1/I/L) since a human has to
// read this off a screen and type it in correctly.
const PASSKEY_CHARS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';

function generatePasskey(length = 10) {
  const bytes = crypto.randomBytes(length);
  let out = '';
  for (let i = 0; i < length; i++) {
    out += PASSKEY_CHARS[bytes[i] % PASSKEY_CHARS.length];
  }
  // Format as XXXXX-XXXXX for readability when someone has to type it.
  return out.slice(0, 5) + '-' + out.slice(5);
}

module.exports = { generatePasskey };
