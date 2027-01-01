import { selectedSite23Account, site23Api } from './utils/site23-api.js';

const h = (tag, props = {}, ...children) => {
    const element = document.createElement(tag);
    for (const [key, value] of Object.entries(props)) {
        if (key === 'class') element.className = value;
        else if (key.startsWith('aria-')) element.setAttribute(key, value);
        else if (key.startsWith('on')) element.addEventListener(key.slice(2), value);
        else element[key] = value;
    }
    for (const child of children.flat()) {
        if (child !== null && child !== undefined) element.append(child);
    }
    return element;
};

const TYPE_LABELS = {
    shop_purchase: 'Boutique',
    application_status: 'Candidature',
    maintenance: 'Maintenance'
};

let unreadNotifications = [];
let currentAccountId = null;
let overlay = null;
let overlayBody = null;
let overlayIsAutomatic = false;
let badge = null;
let stylesLoaded = false;
const dismissedAutomatic = new Set();

function ensureStyles() {
    if (stylesLoaded || document.getElementById('activities-styles')) return;
    document.head.append(h('link', {
        id: 'activities-styles',
        rel: 'stylesheet',
        href: 'assets/css/activities.css'
    }));
    stylesLoaded = true;
}

function updateBadge() {
    if (!badge) return;
    badge.hidden = unreadNotifications.length === 0;
    badge.textContent = unreadNotifications.length > 99 ? '99+' : String(unreadNotifications.length);
}

function formatDate(value) {
    const date = new Date(value);
    return Number.isNaN(date.getTime())
        ? ''
        : new Intl.DateTimeFormat('fr-FR', { dateStyle: 'medium', timeStyle: 'short' }).format(date);
}

function renderNotificationList() {
    if (!overlayBody || !overlayBody.isConnected) return;
    if (unreadNotifications.length === 0) {
        overlayBody.replaceChildren(h('p', {
            class: 'activities-empty',
            textContent: 'Tu es à jour : aucune notification non lue.'
        }));
        return;
    }

    overlayBody.replaceChildren(...unreadNotifications.map((notification) => {
        const error = h('p', { class: 'activities-notification-error', role: 'alert', hidden: true });
        const seen = h('button', {
            class: 'activities-notification-seen',
            type: 'button',
            textContent: 'J’ai vu',
            onclick: async () => {
                seen.disabled = true;
                error.hidden = true;
                const result = await site23Api(
                    `/api/me/notifications/${encodeURIComponent(String(notification.id))}/read`,
                    'POST'
                ).catch((e) => ({ status: 0, data: null, message: e.message }));
                if (result.status !== 200 && result.status !== 204) {
                    error.textContent = (result.data && result.data.message)
                        || result.message
                        || 'Impossible de marquer cette notification comme lue.';
                    error.hidden = false;
                    seen.disabled = false;
                    return;
                }
                unreadNotifications = unreadNotifications.filter((item) => String(item.id) !== String(notification.id));
                updateBadge();
                renderNotificationList();
                if (unreadNotifications.length === 0 && overlayIsAutomatic) closeOverlay();
            }
        });
        return h('article', {
            class: `activities-notification${notification.priority === 'important' ? ' important' : ''}`
        },
        h('div', { class: 'activities-notification-heading' },
            h('span', { class: 'activities-notification-type', textContent: TYPE_LABELS[notification.type] || 'Information' }),
            h('time', { textContent: formatDate(notification.created_at) })),
        h('h3', { textContent: notification.title || 'Nouvelle notification' }),
        h('p', { class: 'activities-notification-message', textContent: notification.message || '' }),
        error,
        seen);
    }));
}

function closeOverlay() {
    if (overlayIsAutomatic) {
        unreadNotifications
            .filter((notification) => notification.priority === 'important')
            .forEach((notification) => dismissedAutomatic.add(String(notification.id)));
    }
    if (overlay) overlay.remove();
    overlay = null;
    overlayBody = null;
    overlayIsAutomatic = false;
}

function openOverlay(automatic = false) {
    if (overlay) {
        if (automatic) overlayIsAutomatic = true;
        renderNotificationList();
        return;
    }
    overlayIsAutomatic = automatic;
    overlayBody = h('div', { class: 'activities-body activities-notifications-body' });
    overlay = h('div', {
        class: `activities-overlay${automatic ? ' notification-alert-overlay' : ''}`,
        onclick: (event) => { if (event.target === overlay) closeOverlay(); }
    }, h('section', { class: 'activities-window', 'aria-label': 'Notifications' },
        h('header', { class: 'activities-header' },
            h('h2', { textContent: automatic ? 'Notification importante' : 'Notifications' }),
            h('button', {
                class: 'activities-close',
                type: 'button',
                'aria-label': 'Fermer',
                textContent: '✕',
                onclick: closeOverlay
            })),
        overlayBody));
    document.body.append(overlay);
    renderNotificationList();
}

function showAutomaticNotifications() {
    const important = unreadNotifications.some((notification) =>
        notification.priority === 'important' && !dismissedAutomatic.has(String(notification.id)));
    if (important && !overlay) openOverlay(true);
}

async function refreshNotifications() {
    let account;
    try {
        account = await selectedSite23Account();
    } catch (error) {
        console.error('[Notifications] Impossible de lire le compte connecté :', error.message);
        return;
    }
    if (!account || !account.meta || account.meta.type !== 'Auth0') {
        currentAccountId = null;
        unreadNotifications = [];
        dismissedAutomatic.clear();
        updateBadge();
        if (overlay) closeOverlay();
        return;
    }

    const accountId = String(account.uuid);
    if (currentAccountId !== accountId) {
        currentAccountId = accountId;
        unreadNotifications = [];
        dismissedAutomatic.clear();
        updateBadge();
    }

    let result;
    try {
        result = await site23Api('/api/me/notifications');
    } catch (error) {
        console.warn('[Notifications] Le service est indisponible :', error.message);
        return;
    }
    if (!result || result.status !== 200 || !result.data || !Array.isArray(result.data.notifications)) {
        console.warn('[Notifications] Réponse API invalide ou indisponible :', result && result.message || result && result.status);
        return;
    }

    const valid = result.data.notifications.filter((notification) =>
        notification && /^[A-Za-z0-9_-]{1,100}$/.test(String(notification.id))
        && typeof notification.title === 'string'
        && typeof notification.message === 'string');
    if (valid.length !== result.data.notifications.length) {
        console.error('[Notifications] Une notification invalide a été ignorée.');
    }
    unreadNotifications = valid;
    updateBadge();
    renderNotificationList();
    showAutomaticNotifications();
}

export function initNotifications() {
    const rail = document.querySelector('.home .rail');
    if (!rail) return refreshNotifications;
    ensureStyles();

    let button = rail.querySelector('.notifications-btn');
    if (!button) {
        badge = h('span', { class: 'notifications-badge', hidden: true });
        button = h('button', {
            class: 'rail-item extras-btn notifications-btn',
            type: 'button',
            title: 'Notifications',
            'aria-label': 'Notifications',
            onclick: () => openOverlay(false)
        }, h('span', { class: 'notifications-icon', textContent: '🔔' }), badge);
        rail.insertBefore(button, rail.querySelector('.rail-spacer'));
    } else {
        badge = button.querySelector('.notifications-badge');
    }

    document.addEventListener('keydown', (event) => {
        if (event.key === 'Escape') closeOverlay();
    });
    document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible') refreshNotifications();
    });
    setInterval(() => {
        if (document.querySelector('.panel.home.active')) refreshNotifications();
    }, 45000);
    return refreshNotifications;
}
