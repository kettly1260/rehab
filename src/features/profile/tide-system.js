import { serviceKit } from './tide-services.js';

export function mountSystem({ host, content, jump }) {
    const kit = serviceKit(host);
    const { box, el, strong, hint, note, actions, tag, card, grid, fold, listen, dispose } = kit;
    const api = host.data;
    const device = host.navigator;
    const update = () => host.appUpdate;
    const section = box('pfSectionGroup');
    Object.assign(section.dataset, { profileService: 'system', profileSystem: '', tidePane: 'system' });
    const act = (id, label, next, tone = '') => {
        const button = kit.button(id, label, tone);
        listen(button, 'click', next);
        return button;
    };
    function toggle(id, label, onChange) {
        const check = el('input', '');
        Object.assign(check, { id, type: 'checkbox' });
        check.setAttribute('aria-label', label);
        const track = el('label', 'pfSwitch', check, el('i', ''));
        listen(check, 'change', async () => {
            check.disabled = true;
            try { await onChange(check.checked); } catch {
                host.toast?.show?.('实验设置未能保存，请重试。', 'error');
            } finally {
                check.disabled = false;
                if (section.isConnected) refresh();
            }
        });
        return [track, check];
    }
    const [bleControl, ble] = toggle('miScaleExperimentToggle', '小米体重秤实验开关', async enabled => {
        if (typeof api.toggleMiScaleExperiment !== 'function') await host.loadAppScript?.('health-weight');
        if (!section.isConnected) return;
        const toggleMi = api.toggleMiScaleExperiment || host.dataHealthWeight?.toggleMiScaleExperiment;
        if (!toggleMi) throw new Error('实验模块未加载');
        toggleMi.call(api, enabled);
    });
    const [acpControl, acp] = toggle('acpExperimentToggle', '远程 ACP 实验开关', enabled => api.toggleAcpPlugin?.(enabled));
    const btInfo = hint('');
    const signal = tag('');
    const acpInfo = hint('');
    const acpStatus = tag('');
    const goWeight = act('pfExpWeightBtn', '前往记录体重 ↗', () => {
        host.appRoute?.apply?.({ page: 'records', healthView: 'weight' });
    });
    const goAcp = act('acpExperimentQuickAction', '查看 AI 供应商中的 ACP 配置', () => jump('ai-providers'));
    const experiment = (label, description, check, badge, ...rest) => box('pfCard inset',
        box('pfCardHead', box('pfCardTitle', box('pfRowTitleLine', strong(label), tag('实验功能', 'warn'), ...badge), description), check),
        ...rest);
    const btCapability = note('');
    const availability = kit.row('浏览器蓝牙能力', '不主动扫描或连接设备；请从记录页明确发起读取。', 'bluetooth', 'rehab', signal);
    const experiments = card('实验功能', '实验开关只改变功能入口，不读取设备，也不连接远端服务。',
        experiment('小米体重秤蓝牙读取', btInfo, bleControl, [], availability, btCapability, actions(goWeight)),
        experiment('远程 Antigravity ACP 代理', acpInfo, acpControl, [acpStatus], actions(goAcp)));
    const details = grid([['运行版本', ''], ['缓存版本', ''], ['PWA 安装状态', ''], ['更新保护', '']]);
    const cells = details.querySelectorAll('strong');
    const updateStatus = note('');
    updateStatus.id = 'pfUpdateStatusMsg';
    updateStatus.setAttribute('role', 'status');
    const checkUpdate = act('pfCheckUpdateBtn', '检查更新', async () => {
        checkUpdate.disabled = true;
        updateStatus.textContent = '正在检查更新…';
        try {
            const checker = update() || await host.loadRehabAppUpdate?.();
            if (!section.isConnected) return;
            if (!checker?.checkNow) {
                updateStatus.textContent = '当前环境不支持检查更新。';
                return;
            }
            const result = await checker.checkNow();
            if (!section.isConnected) return;
            updateStatus.textContent = result?.ok
                ? result.updateFound ? '发现更新。活动训练结束后再确认安装。' : '已是最新版本。'
                : '暂未完成检查，请稍后重试。';
        } catch {
            if (section.isConnected) updateStatus.textContent = '检查失败，请稍后重试。';
        } finally {
            checkUpdate.disabled = false;
            if (section.isConnected) refresh();
        }
    }, 'accent');
    const compatibilityNotice = note('');
    let compatibilityStatus = 'unknown';
    void Promise.resolve(host.storageIdb?.get?.(api.DB_KEY + ':compat-mirror-status-v1')).then(value => {
        if (!section.isConnected) return;
        compatibilityStatus = value === 'degraded' ? 'degraded' : value === 'ok' ? 'ok' : 'unknown';
        compatibilityNotice.textContent = compatibilityStatus === 'degraded' ? '主数据库上次已成功保存；浏览器兼容副本未更新，请勿清除站点数据。' : '';
        refresh();
    }).catch(() => {});
    const diagnostics = el('pre', 'pfMonoBox', '');
    diagnostics.id = 'pfSanitizedDiagOutput';
    const copyStatus = note('');
    copyStatus.setAttribute('role', 'status');
    const copy = async value => {
        try {
            await device.clipboard.writeText(value);
            copyStatus.textContent = '已复制脱敏运行信息。';
            updateStatus.textContent = copyStatus.textContent;
        } catch {
            copyStatus.textContent = '当前无法使用剪贴板，可打开诊断区手动选择文本。';
            updateStatus.textContent = copyStatus.textContent;
        }
    };
    const copyVersion = act('pfCopyVersionBtn', '复制脱敏版本信息', () => copy([...cells].map(cell => cell.textContent).join(' · ')));
    section.append(experiments,
        card('应用信息与 PWA 更新保护', '检查不会直接重启；活动训练时由真实更新保护阻止立即替换。',
            details, updateStatus, actions(checkUpdate, copyVersion)),
        fold('调试与诊断工具（默认脱敏）', note('仅含结构计数和运行状态，不包含凭据、服务地址、健康档案或 AI 正文。'),
            compatibilityNotice, diagnostics, copyStatus, act('pfExportDiagBtn', '复制脱敏诊断报告', () => copy(diagnostics.textContent))));
    function refresh() {
        ble.checked = !!api.db?.prefs?.experiments?.miScaleBle;
        acp.checked = !!api.isAcpPluginEnabled?.();
        for (const [track, input] of [[bleControl, ble], [acpControl, acp]]) track.dataset.checked = String(input.checked);
        const supportsBluetooth = !!(host.isSecureContext && device.bluetooth);
        signal.textContent = supportsBluetooth ? 'API 可用' : '不支持';
        signal.className = 'pfTagBadge ' + (supportsBluetooth ? 'ok' : 'warn');
        btInfo.textContent = ble.checked ? '已启用实验入口，不表示设备已连接。' : '未启用。可在记录中手动录入体重。';
        btCapability.textContent = supportsBluetooth ? '浏览器提供 Web Bluetooth；仍需在体重页主动授权设备。' :
            '当前浏览器或环境不支持 Web Bluetooth，请改用手动录入。';
        acpInfo.textContent = acp.checked ? '允许配置远程 ACP；只有真实配置并连接后才可使用。' :
            '关闭时，对应 ACP 模型不可用。';
        acpStatus.textContent = acp.checked ? '已启用' : '不可用';
        acpStatus.className = 'pfTagBadge ' + (acp.checked ? 'ok' : 'danger');
        const installed = host.matchMedia?.('(display-mode: standalone)').matches || device.standalone === true;
        const pwa = installed ? '已在独立窗口运行' : host.__rehabInstallPrompt ? '可以安装' :
            'serviceWorker' in device ? '当前未独立运行' : '浏览器不支持离线安装';
        let cache = '暂无';
        try { cache = new URL(device.serviceWorker.controller.scriptURL).searchParams.get('v') || '已接管，版本未公布'; } catch {}
        let release = '';
        const asset = host.document.querySelector('link[href*="build/generated.css"]')?.href;
        try { release = new URL(asset).searchParams.get('v') || ''; } catch {}
        const version = String(update()?.version || release || '版本未知');
        const guard = update()?.deferredForSession ? '活动训练 · 已延迟' : '由应用更新保护管理';
        for (const [i, value] of [version, cache, pwa, guard].entries()) cells[i].textContent = value;
        const active = host.ai?.cfg?.profiles || [];
        const routes = host.ai?.cfg?.taskRoutes || {};
        diagnostics.textContent = JSON.stringify({
            version, serviceWorkerVersion: cache, pwa, syncMode: api.cfg.mode || 'none',
            syncState: host.syncStatus?.meta?.state || 'unknown',
            compatibilitySnapshot: compatibilityStatus,
            enabledProviders: active.filter(p => p.enabled !== false && !p.archived).length,
            taskOverrides: Object.keys(routes).length,
            experiments: { miScaleBle: ble.checked, acp: acp.checked }, redacted: true
        }, null, 2);
    }
    content.replaceChildren(section);
    for (const event of ['ai:acp-plugin-change', 'ai:ready', 'appinstalled']) listen(host, event, refresh);
    refresh();
    return dispose;
}
