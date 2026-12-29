/**
 * @author Luuxis
 * Luuxis License v1.0 (voir fichier LICENSE pour les détails en FR/EN)
 */
const { ipcRenderer } = require('electron');

import { popup, database, changePanel, accountSelect, addAccount, config, setStatus } from '../utils.js';

class Login {
    static id = "login";
    async init(config) {
        this.config = config;
        this.db = new database();
        this.getAuth0();

        document.querySelector('.cancel-home').addEventListener('click', () => {
            document.querySelector('.cancel-home').style.display = 'none'
            changePanel('settings')
        })
    }

    getAuth0() {
        let popupLogin = new popup();
        let loginHome = document.querySelector('.login-home');
        let connectBtn = document.querySelector('.connect-home');
        loginHome.style.display = 'block';

        connectBtn.addEventListener('click', async () => {
            connectBtn.disabled = true;
            popupLogin.openPopup({
                title: 'Connexion',
                content: 'Termine la connexion dans ton navigateur...',
                color: 'var(--color)'
            });

            let account = await ipcRenderer.invoke('auth0-login');
            connectBtn.disabled = false;

            if (!account || account.error) {
                popupLogin.openPopup({
                    title: 'Erreur',
                    content: (account && account.message) || 'Connexion annulée.',
                    options: true
                });
                return;
            }
            if (account.needsProfile) {
                popupLogin.closePopup();
                this.askPseudo(popupLogin);
                return;
            }
            await this.saveData(account);
            popupLogin.closePopup();
        });
    }

    /** Première connexion : le joueur choisit son pseudo directement dans le launcher. */
    askPseudo(popupLogin) {
        const home = document.querySelector('.login-home');
        const panel = document.querySelector('.login-pseudo');
        const input = document.querySelector('.email-pseudo');
        const valid = document.querySelector('.connect-pseudo');
        const cancel = document.querySelector('.cancel-pseudo');
        const error = (content) => popupLogin.openPopup({ title: 'Pseudo', content, options: true });
        if (!home || !panel || !input || !valid || !cancel) {
            console.error('[Auth0] Formulaire de choix du pseudo introuvable.');
            popupLogin.openPopup({
                title: 'Erreur',
                content: 'Le formulaire de création du pseudo est indisponible. Redémarre le launcher et réessaie.',
                options: true
            });
            return;
        }
        const back = () => { panel.style.display = 'none'; home.style.display = 'block'; };

        home.style.display = 'none';
        panel.style.display = 'block';
        input.value = '';
        input.focus();

        cancel.onclick = back;
        input.onkeydown = (event) => {
            if (event.key === 'Enter') valid.click();
        };
        valid.onclick = async () => {
            const name = input.value.trim();
            if (!/^[A-Za-z0-9_]{3,16}$/.test(name)) {
                return error('3 à 16 caractères : lettres, chiffres et _ uniquement.');
            }
            valid.disabled = true;
            popupLogin.openPopup({ title: 'Pseudo', content: 'Enregistrement...', color: 'var(--color)' });
            let account;
            try {
                account = await ipcRenderer.invoke('auth0-create-profile', name);
            } catch (e) {
                valid.disabled = false;
                return error(e.message || 'Impossible d’enregistrer ce pseudo.');
            }
            valid.disabled = false;
            if (!account || account.error) {
                return error((account && account.message) || 'Erreur.');
            }
            back();
            await this.saveData(account);
            popupLogin.closePopup();
        };
    }

    async saveData(connectionData) {
        let configClient = await this.db.readData('configClient');
        const accounts = await this.db.readAllData('accounts');
        const existing = accounts.filter(account => account.meta?.type === 'Auth0' && account.uuid === connectionData.uuid);
        let account;
        if (existing.length) {
            const current = existing.find(account => account.ID == configClient.account_selected)
                || existing.reduce((latest, item) => item.ID > latest.ID ? item : latest);
            account = { ...current, ...connectionData, ID: current.ID };
            await this.db.updateData('accounts', account, account.ID);
            for (const duplicate of existing) {
                if (duplicate.ID !== account.ID) await this.db.deleteData('accounts', duplicate.ID);
            }
        } else {
            account = await this.db.createData('accounts', connectionData);
        }
        let instanceSelect = configClient.instance_select
        let instancesList = await config.getInstanceList()
        configClient.account_selected = account.ID;

        for (let instance of instancesList) {
            if (instance.whitelistActive) {
                let whitelist = instance.whitelist.find(whitelist => whitelist == account.name)
                if (whitelist !== account.name) {
                    if (instance.name == instanceSelect) {
                        let newInstanceSelect = instancesList.find(i => i.whitelistActive == false)
                        configClient.instance_select = newInstanceSelect.name
                        await setStatus(newInstanceSelect.status)
                    }
                }
            }
        }

        await this.db.updateData('configClient', configClient);
        await addAccount(account);
        await accountSelect(account);
        document.dispatchEvent(new Event('site23-account-selected'));
        changePanel('home');
    }
}
export default Login;