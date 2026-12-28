const fs = require('fs');
const path = require('path');

const MAX_BUFFER = 100;
const recentLogs = [];
const isServerless = Boolean(process.env.VERCEL || process.env.AWS_LAMBDA_FUNCTION_NAME);
const logsDir = path.join(__dirname, '../logs');

if (!isServerless) {
    try {
        if (!fs.existsSync(logsDir)) {
            fs.mkdirSync(logsDir, { recursive: true });
        }
    } catch (err) {
        // Fallback to stdout + memory buffer only
    }
}

function redactMeta(meta) {
    if (!meta || typeof meta !== 'object') return undefined;
    const blocked = /password|token|secret|cookie|authorization/i;
    const out = {};
    for (const [k, v] of Object.entries(meta)) {
        out[k] = blocked.test(k) ? '[REDACTED]' : v;
    }
    return out;
}

function record(level, message, meta) {
    const entry = {
        timestamp: new Date().toISOString(),
        level,
        message: String(message || ''),
        ...(meta ? { meta: redactMeta(meta) } : {})
    };

    recentLogs.unshift(entry);
    if (recentLogs.length > MAX_BUFFER) {
        recentLogs.length = MAX_BUFFER;
    }

    const line = JSON.stringify(entry);
    if (level === 'error') console.error(line);
    else if (level === 'warn') console.warn(line);
    else console.log(line);

    if (!isServerless && level === 'error') {
        try {
            const file = path.join(logsDir, `error-${entry.timestamp.slice(0, 10)}.log`);
            fs.appendFile(file, line + '\n', () => {});
        } catch (err) {
            // Never crash app due to logging failure
        }
    }
    return entry;
}

function getRecentLogs(limit = 50, level = null) {
    const filtered = level ? recentLogs.filter((l) => l.level === level) : recentLogs;
    return filtered.slice(0, Math.min(Math.max(1, Number(limit) || 50), MAX_BUFFER));
}

function getErrorCountSince(msAgo = 24 * 60 * 60 * 1000) {
    const cutoff = Date.now() - msAgo;
    return recentLogs.filter(
        (l) => l.level === 'error' && new Date(l.timestamp).getTime() >= cutoff
    ).length;
}

module.exports = {
    info: (msg, meta) => record('info', msg, meta),
    warn: (msg, meta) => record('warn', msg, meta),
    error: (msg, meta) => record('error', msg, meta),
    getRecentLogs,
    getErrorCountSince
};
