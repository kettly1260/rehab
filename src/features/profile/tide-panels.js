import { PROFILE_ENTRIES } from './tide-catalog.js';

// Mount existing editors on demand without duplicating stores.
export function profilePanels({ data, host, doc, content, elements, jump, isCurrent }) {
    const { node, icon, button } = elements;
    const call = (name, ...args) => data()?.[name]?.(...args);
    const detail = text => node('p', 'panel-caption', text);
    let editorLoad, disposePane, refreshPane;
    const healthRooms = new Map();
    const loadEditors = () => editorLoad ||= import('./tide-pane-editors.js').catch(error => {
        editorLoad = null;
        throw error;
    });

    function chips(values) {
        const result = node('div', 'chips');
        for (const [title, value, extra] of values) {
            const one = node('span', 'chip');
            one.append(title + ' ', node('strong', '', value));
            if (extra) one.append(' ' + extra);
            result.append(one);
        }
        return result;
    }

    function menu(title, glyph, perform, caption = '') {
        const text = node('span', 'entry-copy');
        text.append(node('strong', '', title));
        if (caption) text.append(node('small', '', caption));
        return button('entry', perform, icon(glyph, 'emblem'), text, icon('chevron_right', 'chevron'));
    }


    function openLocal(label, load) {
        return async event => {
            const trigger = event.currentTarget;
            const focused = doc.activeElement;
            trigger.disabled = true;
            try {
                const open = await load();
                const active = doc.activeElement;
                if (trigger.isConnected && isCurrent() && [trigger, focused, doc.body].includes(active)) {
                    trigger.disabled = false;
                    trigger.focus({ preventScroll: true });
                    await open(trigger);
                }
            } catch {
                if (trigger.isConnected && isCurrent()) host.toast?.show?.(label + '未能打开，请重试。', 'error');
            } finally { trigger.disabled = false; }
        };
    }

    const openSchedule = openLocal('训练设置', async () => {
        const { openTrainingScheduleEditor } = await import('./training-schedule-editor.js');
        return () => openTrainingScheduleEditor(data(), host);
    });


    const clear = () => {
        disposePane?.();
        disposePane = refreshPane = undefined;
    };
    return {
        chips, menu, openSchedule,
        clear,
        paint(section, model, changed, retainedForm = null) {
            if (changed) clear();
            const library = ['actions', 'prescription-actions', 'routines', 'equipment'].includes(section);
            const insights = section === 'ai-overview' || section === 'ai-usage';
            const service = {
                sync: () => import('./tide-sync.js').then(m => m.mountSync),
                backup: () => import('./tide-backup.js').then(m => m.mountBackup),
                system: () => import('./tide-system.js').then(m => m.mountSystem)
            }[section];
            if (section === 'appearance' || section === 'ai-tasks' || section === 'ai-providers' || section === 'ai-search' || section === 'ai-prompts' || section === 'voice' || service || library || insights) {
                if (!changed && content.firstElementChild?.getAttribute('data-tide-pane-owner') === section) {
                    refreshPane?.();
                    return;
                }
                const load = () => {
                    const label = PROFILE_ENTRIES.get(section)?.title || '设置';
                    const wait = detail('正在加载' + label + '…');
                    wait.dataset.tidePaneOwner = section;
                    content.replaceChildren(wait);
                    const mount = section === 'appearance' ? () => host.theme.loadAppearance().then(m => () => m.mountAppearance(content, host.theme))
                        : library ? () => Promise.all([host.loadAppCss('68-tide-library'), import('./tide-library.js')]).then(([, m]) => () => {
                            const room = m.mountLibrary(section, { host, data, content });
                            refreshPane = room.refresh;
                            return room.dispose;
                        })
                        : section === 'ai-providers' ? () => Promise.all([host.loadAppCss('68-tide-provider-room'), import('./tide-provider-room.js')])
                            .then(([, m]) => () => m.mountProviderRoom({ host, content }))
                        : section === 'ai-search' ? () => Promise.all([host.loadAppCss('68-tide-provider-room'), import('./tide-search-room.js')])
                            .then(([, m]) => () => m.mountSearchRoom({ host, content }))
                        : insights ? () => import('./tide-ai-insights.js').then(m => () => m.mountAiInsights(section, { host, data, content, jump }))
                        : section === 'ai-prompts' ? () => Promise.all([host.loadAppCss('68-tide-provider-room'), import('./tide-prompt-room.js')])
                            .then(([, m]) => () => m.mountPromptRoom({ host, data, content }))
                        : section === 'voice' ? () => Promise.all([host.loadAppCss('68-tide-voice'), host.loadAppCss('68-tide-services'), import('./tide-voice.js')])
                            .then(([, , m]) => () => m.mountVoice({ host, data, content }))
                        : service ? () => Promise.all([host.loadAppCss('68-tide-services'), service()])
                            .then(([, render]) => () => render({ host, content, jump, retainedForm }))
                        : () => Promise.all([host.loadAppCss('68-tide-task-routes'), import('./tide-task-routes.js')])
                            .then(([, m]) => () => m.mountTaskRoutes({ host, content, jump }));
                    mount().then(open => {
                        if (!wait.isConnected || !isCurrent()) return;
                        disposePane = open();
                        content.firstElementChild?.setAttribute('data-tide-pane-owner', section);
                    }).catch(() => {
                        if (!wait.isConnected || !isCurrent()) return;
                        wait.textContent = label + '未能加载。';
                        wait.append(button('action', load, '重试'));
                    });
                };
                load();
                return;
            }
            if (section === 'health-profile' || section === 'prescriptions' || section === 'goals') {
                if (!changed && content.firstElementChild?.getAttribute('data-tide-pane-owner') === section
                    && !content.querySelector('[data-tide-refresh="true"]')
                    && (section !== 'goals' || host.goalDraftMirror?.prepared(data()))) return;
                const props = { host, data, jump, call };
                const prepareGoal = async () => {
                    await host.goalDraftMirror.prepare(data());
                    if (!host.goalDraftMirror.prepared(data())) await host.goalDraftMirror.prepare(data());
                };
                const showRoom = (kit, render) => {
                    const room = render(model, props, kit(props));
                    room.setAttribute('data-tide-pane-owner', section);
                    content.replaceChildren(room);
                };
                const cached = healthRooms.get(section);
                if (cached) {
                    if (section !== 'goals' || host.goalDraftMirror?.prepared(data())) { showRoom(cached[0], cached[1]); return; }
                    const wait = detail('正在核对目标草稿…');
                    wait.dataset.tidePaneOwner = section;
                    content.replaceChildren(wait);
                    prepareGoal().finally(() => {
                        if (wait.isConnected && isCurrent()) showRoom(cached[0], cached[1]);
                    });
                    return;
                }
                const load = () => {
                    const wait = detail('正在加载档案…');
                    wait.dataset.tidePaneOwner = section;
                    content.replaceChildren(wait);
                    const leaf = section === 'health-profile' ? import('./tide-health.js').then(m => m.healthPage)
                        : section === 'prescriptions' ? import('./tide-rx.js').then(m => m.prescriptionPage)
                        : import('./tide-goals.js').then(m => m.goalPage);
                    const goalRuntime = section === 'goals' ? host.loadAppScript('goal-plan').then(async () => {
                        data()?.refreshModules?.();
                        if (!data()?.bodyPlanFormState) throw new Error('Goal runtime unavailable');
                        await prepareGoal();
                    }) : null;
                    Promise.all([host.loadAppCss('68-tide-health'), loadEditors(), leaf, goalRuntime]).then(([, m, render]) => {
                        healthRooms.set(section, [m.paneKit, render]);
                        if (!wait.isConnected || !isCurrent()) return;
                        showRoom(m.paneKit, render);
                    }).catch(() => {
                        if (!wait.isConnected || !isCurrent()) return;
                        wait.textContent = '档案未能加载。';
                        wait.append(button('action', load, '重试'));
                    });
                };
                load();
                return;
            }
            content.replaceChildren();
        }
    };
}
