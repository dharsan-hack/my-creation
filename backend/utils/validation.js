const { z } = require('zod');
const { EVENT_CATEGORIES, MEDIA_TYPES } = require('../models/Event');

const registerSchema = z.object({
    name: z
        .string()
        .trim()
        .min(2, 'Name must be at least 2 characters long.')
        .max(80, 'Name cannot exceed 80 characters.'),
    email: z
        .string()
        .trim()
        .toLowerCase()
        .email('Please enter a valid email address.')
        .max(160, 'Email address is too long.'),
    password: z
        .string()
        .min(6, 'Password must be at least 6 characters long.')
        .max(128, 'Password cannot exceed 128 characters.'),
    acceptedTerms: z
        .boolean()
        .refine((v) => v === true, 'You must agree to the Privacy Policy and Terms of Service to create an account.')
});

const loginSchema = z.object({
    email: z
        .string()
        .trim()
        .toLowerCase()
        .email('Please enter a valid email address.'),
    password: z.string().min(1, 'Password is required.').max(128)
});

const forgotPasswordSchema = z.object({
    email: z
        .string()
        .trim()
        .toLowerCase()
        .email('Please enter a valid email address.')
});

const resetPasswordSchema = z.object({
    token: z.string().trim().min(16, 'Invalid reset token.'),
    newPassword: z
        .string()
        .min(6, 'New password must be at least 6 characters long.')
        .max(128, 'New password cannot exceed 128 characters.')
});

const verifyEmailSchema = z
    .object({
        token: z.string().trim().min(16, 'Invalid verification token.').optional(),
        code: z.string().trim().regex(/^\d{6}$/, 'Enter the 6-digit verification code.').optional()
    })
    .refine((data) => Boolean(data.token || data.code), {
        message: 'Please provide a 6-digit code or verification token.'
    });

const totpCodeSchema = z.object({
    code: z.string().trim().regex(/^\d{6}$/, 'Enter the 6-digit authenticator code.')
});

const totpLoginVerifySchema = z.object({
    challengeToken: z.string().trim().min(16, 'Invalid 2FA session challenge.'),
    code: z.string().trim().regex(/^\d{6}$/, 'Enter the 6-digit authenticator code.')
});

const deleteAccountSchema = z.object({
    password: z.string().min(1, 'Please enter your current password to confirm account deletion.').max(128)
});

const acceptTermsSchema = z.object({
    acceptedTerms: z
        .boolean()
        .refine((v) => v === true, 'Please check the box to agree to the Privacy Policy and Terms of Service.')
});

const safeUrlSchema = z
    .string()
    .trim()
    .min(1, 'Media URL is required.')
    .refine(
        (value) =>
            /^https?:\/\//i.test(value) ||
            /^\/uploads\/[a-zA-Z0-9._-]+$/.test(value),
        'Media URL must be an http(s) URL or a valid local upload path.'
    );

const mediaItemSchema = z.object({
    url: safeUrlSchema,
    publicId: z.string().trim().max(300).optional().default(''),
    mediaType: z.enum(MEDIA_TYPES).optional().default('image'),
    filename: z.string().trim().max(260).optional().default(''),
    provider: z
        .enum(['cloudinary', 'r2', 'local', 'external'])
        .optional()
        .default('external'),
    bytes: z.number().nonnegative().optional().default(0),
    format: z.string().trim().max(20).optional().default('')
});

const tagsInputSchema = z
    .union([z.array(z.string().trim().max(40)), z.string()])
    .transform((val) => {
        const raw = Array.isArray(val) ? val : val.split(',');
        const cleaned = raw
            .map((t) => String(t).trim().replace(/^#+/, ''))
            .filter(Boolean);
        return [...new Set(cleaned)].slice(0, 20);
    });

const tagsSchema = tagsInputSchema.optional().default([]);
const tagsOptionalSchema = tagsInputSchema.optional();

const eventDateSchema = z
    .union([z.string(), z.date()])
    .refine((val) => !Number.isNaN(new Date(val).getTime()), 'Please provide a valid event date.')
    .transform((val) => new Date(val));

const eventCreateSchema = z.object({
    title: z
        .string()
        .trim()
        .min(1, 'Event title is required.')
        .max(140, 'Event title cannot exceed 140 characters.'),
    category: z.enum(EVENT_CATEGORIES).optional().default('Festival'),
    eventDate: eventDateSchema,
    location: z.string().trim().max(160).optional().default(''),
    mood: z.string().trim().max(40).optional().default(''),
    tags: tagsSchema,
    description: z.string().trim().max(2000).optional().default(''),
    media: z.array(mediaItemSchema).max(30, 'Maximum 30 media items per event.').optional().default([])
});

const eventUpdateSchema = z
    .object({
        title: z
            .string()
            .trim()
            .min(1, 'Event title cannot be empty.')
            .max(140, 'Event title cannot exceed 140 characters.')
            .optional(),
        category: z.enum(EVENT_CATEGORIES).optional(),
        eventDate: eventDateSchema.optional(),
        location: z.string().trim().max(160).optional(),
        mood: z.string().trim().max(40).optional(),
        tags: tagsOptionalSchema,
        description: z.string().trim().max(2000).optional(),
        media: z.array(mediaItemSchema).max(30, 'Maximum 30 media items per event.').optional()
    })
    .refine((data) => Object.keys(data).length > 0, {
        message: 'At least one field must be provided for update.'
    });

const r2PresignSchema = z.object({
    filename: z.string().trim().min(1, 'Filename is required.').max(200),
    contentType: z.string().trim().min(1, 'Content type is required.').max(120),
    fileSize: z.number().positive().max(200 * 1024 * 1024, 'File size exceeds 200 MB limit.').optional()
});

const adminUpdateRoleSchema = z.object({
    role: z.enum(['user', 'admin'])
});

const adminUpdateStatusSchema = z.object({
    isActive: z.boolean()
});

const issueReportSchema = z.object({
    issueName: z
        .string()
        .trim()
        .min(2, 'Issue name must be at least 2 characters long.')
        .max(140, 'Issue name cannot exceed 140 characters.'),
    description: z
        .string()
        .trim()
        .min(5, 'Please describe your issue (at least 5 characters).')
        .max(2000, 'Issue description cannot exceed 2000 characters.')
});

const adminUpdateIssueStatusSchema = z.object({
    status: z.enum(['open', 'in-progress', 'resolved'])
});

const feedbackSchema = z.object({
    rating: z
        .number({ invalid_type_error: 'Please select a star rating from 1 to 5.' })
        .int('Rating must be a whole number.')
        .min(1, 'Rating must be between 1 and 5.')
        .max(5, 'Rating must be between 1 and 5.'),
    suggestions: z.string().trim().max(1000, 'Suggestions cannot exceed 1000 characters.').optional().default(''),
    improvements: z.string().trim().max(1000, 'Improvements cannot exceed 1000 characters.').optional().default(''),
    requestedFeatures: z.string().trim().max(1000, 'Feature requests cannot exceed 1000 characters.').optional().default('')
});

function formatZodError(err) {
    if (!err || !err.issues || err.issues.length === 0) {
        return 'Invalid request payload.';
    }
    return err.issues[0].message;
}

function escapeRegex(str) {
    return String(str).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

module.exports = {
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
};
