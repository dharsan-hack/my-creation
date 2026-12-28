const crypto = require('crypto');
const path = require('path');

const ALLOWED_MIME_TYPES = [
    'image/jpeg',
    'image/png',
    'image/gif',
    'image/webp',
    'image/avif',
    'video/mp4',
    'video/webm',
    'video/quicktime',
    'audio/mpeg',
    'audio/wav',
    'audio/mp3',
    'audio/ogg',
    'application/pdf'
];

function determineMediaType(mimetype, filename = '') {
    const type = String(mimetype || '').toLowerCase();
    if (type.startsWith('image/')) return 'image';
    if (type.startsWith('video/')) return 'video';
    if (type.startsWith('audio/')) return 'audio';
    if (type === 'application/pdf') return 'document';

    const ext = path.extname(filename).toLowerCase();
    if (['.jpg', '.jpeg', '.png', '.gif', '.webp', '.avif'].includes(ext)) return 'image';
    if (['.mp4', '.webm', '.mov', '.m4v'].includes(ext)) return 'video';
    if (['.mp3', '.wav', '.ogg', '.aac', '.m4a'].includes(ext)) return 'audio';
    return 'document';
}

function sanitizeFilename(filename) {
    const base = path.basename(String(filename || 'file'));
    const ext = path.extname(base).toLowerCase().replace(/[^a-z0-9.]/g, '');
    const stem = path
        .basename(base, path.extname(base))
        .toLowerCase()
        .replace(/[^a-z0-9-_]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 60) || 'memory';
    return `${stem}${ext}`;
}

function getCloudinaryConfig() {
    const cloudName = (process.env.CLOUDINARY_CLOUD_NAME || '').trim();
    const uploadPreset = (process.env.CLOUDINARY_UPLOAD_PRESET || '').trim();
    const enabled = Boolean(cloudName && uploadPreset);
    return {
        enabled,
        cloudName: enabled ? cloudName : '',
        uploadPreset: enabled ? uploadPreset : ''
    };
}

function getR2Config() {
    const accountId = (process.env.R2_ACCOUNT_ID || '').trim();
    const accessKeyId = (process.env.R2_ACCESS_KEY_ID || '').trim();
    const secretAccessKey = (process.env.R2_SECRET_ACCESS_KEY || '').trim();
    const bucketName = (process.env.R2_BUCKET_NAME || '').trim();
    const publicBaseUrl = (process.env.R2_PUBLIC_URL || '').trim().replace(/\/$/, '');
    const enabled = Boolean(accountId && accessKeyId && secretAccessKey && bucketName && publicBaseUrl);
    return {
        enabled,
        accountId,
        accessKeyId,
        secretAccessKey,
        bucketName,
        publicBaseUrl
    };
}

async function createR2PresignedUpload({ userId, filename, contentType }) {
    const cfg = getR2Config();
    if (!cfg.enabled) {
        const err = new Error('Cloudflare R2 is not configured on this server.');
        err.statusCode = 503;
        throw err;
    }

    if (!ALLOWED_MIME_TYPES.includes(contentType.toLowerCase())) {
        const err = new Error('Unsupported file type. Allowed: images, videos, audio, and PDFs.');
        err.statusCode = 400;
        throw err;
    }

    let S3Client, PutObjectCommand, getSignedUrl;
    try {
        ({ S3Client, PutObjectCommand } = require('@aws-sdk/client-s3'));
        ({ getSignedUrl } = require('@aws-sdk/s3-request-presigner'));
    } catch (e) {
        const err = new Error('AWS SDK packages for R2 are not installed. Run npm install in backend.');
        err.statusCode = 503;
        throw err;
    }

    const safeName = sanitizeFilename(filename);
    const key = `users/${userId}/${Date.now()}-${crypto.randomBytes(6).toString('hex')}-${safeName}`;

    const client = new S3Client({
        region: 'auto',
        endpoint: `https://${cfg.accountId}.r2.cloudflarestorage.com`,
        credentials: {
            accessKeyId: cfg.accessKeyId,
            secretAccessKey: cfg.secretAccessKey
        }
    });

    const command = new PutObjectCommand({
        Bucket: cfg.bucketName,
        Key: key,
        ContentType: contentType
    });

    const uploadUrl = await getSignedUrl(client, command, { expiresIn: 600 });
    const publicUrl = `${cfg.publicBaseUrl}/${key}`;

    return {
        uploadUrl,
        publicUrl,
        publicId: key,
        mediaType: determineMediaType(contentType, safeName),
        provider: 'r2',
        filename: safeName
    };
}

async function deleteCloudinaryAsset(publicId, mediaType) {
    const cloudName = (process.env.CLOUDINARY_CLOUD_NAME || '').trim();
    const apiKey = (process.env.CLOUDINARY_API_KEY || '').trim();
    const apiSecret = (process.env.CLOUDINARY_API_SECRET || '').trim();
    if (!cloudName || !apiKey || !apiSecret || !publicId) return false;

    const timestamp = Math.floor(Date.now() / 1000);
    const resourceType = mediaType === 'video' || mediaType === 'audio' ? 'video' : (mediaType === 'document' ? 'raw' : 'image');
    const signatureBase = `public_id=${publicId}&timestamp=${timestamp}${apiSecret}`;
    const signature = crypto.createHash('sha1').update(signatureBase).digest('hex');

    const body = new URLSearchParams({
        public_id: publicId,
        timestamp: String(timestamp),
        api_key: apiKey,
        signature
    });

    const response = await fetch(`https://api.cloudinary.com/v1_1/${encodeURIComponent(cloudName)}/${resourceType}/destroy`, {
        method: 'POST',
        body
    });
    return response.ok;
}

module.exports = {
    ALLOWED_MIME_TYPES,
    determineMediaType,
    sanitizeFilename,
    getCloudinaryConfig,
    getR2Config,
    createR2PresignedUpload,
    deleteCloudinaryAsset
};
