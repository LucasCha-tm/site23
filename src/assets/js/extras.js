/**
 * Boutique et mods facultatifs.
 * Ajoute deux boutons dans la barre latérale de l'accueil, sans modifier le HTML.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const nodeFetch = require('node-fetch');
const { ipcRenderer } = require('electron');

import { database } from './utils.js';

const API_URL = 'https://apisite23.azurhosts.fr'; // adresse de ton API, sans "/" final
const CHOICES_KEY = 'site23.mods';                 // choix du joueur : { "fichier.jar": true/false }
const STATE_FILE = 'optional-mods.json';           // mods installés par le launcher (dans l'instance)
const JAR = /^[A-Za-z0-9 ._+()\[\]-]{1,120}\.jar$/;

// ------------------------------------------------------------------ petits outils
const h = (tag, props = {}, ...children) => {
    const element = document.createElement(tag);
    for (const [key, value] of Object.entries(props)) {
        if (key === 'class') element.className = value;
        else if (key.startsWith('on')) element.addEventListener(key.slice(2), value);
        else element[key] = value;
    }
    for (const child of children.flat()) if (child !== null && child !== undefined) element.append(child);
    return element;
};
const money = (n) => `${Number(n).toLocaleString('fr-FR', { maximumFractionDigits: 2 })} $`;
const choices = () => { try { return JSON.parse(localStorage.getItem(CHOICES_KEY)) || {}; } catch { return {}; } };
const isEnabled = (mod, chosen = choices()) => (typeof chosen[mod.filename] === 'boolean' ? chosen[mod.filename] : mod.default);

async function api(route, method = 'GET', body) {
    const db = new database();
    const configClient = await db.readData('configClient');
    const account = await db.readData('accounts', configClient.account_selected);
    if (!account || !account.meta || account.meta.type !== 'Auth0') {
        return { status: 0, data: null, message: 'Connecte-toi avec ton compte Site-23.' };
    }
    const res = await ipcRenderer.invoke('site23-api', account, route, method, body);
    if (res && res.newRefreshToken) {
        account.meta.refresh_token = res.newRefreshToken;
        await db.updateData('accounts', account, account.ID);
    }
    return res;
}

async function fetchMods() {
    const res = await nodeFetch(`${API_URL}/api/mods`, { timeout: 10000 });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    return data.mods.filter((mod) => JAR.test(mod.filename) && mod.url.startsWith('https://'));
}

// ------------------------------------------------------------------ installation des mods avant le lancement
const sha1File = (file) => crypto.createHash('sha1').update(fs.readFileSync(file)).digest('hex');

/** Télécharge les mods cochés, retire les autres, et les protège de la vérification des fichiers. */
export async function prepareOptionalMods(opt) {
    api('/api/me/session', 'POST').catch(() => {}); // signale la connexion au portier du serveur

    const instanceDir = path.join(opt.path, 'instances', opt.instance);
    const modsDir = path.join(instanceDir, 'mods');
    const stateFile = path.join(instanceDir, STATE_FILE);
    let installed = [];
    try { installed = JSON.parse(fs.readFileSync(stateFile, 'utf8')).filter((name) => JAR.test(name)); } catch { /* première fois */ }

    const protect = (names) => {
        opt.ignored = [...new Set([...(opt.ignored || []), STATE_FILE, ...names.map((name) => `mods/${name}`)])];
    };

    let mods;
    try {
        mods = await fetchMods();
    } catch (e) {
        console.warn('[mods] liste indisponible, on garde les mods déjà installés :', e.message);
        protect(installed);
        return;
    }

    const chosen = choices();
    const wanted = mods.filter((mod) => isEnabled(mod, chosen));
    fs.mkdirSync(modsDir, { recursive: true });

    // retire ce que le launcher avait installé et qui n'est plus voulu
    for (const name of installed) {
        if (!wanted.some((mod) => mod.filename === name)) fs.rmSync(path.join(modsDir, name), { force: true });
    }

    const present = [];
    for (const mod of wanted) {
        const target = path.join(modsDir, path.basename(mod.filename));
        try {
            if (!fs.existsSync(target) || sha1File(target) !== mod.sha1) {
                const res = await nodeFetch(mod.url, { timeout: 60000 });
                if (!res.ok) throw new Error(`HTTP ${res.status}`);
                const buffer = await res.buffer();
                if (crypto.createHash('sha1').update(buffer).digest('hex') !== mod.sha1) {
                    throw new Error('empreinte incorrecte');
                }
                fs.writeFileSync(`${target}.part`, buffer);
                fs.renameSync(`${target}.part`, target);
            }
            present.push(mod.filename);
        } catch (e) {
            console.warn(`[mods] ${mod.name} non installé : ${e.message}`);
        }
    }
    fs.writeFileSync(stateFile, JSON.stringify(present));
    protect(present);
    console.log(`[mods] facultatifs actifs : ${present.length ? present.join(', ') : 'aucun'}`);
}

// ------------------------------------------------------------------ fenêtres
let overlay = null;
let refreshTimer = null;

function closeOverlay() {
    clearTimeout(refreshTimer);
    if (overlay) overlay.remove();
    overlay = null;
}

function openOverlay(title) {
    closeOverlay();
    const body = h('div', { class: 'extras-body' });
    overlay = h('div', { class: 'extras-overlay', onclick: (e) => { if (e.target === overlay) closeOverlay(); } },
        h('div', { class: 'extras-window' },
            h('div', { class: 'extras-head' }, h('h2', { textContent: title }), h('button', { class: 'extras-close', textContent: '✕', onclick: closeOverlay })),
            body));
    document.body.append(overlay);
    return body;
}

const ORDER_STATUS = { pending: 'En attente', processing: 'En cours', delivered: 'Livré', failed: 'Échoué', cancelled: 'Annulé' };
const SHOP_ERRORS = {
    insufficient: "Tu n'as pas assez d'argent.", limit_reached: 'Tu as atteint la limite pour cet article.',
    too_many_pending: 'Trop d\'achats en attente : connecte-toi au serveur pour les recevoir.', no_item: "Cet article n'est plus disponible.",
    too_many_requests: 'Trop de requêtes, patiente un peu.'
};

async function renderShop(body, notice) {
    const res = await api('/api/shop').catch((e) => ({ status: 0, message: e.message }));
    if (overlay === null || !body.isConnected) return;
    if (res.status !== 200) {
        body.replaceChildren(h('p', { class: 'extras-error', textContent: res.message || 'La boutique ne répond pas.' }));
        return;
    }
    const data = res.data;
    const available = data.balance === null ? null : data.balance - data.reserved;

    const items = data.items.map((item) => h('div', { class: 'extras-card' },
        h('div', { class: 'extras-card-icon' },
            h('span', { class: 'extras-icon', textContent: item.icon || '◆' }),
            h('span', { class: 'extras-item-tag', textContent: item.require_online ? 'EN JEU' : 'ARTICLE' })),
        h('div', { class: 'extras-card-info' },
            h('strong', { class: 'extras-item-name', textContent: item.name }),
            h('p', { textContent: item.description })),
        item.require_online ? h('small', { class: 'extras-delivery', textContent: 'Livré quand tu es sur le serveur' }) : null,
        h('div', { class: 'extras-card-footer' },
            h('div', { class: 'extras-price', textContent: money(item.price) }),
            h('button', {
                class: 'extras-buy', textContent: 'Acheter',
                disabled: available !== null && available < item.price,
                onclick: async (event) => {
                    if (!confirm(`Acheter « ${item.name} » pour ${money(item.price)} ?`)) return;
                    event.target.disabled = true;
                    const result = await api('/api/shop/orders', 'POST', { item_id: item.id, request_id: crypto.randomUUID() })
                        .catch((e) => ({ status: 0, message: e.message }));
                    const message = result.status === 201 ? 'Achat enregistré !'
                        : (result.data && SHOP_ERRORS[result.data.error]) || result.message || 'Achat impossible.';
                    renderShop(body, message);
                }
            }))));

    const orders = data.orders.map((order) => h('div', { class: 'extras-row' },
        h('span', { textContent: `${order.item} (${money(order.price)})` }),
        h('span', { class: `extras-status ${order.status}`, textContent: ORDER_STATUS[order.status] || order.status }),
        order.detail ? h('small', { textContent: order.detail }) : null,
        order.status === 'pending' ? h('button', {
            class: 'extras-link', textContent: 'Annuler',
            onclick: async () => { await api(`/api/shop/orders/${order.id}/cancel`, 'POST'); renderShop(body); }
        }) : null));

    const balanceText = data.balance === null
        ? 'Solde inconnu : connecte-toi une fois sur le serveur.'
        : `Ton solde en jeu : ${money(data.balance)}${data.reserved ? ` (dont ${money(data.reserved)} réservés)` : ''}`;
    const catalog = h('section', { class: 'extras-catalog' },
        h('div', { class: 'extras-section-head' },
            h('div', {}, h('span', { class: 'extras-eyebrow', textContent: 'FAIS TON CHOIX' }),
                h('h3', { textContent: 'Les articles' })),
            h('span', { class: 'extras-count', textContent: `${data.items.length} article${data.items.length > 1 ? 's' : ''}` })),
        items.length ? h('div', { class: 'extras-grid' }, items)
            : h('p', { class: 'extras-empty', textContent: 'Aucun article pour le moment. Repasse bientôt !' }));

    body.replaceChildren(
        h('section', { class: 'extras-store-hero' },
            h('div', { class: 'extras-hero-copy' },
                h('span', { class: 'extras-eyebrow extras-hero-eyebrow', textContent: 'BOUTIQUE DU SERVEUR' }),
                h('h1', { textContent: 'La boutique' }),
                h('p', { textContent: 'Découvre les articles du serveur et retrouve tes achats au même endroit.' }),
                h('button', {
                    class: 'extras-browse', textContent: 'Découvrir les articles  ↓',
                    onclick: () => catalog.scrollIntoView({ behavior: 'smooth', block: 'start' })
                })),
            h('div', { class: 'extras-balance-card' },
                h('span', { class: 'extras-balance-label', textContent: 'TON SOLDE EN JEU' }),
                h('strong', { class: 'extras-balance-value', textContent: data.balance === null ? '—' : money(data.balance) }),
                h('span', { class: 'extras-balance-detail', textContent: data.balance === null
                    ? 'Connecte-toi une fois sur le serveur pour le consulter.'
                    : data.reserved ? `${money(data.reserved)} réservés sur tes achats.` : 'Prêt à être dépensé.' }))),
        notice ? h('p', { class: 'extras-notice', textContent: notice }) : '',
        catalog,
        orders.length ? h('section', { class: 'extras-orders' },
            h('div', { class: 'extras-section-head' },
                h('div', {}, h('span', { class: 'extras-eyebrow', textContent: 'SUIVI' }),
                    h('h3', { textContent: 'Mes achats' })),
                h('span', { class: 'extras-count', textContent: `${orders.length} commande${orders.length > 1 ? 's' : ''}` })),
            ...orders) : '');

    clearTimeout(refreshTimer);
    if (data.orders.some((order) => order.status === 'pending' || order.status === 'processing')) {
        refreshTimer = setTimeout(() => renderShop(body, notice), 4000);
    }
}

async function renderMods(body) {
    let mods;
    try {
        mods = await fetchMods();
    } catch (e) {
        body.replaceChildren(h('p', { class: 'extras-error', textContent: 'Impossible de récupérer la liste des mods.' }));
        return;
    }
    const chosen = choices();
    const rows = mods.map((mod) => {
        const enabled = isEnabled(mod, chosen);
        return h('label', { class: `extras-mod-card${enabled ? ' is-enabled' : ''}` },
            h('input', {
                class: 'extras-mod-input',
                type: 'checkbox',
                checked: enabled,
                onchange: (e) => {
                    const all = choices();
                    all[mod.filename] = e.target.checked;
                    localStorage.setItem(CHOICES_KEY, JSON.stringify(all));
                    const card = e.target.closest('.extras-mod-card');
                    card.classList.toggle('is-enabled', e.target.checked);
                    card.querySelector('.extras-mod-state').textContent = e.target.checked ? 'Activé' : 'Désactivé';
                }
            }),
            h('span', { class: 'extras-mod-visual' },
                h('span', { class: 'extras-mod-icon', textContent: '🧩' }),
                h('span', { class: 'extras-mod-spark', textContent: '✦' })),
            h('span', { class: 'extras-mod-copy' },
                h('strong', { textContent: mod.name }),
                h('small', { textContent: mod.description })),
            h('span', { class: 'extras-mod-state', textContent: enabled ? 'Activé' : 'Désactivé' }));
    });
    body.replaceChildren(
        h('section', { class: 'extras-mods-hero' },
            h('div', { class: 'extras-mods-hero-copy' },
                h('span', { class: 'extras-eyebrow', textContent: 'PERSONNALISE TON JEU' }),
                h('h1', { textContent: 'Mods facultatifs' }),
                h('p', { textContent: 'Choisis les améliorations que tu veux utiliser pour ta prochaine partie.' })),
            h('div', { class: 'extras-mods-hero-icon', textContent: '🧩' })),
        h('section', { class: 'extras-mods-section' },
            h('div', { class: 'extras-section-head' },
                h('div', {}, h('span', { class: 'extras-eyebrow', textContent: 'TON INSTALLATION' }),
                    h('h3', { textContent: 'Extensions disponibles' })),
                h('span', { class: 'extras-count', textContent: `${mods.length} mod${mods.length > 1 ? 's' : ''}` })),
            h('div', { class: 'extras-mods-tip' },
                h('span', { class: 'extras-mods-tip-icon', textContent: '↻' }),
                h('p', { textContent: 'Tes changements seront appliqués au prochain lancement du jeu.' })),
            rows.length ? h('div', { class: 'extras-mods-grid' }, rows)
                : h('p', { class: 'extras-empty', textContent: 'Aucun mod facultatif proposé pour le moment.' })));
}

/** À appeler une fois depuis home.js. */
export function initExtras() {
    const rail = document.querySelector('.home .rail');
    if (!rail || rail.querySelector('.extras-btn')) return;
    document.head.append(h('link', { rel: 'stylesheet', href: 'assets/css/extras.css' }));

    const spacer = rail.querySelector('.rail-spacer');
    const add = (glyph, title, render) => rail.insertBefore(h('button', {
        class: 'rail-item extras-btn', title, textContent: glyph,
        onclick: () => { const body = openOverlay(title); body.append(h('p', { textContent: 'Chargement…' })); render(body); }
    }), spacer);
    add('🛒', 'Boutique', renderShop);
    add('🧩', 'Mods facultatifs', renderMods);
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeOverlay(); });
}
