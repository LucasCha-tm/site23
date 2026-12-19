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
            await this.saveData(account);
            popupLogin.closePopup();
        });
    }

    async saveData(connectionData) {
        let configClient = await this.db.readData('configClient');
        let account = await this.db.createData('accounts', connectionData)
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
        changePanel('home');
    }
}
export default Login;