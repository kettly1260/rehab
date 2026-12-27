import { paneKit } from './tide-pane-editors.js';
import { serviceKit } from './tide-services.js';

const modes = [['online-first', '在线优先'], ['local-first', '本地优先'], ['online-only', '仅在线'], ['local-only', '仅本地']];

export function mountVoice({ host, data, content }) {
    const { el, wrap, btn, note, icon, card, field, input, select, row, badge } = paneKit({ host });
    const service = serviceKit(host);
    const surface = wrap('pfSectionGroup');
    Object.assign(surface.dataset, { tideVoice: '', profileService: 'voice' });
    const owner = host.workoutVoice;
    const engine = host.voiceEngine;
    const current = () => engine.normalizeVoiceConfig(data()?.db?.voice);
    const currentRate = () => Number(data()?.db?.rate) || 1.1;
    const activeWorkout = () => Boolean(host.workout?.isPlaying || host.cardio?.isRunning);
    const notify = msg => host.toast?.show?.(msg, 'info');
    const commit = (patch, rate = currentRate()) => {
        const api = data();
        if (!api?.db) return;
        const before=current(), previousRate=currentRate();
        api.db.voice = engine.normalizeVoiceConfig({ ...before, ...patch });
        api.db.rate = rate;
        const changed=JSON.stringify(before)!==JSON.stringify(api.db.voice)||previousRate!==rate;
        api.save?.({ render: false, sync: changed });
        owner.init();
        paint();
    };
    const titleText = (value, extra = '') => [value, extra].filter(Boolean).join(' · ');
    let testValue = '', result = '只在点击后播报测试文本。若命中在线音源，该文本将发给所选服务。';
    let playing = false;

    function switchRow(title, hint, selected, onClick) {
        const toggle = btn('', onClick);
        toggle.className = 'pfSwitch';
        toggle.setAttribute('role', 'switch');
        toggle.setAttribute('aria-checked', String(selected));
        toggle.setAttribute('aria-label', title);
        toggle.append(el('i'));
        return wrap('pfListRow noIcon', wrap('pfRowBody', el('strong', '', title), el('small', '', hint)), toggle);
    }
    function importDialog(trigger) {
        const paste = input('pfLegadoJson', '', 'textarea', { rows: 5 });
        paste.placeholder = '粘贴 Legado TTS JSON';
        const status = note('可先查看解析结果；预览不会保存音源或发送音频。');
        status.setAttribute('role', 'status');
        const save = btn('确认导入音源', () => {
            if (!parsed || source !== paste.value) return;
            const before = current();
            close();
            commit({ engines: before.engines.concat(parsed.engines) });
        }, 'solid', 'pfLegadoConfirmBtn');
        save.disabled = true;
        let parsed = null;
        let source = '';
        paste.oninput = () => { parsed = null; save.disabled = true; };
        const preview = btn('预览解析结果', () => {
            try {
                parsed = engine.parseLegadoConfigWithWarnings(paste.value);
                source = paste.value;
                status.textContent = '校验通过：' + parsed.engines.length + ' 个在线音源'
                    + (parsed.warnings.length ? '；' + parsed.warnings.map(w => w.message).join('；') : '');
                save.disabled = false;
            } catch (error) {
                save.disabled = true;
                status.textContent = error.message;
            }
        });
        const close = service.sheet(trigger, '导入 Legado JSON', field('Legado JSON', paste), status,
            wrap('tideActions', btn('取消', () => close()), preview, save));
    }
    /** @param {HTMLButtonElement} trigger @param {{name?:string,url?:string,contentType?:string,header?:Record<string,string>} | null} [record] */
    function sourceDialog(trigger, record = null, index = -1) {
        const speed = owner.extractSpeedConfig(record?.url || '');
        const name = input('pfVoiceSourceName', record?.name);
        const url = input('pfVoiceSourceUrl', record?.url);
        const param = input('pfVoiceSpeedParam', speed.param);
        const expr = input('pfVoiceSpeedExpr', speed.expression);
        const type = input('pfVoiceSourceType', record?.contentType || 'audio/mpeg');
        const headers = input('pfVoiceSourceHeader', record?.header ? JSON.stringify(record.header, null, 2) : '', 'textarea', { rows: 3 });
        headers.autocomplete = 'off';
        headers.spellcheck = false;
        headers.setAttribute('data-1p-ignore', 'true');
        const status = note('');
        status.setAttribute('role', 'status');
        const confirm = btn('保存音源', () => {
            try {
                const header = headers.value.trim() ? JSON.parse(headers.value) : {};
                if (!header || Array.isArray(header) || typeof header !== 'object') throw new Error('Header JSON 必须是对象');
                const endpoint = owner.applySpeedConfig(url.value, param.value, expr.value);
                const [draft] = engine.parseLegadoConfigWithWarnings({ ...record, name: name.value,
                    url: endpoint, contentType: type.value, header }).engines;
                const voices = current().engines.slice();
                if (index >= 0 && voices[index]?.url !== record?.url) throw new Error('音源列表已变化，请重新打开。');
                if (index >= 0) voices[index] = draft;
                else voices.push(draft);
                close();
                commit({ engines: voices });
            } catch (error) {
                status.textContent = error.message;
            }
        }, 'solid', 'pfVoiceSaveSourceBtn');
        const close = service.sheet(trigger, index < 0 ? '手动新增音源' : '编辑在线音源',
            field('音源名称', name), field('音源 URL', url), field('语速参数名', param), field('语速表达式', expr),
            field('音频类型', type), field('Header JSON', headers), status, wrap('tideActions', btn('取消', () => close()), confirm));
    }
    async function play(index = undefined) {
        if (playing || activeWorkout()) return;
        playing = true;
        result = '测试中…';
        updateResult();
        try {
            const state = await owner.speak(testValue.trim() || '测试，一二三', { engineIndex: index, rate: currentRate() });
            result = titleText(state.engineId || '未播放', (state.elapsedMs || 0) + 'ms / ' + state.status);
        } catch {
            result = '测试未完成，请检查语音设置。';
        } finally {
            playing = false;
            updateResult();
        }
    }
    const updateResult = () => {
        if (!surface.isConnected) return;
        const active = activeWorkout();
        const status = surface.querySelector('#pfVoiceTestStatus');
        if (status) status.textContent = active ? '训练正在进行，测试播报已暂停；不会中断当前计时。' : result;
        for (const test of surface.querySelectorAll('[data-voice-test]')) test.disabled = playing || active;
    };

    function paint() {
        const version = current();
        const active = host.document.activeElement;
        const key = surface.contains(active) && active?.id;
        const priorities = wrap('pfSeg');
        for (const [mode, label] of modes) {
            const entry = btn(label, () => commit({ priority: mode }), '', 'pfVoicePrio_' + mode);
            entry.setAttribute('aria-pressed', String(version.priority === mode));
            priorities.append(entry);
        }
        const rate = input('pfVoiceRateInp', currentRate(), 'range', { min: '0.6', max: '1.8', step: '0.1' });
        const speedPreview = el('output', '', currentRate().toFixed(1) + '×');
        rate.oninput = () => { speedPreview.textContent = Number(rate.value).toFixed(1) + '×'; };
        rate.onchange = () => commit({}, Number(rate.value));
        const spoken = input('pfVoiceTestTextInp', testValue, 'text', { placeholder: '测试，一二三', maxLength: 200 });
        spoken.oninput = () => { testValue = spoken.value; };
        const status = note(result);
        status.id = 'pfVoiceTestStatus';
        status.setAttribute('role', 'status');
        const testBtn = btn('测试播报', () => play(), 'accent', 'pfVoiceTestBtn');
        testBtn.dataset.voiceTest = '';
        const daily = card('训练语音与引擎策略', '支持在线优先 / 本地优先 / 仅在线 / 仅本地',
            [wrap('tideForm', el('strong', '', '引擎优先级策略'), priorities, (() => {
                const line = el('label', 'pfVoiceRateRow');
                line.append(el('span', '', '播报语速'), rate, speedPreview);
                return line;
            })(), note('本地 Web Speech 使用设备默认音色。'),
            field('测试播报文本', spoken), testBtn, status)]);
        const importBtn = btn('导入 Legado JSON', () => importDialog(importBtn), 'accent', 'pfLegadoImportBtn');
        const addBtn = btn('手动新增音源', () => sourceDialog(addBtn), 'solid', 'pfLegadoAddBtn');
        const download = btn('导出音源', () => owner.exportEngines());
        const sources = version.engines.map((item, index) => {
            let hostname = '';
            try { hostname = new URL(item.url).hostname; } catch {}
            const title = item.name || 'Legado ' + (index + 1);
            const entry = row('globe', title, hostname, badge(item.contentType || 'audio/mpeg'),
                () => sourceDialog(entry, item, index));
            entry.id = 'pfLegadoRow_' + index;
            const test = btn('测试', () => play(index));
            test.dataset.voiceTest = '';
            const remove = () => {
                if (!host.confirm('删除这个音源？')) return;
                owner.deleteEngine(index);
                paint();
            };
            return wrap('pfVoiceSource', entry, wrap('tideActions',
                index > 0 && btn('上移', () => { owner.moveEngine(index, -1); paint(); }),
                index + 1 < version.engines.length && btn('下移', () => { owner.moveEngine(index, 1); paint(); }),
                test, btn('删除', remove, 'danger')));
        });
        const online = card('Legado 在线音源列表', '点击音源编辑 URL、Header JSON 与语速表达式',
            [sources.length ? wrap('pfList', ...sources) : note('尚无在线 Legado 音源。优先级为「仅在线」时不会回退。'),
                wrap('tideActions', importBtn, addBtn, sources.length && download)]);
        const timeout = input('pfVoiceTimeoutInp', version.timeoutMs, 'number', { min: '1000', max: '15000', step: '500' });
        timeout.onchange = () => commit({ timeoutMs: Math.max(1000, Math.min(15000, Number(timeout.value) || 4000)) });
        const cache = card('语音缓存与超时设置', '仅清理音频缓存，不触及训练或健康数据',
            [switchRow('启用 MP3 语音缓存', '音频缓存独立于训练记录', version.cache, () => commit({ cache: !version.cache })),
                field('在线首字节超时（毫秒 ms，范围 1000–15000）', timeout),
                btn('清空语音缓存（不影响训练历史）', () => {
                    if (host.confirm('清空语音缓存？这不会删除训练记录。')) owner.clearCache();
                }, 'danger')]);
        const locale = select('pfPrefLangSelect', host.i18n?.currentLocale || 'auto',
            [['auto', '跟随系统'], ['zh-CN', '简体中文'], ['en-US', 'English']]);
        locale.onchange = () => host.i18n?.setLocale?.(locale.value);
        const haptic = data()?.db?.prefs?.haptics !== false;
        const common = card('语言、触觉反馈与常规使用偏好', '与训练共享真实运行时偏好',
            [field('界面语言', locale), switchRow('触觉反馈（Haptics）', typeof host.navigator?.vibrate === 'function'
                ? '设备支持震动反馈' : '此设备或浏览器可能不支持震动', haptic, () => {
                host.haptics?.setEnabled?.(!haptic);
                notify('已保存触觉偏好。');
                paint();
            })]);
        surface.replaceChildren(daily, online, cache, common);
        updateResult();
        if (key) host.document.getElementById(key)?.focus({ preventScroll: true });
    }
    content.replaceChildren(surface);
    paint();
    service.listen(host, 'workout:state', updateResult);
    return service.dispose;
}
