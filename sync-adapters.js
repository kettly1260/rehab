// @ts-nocheck
(function () {
    function requireS3Config() {
        const cfg = data.cfg.s3 || {};
        const { endpoint, region, bucket, key, secret } = cfg;
        if (!endpoint || !region || !bucket || !key || !secret) throw new Error('请完整填写 S3 参数');
        return cfg;
    }

    function checkMethod(method, headers) {
        if (['GET', 'HEAD', 'OPTIONS', 'PROPFIND'].includes(method)) return;
        if (data.cfg.solSyncSpace !== 'isolated-v2') throw new Error('旧版同步目录仅供读取，请先启用独立同步空间');
        // MKCOL is private to createDavDirs. Never accept a caller-provided MOVE/COPY destination.
        if (method !== 'PUT') throw new Error('不支持的同步写操作');
        const conditions = Object.entries(headers).filter(([name]) => /^if-(none-)?match$/i.test(name));
        if (conditions.length === 1) {
            const [name, value] = conditions[0];
            if (/^if-none-match$/i.test(name) ? value === '*' : /^"[^"\s]+"$/.test(value)) return;
        }
        throw new Error('同步写入需要唯一的条件写保护');
    }

    function checkRelativePath(key) {
        if (/[\\?#%\p{Cc}]/u.test(key) ||
            key.split('/').some(part => !part || part.trim() !== part || /^\.{1,2}$/.test(part))) {
            throw new Error('请检查独立同步目录和文件路径');
        }
    }

    function davTarget(remotePath) {
        const base = (data.cfg.dav?.url || '').trim().replace(/\/+$/, '');
        if (!base) throw new Error('请填写 WebDAV 地址');
        const root = window.syncAdapters.davRoot();
        const prefix = `${base}/${root ? `${root}/` : ''}`;
        const key = String(remotePath || '').replace(/^\/+/, '');
        if (data.cfg.solSyncSpace !== 'isolated-v2') return { url: prefix + key };
        // Only provision descendants of the chosen collection, never its ancestors.
        if (/[?#]/.test(prefix)) throw new Error('请检查 WebDAV 独立同步目录');
        checkRelativePath(key);
        return { url: prefix + 'sol-v2/' + key, prefix, dirs: ['sol-v2', ...key.split('/').slice(0, -1)] };
    }

    async function createDavDirs({ prefix, dirs }, authorization) {
        const headers = authorization ? { Authorization: authorization } : {};
        let url = prefix;
        for (const dir of dirs) {
            url += dir + '/';
            const res = await fetch(url, { method: 'MKCOL', headers, redirect: 'error' });
            if (res.status !== 201 && res.status !== 405) throw new Error(`WebDAV MKCOL ${res.status}`);
        }
    }

    window.syncAdapters = {
        async s3Req(sync, method, remotePath, body = null, extraHeaders = {}, options = {}) {
            extraHeaders = { ...extraHeaders };
            checkMethod(method, extraHeaders);
            const { endpoint, region, bucket, key, secret } = requireS3Config();
            const host = new URL(endpoint).host;
            const objectKey = options && options.s3Root
                ? String(remotePath || '').replace(/^\/+/, '')
                : (typeof sync.s3ObjectKey === 'function' ? sync.s3ObjectKey(remotePath) : String(remotePath || '').replace(/^\/+/, ''));
            if (method === 'PUT') {
                if (options?.s3Root || !objectKey.startsWith('rehab/sol-v2/') ||
                    /[?#]/.test(endpoint) || !/^[a-zA-Z0-9][\w.-]*$/.test(bucket)) {
                    throw new Error('只允许写入 S3 独立同步目录');
                }
                checkRelativePath(objectKey);
            }
            const path = `/${bucket}/${objectKey}`;
            if (body && typeof body.arrayBuffer === 'function') body = new Uint8Array(await body.arrayBuffer());
            const dt = new Date().toISOString().replace(/[:\-]|\.\d{3}/g, '');
            const date = dt.slice(0, 8);
            const hash = body
                ? await sync.sha256(body)
                : 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855';
            const conditions = Object.entries(extraHeaders).filter(([name]) => /^if-(none-)?match$/i.test(name))
                .map(([name, value]) => [name.toLowerCase(), String(value).trim().replace(/[ \t]+/g, ' ')]).sort();
            const signed = ['host', ...conditions.map(([name]) => name), 'x-amz-content-sha256', 'x-amz-date'].join(';');
            const conditionLines = conditions.map(([name, value]) => `${name}:${value}\n`).join('');
            const canon = `${method}\n${path}\n\nhost:${host}\n${conditionLines}x-amz-content-sha256:${hash}\nx-amz-date:${dt}\n\n${signed}\n${hash}`;
            const scope = `${date}/${region}/s3/aws4_request`;
            const stringToSign = `AWS4-HMAC-SHA256\n${dt}\n${scope}\n${await sync.sha256(canon)}`;
            const kDate = await sync.hmac('AWS4' + secret, date);
            const kRegion = await sync.hmac(kDate, region);
            const kService = await sync.hmac(kRegion, 's3');
            const kSigning = await sync.hmac(kService, 'aws4_request');
            const sig = Array.from(new Uint8Array(await sync.hmac(kSigning, stringToSign)))
                .map(x => x.toString(16).padStart(2, '0')).join('');

            return fetch(`${endpoint}${path}`, {
                method,
                ...(method === 'PUT' ? { redirect: 'error' } : {}),
                headers: {
                    Authorization: `AWS4-HMAC-SHA256 Credential=${key}/${scope}, SignedHeaders=${signed}, Signature=${sig}`,
                    'x-amz-date': dt,
                    'x-amz-content-sha256': hash,
                    'Content-Type': 'application/json',
                    ...extraHeaders
                },
                body
            });
        },

        async s3PutBlob(sync, remotePath, blob, contentType = 'application/octet-stream') {
            return this.s3Req(sync, 'PUT', remotePath, blob, { 'Content-Type': contentType, 'If-None-Match': '*' });
        },

        davRoot() {
            const cfg = data.cfg.dav || {};
            const raw = String(cfg.path || '').trim().replace(/^\/+|\/+$/g, '');
            if (!raw) return '';
            if (/\.json$/i.test(raw)) {
                const pos = raw.lastIndexOf('/');
                return pos >= 0 ? raw.slice(0, pos) : '';
            }
            return raw;
        },

        davUrl(remotePath) {
            return davTarget(remotePath).url;
        },

        basicAuth(user, pass) {
            const bytes = new TextEncoder().encode(`${user || ''}:${pass || ''}`);
            let binary = '';
            bytes.forEach(b => { binary += String.fromCharCode(b); });
            return btoa(binary);
        },

        davHeaders(extraHeaders = {}) {
            const { user, pass } = data.cfg.dav || {};
            const headers = { 'Content-Type': 'application/json', ...extraHeaders };
            if (user || pass) headers.Authorization = `Basic ${this.basicAuth(user, pass)}`;
            return headers;
        },

        async davReq(method, remotePath, body = null, extraHeaders = {}) {
            checkMethod(method, extraHeaders);
            const target = davTarget(remotePath);
            const headers = this.davHeaders(extraHeaders);
            const request = () => fetch(target.url, {
                method, headers, body, ...(target.dirs ? { redirect: 'error' } : {})
            });
            const response = await request();
            if (method !== 'PUT' || !target.dirs || response.status !== 409) return response;
            await createDavDirs(target, headers.Authorization);
            return request();
        },

        async webdavPutBlob(remotePath, blob, contentType = 'application/octet-stream') {
            const res = await this.davReq('PUT', remotePath, blob, { 'Content-Type': contentType, 'If-None-Match': '*' });
            if (!res.ok) throw new Error(`WebDAV PUT ${res.status}`);
            return res.headers.get('ETag') || '';
        }
    };
})();
