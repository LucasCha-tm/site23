const { shell } = require('electron');
const http = require('http');
const crypto = require('crypto');

// ===== À REMPLIR (valeurs publiques ; ne mets JAMAIS de "client secret" ici) =====
const AUTH0_DOMAIN = 'dev-3xhmun0l30uy8e70.eu.auth0.com';        // Domain de l'application Native
const AUTH0_CLIENT_ID = 'jBdD4T7XoUy7DinIn2hy0ETJYxJHwwVJ'; // Client ID de l'application Native
const AUTH0_AUDIENCE = 'https://api.site23';            // Identifier de l'API créée dans Auth0
const API_URL = 'https://apisite23.azurhosts.fr';              // adresse du serveur de comptes, sans "/" final
const REDIRECT_PORT = 41337;
// =================================================================================

const REDIRECT_URI = `http://127.0.0.1:${REDIRECT_PORT}/callback`;
const FALLBACK_DAYS = 30; // durée de session si Auth0 ne fournit pas de refresh token

class TemporaryError extends Error {}
/** Le compte Auth0 n'a pas encore de pseudo : le launcher affiche alors son propre champ de saisie. */
class NeedsProfile extends Error {}

let pending = null;          // jetons en attente du choix du pseudo (10 minutes)
const tokenCache = new Map(); // uuid -> { token, expires }
const LAUNCHER_API_ROUTES = new Map([
    ['/api/applications/forms', 'GET'],
    ['/api/applications', 'POST'],
    ['/api/me/applications', 'GET'],
    ['/api/me/notifications', 'GET']
]);
const remember = (uuid, tokens) => tokenCache.set(uuid, { token: tokens.access_token, expires: Date.now() + ((tokens.expires_in || 3600) - 60) * 1000 });

const b64url = (buf) => buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/** Panne réseau ou serveur indisponible (et non un refus définitif) */
function isTemporary(e) {
    return e instanceof TemporaryError || e instanceof TypeError
        || (e && (e.name === 'TimeoutError' || e.name === 'AbortError'))
        || /fetch failed|ENOTFOUND|ECONNREFUSED|ETIMEDOUT/i.test(String(e && e.message));
}

function page(title, message) {
    return `<!doctype html><meta charset="utf-8"><title>${esc(title)}</title>
<body style="font-family:sans-serif;background:#0b0b0b;color:#ece9e1;text-align:center;padding-top:20vh">
<h1>${esc(title)}</h1><p>${esc(message)}</p></body>`;
}

async function postToken(body) {
    const res = await fetch(`https://${AUTH0_DOMAIN}/oauth/token`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ client_id: AUTH0_CLIENT_ID, ...body }),
        signal: AbortSignal.timeout(15000)
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
        const err = new Error(data.error_description || data.error || `Erreur Auth0 (${res.status})`);
        if (res.status >= 500) err.name = 'TimeoutError'; // panne côté Auth0 : traitée comme temporaire
        throw err;
    }
    return data;
}

function apiFetch(path, token, options = {}) {
    return fetch(`${API_URL}${path}`, {
        ...options,
        headers: { Authorization: `Bearer ${token}`, ...(options.headers || {}) },
        signal: AbortSignal.timeout(10000)
    });
}

/** Construit le compte du launcher à partir du profil enregistré sur le serveur de comptes. */
async function buildAccount(tokens, previousRefresh, loginAt, interactive) {
    const res = await apiFetch('/api/me', tokens.access_token);

    if (res.status === 404) {
        if (interactive) throw new NeedsProfile('needs_profile');
        throw new Error("Ton compte n'a pas de pseudo, reconnecte-toi.");
    }
    if (res.status === 401) throw new Error('Connexion refusée par le serveur de comptes.');
    if (!res.ok) throw new TemporaryError('Le serveur de comptes ne répond pas, réessaie plus tard.');

    const profile = await res.json();

    // Signale au serveur de jeu que ce joueur est connecté depuis cette IP (sans bloquer)
    apiFetch('/api/me/session', tokens.access_token, { method: 'POST' }).catch(() => {});

    // Skin pour l'affichage de la tête dans le launcher
    let skin = null;
    if (profile.has_skin) {
        try {
            const s = await fetch(`${API_URL}/api/skins/${encodeURIComponent(profile.mc_name)}.png`, { signal: AbortSignal.timeout(10000) });
            if (s.ok) skin = `data:image/png;base64,${Buffer.from(await s.arrayBuffer()).toString('base64')}`;
        } catch (e) { /* pas de skin : tête par défaut */ }
    }

    const account = {
        access_token: crypto.randomBytes(16).toString('hex'),
        client_token: profile.uuid,
        uuid: profile.uuid,
        name: profile.mc_name,
        user_properties: '{}',
        meta: {
            online: false,
            type: 'Auth0',
            refresh_token: tokens.refresh_token || previousRefresh || null,
            login_at: loginAt || Date.now()
        }
    };
    if (skin) account.profile = { skins: [{ base64: skin }] };
    remember(profile.uuid, tokens);
    return account;
}

function login() {
    return new Promise((resolve, reject) => {
        const verifier = b64url(crypto.randomBytes(32));
        const challenge = b64url(crypto.createHash('sha256').update(verifier).digest());
        const state = b64url(crypto.randomBytes(16));
        let finished = false;

        function finish(error, value) {
            if (finished) return;
            finished = true;
            clearTimeout(timer);
            server.close();
            if (server.closeAllConnections) server.closeAllConnections();
            error ? reject(error) : resolve(value);
        }

        const server = http.createServer(async (req, res) => {
            const url = new URL(req.url, REDIRECT_URI);
            if (url.pathname !== '/callback') { res.writeHead(404); return res.end(); }
            const reply = (html) => { res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }); res.end(html); };

            const err = url.searchParams.get('error_description') || url.searchParams.get('error');
            if (url.searchParams.get('state') !== state || err || !url.searchParams.get('code')) {
                const msg = err || 'Réponse invalide.';
                reply(page('Connexion refusée', msg));
                return finish(new Error(msg));
            }
            let tokens;
            try {
                tokens = await postToken({
                    grant_type: 'authorization_code',
                    code: url.searchParams.get('code'),
                    code_verifier: verifier,
                    redirect_uri: REDIRECT_URI
                });
                const account = await buildAccount(tokens, undefined, undefined, true);
                reply(page('Connexion réussie', 'Tu peux fermer cette page et retourner sur le launcher.'));
                finish(null, account);
            } catch (e) {
                if (e instanceof NeedsProfile) {
                    pending = { tokens, at: Date.now() };
                    reply(page('Connexion réussie', 'Retourne sur le launcher pour choisir ton pseudo.'));
                    return finish(null, { needsProfile: true });
                }
                const msg = (isTemporary(e) && !(e instanceof TemporaryError)) ? 'Impossible de joindre le serveur. Réessaie plus tard.' : e.message;
                reply(page('Erreur', msg));
                finish(new Error(msg));
            }
        });

        const timer = setTimeout(() => finish(new Error('Connexion expirée (5 minutes).')), 5 * 60 * 1000);

        server.on('error', (e) => finish(new Error(
            e.code === 'EADDRINUSE' ? `Le port ${REDIRECT_PORT} est déjà utilisé.` : e.message
        )));

        server.listen(REDIRECT_PORT, '127.0.0.1', () => {
            const authorize = new URL(`https://${AUTH0_DOMAIN}/authorize`);
            authorize.search = new URLSearchParams({
                response_type: 'code',
                client_id: AUTH0_CLIENT_ID,
                redirect_uri: REDIRECT_URI,
                audience: AUTH0_AUDIENCE,
                scope: 'openid profile offline_access',
                code_challenge: challenge,
                code_challenge_method: 'S256',
                state: state
            }).toString();
            shell.openExternal(authorize.toString());
        });
    });
}

async function refresh(account) {
    const meta = (account && account.meta) || {};

    if (!meta.refresh_token) {
        if (Date.now() - (meta.login_at || 0) > FALLBACK_DAYS * 86400000) {
            throw new Error('Session expirée, reconnecte-toi.');
        }
        return account;
    }
    try {
        const tokens = await postToken({ grant_type: 'refresh_token', refresh_token: meta.refresh_token });
        return await buildAccount(tokens, meta.refresh_token, meta.login_at, false);
    } catch (e) {
        // Pas d'internet ou serveur en panne : on garde le compte tel quel au lieu de déconnecter le joueur
        if (isTemporary(e)) return account;
        throw e;
    }
}

const PROFILE_ERRORS = {
    invalid_name: 'Pseudo invalide : 3 à 16 caractères (lettres, chiffres, _).',
    already_set: 'Ton compte a déjà un pseudo, reconnecte-toi.',
    reserved: 'Ce pseudo est réservé à un joueur existant : contacte un administrateur.',
    taken: 'Ce pseudo est déjà pris.',
    too_many_requests: 'Trop de tentatives, patiente une minute.'
};

/** Appelé par le launcher après une connexion sans pseudo. */
async function createProfile(name) {
    if (!pending || Date.now() - pending.at > 10 * 60 * 1000) {
        throw new Error('La connexion a expiré : clique à nouveau sur Connexion.');
    }
    const res = await apiFetch('/api/me/profile', pending.tokens.access_token, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mc_name: name })
    });
    if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(PROFILE_ERRORS[data.error] || 'Le serveur de comptes a refusé le pseudo.');
    }
    const account = await buildAccount(pending.tokens, undefined, undefined, false);
    pending = null;
    return account;
}

/** Requête du launcher (boutique, session) avec le jeton du compte ; le jeton est renouvelé si besoin. */
async function api(account, path, method = 'GET', body) {
    const skinRoute = path === '/api/me/skin';
    const notificationReadRoute = /^\/api\/me\/notifications\/[A-Za-z0-9_-]{1,100}\/read$/.test(path);
    const expectedMethod = notificationReadRoute ? 'POST' : LAUNCHER_API_ROUTES.get(path);
    const restrictedRoute = expectedMethod !== undefined || notificationReadRoute;
    if (!skinRoute && !restrictedRoute && !/^\/api\/(shop|me\/session)(\/|$|\?)/.test(path)) {
        throw new Error('Route non autorisée.');
    }
    if (skinRoute && method !== 'PUT' && method !== 'DELETE') {
        throw new Error('Méthode non autorisée pour la gestion du skin.');
    }
    if (restrictedRoute && method !== expectedMethod) {
        throw new Error('Méthode non autorisée pour cette route.');
    }

    let requestBody;
    const headers = {};
    if (skinRoute && method === 'PUT') {
        let png;
        if (Buffer.isBuffer(body)) png = body;
        else if (ArrayBuffer.isView(body)) png = Buffer.from(body.buffer, body.byteOffset, body.byteLength);
        else if (body instanceof ArrayBuffer) png = Buffer.from(body);
        else throw new Error('Le fichier du skin est invalide.');

        const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
        if (png.length > 64 * 1024) throw new Error('Le skin ne doit pas dépasser 64 Ko.');
        if (png.length < 24 || !png.subarray(0, 8).equals(signature) || png.toString('ascii', 12, 16) !== 'IHDR') {
            throw new Error('Le fichier doit être une image PNG valide.');
        }
        const width = png.readUInt32BE(16);
        const height = png.readUInt32BE(20);
        if (width !== 64 || (height !== 64 && height !== 32)) {
            throw new Error('Le skin doit mesurer 64×64 ou 64×32 pixels.');
        }
        requestBody = png;
        headers['Content-Type'] = 'image/png';
    } else if (body) {
        requestBody = JSON.stringify(body);
        headers['Content-Type'] = 'application/json';
    }

    let entry = tokenCache.get(account.uuid);
    let newRefreshToken;
    if (!entry || entry.expires < Date.now()) {
        const current = account.meta && account.meta.refresh_token;
        if (!current) throw new Error('Session expirée : reconnecte-toi.');
        const tokens = await postToken({ grant_type: 'refresh_token', refresh_token: current });
        remember(account.uuid, tokens);
        entry = tokenCache.get(account.uuid);
        if (tokens.refresh_token && tokens.refresh_token !== current) newRefreshToken = tokens.refresh_token;
    }
    const res = await apiFetch(path, entry.token, {
        method,
        headers,
        body: requestBody
    });
    return { status: res.status, data: await res.json().catch(() => null), newRefreshToken };
}

module.exports = { login, refresh, createProfile, api };