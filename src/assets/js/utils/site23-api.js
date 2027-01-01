const { ipcRenderer } = require('electron');

import { database } from '../utils.js';

export async function selectedSite23Account() {
    const db = new database();
    const configClient = await db.readData('configClient');
    if (!configClient || !configClient.account_selected) return null;
    return db.readData('accounts', configClient.account_selected);
}

export async function site23Api(route, method = 'GET', body) {
    const account = await selectedSite23Account();
    if (!account || !account.meta || account.meta.type !== 'Auth0') {
        return { status: 0, data: null, message: 'Connecte-toi avec ton compte Site-23.' };
    }

    const result = await ipcRenderer.invoke('site23-api', account, route, method, body);
    if (result && result.newRefreshToken) {
        account.meta.refresh_token = result.newRefreshToken;
        const db = new database();
        await db.updateData('accounts', account, account.ID);
    }
    return result;
}
