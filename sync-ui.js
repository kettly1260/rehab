// @ts-nocheck
(function () {
    window.syncUi = {
        readConfigForm(current = {}) {
            return {
                mode: document.getElementById('syncMode')?.value || current.mode || 'none',
                solSyncSpace: window.rehabAppendOnlyEnabled===true && document.getElementById('syncMode')?.value==='s3' && document.getElementById('syncSpace')?.value==='append-only-v3'?'append-only-v3':document.getElementById('syncSpace')?.value === 'isolated-v2' ? 'isolated-v2' : 'legacy-readonly',
                s3: {
                    endpoint: document.getElementById('s3Endpoint')?.value || '',
                    region: document.getElementById('s3Region')?.value || 'us-east-1',
                    bucket: document.getElementById('s3Bucket')?.value || '',
                    key: document.getElementById('s3Key')?.value || '',
                    secret: document.getElementById('s3Secret')?.value || ''
                },
                dav: {
                    url: document.getElementById('davUrl')?.value || '',
                    user: document.getElementById('davUser')?.value || '',
                    pass: document.getElementById('davPass')?.value || '',
                    path: document.getElementById('davPath')?.value || 'training_assistant_data.json'
                }
            };
        },

        writeConfigForm(cfg = {}) {
            const s3 = cfg.s3 || {};
            const dav = cfg.dav || {};
            const set = (id, value) => {
                const el = document.getElementById(id);
                if (el) el.value = value;
            };
            set('s3Endpoint', s3.endpoint || '');
            set('s3Region', s3.region || 'us-east-1');
            set('s3Bucket', s3.bucket || '');
            set('s3Key', s3.key || '');
            set('s3Secret', s3.secret || '');
            set('davUrl', dav.url || '');
            set('davUser', dav.user || '');
            set('davPass', dav.pass || '');
            set('davPath', dav.path || 'training_assistant_data.json');
            set('syncMode', cfg.mode || 'none');
            set('syncSpace', window.rehabAppendOnlyEnabled===true&&cfg.mode==='s3'&&cfg.solSyncSpace==='append-only-v3'?'append-only-v3':cfg.solSyncSpace === 'isolated-v2' ? 'isolated-v2' : 'legacy-readonly');
            this.renderSpaceControls(cfg);
        },

        renderSpaceControls(cfg) {
            const active = cfg.mode === 'webdav' || cfg.mode === 's3';
            const isolated = cfg.solSyncSpace === 'isolated-v2'||window.rehabAppendOnlyEnabled===true&&cfg.mode==='s3'&&cfg.solSyncSpace==='append-only-v3';
            document.getElementById('syncIsolatedActions')?.classList.toggle('hidden', !active || !isolated);
            document.getElementById('syncLegacyActions')?.classList.toggle('hidden', !active || isolated);
        },

        async inspectLegacy() {
            if (window.sync.isWritableSpace?.()) return;
            try {
                const result = await window.sync.verifyRemote();
                if (window.sync.isWritableSpace?.()) return;
                window.sync.setStatus('legacy', result.ok ? '旧快照可读取；本机数据未改动' : result.reason);
            } catch {
                window.sync.setStatus('legacy', '无法读取旧空间，请检查地址和凭据');
            }
        },

        async rebuildIsolated() {
            if (!window.sync.isIsolatedSpace() || !confirm('请先确认已拉取云端最新内容。重建只影响独立空间，不删除旧空间或原快照。确定继续？')) return;
            try {
                await window.sync.fullBackup();
            } catch (error) {
                window.sync.setStatus('error', error.message);
                alert(error.message);
            }
        },

        setStatus(state, detail = '') {
            const el = document.getElementById('syncStatus');
            if (!el) return;
            const map = {
                local: ['cloud_off', '本地'],
                legacy: ['lock', '旧空间只读'],
                isolated: ['cloud_off', '独立空间'],
                syncing: ['sync', '同步中'],
                cloud: ['cloud_done', '云端'],
                error: ['cloud_alert', '同步失败']
            };
            const [icon, label] = map[state] || map.local;
            el.innerHTML = `<span class="material-symbols-rounded" style="font-size:14px">${window.renderSafe?.escapeHtml(icon) || icon}</span> ${window.renderSafe?.escapeHtml(label) || label}`;
            el.dataset.state = state;
            el.dataset.detail = detail;
        },

        toggleFields(mode) {
            document.getElementById('s3Fields')?.classList.toggle('hidden', mode !== 's3');
            document.getElementById('webdavFields')?.classList.toggle('hidden', mode !== 'webdav');
            document.getElementById('syncSpaceFields')?.classList.toggle('hidden', mode === 'none');
        }
    };
})();
