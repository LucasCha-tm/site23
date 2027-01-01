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

const STATUS_LABELS = {
    submitted: 'Candidature envoyée',
    pending: 'En attente',
    reviewing: 'En cours de traitement',
    step_2: 'Étape 2 — Présentation et test théorique',
    step_3: 'Étape 3 — Entretien oral',
    accepted: 'Candidature validée',
    rejected: 'Candidature refusée'
};

const APPLICATION_ERRORS = {
    already_pending: 'Tu as déjà une candidature en attente pour ce formulaire.',
    too_many_requests: 'Trop de candidatures envoyées. Réessaie plus tard.',
    invalid_application: 'Les informations de la candidature sont invalides.'
};

const STAGES = [
    { number: 1, title: 'Étape 1 — Étude de la candidature', description: 'L’équipe examine ton dossier.' },
    { number: 2, title: 'Étape 2 — Présentation et test théorique', description: 'Présente-toi et passe le test théorique.' },
    { number: 3, title: 'Étape 3 — Entretien oral', description: 'Un entretien oral est organisé avec l’équipe.' }
];

let overlay = null;
let stylesLoaded = false;

function ensureStyles() {
    if (stylesLoaded || document.getElementById('activities-styles')) return;
    document.head.append(h('link', {
        id: 'activities-styles',
        rel: 'stylesheet',
        href: 'assets/css/activities.css'
    }));
    stylesLoaded = true;
}

function closeOverlay() {
    if (overlay) overlay.remove();
    overlay = null;
}

function openOverlay() {
    closeOverlay();
    const body = h('div', { class: 'activities-body' });
    overlay = h('div', {
        class: 'activities-overlay',
        onclick: (event) => { if (event.target === overlay) closeOverlay(); }
    }, h('section', { class: 'activities-window', 'aria-label': 'Candidatures' },
        h('header', { class: 'activities-header' },
            h('h2', { textContent: 'Candidatures' }),
            h('button', { class: 'activities-close', type: 'button', 'aria-label': 'Fermer', textContent: '✕', onclick: closeOverlay })),
        body));
    document.body.append(overlay);
    return body;
}

function showError(body, message) {
    body.replaceChildren(h('p', { class: 'activities-error', role: 'alert', textContent: message }));
}

function validForm(form) {
    if (!form || !/^[A-Za-z0-9_-]{1,64}$/.test(String(form.id))
        || typeof form.title !== 'string' || !Array.isArray(form.questions)
        || form.questions.length > 40) return false;

    const ids = new Set();
    return form.questions.every((question) => {
        if (!question || !/^[A-Za-z0-9_-]{1,64}$/.test(String(question.id))
            || ids.has(String(question.id)) || typeof question.label !== 'string'
            || !['text', 'textarea', 'select', 'checkbox'].includes(question.type)) return false;
        ids.add(String(question.id));
        return question.type !== 'select' || (Array.isArray(question.options) && question.options.length > 0
            && question.options.every((option) => option && typeof option.value === 'string' && typeof option.label === 'string'));
    });
}

function createQuestion(question) {
    const name = String(question.id);
    const required = Boolean(question.required);
    if (question.type === 'checkbox') {
        const control = h('input', { type: 'checkbox', name, required });
        return {
            node: h('label', { class: 'activities-question activities-checkbox' },
                control,
                h('span', { textContent: question.label })),
            control
        };
    }

    let control;
    if (question.type === 'textarea') {
        control = h('textarea', {
            name, required, rows: 4,
            maxLength: Math.min(Math.max(Number(question.max_length) || 2000, 1), 5000)
        });
    } else if (question.type === 'select') {
        control = h('select', { name, required },
            h('option', { value: '', textContent: 'Choisis une réponse…' }),
            question.options.map((option) => h('option', {
                value: option.value,
                textContent: option.label
            })));
    } else {
        control = h('input', {
            type: 'text', name, required,
            maxLength: Math.min(Math.max(Number(question.max_length) || 500, 1), 2000)
        });
    }
    return {
        node: h('label', { class: 'activities-question' },
            h('span', { textContent: question.label }),
            control),
        control
    };
}

function renderApplicationCard(application) {
    const status = String(application.status || 'pending');
    const statusClass = status === 'accepted' || status === 'rejected' ? status : '';
    const currentStage = status === 'accepted' ? 4
        : status === 'step_2' ? 2
            : status === 'step_3' ? 3 : Math.min(Math.max(Number(application.stage) || 1, 1), 3);
    const stages = STAGES.map((stage) => {
        const state = stage.number < currentStage ? 'complete'
            : stage.number === currentStage ? 'current' : 'upcoming';
        return h('li', { class: `activities-stage ${state}` },
            h('span', { class: 'activities-stage-number', textContent: String(stage.number) }),
            h('div', {},
                h('strong', { textContent: stage.title }),
                h('p', { textContent: stage.description })));
    });
    const info = application.staff_message || application.message;
    return h('article', { class: `activities-application ${statusClass}` },
        h('div', { class: 'activities-application-head' },
            h('div', {},
                h('h3', { textContent: application.form_title || application.title || 'Candidature' }),
                h('small', { textContent: application.updated_at ? `Mise à jour : ${formatDate(application.updated_at)}` : '' })),
            h('span', { class: 'activities-status', textContent: STATUS_LABELS[status] || status })),
        h('ol', { class: 'activities-stages' }, stages),
        info ? h('p', { class: 'activities-staff-message', textContent: info }) : null);
}

function formatDate(value) {
    const date = new Date(value);
    return Number.isNaN(date.getTime())
        ? ''
        : new Intl.DateTimeFormat('fr-FR', { dateStyle: 'medium', timeStyle: 'short' }).format(date);
}

async function renderApplications(body, notice) {
    let account;
    try {
        account = await selectedSite23Account();
    } catch (error) {
        showError(body, error.message);
        return;
    }
    if (!overlay || !body.isConnected) return;
    if (!account || !account.meta || account.meta.type !== 'Auth0') {
        showError(body, 'Connecte-toi avec ton compte Site-23 pour accéder aux candidatures.');
        return;
    }

    let formsResult;
    let applicationsResult;
    try {
        [formsResult, applicationsResult] = await Promise.all([
            site23Api('/api/applications/forms'),
            site23Api('/api/me/applications')
        ]);
    } catch (error) {
        showError(body, error.message);
        return;
    }
    if (!overlay || !body.isConnected) return;

    const forms = formsResult && formsResult.status === 200 && formsResult.data && Array.isArray(formsResult.data.forms)
        ? formsResult.data.forms : null;
    if (!forms) {
        showError(body, formsResult.message || 'Impossible de charger les formulaires de candidature.');
        return;
    }
    if (!forms.every(validForm)) {
        console.error('[Candidatures] Formulaire invalide reçu de l’API.');
        showError(body, 'Un formulaire reçu du site est incomplet ou invalide.');
        return;
    }

    const applications = applicationsResult && applicationsResult.status === 200 && applicationsResult.data
        && Array.isArray(applicationsResult.data.applications)
        ? applicationsResult.data.applications : null;
    if (applications && !applications.every((application) => application && typeof application === 'object'
        && !Array.isArray(application))) {
        console.error('[Candidatures] Liste de candidatures invalide reçue de l’API.');
        showError(body, 'La liste des candidatures reçue du site est invalide.');
        return;
    }
    const refresh = h('button', {
        class: 'activities-refresh',
        type: 'button',
        textContent: 'Actualiser',
        onclick: () => renderApplications(body)
    });
    const applicationSection = h('section', { class: 'activities-section' },
        h('div', { class: 'activities-section-title' },
            h('div', {},
                h('span', { class: 'activities-eyebrow', textContent: 'SUIVI' }),
                h('h3', { textContent: 'Mes candidatures' })),
            refresh),
        applications === null
            ? h('p', { class: 'activities-error', role: 'alert', textContent: applicationsResult.message || 'Impossible de charger le suivi des candidatures.' })
            : applications.length
                ? h('div', { class: 'activities-application-list' }, applications.map(renderApplicationCard))
                : h('p', { class: 'activities-empty', textContent: 'Tu n’as pas encore envoyé de candidature.' }));

    const formArea = h('section', { class: 'activities-section' });
    const formDescription = h('p', { class: 'activities-form-description' });
    const content = [
        h('section', { class: 'activities-hero' },
            h('span', { class: 'activities-eyebrow', textContent: 'REJOINS LE STAFF' }),
            h('h1', { textContent: 'Candidatures' }),
            h('p', { textContent: 'Les formulaires et leurs questions sont publiés par l’équipe sur le site.' })),
        notice ? h('p', { class: 'activities-success', role: 'status', textContent: notice }) : null,
        applicationSection,
        formArea
    ].filter(Boolean);
    body.replaceChildren(...content);

    if (forms.length === 0) {
        formArea.append(
            h('span', { class: 'activities-eyebrow', textContent: 'POSTULER' }),
            h('h3', { textContent: 'Aucun formulaire ouvert' }),
            h('p', { class: 'activities-empty', textContent: 'Les prochaines candidatures seront publiées ici.' }));
        return;
    }

    const formSelect = h('select', { class: 'activities-form-select', 'aria-label': 'Type de candidature' },
        forms.map((form) => h('option', { value: String(form.id), textContent: form.title })));
    const questionArea = h('div', { class: 'activities-questions' });
    const submitStatus = h('p', { class: 'activities-form-status', role: 'status', hidden: true });
    const submit = h('button', { class: 'activities-submit', type: 'submit', textContent: 'Envoyer ma candidature' });
    const form = h('form', { class: 'activities-form' });
    let activeForm = forms[0];
    let controls = [];

    const setActiveForm = () => {
        activeForm = forms.find((item) => String(item.id) === formSelect.value);
        formDescription.textContent = activeForm.description || '';
        formDescription.hidden = !activeForm.description;
        controls = activeForm.questions.map(createQuestion);
        questionArea.replaceChildren(...controls.map((item) => item.node));
        submitStatus.hidden = true;
    };

    formSelect.addEventListener('change', setActiveForm);
    form.addEventListener('submit', async (event) => {
        event.preventDefault();
        submit.disabled = true;
        submitStatus.hidden = false;
        submitStatus.className = 'activities-form-status';
        submitStatus.textContent = 'Envoi de ta candidature…';
        const responses = {};
        for (let index = 0; index < activeForm.questions.length; index++) {
            const question = activeForm.questions[index];
            const control = controls[index].control;
            responses[question.id] = question.type === 'checkbox' ? control.checked : control.value;
        }
        const result = await site23Api('/api/applications', 'POST', {
            form_id: activeForm.id,
            pseudo_minecraft: account.name,
            responses
        }).catch((error) => ({ status: 0, data: null, message: error.message }));

        if (result.status === 201) {
            await renderApplications(body, 'Ta candidature a bien été envoyée.');
            return;
        }
        submitStatus.className = 'activities-form-status error';
        submitStatus.textContent = APPLICATION_ERRORS[result.data && result.data.error]
            || (result.data && result.data.message)
            || result.message
            || 'Impossible d’envoyer ta candidature.';
        submit.disabled = false;
    });

    form.append(
        h('label', { class: 'activities-form-label' },
            h('span', { textContent: 'Poste souhaité' }),
            formSelect),
        questionArea,
        submitStatus,
        submit);
    formArea.append(
        h('span', { class: 'activities-eyebrow', textContent: 'POSTULER' }),
        h('h3', { textContent: 'Formulaire de candidature' }),
        formDescription,
        form);
    setActiveForm();
}

export function initApplications() {
    const rail = document.querySelector('.home .rail');
    if (!rail || rail.querySelector('.applications-btn')) return;
    ensureStyles();
    const spacer = rail.querySelector('.rail-spacer');
    const button = h('button', {
        class: 'rail-item extras-btn applications-btn',
        type: 'button',
        title: 'Candidatures',
        'aria-label': 'Candidatures',
        textContent: '📝',
        onclick: () => {
            const body = openOverlay();
            body.append(h('p', { class: 'activities-loading', textContent: 'Chargement…' }));
            renderApplications(body);
        }
    });
    rail.insertBefore(button, spacer);
    document.addEventListener('keydown', (event) => {
        if (event.key === 'Escape') closeOverlay();
    });
}
