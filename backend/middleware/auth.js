const jwt = require('jsonwebtoken');

const COOKIE_NAME = 'event_vault_token';

function createAuthMiddleware(getJwtSecret, loadUserById) {
    return async function authMiddleware(req, res, next) {
        const cookieToken = req.cookies && req.cookies[COOKIE_NAME];
        let token = cookieToken || null;

        // Also allow Bearer header for CLI/API clients; browsers use HttpOnly cookies exclusively.
        if (!token && req.headers.authorization && req.headers.authorization.startsWith('Bearer ')) {
            token = req.headers.authorization.split(' ')[1];
        }

        if (!token) {
            return res.status(401).json({
                success: false,
                message: 'Authentication required. Please log in to access your vault.'
            });
        }

        const secret = getJwtSecret();
        if (!secret) {
            return res.status(500).json({
                success: false,
                message: 'Server authentication is not properly configured.'
            });
        }

        try {
            const decoded = jwt.verify(token, secret);
            if (!decoded || !decoded.id) {
                return res.status(401).json({
                    success: false,
                    message: 'Invalid authentication token. Please log in again.'
                });
            }

            // Always fetch fresh role & active status so suspension/role changes take effect immediately.
            if (typeof loadUserById === 'function') {
                const user = await loadUserById(String(decoded.id));
                if (!user) {
                    return res.status(401).json({
                        success: false,
                        message: 'Account no longer exists. Please log in again.'
                    });
                }
                if (user.isActive === false) {
                    return res.status(403).json({
                        success: false,
                        message: 'Your account has been suspended by an administrator.'
                    });
                }
                req.user = {
                    id: String(user._id || user.id),
                    name: user.name || '',
                    email: user.email || '',
                    role: user.role === 'admin' ? 'admin' : 'user',
                    isActive: user.isActive !== false,
                    acceptedTermsAt: user.acceptedTermsAt || null
                };
            } else {
                req.user = {
                    id: String(decoded.id),
                    name: decoded.name || '',
                    email: decoded.email || '',
                    role: decoded.role === 'admin' ? 'admin' : 'user',
                    isActive: true,
                    acceptedTermsAt: null
                };
            }

            return next();
        } catch (err) {
            return res.status(401).json({
                success: false,
                message: 'Session expired or invalid. Please log in again.'
            });
        }
    };
}

function requireTermsAccepted(req, res, next) {
    if (!req.user || !req.user.acceptedTermsAt) {
        return res.status(403).json({
            success: false,
            code: 'TERMS_REQUIRED',
            message: 'You must accept the Privacy Policy and Terms of Service before using the application.'
        });
    }
    return next();
}

function requireAdmin(req, res, next) {
    if (!req.user || req.user.role !== 'admin') {
        return res.status(403).json({
            success: false,
            message: 'Admin privileges are required to access this resource.'
        });
    }
    return next();
}

function getCookieOptions({ isProduction, isCrossOrigin }) {
    return {
        httpOnly: true,
        secure: isProduction,
        sameSite: isProduction && isCrossOrigin ? 'none' : 'lax',
        path: '/',
        maxAge: 7 * 24 * 60 * 60 * 1000 // 7 days
    };
}

module.exports = {
    COOKIE_NAME,
    createAuthMiddleware,
    requireTermsAccepted,
    requireAdmin,
    getCookieOptions
};
