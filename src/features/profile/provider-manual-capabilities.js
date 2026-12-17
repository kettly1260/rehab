const knownNames = new Set(['text', 'vision', 'streaming', 'json', 'reasoning', 'websearch', 'nativewebsearchchat']);
const text = value => String(value == null ? '' : value);

export function normalizeManualCapabilities(value) {
    const known = {};
    const custom = [];
    const seen = new Set();
    text(value).split(',').forEach(item => {
        const capability = text(item).trim().toLowerCase();
        if (!capability || seen.has(capability)) return;
        seen.add(capability);
        if (capability === 'websearch' || capability === 'web_search') known.webSearch = true;
        else if (capability === 'nativewebsearchchat' || capability === 'native_web_search_chat') known.nativeWebSearchChat = true;
        else if (knownNames.has(capability)) known[capability] = true;
        else custom.push(capability);
    });
    return { known, custom };
}
