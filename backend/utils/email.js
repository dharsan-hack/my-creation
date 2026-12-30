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

async function sendIssueReportEmail({ to, reporterName, reporterEmail, reporterId, issueId, issueName, description, createdAt }) {
    const { transporter, from, reason } = await getTransporter();
    if (!transporter || !to) return { sent: false, reason: reason || 'missing_admin_email' };

    const when = new Date(createdAt || Date.now()).toLocaleString('en-IN', {
        dateStyle: 'medium',
        timeStyle: 'short',
        timeZone: process.env.APP_TIMEZONE || 'Asia/Kolkata'
    });

    await transporter.sendMail({
        from,
        to,
        replyTo: reporterEmail || undefined,
        subject: `[Issue Report] ${issueName} — Happy Moments`,
        text: [
            `New Issue Reported on Happy Moments & Events`,
            ``,
            `Issue ID: ${issueId}`,
            `Reported At: ${when} (${new Date(createdAt || Date.now()).toISOString()})`,
            `Raised By: ${reporterName} <${reporterEmail}> (ID: ${reporterId})`,
            `Issue Name: ${issueName}`,
            ``,
            `Description:`,
            `${description}`
        ].join('\n'),
        html: `
            <div style="font-family: Arial, sans-serif; line-height: 1.6; color: #111827; max-width: 600px;">
                <h2 style="color: #dc2626; margin-bottom: 4px;">New Issue Report</h2>
                <p style="font-size: 13px; color: #6b7280; margin-top: 0;">Happy Moments &amp; Events</p>
                <table style="width: 100%; border-collapse: collapse; font-size: 13px; background: #f9fafb; border-radius: 8px; overflow: hidden; margin: 14px 0;">
                    <tr><td style="padding: 8px 12px; font-weight: bold; color: #374151; width: 130px;">Raised By</td><td style="padding: 8px 12px;">${escapeHtml(reporterName)} (${escapeHtml(reporterEmail)})</td></tr>
                    <tr><td style="padding: 8px 12px; font-weight: bold; color: #374151;">User ID</td><td style="padding: 8px 12px; font-family: monospace;">${escapeHtml(reporterId)}</td></tr>
                    <tr><td style="padding: 8px 12px; font-weight: bold; color: #374151;">When</td><td style="padding: 8px 12px;">${escapeHtml(when)}</td></tr>
                    <tr><td style="padding: 8px 12px; font-weight: bold; color: #374151;">Issue ID</td><td style="padding: 8px 12px; font-family: monospace;">${escapeHtml(issueId)}</td></tr>
                    <tr><td style="padding: 8px 12px; font-weight: bold; color: #374151;">Issue Name</td><td style="padding: 8px 12px; font-weight: bold; color: #111827;">${escapeHtml(issueName)}</td></tr>
                </table>
                <div style="padding: 12px 14px; background: #fef2f2; border-left: 4px solid #dc2626; border-radius: 6px; font-size: 14px; white-space: pre-wrap;">${escapeHtml(description)}</div>
                <p style="font-size: 12px; color: #6b7280; margin-top: 14px;">Tip: Click <strong>Reply</strong> to email ${escapeHtml(reporterName)} directly.</p>
            </div>
        `
    });
    return { sent: true };
}

async function sendFeedbackEmail({ to, userName, userEmail, userId, rating, suggestions, improvements, requestedFeatures, eventCountAtSubmit, createdAt }) {
    const { transporter, from, reason } = await getTransporter();
    if (!transporter || !to) return { sent: false, reason: reason || 'missing_admin_email' };

    const when = new Date(createdAt || Date.now()).toLocaleString('en-IN', {
        dateStyle: 'medium',
        timeStyle: 'short',
        timeZone: process.env.APP_TIMEZONE || 'Asia/Kolkata'
    });
    const starText = '★'.repeat(rating) + '☆'.repeat(Math.max(0, 5 - rating));

    await transporter.sendMail({
        from,
        to,
        replyTo: userEmail || undefined,
        subject: `[Feedback ${rating}/5 ★] from ${userName} — Happy Moments`,
        text: [
            `New User Feedback on Happy Moments & Events`,
            ``,
            `From: ${userName} <${userEmail}> (ID: ${userId})`,
            `When: ${when}`,
            `Events Posted: ${eventCountAtSubmit}`,
            `Rating: ${starText} (${rating}/5)`,
            `Suggestions: ${suggestions || '-'}`,
            `Improvements: ${improvements || '-'}`,
            `Requested Features: ${requestedFeatures || '-'}`
        ].join('\n'),
        html: `
            <div style="font-family: Arial, sans-serif; line-height: 1.6; color: #111827; max-width: 600px;">
                <h2 style="color: #4f46e5; margin-bottom: 4px;">New User Feedback</h2>
                <p style="font-size: 13px; color: #6b7280; margin-top: 0;">Happy Moments &amp; Events</p>
                <table style="width: 100%; border-collapse: collapse; font-size: 13px; background: #f9fafb; border-radius: 8px; overflow: hidden; margin: 14px 0;">
                    <tr><td style="padding: 8px 12px; font-weight: bold; color: #374151; width: 140px;">Submitted By</td><td style="padding: 8px 12px;">${escapeHtml(userName)} (${escapeHtml(userEmail)})</td></tr>
                    <tr><td style="padding: 8px 12px; font-weight: bold; color: #374151;">When</td><td style="padding: 8px 12px;">${escapeHtml(when)}</td></tr>
                    <tr><td style="padding: 8px 12px; font-weight: bold; color: #374151;">Rating</td><td style="padding: 8px 12px; font-size: 16px; color: #d97706;">${starText} <strong>(${rating}/5)</strong></td></tr>
                    <tr><td style="padding: 8px 12px; font-weight: bold; color: #374151;">Events Posted</td><td style="padding: 8px 12px;">${Number(eventCountAtSubmit || 0)}</td></tr>
                </table>
                <div style="font-size: 13px; space-y: 8px;">
                    <p><strong>Suggestions:</strong><br/>${escapeHtml(suggestions || '—')}</p>
                    <p><strong>Improvements Needed:</strong><br/>${escapeHtml(improvements || '—')}</p>
                    <p><strong>Requested Features:</strong><br/>${escapeHtml(requestedFeatures || '—')}</p>
                </div>
                <p style="font-size: 12px; color: #6b7280; margin-top: 14px;">Tip: Click <strong>Reply</strong> to respond to ${escapeHtml(userName)} directly.</p>
            </div>
        `
    });
    return { sent: true };
}

module.exports = {
    sendPasswordResetEmail,
    sendVerificationEmail,
    sendIssueReportEmail,
    sendFeedbackEmail
};
