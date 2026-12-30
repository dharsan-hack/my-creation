/**
 * Happy Moments & Events — Automated API Smoke Tests
 * Uses Node.js built-in test runner (node:test + node:assert/strict).
 * Runs in in-memory dev mode (no external MongoDB required for smoke tests).
 *
 * Run with: npm test
 */

const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');

// Configure isolated test environment before importing app
process.env.NODE_ENV = 'development';
process.env.MONGO_URI = '';
process.env.ADMIN_NAME = 'Seeded Admin';
process.env.ADMIN_EMAIL = 'admin@test.local';
process.env.ADMIN_PASSWORD = 'AdminSeededPassword#1';
process.env.JWT_SECRET = 'smoke_test_secret_key_that_is_long_enough_12345';

const app = require('../server');
const { generateCurrentTotp } = require('../utils/totp');

let server;
let baseUrl;

function extractCookie(res) {
    const raw = res.headers.getSetCookie ? res.headers.getSetCookie() : [];
    const hit = raw.find((c) => c.startsWith('event_vault_token='));
    return hit ? hit.split(';')[0] : '';
}

async function req(path, { method = 'GET', body, cookie } = {}) {
    const headers = {};
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    if (cookie) headers.Cookie = cookie;

    const res = await fetch(`${baseUrl}${path}`, {
        method,
        headers,
        body: body !== undefined ? JSON.stringify(body) : undefined
    });
    const text = await res.text();
    let json = null;
    try {
        json = JSON.parse(text);
    } catch (err) {
        json = { raw: text };
    }
    return { status: res.status, json, cookie: extractCookie(res), headers: res.headers };
}

describe('Happy Moments & Events API Smoke Tests', () => {
    let userACookie = '';
    let userBCookie = '';
    let adminCookie = '';
    let userAId = '';
    let userBId = '';
    let userAEventId = '';
    let userAOtpCode = '';

    before(async () => {
        await new Promise((resolve) => {
            server = app.listen(0, '127.0.0.1', () => {
                const { port } = server.address();
                baseUrl = `http://127.0.0.1:${port}`;
                resolve();
            });
        });
    });

    after(async () => {
        if (server) {
            await new Promise((resolve) => server.close(resolve));
        }
    });

    it('GET /health returns ok with uptime and error count', async () => {
        const res = await req('/health');
        assert.equal(res.status, 200);
        assert.equal(res.json.status, 'ok');
        assert.equal(typeof res.json.uptimeSeconds, 'number');
        assert.equal(typeof res.json.errorCount24h, 'number');
    });

    it('Protected /api/events rejects unauthenticated requests', async () => {
        const res = await req('/api/events');
        assert.equal(res.status, 401);
    });

    it('Rejects signup without accepting Terms & Privacy Policy', async () => {
        const res = await req('/api/auth/register', {
            method: 'POST',
            body: { name: 'No Terms', email: 'noterms@test.local', password: 'password123' }
        });
        assert.equal(res.status, 400);
    });

    it('Registers User A with HttpOnly cookie, acceptedTermsAt & 6-digit email OTP', async () => {
        const res = await req('/api/auth/register', {
            method: 'POST',
            body: { name: 'Alice User', email: 'alice@test.local', password: 'password123', role: 'admin', acceptedTerms: true }
        });
        assert.equal(res.status, 201);
        assert.equal(res.json.user.role, 'user', 'Regular signup must never self-promote to admin');
        assert.equal(res.json.user.emailVerified, false);
        assert.ok(res.json.user.acceptedTermsAt, 'Must record acceptedTermsAt timestamp');
        assert.ok(res.cookie.startsWith('event_vault_token='), 'Must issue HttpOnly cookie');
        assert.match(String(res.json.devOtpCode || ''), /^\d{6}$/, 'Dev 6-digit OTP should be returned without SMTP');
        userACookie = res.cookie;
        userAId = res.json.user.id;
        userAOtpCode = res.json.devOtpCode;
    });

    it('Verifies User A email with 6-digit OTP code', async () => {
        const bad = await req('/api/auth/verify-email', {
            method: 'POST',
            cookie: userACookie,
            body: { code: '000000' === userAOtpCode ? '111111' : '000000' }
        });
        assert.equal(bad.status, 400);

        const res = await req('/api/auth/verify-email', {
            method: 'POST',
            cookie: userACookie,
            body: { code: userAOtpCode }
        });
        assert.equal(res.status, 200);
        assert.equal(res.json.user.emailVerified, true);
    });

    it('GET /api/stats/public returns ONLY anonymous counts (no names/emails)', async () => {
        const res = await req('/api/stats/public');
        assert.equal(res.status, 200);
        assert.deepEqual(Object.keys(res.json.stats).sort(), ['totalEvents', 'totalMedia', 'totalUsers']);
        assert.equal(res.json.stats.totalUsers, 2, 'Includes seeded admin + Alice');
        const serialized = JSON.stringify(res.json);
        assert.ok(!serialized.includes('alice@test.local'));
        assert.ok(!serialized.includes('Alice'));
        assert.ok(!serialized.includes('admin@test.local'));
    });

    it('User A can create, read, partially update (preserving tags), and view own event', async () => {
        const created = await req('/api/events', {
            method: 'POST',
            cookie: userACookie,
            body: {
                title: 'Diwali 2026',
                category: 'Festival',
                eventDate: '2026-11-08',
                location: 'Jaipur',
                mood: 'Joyful',
                tags: ['lights', 'family'],
                description: 'Celebrated with family!'
            }
        });
        assert.equal(created.status, 201);
        userAEventId = created.json.data.id;

        const updated = await req('/api/events/' + userAEventId, {
            method: 'PUT',
            cookie: userACookie,
            body: { title: 'Diwali 2026 Updated' }
        });
        assert.equal(updated.status, 200);
        assert.equal(updated.json.data.title, 'Diwali 2026 Updated');
        assert.deepEqual(updated.json.data.tags, ['lights', 'family'], 'Partial update must preserve omitted tags');
    });

    it('Strict ownership isolation: User B cannot view, edit, delete User A event or access admin', async () => {
        const regB = await req('/api/auth/register', {
            method: 'POST',
            body: { name: 'Bob User', email: 'bob@test.local', password: 'password123', acceptedTerms: true }
        });
        assert.equal(regB.status, 201);
        userBCookie = regB.cookie;
        userBId = regB.json.user.id;

        assert.equal((await req('/api/events/' + userAEventId, { cookie: userBCookie })).status, 404);
        assert.equal((await req('/api/events/' + userAEventId, { method: 'PUT', cookie: userBCookie, body: { title: 'Hacked' } })).status, 404);
        assert.equal((await req('/api/events/' + userAEventId, { method: 'DELETE', cookie: userBCookie })).status, 404);
        assert.equal((await req('/api/admin/overview', { cookie: userBCookie })).status, 403);
        assert.equal((await req('/api/admin/logs', { cookie: userBCookie })).status, 403);
    });

    it('Forgot password + reset password flow works end-to-end', async () => {
        const forgot = await req('/api/auth/forgot-password', {
            method: 'POST',
            body: { email: 'alice@test.local' }
        });
        assert.equal(forgot.status, 200);
        assert.ok(forgot.json.devResetToken);

        const reset = await req('/api/auth/reset-password', {
            method: 'POST',
            body: { token: forgot.json.devResetToken, newPassword: 'newPassword456' }
        });
        assert.equal(reset.status, 200);

        const badLogin = await req('/api/auth/login', {
            method: 'POST',
            body: { email: 'alice@test.local', password: 'password123' }
        });
        assert.equal(badLogin.status, 401);

        const goodLogin = await req('/api/auth/login', {
            method: 'POST',
            body: { email: 'alice@test.local', password: 'newPassword456' }
        });
        assert.equal(goodLogin.status, 200);
        userACookie = goodLogin.cookie;
    });

    it('Blocks public signup with reserved ADMIN_EMAIL; seeded admin logs in & uses TOTP 2FA', async () => {
        const hijack = await req('/api/auth/register', {
            method: 'POST',
            body: { name: 'Fake Admin', email: 'admin@test.local', password: 'attackerPassword123', acceptedTerms: true }
        });
        assert.equal(hijack.status, 403, 'Public signup must NEVER hijack ADMIN_EMAIL');

        const adminLogin = await req('/api/auth/login', {
            method: 'POST',
            body: { email: 'admin@test.local', password: 'AdminSeededPassword#1' }
        });
        assert.equal(adminLogin.status, 200);
        assert.equal(adminLogin.json.user.role, 'admin');
        assert.equal(adminLogin.json.user.emailVerified, true);
        adminCookie = adminLogin.cookie;

        // Enable free offline TOTP 2FA on admin account
        const setup = await req('/api/auth/2fa/setup', { method: 'POST', cookie: adminCookie });
        assert.equal(setup.status, 200);
        assert.ok(setup.json.secret && setup.json.otpauthUrl.startsWith('otpauth://totp/'));

        const validCode = generateCurrentTotp(setup.json.secret);
        const enable = await req('/api/auth/2fa/enable', {
            method: 'POST',
            cookie: adminCookie,
            body: { code: validCode }
        });
        assert.equal(enable.status, 200);
        assert.equal(enable.json.user.totpEnabled, true);

        // Next login must require 2FA challenge (no session cookie yet!)
        const step1 = await req('/api/auth/login', {
            method: 'POST',
            body: { email: 'admin@test.local', password: 'AdminSeededPassword#1' }
        });
        assert.equal(step1.status, 200);
        assert.equal(step1.json.requires2FA, true);
        assert.equal(step1.cookie, '', 'Must NOT issue session cookie before 2FA verification');

        const bad2fa = await req('/api/auth/2fa/verify-login', {
            method: 'POST',
            body: { challengeToken: step1.json.challengeToken, code: validCode === '000000' ? '111111' : '000000' }
        });
        assert.equal(bad2fa.status, 401);

        const step2 = await req('/api/auth/2fa/verify-login', {
            method: 'POST',
            body: { challengeToken: step1.json.challengeToken, code: generateCurrentTotp(setup.json.secret) }
        });
        assert.equal(step2.status, 200);
        assert.ok(step2.cookie.startsWith('event_vault_token='));
        adminCookie = step2.cookie;

        const overview = await req('/api/admin/overview', { cookie: adminCookie });
        assert.equal(overview.status, 200);
        assert.equal(overview.json.stats.totalUsers, 3);
        assert.equal(overview.json.stats.totalEvents, 1);
        assert.equal(overview.json.stats.appStatus, 'Operational');
        assert.equal(overview.json.stats.monthlyTrend.length, 6);

        const logs = await req('/api/admin/logs', { cookie: adminCookie });
        assert.equal(logs.status, 200);
        assert.ok(Array.isArray(logs.json.logs));

        // Suspend User B -> immediately blocked
        const suspend = await req(`/api/admin/users/${userBId}/status`, {
            method: 'PATCH',
            cookie: adminCookie,
            body: { isActive: false }
        });
        assert.equal(suspend.status, 200);
        assert.equal((await req('/api/events', { cookie: userBCookie })).status, 403);

        // Reactivate User B -> allowed again
        const activate = await req(`/api/admin/users/${userBId}/status`, {
            method: 'PATCH',
            cookie: adminCookie,
            body: { isActive: true }
        });
        assert.equal(activate.status, 200);
        assert.equal((await req('/api/events', { cookie: userBCookie })).status, 200);
    });

    it('User reports an issue and admin updates its status & deletes it', async () => {
        const bad = await req('/api/issues', {
            method: 'POST',
            cookie: userBCookie,
            body: { issueName: 'X', description: 'Too short' }
        });
        assert.equal(bad.status, 400);

        const created = await req('/api/issues', {
            method: 'POST',
            cookie: userBCookie,
            body: { issueName: 'Mobile upload lag', description: 'Video preview took too long on my phone.' }
        });
        assert.equal(created.status, 201);
        const issueId = created.json.data.id;

        const mine = await req('/api/issues/my', { cookie: userBCookie });
        assert.equal(mine.status, 200);
        assert.equal(mine.json.count, 1);

        // Non-admin cannot view all admin reports
        assert.equal((await req('/api/admin/issues', { cookie: userBCookie })).status, 403);

        const adminList = await req('/api/admin/issues', { cookie: adminCookie });
        assert.equal(adminList.status, 200);
        assert.equal(adminList.json.counts.open, 1);

        const resolved = await req(`/api/admin/issues/${issueId}/status`, {
            method: 'PATCH',
            cookie: adminCookie,
            body: { status: 'resolved' }
        });
        assert.equal(resolved.status, 200);
        assert.equal(resolved.json.data.status, 'resolved');

        assert.equal((await req(`/api/admin/issues/${issueId}`, { method: 'DELETE', cookie: adminCookie })).status, 200);
    });

    it('Suggests feedback on every 3rd event posted and stores ratings for admin', async () => {
        // User B posts 3 events: promptFeedback must be false, false, true!
        const r1 = await req('/api/events', {
            method: 'POST',
            cookie: userBCookie,
            body: { title: 'Event 1', category: 'Personal', eventDate: '2026-01-01' }
        });
        assert.equal(r1.status, 201);
        assert.equal(r1.json.promptFeedback, false);

        const r2 = await req('/api/events', {
            method: 'POST',
            cookie: userBCookie,
            body: { title: 'Event 2', category: 'Personal', eventDate: '2026-01-02' }
        });
        assert.equal(r2.status, 201);
        assert.equal(r2.json.promptFeedback, false);

        const r3 = await req('/api/events', {
            method: 'POST',
            cookie: userBCookie,
            body: { title: 'Event 3', category: 'Festival', eventDate: '2026-01-03' }
        });
        assert.equal(r3.status, 201);
        assert.equal(r3.json.eventsCreatedCount, 3);
        assert.equal(r3.json.promptFeedback, true, 'Must suggest feedback on 3rd event posted');

        // Invalid rating blocked
        assert.equal((await req('/api/feedback', { method: 'POST', cookie: userBCookie, body: { rating: 6 } })).status, 400);

        const fb = await req('/api/feedback', {
            method: 'POST',
            cookie: userBCookie,
            body: {
                rating: 5,
                suggestions: 'Love the timeline!',
                improvements: 'Add dark/light toggle',
                requestedFeatures: 'Shared family albums'
            }
        });
        assert.equal(fb.status, 201);
        const fbId = fb.json.data.id;

        assert.equal((await req('/api/admin/feedback', { cookie: userBCookie })).status, 403);

        const adminFb = await req('/api/admin/feedback', { cookie: adminCookie });
        assert.equal(adminFb.status, 200);
        assert.equal(adminFb.json.count, 1);
        assert.equal(adminFb.json.avgRating, 5);
        assert.equal(adminFb.json.data[0].requestedFeatures, 'Shared family albums');

        assert.equal((await req(`/api/admin/feedback/${fbId}`, { method: 'DELETE', cookie: adminCookie })).status, 200);
    });

    it('User A can export own data JSON and self-delete account', async () => {
        const exported = await req('/api/auth/export', { cookie: userACookie });
        assert.equal(exported.status, 200);
        assert.equal(exported.json.account.email, 'alice@test.local');
        assert.equal(exported.json.eventsCount, 1);
        assert.equal(exported.json.account.passwordHash, undefined, 'Export must never include passwordHash');

        const wrongPw = await req('/api/auth/account', {
            method: 'DELETE',
            cookie: userACookie,
            body: { password: 'wrongPassword' }
        });
        assert.equal(wrongPw.status, 401);

        const deleted = await req('/api/auth/account', {
            method: 'DELETE',
            cookie: userACookie,
            body: { password: 'newPassword456' }
        });
        assert.equal(deleted.status, 200);
        assert.equal((await req('/api/auth/me', { cookie: userACookie })).status, 401);

        // Confirm Alice's userId is gone
        const users = await req('/api/admin/users', { cookie: adminCookie });
        assert.ok(!users.json.data.some((u) => u.id === userAId));
    });
});
