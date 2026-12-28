function escapeHtml(str) {
    return String(str)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');
}

async function getTransporter() {
    const host = (process.env.SMTP_HOST || '').trim();
    const user = (process.env.SMTP_USER || '').trim();
    const pass = (process.env.SMTP_PASS || '').trim();
    const port = Number(process.env.SMTP_PORT || 587);
    const from = (process.env.SMTP_FROM || user || 'noreply@happymoments.app').trim();

    if (!host || !user || !pass) {
        return { transporter: null, from, reason: 'smtp_not_configured' };
    }

    let nodemailer;
    try {
        nodemailer = require('nodemailer');
    } catch (err) {
        console.warn('SMTP env vars are set, but nodemailer is not installed.');
        return { transporter: null, from, reason: 'nodemailer_missing' };
    }

    const transporter = nodemailer.createTransport({
        host,
        port,
        secure: port === 465,
        auth: { user, pass }
    });
    return { transporter, from, reason: null };
}

async function sendPasswordResetEmail({ to, name, resetUrl }) {
    const { transporter, from, reason } = await getTransporter();
    if (!transporter) return { sent: false, reason };

    await transporter.sendMail({
        from,
        to,
        subject: 'Reset your Happy Moments password',
        text: `Hi ${name || 'there'},\n\nUse this link to reset your password (expires in 30 minutes):\n${resetUrl}\n\nIf you did not request this, you can safely ignore this email.`,
        html: `
            <div style="font-family: Arial, sans-serif; line-height: 1.6; color: #111827;">
                <h2 style="color: #4f46e5;">Happy Moments &amp; Events</h2>
                <p>Hi ${escapeHtml(name || 'there')},</p>
                <p>We received a request to reset your password. Click the button below within 30 minutes:</p>
                <p><a href="${escapeHtml(resetUrl)}" style="display:inline-block;padding:10px 20px;background:#4f46e5;color:#fff;text-decoration:none;border-radius:8px;font-weight:bold;">Reset Password</a></p>
                <p style="font-size:12px;color:#6b7280;">If you did not request this, you can safely ignore this email.</p>
            </div>
        `
    });

    return { sent: true };
}

async function sendVerificationEmail({ to, name, verifyUrl, otpCode }) {
    const { transporter, from, reason } = await getTransporter();
    if (!transporter) return { sent: false, reason };

    const codeText = otpCode ? `\nYour 6-digit verification code: ${otpCode}\n` : '';
    const codeHtml = otpCode
        ? `<div style="margin:16px 0;padding:14px 20px;background:#eef2ff;border-radius:10px;text-align:center;">
                <div style="font-size:12px;color:#4f46e5;font-weight:bold;letter-spacing:1px;">YOUR 6-DIGIT VERIFICATION CODE</div>
                <div style="font-size:30px;font-weight:800;letter-spacing:8px;color:#111827;margin-top:4px;">${escapeHtml(otpCode)}</div>
           </div>`
        : '';

    await transporter.sendMail({
        from,
        to,
        subject: otpCode
            ? `${otpCode} is your Happy Moments verification code`
            : 'Verify your Happy Moments email address',
        text: `Hi ${name || 'there'},\n\nWelcome to Happy Moments & Events!${codeText}\nOr verify using this link (expires in 24 hours):\n${verifyUrl}\n\nIf you did not create this account, you can ignore this email.`,
        html: `
            <div style="font-family: Arial, sans-serif; line-height: 1.6; color: #111827;">
                <h2 style="color: #4f46e5;">Welcome to Happy Moments &amp; Events!</h2>
                <p>Hi ${escapeHtml(name || 'there')},</p>
                <p>Thanks for joining. Enter this 6-digit code in the app (expires in 15 minutes) or click the button below:</p>
                ${codeHtml}
                <p><a href="${escapeHtml(verifyUrl)}" style="display:inline-block;padding:10px 20px;background:#4f46e5;color:#fff;text-decoration:none;border-radius:8px;font-weight:bold;">Verify Email</a></p>
                <p style="font-size:12px;color:#6b7280;">If you did not create this account, you can safely ignore this email.</p>
            </div>
        `
    });

    return { sent: true };
}

module.exports = { sendPasswordResetEmail, sendVerificationEmail };
