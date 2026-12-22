const API = 'https://apisite23.azurhosts.fr';

export async function applyRemoteTheme() {
    try {
        const res = await fetch(`${API}/api/launcher/theme`);
        const data = await res.json();
        for (const [key, value] of Object.entries(data.vars || {})) {
            if (/^--[a-z0-9-]+$/.test(key) && typeof value === 'string') {
                document.body.style.setProperty(key, value);
            }
        }
    } catch (e) { /* thème d'origine */ }
}
