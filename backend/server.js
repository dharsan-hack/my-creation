const express = require('express');
const mongoose = require('mongoose');
const multer = require('multer');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const cors = require('cors');
const cookieParser = require('cookie-parser');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
require('dotenv').config({ path: path.join(__dirname, '.env') });

const User = require('./models/User');
const Event = require('./models/Event');
const IssueReport = require('./models/IssueReport');
const Feedback = require('./models/Feedback');
const { COOKIE_NAME, createAuthMiddleware, requireTermsAccepted, requireAdmin, getCookieOptions } = require('./middleware/auth');
const {
    registerSchema,
    loginSchema,
    forgotPasswordSchema,
    resetPasswordSchema,
    verifyEmailSchema,
    totpCodeSchema,
    totpLoginVerifySchema,
    deleteAccountSchema,
    acceptTermsSchema,
    eventCreateSchema,
    eventUpdateSchema,
    r2PresignSchema,
    adminUpdateRoleSchema,
    adminUpdateStatusSchema,
    issueReportSchema,
    adminUpdateIssueStatusSchema,
    feedbackSchema,
    formatZodError,
    escapeRegex
} = require('./utils/validation');
const {
    ALLOWED_MIME_TYPES,
    determineMediaType,
    sanitizeFilename,
    getCloudinaryConfig,
    getR2Config,
    createR2PresignedUpload,
    deleteCloudinaryAsset
} = require('./utils/media');
const {
    sendPasswordResetEmail,
    sendVerificationEmail,
    sendIssueReportEmail,
    sendFeedbackEmail
} = require('./utils/email');
const { generateTotpSecret, verifyTotpToken, buildOtpAuthUrl } = require('./utils/totp');
const logger = require('./utils/logger');

const app = express();
const PORT = process.env.PORT || 5000;
const isProduction = process.env.NODE_ENV === 'production';
const isServerless = Boolean(process.env.VERCEL || process.env.AWS_LAMBDA_FUNCTION_NAME);

// Trust reverse proxy headers (Render / Vercel) so Secure cookies & IP rate limiting work accurately.
app.set('trust proxy', 1);
app.disable('x-powered-by');

// --- 1. Security Secret Management ---
const rawJwtSecret = (process.env.JWT_SECRET || '').trim();
if (isProduction && (!rawJwtSecret || rawJwtSecret.length < 16)) {
    console.error('❌ CRITICAL: JWT_SECRET must be set to a strong value (16+ chars) in production.');
}
// In development only, generate an ephemeral random secret if none is provided.
const DEV_EPHEMERAL_SECRET = rawJwtSecret || crypto.randomBytes(32).toString('hex');
if (!rawJwtSecret && !isProduction) {
    console.warn('⚠️ JWT_SECRET not set. Using a temporary in-memory dev secret (sessions reset on restart).');
}

function getJwtSecret() {
    if (isProduction) {
        return rawJwtSecret && rawJwtSecret.length >= 16 ? rawJwtSecret : null;
    }
    return DEV_EPHEMERAL_SECRET;
}

const configuredAdminEmails = (process.env.ADMIN_EMAIL || '')
    .split(',')
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);

function isConfiguredAdminEmail(email) {
    return Boolean(email) && configuredAdminEmails.includes(String(email).trim().toLowerCase());
}

const CURRENT_TERMS_VERSION = '2026-12-28';

async function loadUserById(userId) {
    if (isMongoConnected) {
        if (!mongoose.Types.ObjectId.isValid(userId)) return null;
        return User.findById(userId).select('name email role isActive emailVerified totpEnabled acceptedTermsAt acceptedTermsVersion eventsCreatedCount avatar createdAt');
    }
    return inMemoryUsers.find((u) => u.id === userId) || null;
}

const authMiddleware = createAuthMiddleware(getJwtSecret, loadUserById);

// --- 2. Paths & Optional Local Uploads Directory ---
const uploadsDir = path.join(__dirname, 'uploads');
const frontendDir = path.join(__dirname, '../frontend');
let localUploadsEnabled = !isServerless;

if (localUploadsEnabled) {
    try {
        if (!fs.existsSync(uploadsDir)) {
            fs.mkdirSync(uploadsDir, { recursive: true });
        }
    } catch (err) {
        localUploadsEnabled = false;
        console.warn('⚠️ Local uploads directory unavailable. Using cloud-only uploads.');
    }
}

// --- 3. Security Headers, CORS & Parsers ---
const configuredFrontendUrls = (process.env.FRONTEND_URL || '')
    .split(',')
    .map((u) => u.trim().replace(/\/$/, ''))
    .filter(Boolean);

const isCrossOriginFrontend = configuredFrontendUrls.some((url) => {
    return /^https:\/\//i.test(url) && !url.includes('localhost') && !url.includes('127.0.0.1');
});

app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'geolocation=(), microphone=(), camera=(self)');
    if (isProduction) {
        res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    }
    next();
});

app.use(
    cors({
        origin(origin, callback) {
            // Allow same-origin / server-to-server / curl requests without Origin header
            if (!origin) return callback(null, true);
            const normalized = origin.replace(/\/$/, '');
            if (configuredFrontendUrls.includes(normalized)) {
                return callback(null, true);
            }
            if (!isProduction && /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(normalized)) {
                return callback(null, true);
            }
            return callback(new Error('Origin not allowed by CORS policy.'));
        },
        credentials: true
    })
);

app.use(cookieParser());
app.use(express.json({ limit: '1mb' }));
app.use(express.urlencoded({ extended: true, limit: '1mb' }));

// Static assets (local dev serves frontend directly; production hosts frontend on Vercel)
if (!isProduction) {
    app.use(express.static(frontendDir));
}
if (localUploadsEnabled) {
    app.use('/uploads', express.static(uploadsDir));
}

// --- 4. Lightweight In-Memory Rate Limiter for Auth Routes (Bounded to avoid memory leaks) ---
const authRateBuckets = new Map();
const MAX_RATE_BUCKETS = 2000;
function pruneRateBuckets(now) {
    for (const [k, v] of authRateBuckets.entries()) {
        if (now > v.resetAt) authRateBuckets.delete(k);
    }
    if (authRateBuckets.size > MAX_RATE_BUCKETS) {
        const overflow = authRateBuckets.size - MAX_RATE_BUCKETS;
        let removed = 0;
        for (const k of authRateBuckets.keys()) {
            authRateBuckets.delete(k);
            removed += 1;
            if (removed >= overflow) break;
        }
    }
}
function authRateLimit(maxRequests = 30, windowMs = 15 * 60 * 1000) {
    return (req, res, next) => {
        const key = `${req.ip || 'unknown'}:${req.path}`;
        const now = Date.now();
        if (authRateBuckets.size > 500) pruneRateBuckets(now);
        const entry = authRateBuckets.get(key);
        if (!entry || now > entry.resetAt) {
            authRateBuckets.set(key, { count: 1, resetAt: now + windowMs });
            return next();
        }
        entry.count += 1;
        if (entry.count > maxRequests) {
            return res.status(429).json({
                success: false,
                message: 'Too many requests. Please wait a few minutes and try again.'
            });
        }
        return next();
    };
}

// --- 5. MongoDB Atlas Connection (Serverless-Safe) & Dev In-Memory Fallback ---
let isMongoConnected = false;
let mongoConnectPromise = null;
const inMemoryUsers = [];
const inMemoryEvents = [];
const inMemoryIssues = [];
const inMemoryFeedback = [];

const MONGO_URI = (process.env.MONGO_URI || '').trim();

async function connectMongo() {
    if (!MONGO_URI) {
        if (isProduction) {
            console.error('❌ MONGO_URI is not configured in production.');
        } else {
            console.warn('⚠️ MONGO_URI is not configured. Using private in-memory dev storage.');
        }
        return false;
    }

    if (mongoose.connection.readyState === 1) {
        isMongoConnected = true;
        return true;
    }

    if (!mongoConnectPromise) {
        mongoConnectPromise = mongoose
            .connect(MONGO_URI, {
                serverSelectionTimeoutMS: 5000
            })
            .then(() => {
                isMongoConnected = true;
                console.log('✅ Connected to MongoDB Atlas successfully.');
                return true;
            })
            .catch((err) => {
                isMongoConnected = false;
                mongoConnectPromise = null;
                console.warn('⚠️ MongoDB connection failed:', err.message);
                return false;
            });
    }

    return mongoConnectPromise;
}

// Start connection eagerly on startup and seed configured admin (never via public signup)
const adminReadyPromise = connectMongo()
    .then(() => ensureSeededAdmin())
    .catch((e) => logger.warn('Admin seed failed', { error: e.message }));

// Ensure DB connection attempt completes cleanly before API routes (important on serverless cold starts)
app.use('/api', async (req, res, next) => {
    if (MONGO_URI && mongoose.connection.readyState !== 1) {
        await connectMongo();
    }
    if (isProduction && !isMongoConnected) {
        return res.status(503).json({
            success: false,
            message: 'Database temporarily unavailable. Please try again shortly.'
        });
    }
    return next();
});

// --- 6. Multer Configuration (Local Fallback Only) ---
const storage = localUploadsEnabled
    ? multer.diskStorage({
          destination: (req, file, cb) => cb(null, uploadsDir),
          filename: (req, file, cb) => {
              const unique = `${Date.now()}-${crypto.randomBytes(6).toString('hex')}`;
              cb(null, `${unique}-${sanitizeFilename(file.originalname)}`);
          }
      })
    : multer.memoryStorage();

const upload = multer({
    storage,
    fileFilter: (req, file, cb) => {
        if (ALLOWED_MIME_TYPES.includes(file.mimetype)) {
            cb(null, true);
        } else {
            cb(new Error('Invalid file format. Only images, videos, audio, and PDFs are allowed.'), false);
        }
    },
    limits: {
        fileSize: 50 * 1024 * 1024, // 50MB per file in local/Node mode
        files: 10
    }
});

// --- 7. Auth Helpers ---
function issueAuthCookie(res, user) {
    const secret = getJwtSecret();
    if (!secret) {
        throw new Error('Server JWT_SECRET is not configured.');
    }
    const token = jwt.sign(
        {
            id: String(user._id || user.id),
            name: user.name,
            email: user.email,
            role: user.role === 'admin' ? 'admin' : 'user'
        },
        secret,
        { expiresIn: '7d' }
    );
    res.cookie(COOKIE_NAME, token, getCookieOptions({ isProduction, isCrossOrigin: isCrossOriginFrontend }));
}

function serializeUser(user) {
    return {
        id: String(user._id || user.id),
        name: user.name,
        email: user.email,
        role: user.role === 'admin' ? 'admin' : 'user',
        isActive: user.isActive !== false,
        emailVerified: Boolean(user.emailVerified),
        totpEnabled: Boolean(user.totpEnabled),
        acceptedTermsAt: user.acceptedTermsAt || null,
        acceptedTermsVersion: user.acceptedTermsVersion || '',
        eventsCreatedCount: Number(user.eventsCreatedCount || 0),
        avatar: user.avatar || '',
        createdAt: user.createdAt
    };
}

function generateSixDigitOtp() {
    return String(crypto.randomInt(100000, 1000000));
}

async function ensureSeededAdmin() {
    const primaryAdminEmail = configuredAdminEmails[0] || '';
    const adminPassword = (process.env.ADMIN_PASSWORD || '').trim();
    const adminName = (process.env.ADMIN_NAME || 'Administrator').trim();
    if (!primaryAdminEmail || !adminPassword) return;
    if (adminPassword.length < 8) {
        logger.warn('ADMIN_PASSWORD is shorter than 8 characters; skipping admin auto-seed.');
        return;
    }

    const passwordHash = await bcrypt.hash(adminPassword, 12);
    if (isMongoConnected) {
        const existing = await User.findOne({ email: primaryAdminEmail });
        if (!existing) {
            await User.create({
                name: adminName,
                email: primaryAdminEmail,
                passwordHash,
                role: 'admin',
                isActive: true,
                emailVerified: true,
                acceptedTermsAt: new Date(),
                acceptedTermsVersion: CURRENT_TERMS_VERSION
            });
            logger.info('Seeded primary admin account in MongoDB', { email: primaryAdminEmail });
        } else if (existing.role !== 'admin') {
            existing.role = 'admin';
            existing.emailVerified = true;
            await existing.save();
        }
        return;
    }

    const existingMem = inMemoryUsers.find((u) => u.email === primaryAdminEmail);
    if (!existingMem) {
        const id = `usr_admin_${crypto.randomBytes(6).toString('hex')}`;
        inMemoryUsers.push({
            id,
            _id: id,
            name: adminName,
            email: primaryAdminEmail,
            passwordHash,
            role: 'admin',
            isActive: true,
            emailVerified: true,
            totpEnabled: false,
            totpSecret: null,
            totpTempSecret: null,
            acceptedTermsAt: new Date(),
            acceptedTermsVersion: CURRENT_TERMS_VERSION,
            eventsCreatedCount: 0,
            avatar: '',
            createdAt: new Date()
        });
        logger.info('Seeded primary admin account (in-memory dev mode)', { email: primaryAdminEmail });
    }
}

function serializeEvent(ev, ownerInfo = null) {
    const obj = typeof ev.toObject === 'function' ? ev.toObject() : ev;
    const populatedUser = obj.userId && typeof obj.userId === 'object' && obj.userId._id ? obj.userId : null;
    const owner = ownerInfo || (populatedUser ? { name: populatedUser.name, email: populatedUser.email } : null);
    const result = {
        id: String(obj._id || obj.id),
        _id: String(obj._id || obj.id),
        userId: String(populatedUser ? populatedUser._id : obj.userId),
        title: obj.title,
        category: obj.category || 'Festival',
        eventDate: obj.eventDate,
        location: obj.location || '',
        mood: obj.mood || '',
        tags: Array.isArray(obj.tags) ? obj.tags : [],
        description: obj.description || '',
        media: Array.isArray(obj.media) ? obj.media : [],
        createdAt: obj.createdAt,
        updatedAt: obj.updatedAt || obj.createdAt
    };
    if (owner) {
        result.ownerName = owner.name || 'Unknown';
        result.ownerEmail = owner.email || '';
    }
    return result;
}

function hashResetToken(rawToken) {
    return crypto.createHash('sha256').update(String(rawToken)).digest('hex');
}

function removeLocalFileIfSafe(mediaItem) {
    if (!localUploadsEnabled || !mediaItem) return;
    if (mediaItem.provider !== 'local' && !String(mediaItem.url || '').startsWith('/uploads/')) return;
    const filename = path.basename(mediaItem.publicId || mediaItem.url || '');
    if (!filename) return;
    const resolvedDir = path.resolve(uploadsDir);
    const fullPath = path.resolve(resolvedDir, filename);
    if (fullPath.startsWith(resolvedDir + path.sep) && fs.existsSync(fullPath)) {
        try {
            fs.unlinkSync(fullPath);
        } catch (err) {
            logger.warn('Could not delete local file', { error: err.message });
        }
    }
}

async function cleanupRemovedMedia(items) {
    if (!Array.isArray(items) || items.length === 0) return;
    for (const item of items) {
        if (item.provider === 'local' || String(item.url || '').startsWith('/uploads/')) {
            removeLocalFileIfSafe(item);
        } else if (item.provider === 'cloudinary' && item.publicId) {
            try {
                await deleteCloudinaryAsset(item.publicId, item.mediaType);
            } catch (err) {
                console.warn('Could not delete Cloudinary asset:', err.message);
            }
        }
    }
}

// --- 8. Health & Public Upload Capability Info ---
app.get('/health', (req, res) => {
    const mem = process.memoryUsage();
    res.json({
        status: isProduction && !isMongoConnected ? 'degraded' : 'ok',
        database: isMongoConnected ? 'mongodb' : 'in-memory',
        uptimeSeconds: Math.floor(process.uptime()),
        memoryUsageMB: Math.round((mem.rss / 1024 / 1024) * 10) / 10,
        errorCount24h: logger.getErrorCountSince(),
        timestamp: new Date().toISOString()
    });
});

app.get('/api/config', (req, res) => {
    const cloudinary = getCloudinaryConfig();
    const r2 = getR2Config();
    res.json({
        success: true,
        categories: Event.EVENT_CATEGORIES,
        mediaProviders: {
            cloudinary,
            r2: { enabled: r2.enabled },
            local: { enabled: localUploadsEnabled && !isServerless }
        }
    });
});

// Public anonymous counts ONLY — never returns names, emails, or private event details.
app.get('/api/stats/public', async (req, res) => {
    try {
        if (isMongoConnected) {
            const [totalUsers, totalEvents, mediaAgg] = await Promise.all([
                User.countDocuments(),
                Event.countDocuments(),
                Event.aggregate([
                    { $project: { mediaCount: { $size: { $ifNull: ['$media', []] } } } },
                    { $group: { _id: null, totalMedia: { $sum: '$mediaCount' } } }
                ])
            ]);
            const totalMedia = mediaAgg[0] ? mediaAgg[0].totalMedia : 0;
            return res.json({
                success: true,
                stats: { totalUsers, totalEvents, totalMedia }
            });
        }

        const totalUsers = inMemoryUsers.length;
        const totalEvents = inMemoryEvents.length;
        const totalMedia = inMemoryEvents.reduce(
            (sum, ev) => sum + (Array.isArray(ev.media) ? ev.media.length : 0),
            0
        );
        return res.json({
            success: true,
            stats: { totalUsers, totalEvents, totalMedia }
        });
    } catch (err) {
        console.error('Public stats error:', err.message);
        return res.status(500).json({ success: false, message: 'Unable to load public stats.' });
    }
});

// --- 9. Authentication Routes (HttpOnly Cookie + bcrypt + Password Reset) ---
app.post('/api/auth/register', authRateLimit(20), async (req, res) => {
    try {
        const parsed = registerSchema.safeParse(req.body);
        if (!parsed.success) {
            return res.status(400).json({ success: false, message: formatZodError(parsed.error) });
        }

        const { name, email, password } = parsed.data;

        // Strictly prevent public signups from claiming a reserved ADMIN_EMAIL (stops hijack race conditions!)
        if (isConfiguredAdminEmail(email)) {
            return res.status(403).json({
                success: false,
                message: 'This email is reserved for an administrator account. Please sign in using Login instead.'
            });
        }

        const passwordHash = await bcrypt.hash(password, 12);
        const role = 'user';
        const rawVerifyToken = crypto.randomBytes(32).toString('hex');
        const verificationTokenHash = hashResetToken(rawVerifyToken);
        const verificationExpires = new Date(Date.now() + 24 * 60 * 60 * 1000); // 24 hours
        const rawOtpCode = generateSixDigitOtp();
        const emailOtpHash = hashResetToken(rawOtpCode);
        const emailOtpExpires = new Date(Date.now() + 15 * 60 * 1000); // 15 minutes
        const acceptedTermsAt = new Date();

        let createdUser;
        if (isMongoConnected) {
            const existing = await User.findOne({ email });
            if (existing) {
                return res.status(409).json({ success: false, message: 'An account with this email already exists.' });
            }
            createdUser = await User.create({
                name,
                email,
                passwordHash,
                role,
                isActive: true,
                emailVerified: false,
                totpEnabled: false,
                acceptedTermsAt,
                acceptedTermsVersion: CURRENT_TERMS_VERSION,
                verificationTokenHash,
                verificationExpires,
                emailOtpHash,
                emailOtpExpires
            });
        } else {
            const existing = inMemoryUsers.find((u) => u.email === email);
            if (existing) {
                return res.status(409).json({ success: false, message: 'An account with this email already exists.' });
            }
            const id = `usr_${crypto.randomBytes(8).toString('hex')}`;
            createdUser = {
                id,
                _id: id,
                name,
                email,
                passwordHash,
                role,
                isActive: true,
                emailVerified: false,
                totpEnabled: false,
                totpSecret: null,
                totpTempSecret: null,
                acceptedTermsAt,
                acceptedTermsVersion: CURRENT_TERMS_VERSION,
                verificationTokenHash,
                verificationExpires,
                emailOtpHash,
                emailOtpExpires,
                avatar: '',
                createdAt: new Date()
            };
            inMemoryUsers.push(createdUser);
        }

        const baseUrl = configuredFrontendUrls[0] || `http://localhost:${PORT}`;
        const verifyUrl = `${baseUrl}/?verifyToken=${rawVerifyToken}`;
        const mailResult = await sendVerificationEmail({ to: email, name, verifyUrl, otpCode: rawOtpCode }).catch((e) => {
            logger.warn('Verification email failed to send', { email, error: e.message });
            return { sent: false, reason: 'smtp_error' };
        });

        issueAuthCookie(res, createdUser);
        logger.info('New user registered', { userId: String(createdUser._id || createdUser.id), role });

        const response = {
            success: true,
            message: mailResult.sent
                ? 'Account created! Enter the 6-digit code sent to your email to verify.'
                : 'Account created! Email verification is pending.',
            user: serializeUser(createdUser)
        };
        if (!mailResult.sent && !isProduction) {
            response.devVerifyToken = rawVerifyToken;
            response.devOtpCode = rawOtpCode;
        }
        return res.status(201).json(response);
    } catch (err) {
        if (err && err.code === 11000) {
            return res.status(409).json({ success: false, message: 'An account with this email already exists.' });
        }
        console.error('Register error:', err.message);
        return res.status(500).json({ success: false, message: 'Server error during registration.' });
    }
});

app.post('/api/auth/login', authRateLimit(30), async (req, res) => {
    try {
        await adminReadyPromise;
        const parsed = loginSchema.safeParse(req.body);
        if (!parsed.success) {
            return res.status(400).json({ success: false, message: formatZodError(parsed.error) });
        }

        const { email, password } = parsed.data;
        let user;

        if (isMongoConnected) {
            user = await User.findOne({ email }).select('+passwordHash');
        } else {
            user = inMemoryUsers.find((u) => u.email === email) || null;
        }

        if (!user) {
            return res.status(401).json({ success: false, message: 'Invalid email or password.' });
        }
        const isMatch = await bcrypt.compare(password, user.passwordHash);
        if (!isMatch) {
            return res.status(401).json({ success: false, message: 'Invalid email or password.' });
        }
        if (user.isActive === false) {
            return res.status(403).json({ success: false, message: 'Your account has been suspended by an administrator.' });
        }

        // If 2FA (TOTP Authenticator App) is enabled, require 6-digit code before setting session cookie!
        if (user.totpEnabled) {
            const secret = getJwtSecret();
            if (!secret) {
                return res.status(500).json({ success: false, message: 'Server authentication is not properly configured.' });
            }
            const challengeToken = jwt.sign(
                { id: String(user._id || user.id), purpose: '2fa' },
                secret,
                { expiresIn: '5m' }
            );
            return res.json({
                success: true,
                requires2FA: true,
                challengeToken,
                message: 'Enter the 6-digit code from your authenticator app.'
            });
        }

        issueAuthCookie(res, user);
        return res.json({
            success: true,
            message: 'Welcome back!',
            user: serializeUser(user)
        });
    } catch (err) {
        logger.error('Login error', { error: err.message });
        return res.status(500).json({ success: false, message: 'Server error during login.' });
    }
});

app.post('/api/auth/logout', (req, res) => {
    res.clearCookie(COOKIE_NAME, {
        httpOnly: true,
        secure: isProduction,
        sameSite: isProduction && isCrossOriginFrontend ? 'none' : 'lax',
        path: '/'
    });
    return res.json({ success: true, message: 'Logged out successfully.' });
});

app.get('/api/auth/me', authMiddleware, async (req, res) => {
    try {
        if (isMongoConnected) {
            const user = await User.findById(req.user.id);
            if (!user) {
                return res.status(401).json({ success: false, message: 'Account not found.' });
            }
            return res.json({ success: true, user: serializeUser(user) });
        }
        const user = inMemoryUsers.find((u) => u.id === req.user.id);
        if (!user) {
            return res.status(401).json({ success: false, message: 'Account not found.' });
        }
        return res.json({ success: true, user: serializeUser(user) });
    } catch (err) {
        console.error('Get me error:', err.message);
        return res.status(500).json({ success: false, message: 'Failed to load profile.' });
    }
});

app.post('/api/auth/forgot-password', authRateLimit(10), async (req, res) => {
    const genericMessage = 'If an account with that email exists, password reset instructions have been prepared.';
    try {
        const parsed = forgotPasswordSchema.safeParse(req.body);
        if (!parsed.success) {
            return res.status(400).json({ success: false, message: formatZodError(parsed.error) });
        }

        const { email } = parsed.data;
        let user = null;
        if (isMongoConnected) {
            user = await User.findOne({ email }).select('+resetPasswordTokenHash +resetPasswordExpires');
        } else {
            user = inMemoryUsers.find((u) => u.email === email) || null;
        }

        if (!user) {
            return res.json({ success: true, message: genericMessage });
        }

        const rawToken = crypto.randomBytes(32).toString('hex');
        const tokenHash = hashResetToken(rawToken);
        const expiresAt = new Date(Date.now() + 30 * 60 * 1000); // 30 minutes

        user.resetPasswordTokenHash = tokenHash;
        user.resetPasswordExpires = expiresAt;
        if (isMongoConnected) {
            await user.save();
        }

        const baseUrl = configuredFrontendUrls[0] || `http://localhost:${PORT}`;
        const resetUrl = `${baseUrl}/?resetToken=${rawToken}`;
        const mailResult = await sendPasswordResetEmail({
            to: user.email,
            name: user.name,
            resetUrl
        }).catch((e) => {
            logger.warn('Password reset email failed to send', { email: user.email, error: e.message });
            return { sent: false, reason: 'smtp_error' };
        });

        const response = { success: true, message: genericMessage };
        if (!mailResult.sent) {
            if (!isProduction) {
                console.log(`🔑 [DEV Password Reset] ${user.email}: ${resetUrl}`);
                response.devResetToken = rawToken;
                response.message = 'SMTP is not configured locally. A dev reset token has been generated so you can complete the reset now.';
            } else {
                console.warn('Password reset requested in production, but SMTP is not configured.');
            }
        }
        return res.json(response);
    } catch (err) {
        console.error('Forgot password error:', err.message);
        return res.status(500).json({ success: false, message: 'Unable to process password reset request.' });
    }
});

app.post('/api/auth/reset-password', authRateLimit(15), async (req, res) => {
    try {
        const parsed = resetPasswordSchema.safeParse(req.body);
        if (!parsed.success) {
            return res.status(400).json({ success: false, message: formatZodError(parsed.error) });
        }

        const { token, newPassword } = parsed.data;
        const tokenHash = hashResetToken(token);
        const now = new Date();
        const passwordHash = await bcrypt.hash(newPassword, 12);

        if (isMongoConnected) {
            const user = await User.findOne({
                resetPasswordTokenHash: tokenHash,
                resetPasswordExpires: { $gt: now }
            }).select('+passwordHash +resetPasswordTokenHash +resetPasswordExpires');

            if (!user) {
                return res.status(400).json({ success: false, message: 'Reset token is invalid or has expired.' });
            }

            user.passwordHash = passwordHash;
            user.resetPasswordTokenHash = null;
            user.resetPasswordExpires = null;
            await user.save();

            return res.json({ success: true, message: 'Password updated successfully! You can now log in.' });
        }

        const user = inMemoryUsers.find(
            (u) => u.resetPasswordTokenHash === tokenHash && u.resetPasswordExpires && u.resetPasswordExpires > now
        );
        if (!user) {
            return res.status(400).json({ success: false, message: 'Reset token is invalid or has expired.' });
        }
        user.passwordHash = passwordHash;
        user.resetPasswordTokenHash = null;
        user.resetPasswordExpires = null;
        return res.json({ success: true, message: 'Password updated successfully! You can now log in.' });
    } catch (err) {
        logger.error('Reset password error', { error: err.message });
        return res.status(500).json({ success: false, message: 'Unable to reset password.' });
    }
});

// Email Verification Routes (Supports BOTH 6-digit OTP code & email click link)
app.post('/api/auth/verify-email', authRateLimit(20), async (req, res) => {
    try {
        const parsed = verifyEmailSchema.safeParse(req.body);
        if (!parsed.success) {
            return res.status(400).json({ success: false, message: formatZodError(parsed.error) });
        }
        const now = new Date();
        const { token, code } = parsed.data;

        if (code) {
            // 6-digit OTP requires active session cookie so codes cannot be cross-account guessed
            const cookieToken = req.cookies && req.cookies[COOKIE_NAME];
            const secret = getJwtSecret();
            if (!cookieToken || !secret) {
                return res.status(401).json({ success: false, message: 'Please log in before verifying your 6-digit code.' });
            }
            let decoded;
            try {
                decoded = jwt.verify(cookieToken, secret);
            } catch (err) {
                return res.status(401).json({ success: false, message: 'Session expired. Please log in again.' });
            }
            const otpHash = hashResetToken(code);
            if (isMongoConnected) {
                const user = await User.findById(decoded.id).select('+emailOtpHash +emailOtpExpires +verificationTokenHash +verificationExpires');
                if (!user || !user.emailOtpHash || user.emailOtpHash !== otpHash || !user.emailOtpExpires || user.emailOtpExpires <= now) {
                    return res.status(400).json({ success: false, message: 'Invalid or expired 6-digit verification code.' });
                }
                user.emailVerified = true;
                user.emailOtpHash = null;
                user.emailOtpExpires = null;
                user.verificationTokenHash = null;
                user.verificationExpires = null;
                await user.save();
                return res.json({ success: true, message: 'Email verified successfully!', user: serializeUser(user) });
            }
            const user = inMemoryUsers.find((u) => u.id === String(decoded.id));
            if (!user || !user.emailOtpHash || user.emailOtpHash !== otpHash || !user.emailOtpExpires || user.emailOtpExpires <= now) {
                return res.status(400).json({ success: false, message: 'Invalid or expired 6-digit verification code.' });
            }
            user.emailVerified = true;
            user.emailOtpHash = null;
            user.emailOtpExpires = null;
            user.verificationTokenHash = null;
            user.verificationExpires = null;
            return res.json({ success: true, message: 'Email verified successfully!', user: serializeUser(user) });
        }

        const tokenHash = hashResetToken(token);
        if (isMongoConnected) {
            const user = await User.findOne({
                verificationTokenHash: tokenHash,
                verificationExpires: { $gt: now }
            }).select('+verificationTokenHash +verificationExpires +emailOtpHash +emailOtpExpires');
            if (!user) {
                return res.status(400).json({ success: false, message: 'Verification link is invalid or has expired.' });
            }
            user.emailVerified = true;
            user.verificationTokenHash = null;
            user.verificationExpires = null;
            user.emailOtpHash = null;
            user.emailOtpExpires = null;
            await user.save();
            return res.json({ success: true, message: 'Email verified successfully!', user: serializeUser(user) });
        }

        const user = inMemoryUsers.find(
            (u) => u.verificationTokenHash === tokenHash && u.verificationExpires && u.verificationExpires > now
        );
        if (!user) {
            return res.status(400).json({ success: false, message: 'Verification link is invalid or has expired.' });
        }
        user.emailVerified = true;
        user.verificationTokenHash = null;
        user.verificationExpires = null;
        user.emailOtpHash = null;
        user.emailOtpExpires = null;
        return res.json({ success: true, message: 'Email verified successfully!', user: serializeUser(user) });
    } catch (err) {
        logger.error('Verify email error', { error: err.message });
        return res.status(500).json({ success: false, message: 'Unable to verify email.' });
    }
});

app.post('/api/auth/resend-verification', authMiddleware, authRateLimit(10), async (req, res) => {
    try {
        const rawVerifyToken = crypto.randomBytes(32).toString('hex');
        const verificationTokenHash = hashResetToken(rawVerifyToken);
        const verificationExpires = new Date(Date.now() + 24 * 60 * 60 * 1000);
        const rawOtpCode = generateSixDigitOtp();
        const emailOtpHash = hashResetToken(rawOtpCode);
        const emailOtpExpires = new Date(Date.now() + 15 * 60 * 1000);
        let user;

        if (isMongoConnected) {
            user = await User.findById(req.user.id).select('+verificationTokenHash +verificationExpires +emailOtpHash +emailOtpExpires');
            if (!user) return res.status(404).json({ success: false, message: 'Account not found.' });
            if (user.emailVerified) {
                return res.json({ success: true, message: 'Your email is already verified.' });
            }
            user.verificationTokenHash = verificationTokenHash;
            user.verificationExpires = verificationExpires;
            user.emailOtpHash = emailOtpHash;
            user.emailOtpExpires = emailOtpExpires;
            await user.save();
        } else {
            user = inMemoryUsers.find((u) => u.id === req.user.id);
            if (!user) return res.status(404).json({ success: false, message: 'Account not found.' });
            if (user.emailVerified) {
                return res.json({ success: true, message: 'Your email is already verified.' });
            }
            user.verificationTokenHash = verificationTokenHash;
            user.verificationExpires = verificationExpires;
            user.emailOtpHash = emailOtpHash;
            user.emailOtpExpires = emailOtpExpires;
        }

        const baseUrl = configuredFrontendUrls[0] || `http://localhost:${PORT}`;
        const verifyUrl = `${baseUrl}/?verifyToken=${rawVerifyToken}`;
        const mailResult = await sendVerificationEmail({ to: user.email, name: user.name, verifyUrl, otpCode: rawOtpCode }).catch((e) => {
            logger.warn('Resend verification failed', { email: user.email, error: e.message });
            return { sent: false };
        });

        const response = {
            success: true,
            message: mailResult.sent
                ? '6-digit verification code sent! Check your email.'
                : 'SMTP is not configured locally. A dev 6-digit code was generated.'
        };
        if (!mailResult.sent && !isProduction) {
            response.devVerifyToken = rawVerifyToken;
            response.devOtpCode = rawOtpCode;
        }
        return res.json(response);
    } catch (err) {
        logger.error('Resend verification error', { error: err.message });
        return res.status(500).json({ success: false, message: 'Could not resend verification email.' });
    }
});

// --- Free Offline Phone Authenticator 2FA Routes (RFC 6238 TOTP — Zero SMS Cost) ---
app.post('/api/auth/2fa/setup', authMiddleware, authRateLimit(15), async (req, res) => {
    try {
        const secret = generateTotpSecret();
        let email = req.user.email;
        if (isMongoConnected) {
            const user = await User.findByIdAndUpdate(
                req.user.id,
                { totpTempSecret: secret },
                { new: true }
            );
            if (!user) return res.status(404).json({ success: false, message: 'Account not found.' });
            email = user.email;
        } else {
            const user = inMemoryUsers.find((u) => u.id === req.user.id);
            if (!user) return res.status(404).json({ success: false, message: 'Account not found.' });
            user.totpTempSecret = secret;
            email = user.email;
        }
        const otpauthUrl = buildOtpAuthUrl({ secret, email, issuer: 'HappyMoments' });
        return res.json({
            success: true,
            secret,
            otpauthUrl,
            message: 'Add this key to Google Authenticator, Authy, or Bitwarden, then enter the 6-digit code to enable 2FA.'
        });
    } catch (err) {
        logger.error('2FA setup error', { userId: req.user.id, error: err.message });
        return res.status(500).json({ success: false, message: 'Could not initialize 2FA setup.' });
    }
});

app.post('/api/auth/2fa/enable', authMiddleware, authRateLimit(15), async (req, res) => {
    try {
        const parsed = totpCodeSchema.safeParse(req.body);
        if (!parsed.success) {
            return res.status(400).json({ success: false, message: formatZodError(parsed.error) });
        }
        if (isMongoConnected) {
            const user = await User.findById(req.user.id).select('+totpTempSecret +totpSecret');
            if (!user || !user.totpTempSecret) {
                return res.status(400).json({ success: false, message: 'Start 2FA setup first.' });
            }
            if (!verifyTotpToken(user.totpTempSecret, parsed.data.code)) {
                return res.status(400).json({ success: false, message: 'Invalid 6-digit authenticator code.' });
            }
            user.totpSecret = user.totpTempSecret;
            user.totpTempSecret = null;
            user.totpEnabled = true;
            await user.save();
            logger.info('User enabled TOTP 2FA', { userId: req.user.id });
            return res.json({ success: true, message: 'Authenticator 2FA enabled!', user: serializeUser(user) });
        }
        const user = inMemoryUsers.find((u) => u.id === req.user.id);
        if (!user || !user.totpTempSecret) {
            return res.status(400).json({ success: false, message: 'Start 2FA setup first.' });
        }
        if (!verifyTotpToken(user.totpTempSecret, parsed.data.code)) {
            return res.status(400).json({ success: false, message: 'Invalid 6-digit authenticator code.' });
        }
        user.totpSecret = user.totpTempSecret;
        user.totpTempSecret = null;
        user.totpEnabled = true;
        logger.info('User enabled TOTP 2FA', { userId: req.user.id });
        return res.json({ success: true, message: 'Authenticator 2FA enabled!', user: serializeUser(user) });
    } catch (err) {
        logger.error('2FA enable error', { userId: req.user.id, error: err.message });
        return res.status(500).json({ success: false, message: 'Could not enable 2FA.' });
    }
});

app.post('/api/auth/2fa/disable', authMiddleware, authRateLimit(15), async (req, res) => {
    try {
        const parsed = totpCodeSchema.safeParse(req.body);
        if (!parsed.success) {
            return res.status(400).json({ success: false, message: formatZodError(parsed.error) });
        }
        if (isMongoConnected) {
            const user = await User.findById(req.user.id).select('+totpSecret');
            if (!user || !user.totpEnabled || !user.totpSecret) {
                return res.status(400).json({ success: false, message: '2FA is not currently enabled.' });
            }
            if (!verifyTotpToken(user.totpSecret, parsed.data.code)) {
                return res.status(400).json({ success: false, message: 'Invalid 6-digit authenticator code.' });
            }
            user.totpEnabled = false;
            user.totpSecret = null;
            user.totpTempSecret = null;
            await user.save();
            return res.json({ success: true, message: 'Authenticator 2FA disabled.', user: serializeUser(user) });
        }
        const user = inMemoryUsers.find((u) => u.id === req.user.id);
        if (!user || !user.totpEnabled || !user.totpSecret) {
            return res.status(400).json({ success: false, message: '2FA is not currently enabled.' });
        }
        if (!verifyTotpToken(user.totpSecret, parsed.data.code)) {
            return res.status(400).json({ success: false, message: 'Invalid 6-digit authenticator code.' });
        }
        user.totpEnabled = false;
        user.totpSecret = null;
        user.totpTempSecret = null;
        return res.json({ success: true, message: 'Authenticator 2FA disabled.', user: serializeUser(user) });
    } catch (err) {
        logger.error('2FA disable error', { userId: req.user.id, error: err.message });
        return res.status(500).json({ success: false, message: 'Could not disable 2FA.' });
    }
});

app.post('/api/auth/2fa/verify-login', authRateLimit(20), async (req, res) => {
    try {
        const parsed = totpLoginVerifySchema.safeParse(req.body);
        if (!parsed.success) {
            return res.status(400).json({ success: false, message: formatZodError(parsed.error) });
        }
        const secret = getJwtSecret();
        if (!secret) {
            return res.status(500).json({ success: false, message: 'Server authentication is not properly configured.' });
        }
        let decoded;
        try {
            decoded = jwt.verify(parsed.data.challengeToken, secret);
        } catch (err) {
            return res.status(401).json({ success: false, message: '2FA challenge expired. Please log in again.' });
        }
        if (!decoded || decoded.purpose !== '2fa' || !decoded.id) {
            return res.status(401).json({ success: false, message: 'Invalid 2FA challenge.' });
        }

        let user;
        if (isMongoConnected) {
            user = await User.findById(decoded.id).select('+totpSecret');
        } else {
            user = inMemoryUsers.find((u) => u.id === String(decoded.id)) || null;
        }
        if (!user || user.isActive === false) {
            return res.status(403).json({ success: false, message: 'Account unavailable or suspended.' });
        }
        if (!user.totpEnabled || !verifyTotpToken(user.totpSecret, parsed.data.code)) {
            return res.status(401).json({ success: false, message: 'Invalid 6-digit authenticator code.' });
        }

        issueAuthCookie(res, user);
        return res.json({
            success: true,
            message: '2FA verified! Welcome back.',
            user: serializeUser(user)
        });
    } catch (err) {
        logger.error('2FA login verify error', { error: err.message });
        return res.status(500).json({ success: false, message: 'Could not verify 2FA code.' });
    }
});

// Accept Terms of Service & Privacy Policy (for existing accounts that haven't accepted yet)
app.post('/api/auth/accept-terms', authMiddleware, async (req, res) => {
    try {
        const parsed = acceptTermsSchema.safeParse(req.body);
        if (!parsed.success) {
            return res.status(400).json({ success: false, message: formatZodError(parsed.error) });
        }
        const now = new Date();
        if (isMongoConnected) {
            const user = await User.findByIdAndUpdate(
                req.user.id,
                { acceptedTermsAt: now, acceptedTermsVersion: CURRENT_TERMS_VERSION },
                { new: true }
            );
            if (!user) return res.status(404).json({ success: false, message: 'Account not found.' });
            return res.json({ success: true, message: 'Terms & Privacy Policy accepted.', user: serializeUser(user) });
        }
        const user = inMemoryUsers.find((u) => u.id === req.user.id);
        if (!user) return res.status(404).json({ success: false, message: 'Account not found.' });
        user.acceptedTermsAt = now;
        user.acceptedTermsVersion = CURRENT_TERMS_VERSION;
        return res.json({ success: true, message: 'Terms & Privacy Policy accepted.', user: serializeUser(user) });
    } catch (err) {
        logger.error('Accept terms error', { userId: req.user.id, error: err.message });
        return res.status(500).json({ success: false, message: 'Could not save policy agreement.' });
    }
});

// User Data Export (JSON Download — Privacy Rights)
app.get('/api/auth/export', authMiddleware, requireTermsAccepted, async (req, res) => {
    try {
        let user;
        let events;
        if (isMongoConnected) {
            [user, events] = await Promise.all([
                User.findById(req.user.id),
                Event.find({ userId: req.user.id }).sort({ eventDate: -1 })
            ]);
        } else {
            user = inMemoryUsers.find((u) => u.id === req.user.id);
            events = inMemoryEvents.filter((e) => e.userId === req.user.id);
        }
        if (!user) return res.status(404).json({ success: false, message: 'Account not found.' });

        const exportData = {
            exportedAt: new Date().toISOString(),
            application: 'Happy Moments & Events',
            account: serializeUser(user),
            eventsCount: events.length,
            events: events.map((ev) => serializeEvent(ev))
        };
        const filename = `happy-moments-export-${new Date().toISOString().slice(0, 10)}.json`;
        res.setHeader('Content-Type', 'application/json');
        res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
        return res.send(JSON.stringify(exportData, null, 2));
    } catch (err) {
        logger.error('Data export error', { userId: req.user.id, error: err.message });
        return res.status(500).json({ success: false, message: 'Failed to export your data.' });
    }
});

// Account Self-Deletion (Requires current password confirmation)
app.delete('/api/auth/account', authMiddleware, authRateLimit(10), async (req, res) => {
    try {
        const parsed = deleteAccountSchema.safeParse(req.body);
        if (!parsed.success) {
            return res.status(400).json({ success: false, message: formatZodError(parsed.error) });
        }

        if (isMongoConnected) {
            const user = await User.findById(req.user.id).select('+passwordHash');
            if (!user) return res.status(404).json({ success: false, message: 'Account not found.' });
            const isMatch = await bcrypt.compare(parsed.data.password, user.passwordHash);
            if (!isMatch) {
                return res.status(401).json({ success: false, message: 'Incorrect password. Account was not deleted.' });
            }
            const userEvents = await Event.find({ userId: req.user.id });
            const allMedia = userEvents.flatMap((e) => e.media || []);
            await Promise.all([
                Event.deleteMany({ userId: req.user.id }),
                User.findByIdAndDelete(req.user.id)
            ]);
            await cleanupRemovedMedia(allMedia);
        } else {
            const userIdx = inMemoryUsers.findIndex((u) => u.id === req.user.id);
            if (userIdx === -1) return res.status(404).json({ success: false, message: 'Account not found.' });
            const isMatch = await bcrypt.compare(parsed.data.password, inMemoryUsers[userIdx].passwordHash);
            if (!isMatch) {
                return res.status(401).json({ success: false, message: 'Incorrect password. Account was not deleted.' });
            }
            inMemoryUsers.splice(userIdx, 1);
            const allMedia = [];
            for (let i = inMemoryEvents.length - 1; i >= 0; i -= 1) {
                if (inMemoryEvents[i].userId === req.user.id) {
                    allMedia.push(...(inMemoryEvents[i].media || []));
                    inMemoryEvents.splice(i, 1);
                }
            }
            await cleanupRemovedMedia(allMedia);
        }

        res.clearCookie(COOKIE_NAME, {
            httpOnly: true,
            secure: isProduction,
            sameSite: isProduction && isCrossOriginFrontend ? 'none' : 'lax',
            path: '/'
        });
        logger.info('User self-deleted account', { userId: req.user.id });
        return res.json({ success: true, message: 'Your account and all associated memories have been permanently deleted.' });
    } catch (err) {
        logger.error('Self-delete account error', { userId: req.user.id, error: err.message });
        return res.status(500).json({ success: false, message: 'Could not delete account.' });
    }
});

// --- 10. Direct Cloud Media & Local Fallback Upload Routes (Protected) ---
app.post('/api/media/r2-presign', authMiddleware, requireTermsAccepted, async (req, res) => {
    try {
        const parsed = r2PresignSchema.safeParse(req.body);
        if (!parsed.success) {
            return res.status(400).json({ success: false, message: formatZodError(parsed.error) });
        }

        const presign = await createR2PresignedUpload({
            userId: req.user.id,
            filename: parsed.data.filename,
            contentType: parsed.data.contentType
        });

        return res.json({ success: true, ...presign });
    } catch (err) {
        const status = err.statusCode || 500;
        console.error('R2 presign error:', err.message);
        return res.status(status).json({ success: false, message: err.message || 'Could not generate upload URL.' });
    }
});

app.post('/api/media/upload', authMiddleware, requireTermsAccepted, (req, res, next) => {
    if (!localUploadsEnabled || isServerless) {
        return res.status(503).json({
            success: false,
            message: 'Local disk upload is disabled in serverless mode. Configure Cloudinary or Cloudflare R2.'
        });
    }
    return upload.array('files', 10)(req, res, next);
}, (req, res) => {
    const files = req.files || [];
    if (files.length === 0) {
        return res.status(400).json({ success: false, message: 'Please attach at least one media file.' });
    }

    const media = files.map((file) => ({
        url: `/uploads/${file.filename}`,
        publicId: file.filename,
        mediaType: determineMediaType(file.mimetype, file.originalname),
        filename: sanitizeFilename(file.originalname),
        provider: 'local',
        bytes: file.size || 0,
        format: path.extname(file.originalname).replace('.', '').toLowerCase()
    }));

    return res.status(201).json({ success: true, media });
});

// --- 11. Protected Event CRUD Routes (Strictly Filtered by req.user.id) ---
app.get('/api/events', authMiddleware, requireTermsAccepted, async (req, res) => {
    try {
        const { category, year, mood, search, sort } = req.query;
        const sortDir = sort === 'oldest' ? 1 : -1;

        if (isMongoConnected) {
            const ownerId = new mongoose.Types.ObjectId(req.user.id);
            const filter = { userId: ownerId };

            if (category && category !== 'All') {
                filter.category = category;
            }
            if (mood && mood !== 'All') {
                filter.mood = { $regex: `^${escapeRegex(String(mood).trim())}$`, $options: 'i' };
            }
            if (year && year !== 'All' && /^\d{4}$/.test(String(year))) {
                const y = Number(year);
                filter.eventDate = {
                    $gte: new Date(Date.UTC(y, 0, 1)),
                    $lt: new Date(Date.UTC(y + 1, 0, 1))
                };
            }
            if (search && String(search).trim()) {
                const safeQuery = escapeRegex(String(search).trim());
                filter.$or = [
                    { title: { $regex: safeQuery, $options: 'i' } },
                    { description: { $regex: safeQuery, $options: 'i' } },
                    { location: { $regex: safeQuery, $options: 'i' } },
                    { mood: { $regex: safeQuery, $options: 'i' } },
                    { tags: { $regex: safeQuery, $options: 'i' } }
                ];
            }

            const [events, allUserEvents] = await Promise.all([
                Event.find(filter).sort({ eventDate: sortDir, createdAt: -1 }),
                Event.find({ userId: ownerId }).select('eventDate category media')
            ]);

            const yearsSet = new Set();
            const categoriesSet = new Set();
            let totalMedia = 0;
            for (const ev of allUserEvents) {
                if (ev.eventDate) yearsSet.add(new Date(ev.eventDate).getUTCFullYear());
                if (ev.category) categoriesSet.add(ev.category);
                totalMedia += Array.isArray(ev.media) ? ev.media.length : 0;
            }

            return res.json({
                success: true,
                count: events.length,
                data: events.map(serializeEvent),
                years: [...yearsSet].sort((a, b) => b - a),
                stats: {
                    totalEvents: allUserEvents.length,
                    totalMedia,
                    totalCategories: categoriesSet.size,
                    yearsCovered: yearsSet.size
                }
            });
        }

        // In-memory strict ownership filtering
        const allUserEvents = inMemoryEvents.filter((e) => e.userId === req.user.id);
        let results = [...allUserEvents];

        if (category && category !== 'All') {
            results = results.filter((e) => (e.category || '').toLowerCase() === String(category).toLowerCase());
        }
        if (mood && mood !== 'All') {
            results = results.filter((e) => (e.mood || '').toLowerCase() === String(mood).toLowerCase());
        }
        if (year && year !== 'All' && /^\d{4}$/.test(String(year))) {
            const y = Number(year);
            results = results.filter((e) => new Date(e.eventDate).getUTCFullYear() === y);
        }
        if (search && String(search).trim()) {
            const q = String(search).trim().toLowerCase();
            results = results.filter(
                (e) =>
                    (e.title || '').toLowerCase().includes(q) ||
                    (e.description || '').toLowerCase().includes(q) ||
                    (e.location || '').toLowerCase().includes(q) ||
                    (e.mood || '').toLowerCase().includes(q) ||
                    (e.tags || []).some((t) => t.toLowerCase().includes(q))
            );
        }

        results.sort((a, b) => {
            const diff = new Date(a.eventDate) - new Date(b.eventDate);
            return sortDir === 1 ? diff : -diff;
        });

        const yearsSet = new Set(allUserEvents.map((e) => new Date(e.eventDate).getUTCFullYear()));
        const categoriesSet = new Set(allUserEvents.map((e) => e.category).filter(Boolean));
        const totalMedia = allUserEvents.reduce((sum, e) => sum + (Array.isArray(e.media) ? e.media.length : 0), 0);

        return res.json({
            success: true,
            count: results.length,
            data: results.map(serializeEvent),
            years: [...yearsSet].sort((a, b) => b - a),
            stats: {
                totalEvents: allUserEvents.length,
                totalMedia,
                totalCategories: categoriesSet.size,
                yearsCovered: yearsSet.size
            }
        });
    } catch (err) {
        console.error('Fetch events error:', err.message);
        return res.status(500).json({ success: false, message: 'Failed to load events.' });
    }
});

app.get('/api/events/:id', authMiddleware, requireTermsAccepted, async (req, res) => {
    try {
        const { id } = req.params;
        const isAdmin = req.user.role === 'admin';
        if (isMongoConnected) {
            if (!mongoose.Types.ObjectId.isValid(id)) {
                return res.status(404).json({ success: false, message: 'Event not found.' });
            }
            const query = isAdmin ? { _id: id } : { _id: id, userId: req.user.id };
            const ev = await Event.findOne(query);
            if (!ev) {
                return res.status(404).json({ success: false, message: 'Event not found.' });
            }
            return res.json({ success: true, data: serializeEvent(ev) });
        }

        const ev = inMemoryEvents.find((e) => e.id === id && (isAdmin || e.userId === req.user.id));
        if (!ev) {
            return res.status(404).json({ success: false, message: 'Event not found.' });
        }
        return res.json({ success: true, data: serializeEvent(ev) });
    } catch (err) {
        console.error('Get event error:', err.message);
        return res.status(500).json({ success: false, message: 'Failed to load event.' });
    }
});

app.post('/api/events', authMiddleware, requireTermsAccepted, async (req, res) => {
    try {
        const parsed = eventCreateSchema.safeParse(req.body);
        if (!parsed.success) {
            return res.status(400).json({ success: false, message: formatZodError(parsed.error) });
        }

        const payload = {
            ...parsed.data,
            userId: req.user.id
        };

        if (isMongoConnected) {
            const [created, updatedUser] = await Promise.all([
                Event.create(payload),
                User.findByIdAndUpdate(
                    req.user.id,
                    { $inc: { eventsCreatedCount: 1 } },
                    { new: true }
                ).select('eventsCreatedCount')
            ]);
            const eventsCreatedCount = updatedUser ? Number(updatedUser.eventsCreatedCount || 1) : 1;
            const promptFeedback = eventsCreatedCount > 0 && eventsCreatedCount % 3 === 0;
            return res.status(201).json({
                success: true,
                message: 'Event saved to your private vault!',
                eventsCreatedCount,
                promptFeedback,
                data: serializeEvent(created)
            });
        }

        const id = `evt_${crypto.randomBytes(8).toString('hex')}`;
        const now = new Date();
        const memEvent = { id, _id: id, ...payload, createdAt: now, updatedAt: now };
        inMemoryEvents.unshift(memEvent);
        const memUser = inMemoryUsers.find((u) => u.id === req.user.id);
        let eventsCreatedCount = 1;
        if (memUser) {
            memUser.eventsCreatedCount = Number(memUser.eventsCreatedCount || 0) + 1;
            eventsCreatedCount = memUser.eventsCreatedCount;
        }
        const promptFeedback = eventsCreatedCount > 0 && eventsCreatedCount % 3 === 0;
        return res.status(201).json({
            success: true,
            message: 'Event saved to your private vault (in-memory dev mode)!',
            eventsCreatedCount,
            promptFeedback,
            data: serializeEvent(memEvent)
        });
    } catch (err) {
        logger.error('Create event error', { error: err.message });
        return res.status(500).json({ success: false, message: 'Failed to create event.' });
    }
});

app.put('/api/events/:id', authMiddleware, requireTermsAccepted, async (req, res) => {
    try {
        const { id } = req.params;
        const parsed = eventUpdateSchema.safeParse(req.body);
        if (!parsed.success) {
            return res.status(400).json({ success: false, message: formatZodError(parsed.error) });
        }

        const isAdmin = req.user.role === 'admin';
        if (isMongoConnected) {
            if (!mongoose.Types.ObjectId.isValid(id)) {
                return res.status(404).json({ success: false, message: 'Event not found.' });
            }
            const query = isAdmin ? { _id: id } : { _id: id, userId: req.user.id };
            const existing = await Event.findOne(query);
            if (!existing) {
                return res.status(404).json({ success: false, message: 'Event not found.' });
            }

            let removedMedia = [];
            if (parsed.data.media) {
                const keptUrls = new Set(parsed.data.media.map((m) => m.url));
                removedMedia = (existing.media || []).filter((m) => !keptUrls.has(m.url));
            }

            Object.assign(existing, parsed.data);
            await existing.save();
            await cleanupRemovedMedia(removedMedia);

            return res.json({
                success: true,
                message: 'Event updated successfully!',
                data: serializeEvent(existing)
            });
        }

        const idx = inMemoryEvents.findIndex((e) => e.id === id && (isAdmin || e.userId === req.user.id));
        if (idx === -1) {
            return res.status(404).json({ success: false, message: 'Event not found.' });
        }
        const existing = inMemoryEvents[idx];
        let removedMedia = [];
        if (parsed.data.media) {
            const keptUrls = new Set(parsed.data.media.map((m) => m.url));
            removedMedia = (existing.media || []).filter((m) => !keptUrls.has(m.url));
        }

        const updated = { ...existing, ...parsed.data, updatedAt: new Date() };
        inMemoryEvents[idx] = updated;
        await cleanupRemovedMedia(removedMedia);

        return res.json({
            success: true,
            message: 'Event updated successfully!',
            data: serializeEvent(updated)
        });
    } catch (err) {
        console.error('Update event error:', err.message);
        return res.status(500).json({ success: false, message: 'Failed to update event.' });
    }
});

app.delete('/api/events/:id', authMiddleware, requireTermsAccepted, async (req, res) => {
    try {
        const { id } = req.params;
        const isAdmin = req.user.role === 'admin';
        if (isMongoConnected) {
            if (!mongoose.Types.ObjectId.isValid(id)) {
                return res.status(404).json({ success: false, message: 'Event not found.' });
            }
            const query = isAdmin ? { _id: id } : { _id: id, userId: req.user.id };
            const deleted = await Event.findOneAndDelete(query);
            if (!deleted) {
                return res.status(404).json({ success: false, message: 'Event not found.' });
            }
            await cleanupRemovedMedia(deleted.media || []);
            return res.json({ success: true, message: 'Event deleted successfully.' });
        }

        const idx = inMemoryEvents.findIndex((e) => e.id === id && (isAdmin || e.userId === req.user.id));
        if (idx === -1) {
            return res.status(404).json({ success: false, message: 'Event not found.' });
        }
        const [deleted] = inMemoryEvents.splice(idx, 1);
        await cleanupRemovedMedia(deleted.media || []);
        return res.json({ success: true, message: 'Event deleted successfully.' });
    } catch (err) {
        console.error('Delete event error:', err.message);
        return res.status(500).json({ success: false, message: 'Failed to delete event.' });
    }
});

// --- 12. Full-Access Admin Routes (Protected: authMiddleware + requireAdmin) ---
function computeAdminOverview(users, events) {
    const now = new Date();
    const DAY_MS = 24 * 60 * 60 * 1000;
    const last30Start = now.getTime() - 30 * DAY_MS;
    const prev30Start = now.getTime() - 60 * DAY_MS;

    const calcGrowthRate = (current, previous) => {
        if (previous === 0) return current > 0 ? 100 : 0;
        return Math.round(((current - previous) / previous) * 1000) / 10;
    };

    const categoriesBreakdown = {};
    let totalMedia = 0;
    let storageBytes = 0;
    let newEventsLast30Days = 0;
    let newEventsPrev30Days = 0;

    for (const ev of events) {
        const cat = ev.category || 'Other';
        categoriesBreakdown[cat] = (categoriesBreakdown[cat] || 0) + 1;
        for (const m of ev.media || []) {
            totalMedia += 1;
            storageBytes += Number(m.bytes || 0);
        }
        const t = new Date(ev.createdAt || ev.eventDate || now).getTime();
        if (t >= last30Start) newEventsLast30Days += 1;
        else if (t >= prev30Start) newEventsPrev30Days += 1;
    }

    let newUsersLast30Days = 0;
    let newUsersPrev30Days = 0;
    let activeUsers = 0;
    let suspendedUsers = 0;
    let adminCount = 0;

    for (const u of users) {
        if (u.isActive === false) suspendedUsers += 1;
        else activeUsers += 1;
        if (u.role === 'admin') adminCount += 1;

        const t = new Date(u.createdAt || now).getTime();
        if (t >= last30Start) newUsersLast30Days += 1;
        else if (t >= prev30Start) newUsersPrev30Days += 1;
    }

    // Build 6-month growth series (users & events created per month)
    const months = [];
    for (let i = 5; i >= 0; i -= 1) {
        const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - i, 1));
        months.push({
            key: `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`,
            label: d.toLocaleString('en-US', { month: 'short', timeZone: 'UTC' }),
            users: 0,
            events: 0
        });
    }
    const monthMap = new Map(months.map((m) => [m.key, m]));
    for (const u of users) {
        const d = new Date(u.createdAt || now);
        const key = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
        if (monthMap.has(key)) monthMap.get(key).users += 1;
    }
    for (const ev of events) {
        const d = new Date(ev.createdAt || ev.eventDate || now);
        const key = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
        if (monthMap.has(key)) monthMap.get(key).events += 1;
    }

    const totalUsers = users.length;
    const totalEvents = events.length;
    const cloudinaryEnabled = getCloudinaryConfig().enabled;
    const r2Enabled = getR2Config().enabled;

    return {
        appStatus: isProduction && !isMongoConnected ? 'Degraded' : 'Operational',
        uptimeSeconds: Math.floor(process.uptime()),
        environment: isProduction ? 'production' : 'development',
        nodeVersion: process.version,
        database: isMongoConnected ? 'mongodb' : 'in-memory',
        storageProviders: {
            cloudinary: cloudinaryEnabled,
            r2: r2Enabled,
            local: localUploadsEnabled && !isServerless
        },
        totalUsers,
        activeUsers,
        suspendedUsers,
        adminCount,
        newUsersLast30Days,
        newUsersPrev30Days,
        userGrowthRate: calcGrowthRate(newUsersLast30Days, newUsersPrev30Days),
        totalEvents,
        newEventsLast30Days,
        newEventsPrev30Days,
        eventGrowthRate: calcGrowthRate(newEventsLast30Days, newEventsPrev30Days),
        avgEventsPerUser: totalUsers > 0 ? Math.round((totalEvents / totalUsers) * 10) / 10 : 0,
        totalMedia,
        storageBytes,
        categoriesBreakdown,
        monthlyTrend: months
    };
}

app.get('/api/admin/overview', authMiddleware, requireTermsAccepted, requireAdmin, async (req, res) => {
    try {
        if (isMongoConnected) {
            const [users, events] = await Promise.all([
                User.find().select('isActive role createdAt'),
                Event.find().select('category media eventDate createdAt')
            ]);
            return res.json({
                success: true,
                stats: computeAdminOverview(users, events)
            });
        }

        return res.json({
            success: true,
            stats: computeAdminOverview(inMemoryUsers, inMemoryEvents)
        });
    } catch (err) {
        console.error('Admin overview error:', err.message);
        return res.status(500).json({ success: false, message: 'Failed to load admin overview.' });
    }
});

app.get('/api/admin/users', authMiddleware, requireTermsAccepted, requireAdmin, async (req, res) => {
    try {
        const { search } = req.query;
        if (isMongoConnected) {
            const filter = {};
            if (search && String(search).trim()) {
                const safe = escapeRegex(String(search).trim());
                filter.$or = [
                    { name: { $regex: safe, $options: 'i' } },
                    { email: { $regex: safe, $options: 'i' } }
                ];
            }
            const [users, events] = await Promise.all([
                User.find(filter).select('name email role isActive avatar createdAt').sort({ createdAt: -1 }),
                Event.find().select('userId media')
            ]);
            const counts = new Map();
            for (const ev of events) {
                const key = String(ev.userId);
                const curr = counts.get(key) || { eventCount: 0, mediaCount: 0 };
                curr.eventCount += 1;
                curr.mediaCount += Array.isArray(ev.media) ? ev.media.length : 0;
                counts.set(key, curr);
            }
            const data = users.map((u) => {
                const c = counts.get(String(u._id)) || { eventCount: 0, mediaCount: 0 };
                return { ...serializeUser(u), eventCount: c.eventCount, mediaCount: c.mediaCount };
            });
            return res.json({ success: true, count: data.length, data });
        }

        let users = [...inMemoryUsers];
        if (search && String(search).trim()) {
            const q = String(search).trim().toLowerCase();
            users = users.filter(
                (u) => (u.name || '').toLowerCase().includes(q) || (u.email || '').toLowerCase().includes(q)
            );
        }
        users.sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
        const data = users.map((u) => {
            const owned = inMemoryEvents.filter((e) => e.userId === u.id);
            const mediaCount = owned.reduce((sum, e) => sum + (Array.isArray(e.media) ? e.media.length : 0), 0);
            return { ...serializeUser(u), eventCount: owned.length, mediaCount };
        });
        return res.json({ success: true, count: data.length, data });
    } catch (err) {
        console.error('Admin users error:', err.message);
        return res.status(500).json({ success: false, message: 'Failed to load users.' });
    }
});

app.patch('/api/admin/users/:id/role', authMiddleware, requireTermsAccepted, requireAdmin, async (req, res) => {
    try {
        const { id } = req.params;
        if (id === req.user.id) {
            return res.status(400).json({ success: false, message: 'You cannot change your own admin role.' });
        }
        const parsed = adminUpdateRoleSchema.safeParse(req.body);
        if (!parsed.success) {
            return res.status(400).json({ success: false, message: formatZodError(parsed.error) });
        }

        if (isMongoConnected) {
            if (!mongoose.Types.ObjectId.isValid(id)) {
                return res.status(404).json({ success: false, message: 'User not found.' });
            }
            const user = await User.findByIdAndUpdate(
                id,
                { role: parsed.data.role },
                { new: true }
            ).select('name email role isActive avatar createdAt');
            if (!user) {
                return res.status(404).json({ success: false, message: 'User not found.' });
            }
            return res.json({ success: true, message: `Updated role to ${user.role}.`, user: serializeUser(user) });
        }

        const user = inMemoryUsers.find((u) => u.id === id);
        if (!user) {
            return res.status(404).json({ success: false, message: 'User not found.' });
        }
        user.role = parsed.data.role;
        return res.json({ success: true, message: `Updated role to ${user.role}.`, user: serializeUser(user) });
    } catch (err) {
        console.error('Admin role update error:', err.message);
        return res.status(500).json({ success: false, message: 'Failed to update user role.' });
    }
});

app.patch('/api/admin/users/:id/status', authMiddleware, requireTermsAccepted, requireAdmin, async (req, res) => {
    try {
        const { id } = req.params;
        if (id === req.user.id) {
            return res.status(400).json({ success: false, message: 'You cannot suspend your own account.' });
        }
        const parsed = adminUpdateStatusSchema.safeParse(req.body);
        if (!parsed.success) {
            return res.status(400).json({ success: false, message: formatZodError(parsed.error) });
        }

        if (isMongoConnected) {
            if (!mongoose.Types.ObjectId.isValid(id)) {
                return res.status(404).json({ success: false, message: 'User not found.' });
            }
            const user = await User.findByIdAndUpdate(
                id,
                { isActive: parsed.data.isActive },
                { new: true }
            ).select('name email role isActive avatar createdAt');
            if (!user) {
                return res.status(404).json({ success: false, message: 'User not found.' });
            }
            return res.json({
                success: true,
                message: user.isActive ? 'Account reactivated.' : 'Account suspended.',
                user: serializeUser(user)
            });
        }

        const user = inMemoryUsers.find((u) => u.id === id);
        if (!user) {
            return res.status(404).json({ success: false, message: 'User not found.' });
        }
        user.isActive = parsed.data.isActive;
        return res.json({
            success: true,
            message: user.isActive ? 'Account reactivated.' : 'Account suspended.',
            user: serializeUser(user)
        });
    } catch (err) {
        console.error('Admin status update error:', err.message);
        return res.status(500).json({ success: false, message: 'Failed to update account status.' });
    }
});

app.delete('/api/admin/users/:id', authMiddleware, requireTermsAccepted, requireAdmin, async (req, res) => {
    try {
        const { id } = req.params;
        if (id === req.user.id) {
            return res.status(400).json({ success: false, message: 'You cannot delete your own admin account.' });
        }

        if (isMongoConnected) {
            if (!mongoose.Types.ObjectId.isValid(id)) {
                return res.status(404).json({ success: false, message: 'User not found.' });
            }
            const user = await User.findById(id);
            if (!user) {
                return res.status(404).json({ success: false, message: 'User not found.' });
            }
            const userEvents = await Event.find({ userId: id });
            const allMedia = userEvents.flatMap((e) => e.media || []);
            await Promise.all([
                Event.deleteMany({ userId: id }),
                User.findByIdAndDelete(id)
            ]);
            await cleanupRemovedMedia(allMedia);
            return res.json({
                success: true,
                message: `Deleted ${user.email} and ${userEvents.length} associated event(s).`
            });
        }

        const userIdx = inMemoryUsers.findIndex((u) => u.id === id);
        if (userIdx === -1) {
            return res.status(404).json({ success: false, message: 'User not found.' });
        }
        const [removedUser] = inMemoryUsers.splice(userIdx, 1);
        const allMedia = [];
        let deletedEvents = 0;
        for (let i = inMemoryEvents.length - 1; i >= 0; i -= 1) {
            if (inMemoryEvents[i].userId === id) {
                allMedia.push(...(inMemoryEvents[i].media || []));
                inMemoryEvents.splice(i, 1);
                deletedEvents += 1;
            }
        }
        await cleanupRemovedMedia(allMedia);
        return res.json({
            success: true,
            message: `Deleted ${removedUser.email} and ${deletedEvents} associated event(s).`
        });
    } catch (err) {
        console.error('Admin delete user error:', err.message);
        return res.status(500).json({ success: false, message: 'Failed to delete user.' });
    }
});

app.get('/api/admin/events', authMiddleware, requireTermsAccepted, requireAdmin, async (req, res) => {
    try {
        const { userId, category, year, mood, search, sort } = req.query;
        const sortDir = sort === 'oldest' ? 1 : -1;

        if (isMongoConnected) {
            const filter = {};
            if (userId && userId !== 'All') {
                if (!mongoose.Types.ObjectId.isValid(String(userId))) {
                    return res.json({ success: true, count: 0, data: [] });
                }
                filter.userId = new mongoose.Types.ObjectId(String(userId));
            }
            if (category && category !== 'All') filter.category = category;
            if (mood && mood !== 'All') {
                filter.mood = { $regex: `^${escapeRegex(String(mood).trim())}$`, $options: 'i' };
            }
            if (year && year !== 'All' && /^\d{4}$/.test(String(year))) {
                const y = Number(year);
                filter.eventDate = {
                    $gte: new Date(Date.UTC(y, 0, 1)),
                    $lt: new Date(Date.UTC(y + 1, 0, 1))
                };
            }
            if (search && String(search).trim()) {
                const safe = escapeRegex(String(search).trim());
                filter.$or = [
                    { title: { $regex: safe, $options: 'i' } },
                    { description: { $regex: safe, $options: 'i' } },
                    { location: { $regex: safe, $options: 'i' } },
                    { mood: { $regex: safe, $options: 'i' } },
                    { tags: { $regex: safe, $options: 'i' } }
                ];
            }

            const events = await Event.find(filter)
                .populate('userId', 'name email')
                .sort({ eventDate: sortDir, createdAt: -1 });
            return res.json({
                success: true,
                count: events.length,
                data: events.map((ev) => serializeEvent(ev))
            });
        }

        const userMap = new Map(inMemoryUsers.map((u) => [u.id, { name: u.name, email: u.email }]));
        let results = [...inMemoryEvents];
        if (userId && userId !== 'All') results = results.filter((e) => e.userId === String(userId));
        if (category && category !== 'All') {
            results = results.filter((e) => (e.category || '').toLowerCase() === String(category).toLowerCase());
        }
        if (mood && mood !== 'All') {
            results = results.filter((e) => (e.mood || '').toLowerCase() === String(mood).toLowerCase());
        }
        if (year && year !== 'All' && /^\d{4}$/.test(String(year))) {
            const y = Number(year);
            results = results.filter((e) => new Date(e.eventDate).getUTCFullYear() === y);
        }
        if (search && String(search).trim()) {
            const q = String(search).trim().toLowerCase();
            results = results.filter(
                (e) =>
                    (e.title || '').toLowerCase().includes(q) ||
                    (e.description || '').toLowerCase().includes(q) ||
                    (e.location || '').toLowerCase().includes(q) ||
                    (e.mood || '').toLowerCase().includes(q) ||
                    (e.tags || []).some((t) => t.toLowerCase().includes(q))
            );
        }
        results.sort((a, b) => {
            const diff = new Date(a.eventDate) - new Date(b.eventDate);
            return sortDir === 1 ? diff : -diff;
        });
        return res.json({
            success: true,
            count: results.length,
            data: results.map((ev) => serializeEvent(ev, userMap.get(ev.userId) || { name: 'Unknown', email: '' }))
        });
    } catch (err) {
        console.error('Admin events error:', err.message);
        return res.status(500).json({ success: false, message: 'Failed to load all events.' });
    }
});

app.put('/api/admin/events/:id', authMiddleware, requireTermsAccepted, requireAdmin, async (req, res) => {
    try {
        const { id } = req.params;
        const parsed = eventUpdateSchema.safeParse(req.body);
        if (!parsed.success) {
            return res.status(400).json({ success: false, message: formatZodError(parsed.error) });
        }
        if (isMongoConnected) {
            if (!mongoose.Types.ObjectId.isValid(id)) {
                return res.status(404).json({ success: false, message: 'Event not found.' });
            }
            const existing = await Event.findById(id);
            if (!existing) {
                return res.status(404).json({ success: false, message: 'Event not found.' });
            }
            let removedMedia = [];
            if (parsed.data.media) {
                const keptUrls = new Set(parsed.data.media.map((m) => m.url));
                removedMedia = (existing.media || []).filter((m) => !keptUrls.has(m.url));
            }
            Object.assign(existing, parsed.data);
            await existing.save();
            await cleanupRemovedMedia(removedMedia);
            return res.json({ success: true, message: 'Event updated by admin.', data: serializeEvent(existing) });
        }
        const idx = inMemoryEvents.findIndex((e) => e.id === id);
        if (idx === -1) {
            return res.status(404).json({ success: false, message: 'Event not found.' });
        }
        const existing = inMemoryEvents[idx];
        let removedMedia = [];
        if (parsed.data.media) {
            const keptUrls = new Set(parsed.data.media.map((m) => m.url));
            removedMedia = (existing.media || []).filter((m) => !keptUrls.has(m.url));
        }
        const updated = { ...existing, ...parsed.data, updatedAt: new Date() };
        inMemoryEvents[idx] = updated;
        await cleanupRemovedMedia(removedMedia);
        return res.json({ success: true, message: 'Event updated by admin.', data: serializeEvent(updated) });
    } catch (err) {
        console.error('Admin update event error:', err.message);
        return res.status(500).json({ success: false, message: 'Failed to update event.' });
    }
});

app.delete('/api/admin/events/:id', authMiddleware, requireTermsAccepted, requireAdmin, async (req, res) => {
    try {
        const { id } = req.params;
        if (isMongoConnected) {
            if (!mongoose.Types.ObjectId.isValid(id)) {
                return res.status(404).json({ success: false, message: 'Event not found.' });
            }
            const deleted = await Event.findByIdAndDelete(id);
            if (!deleted) {
                return res.status(404).json({ success: false, message: 'Event not found.' });
            }
            await cleanupRemovedMedia(deleted.media || []);
            return res.json({ success: true, message: 'Event deleted by admin.' });
        }
        const idx = inMemoryEvents.findIndex((e) => e.id === id);
        if (idx === -1) {
            return res.status(404).json({ success: false, message: 'Event not found.' });
        }
        const [deleted] = inMemoryEvents.splice(idx, 1);
        await cleanupRemovedMedia(deleted.media || []);
        return res.json({ success: true, message: 'Event deleted by admin.' });
    } catch (err) {
        logger.error('Admin delete event error', { error: err.message });
        return res.status(500).json({ success: false, message: 'Failed to delete event.' });
    }
});

// Admin System Logs (Zero-cost self-hosted error monitoring)
app.get('/api/admin/logs', authMiddleware, requireTermsAccepted, requireAdmin, (req, res) => {
    const level = req.query.level && req.query.level !== 'all' ? String(req.query.level) : null;
    const limit = Number(req.query.limit || 50);
    return res.json({
        success: true,
        errorCount24h: logger.getErrorCountSince(),
        logs: logger.getRecentLogs(limit, level)
    });
});

// --- 13. Issue Reports & User Feedback Routes ---
function serializeIssue(item, ownerInfo = null) {
    const obj = typeof item.toObject === 'function' ? item.toObject() : item;
    const pop = obj.userId && typeof obj.userId === 'object' && obj.userId._id ? obj.userId : null;
    const owner = ownerInfo || (pop ? { name: pop.name, email: pop.email } : null);
    return {
        id: String(obj._id || obj.id),
        userId: String(pop ? pop._id : obj.userId),
        issueName: obj.issueName,
        description: obj.description,
        status: obj.status || 'open',
        createdAt: obj.createdAt,
        updatedAt: obj.updatedAt || obj.createdAt,
        ...(owner ? { userName: owner.name || 'Unknown', userEmail: owner.email || '' } : {})
    };
}

function serializeFeedback(item, ownerInfo = null) {
    const obj = typeof item.toObject === 'function' ? item.toObject() : item;
    const pop = obj.userId && typeof obj.userId === 'object' && obj.userId._id ? obj.userId : null;
    const owner = ownerInfo || (pop ? { name: pop.name, email: pop.email } : null);
    return {
        id: String(obj._id || obj.id),
        userId: String(pop ? pop._id : obj.userId),
        rating: Number(obj.rating || 0),
        suggestions: obj.suggestions || '',
        improvements: obj.improvements || '',
        requestedFeatures: obj.requestedFeatures || '',
        eventCountAtSubmit: Number(obj.eventCountAtSubmit || 0),
        createdAt: obj.createdAt,
        ...(owner ? { userName: owner.name || 'Unknown', userEmail: owner.email || '' } : {})
    };
}

app.post('/api/issues', authMiddleware, requireTermsAccepted, async (req, res) => {
    try {
        const parsed = issueReportSchema.safeParse(req.body);
        if (!parsed.success) {
            return res.status(400).json({ success: false, message: formatZodError(parsed.error) });
        }
        const adminRecipient = configuredAdminEmails.join(',');
        let saved;
        if (isMongoConnected) {
            const created = await IssueReport.create({
                userId: req.user.id,
                issueName: parsed.data.issueName,
                description: parsed.data.description,
                status: 'open'
            });
            saved = serializeIssue(created);
        } else {
            const id = `iss_${crypto.randomBytes(8).toString('hex')}`;
            const now = new Date();
            const memIssue = {
                id,
                _id: id,
                userId: req.user.id,
                issueName: parsed.data.issueName,
                description: parsed.data.description,
                status: 'open',
                createdAt: now,
                updatedAt: now
            };
            inMemoryIssues.unshift(memIssue);
            saved = serializeIssue(memIssue);
        }

        logger.info('Issue reported', { userId: req.user.id, issueId: saved.id });
        if (adminRecipient) {
            sendIssueReportEmail({
                to: adminRecipient,
                reporterName: req.user.name,
                reporterEmail: req.user.email,
                reporterId: req.user.id,
                issueId: saved.id,
                issueName: saved.issueName,
                description: saved.description,
                createdAt: saved.createdAt
            }).catch((e) => logger.warn('Issue email notification failed', { issueId: saved.id, error: e.message }));
        }
        return res.status(201).json({
            success: true,
            message: 'Issue reported! Our admin team will review it soon.',
            data: saved
        });
    } catch (err) {
        logger.error('Create issue report error', { userId: req.user.id, error: err.message });
        return res.status(500).json({ success: false, message: 'Could not submit issue report.' });
    }
});

app.get('/api/issues/my', authMiddleware, requireTermsAccepted, async (req, res) => {
    try {
        if (isMongoConnected) {
            const items = await IssueReport.find({ userId: req.user.id }).sort({ createdAt: -1 });
            return res.json({ success: true, count: items.length, data: items.map((i) => serializeIssue(i)) });
        }
        const items = inMemoryIssues.filter((i) => i.userId === req.user.id);
        return res.json({ success: true, count: items.length, data: items.map((i) => serializeIssue(i)) });
    } catch (err) {
        logger.error('List my issues error', { userId: req.user.id, error: err.message });
        return res.status(500).json({ success: false, message: 'Could not load your reported issues.' });
    }
});

app.post('/api/feedback', authMiddleware, requireTermsAccepted, async (req, res) => {
    try {
        const parsed = feedbackSchema.safeParse(req.body);
        if (!parsed.success) {
            return res.status(400).json({ success: false, message: formatZodError(parsed.error) });
        }
        const adminRecipient = configuredAdminEmails.join(',');
        let saved;
        if (isMongoConnected) {
            const user = await User.findById(req.user.id).select('eventsCreatedCount');
            const created = await Feedback.create({
                userId: req.user.id,
                ...parsed.data,
                eventCountAtSubmit: user ? Number(user.eventsCreatedCount || 0) : 0
            });
            saved = serializeFeedback(created);
        } else {
            const user = inMemoryUsers.find((u) => u.id === req.user.id);
            const id = `fb_${crypto.randomBytes(8).toString('hex')}`;
            const memFb = {
                id,
                _id: id,
                userId: req.user.id,
                ...parsed.data,
                eventCountAtSubmit: user ? Number(user.eventsCreatedCount || 0) : 0,
                createdAt: new Date()
            };
            inMemoryFeedback.unshift(memFb);
            saved = serializeFeedback(memFb);
        }

        logger.info('Feedback submitted', { userId: req.user.id, rating: parsed.data.rating });
        if (adminRecipient) {
            sendFeedbackEmail({
                to: adminRecipient,
                userName: req.user.name,
                userEmail: req.user.email,
                userId: req.user.id,
                rating: saved.rating,
                suggestions: saved.suggestions,
                improvements: saved.improvements,
                requestedFeatures: saved.requestedFeatures,
                eventCountAtSubmit: saved.eventCountAtSubmit,
                createdAt: saved.createdAt
            }).catch((e) => logger.warn('Feedback email notification failed', { feedbackId: saved.id, error: e.message }));
        }
        return res.status(201).json({
            success: true,
            message: 'Thank you for your valuable feedback!',
            data: saved
        });
    } catch (err) {
        logger.error('Create feedback error', { userId: req.user.id, error: err.message });
        return res.status(500).json({ success: false, message: 'Could not submit feedback.' });
    }
});

// Admin Issue Reports Management
app.get('/api/admin/issues', authMiddleware, requireTermsAccepted, requireAdmin, async (req, res) => {
    try {
        const statusFilter = req.query.status && req.query.status !== 'all' ? String(req.query.status) : null;
        if (isMongoConnected) {
            const filter = statusFilter ? { status: statusFilter } : {};
            const [items, allItems] = await Promise.all([
                IssueReport.find(filter).populate('userId', 'name email').sort({ createdAt: -1 }),
                IssueReport.find().select('status')
            ]);
            const counts = {
                open: allItems.filter((i) => i.status === 'open').length,
                inProgress: allItems.filter((i) => i.status === 'in-progress').length,
                resolved: allItems.filter((i) => i.status === 'resolved').length
            };
            return res.json({ success: true, count: items.length, counts, data: items.map((i) => serializeIssue(i)) });
        }
        const userMap = new Map(inMemoryUsers.map((u) => [u.id, { name: u.name, email: u.email }]));
        const items = statusFilter ? inMemoryIssues.filter((i) => i.status === statusFilter) : inMemoryIssues;
        const counts = {
            open: inMemoryIssues.filter((i) => i.status === 'open').length,
            inProgress: inMemoryIssues.filter((i) => i.status === 'in-progress').length,
            resolved: inMemoryIssues.filter((i) => i.status === 'resolved').length
        };
        return res.json({
            success: true,
            count: items.length,
            counts,
            data: items.map((i) => serializeIssue(i, userMap.get(i.userId) || { name: 'Deleted User', email: '' }))
        });
    } catch (err) {
        logger.error('Admin list issues error', { error: err.message });
        return res.status(500).json({ success: false, message: 'Failed to load issue reports.' });
    }
});

app.patch('/api/admin/issues/:id/status', authMiddleware, requireTermsAccepted, requireAdmin, async (req, res) => {
    try {
        const { id } = req.params;
        const parsed = adminUpdateIssueStatusSchema.safeParse(req.body);
        if (!parsed.success) {
            return res.status(400).json({ success: false, message: formatZodError(parsed.error) });
        }
        if (isMongoConnected) {
            if (!mongoose.Types.ObjectId.isValid(id)) {
                return res.status(404).json({ success: false, message: 'Issue report not found.' });
            }
            const updated = await IssueReport.findByIdAndUpdate(
                id,
                { status: parsed.data.status },
                { new: true }
            ).populate('userId', 'name email');
            if (!updated) return res.status(404).json({ success: false, message: 'Issue report not found.' });
            return res.json({ success: true, message: `Marked issue as ${updated.status}.`, data: serializeIssue(updated) });
        }
        const issue = inMemoryIssues.find((i) => i.id === id);
        if (!issue) return res.status(404).json({ success: false, message: 'Issue report not found.' });
        issue.status = parsed.data.status;
        issue.updatedAt = new Date();
        return res.json({ success: true, message: `Marked issue as ${issue.status}.`, data: serializeIssue(issue) });
    } catch (err) {
        logger.error('Admin update issue status error', { error: err.message });
        return res.status(500).json({ success: false, message: 'Failed to update issue status.' });
    }
});

app.delete('/api/admin/issues/:id', authMiddleware, requireTermsAccepted, requireAdmin, async (req, res) => {
    try {
        const { id } = req.params;
        if (isMongoConnected) {
            if (!mongoose.Types.ObjectId.isValid(id)) {
                return res.status(404).json({ success: false, message: 'Issue report not found.' });
            }
            const deleted = await IssueReport.findByIdAndDelete(id);
            if (!deleted) return res.status(404).json({ success: false, message: 'Issue report not found.' });
            return res.json({ success: true, message: 'Issue report deleted.' });
        }
        const idx = inMemoryIssues.findIndex((i) => i.id === id);
        if (idx === -1) return res.status(404).json({ success: false, message: 'Issue report not found.' });
        inMemoryIssues.splice(idx, 1);
        return res.json({ success: true, message: 'Issue report deleted.' });
    } catch (err) {
        logger.error('Admin delete issue error', { error: err.message });
        return res.status(500).json({ success: false, message: 'Failed to delete issue report.' });
    }
});

// Admin Feedback Viewer
app.get('/api/admin/feedback', authMiddleware, requireTermsAccepted, requireAdmin, async (req, res) => {
    try {
        let items;
        if (isMongoConnected) {
            const docs = await Feedback.find().populate('userId', 'name email').sort({ createdAt: -1 });
            items = docs.map((d) => serializeFeedback(d));
        } else {
            const userMap = new Map(inMemoryUsers.map((u) => [u.id, { name: u.name, email: u.email }]));
            items = inMemoryFeedback.map((d) => serializeFeedback(d, userMap.get(d.userId) || { name: 'Deleted User', email: '' }));
        }
        const ratingCounts = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 };
        let sum = 0;
        for (const f of items) {
            sum += f.rating;
            if (ratingCounts[f.rating] !== undefined) ratingCounts[f.rating] += 1;
        }
        const avgRating = items.length > 0 ? Math.round((sum / items.length) * 10) / 10 : 0;
        return res.json({ success: true, count: items.length, avgRating, ratingCounts, data: items });
    } catch (err) {
        logger.error('Admin list feedback error', { error: err.message });
        return res.status(500).json({ success: false, message: 'Failed to load feedback.' });
    }
});

app.delete('/api/admin/feedback/:id', authMiddleware, requireTermsAccepted, requireAdmin, async (req, res) => {
    try {
        const { id } = req.params;
        if (isMongoConnected) {
            if (!mongoose.Types.ObjectId.isValid(id)) {
                return res.status(404).json({ success: false, message: 'Feedback not found.' });
            }
            const deleted = await Feedback.findByIdAndDelete(id);
            if (!deleted) return res.status(404).json({ success: false, message: 'Feedback not found.' });
            return res.json({ success: true, message: 'Feedback entry deleted.' });
        }
        const idx = inMemoryFeedback.findIndex((f) => f.id === id);
        if (idx === -1) return res.status(404).json({ success: false, message: 'Feedback not found.' });
        inMemoryFeedback.splice(idx, 1);
        return res.json({ success: true, message: 'Feedback entry deleted.' });
    } catch (err) {
        logger.error('Admin delete feedback error', { error: err.message });
        return res.status(500).json({ success: false, message: 'Failed to delete feedback.' });
    }
});

// Explicit 404 for unknown API routes (Express 5 compatible)
app.use('/api', (req, res) => {
    res.status(404).json({ success: false, message: 'API route not found.' });
});

// --- 12. SPA Fallback (Local Dev Only, Express 5 compatible) ---
if (!isProduction) {
    app.use((req, res, next) => {
        if (req.method === 'GET' && !req.path.startsWith('/api')) {
            return res.sendFile(path.join(frontendDir, 'index.html'));
        }
        return next();
    });
}

// --- 13. Global Error Handler ---
app.use((err, req, res, next) => {
    logger.error('Unhandled server error', { path: req.path, method: req.method, error: err.message });
    if (err.message === 'Origin not allowed by CORS policy.') {
        return res.status(403).json({ success: false, message: err.message });
    }
    if (err instanceof multer.MulterError || (err.message && err.message.includes('Invalid file format'))) {
        return res.status(400).json({ success: false, message: err.message || 'Invalid file upload.' });
    }
    return res.status(500).json({ success: false, message: 'Internal Server Error.' });
});

// --- 14. Server Start ---
if (require.main === module) {
    app.listen(PORT, () => {
        console.log(`🚀 Happy Moments & Events API running on http://localhost:${PORT}`);
    });
}

module.exports = app;
