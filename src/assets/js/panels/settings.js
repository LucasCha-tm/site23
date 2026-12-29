/**
 * @author Luuxis
 * Luuxis License v1.0 (voir fichier LICENSE pour les détails en FR/EN)
 */

import { changePanel, accountSelect, addAccount, database, skin2D, Slider, config, setStatus, popup, appdata, setBackground } from '../utils.js'
import { getPref, setPref, soundsEnabled, volume, musicEnabled, musicVolume } from '../prefs.js'
import { play } from '../sfx.js'
const { ipcRenderer, shell } = require('electron');

const STATUS_PAGE_URL = 'https://site23.betteruptime.com/'
const os = require('os');

class Settings {
    static id = "settings";
    async init(config) {
        this.config = config;
        this.db = new database();
        this.navBTN()
        this.railButtons()
        this.fxSettings()
        this.accounts()
        this.skinSettings()
        this.ram()
        this.javaPath()
        this.resolution()
        this.launcher()
    }

    fxSettings() {
        const sync = () => {
            const anim = getPref('animations', 'auto')
            document.querySelectorAll('.settings .fx-anim-btn').forEach(b => b.classList.toggle('active-fx', b.dataset.value === anim))

            const snd = soundsEnabled()
            document.querySelectorAll('.settings .fx-sound-btn').forEach(b => b.classList.toggle('active-fx', (b.dataset.value === 'on') === snd))
            const vol = document.querySelector('.settings .fx-volume')
            if (vol) vol.value = Math.round(volume() * 100)

            const mus = musicEnabled()
            document.querySelectorAll('.settings .fx-music-btn').forEach(b => b.classList.toggle('active-fx', (b.dataset.value === 'on') === mus))
            const mvol = document.querySelector('.settings .fx-music-volume')
            if (mvol) mvol.value = Math.round(musicVolume() * 100)
        }

        document.querySelectorAll('.settings .fx-anim-btn').forEach(b => b.addEventListener('click', () => {
            setPref('animations', b.dataset.value)
            sync()
        }))
        document.querySelectorAll('.settings .fx-sound-btn').forEach(b => b.addEventListener('click', () => {
            setPref('sounds', b.dataset.value === 'on')
            sync()
        }))
        document.querySelectorAll('.settings .fx-music-btn').forEach(b => b.addEventListener('click', () => {
            setPref('music', b.dataset.value === 'on')
            sync()
        }))

        const vol = document.querySelector('.settings .fx-volume')
        if (vol) {
            vol.addEventListener('input', e => setPref('volume', Number(e.target.value) / 100))
            vol.addEventListener('change', () => play('click'))
        }
        const mvol = document.querySelector('.settings .fx-music-volume')
        if (mvol) mvol.addEventListener('input', e => setPref('musicVolume', Number(e.target.value) / 100))

        sync()
    }

    railButtons() {
        // Accueil : même effet que le bouton « RETOUR »
        document.querySelector('.settings .rail-home')?.addEventListener('click', () => document.querySelector('#save').click())
        // Page de statut des serveurs (navigateur)
        document.querySelector('.settings .rail-status')?.addEventListener('click', () => shell.openExternal(STATUS_PAGE_URL))
    }

    navBTN() {
        document.querySelector('.nav-box').addEventListener('click', e => {
            if (e.target.classList.contains('nav-settings-btn')) {
                let id = e.target.id

                let activeSettingsBTN = document.querySelector('.active-settings-BTN')
                let activeContainerSettings = document.querySelector('.active-container-settings')

                if (id == 'save') {
                    if (activeSettingsBTN) activeSettingsBTN.classList.toggle('active-settings-BTN');
                    document.querySelector('#account').classList.add('active-settings-BTN');

                    if (activeContainerSettings) activeContainerSettings.classList.toggle('active-container-settings');
                    document.querySelector(`#account-tab`).classList.add('active-container-settings');
                    return changePanel('home')
                }

                if (activeSettingsBTN) activeSettingsBTN.classList.toggle('active-settings-BTN');
                e.target.classList.add('active-settings-BTN');

                if (activeContainerSettings) activeContainerSettings.classList.toggle('active-container-settings');
                document.querySelector(`#${id}-tab`).classList.add('active-container-settings');
            }
        })
    }

    accounts() {
        document.querySelector('.accounts-list').addEventListener('click', async e => {
            let popupAccount = new popup()
            try {
                let id = e.target.id
                if (e.target.classList.contains('account')) {
                    popupAccount.openPopup({
                        title: 'Connexion',
                        content: 'Veuillez patienter...',
                        color: 'var(--color)'
                    })

                    if (id == 'add') {
                        document.querySelector('.cancel-home').style.display = 'inline'
                        return changePanel('login')
                    }

                    let account = await this.db.readData('accounts', id);
                    let configClient = await this.setInstance(account);
                    await accountSelect(account);
                    configClient.account_selected = account.ID;
                    await this.db.updateData('configClient', configClient);
                    if (this.refreshSkinSettings) await this.refreshSkinSettings();
                    return;
                }

                if (e.target.classList.contains("delete-profile")) {
                    popupAccount.openPopup({
                        title: 'Connexion',
                        content: 'Veuillez patienter...',
                        color: 'var(--color)'
                    })
                    await this.db.deleteData('accounts', id);
                    let deleteProfile = document.getElementById(`${id}`);
                    let accountListElement = document.querySelector('.accounts-list');
                    accountListElement.removeChild(deleteProfile);

                    if (accountListElement.children.length == 1) return changePanel('login');

                    let configClient = await this.db.readData('configClient');

                    if (configClient.account_selected == id) {
                        let allAccounts = await this.db.readAllData('accounts');
                        configClient.account_selected = allAccounts[0].ID
                        accountSelect(allAccounts[0]);
                        let newInstanceSelect = await this.setInstance(allAccounts[0]);
                        configClient.instance_select = newInstanceSelect.instance_select
                        await this.db.updateData('configClient', configClient);
                        if (this.refreshSkinSettings) await this.refreshSkinSettings();
                        return;
                    }
                }
            } catch (err) {
                console.error(err)
            } finally {
                popupAccount.closePopup();
            }
        })
    }

    async skinSettings() {
        const preview = document.querySelector('.skin-preview');
        const fileInput = document.querySelector('.skin-file');
        const chooseButton = document.querySelector('.skin-choose');
        const uploadButton = document.querySelector('.skin-upload');
        const removeButton = document.querySelector('.skin-remove');
        const fileName = document.querySelector('.skin-file-name');
        const status = document.querySelector('.skin-status');
        if (!preview || !fileInput || !chooseButton || !uploadButton || !removeButton || !fileName || !status) return;

        let selectedBytes = null;
        const setStatus = (message, kind = '') => {
            status.textContent = message;
            status.className = `skin-status${kind ? ` ${kind}` : ''}`;
        };
        let selectedAccountId = null;
        const getSelectedAccount = async () => {
            const configClient = await this.db.readData('configClient');
            return configClient && configClient.account_selected
                ? this.db.readData('accounts', configClient.account_selected)
                : null;
        };
        const restoreControls = async () => {
            const account = await getSelectedAccount();
            const canManage = account?.meta?.type === 'Auth0';
            chooseButton.disabled = !canManage;
            fileInput.disabled = !canManage;
            uploadButton.disabled = !canManage || !selectedBytes;
            removeButton.disabled = !canManage || !account?.profile?.skins?.[0]?.base64;
        };
        const renderPreview = async (account) => {
            const skin = account?.profile?.skins?.[0]?.base64;
            removeButton.disabled = !skin;
            preview.style.backgroundImage = skin
                ? `url(${await new skin2D().creatHeadTexture(skin)})`
                : '';
        };
        this.refreshSkinSettings = async () => {
            const account = await getSelectedAccount();
            if (account?.ID !== selectedAccountId) {
                selectedAccountId = account?.ID || null;
                selectedBytes = null;
                fileInput.value = '';
                fileName.textContent = 'Aucun fichier sélectionné';
            }
            const canManage = account?.meta?.type === 'Auth0';
            chooseButton.disabled = !canManage;
            fileInput.disabled = !canManage;
            uploadButton.disabled = !canManage || !selectedBytes;
            if (!canManage) {
                removeButton.disabled = true;
                preview.style.backgroundImage = '';
                setStatus('Connecte-toi avec ton compte Site-23 pour gérer ton skin.');
            } else {
                try {
                    await renderPreview(account);
                    setStatus(selectedBytes
                        ? 'Fichier vérifié : prêt à être importé.'
                        : 'Sélectionne un PNG de 64 × 64 ou 64 × 32 pixels (64 Ko maximum).');
                } catch (e) {
                    console.error('[Skin] Impossible d’afficher le skin :', e);
                    setStatus('Impossible d’afficher le skin actuel.', 'error');
                }
            }
            return account;
        };
        document.addEventListener('site23-account-selected', () => this.refreshSkinSettings());
        await this.refreshSkinSettings();

        chooseButton.addEventListener('click', () => fileInput.click());
        fileInput.addEventListener('change', async () => {
            const file = fileInput.files[0];
            selectedBytes = null;
            uploadButton.disabled = true;
            if (!file) {
                fileName.textContent = 'Aucun fichier sélectionné';
                return;
            }
            fileName.textContent = file.name;
            try {
                if (file.size > 64 * 1024) throw new Error('Le fichier dépasse la limite de 64 Ko.');
                const bytes = new Uint8Array(await file.arrayBuffer());
                const signature = [137, 80, 78, 71, 13, 10, 26, 10];
                if (bytes.length < 24 || signature.some((value, index) => bytes[index] !== value)
                    || String.fromCharCode(...bytes.slice(12, 16)) !== 'IHDR') {
                    throw new Error('Choisis un fichier PNG valide.');
                }
                const dimensions = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
                const width = dimensions.getUint32(16);
                const height = dimensions.getUint32(20);
                if (width !== 64 || (height !== 64 && height !== 32)) {
                    throw new Error('Le skin doit mesurer 64 × 64 ou 64 × 32 pixels.');
                }
                selectedBytes = bytes;
                const dataUri = `data:image/png;base64,${Buffer.from(bytes).toString('base64')}`;
                preview.style.backgroundImage = `url(${await new skin2D().creatHeadTexture(dataUri)})`;
                uploadButton.disabled = false;
                setStatus('Fichier vérifié : prêt à être importé.');
            } catch (e) {
                selectedBytes = null;
                fileInput.value = '';
                fileName.textContent = 'Aucun fichier sélectionné';
                setStatus(e.message, 'error');
            }
        });

        uploadButton.addEventListener('click', async () => {
            if (!selectedBytes) return;
            const account = await getSelectedAccount();
            if (!account || account.meta?.type !== 'Auth0') {
                setStatus('Connecte-toi avec ton compte Site-23 pour gérer ton skin.', 'error');
                return;
            }
            chooseButton.disabled = true;
            uploadButton.disabled = true;
            removeButton.disabled = true;
            setStatus('Import du skin…');
            try {
                const result = await ipcRenderer.invoke('site23-api', account, '/api/me/skin', 'PUT', selectedBytes);
                if (result?.newRefreshToken) account.meta.refresh_token = result.newRefreshToken;
                if (result?.newRefreshToken) await this.db.updateData('accounts', account, account.ID);
                if (!result || result.status < 200 || result.status >= 300) {
                    const details = result?.data;
                    throw new Error((details && (details.message || details.error || details.detail))
                        || result?.message || `L’API a refusé le skin (HTTP ${result?.status || 0}).`);
                }
                if (!account.profile) account.profile = {};
                account.profile.skins = [{ base64: `data:image/png;base64,${Buffer.from(selectedBytes).toString('base64')}` }];
                await this.db.updateData('accounts', account, account.ID);
                await addAccount(account);
                await accountSelect(account);
                await renderPreview(account);
                selectedBytes = null;
                fileInput.value = '';
                fileName.textContent = 'Aucun fichier sélectionné';
                setStatus('Skin importé avec succès.', 'success');
            } catch (e) {
                console.error('[Skin] Échec de l’import :', e);
                setStatus(e.message || 'Impossible d’importer le skin.', 'error');
            } finally {
                await restoreControls();
            }
        });

        removeButton.addEventListener('click', async () => {
            const account = await getSelectedAccount();
            if (!account || account.meta?.type !== 'Auth0') {
                setStatus('Connecte-toi avec ton compte Site-23 pour gérer ton skin.', 'error');
                return;
            }
            if (!confirm('Retirer le skin de ton compte ?')) return;
            chooseButton.disabled = true;
            uploadButton.disabled = true;
            removeButton.disabled = true;
            setStatus('Suppression du skin…');
            try {
                const result = await ipcRenderer.invoke('site23-api', account, '/api/me/skin', 'DELETE');
                if (result?.newRefreshToken) account.meta.refresh_token = result.newRefreshToken;
                if (result?.newRefreshToken) await this.db.updateData('accounts', account, account.ID);
                if (!result || result.status < 200 || result.status >= 300) {
                    const details = result?.data;
                    throw new Error((details && (details.message || details.error || details.detail))
                        || result?.message || `L’API a refusé la suppression (HTTP ${result?.status || 0}).`);
                }
                if (account.profile) delete account.profile.skins;
                await this.db.updateData('accounts', account, account.ID);
                await addAccount(account);
                await accountSelect(account);
                await renderPreview(account);
                selectedBytes = null;
                fileInput.value = '';
                fileName.textContent = 'Aucun fichier sélectionné';
                setStatus('Skin retiré du compte.', 'success');
            } catch (e) {
                console.error('[Skin] Échec de la suppression :', e);
                setStatus(e.message || 'Impossible de supprimer le skin.', 'error');
            } finally {
                await restoreControls();
            }
        });
    }

    async setInstance(auth) {
        let configClient = await this.db.readData('configClient')
        let instanceSelect = configClient.instance_select
        let instancesList = await config.getInstanceList()

        for (let instance of instancesList) {
            if (instance.whitelistActive) {
                let whitelist = instance.whitelist.find(whitelist => whitelist == auth.name)
                if (whitelist !== auth.name) {
                    if (instance.name == instanceSelect) {
                        let newInstanceSelect = instancesList.find(i => i.whitelistActive == false)
                        configClient.instance_select = newInstanceSelect.name
                        await setStatus(newInstanceSelect.status)
                    }
                }
            }
        }
        return configClient
    }

    async ram() {
        let config = await this.db.readData('configClient');
        let totalMem = Math.trunc(os.totalmem() / 1073741824 * 10) / 10;
        let freeMem = Math.trunc(os.freemem() / 1073741824 * 10) / 10;

        document.getElementById("total-ram").textContent = `${totalMem} Go`;
        document.getElementById("free-ram").textContent = `${freeMem} Go`;

        let sliderDiv = document.querySelector(".memory-slider");
        sliderDiv.setAttribute("max", Math.trunc((80 * totalMem) / 100));

        let ram = config?.java_config?.java_memory ? {
            ramMin: config.java_config.java_memory.min,
            ramMax: config.java_config.java_memory.max
        } : { ramMin: "1", ramMax: "2" };

        if (totalMem < ram.ramMin) {
            config.java_config.java_memory = { min: 1, max: 2 };
            this.db.updateData('configClient', config);
            ram = { ramMin: "1", ramMax: "2" }
        };

        let slider = new Slider(".memory-slider", parseFloat(ram.ramMin), parseFloat(ram.ramMax));

        let minSpan = document.querySelector(".slider-touch-left span");
        let maxSpan = document.querySelector(".slider-touch-right span");

        minSpan.setAttribute("value", `${ram.ramMin} Go`);
        maxSpan.setAttribute("value", `${ram.ramMax} Go`);

        slider.on("change", async (min, max) => {
            let config = await this.db.readData('configClient');
            minSpan.setAttribute("value", `${min} Go`);
            maxSpan.setAttribute("value", `${max} Go`);
            config.java_config.java_memory = { min: min, max: max };
            this.db.updateData('configClient', config);
        });
    }

    async javaPath() {
        let javaPathText = document.querySelector(".java-path-txt")
        javaPathText.textContent = `${await appdata()}/${process.platform == 'darwin' ? this.config.dataDirectory : `.${this.config.dataDirectory}`}/runtime`;

        let configClient = await this.db.readData('configClient')
        let javaPath = configClient?.java_config?.java_path || 'Utiliser la version de java livre avec le launcher';
        let javaPathInputTxt = document.querySelector(".java-path-input-text");
        let javaPathInputFile = document.querySelector(".java-path-input-file");
        javaPathInputTxt.value = javaPath;

        document.querySelector(".java-path-set").addEventListener("click", async () => {
            javaPathInputFile.value = '';
            javaPathInputFile.click();
            await new Promise((resolve) => {
                let interval;
                interval = setInterval(() => {
                    if (javaPathInputFile.value != '') resolve(clearInterval(interval));
                }, 100);
            });

            if (javaPathInputFile.value.replace(".exe", '').endsWith("java") || javaPathInputFile.value.replace(".exe", '').endsWith("javaw")) {
                let configClient = await this.db.readData('configClient')
                let file = javaPathInputFile.files[0].path;
                javaPathInputTxt.value = file;
                configClient.java_config.java_path = file
                await this.db.updateData('configClient', configClient);
            } else alert("Le nom du fichier doit être java ou javaw");
        });

        document.querySelector(".java-path-reset").addEventListener("click", async () => {
            let configClient = await this.db.readData('configClient')
            javaPathInputTxt.value = 'Utiliser la version de java livre avec le launcher';
            configClient.java_config.java_path = null
            await this.db.updateData('configClient', configClient);
        });
    }

    async resolution() {
        let configClient = await this.db.readData('configClient')
        let resolution = configClient?.game_config?.screen_size || { width: 1920, height: 1080 };

        let width = document.querySelector(".width-size");
        let height = document.querySelector(".height-size");
        let resolutionReset = document.querySelector(".size-reset");

        width.value = resolution.width;
        height.value = resolution.height;

        width.addEventListener("change", async () => {
            let configClient = await this.db.readData('configClient')
            configClient.game_config.screen_size.width = width.value;
            await this.db.updateData('configClient', configClient);
        })

        height.addEventListener("change", async () => {
            let configClient = await this.db.readData('configClient')
            configClient.game_config.screen_size.height = height.value;
            await this.db.updateData('configClient', configClient);
        })

        resolutionReset.addEventListener("click", async () => {
            let configClient = await this.db.readData('configClient')
            configClient.game_config.screen_size = { width: '854', height: '480' };
            width.value = '854';
            height.value = '480';
            await this.db.updateData('configClient', configClient);
        })
    }

    async launcher() {
        let configClient = await this.db.readData('configClient');

        let maxDownloadFiles = configClient?.launcher_config?.download_multi || 5;
        let maxDownloadFilesInput = document.querySelector(".max-files");
        let maxDownloadFilesReset = document.querySelector(".max-files-reset");
        maxDownloadFilesInput.value = maxDownloadFiles;

        maxDownloadFilesInput.addEventListener("change", async () => {
            let configClient = await this.db.readData('configClient')
            configClient.launcher_config.download_multi = maxDownloadFilesInput.value;
            await this.db.updateData('configClient', configClient);
        })

        maxDownloadFilesReset.addEventListener("click", async () => {
            let configClient = await this.db.readData('configClient')
            maxDownloadFilesInput.value = 5
            configClient.launcher_config.download_multi = 5;
            await this.db.updateData('configClient', configClient);
        })

        let themeBox = document.querySelector(".theme-box");
        let theme = configClient?.launcher_config?.theme || "auto";

        if (theme == "auto") {
            document.querySelector('.theme-btn-auto').classList.add('active-theme');
        } else if (theme == "dark") {
            document.querySelector('.theme-btn-sombre').classList.add('active-theme');
        } else if (theme == "light") {
            document.querySelector('.theme-btn-clair').classList.add('active-theme');
        }

        themeBox.addEventListener("click", async e => {
            if (e.target.classList.contains('theme-btn')) {
                let activeTheme = document.querySelector('.active-theme');
                if (e.target.classList.contains('active-theme')) return
                activeTheme?.classList.remove('active-theme');

                if (e.target.classList.contains('theme-btn-auto')) {
                    setBackground();
                    theme = "auto";
                    e.target.classList.add('active-theme');
                } else if (e.target.classList.contains('theme-btn-sombre')) {
                    setBackground(true);
                    theme = "dark";
                    e.target.classList.add('active-theme');
                } else if (e.target.classList.contains('theme-btn-clair')) {
                    setBackground(false);
                    theme = "light";
                    e.target.classList.add('active-theme');
                }

                let configClient = await this.db.readData('configClient')
                configClient.launcher_config.theme = theme;
                await this.db.updateData('configClient', configClient);
            }
        })

        let closeBox = document.querySelector(".close-box");
        let closeLauncher = configClient?.launcher_config?.closeLauncher || "close-launcher";

        if (closeLauncher == "close-launcher") {
            document.querySelector('.close-launcher').classList.add('active-close');
        } else if (closeLauncher == "close-all") {
            document.querySelector('.close-all').classList.add('active-close');
        } else if (closeLauncher == "close-none") {
            document.querySelector('.close-none').classList.add('active-close');
        }

        closeBox.addEventListener("click", async e => {
            if (e.target.classList.contains('close-btn')) {
                let activeClose = document.querySelector('.active-close');
                if (e.target.classList.contains('active-close')) return
                activeClose?.classList.toggle('active-close');

                let configClient = await this.db.readData('configClient')

                if (e.target.classList.contains('close-launcher')) {
                    e.target.classList.toggle('active-close');
                    configClient.launcher_config.closeLauncher = "close-launcher";
                    await this.db.updateData('configClient', configClient);
                } else if (e.target.classList.contains('close-all')) {
                    e.target.classList.toggle('active-close');
                    configClient.launcher_config.closeLauncher = "close-all";
                    await this.db.updateData('configClient', configClient);
                } else if (e.target.classList.contains('close-none')) {
                    e.target.classList.toggle('active-close');
                    configClient.launcher_config.closeLauncher = "close-none";
                    await this.db.updateData('configClient', configClient);
                }
            }
        })
    }
}
export default Settings;