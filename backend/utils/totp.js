/**
 * Zero-dependency RFC 6238 TOTP (Time-Based One-Time Password) helper.
 * Works free & offline with Google Authenticator, Authy, Microsoft Authenticator,
 * Bitwarden, and Apple Passwords — no SMS carrier fees required.
 */

const crypto = require('crypto');

const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

function base32Encode(buffer) {
    let bits = 0;
    let value = 0;
    let output = '';
    for (let i = 0; i < buffer.length; i += 1) {
        value = (value << 8) | buffer[i];
        bits += 8;
        while (bits >= 5) {
            output += BASE32_ALPHABET[(value >>> (bits - 5)) & 31];
            bits -= 5;
        }
    }
    if (bits > 0) {
        output += BASE32_ALPHABET[(value << (5 - bits)) & 31];
    }
    return output;
}

function base32Decode(str) {
    const clean = String(str || '')
        .toUpperCase()
        .replace(/=+$/g, '')
        .replace(/[^A-Z2-7]/g, '');
    let bits = 0;
    let value = 0;
    const bytes = [];
    for (let i = 0; i < clean.length; i += 1) {
        const idx = BASE32_ALPHABET.indexOf(clean[i]);
        if (idx === -1) continue;
        value = (value << 5) | idx;
        bits += 5;
        if (bits >= 8) {
            bytes.push((value >>> (bits - 8)) & 255);
            bits -= 8;
        }
    }
    return Buffer.from(bytes);
}

function generateTotpSecret(byteLength = 20) {
    return base32Encode(crypto.randomBytes(byteLength));
}

function generateHotp(secret, counter) {
    const key = base32Decode(secret);
    const buf = Buffer.alloc(8);
    let temp = BigInt(counter);
    for (let i = 7; i >= 0; i -= 1) {
        buf[i] = Number(temp & 0xffn);
        temp >>= 8n;
    }
    const hmac = crypto.createHmac('sha1', key).update(buf).digest();
    const offset = hmac[hmac.length - 1] & 0x0f;
    const binary =
        ((hmac[offset] & 0x7f) << 24) |
        ((hmac[offset + 1] & 0xff) << 16) |
        ((hmac[offset + 2] & 0xff) << 8) |
        (hmac[offset + 3] & 0xff);
    return String(binary % 1000000).padStart(6, '0');
}

function generateCurrentTotp(secret, nowMs = Date.now(), stepSeconds = 30) {
    const counter = Math.floor(nowMs / 1000 / stepSeconds);
    return generateHotp(secret, counter);
}

function verifyTotpToken(secret, code, { window = 1, nowMs = Date.now(), stepSeconds = 30 } = {}) {
    const cleanCode = String(code || '').trim();
    if (!secret || !/^\d{6}$/.test(cleanCode)) return false;

    const currentCounter = Math.floor(nowMs / 1000 / stepSeconds);
    const givenBuf = Buffer.from(cleanCode, 'utf8');

    for (let offset = -window; offset <= window; offset += 1) {
        const expected = generateHotp(secret, currentCounter + offset);
        const expectedBuf = Buffer.from(expected, 'utf8');
        if (expectedBuf.length === givenBuf.length && crypto.timingSafeEqual(expectedBuf, givenBuf)) {
            return true;
        }
    }
    return false;
}

function buildOtpAuthUrl({ secret, email, issuer = 'HappyMoments' }) {
    const label = encodeURIComponent(`${issuer}:${email}`);
    const iss = encodeURIComponent(issuer);
    return `otpauth://totp/${label}?secret=${secret}&issuer=${iss}&algorithm=SHA1&digits=6&period=30`;
}

module.exports = {
    generateTotpSecret,
    generateCurrentTotp,
    verifyTotpToken,
    buildOtpAuthUrl
};
