/* ==========================================================================
   HAPPY MOMENTS & EVENTS — Client Application
   - HttpOnly cookie sessions (no JWT in localStorage)
   - Strict private vault per user
   - Direct Cloudinary & Cloudflare R2 multi-file uploads (+ local fallback)
   - Chronological Timeline, Grid, and List views with Year/Mood/Type/Search
   ========================================================================== */

document.addEventListener('DOMContentLoaded', () => {
    const API_BASE_URL = (window.EVENT_API_URL || '').replace(/\/$/, '');

    const CATEGORIES = [
        { value: 'All', label: 'All Moments', icon: 'fa-layer-group' },
        { value: 'Festival', label: 'Festivals', icon: 'fa-fire-flame-curved' },
        { value: 'Birthday', label: 'Birthdays', icon: 'fa-cake-candles' },
        { value: 'Milestone', label: 'Milestones', icon: 'fa-graduation-cap' },
        { value: 'Celebration', label: 'Celebrations', icon: 'fa-champagne-glasses' },
        { value: 'Travel', label: 'Travel', icon: 'fa-plane' },
        { value: 'Family', label: 'Family', icon: 'fa-house-chimney-heart' },
        { value: 'Concert', label: 'Concerts', icon: 'fa-music' },
        { value: 'Conference', label: 'Conferences', icon: 'fa-briefcase' },
        { value: 'Sports', label: 'Sports', icon: 'fa-trophy' },
        { value: 'Personal', label: 'Personal', icon: 'fa-heart' },
        { value: 'Other', label: 'Other', icon: 'fa-folder-open' }
    ];

    const state = {
        user: null,
        events: [],
        years: [],
        stats: { totalEvents: 0, totalMedia: 0, totalCategories: 0, yearsCovered: 0 },
        mediaProviders: {
            cloudinary: { enabled: false, cloudName: '', uploadPreset: '' },
            r2: { enabled: false },
            local: { enabled: true }
        },
        filters: {
            category: 'All',
            year: 'All',
            mood: 'All',
            sort: 'newest',
            search: ''
        },
        viewMode: 'timeline', // 'timeline' | 'grid' | 'list'
        existingMedia: [],
        queuedFiles: [],
        lightboxEvent: null,
        lightboxIndex: 0,
        lightboxIsAdmin: false,
        editingIsAdmin: false,
        adminMode: false,
        guestScreen: 'home', // 'home' | 'auth'
        totpChallengeToken: null,
        adminTab: 'users',
        adminUsers: [],
        adminEvents: [],
        selectedFeedbackRating: 0
    };

    // --- DOM References ---
    const el = (id) => document.getElementById(id);

    const homeView = el('home-view');
    const authGateView = el('auth-gate-view');
    const vaultDashboardView = el('vault-dashboard-view');
    const adminPanelView = el('admin-panel-view');
    const headerSearchWrap = el('header-search-wrap');
    const authGuestControls = el('auth-guest-controls');
    const authUserControls = el('auth-user-controls');
    const toggleAdminBtn = el('toggle-admin-btn');
    const toggleAdminLabel = el('toggle-admin-label');
    const headerRoleBadge = el('header-role-badge');
    const headerUserName = el('header-user-name');
    const userAvatarInitials = el('user-avatar-initials');
    const dashboardGreeting = el('dashboard-greeting');
    const dashboardUserName = el('dashboard-user-name');
    const uploadProviderLabel = el('upload-provider-label');
    const uploadHintText = el('upload-hint-text');

    // Admin elements
    const adminGreeting = el('admin-greeting');
    const adminName = el('admin-name');
    const adminSummaryLine = el('admin-summary-line');
    const adminAppStatusPill = el('admin-app-status-pill');
    const adminAppStatusDot = el('admin-app-status-dot');
    const adminAppStatusText = el('admin-app-status-text');
    const adminUserGrowthBadge = el('admin-user-growth-badge');
    const adminEventGrowthBadge = el('admin-event-growth-badge');
    const adminStatUsers = el('admin-stat-users');
    const adminStatUsersSub = el('admin-stat-users-sub');
    const adminStatNewUsers = el('admin-stat-new-users');
    const adminStatNewUsersSub = el('admin-stat-new-users-sub');
    const adminStatEvents = el('admin-stat-events');
    const adminStatEventsSub = el('admin-stat-events-sub');
    const adminStatMedia = el('admin-stat-media');
    const adminStatStorage = el('admin-stat-storage');
    const adminStatDb = el('admin-stat-db');
    const adminGrowthChart = el('admin-growth-chart');
    const adminHealthEnv = el('admin-health-env');
    const adminHealthUptime = el('admin-health-uptime');
    const adminHealthNode = el('admin-health-node');
    const adminHealthStorage = el('admin-health-storage');
    const adminCategoriesList = el('admin-categories-list');
    const adminTabUsers = el('admin-tab-users');
    const adminTabEvents = el('admin-tab-events');
    const adminTabIssues = el('admin-tab-issues');
    const adminTabFeedback = el('admin-tab-feedback');
    const adminTabLogs = el('admin-tab-logs');
    const adminUsersPanel = el('admin-users-panel');
    const adminEventsPanel = el('admin-events-panel');
    const adminIssuesPanel = el('admin-issues-panel');
    const adminFeedbackPanel = el('admin-feedback-panel');
    const adminLogsPanel = el('admin-logs-panel');
    const adminIssuesStatusFilter = el('admin-issues-status-filter');
    const adminIssuesSummary = el('admin-issues-summary');
    const adminIssuesList = el('admin-issues-list');
    const adminFeedbackSummary = el('admin-feedback-summary');
    const adminFeedbackAvg = el('admin-feedback-avg');
    const adminFeedbackList = el('admin-feedback-list');

    // Report Issue & Feedback elements
    const issueModal = el('issue-modal');
    const issueForm = el('issue-form');
    const issueNameInput = el('issue-name-input');
    const issueDescInput = el('issue-desc-input');
    const myIssuesWrap = el('my-issues-wrap');
    const myIssuesList = el('my-issues-list');
    const feedbackModal = el('feedback-modal');
    const feedbackForm = el('feedback-form');
    const feedbackMilestoneBanner = el('feedback-milestone-banner');
    const feedbackMilestoneText = el('feedback-milestone-text');
    const feedbackStars = el('feedback-stars');
    const feedbackRatingLabel = el('feedback-rating-label');
    const feedbackSuggestions = el('feedback-suggestions');
    const feedbackImprovements = el('feedback-improvements');
    const feedbackFeatures = el('feedback-features');
    const adminLogsLevelFilter = el('admin-logs-level-filter');
    const adminLogsList = el('admin-logs-list');
    const adminUserSearch = el('admin-user-search');
    const adminUsersCards = el('admin-users-cards');
    const adminUsersTbody = el('admin-users-tbody');
    const adminEventSearch = el('admin-event-search');
    const adminEventOwnerFilter = el('admin-event-owner-filter');
    const adminEventCategoryFilter = el('admin-event-category-filter');
    const adminEventsGrid = el('admin-events-grid');
    const adminEventsEmpty = el('admin-events-empty');
    const lbOwner = el('lb-owner');

    // Account, Verification & Privacy elements
    const verifyEmailBanner = el('verify-email-banner');
    const accountModal = el('account-modal');
    const accountName = el('account-name');
    const accountEmail = el('account-email');
    const accountRoleBadge = el('account-role-badge');
    const accountVerifyBadge = el('account-verify-badge');
    const accountVerifyBox = el('account-verify-box');
    const accountVerifyToken = el('account-verify-token');
    const account2faBadge = el('account-2fa-badge');
    const account2faSetupBtn = el('account-2fa-setup-btn');
    const account2faSetupBox = el('account-2fa-setup-box');
    const account2faSecret = el('account-2fa-secret');
    const account2faEnableCode = el('account-2fa-enable-code');
    const account2faDisableForm = el('account-2fa-disable-form');
    const account2faDisableCode = el('account-2fa-disable-code');
    const accountDeletePassword = el('account-delete-password');

    // Blocking Terms & Privacy Gate (only for logged-in users who have not accepted yet)
    const termsGateModal = el('terms-gate-modal');
    const termsGateCheckbox = el('terms-gate-checkbox');

    // Auth forms
    const gateTabLogin = el('gate-tab-login');
    const gateTabRegister = el('gate-tab-register');
    const loginForm = el('login-form');
    const registerForm = el('register-form');
    const forgotForm = el('forgot-form');
    const resetForm = el('reset-form');
    const totpLoginForm = el('totp-login-form');
    const totpLoginCode = el('totp-login-code');
    const authErrorAlert = el('auth-error-alert');
    const authSuccessAlert = el('auth-success-alert');

    // Filters & search
    const searchInput = el('search-input');
    const mobileSearchInput = el('mobile-search-input');
    const clearSearchBtn = el('clear-search-btn');
    const categoryContainer = el('category-filter-container');
    const yearFilter = el('year-filter');
    const moodFilter = el('mood-filter');
    const sortOrder = el('sort-order');
    const resultsCountText = el('results-count-text');
    const eventsContainer = el('events-container');
    const emptyState = el('empty-state');
    const loadingState = el('loading-state');

    // Stats
    const statTotalEvents = el('stat-total-events');
    const statTotalMedia = el('stat-total-media');
    const statCategories = el('stat-categories');
    const statYears = el('stat-years');

    // Event Modal
    const eventModal = el('event-modal');
    const eventModalTitle = el('event-modal-title');
    const eventForm = el('event-form');
    const dropZone = el('drop-zone');
    const mediaFileInput = el('media-file-input');
    const existingMediaPreview = el('existing-media-preview');
    const existingMediaGrid = el('existing-media-grid');
    const queuedMediaPreview = el('queued-media-preview');
    const queuedMediaGrid = el('queued-media-grid');
    const uploadProgressWrap = el('upload-progress-wrap');
    const uploadProgressLabel = el('upload-progress-label');
    const uploadProgressPct = el('upload-progress-pct');
    const uploadProgressBar = el('upload-progress-bar');

    // Lightbox
    const lightboxModal = el('lightbox-modal');
    const lbMediaStage = el('lb-media-stage');
    const lbThumbsStrip = el('lb-thumbs-strip');
    const lbPrevBtn = el('lb-prev-btn');
    const lbNextBtn = el('lb-next-btn');
    const lbCategory = el('lb-category');
    const lbMood = el('lb-mood');
    const lbTitle = el('lb-title');
    const lbDate = el('lb-date');
    const lbLocation = el('lb-location');
    const lbLocationWrap = el('lb-location-wrap');
    const lbDescription = el('lb-description');
    const lbTags = el('lb-tags');
    const lbDownloadBtn = el('lb-download-btn');

    const toastContainer = el('toast-container');

    // --- Helpers ---
    function apiUrl(endpoint) {
        return `${API_BASE_URL}${endpoint}`;
    }

    function resolveMediaUrl(url) {
        if (!url) return '';
        const clean = String(url).trim();
        if (/^https?:\/\//i.test(clean)) return clean;
        if (/^\/uploads\/[a-zA-Z0-9._-]+$/.test(clean)) return apiUrl(clean);
        return '';
    }

    async function apiFetch(endpoint, options = {}) {
        const fetchOpts = {
            credentials: 'include',
            ...options,
            headers: {
                ...(options.body instanceof FormData ? {} : { 'Content-Type': 'application/json' }),
                ...(options.headers || {})
            }
        };
        const res = await fetch(apiUrl(endpoint), fetchOpts);
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
            const err = new Error(data.message || `Request failed (${res.status})`);
            err.status = res.status;
            throw err;
        }
        return data;
    }

    function escapeHtml(str) {
        if (str === null || str === undefined) return '';
        return String(str)
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#039;');
    }

    function formatDate(isoDate) {
        if (!isoDate) return '';
        const d = new Date(isoDate);
        if (Number.isNaN(d.getTime())) return '';
        return d.toLocaleDateString(undefined, {
            year: 'numeric',
            month: 'short',
            day: 'numeric',
            timeZone: 'UTC'
        });
    }

    function toDateInputValue(isoDate) {
        if (!isoDate) return new Date().toISOString().slice(0, 10);
        const d = new Date(isoDate);
        if (Number.isNaN(d.getTime())) return new Date().toISOString().slice(0, 10);
        return d.toISOString().slice(0, 10);
    }

    function formatBytes(bytes) {
        if (!bytes) return '0 B';
        const k = 1024;
        const sizes = ['B', 'KB', 'MB', 'GB'];
        const i = Math.floor(Math.log(bytes) / Math.log(k));
        return `${(bytes / Math.pow(k, i)).toFixed(1)} ${sizes[i]}`;
    }

    function detectMediaType(mime, name = '') {
        const m = String(mime || '').toLowerCase();
        if (m.startsWith('image/')) return 'image';
        if (m.startsWith('video/')) return 'video';
        if (m.startsWith('audio/')) return 'audio';
        if (m === 'application/pdf') return 'document';
        if (/\.(mp4|webm|mov|m4v)$/i.test(name)) return 'video';
        if (/\.(mp3|wav|ogg|aac)$/i.test(name)) return 'audio';
        if (/\.(pdf)$/i.test(name)) return 'document';
        return 'image';
    }

    function showToast(message, type = 'info') {
        const colors = {
            success: 'border-emerald-400/50 text-emerald-100',
            error: 'border-red-400/50 text-red-100',
            info: 'border-indigo-400/50 text-gray-100'
        };
        const icons = {
            success: 'fa-circle-check text-emerald-400',
            error: 'fa-circle-exclamation text-red-400',
            info: 'fa-circle-info text-indigo-300'
        };
        const toast = document.createElement('div');
        toast.className = `toast-item glass-panel rounded-2xl px-4 py-3 border-l-4 ${colors[type] || colors.info} text-sm flex items-center gap-2.5 shadow-xl`;
        toast.innerHTML = `<i class="fa-solid ${icons[type] || icons.info}"></i><span>${escapeHtml(message)}</span>`;
        toastContainer.appendChild(toast);
        setTimeout(() => {
            toast.style.opacity = '0';
            toast.style.transition = 'opacity 0.25s ease';
            setTimeout(() => toast.remove(), 260);
        }, 3600);
    }

    // --- Auth UI ---
    function showAuthAlert(msg, kind = 'error') {
        authErrorAlert.classList.add('hidden');
        authSuccessAlert.classList.add('hidden');
        const box = kind === 'success' ? authSuccessAlert : authErrorAlert;
        const icon = kind === 'success' ? 'fa-circle-check' : 'fa-circle-exclamation';
        box.innerHTML = `<i class="fa-solid ${icon} mt-0.5 shrink-0"></i><span>${escapeHtml(msg)}</span>`;
        box.classList.remove('hidden');
    }

    function clearAuthAlerts() {
        authErrorAlert.classList.add('hidden');
        authSuccessAlert.classList.add('hidden');
    }

    function switchAuthPanel(panel) {
        clearAuthAlerts();
        [loginForm, registerForm, forgotForm, resetForm, totpLoginForm].forEach((f) => f.classList.add('hidden'));
        gateTabLogin.classList.remove('bg-indigo-500/30', 'text-white');
        gateTabRegister.classList.remove('bg-indigo-500/30', 'text-white');
        gateTabLogin.classList.add('text-gray-400');
        gateTabRegister.classList.add('text-gray-400');

        if (panel === 'register') {
            registerForm.classList.remove('hidden');
            gateTabRegister.classList.add('bg-indigo-500/30', 'text-white');
            gateTabRegister.classList.remove('text-gray-400');
        } else if (panel === 'forgot') {
            forgotForm.classList.remove('hidden');
        } else if (panel === 'reset') {
            resetForm.classList.remove('hidden');
        } else if (panel === 'totp') {
            totpLoginForm.classList.remove('hidden');
            totpLoginCode.value = '';
            totpLoginCode.focus();
        } else {
            loginForm.classList.remove('hidden');
            gateTabLogin.classList.add('bg-indigo-500/30', 'text-white');
            gateTabLogin.classList.remove('text-gray-400');
        }
    }

    function getGreeting() {
        const hour = new Date().getHours();
        if (hour < 12) return 'Good morning';
        if (hour < 17) return 'Good afternoon';
        if (hour < 21) return 'Good evening';
        return 'Good night';
    }

    function showHomePage() {
        state.guestScreen = 'home';
        clearAuthAlerts();
        updateSessionUI();
        window.scrollTo({ top: 0, behavior: 'smooth' });
    }

    function showAuthPage(panel = 'login') {
        state.guestScreen = 'auth';
        updateSessionUI();
        switchAuthPanel(panel);
        window.scrollTo({ top: 0, behavior: 'smooth' });
    }

    function updateSessionUI() {
        if (state.user) {
            const isAdmin = state.user.role === 'admin';
            homeView.classList.add('hidden');
            authGateView.classList.add('hidden');
            authGuestControls.classList.add('hidden');
            authUserControls.classList.remove('hidden');

            toggleAdminBtn.classList.toggle('hidden', !isAdmin);
            headerRoleBadge.classList.add('hidden');
            headerRoleBadge.classList.toggle('sm:inline-flex', isAdmin);

            if (isAdmin && state.adminMode) {
                vaultDashboardView.classList.add('hidden');
                adminPanelView.classList.remove('hidden');
                headerSearchWrap.classList.add('hidden');
                toggleAdminLabel.textContent = 'My Vault';
            } else {
                state.adminMode = false;
                vaultDashboardView.classList.remove('hidden');
                adminPanelView.classList.add('hidden');
                headerSearchWrap.classList.remove('hidden');
                toggleAdminLabel.textContent = 'Admin';
            }

            const name = state.user.name || 'Friend';
            headerUserName.textContent = name;
            dashboardGreeting.textContent = getGreeting();
            dashboardUserName.textContent = name.split(' ')[0];
            userAvatarInitials.textContent = name.charAt(0).toUpperCase();
            verifyEmailBanner.classList.toggle('hidden', Boolean(state.user.emailVerified));

            // Strictly require logged-in users to accept Terms & Privacy Policy before using the app.
            const needsTerms = !state.user.acceptedTermsAt;
            termsGateModal.classList.toggle('hidden', !needsTerms);
            if (needsTerms) termsGateCheckbox.checked = false;
        } else {
            state.adminMode = false;
            verifyEmailBanner.classList.add('hidden');
            termsGateModal.classList.add('hidden');
            vaultDashboardView.classList.add('hidden');
            adminPanelView.classList.add('hidden');
            headerSearchWrap.classList.add('hidden');
            authGuestControls.classList.remove('hidden');
            authUserControls.classList.add('hidden');
            toggleAdminBtn.classList.add('hidden');
            headerRoleBadge.classList.add('hidden');

            if (state.guestScreen === 'auth') {
                homeView.classList.add('hidden');
                authGateView.classList.remove('hidden');
            } else {
                homeView.classList.remove('hidden');
                authGateView.classList.add('hidden');
            }
        }
    }

    // --- Admin Panel Logic ---
    async function openAdminPanel() {
        if (!state.user || state.user.role !== 'admin') return;
        state.adminMode = true;
        updateSessionUI();
        await Promise.all([loadAdminOverview(), loadAdminUsers(), loadAdminEvents()]);
    }

    function closeAdminPanel() {
        state.adminMode = false;
        updateSessionUI();
        fetchEvents();
    }

    function switchAdminTab(tab) {
        state.adminTab = tab;
        const panels = {
            users: adminUsersPanel,
            events: adminEventsPanel,
            issues: adminIssuesPanel,
            feedback: adminFeedbackPanel,
            logs: adminLogsPanel
        };
        const tabs = {
            users: adminTabUsers,
            events: adminTabEvents,
            issues: adminTabIssues,
            feedback: adminTabFeedback,
            logs: adminTabLogs
        };
        Object.entries(panels).forEach(([k, node]) => node.classList.toggle('hidden', k !== tab));
        Object.entries(tabs).forEach(([k, btn]) => {
            btn.classList.toggle('bg-amber-500/25', k === tab);
            btn.classList.toggle('text-amber-100', k === tab);
            btn.classList.toggle('text-gray-400', k !== tab);
        });
        if (tab === 'events') loadAdminEvents();
        else if (tab === 'issues') loadAdminIssues();
        else if (tab === 'feedback') loadAdminFeedback();
        else if (tab === 'logs') loadAdminLogs();
        else loadAdminUsers();
    }

    async function loadAdminIssues() {
        try {
            const status = adminIssuesStatusFilter.value || 'all';
            const data = await apiFetch(`/api/admin/issues?status=${encodeURIComponent(status)}`);
            const counts = data.counts || { open: 0, inProgress: 0, resolved: 0 };
            adminIssuesSummary.textContent = `${counts.open || 0} open • ${counts.inProgress || 0} in progress • ${counts.resolved || 0} resolved`;
            const items = data.data || [];
            if (items.length === 0) {
                adminIssuesList.innerHTML = '<div class="p-6 text-center text-sm text-gray-500">No reported issues found.</div>';
                return;
            }
            adminIssuesList.innerHTML = items.map((item) => {
                const badgeCls = item.status === 'resolved'
                    ? 'bg-emerald-500/15 text-emerald-200 border-emerald-400/30'
                    : item.status === 'in-progress'
                        ? 'bg-amber-500/15 text-amber-200 border-amber-400/30'
                        : 'bg-red-500/15 text-red-200 border-red-400/30';
                return `
                    <div class="rounded-2xl bg-white/[0.04] border border-white/10 p-4 space-y-2.5 min-w-0">
                        <div class="flex flex-col sm:flex-row sm:items-start justify-between gap-2">
                            <div class="min-w-0">
                                <h3 class="font-heading font-bold text-white text-sm break-words">${escapeHtml(item.issueName)}</h3>
                                <div class="text-[11px] text-gray-400 mt-0.5 truncate">${escapeHtml(item.userName || 'User')} (${escapeHtml(item.userEmail || '')}) &bull; ${formatDate(item.createdAt)}</div>
                            </div>
                            <span class="px-2.5 py-0.5 rounded-full border text-[11px] font-semibold uppercase w-fit shrink-0 ${badgeCls}">${escapeHtml(item.status)}</span>
                        </div>
                        <p class="text-xs text-gray-200 whitespace-pre-line break-words leading-relaxed">${escapeHtml(item.description)}</p>
                        <div class="flex flex-wrap items-center justify-end gap-2 pt-2 border-t border-white/10">
                            <select data-issue-status="${escapeHtml(item.id)}" aria-label="Change issue status" class="vault-input !w-auto !py-1.5 !px-2.5 text-xs">
                                <option value="open" ${item.status === 'open' ? 'selected' : ''}>Open</option>
                                <option value="in-progress" ${item.status === 'in-progress' ? 'selected' : ''}>In Progress</option>
                                <option value="resolved" ${item.status === 'resolved' ? 'selected' : ''}>Resolved</option>
                            </select>
                            <button type="button" data-delete-issue="${escapeHtml(item.id)}" class="px-3 py-1.5 rounded-lg text-xs font-semibold bg-red-500/15 hover:bg-red-500/30 border border-red-400/25 text-red-200 transition">
                                <i class="fa-solid fa-trash mr-1"></i>Delete
                            </button>
                        </div>
                    </div>
                `;
            }).join('');

            adminIssuesList.querySelectorAll('[data-issue-status]').forEach((sel) => {
                sel.addEventListener('change', async () => {
                    try {
                        const res = await apiFetch(`/api/admin/issues/${sel.dataset.issueStatus}/status`, {
                            method: 'PATCH',
                            body: JSON.stringify({ status: sel.value })
                        });
                        showToast(res.message || 'Status updated.', 'success');
                        loadAdminIssues();
                    } catch (err) {
                        showToast(err.message || 'Could not update issue status.', 'error');
                    }
                });
            });

            adminIssuesList.querySelectorAll('[data-delete-issue]').forEach((btn) => {
                btn.addEventListener('click', async () => {
                    if (!window.confirm('Delete this reported issue?')) return;
                    try {
                        const res = await apiFetch(`/api/admin/issues/${btn.dataset.deleteIssue}`, { method: 'DELETE' });
                        showToast(res.message || 'Report deleted.', 'success');
                        loadAdminIssues();
                    } catch (err) {
                        showToast(err.message || 'Could not delete report.', 'error');
                    }
                });
            });
        } catch (err) {
            showToast(err.message || 'Could not load reported issues.', 'error');
        }
    }

    async function loadAdminFeedback() {
        try {
            const data = await apiFetch('/api/admin/feedback');
            const items = data.data || [];
            adminFeedbackAvg.textContent = Number(data.avgRating || 0).toFixed(1);
            adminFeedbackSummary.textContent = items.length === 0
                ? 'No feedback submitted yet.'
                : `${items.length} response${items.length === 1 ? '' : 's'} received`;
            if (items.length === 0) {
                adminFeedbackList.innerHTML = '<div class="p-6 text-center text-sm text-gray-500">No feedback submitted yet.</div>';
                return;
            }
            adminFeedbackList.innerHTML = items.map((f) => {
                const stars = '★'.repeat(f.rating) + '☆'.repeat(Math.max(0, 5 - f.rating));
                return `
                    <div class="rounded-2xl bg-white/[0.04] border border-white/10 p-4 space-y-2.5 min-w-0">
                        <div class="flex flex-wrap items-center justify-between gap-2">
                            <div class="min-w-0">
                                <div class="font-semibold text-white text-sm truncate">${escapeHtml(f.userName || 'User')} <span class="text-xs text-gray-400 font-normal">(${escapeHtml(f.userEmail || '')})</span></div>
                                <div class="text-[11px] text-gray-400">${formatDate(f.createdAt)} &bull; After ${f.eventCountAtSubmit || 0} event(s)</div>
                            </div>
                            <span class="text-amber-300 text-base tracking-wider" title="${f.rating}/5">${stars}</span>
                        </div>
                        ${f.suggestions ? `<div class="text-xs text-gray-200"><strong class="text-indigo-300">Suggestions:</strong> ${escapeHtml(f.suggestions)}</div>` : ''}
                        ${f.improvements ? `<div class="text-xs text-gray-200"><strong class="text-pink-300">Improvements:</strong> ${escapeHtml(f.improvements)}</div>` : ''}
                        ${f.requestedFeatures ? `<div class="text-xs text-gray-200"><strong class="text-emerald-300">Requested Features:</strong> ${escapeHtml(f.requestedFeatures)}</div>` : ''}
                        <div class="flex justify-end pt-1">
                            <button type="button" data-delete-feedback="${escapeHtml(f.id)}" class="px-3 py-1.5 rounded-lg text-xs font-semibold bg-red-500/15 hover:bg-red-500/30 border border-red-400/25 text-red-200 transition">
                                <i class="fa-solid fa-trash mr-1"></i>Delete
                            </button>
                        </div>
                    </div>
                `;
            }).join('');

            adminFeedbackList.querySelectorAll('[data-delete-feedback]').forEach((btn) => {
                btn.addEventListener('click', async () => {
                    if (!window.confirm('Delete this feedback entry?')) return;
                    try {
                        const res = await apiFetch(`/api/admin/feedback/${btn.dataset.deleteFeedback}`, { method: 'DELETE' });
                        showToast(res.message || 'Feedback deleted.', 'success');
                        loadAdminFeedback();
                    } catch (err) {
                        showToast(err.message || 'Could not delete feedback.', 'error');
                    }
                });
            });
        } catch (err) {
            showToast(err.message || 'Could not load feedback.', 'error');
        }
    }

    // --- User Report Issue & Feedback Modals ---
    async function loadMyIssues() {
        try {
            const data = await apiFetch('/api/issues/my');
            const items = data.data || [];
            if (items.length === 0) {
                myIssuesWrap.classList.add('hidden');
                myIssuesList.innerHTML = '';
                return;
            }
            myIssuesWrap.classList.remove('hidden');
            myIssuesList.innerHTML = items.map((item) => {
                const badgeCls = item.status === 'resolved'
                    ? 'text-emerald-300 bg-emerald-500/15'
                    : item.status === 'in-progress'
                        ? 'text-amber-200 bg-amber-500/15'
                        : 'text-red-200 bg-red-500/15';
                return `
                    <div class="p-2.5 rounded-xl bg-white/[0.03] border border-white/10 flex items-center justify-between gap-2 text-xs">
                        <span class="text-gray-200 font-semibold truncate">${escapeHtml(item.issueName)}</span>
                        <span class="px-2 py-0.5 rounded-full text-[10px] font-bold uppercase shrink-0 ${badgeCls}">${escapeHtml(item.status)}</span>
                    </div>
                `;
            }).join('');
        } catch (err) {
            myIssuesWrap.classList.add('hidden');
        }
    }

    function openIssueModal() {
        issueForm.reset();
        issueModal.classList.remove('hidden');
        loadMyIssues();
        setTimeout(() => issueNameInput.focus(), 50);
    }

    function closeIssueModal() {
        issueModal.classList.add('hidden');
    }

    const RATING_LABELS = ['', 'Poor', 'Fair', 'Good', 'Very Good', 'Awesome!'];
    function paintStars(rating) {
        state.selectedFeedbackRating = rating;
        feedbackStars.querySelectorAll('.star-btn').forEach((btn) => {
            const starVal = Number(btn.dataset.star);
            btn.classList.toggle('text-amber-300', starVal <= rating);
            btn.classList.toggle('bg-amber-500/20', starVal <= rating);
            btn.classList.toggle('border-amber-400/40', starVal <= rating);
            btn.classList.toggle('text-gray-500', starVal > rating);
        });
        feedbackRatingLabel.textContent = rating > 0 ? `${rating}/5 — ${RATING_LABELS[rating]}` : 'Tap to rate';
    }

    function openFeedbackModal(milestoneCount = 0) {
        feedbackForm.reset();
        paintStars(0);
        if (milestoneCount > 0) {
            feedbackMilestoneText.textContent = `You just posted ${milestoneCount} memories! Share a quick rating and help us improve Happy Moments.`;
            feedbackMilestoneBanner.classList.remove('hidden');
        } else {
            feedbackMilestoneBanner.classList.add('hidden');
        }
        feedbackModal.classList.remove('hidden');
    }

    function closeFeedbackModal() {
        feedbackModal.classList.add('hidden');
    }

    async function loadAdminLogs() {
        try {
            const level = adminLogsLevelFilter.value || 'all';
            const data = await apiFetch(`/api/admin/logs?level=${encodeURIComponent(level)}&limit=60`);
            const logs = data.logs || [];
            if (logs.length === 0) {
                adminLogsList.innerHTML = '<div class="p-6 text-center text-gray-500">No log entries recorded for this filter.</div>';
                return;
            }
            adminLogsList.innerHTML = logs.map((l) => {
                const badge = l.level === 'error'
                    ? 'bg-red-500/20 text-red-300 border-red-400/30'
                    : l.level === 'warn'
                        ? 'bg-amber-500/20 text-amber-200 border-amber-400/30'
                        : 'bg-sky-500/20 text-sky-200 border-sky-400/30';
                const metaText = l.meta ? escapeHtml(JSON.stringify(l.meta)) : '';
                return `
                    <div class="p-3 rounded-xl bg-white/[0.03] border border-white/10 space-y-1">
                        <div class="flex flex-wrap items-center gap-2">
                            <span class="px-2 py-0.5 rounded border text-[10px] font-bold uppercase ${badge}">${escapeHtml(l.level)}</span>
                            <span class="text-gray-400 text-[11px]">${escapeHtml(new Date(l.timestamp).toLocaleString())}</span>
                        </div>
                        <div class="text-gray-100 break-words">${escapeHtml(l.message)}</div>
                        ${metaText ? `<div class="text-[11px] text-gray-400 break-all">${metaText}</div>` : ''}
                    </div>
                `;
            }).join('');
        } catch (err) {
            showToast(err.message || 'Could not load system logs.', 'error');
        }
    }

    function openAccountModal() {
        if (!state.user) return;
        accountName.textContent = state.user.name || 'User';
        accountEmail.textContent = state.user.email || '';
        accountRoleBadge.textContent = state.user.role === 'admin' ? 'Admin' : 'User';
        accountRoleBadge.className = state.user.role === 'admin'
            ? 'px-2 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider bg-amber-500/20 text-amber-200 border border-amber-400/30'
            : 'px-2 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider bg-indigo-500/20 text-indigo-200';
        const verified = Boolean(state.user.emailVerified);
        accountVerifyBadge.textContent = verified ? 'Email Verified' : 'Email Unverified';
        accountVerifyBadge.className = verified
            ? 'px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-emerald-500/15 text-emerald-200 border border-emerald-400/25'
            : 'px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-amber-500/15 text-amber-200 border border-amber-400/25';
        accountVerifyBox.classList.toggle('hidden', verified);
        const totpOn = Boolean(state.user.totpEnabled);
        account2faBadge.textContent = totpOn ? 'Enabled' : 'Off';
        account2faBadge.className = totpOn
            ? 'px-2 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider bg-emerald-500/20 text-emerald-200 border border-emerald-400/30'
            : 'px-2 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider bg-white/10 text-gray-300';
        account2faSetupBtn.classList.toggle('hidden', totpOn);
        account2faSetupBox.classList.add('hidden');
        account2faDisableForm.classList.toggle('hidden', !totpOn);
        account2faEnableCode.value = '';
        account2faDisableCode.value = '';
        accountDeletePassword.value = '';
        accountModal.classList.remove('hidden');
    }

    function closeAccountModal() {
        accountModal.classList.add('hidden');
        accountDeletePassword.value = '';
    }

    function formatUptime(seconds) {
        const s = Math.max(0, Number(seconds || 0));
        const d = Math.floor(s / 86400);
        const h = Math.floor((s % 86400) / 3600);
        const m = Math.floor((s % 3600) / 60);
        if (d > 0) return `${d}d ${h}h ${m}m`;
        if (h > 0) return `${h}h ${m}m`;
        if (m > 0) return `${m}m ${s % 60}s`;
        return `${s}s`;
    }

    function applyGrowthBadge(node, rate) {
        const n = Number(rate || 0);
        const sign = n > 0 ? '+' : '';
        node.textContent = `${sign}${n}%`;
        node.className = 'px-2 py-0.5 rounded-full text-[11px] font-semibold ';
        if (n > 0) node.className += 'bg-emerald-500/15 text-emerald-200 border border-emerald-400/25';
        else if (n < 0) node.className += 'bg-red-500/15 text-red-200 border border-red-400/25';
        else node.className += 'bg-white/10 text-gray-300 border border-white/10';
    }

    async function loadAdminOverview() {
        try {
            if (state.user) {
                adminGreeting.textContent = getGreeting();
                adminName.textContent = (state.user.name || 'Admin').split(' ')[0];
            }

            const data = await apiFetch('/api/admin/overview');
            const s = data.stats || {};
            const isHealthy = s.appStatus !== 'Degraded';

            // Application status pill
            adminAppStatusText.textContent = s.appStatus || 'Operational';
            adminAppStatusPill.className = isHealthy
                ? 'inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-emerald-500/15 text-emerald-200 border border-emerald-400/30'
                : 'inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-red-500/15 text-red-200 border border-red-400/30';
            adminAppStatusDot.className = isHealthy
                ? 'w-2 h-2 rounded-full bg-emerald-400 animate-pulse'
                : 'w-2 h-2 rounded-full bg-red-400 animate-pulse';

            // Natural-language summary line
            const userSign = Number(s.userGrowthRate || 0) >= 0 ? '+' : '';
            adminSummaryLine.textContent = `System is ${String(s.appStatus || 'Operational').toLowerCase()} with ${s.totalUsers || 0} registered user${s.totalUsers === 1 ? '' : 's'} (${s.activeUsers || 0} active), ${s.totalEvents || 0} stored memories, and ${userSign}${s.userGrowthRate || 0}% 30-day user growth.`;

            // KPIs
            adminStatUsers.textContent = s.totalUsers || 0;
            adminStatUsersSub.textContent = `${s.activeUsers || 0} active • ${s.suspendedUsers || 0} suspended`;
            adminStatNewUsers.textContent = s.newUsersLast30Days || 0;
            adminStatNewUsersSub.textContent = `vs ${s.newUsersPrev30Days || 0} prev 30d`;
            adminStatEvents.textContent = s.totalEvents || 0;
            adminStatEventsSub.textContent = `${s.avgEventsPerUser || 0} avg / user`;
            adminStatMedia.textContent = s.totalMedia || 0;
            adminStatStorage.textContent = `${formatBytes(s.storageBytes || 0)} tracked`;
            adminStatDb.textContent = s.database || '--';

            applyGrowthBadge(adminUserGrowthBadge, s.userGrowthRate);
            applyGrowthBadge(adminEventGrowthBadge, s.eventGrowthRate);

            // Health details
            adminHealthEnv.textContent = s.environment || '--';
            adminHealthUptime.textContent = formatUptime(s.uptimeSeconds);
            adminHealthNode.textContent = s.nodeVersion || '--';
            const sp = s.storageProviders || {};
            const activeStorage = [];
            if (sp.cloudinary) activeStorage.push('Cloudinary');
            if (sp.r2) activeStorage.push('R2');
            if (!activeStorage.length && sp.local) activeStorage.push('Local');
            adminHealthStorage.textContent = activeStorage.length ? activeStorage.join(' + ') : 'Not set';

            // 6-Month Growth Chart (Users & Events bars)
            const trend = Array.isArray(s.monthlyTrend) ? s.monthlyTrend : [];
            const maxVal = Math.max(1, ...trend.flatMap((m) => [m.users || 0, m.events || 0]));
            adminGrowthChart.innerHTML = trend.map((m) => {
                const uH = Math.max(6, Math.round(((m.users || 0) / maxVal) * 100));
                const eH = Math.max(6, Math.round(((m.events || 0) / maxVal) * 100));
                return `
                    <div class="flex flex-col items-center gap-1.5 h-full justify-end">
                        <div class="flex items-end gap-1 h-28 w-full justify-center" title="${escapeHtml(m.label)}: ${m.users || 0} users, ${m.events || 0} events">
                            <div class="w-3 sm:w-4 rounded-t-md bg-amber-400/90 transition-all duration-300" style="height:${uH}%;"></div>
                            <div class="w-3 sm:w-4 rounded-t-md bg-indigo-400/90 transition-all duration-300" style="height:${eH}%;"></div>
                        </div>
                        <span class="text-[11px] font-semibold text-gray-400">${escapeHtml(m.label)}</span>
                    </div>
                `;
            }).join('');

            // Top Categories Breakdown
            const catEntries = Object.entries(s.categoriesBreakdown || {})
                .sort((a, b) => b[1] - a[1])
                .slice(0, 4);
            if (catEntries.length === 0) {
                adminCategoriesList.innerHTML = '<p class="text-gray-500 text-xs">No events recorded yet.</p>';
            } else {
                const maxCat = Math.max(1, ...catEntries.map((x) => x[1]));
                adminCategoriesList.innerHTML = catEntries.map(([name, count]) => {
                    const pct = Math.round((count / maxCat) * 100);
                    return `
                        <div class="space-y-1">
                            <div class="flex items-center justify-between text-gray-300">
                                <span>${escapeHtml(name)}</span>
                                <span class="text-gray-400 font-semibold">${count}</span>
                            </div>
                            <div class="h-1.5 rounded-full bg-white/10 overflow-hidden">
                                <div class="h-full btn-gradient" style="width:${pct}%;"></div>
                            </div>
                        </div>
                    `;
                }).join('');
            }
        } catch (err) {
            adminAppStatusText.textContent = 'Unavailable';
            showToast(err.message || 'Could not load admin stats.', 'error');
        }
    }

    async function loadAdminUsers() {
        try {
            const q = adminUserSearch.value.trim();
            const qs = q ? `?search=${encodeURIComponent(q)}` : '';
            const data = await apiFetch(`/api/admin/users${qs}`);
            state.adminUsers = data.data || [];
            renderAdminUsers();
            updateAdminOwnerFilter();
        } catch (err) {
            showToast(err.message || 'Could not load users.', 'error');
        }
    }

    function updateAdminOwnerFilter() {
        const prev = adminEventOwnerFilter.value || 'All';
        const options = ['<option value="All">All Owners</option>'].concat(
            state.adminUsers.map(
                (u) => `<option value="${escapeHtml(u.id)}">${escapeHtml(u.name)} (${escapeHtml(u.email)})</option>`
            )
        );
        adminEventOwnerFilter.innerHTML = options.join('');
        adminEventOwnerFilter.value = state.adminUsers.some((u) => u.id === prev) ? prev : 'All';
    }

    function bindAdminUserActions(root) {
        root.querySelectorAll('[data-admin-role]').forEach((btn) => {
            btn.addEventListener('click', async () => {
                const userId = btn.dataset.adminRole;
                const role = btn.dataset.nextRole;
                try {
                    const res = await apiFetch(`/api/admin/users/${userId}/role`, {
                        method: 'PATCH',
                        body: JSON.stringify({ role })
                    });
                    showToast(res.message || 'Role updated.', 'success');
                    await Promise.all([loadAdminUsers(), loadAdminOverview()]);
                } catch (err) {
                    showToast(err.message || 'Failed to update role.', 'error');
                }
            });
        });

        root.querySelectorAll('[data-admin-status]').forEach((btn) => {
            btn.addEventListener('click', async () => {
                const userId = btn.dataset.adminStatus;
                const isActive = btn.dataset.nextActive === 'true';
                try {
                    const res = await apiFetch(`/api/admin/users/${userId}/status`, {
                        method: 'PATCH',
                        body: JSON.stringify({ isActive })
                    });
                    showToast(res.message || 'Status updated.', 'success');
                    await Promise.all([loadAdminUsers(), loadAdminOverview()]);
                } catch (err) {
                    showToast(err.message || 'Failed to update account status.', 'error');
                }
            });
        });

        root.querySelectorAll('[data-admin-delete-user]').forEach((btn) => {
            btn.addEventListener('click', async () => {
                const userId = btn.dataset.adminDeleteUser;
                const email = btn.dataset.userEmail;
                if (!window.confirm(`Permanently delete ${email} and ALL of their events and media? This cannot be undone.`)) return;
                try {
                    const res = await apiFetch(`/api/admin/users/${userId}`, { method: 'DELETE' });
                    showToast(res.message || 'User deleted.', 'success');
                    await Promise.all([loadAdminUsers(), loadAdminEvents(), loadAdminOverview()]);
                } catch (err) {
                    showToast(err.message || 'Failed to delete user.', 'error');
                }
            });
        });
    }

    function renderAdminUsers() {
        if (state.adminUsers.length === 0) {
            adminUsersTbody.innerHTML = `<tr><td colspan="6" class="py-8 text-center text-gray-400">No users found.</td></tr>`;
            adminUsersCards.innerHTML = `<div class="py-8 text-center text-sm text-gray-400">No users found.</div>`;
            return;
        }

        const buildBadges = (u) => ({
            roleBadge: u.role === 'admin'
                ? '<span class="px-2 py-0.5 rounded-full text-[11px] font-semibold bg-amber-500/20 text-amber-200 border border-amber-400/30">Admin</span>'
                : '<span class="px-2 py-0.5 rounded-full text-[11px] font-semibold bg-white/5 text-gray-300 border border-white/10">User</span>',
            statusBadge: u.isActive !== false
                ? '<span class="px-2 py-0.5 rounded-full text-[11px] font-semibold bg-emerald-500/15 text-emerald-200 border border-emerald-400/30">Active</span>'
                : '<span class="px-2 py-0.5 rounded-full text-[11px] font-semibold bg-red-500/15 text-red-200 border border-red-400/30">Suspended</span>'
        });

        // Desktop table
        adminUsersTbody.innerHTML = state.adminUsers.map((u) => {
            const isSelf = state.user && u.id === state.user.id;
            const { roleBadge, statusBadge } = buildBadges(u);
            const actions = isSelf
                ? '<span class="text-xs text-gray-500 italic">You</span>'
                : `<div class="inline-flex items-center gap-1.5 justify-end">
                    <button type="button" data-admin-role="${escapeHtml(u.id)}" data-next-role="${u.role === 'admin' ? 'user' : 'admin'}" class="px-2.5 py-1 rounded-lg text-[11px] font-semibold bg-indigo-500/15 text-indigo-200 border border-indigo-400/25 hover:bg-indigo-500/30 transition">
                        ${u.role === 'admin' ? 'Set User' : 'Make Admin'}
                    </button>
                    <button type="button" data-admin-status="${escapeHtml(u.id)}" data-next-active="${u.isActive !== false ? 'false' : 'true'}" class="px-2.5 py-1 rounded-lg text-[11px] font-semibold ${u.isActive !== false ? 'bg-amber-500/15 text-amber-200 border border-amber-400/25 hover:bg-amber-500/30' : 'bg-emerald-500/15 text-emerald-200 border border-emerald-400/25 hover:bg-emerald-500/30'} border transition">
                        ${u.isActive !== false ? 'Suspend' : 'Activate'}
                    </button>
                    <button type="button" data-admin-delete-user="${escapeHtml(u.id)}" data-user-email="${escapeHtml(u.email)}" class="px-2.5 py-1 rounded-lg text-[11px] font-semibold bg-red-500/15 text-red-200 border border-red-400/25 hover:bg-red-500/30 transition" title="Delete account and all events">
                        <i class="fa-solid fa-trash"></i>
                    </button>
                </div>`;
            return `
                <tr class="hover:bg-white/[0.03] transition">
                    <td class="py-3 pr-4">
                        <div class="font-semibold text-white">${escapeHtml(u.name)}</div>
                        <div class="text-xs text-gray-400">${escapeHtml(u.email)}</div>
                    </td>
                    <td class="py-3 pr-4">${roleBadge}</td>
                    <td class="py-3 pr-4">${statusBadge}</td>
                    <td class="py-3 pr-4 text-xs text-gray-300">${u.eventCount || 0} events / ${u.mediaCount || 0} media</td>
                    <td class="py-3 pr-4 text-xs text-gray-400">${formatDate(u.createdAt)}</td>
                    <td class="py-3 text-right">${actions}</td>
                </tr>
            `;
        }).join('');

        // Mobile stacked cards (large touch targets, zero horizontal scrolling)
        adminUsersCards.innerHTML = state.adminUsers.map((u) => {
            const isSelf = state.user && u.id === state.user.id;
            const { roleBadge, statusBadge } = buildBadges(u);
            const mobileActions = isSelf
                ? '<div class="text-xs text-gray-500 italic pt-2 border-t border-white/10">Current admin account (You)</div>'
                : `<div class="grid grid-cols-3 gap-2 pt-3 border-t border-white/10">
                    <button type="button" data-admin-role="${escapeHtml(u.id)}" data-next-role="${u.role === 'admin' ? 'user' : 'admin'}" class="min-h-[40px] px-2 py-2 rounded-xl text-[11px] font-semibold bg-indigo-500/15 text-indigo-200 border border-indigo-400/25 active:bg-indigo-500/30 transition">
                        ${u.role === 'admin' ? 'Set User' : 'Make Admin'}
                    </button>
                    <button type="button" data-admin-status="${escapeHtml(u.id)}" data-next-active="${u.isActive !== false ? 'false' : 'true'}" class="min-h-[40px] px-2 py-2 rounded-xl text-[11px] font-semibold ${u.isActive !== false ? 'bg-amber-500/15 text-amber-200 border border-amber-400/25' : 'bg-emerald-500/15 text-emerald-200 border border-emerald-400/25'} border transition">
                        ${u.isActive !== false ? 'Suspend' : 'Activate'}
                    </button>
                    <button type="button" data-admin-delete-user="${escapeHtml(u.id)}" data-user-email="${escapeHtml(u.email)}" class="min-h-[40px] px-2 py-2 rounded-xl text-[11px] font-semibold bg-red-500/15 text-red-200 border border-red-400/25 active:bg-red-500/30 transition" aria-label="Delete user">
                        <i class="fa-solid fa-trash mr-1"></i>Delete
                    </button>
                </div>`;
            return `
                <div class="rounded-2xl bg-white/[0.04] border border-white/10 p-4 space-y-2.5 min-w-0">
                    <div class="flex items-start justify-between gap-2 min-w-0">
                        <div class="min-w-0">
                            <div class="font-semibold text-white text-sm truncate">${escapeHtml(u.name)}</div>
                            <div class="text-xs text-gray-400 truncate">${escapeHtml(u.email)}</div>
                        </div>
                        <div class="flex flex-col items-end gap-1 shrink-0">
                            ${roleBadge}
                            ${statusBadge}
                        </div>
                    </div>
                    <div class="flex items-center justify-between text-xs text-gray-400">
                        <span>${u.eventCount || 0} events &bull; ${u.mediaCount || 0} media</span>
                        <span>${formatDate(u.createdAt)}</span>
                    </div>
                    ${mobileActions}
                </div>
            `;
        }).join('');

        bindAdminUserActions(adminUsersTbody);
        bindAdminUserActions(adminUsersCards);
    }

    async function loadAdminEvents() {
        try {
            const params = new URLSearchParams();
            const q = adminEventSearch.value.trim();
            if (q) params.set('search', q);
            if (adminEventOwnerFilter.value && adminEventOwnerFilter.value !== 'All') {
                params.set('userId', adminEventOwnerFilter.value);
            }
            if (adminEventCategoryFilter.value && adminEventCategoryFilter.value !== 'All') {
                params.set('category', adminEventCategoryFilter.value);
            }
            const data = await apiFetch(`/api/admin/events?${params.toString()}`);
            state.adminEvents = data.data || [];
            renderAdminEvents();
        } catch (err) {
            showToast(err.message || 'Could not load all events.', 'error');
        }
    }

    function renderAdminEvents() {
        if (state.adminEvents.length === 0) {
            adminEventsGrid.innerHTML = '';
            adminEventsEmpty.classList.remove('hidden');
            return;
        }
        adminEventsEmpty.classList.add('hidden');
        adminEventsGrid.innerHTML = state.adminEvents.map((ev) => `
            <article data-admin-event-id="${escapeHtml(ev.id)}" class="admin-event-card group glass-card rounded-2xl overflow-hidden cursor-pointer flex flex-col">
                <div class="relative w-full h-44 bg-black/40 overflow-hidden">
                    ${renderMediaThumbHTML(ev.media, ev.title)}
                    <span class="absolute top-2.5 left-2.5 px-2.5 py-0.5 rounded-full bg-black/75 text-indigo-200 text-[11px] font-semibold backdrop-blur-sm">${escapeHtml(ev.category)}</span>
                </div>
                <div class="p-4 flex-1 flex flex-col gap-2 min-w-0">
                    <div class="inline-flex items-center gap-1.5 text-[11px] font-semibold text-amber-200 bg-amber-500/10 border border-amber-400/20 rounded-full px-2.5 py-0.5 w-fit max-w-full min-w-0">
                        <i class="fa-solid fa-user text-[9px] shrink-0"></i>
                        <span class="truncate">${escapeHtml(ev.ownerName || 'Unknown')} (${escapeHtml(ev.ownerEmail || '')})</span>
                    </div>
                    <h3 class="font-heading text-base font-bold text-white leading-snug break-words">${escapeHtml(ev.title)}</h3>
                    <div class="text-xs text-gray-400"><i class="fa-regular fa-calendar text-indigo-300 mr-1"></i>${formatDate(ev.eventDate)}</div>
                    <p class="text-xs text-gray-300 line-clamp-2">${escapeHtml(ev.description || 'No notes added.')}</p>
                </div>
            </article>
        `).join('');

        adminEventsGrid.querySelectorAll('.admin-event-card').forEach((card) => {
            card.addEventListener('click', () => {
                const ev = state.adminEvents.find((x) => x.id === card.dataset.adminEventId);
                if (ev) openLightbox(ev, true);
            });
        });
    }

    function updateProviderUI() {
        const { cloudinary, r2, local } = state.mediaProviders;
        const active = [];
        if (cloudinary.enabled) active.push('Cloudinary');
        if (r2.enabled) active.push('Cloudflare R2');
        if (active.length > 0) {
            uploadProviderLabel.textContent = `Direct Upload: ${active.join(' + ')}`;
            uploadHintText.textContent = `Direct via ${active.join(' / ')}`;
        } else if (local.enabled) {
            uploadProviderLabel.textContent = 'Local Dev Storage';
            uploadHintText.textContent = 'Local upload fallback active';
        } else {
            uploadProviderLabel.textContent = 'Cloud storage not configured';
            uploadHintText.textContent = 'Set Cloudinary/R2 env vars';
        }
    }

    // --- Category Pills ---
    function renderCategoryPills() {
        categoryContainer.innerHTML = CATEGORIES.map((cat) => {
            const active = state.filters.category === cat.value ? 'active' : 'bg-white/5 border-white/10 text-gray-300 hover:bg-white/10';
            return `
                <button type="button" data-category="${escapeHtml(cat.value)}" class="pill-btn shrink-0 px-3.5 py-1.5 rounded-full border text-xs sm:text-sm font-semibold inline-flex items-center gap-1.5 transition ${active}">
                    <i class="fa-solid ${cat.icon} text-xs"></i> ${escapeHtml(cat.label)}
                </button>
            `;
        }).join('');
    }

    function updateYearOptions() {
        const prev = state.filters.year;
        const options = ['<option value="All">All Years</option>']
            .concat(state.years.map((y) => `<option value="${y}">${y}</option>`));
        yearFilter.innerHTML = options.join('');
        if (state.years.map(String).includes(String(prev))) {
            yearFilter.value = String(prev);
        } else {
            state.filters.year = 'All';
            yearFilter.value = 'All';
        }
    }

    function updateStatsUI() {
        statTotalEvents.textContent = state.stats.totalEvents || 0;
        statTotalMedia.textContent = state.stats.totalMedia || 0;
        statCategories.textContent = state.stats.totalCategories || 0;
        statYears.textContent = state.stats.yearsCovered || 0;
    }

    // --- Fetch & Render Events ---
    async function fetchEvents() {
        if (!state.user) return;
        loadingState.classList.remove('hidden');
        eventsContainer.classList.add('hidden');
        emptyState.classList.add('hidden');

        try {
            const params = new URLSearchParams();
            if (state.filters.category !== 'All') params.set('category', state.filters.category);
            if (state.filters.year !== 'All') params.set('year', state.filters.year);
            if (state.filters.mood !== 'All') params.set('mood', state.filters.mood);
            if (state.filters.sort) params.set('sort', state.filters.sort);
            if (state.filters.search) params.set('search', state.filters.search);

            const data = await apiFetch(`/api/events?${params.toString()}`);
            state.events = data.data || [];
            state.years = data.years || [];
            state.stats = data.stats || state.stats;

            updateStatsUI();
            updateYearOptions();
            renderEvents();
        } catch (err) {
            if (err.status === 401) {
                state.user = null;
                updateSessionUI();
                return;
            }
            showToast(err.message || 'Could not fetch memories.', 'error');
        } finally {
            loadingState.classList.add('hidden');
            eventsContainer.classList.remove('hidden');
        }
    }

    function renderMediaThumbHTML(mediaList, title) {
        if (!mediaList || mediaList.length === 0) {
            return `<div class="w-full h-full flex flex-col items-center justify-center text-gray-500 bg-white/[0.02]">
                <i class="fa-solid fa-sparkles text-3xl mb-1 text-indigo-400/50"></i>
                <span class="text-[11px]">Text Memory</span>
            </div>`;
        }
        const first = mediaList[0];
        const url = resolveMediaUrl(first.url);
        const countBadge = mediaList.length > 1
            ? `<span class="absolute bottom-2.5 right-2.5 px-2 py-0.5 rounded-full bg-black/70 text-white text-[11px] font-semibold backdrop-blur-sm"><i class="fa-solid fa-images mr-1"></i>${mediaList.length}</span>`
            : '';

        if (first.mediaType === 'video') {
            return `<video src="${escapeHtml(url)}" muted preload="metadata" class="w-full h-full object-cover"></video>
                <div class="absolute inset-0 flex items-center justify-center bg-black/25"><i class="fa-solid fa-circle-play text-4xl text-white/90 drop-shadow"></i></div>
                ${countBadge}`;
        }
        if (first.mediaType === 'audio') {
            return `<div class="w-full h-full flex items-center justify-center bg-indigo-950/50"><i class="fa-solid fa-music text-4xl text-indigo-300"></i></div>${countBadge}`;
        }
        if (first.mediaType === 'document') {
            return `<div class="w-full h-full flex items-center justify-center bg-slate-900/70"><i class="fa-solid fa-file-pdf text-4xl text-pink-300"></i></div>${countBadge}`;
        }
        return `<img src="${escapeHtml(url)}" alt="${escapeHtml(title)}" loading="lazy" class="w-full h-full object-cover transition-transform duration-500 group-hover:scale-105">${countBadge}`;
    }

    function createEventCardHTML(ev, variant = 'grid') {
        const tagsHtml = (ev.tags || []).slice(0, 3)
            .map((t) => `<span class="px-2 py-0.5 rounded-md bg-white/5 text-gray-300 text-[11px]">#${escapeHtml(t)}</span>`)
            .join('');
        const moodHtml = ev.mood
            ? `<span class="px-2 py-0.5 rounded-full bg-pink-500/15 text-pink-200 border border-pink-400/20 text-[11px] font-semibold">${escapeHtml(ev.mood)}</span>`
            : '';

        if (variant === 'list') {
            return `
                <article data-id="${escapeHtml(ev.id)}" class="event-card group glass-card rounded-2xl overflow-hidden cursor-pointer flex flex-col sm:flex-row">
                    <div class="relative w-full sm:w-56 h-44 sm:h-auto shrink-0 bg-black/40 overflow-hidden">
                        ${renderMediaThumbHTML(ev.media, ev.title)}
                        <span class="absolute top-2.5 left-2.5 px-2.5 py-0.5 rounded-full bg-black/70 text-indigo-200 text-[11px] font-semibold backdrop-blur-sm">${escapeHtml(ev.category)}</span>
                    </div>
                    <div class="p-4 sm:p-5 flex-1 flex flex-col gap-2 min-w-0">
                        <div class="flex flex-wrap items-center justify-between gap-2">
                            <h3 class="font-heading text-lg font-bold text-white break-words">${escapeHtml(ev.title)}</h3>
                            ${moodHtml}
                        </div>
                        <div class="flex flex-wrap items-center gap-3 text-xs text-gray-400">
                            <span><i class="fa-regular fa-calendar text-indigo-300 mr-1"></i>${formatDate(ev.eventDate)}</span>
                            ${ev.location ? `<span><i class="fa-solid fa-location-dot text-pink-300 mr-1"></i>${escapeHtml(ev.location)}</span>` : ''}
                        </div>
                        <p class="text-sm text-gray-300 line-clamp-2">${escapeHtml(ev.description || 'No notes added yet.')}</p>
                        ${tagsHtml ? `<div class="flex flex-wrap gap-1.5 mt-auto pt-1">${tagsHtml}</div>` : ''}
                    </div>
                </article>
            `;
        }

        return `
            <article data-id="${escapeHtml(ev.id)}" class="event-card group glass-card rounded-2xl overflow-hidden cursor-pointer flex flex-col">
                <div class="relative w-full h-48 bg-black/40 overflow-hidden">
                    ${renderMediaThumbHTML(ev.media, ev.title)}
                    <span class="absolute top-2.5 left-2.5 px-2.5 py-0.5 rounded-full bg-black/70 text-indigo-200 text-[11px] font-semibold backdrop-blur-sm">${escapeHtml(ev.category)}</span>
                    ${ev.mood ? `<span class="absolute top-2.5 right-2.5 px-2 py-0.5 rounded-full bg-black/70 text-pink-200 text-[11px] font-semibold backdrop-blur-sm">${escapeHtml(ev.mood)}</span>` : ''}
                </div>
                <div class="p-4 flex-1 flex flex-col gap-2 min-w-0">
                    <h3 class="font-heading text-lg font-bold text-white leading-snug break-words">${escapeHtml(ev.title)}</h3>
                    <div class="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-gray-400">
                        <span><i class="fa-regular fa-calendar text-indigo-300 mr-1"></i>${formatDate(ev.eventDate)}</span>
                        ${ev.location ? `<span class="truncate max-w-[160px]"><i class="fa-solid fa-location-dot text-pink-300 mr-1"></i>${escapeHtml(ev.location)}</span>` : ''}
                    </div>
                    <p class="text-sm text-gray-300 line-clamp-2">${escapeHtml(ev.description || 'No notes added yet.')}</p>
                    ${tagsHtml ? `<div class="flex flex-wrap gap-1.5 mt-auto pt-2">${tagsHtml}</div>` : ''}
                </div>
            </article>
        `;
    }

    function renderEvents() {
        const count = state.events.length;
        resultsCountText.textContent = `${count} memor${count === 1 ? 'y' : 'ies'}`;

        if (count === 0) {
            eventsContainer.innerHTML = '';
            emptyState.classList.remove('hidden');
            return;
        }
        emptyState.classList.add('hidden');

        if (state.viewMode === 'grid') {
            eventsContainer.innerHTML = `<div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 sm:gap-5">${state.events.map((ev) => createEventCardHTML(ev, 'grid')).join('')}</div>`;
        } else if (state.viewMode === 'list') {
            eventsContainer.innerHTML = `<div class="flex flex-col gap-4">${state.events.map((ev) => createEventCardHTML(ev, 'list')).join('')}</div>`;
        } else {
            // Chronological Timeline grouped by Year
            const groups = new Map();
            for (const ev of state.events) {
                const yr = ev.eventDate ? new Date(ev.eventDate).getUTCFullYear() : 'Other';
                if (!groups.has(yr)) groups.set(yr, []);
                groups.get(yr).push(ev);
            }
            const html = [...groups.entries()].map(([year, items]) => `
                <div class="timeline-rail pl-8 sm:pl-10 pb-8 relative">
                    <div class="absolute left-0 top-0 w-6 h-6 rounded-full btn-gradient flex items-center justify-center shadow-lg">
                        <div class="w-2 h-2 rounded-full bg-white"></div>
                    </div>
                    <div class="flex items-baseline gap-3 mb-4">
                        <h2 class="font-heading text-2xl font-extrabold text-white">${escapeHtml(year)}</h2>
                        <span class="text-xs text-gray-400">${items.length} memor${items.length === 1 ? 'y' : 'ies'}</span>
                    </div>
                    <div class="grid grid-cols-1 md:grid-cols-2 gap-4">
                        ${items.map((ev) => createEventCardHTML(ev, 'grid')).join('')}
                    </div>
                </div>
            `).join('');
            eventsContainer.innerHTML = `<div class="space-y-2">${html}</div>`;
        }

        eventsContainer.querySelectorAll('.event-card').forEach((card) => {
            card.addEventListener('click', () => {
                const ev = state.events.find((x) => x.id === card.dataset.id);
                if (ev) openLightbox(ev);
            });
        });
    }

    function setViewMode(mode) {
        state.viewMode = mode;
        const map = {
            timeline: el('view-timeline-btn'),
            grid: el('view-grid-btn'),
            list: el('view-list-btn')
        };
        Object.entries(map).forEach(([key, btn]) => {
            if (key === mode) {
                btn.classList.add('bg-indigo-500', 'text-white');
                btn.classList.remove('text-gray-400');
            } else {
                btn.classList.remove('bg-indigo-500', 'text-white');
                btn.classList.add('text-gray-400');
            }
        });
        renderEvents();
    }

    // --- Direct Cloud Media Upload Pipeline ---
    async function uploadToCloudinary(file) {
        const { cloudName, uploadPreset } = state.mediaProviders.cloudinary;
        const fd = new FormData();
        fd.append('file', file);
        fd.append('upload_preset', uploadPreset);
        fd.append('folder', 'happy-moments');

        const res = await fetch(`https://api.cloudinary.com/v1_1/${encodeURIComponent(cloudName)}/auto/upload`, {
            method: 'POST',
            body: fd
        });
        const data = await res.json();
        if (!res.ok || !data.secure_url) {
            throw new Error((data.error && data.error.message) || `Cloudinary upload failed for ${file.name}`);
        }
        let mediaType = 'image';
        if (file.type && file.type.startsWith('audio/')) mediaType = 'audio';
        else if (data.resource_type === 'video') mediaType = 'video';
        else if (data.resource_type === 'raw') mediaType = 'document';

        return {
            url: data.secure_url,
            publicId: data.public_id || '',
            mediaType,
            filename: file.name,
            provider: 'cloudinary',
            bytes: data.bytes || file.size || 0,
            format: data.format || ''
        };
    }

    async function uploadToR2(file) {
        const presign = await apiFetch('/api/media/r2-presign', {
            method: 'POST',
            body: JSON.stringify({
                filename: file.name,
                contentType: file.type || 'application/octet-stream',
                fileSize: file.size
            })
        });
        const putRes = await fetch(presign.uploadUrl, {
            method: 'PUT',
            headers: { 'Content-Type': file.type || 'application/octet-stream' },
            body: file
        });
        if (!putRes.ok) {
            throw new Error(`Cloudflare R2 upload failed for ${file.name}`);
        }
        return {
            url: presign.publicUrl,
            publicId: presign.publicId,
            mediaType: presign.mediaType,
            filename: presign.filename || file.name,
            provider: 'r2',
            bytes: file.size || 0,
            format: (file.name.split('.').pop() || '').toLowerCase()
        };
    }

    async function uploadFilesLocally(files) {
        const fd = new FormData();
        files.forEach((file) => fd.append('files', file));
        const res = await apiFetch('/api/media/upload', { method: 'POST', body: fd });
        return res.media || [];
    }

    async function uploadQueuedFiles(files) {
        if (!files || files.length === 0) return [];
        const { cloudinary, r2, local } = state.mediaProviders;

        uploadProgressWrap.classList.remove('hidden');
        const setProgress = (pct, label) => {
            uploadProgressBar.style.width = `${pct}%`;
            uploadProgressPct.textContent = `${pct}%`;
            uploadProgressLabel.textContent = label;
        };

        // Cloud direct upload (no serverless body limits!)
        if (cloudinary.enabled || r2.enabled) {
            const uploaded = [];
            for (let i = 0; i < files.length; i += 1) {
                const file = files[i];
                const isLargeVideo = file.type.startsWith('video/') && file.size > 20 * 1024 * 1024;
                setProgress(Math.round((i / files.length) * 100), `Uploading ${i + 1} of ${files.length}: ${file.name}`);
                let item;
                if ((isLargeVideo && r2.enabled) || (!cloudinary.enabled && r2.enabled)) {
                    item = await uploadToR2(file);
                } else {
                    item = await uploadToCloudinary(file);
                }
                uploaded.push(item);
            }
            setProgress(100, 'Upload complete!');
            return uploaded;
        }

        if (local.enabled) {
            setProgress(40, `Uploading ${files.length} file(s) to local server...`);
            const uploaded = await uploadFilesLocally(files);
            setProgress(100, 'Upload complete!');
            return uploaded;
        }

        throw new Error('No media storage provider is configured. Set Cloudinary or Cloudflare R2 env vars.');
    }

    // --- Event Create / Edit Modal ---
    function renderExistingMedia() {
        if (state.existingMedia.length === 0) {
            existingMediaPreview.classList.add('hidden');
            existingMediaGrid.innerHTML = '';
            return;
        }
        existingMediaPreview.classList.remove('hidden');
        existingMediaGrid.innerHTML = state.existingMedia.map((m, idx) => {
            const url = resolveMediaUrl(m.url);
            const thumb = m.mediaType === 'image'
                ? `<img src="${escapeHtml(url)}" alt="${escapeHtml(m.filename || 'media')}" class="w-full h-full object-cover">`
                : `<i class="fa-solid ${m.mediaType === 'video' ? 'fa-film' : m.mediaType === 'audio' ? 'fa-music' : 'fa-file-pdf'} text-xl text-indigo-300"></i>`;
            return `
                <div class="relative aspect-square rounded-xl overflow-hidden bg-black/50 border border-white/10 flex items-center justify-center">
                    ${thumb}
                    <button type="button" data-remove-existing="${idx}" class="absolute top-1 right-1 w-6 h-6 rounded-full bg-red-600/90 hover:bg-red-500 text-white text-[10px] flex items-center justify-center" title="Remove">
                        <i class="fa-solid fa-xmark"></i>
                    </button>
                </div>
            `;
        }).join('');
        existingMediaGrid.querySelectorAll('[data-remove-existing]').forEach((btn) => {
            btn.addEventListener('click', () => {
                state.existingMedia.splice(Number(btn.dataset.removeExisting), 1);
                renderExistingMedia();
            });
        });
    }

    function renderQueuedFiles() {
        if (state.queuedFiles.length === 0) {
            queuedMediaPreview.classList.add('hidden');
            queuedMediaGrid.innerHTML = '';
            return;
        }
        queuedMediaPreview.classList.remove('hidden');
        queuedMediaGrid.innerHTML = state.queuedFiles.map((file, idx) => {
            const type = detectMediaType(file.type, file.name);
            const thumb = type === 'image'
                ? `<img src="${URL.createObjectURL(file)}" alt="${escapeHtml(file.name)}" class="w-full h-full object-cover">`
                : `<div class="text-center p-1"><i class="fa-solid ${type === 'video' ? 'fa-film' : type === 'audio' ? 'fa-music' : 'fa-file-pdf'} text-xl text-indigo-300"></i><div class="text-[9px] text-gray-300 truncate max-w-[80px] mt-1">${escapeHtml(file.name)}</div></div>`;
            return `
                <div class="relative aspect-square rounded-xl overflow-hidden bg-black/50 border border-indigo-400/30 flex items-center justify-center">
                    ${thumb}
                    <span class="absolute bottom-1 left-1 px-1.5 py-0.5 rounded bg-black/70 text-[9px] text-gray-200">${formatBytes(file.size)}</span>
                    <button type="button" data-remove-queued="${idx}" class="absolute top-1 right-1 w-6 h-6 rounded-full bg-red-600/90 hover:bg-red-500 text-white text-[10px] flex items-center justify-center" title="Remove">
                        <i class="fa-solid fa-xmark"></i>
                    </button>
                </div>
            `;
        }).join('');
        queuedMediaGrid.querySelectorAll('[data-remove-queued]').forEach((btn) => {
            btn.addEventListener('click', () => {
                state.queuedFiles.splice(Number(btn.dataset.removeQueued), 1);
                renderQueuedFiles();
            });
        });
    }

    function openEventModal(ev = null, isAdminAction = false) {
        state.editingIsAdmin = isAdminAction;
        eventForm.reset();
        uploadProgressWrap.classList.add('hidden');
        state.queuedFiles = [];
        mediaFileInput.value = '';

        if (ev) {
            eventModalTitle.innerHTML = '<i class="fa-solid fa-pen-to-square gradient-text"></i> Edit Memory';
            el('event-edit-id').value = ev.id;
            el('ev-title').value = ev.title || '';
            el('ev-category').value = ev.category || 'Festival';
            el('ev-date').value = toDateInputValue(ev.eventDate);
            el('ev-location').value = ev.location || '';
            el('ev-mood').value = ev.mood || '';
            el('ev-tags').value = (ev.tags || []).join(', ');
            el('ev-description').value = ev.description || '';
            state.existingMedia = Array.isArray(ev.media) ? [...ev.media] : [];
        } else {
            eventModalTitle.innerHTML = '<i class="fa-solid fa-folder-plus gradient-text"></i> Add Happy Moment';
            el('event-edit-id').value = '';
            el('ev-category').value = 'Festival';
            el('ev-date').value = new Date().toISOString().slice(0, 10);
            state.existingMedia = [];
        }

        renderExistingMedia();
        renderQueuedFiles();
        eventModal.classList.remove('hidden');
    }

    function closeEventModal() {
        eventModal.classList.add('hidden');
        state.queuedFiles = [];
        state.existingMedia = [];
        uploadProgressWrap.classList.add('hidden');
    }

    async function handleEventFormSubmit(e) {
        e.preventDefault();
        const editId = el('event-edit-id').value;
        const saveBtn = el('save-event-btn');
        const originalHtml = saveBtn.innerHTML;
        saveBtn.disabled = true;
        saveBtn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Saving...';

        try {
            let newMedia = [];
            if (state.queuedFiles.length > 0) {
                newMedia = await uploadQueuedFiles(state.queuedFiles);
            }

            const payload = {
                title: el('ev-title').value.trim(),
                category: el('ev-category').value,
                eventDate: el('ev-date').value,
                location: el('ev-location').value.trim(),
                mood: el('ev-mood').value,
                tags: el('ev-tags').value.trim(),
                description: el('ev-description').value.trim(),
                media: [...state.existingMedia, ...newMedia]
            };

            let promptFeedbackCount = 0;
            if (editId) {
                const endpoint = state.editingIsAdmin ? `/api/admin/events/${editId}` : `/api/events/${editId}`;
                await apiFetch(endpoint, { method: 'PUT', body: JSON.stringify(payload) });
                showToast('Memory updated!', 'success');
            } else {
                const created = await apiFetch('/api/events', { method: 'POST', body: JSON.stringify(payload) });
                showToast('Memory saved to your private vault!', 'success');
                if (created.promptFeedback && !state.adminMode) {
                    promptFeedbackCount = Number(created.eventsCreatedCount || 3);
                }
            }

            closeEventModal();
            if (state.lightboxEvent) closeLightbox();
            if (state.adminMode) {
                await Promise.all([loadAdminEvents(), loadAdminUsers(), loadAdminOverview()]);
            } else {
                await fetchEvents();
                // Automatically suggest Feedback after every 3rd event posted!
                if (promptFeedbackCount > 0) {
                    setTimeout(() => openFeedbackModal(promptFeedbackCount), 450);
                }
            }
        } catch (err) {
            showToast(err.message || 'Could not save memory.', 'error');
        } finally {
            saveBtn.disabled = false;
            saveBtn.innerHTML = originalHtml;
            uploadProgressWrap.classList.add('hidden');
        }
    }

    // --- Lightbox ---
    function renderLightboxMedia() {
        const ev = state.lightboxEvent;
        if (!ev) return;
        const media = Array.isArray(ev.media) ? ev.media : [];

        if (media.length === 0) {
            lbMediaStage.innerHTML = `<div class="py-16 text-center text-gray-400"><i class="fa-solid fa-sparkles text-5xl text-indigo-400/50 mb-3"></i><p class="text-sm">No media attached to this memory</p></div>`;
            lbPrevBtn.classList.add('hidden');
            lbNextBtn.classList.add('hidden');
            lbThumbsStrip.classList.add('hidden');
            lbDownloadBtn.classList.add('hidden');
            return;
        }

        const item = media[state.lightboxIndex] || media[0];
        const url = resolveMediaUrl(item.url);

        if (item.mediaType === 'video') {
            lbMediaStage.innerHTML = `<video src="${escapeHtml(url)}" controls autoplay class="max-h-[500px] w-full rounded-lg"></video>`;
        } else if (item.mediaType === 'audio') {
            lbMediaStage.innerHTML = `<div class="p-8 text-center w-full"><i class="fa-solid fa-music text-5xl text-indigo-300 mb-4"></i><audio src="${escapeHtml(url)}" controls autoplay class="w-full max-w-md mx-auto"></audio></div>`;
        } else if (item.mediaType === 'document') {
            lbMediaStage.innerHTML = `<div class="p-10 text-center text-gray-300"><i class="fa-solid fa-file-pdf text-5xl text-pink-300 mb-3"></i><p class="text-sm">${escapeHtml(item.filename || 'Document')}</p></div>`;
        } else {
            lbMediaStage.innerHTML = `<img src="${escapeHtml(url)}" alt="${escapeHtml(ev.title)}" class="max-h-[500px] max-w-full object-contain rounded-lg">`;
        }

        lbDownloadBtn.href = url;
        lbDownloadBtn.classList.remove('hidden');

        if (media.length > 1) {
            lbPrevBtn.classList.remove('hidden');
            lbNextBtn.classList.remove('hidden');
            lbThumbsStrip.classList.remove('hidden');
            lbThumbsStrip.innerHTML = media.map((m, idx) => {
                const active = idx === state.lightboxIndex ? 'ring-2 ring-indigo-400 opacity-100' : 'opacity-55 hover:opacity-90';
                const tUrl = resolveMediaUrl(m.url);
                const inner = m.mediaType === 'image'
                    ? `<img src="${escapeHtml(tUrl)}" class="w-full h-full object-cover">`
                    : `<i class="fa-solid ${m.mediaType === 'video' ? 'fa-film' : m.mediaType === 'audio' ? 'fa-music' : 'fa-file-pdf'} text-indigo-300"></i>`;
                return `<button type="button" data-thumb-idx="${idx}" class="w-14 h-14 shrink-0 rounded-lg overflow-hidden bg-black/50 flex items-center justify-center transition ${active}">${inner}</button>`;
            }).join('');
            lbThumbsStrip.querySelectorAll('[data-thumb-idx]').forEach((btn) => {
                btn.addEventListener('click', () => {
                    state.lightboxIndex = Number(btn.dataset.thumbIdx);
                    renderLightboxMedia();
                });
            });
        } else {
            lbPrevBtn.classList.add('hidden');
            lbNextBtn.classList.add('hidden');
            lbThumbsStrip.classList.add('hidden');
        }
    }

    function openLightbox(ev, isAdminAction = false) {
        state.lightboxEvent = ev;
        state.lightboxIndex = 0;
        state.lightboxIsAdmin = isAdminAction;

        lbCategory.textContent = ev.category || 'Festival';
        if (ev.mood) {
            lbMood.textContent = ev.mood;
            lbMood.classList.remove('hidden');
        } else {
            lbMood.classList.add('hidden');
        }
        if (isAdminAction && (ev.ownerName || ev.ownerEmail)) {
            lbOwner.textContent = `Owner: ${ev.ownerName || ev.ownerEmail}`;
            lbOwner.classList.remove('hidden');
        } else {
            lbOwner.classList.add('hidden');
        }
        lbTitle.textContent = ev.title;
        lbDate.textContent = formatDate(ev.eventDate);
        if (ev.location) {
            lbLocation.textContent = ev.location;
            lbLocationWrap.classList.remove('hidden');
        } else {
            lbLocationWrap.classList.add('hidden');
        }
        lbDescription.textContent = ev.description || 'No notes added yet.';
        lbTags.innerHTML = (ev.tags || [])
            .map((t) => `<span class="px-2 py-0.5 rounded-md bg-white/5 text-gray-300 text-xs">#${escapeHtml(t)}</span>`)
            .join('');

        renderLightboxMedia();
        lightboxModal.classList.remove('hidden');
    }

    function closeLightbox() {
        lightboxModal.classList.add('hidden');
        lbMediaStage.innerHTML = '';
        state.lightboxEvent = null;
    }

    async function deleteActiveEvent() {
        const ev = state.lightboxEvent;
        if (!ev) return;
        if (!window.confirm(`Delete "${ev.title}"? This cannot be undone.`)) return;
        try {
            const endpoint = state.lightboxIsAdmin ? `/api/admin/events/${ev.id}` : `/api/events/${ev.id}`;
            await apiFetch(endpoint, { method: 'DELETE' });
            showToast('Memory deleted.', 'success');
            closeLightbox();
            if (state.adminMode) {
                await Promise.all([loadAdminEvents(), loadAdminUsers(), loadAdminOverview()]);
            } else {
                await fetchEvents();
            }
        } catch (err) {
            showToast(err.message || 'Could not delete memory.', 'error');
        }
    }

    // --- Wire Event Listeners ---
    function bindEvents() {
        // Brand logo navigation
        el('brand-home-link').addEventListener('click', (e) => {
            e.preventDefault();
            if (!state.user) showHomePage();
            else if (state.adminMode) closeAdminPanel();
        });

        // Home page & Header auth navigation
        el('home-get-started-btn').addEventListener('click', () => {
            showAuthPage('register');
            el('reg-name').focus();
        });
        el('home-cta-bottom-btn').addEventListener('click', () => {
            showAuthPage('register');
            el('reg-name').focus();
        });
        el('home-login-btn').addEventListener('click', () => {
            showAuthPage('login');
            el('login-email').focus();
        });
        el('auth-back-home-btn').addEventListener('click', showHomePage);

        el('open-login-btn').addEventListener('click', () => {
            showAuthPage('login');
            el('login-email').focus();
        });
        el('open-register-btn').addEventListener('click', () => {
            showAuthPage('register');
            el('reg-name').focus();
        });
        gateTabLogin.addEventListener('click', () => switchAuthPanel('login'));
        gateTabRegister.addEventListener('click', () => switchAuthPanel('register'));
        el('open-forgot-btn').addEventListener('click', () => switchAuthPanel('forgot'));
        el('forgot-back-btn').addEventListener('click', () => switchAuthPanel('login'));
        el('have-token-btn').addEventListener('click', () => switchAuthPanel('reset'));
        el('reset-back-btn').addEventListener('click', () => switchAuthPanel('login'));
        el('totp-login-back-btn').addEventListener('click', () => {
            state.totpChallengeToken = null;
            switchAuthPanel('login');
        });

        // Login (Single unified login: verifies role & handles optional Phone 2FA TOTP step)
        loginForm.addEventListener('submit', async (e) => {
            e.preventDefault();
            clearAuthAlerts();
            const btn = el('login-submit-btn');
            btn.disabled = true;
            try {
                const data = await apiFetch('/api/auth/login', {
                    method: 'POST',
                    body: JSON.stringify({
                        email: el('login-email').value.trim(),
                        password: el('login-password').value
                    })
                });
                if (data.requires2FA && data.challengeToken) {
                    state.totpChallengeToken = data.challengeToken;
                    switchAuthPanel('totp');
                    showAuthAlert('Enter the 6-digit code from your authenticator app.', 'success');
                    return;
                }
                state.user = data.user;
                loginForm.reset();
                if (!data.user.acceptedTermsAt) {
                    updateSessionUI();
                    showToast('Please accept the Terms & Privacy Policy to continue.', 'info');
                } else if (data.user.role === 'admin') {
                    await openAdminPanel();
                    showToast(`Admin verified! Welcome back, ${data.user.name}.`, 'success');
                } else {
                    state.adminMode = false;
                    updateSessionUI();
                    await fetchEvents();
                    showToast(`${getGreeting()}, ${data.user.name}!`, 'success');
                }
            } catch (err) {
                showAuthAlert(err.message || 'Login failed.');
            } finally {
                btn.disabled = false;
            }
        });

        // Complete 2FA TOTP login step
        totpLoginForm.addEventListener('submit', async (e) => {
            e.preventDefault();
            clearAuthAlerts();
            const btn = el('totp-login-submit-btn');
            btn.disabled = true;
            try {
                const data = await apiFetch('/api/auth/2fa/verify-login', {
                    method: 'POST',
                    body: JSON.stringify({
                        challengeToken: state.totpChallengeToken,
                        code: totpLoginCode.value.trim()
                    })
                });
                state.totpChallengeToken = null;
                state.user = data.user;
                loginForm.reset();
                totpLoginForm.reset();
                if (!data.user.acceptedTermsAt) {
                    updateSessionUI();
                } else if (data.user.role === 'admin') {
                    await openAdminPanel();
                    showToast(`2FA & Admin verified! Welcome, ${data.user.name}.`, 'success');
                } else {
                    state.adminMode = false;
                    updateSessionUI();
                    await fetchEvents();
                    showToast(`${getGreeting()}, ${data.user.name}!`, 'success');
                }
            } catch (err) {
                showAuthAlert(err.message || 'Invalid 6-digit code.');
            } finally {
                btn.disabled = false;
            }
        });

        // Register (Auto-routes based on server-verified role)
        registerForm.addEventListener('submit', async (e) => {
            e.preventDefault();
            clearAuthAlerts();
            const btn = el('register-submit-btn');
            btn.disabled = true;
            try {
                const acceptedTerms = el('reg-accept-terms').checked;
                if (!acceptedTerms) {
                    showAuthAlert('You must agree to the Terms of Service and Privacy Policy to create an account.');
                    return;
                }
                const data = await apiFetch('/api/auth/register', {
                    method: 'POST',
                    body: JSON.stringify({
                        name: el('reg-name').value.trim(),
                        email: el('reg-email').value.trim(),
                        password: el('reg-password').value,
                        acceptedTerms
                    })
                });
                state.user = data.user;
                registerForm.reset();
                if (data.devOtpCode) {
                    accountVerifyToken.value = data.devOtpCode;
                } else if (data.devVerifyToken) {
                    accountVerifyToken.value = data.devVerifyToken;
                }
                if (data.user.role === 'admin') {
                    await openAdminPanel();
                    showToast(`Admin account verified! Welcome, ${data.user.name}.`, 'success');
                } else {
                    state.adminMode = false;
                    updateSessionUI();
                    await fetchEvents();
                    showToast(data.message || `Welcome to Happy Moments, ${data.user.name}!`, 'success');
                }
            } catch (err) {
                showAuthAlert(err.message || 'Registration failed.');
            } finally {
                btn.disabled = false;
            }
        });

        // Forgot Password
        forgotForm.addEventListener('submit', async (e) => {
            e.preventDefault();
            clearAuthAlerts();
            const btn = el('forgot-submit-btn');
            btn.disabled = true;
            try {
                const data = await apiFetch('/api/auth/forgot-password', {
                    method: 'POST',
                    body: JSON.stringify({ email: el('forgot-email').value.trim() })
                });
                showAuthAlert(data.message, 'success');
                if (data.devResetToken) {
                    el('reset-token').value = data.devResetToken;
                    switchAuthPanel('reset');
                    showAuthAlert('Dev mode: reset token pre-filled below. Choose your new password.', 'success');
                }
            } catch (err) {
                showAuthAlert(err.message || 'Request failed.');
            } finally {
                btn.disabled = false;
            }
        });

        // Reset Password
        resetForm.addEventListener('submit', async (e) => {
            e.preventDefault();
            clearAuthAlerts();
            const btn = el('reset-submit-btn');
            btn.disabled = true;
            try {
                const data = await apiFetch('/api/auth/reset-password', {
                    method: 'POST',
                    body: JSON.stringify({
                        token: el('reset-token').value.trim(),
                        newPassword: el('reset-new-password').value
                    })
                });
                resetForm.reset();
                switchAuthPanel('login');
                showAuthAlert(data.message || 'Password updated! Please log in.', 'success');
            } catch (err) {
                showAuthAlert(err.message || 'Could not reset password.');
            } finally {
                btn.disabled = false;
            }
        });

        // Logout
        el('logout-btn').addEventListener('click', async () => {
            try {
                await apiFetch('/api/auth/logout', { method: 'POST' });
            } catch (err) {
                // Clear local UI state even if network glitches
            }
            state.user = null;
            state.events = [];
            state.adminMode = false;
            state.guestScreen = 'home';
            updateSessionUI();
            showToast('You have been logged out securely.', 'info');
        });

        // Add Event buttons
        el('new-event-btn').addEventListener('click', () => openEventModal(null));
        el('empty-add-btn').addEventListener('click', () => openEventModal(null));
        el('close-event-modal-btn').addEventListener('click', closeEventModal);
        el('cancel-event-modal-btn').addEventListener('click', closeEventModal);
        eventModal.addEventListener('click', (e) => {
            if (e.target === eventModal) closeEventModal();
        });
        eventForm.addEventListener('submit', handleEventFormSubmit);

        // Multi-file Drop Zone
        dropZone.addEventListener('click', () => mediaFileInput.click());
        ['dragenter', 'dragover'].forEach((evt) => {
            dropZone.addEventListener(evt, (e) => {
                e.preventDefault();
                dropZone.classList.add('dragover');
            });
        });
        ['dragleave', 'drop'].forEach((evt) => {
            dropZone.addEventListener(evt, (e) => {
                e.preventDefault();
                dropZone.classList.remove('dragover');
            });
        });
        const addFiles = (fileList) => {
            const incoming = Array.from(fileList || []);
            if (!incoming.length) return;
            state.queuedFiles = [...state.queuedFiles, ...incoming].slice(0, 30);
            renderQueuedFiles();
        };
        dropZone.addEventListener('drop', (e) => addFiles(e.dataTransfer.files));
        mediaFileInput.addEventListener('change', (e) => {
            addFiles(e.target.files);
            mediaFileInput.value = '';
        });

        // Search (debounced, synced desktop & mobile)
        let searchTimer;
        const onSearch = (value) => {
            state.filters.search = value.trim();
            searchInput.value = value;
            mobileSearchInput.value = value;
            clearSearchBtn.classList.toggle('hidden', !state.filters.search);
            clearTimeout(searchTimer);
            searchTimer = setTimeout(fetchEvents, 260);
        };
        searchInput.addEventListener('input', (e) => onSearch(e.target.value));
        mobileSearchInput.addEventListener('input', (e) => onSearch(e.target.value));
        clearSearchBtn.addEventListener('click', () => onSearch(''));

        // Category pills
        categoryContainer.addEventListener('click', (e) => {
            const btn = e.target.closest('[data-category]');
            if (!btn) return;
            state.filters.category = btn.dataset.category;
            renderCategoryPills();
            fetchEvents();
        });

        // Year, mood, sort
        yearFilter.addEventListener('change', () => {
            state.filters.year = yearFilter.value;
            fetchEvents();
        });
        moodFilter.addEventListener('change', () => {
            state.filters.mood = moodFilter.value;
            fetchEvents();
        });
        sortOrder.addEventListener('change', () => {
            state.filters.sort = sortOrder.value;
            fetchEvents();
        });

        // View mode toggles
        el('view-timeline-btn').addEventListener('click', () => setViewMode('timeline'));
        el('view-grid-btn').addEventListener('click', () => setViewMode('grid'));
        el('view-list-btn').addEventListener('click', () => setViewMode('list'));

        // Lightbox controls
        el('close-lightbox-btn').addEventListener('click', closeLightbox);
        lightboxModal.addEventListener('click', (e) => {
            if (e.target === lightboxModal) closeLightbox();
        });
        lbPrevBtn.addEventListener('click', () => {
            const len = state.lightboxEvent && state.lightboxEvent.media ? state.lightboxEvent.media.length : 0;
            if (!len) return;
            state.lightboxIndex = (state.lightboxIndex - 1 + len) % len;
            renderLightboxMedia();
        });
        lbNextBtn.addEventListener('click', () => {
            const len = state.lightboxEvent && state.lightboxEvent.media ? state.lightboxEvent.media.length : 0;
            if (!len) return;
            state.lightboxIndex = (state.lightboxIndex + 1) % len;
            renderLightboxMedia();
        });
        el('lb-edit-btn').addEventListener('click', () => {
            if (state.lightboxEvent) openEventModal(state.lightboxEvent, state.lightboxIsAdmin);
        });
        el('lb-delete-btn').addEventListener('click', deleteActiveEvent);

        // Admin panel bindings
        toggleAdminBtn.addEventListener('click', () => {
            if (state.adminMode) closeAdminPanel();
            else openAdminPanel();
        });
        el('admin-back-to-vault-btn').addEventListener('click', closeAdminPanel);
        el('admin-refresh-btn').addEventListener('click', async () => {
            await Promise.all([loadAdminOverview(), loadAdminUsers(), loadAdminEvents()]);
            showToast('Admin dashboard refreshed.', 'info');
        });
        adminTabUsers.addEventListener('click', () => switchAdminTab('users'));
        adminTabEvents.addEventListener('click', () => switchAdminTab('events'));
        adminTabIssues.addEventListener('click', () => switchAdminTab('issues'));
        adminTabFeedback.addEventListener('click', () => switchAdminTab('feedback'));
        adminTabLogs.addEventListener('click', () => switchAdminTab('logs'));
        adminIssuesStatusFilter.addEventListener('change', loadAdminIssues);
        adminLogsLevelFilter.addEventListener('change', loadAdminLogs);
        el('admin-logs-refresh-btn').addEventListener('click', loadAdminLogs);

        // Report Issue Modal & Triggers
        el('vault-report-issue-btn').addEventListener('click', openIssueModal);
        el('account-report-issue-btn').addEventListener('click', () => {
            closeAccountModal();
            openIssueModal();
        });
        el('close-issue-modal-btn').addEventListener('click', closeIssueModal);
        el('cancel-issue-modal-btn').addEventListener('click', closeIssueModal);
        issueModal.addEventListener('click', (e) => {
            if (e.target === issueModal) closeIssueModal();
        });
        issueForm.addEventListener('submit', async (e) => {
            e.preventDefault();
            const btn = el('submit-issue-btn');
            btn.disabled = true;
            try {
                const res = await apiFetch('/api/issues', {
                    method: 'POST',
                    body: JSON.stringify({
                        issueName: issueNameInput.value.trim(),
                        description: issueDescInput.value.trim()
                    })
                });
                issueForm.reset();
                showToast(res.message || 'Issue reported!', 'success');
                await loadMyIssues();
            } catch (err) {
                showToast(err.message || 'Could not submit issue.', 'error');
            } finally {
                btn.disabled = false;
            }
        });

        // Feedback Modal & Triggers
        el('vault-feedback-btn').addEventListener('click', () => openFeedbackModal(0));
        el('account-feedback-btn').addEventListener('click', () => {
            closeAccountModal();
            openFeedbackModal(0);
        });
        el('close-feedback-modal-btn').addEventListener('click', closeFeedbackModal);
        el('cancel-feedback-modal-btn').addEventListener('click', closeFeedbackModal);
        feedbackModal.addEventListener('click', (e) => {
            if (e.target === feedbackModal) closeFeedbackModal();
        });
        feedbackStars.querySelectorAll('.star-btn').forEach((btn) => {
            btn.addEventListener('click', () => paintStars(Number(btn.dataset.star)));
        });
        feedbackForm.addEventListener('submit', async (e) => {
            e.preventDefault();
            if (state.selectedFeedbackRating < 1 || state.selectedFeedbackRating > 5) {
                showToast('Please select a star rating (1 to 5).', 'error');
                return;
            }
            const btn = el('submit-feedback-btn');
            btn.disabled = true;
            try {
                const res = await apiFetch('/api/feedback', {
                    method: 'POST',
                    body: JSON.stringify({
                        rating: state.selectedFeedbackRating,
                        suggestions: feedbackSuggestions.value.trim(),
                        improvements: feedbackImprovements.value.trim(),
                        requestedFeatures: feedbackFeatures.value.trim()
                    })
                });
                showToast(res.message || 'Thank you for your feedback!', 'success');
                closeFeedbackModal();
            } catch (err) {
                showToast(err.message || 'Could not submit feedback.', 'error');
            } finally {
                btn.disabled = false;
            }
        });

        // Account, Email Verification, Data Export & Self-Deletion
        el('open-account-btn').addEventListener('click', openAccountModal);
        el('banner-verify-btn').addEventListener('click', openAccountModal);
        el('close-account-modal-btn').addEventListener('click', closeAccountModal);
        accountModal.addEventListener('click', (e) => {
            if (e.target === accountModal) closeAccountModal();
        });

        el('account-resend-verify-btn').addEventListener('click', async () => {
            try {
                const res = await apiFetch('/api/auth/resend-verification', { method: 'POST' });
                if (res.devOtpCode) {
                    accountVerifyToken.value = res.devOtpCode;
                    showToast(`Dev mode: 6-digit code ${res.devOtpCode} pre-filled below!`, 'info');
                } else if (res.devVerifyToken) {
                    accountVerifyToken.value = res.devVerifyToken;
                    showToast('Dev mode: verification token pre-filled below. Click Verify!', 'info');
                } else {
                    showToast(res.message || 'Verification code sent!', 'success');
                }
            } catch (err) {
                showToast(err.message || 'Could not send verification email.', 'error');
            }
        });

        el('account-verify-form').addEventListener('submit', async (e) => {
            e.preventDefault();
            try {
                const val = accountVerifyToken.value.trim();
                const payload = /^\d{6}$/.test(val) ? { code: val } : { token: val };
                const res = await apiFetch('/api/auth/verify-email', {
                    method: 'POST',
                    body: JSON.stringify(payload)
                });
                if (res.user) state.user = res.user;
                accountVerifyToken.value = '';
                updateSessionUI();
                openAccountModal();
                showToast(res.message || 'Email verified!', 'success');
            } catch (err) {
                showToast(err.message || 'Verification failed.', 'error');
            }
        });

        // Phone Authenticator 2FA (Free TOTP — Zero SMS Cost)
        account2faSetupBtn.addEventListener('click', async () => {
            try {
                const res = await apiFetch('/api/auth/2fa/setup', { method: 'POST' });
                account2faSecret.textContent = res.secret;
                account2faSetupBox.classList.remove('hidden');
                account2faEnableCode.focus();
                showToast('Add the key to Google Authenticator / Authy, then enter the 6-digit code.', 'info');
            } catch (err) {
                showToast(err.message || 'Could not start 2FA setup.', 'error');
            }
        });

        el('account-2fa-enable-form').addEventListener('submit', async (e) => {
            e.preventDefault();
            try {
                const res = await apiFetch('/api/auth/2fa/enable', {
                    method: 'POST',
                    body: JSON.stringify({ code: account2faEnableCode.value.trim() })
                });
                if (res.user) state.user = res.user;
                openAccountModal();
                showToast(res.message || 'Phone 2FA enabled!', 'success');
            } catch (err) {
                showToast(err.message || 'Invalid 6-digit code.', 'error');
            }
        });

        account2faDisableForm.addEventListener('submit', async (e) => {
            e.preventDefault();
            if (!window.confirm('Disable Phone 2FA on your account?')) return;
            try {
                const res = await apiFetch('/api/auth/2fa/disable', {
                    method: 'POST',
                    body: JSON.stringify({ code: account2faDisableCode.value.trim() })
                });
                if (res.user) state.user = res.user;
                openAccountModal();
                showToast(res.message || 'Phone 2FA disabled.', 'info');
            } catch (err) {
                showToast(err.message || 'Invalid 6-digit code.', 'error');
            }
        });

        el('account-export-btn').addEventListener('click', async () => {
            try {
                const res = await fetch(apiUrl('/api/auth/export'), { credentials: 'include' });
                if (!res.ok) throw new Error('Export failed.');
                const blob = await res.blob();
                const url = URL.createObjectURL(blob);
                const a = document.createElement('a');
                a.href = url;
                a.download = `happy-moments-export-${new Date().toISOString().slice(0, 10)}.json`;
                document.body.appendChild(a);
                a.click();
                a.remove();
                URL.revokeObjectURL(url);
                showToast('Data export downloaded!', 'success');
            } catch (err) {
                showToast(err.message || 'Could not export data.', 'error');
            }
        });

        el('account-delete-form').addEventListener('submit', async (e) => {
            e.preventDefault();
            if (!window.confirm('Are you 100% sure you want to permanently delete your account and ALL memories? This cannot be undone.')) return;
            try {
                const res = await apiFetch('/api/auth/account', {
                    method: 'DELETE',
                    body: JSON.stringify({ password: accountDeletePassword.value })
                });
                closeAccountModal();
                state.user = null;
                state.events = [];
                state.adminMode = false;
                state.guestScreen = 'home';
                updateSessionUI();
                showToast(res.message || 'Account permanently deleted.', 'info');
            } catch (err) {
                showToast(err.message || 'Could not delete account.', 'error');
            }
        });

        let adminUserSearchTimer;
        adminUserSearch.addEventListener('input', () => {
            clearTimeout(adminUserSearchTimer);
            adminUserSearchTimer = setTimeout(loadAdminUsers, 250);
        });

        let adminEventSearchTimer;
        adminEventSearch.addEventListener('input', () => {
            clearTimeout(adminEventSearchTimer);
            adminEventSearchTimer = setTimeout(loadAdminEvents, 250);
        });
        adminEventOwnerFilter.addEventListener('change', loadAdminEvents);
        adminEventCategoryFilter.addEventListener('change', loadAdminEvents);

        // Handle blocking Terms & Privacy Policy gate (for existing accounts that haven't accepted yet)
        el('terms-gate-form').addEventListener('submit', async (e) => {
            e.preventDefault();
            if (!termsGateCheckbox.checked) {
                showToast('Please check the box to agree to the policies.', 'error');
                return;
            }
            const btn = el('terms-gate-submit-btn');
            btn.disabled = true;
            try {
                const res = await apiFetch('/api/auth/accept-terms', {
                    method: 'POST',
                    body: JSON.stringify({ acceptedTerms: true })
                });
                state.user = res.user;
                termsGateModal.classList.add('hidden');
                if (state.user.role === 'admin') {
                    await openAdminPanel();
                } else {
                    updateSessionUI();
                    await fetchEvents();
                }
                showToast('Thank you for accepting the policies!', 'success');
            } catch (err) {
                showToast(err.message || 'Could not save policy acceptance.', 'error');
            } finally {
                btn.disabled = false;
            }
        });

        el('terms-gate-logout-btn').addEventListener('click', () => {
            el('logout-btn').click();
        });

        // Keyboard shortcuts
        document.addEventListener('keydown', (e) => {
            if (!termsGateModal.classList.contains('hidden')) return; // Cannot bypass terms gate with Esc
            if (e.key === 'Escape') {
                if (!feedbackModal.classList.contains('hidden')) closeFeedbackModal();
                else if (!issueModal.classList.contains('hidden')) closeIssueModal();
                else if (!accountModal.classList.contains('hidden')) closeAccountModal();
                else if (!eventModal.classList.contains('hidden')) closeEventModal();
                else if (!lightboxModal.classList.contains('hidden')) closeLightbox();
            } else if (!lightboxModal.classList.contains('hidden')) {
                if (e.key === 'ArrowLeft') lbPrevBtn.click();
                if (e.key === 'ArrowRight') lbNextBtn.click();
            }
        });
    }

    // --- Scroll Reveal for Home Page Sections ---
    function initScrollReveal() {
        const targets = document.querySelectorAll('.reveal-up');
        if (!targets.length) return;
        if (!('IntersectionObserver' in window)) {
            targets.forEach((n) => n.classList.add('is-visible'));
            return;
        }
        const observer = new IntersectionObserver(
            (entries) => {
                entries.forEach((entry) => {
                    if (entry.isIntersecting) {
                        entry.target.classList.add('is-visible');
                        observer.unobserve(entry.target);
                    }
                });
            },
            { threshold: 0.12 }
        );
        targets.forEach((n) => observer.observe(n));
    }

    // --- Boot ---
    async function init() {
        renderCategoryPills();
        bindEvents();
        initScrollReveal();

        // Detect reset token (?resetToken=...) or verify token (?verifyToken=...) links
        const params = new URLSearchParams(window.location.search);
        const resetToken = params.get('resetToken');
        const verifyToken = params.get('verifyToken');
        if (resetToken) {
            state.guestScreen = 'auth';
            el('reset-token').value = resetToken;
            switchAuthPanel('reset');
            window.history.replaceState({}, '', window.location.pathname);
        } else if (verifyToken) {
            try {
                await apiFetch('/api/auth/verify-email', {
                    method: 'POST',
                    body: JSON.stringify({ token: verifyToken })
                });
                showToast('Email verified successfully!', 'success');
            } catch (err) {
                showToast(err.message || 'Verification link invalid or expired.', 'error');
            }
            window.history.replaceState({}, '', window.location.pathname);
        }

        // Load server upload provider capabilities
        try {
            const cfg = await apiFetch('/api/config');
            if (cfg.mediaProviders) state.mediaProviders = cfg.mediaProviders;
        } catch (err) {
            console.warn('Could not fetch /api/config:', err.message);
        }
        updateProviderUI();

        // Check existing HttpOnly cookie session
        try {
            const me = await apiFetch('/api/auth/me');
            state.user = me.user;
        } catch (err) {
            state.user = null;
        }

        if (state.user && !state.user.acceptedTermsAt) {
            updateSessionUI(); // Show blocking terms gate modal before loading app data
        } else if (state.user && state.user.role === 'admin') {
            await openAdminPanel();
        } else {
            updateSessionUI();
            if (state.user) {
                await fetchEvents();
            }
        }
    }

    init();
});
