// @ts-check
/*! ST-LagFix Optimizer | Copyright Thiên Ngỗng Phi Tiên | PolyForm Strict License 1.0.0 (https://polyformproject.org/licenses/strict/1.0.0) */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { ST_SPEEDBOOST_FILES } from '../modules/st-workspace.mjs';

const REPO_ROOT = path.resolve(new URL('..', import.meta.url).pathname.replace(/^\/([A-Za-z]:\/)/, '$1'));
const MODULE_PATH = path.join(REPO_ROOT, 'extensions/ST-SpeedBoost/browser-cache-manager.js');

/**
 * Creates a spec-compliant in-memory Web Storage mock with optional quota/throw hooks.
 * @param {Record<string, string>} [initial]
 * @param {{ throwOnAccess?: boolean, quotaMaxBytes?: number }} [opts]
 */
function createMockStorage(initial = {}, opts = {}) {
    /** @type {Map<string, string>} */
    const map = new Map(Object.entries(initial));
    let quotaMaxBytes = opts.quotaMaxBytes ?? Infinity;

    const currentBytes = () => {
        let total = 0;
        for (const [k, v] of map.entries()) total += (k.length + v.length) * 2;
        return total;
    };

    const storage = {
        get length() {
            if (opts.throwOnAccess) throw new Error('SecurityError: storage disabled');
            return map.size;
        },
        key(index) {
            if (opts.throwOnAccess) throw new Error('SecurityError: storage disabled');
            const keys = [...map.keys()];
            return index >= 0 && index < keys.length ? keys[index] : null;
        },
        getItem(k) {
            if (opts.throwOnAccess) throw new Error('SecurityError: storage disabled');
            const key = String(k);
            return map.has(key) ? (map.get(key) ?? null) : null;
        },
        setItem(k, v) {
            if (opts.throwOnAccess) throw new Error('SecurityError: storage disabled');
            const key = String(k);
            const val = String(v);
            const prevLen = map.has(key) ? (key.length + String(map.get(key)).length) * 2 : 0;
            const nextBytes = currentBytes() - prevLen + (key.length + val.length) * 2;
            if (nextBytes > quotaMaxBytes) {
                const err = new Error('The quota has been exceeded.');
                err.name = 'QuotaExceededError';
                throw err;
            }
            map.set(key, val);
        },
        removeItem(k) {
            if (opts.throwOnAccess) throw new Error('SecurityError: storage disabled');
            map.delete(String(k));
        },
        clear() {
            if (opts.throwOnAccess) throw new Error('SecurityError: storage disabled');
            map.clear();
        },
        _setQuotaMaxBytes(limit) {
            quotaMaxBytes = limit;
        },
        _snapshot() {
            return Object.fromEntries(map.entries());
        },
    };
    return storage;
}

function createMockStyle() {
    /** @type {Map<string, string>} */
    const map = new Map();
    const raw = {
        setProperty(k, v) {
            if (v == null || v === '') map.delete(k);
            else map.set(k, String(v));
        },
        getPropertyValue(k) {
            return map.get(k) || '';
        },
    };
    return new Proxy(raw, {
        get(target, prop) {
            if (typeof prop === 'string' && !(prop in target)) {
                const kebab = prop.replace(/[A-Z]/g, (m) => `-${m.toLowerCase()}`);
                return map.get(kebab) || '';
            }
            return target[prop];
        },
        set(target, prop, value) {
            if (typeof prop === 'string' && !(prop in target)) {
                const kebab = prop.replace(/[A-Z]/g, (m) => `-${m.toLowerCase()}`);
                if (value == null || value === '') map.delete(kebab);
                else map.set(kebab, String(value));
                return true;
            }
            target[prop] = value;
            return true;
        },
    });
}

function matchesSimple(el, sel) {
    if (!el || el.nodeType !== 1) return false;
    let rest = sel.trim();
    if (!rest || rest === '*') return true;
    const tagM = rest.match(/^[a-zA-Z][a-zA-Z0-9_-]*/);
    if (tagM) {
        if (el.tagName.toUpperCase() !== tagM[0].toUpperCase()) return false;
        rest = rest.slice(tagM[0].length);
    }
    while (rest.length > 0) {
        if (rest.startsWith('#')) {
            const m = rest.match(/^#([^\s.#[\]]+)/);
            if (!m || el.id !== m[1]) return false;
            rest = rest.slice(m[0].length);
        } else if (rest.startsWith('.')) {
            const m = rest.match(/^\.([^\s.#[\]]+)/);
            if (!m || !el.classList.contains(m[1])) return false;
            rest = rest.slice(m[0].length);
        } else if (rest.startsWith('[')) {
            const m = rest.match(/^\[([^\]=]+)(?:="([^"]*)")?\]/);
            if (!m) return false;
            const val = el.getAttribute(m[1]);
            if (m[2] !== undefined ? val !== m[2] : val === null) return false;
            rest = rest.slice(m[0].length);
        } else {
            return false;
        }
    }
    return true;
}

/**
 * Lightweight mock DOM supporting events, selectors, attributes, form inputs, and SVG namespaces.
 */
function createMockDom() {
    /** @type {Set<string>} */
    const activeListeners = new Set();
    let listenerSeq = 0;
    /** @type {any} */
    let doc = null;

    function createNode(tagName, namespaceURI = 'http://www.w3.org/1999/xhtml') {
        /** @type {Map<string, string>} */
        const attrs = new Map();
        /** @type {Set<string>} */
        const classes = new Set();
        /** @type {Map<string, Array<{ fn: Function, token: string }>>} */
        const listeners = new Map();

        /** @type {any} */
        const el = {
            nodeType: 1,
            tagName: namespaceURI === 'http://www.w3.org/2000/svg' ? tagName : String(tagName).toUpperCase(),
            namespaceURI,
            ownerDocument: null,
            parentNode: null,
            parentElement: null,
            children: [],
            style: createMockStyle(),
            hidden: false,
            disabled: false,
            checked: false,
            value: '',
            type: '',
            files: [],
            _text: '',
            _innerHtmlCalls: 0,
            _clickCalls: 0,
            get innerHTML() {
                return '';
            },
            set innerHTML(_v) {
                el._innerHtmlCalls++;
            },
            get id() {
                return attrs.get('id') || '';
            },
            set id(v) {
                if (!v) attrs.delete('id');
                else attrs.set('id', String(v));
            },
            get className() {
                return [...classes].join(' ');
            },
            set className(v) {
                classes.clear();
                for (const c of String(v || '').split(/\s+/).filter(Boolean)) classes.add(c);
            },
            classList: {
                add(...ns) { for (const n of ns) if (n) classes.add(n); },
                remove(...ns) { for (const n of ns) classes.delete(n); },
                contains(n) { return classes.has(n); },
                toggle(n, force) {
                    const next = force === undefined ? !classes.has(n) : Boolean(force);
                    if (next) classes.add(n); else classes.delete(n);
                    return next;
                },
            },
            get textContent() {
                if (el.children.length === 0) return el._text;
                return el._text + el.children.map((c) => c.textContent || '').join('');
            },
            set textContent(v) {
                el._text = String(v ?? '');
                for (const c of el.children) {
                    c.parentNode = null;
                    c.parentElement = null;
                }
                el.children = [];
            },
            getAttribute(name) {
                if (name === 'class') return el.className || null;
                if (name === 'type') return el.type || attrs.get('type') || null;
                return attrs.has(name) ? (attrs.get(name) ?? null) : null;
            },
            setAttribute(name, val) {
                if (name === 'class') {
                    el.className = String(val);
                    return;
                }
                if (name === 'type') el.type = String(val);
                attrs.set(name, String(val));
            },
            removeAttribute(name) {
                if (name === 'class') classes.clear();
                else attrs.delete(name);
            },
            hasAttribute(name) {
                return attrs.has(name);
            },
            appendChild(child) {
                if (!child) return child;
                if (child.parentNode && Array.isArray(child.parentNode.children)) {
                    const idx = child.parentNode.children.indexOf(child);
                    if (idx >= 0) child.parentNode.children.splice(idx, 1);
                }
                child.parentNode = el;
                child.parentElement = el;
                el.children.push(child);
                return child;
            },
            removeChild(child) {
                const idx = el.children.indexOf(child);
                if (idx >= 0) el.children.splice(idx, 1);
                if (child) {
                    child.parentNode = null;
                    child.parentElement = null;
                }
                return child;
            },
            remove() {
                if (el.parentNode) el.parentNode.removeChild(el);
            },
            addEventListener(type, fn) {
                if (!listeners.has(type)) listeners.set(type, []);
                const token = `${type}:${++listenerSeq}`;
                listeners.get(type).push({ fn, token });
                activeListeners.add(token);
            },
            removeEventListener(type, fn) {
                const arr = listeners.get(type);
                if (!arr) return;
                const idx = arr.findIndex((item) => item.fn === fn);
                if (idx >= 0) {
                    activeListeners.delete(arr[idx].token);
                    arr.splice(idx, 1);
                }
            },
            dispatchEvent(evt) {
                const eventObj = typeof evt === 'string' ? { type: evt } : evt;
                eventObj.target = eventObj.target || el;
                eventObj.currentTarget = el;
                eventObj.preventDefault = eventObj.preventDefault || (() => {});
                const arr = [...(listeners.get(eventObj.type) || [])];
                for (const item of arr) item.fn(eventObj);
                return true;
            },
            click() {
                el._clickCalls++;
                if (el.disabled) return;
                if (el.tagName === 'INPUT' && el.type === 'checkbox') {
                    el.checked = !el.checked;
                    el.dispatchEvent({ type: 'change' });
                }
                el.dispatchEvent({ type: 'click' });
            },
            querySelector(sel) {
                for (const c of el.children) {
                    if (matchesSimple(c, sel)) return c;
                    const hit = c.querySelector(sel);
                    if (hit) return hit;
                }
                return null;
            },
            querySelectorAll(sel) {
                /** @type {any[]} */
                const out = [];
                const walk = (node) => {
                    for (const c of node.children) {
                        if (matchesSimple(c, sel)) out.push(c);
                        walk(c);
                    }
                };
                walk(el);
                return out;
            },
        };
        el.ownerDocument = doc;
        return el;
    }

    const body = createNode('body');
    doc = {
        body,
        createElement(tag) {
            return createNode(tag);
        },
        createElementNS(ns, tag) {
            return createNode(tag, ns);
        },
        getElementById(id) {
            return body.querySelector(`#${id}`);
        },
        _getActiveListenerCount() {
            return activeListeners.size;
        },
    };
    body.ownerDocument = doc;
    return doc;
}

// ---------------------------------------------------------------------------
// 1. Static hygiene & ST_SPEEDBOOST_FILES registration
// ---------------------------------------------------------------------------

test('V15.5-2.1: ST_SPEEDBOOST_FILES registers browser-cache-manager.js and static hygiene invariants hold', () => {
    assert.equal(
        ST_SPEEDBOOST_FILES.includes('browser-cache-manager.js'),
        true,
        'ST_SPEEDBOOST_FILES must include browser-cache-manager.js',
    );
    assert.equal(fs.existsSync(MODULE_PATH), true, 'browser-cache-manager.js must exist');

    const src = fs.readFileSync(MODULE_PATH, 'utf8');
    const lines = src.split(/\r?\n/);
    assert.equal(lines[0], '// @ts-check', 'Line 1 must be // @ts-check');
    assert.match(lines[1] || '', /PolyForm Strict License 1\.0\.0/, 'Line 2 must contain PolyForm Strict License 1.0.0 header');

    assert.equal(/from\s+['"][^'"]*modules\//.test(src), false, 'Sidecar must NEVER import modules/*');
    assert.equal(/shared-constants\.mjs/.test(src), false, 'Sidecar must NEVER import shared-constants.mjs');
    assert.equal(/\beval\s*\(/.test(src), false, 'Sidecar must NEVER use eval()');
    assert.equal(/\bnew\s+Function\b/.test(src), false, 'Sidecar must NEVER use new Function');
    assert.equal(/\/api\/settings\/save/.test(src), false, 'Sidecar must NEVER call /api/settings/save');
    assert.equal(/document\.cookie/.test(src), false, 'Sidecar must NEVER touch document.cookie');
    assert.equal(/document\.documentElement\.style/.test(src), false, 'Sidecar must NEVER write document.documentElement.style');
    assert.equal(/html\[style/.test(src), false, 'Sidecar must NEVER reference html[style');
    assert.equal(/__ST_[A-Z0-9_]+__\s*=(?!=)/.test(src), false, 'Sidecar must NEVER assign __ST_*__ globals');
    assert.equal(/\.innerHTML\s*=/.test(src), false, 'Sidecar must NEVER write innerHTML directly (zero XSS)');
    assert.equal(/\.menu_button\b/.test(src), false, 'Sidecar must NEVER use .menu_button class');
    assert.equal(/\.toSorted\s*\(/.test(src), false, 'Sidecar must avoid ES2023 Array#toSorted for Safari 14-15 WebKit compatibility');

    const indexLines = fs.readFileSync(path.join(REPO_ROOT, 'extensions/ST-SpeedBoost/index.js'), 'utf8').split(/\r?\n/).length;
    const patcherLines = fs.readFileSync(path.join(REPO_ROOT, 'modules/patcher.mjs'), 'utf8').split(/\r?\n/).length;
    assert.ok(indexLines < 650, `index.js must stay < 650 lines (got ${indexLines})`);
    assert.ok(patcherLines < 600, `patcher.mjs must stay < 600 lines (got ${patcherLines})`);
});

// ---------------------------------------------------------------------------
// 2. Key classification, core locks, prefix grouping & UTF-16 byte sizing
// ---------------------------------------------------------------------------

test('V15.5-2.2: classifyStorageKey locks all 8 ST-LagFix core keys, ST core keys, marks 4 safe caches, and groups prefixes', async () => {
    const mod = await import('../extensions/ST-SpeedBoost/browser-cache-manager.js');

    assert.equal(Object.isFrozen(mod.PROTECTED_LOCAL_KEYS), true);
    assert.equal(Object.isFrozen(mod.SAFE_ST_LAGFIX_CACHE_KEYS), true);
    assert.equal(mod.LOCAL_STORAGE_QUOTA_BYTES, 5 * 1024 * 1024);

    const expectedProtected = [
        'st_speedboost_prefs_v2',
        'st_sb_floating_dock_v1',
        'st_sb_ui_theme_v1',
        'st_sb_hide_floating_widgets_v1',
        'st_sb_local_ext_filter_v1',
        'st_sb_mobile_th_gate_v1',
        'st_sb_mobile_hydrate_v1',
        'st_sb_ios_recovery_v1',
    ];
    assert.equal(mod.PROTECTED_LOCAL_KEYS.size, 8);
    for (const key of expectedProtected) {
        assert.equal(mod.PROTECTED_LOCAL_KEYS.has(key), true, `Missing protected key ${key}`);
        const cls = mod.classifyStorageKey(key, 'local');
        assert.equal(cls.groupId, 'protected:st-lagfix');
        assert.equal(cls.category, 'protected');
        assert.equal(cls.locked, true);
    }

    const expectedSafe = [
        'st_sb_laglog_session_v1',
        'st_sb_last_diag_score_v1',
        'st_v9_vibrant_cache_v1',
        'st_sb_tab_forensics_v1',
    ];
    assert.equal(mod.SAFE_ST_LAGFIX_CACHE_KEYS.size, 4);
    for (const key of expectedSafe) {
        assert.equal(mod.SAFE_ST_LAGFIX_CACHE_KEYS.has(key), true, `Missing safe key ${key}`);
        const cls = mod.classifyStorageKey(key, 'local');
        assert.equal(cls.groupId, 'safe:st-lagfix-cache');
        assert.equal(cls.category, 'safe-cache');
        assert.equal(cls.locked, false);
    }

    for (const stKey of [
        'NavLockOn',
        'language',
        'theme',
        'BigAvatars',
        'MovingUI',
        'NoBlur',
        'AutoScroll',
        'selected_group',
        'selected_character',
        'active_character',
        'SillyTavern_ThemePrefs',
        'ST_BackgroundCache',
        'st_core_layout',
        'power_user_compact',
        'chat_display_mode',
    ]) {
        const cls = mod.classifyStorageKey(stKey, 'local');
        assert.equal(cls.groupId, 'protected:sillytavern', `Expected ST core group for ${stKey}`);
        assert.equal(cls.category, 'protected');
        assert.equal(cls.locked, true);
    }

    const p1 = mod.classifyStorageKey('cardA-fab-pos', 'local');
    const p2 = mod.classifyStorageKey('cardA-theme:v2', 'local');
    assert.equal(p1.groupId, 'prefix:carda');
    assert.equal(p2.groupId, 'prefix:carda');
    assert.equal(p1.category, 'card-ext');
    assert.equal(p1.locked, false);

    const p3 = mod.classifyStorageKey('extX_cfg', 'local');
    assert.equal(p3.groupId, 'prefix:extx');
    assert.equal(p3.groupLabel, 'Nhóm: extX');

    const singleCharPrefix = mod.classifyStorageKey('a_flag', 'local');
    const noDelim = mod.classifyStorageKey('standalonekey', 'local');
    assert.equal(singleCharPrefix.groupId, 'prefix:other');
    assert.equal(noDelim.groupId, 'prefix:other');

    const sessSafe1 = mod.classifyStorageKey('st_speedboost_host_ram_gb', 'session');
    const sessSafe2 = mod.classifyStorageKey('st_sb_tab_forensics_v1', 'session');
    const sessCard = mod.classifyStorageKey('extX_session_buf', 'session');
    assert.equal(sessSafe1.category, 'safe-cache');
    assert.equal(sessSafe1.locked, false);
    assert.equal(sessSafe2.category, 'safe-cache');
    assert.equal(sessCard.category, 'card-ext');
    assert.equal(sessCard.groupId, 'prefix:extx');
});

test('V15.5-2.3: scanWebStorage computes exact UTF-16 bytes, preserves multi-key & heavy >=10KB singletons, folds tiny singletons, and handles throwing storage', async () => {
    const mod = await import('../extensions/ST-SpeedBoost/browser-cache-manager.js');

    const throwing = createMockStorage({}, { throwOnAccess: true });
    const emptyReport = mod.scanWebStorage(throwing, 'local');
    assert.equal(emptyReport.totalKeys, 0);
    assert.equal(emptyReport.totalBytes, 0);
    assert.equal(emptyReport.usagePct, 0);
    assert.deepEqual(emptyReport.items, []);
    assert.deepEqual(emptyReport.groups, []);

    const heavyPayload = 'X'.repeat(6000); // (key + 6000) * 2 > 12 KB
    const storage = createMockStorage({
        st_speedboost_prefs_v2: '{"mode":"auto"}',
        st_sb_laglog_session_v1: '[1,2,3]',
        'cardA-theme': '{"dark":true}',
        'cardA-pos': '{"x":10}',
        'heavyCard_state': heavyPayload,
        'tinyA_flag': '1',
        'tinyB_seen': 'true',
        'nodelim': 'ok',
    });

    const report = mod.scanWebStorage(storage, 'local');
    assert.equal(report.totalKeys, 8);

    const expectedBytes = Object.entries(storage._snapshot())
        .reduce((acc, [k, v]) => acc + (k.length + v.length) * 2, 0);
    assert.equal(report.totalBytes, expectedBytes);
    assert.equal(report.quotaBytes, 5 * 1024 * 1024);
    assert.equal(report.usagePct, Math.round((expectedBytes / (5 * 1024 * 1024)) * 1000) / 10);

    // First item and first group must be the heaviest entry
    assert.equal(report.items[0].key, 'heavyCard_state');
    assert.equal(report.groups[0].groupId, 'prefix:heavycard', 'Heavy singleton >= 10 KB must keep its own named group');
    assert.equal(report.groups[0].keyCount, 1);

    // Multi-key prefix group stays distinct
    const cardAGroup = report.groups.find((g) => g.groupId === 'prefix:carda');
    assert.ok(cardAGroup, 'Multi-key prefix group must stay distinct');
    assert.equal(cardAGroup.keyCount, 2);

    // Tiny singletons (< 10 KB) fold cleanly into prefix:other
    const otherGroup = report.groups.find((g) => g.groupId === 'prefix:other');
    assert.ok(otherGroup, 'Tiny singletons must fold into prefix:other');
    const otherKeys = otherGroup.items.map((i) => i.key);
    otherKeys.sort();
    assert.deepEqual(otherKeys, ['nodelim', 'tinyA_flag', 'tinyB_seen']);
    assert.equal(report.groups.some((g) => g.groupId === 'prefix:tinya'), false);
    assert.equal(report.groups.some((g) => g.groupId === 'prefix:tinyb'), false);
});

// ---------------------------------------------------------------------------
// 3. Secret redaction & unicode-safe truncation
// ---------------------------------------------------------------------------

test('V15.5-2.4: redactSensitivePreview masks API keys, Bearer tokens, secret JSON/query fields and slices surrogates safely', async () => {
    const mod = await import('../extensions/ST-SpeedBoost/browser-cache-manager.js');

    const sample = JSON.stringify({
        openai: 'sk-proj-AbCdEf1234567890XyZ',
        google: 'AIzaSyDummyKeyValue1234567890abcd',
        hf: 'hf_AbCdEf1234567890',
        gh: 'ghp_1234567890abcdef123456',
        auth: 'Bearer eyJhbGciOiJIUzI1NiJ9.payload.sig',
        apiKey: 'secretApiKeyValue999',
        api_key: 'anotherSecretVal888',
        password: 'myPassword12345',
        token: 'myAccessToken777',
        secret: 'topSecretPhrase555',
        safeCount: 42,
    });
    const out = mod.redactSensitivePreview(sample, 1000);
    for (const secret of [
        'AbCdEf1234567890XyZ',
        'AIzaSyDummyKeyValue1234567890abcd',
        'hf_AbCdEf1234567890',
        'ghp_1234567890abcdef123456',
        'eyJhbGciOiJIUzI1NiJ9',
        'secretApiKeyValue999',
        'anotherSecretVal888',
        'myPassword12345',
        'myAccessToken777',
        'topSecretPhrase555',
    ]) {
        assert.equal(out.includes(secret), false, `Secret leaked in preview: ${secret}`);
    }
    assert.equal(out.includes('"safeCount":42'), true, 'Non-sensitive fields must remain readable');
    assert.equal(out.includes('[REDACTED]'), true);

    const querySample = 'mode=fast&token=querySecretToken999&cookie=sessionCookieValue123&lang=vi';
    const queryOut = mod.redactSensitivePreview(querySample, 200);
    assert.equal(queryOut.includes('querySecretToken999'), false);
    assert.equal(queryOut.includes('sessionCookieValue123'), false);
    assert.equal(queryOut.includes('lang=vi'), true);

    // Surrogate pair safety (each emoji is 2 UTF-16 code units, 1 codepoint)
    const emojis = '💗🐾🌟🔥✨';
    const sliced = mod.redactSensitivePreview(emojis, 3);
    assert.equal(sliced, '💗🐾🌟…');
    assert.equal(/[\uD800-\uDFFF]/.test(sliced.replace(/[\uD800-\uDBFF][\uDC00-\uDFFF]/g, '')), false, 'Must never split surrogate pair');
});

// ---------------------------------------------------------------------------
// 4. JSON backup export & strict import validation
// ---------------------------------------------------------------------------

test('V15.5-2.5: exportStorageBackupJson and parseAndValidateBackupJson round-trip cleanly and reject unsafe payloads', async () => {
    const mod = await import('../extensions/ST-SpeedBoost/browser-cache-manager.js');

    const storage = createMockStorage({
        'cardA-z': 'val-z',
        'cardA-a': '{"nested":1}',
        'st_speedboost_prefs_v2': '{"v":2}',
    });

    const exportedAll = mod.exportStorageBackupJson(storage);
    const parsedMeta = JSON.parse(exportedAll);
    assert.equal(parsedMeta.format, 'st-lagfix-storage-backup');
    assert.equal(parsedMeta.version, 1);
    assert.equal(parsedMeta.count, 3);
    assert.deepEqual(Object.keys(parsedMeta.entries), ['cardA-a', 'cardA-z', 'st_speedboost_prefs_v2']);

    const validated = mod.parseAndValidateBackupJson(exportedAll);
    assert.equal(validated.ok, true);
    assert.equal(validated.skippedCount, 0);
    assert.deepEqual(validated.entries, [
        ['cardA-a', '{"nested":1}'],
        ['cardA-z', 'val-z'],
        ['st_speedboost_prefs_v2', '{"v":2}'],
    ]);

    // Subset export
    const exportedSubset = mod.exportStorageBackupJson(storage, ['cardA-a', 'missing-key']);
    const subsetVal = mod.parseAndValidateBackupJson(exportedSubset);
    assert.equal(subsetVal.ok, true);
    assert.deepEqual(subsetVal.entries, [['cardA-a', '{"nested":1}']]);

    // Top-level plain object accepted, non-strings skipped & counted
    const flatRes = mod.parseAndValidateBackupJson('{"k1":"v1","badNum":123,"badObj":{},"k2":"v2"}');
    assert.equal(flatRes.ok, true);
    assert.equal(flatRes.skippedCount, 2);
    assert.deepEqual(flatRes.entries, [['k1', 'v1'], ['k2', 'v2']]);

    // Reject invalid JSON & non-plain objects
    assert.equal(mod.parseAndValidateBackupJson('{broken').ok, false);
    assert.equal(mod.parseAndValidateBackupJson('["a","b"]').ok, false);
    assert.equal(mod.parseAndValidateBackupJson('null').ok, false);

    // Reject prototype pollution keys
    for (const evilPayload of [
        '{"format":"st-lagfix-storage-backup","version":1,"entries":{"__proto__":"evil"}}',
        '{"constructor":"evil"}',
        '{"entries":{"prototype":"evil"}}',
    ]) {
        const res = mod.parseAndValidateBackupJson(evilPayload);
        assert.equal(res.ok, false, `Must reject prototype pollution payload: ${evilPayload}`);
    }

    // Enforce maxKeys and maxTotalBytes
    const tooMany = mod.parseAndValidateBackupJson('{"a":"1","b":"2","c":"3"}', { maxKeys: 2, maxTotalBytes: 1024 });
    assert.equal(tooMany.ok, false);
    const tooBig = mod.parseAndValidateBackupJson('{"a":"1234567890"}', { maxKeys: 10, maxTotalBytes: 10 });
    assert.equal(tooBig.ok, false);
});

// ---------------------------------------------------------------------------
// 5. Advanced browser caches (HTTP LAN fallback, WebKit IDB fallback, onblocked)
// ---------------------------------------------------------------------------

test('V15.5-2.6: scanBrowserAdvancedCaches handles HTTP LAN missing caches, older WebKit missing indexedDB.databases, and classifies DBs/buckets', async () => {
    const mod = await import('../extensions/ST-SpeedBoost/browser-cache-manager.js');

    // Case A: HTTP LAN (caches === undefined, navigator.storage missing) + older WebKit (no indexedDB.databases)
    let idbOpenCalls = 0;
    const lanWin = {
        navigator: {},
        caches: undefined,
        indexedDB: {
            open() {
                idbOpenCalls++;
                throw new Error('Must NOT open non-existent DBs');
            },
            deleteDatabase() {
                return {};
            },
        },
        __ST_V9_PRESET_MIRROR__: { active: true },
    };
    const lanRes = await mod.scanBrowserAdvancedCaches(lanWin);
    assert.equal(lanRes.storageEstimate, null);
    assert.equal(lanRes.cacheStorage.supported, false);
    assert.match(lanRes.cacheStorage.reason || '', /HTTP LAN|localhost|HTTPS/i);
    assert.deepEqual(lanRes.cacheStorage.buckets, []);
    assert.equal(lanRes.indexedDb.supported, true);
    assert.equal(lanRes.indexedDb.enumerated, false);
    assert.equal(idbOpenCalls, 0, 'Must never call idb.open() and create phantom DBs');
    assert.equal(lanRes.indexedDb.databases.length, 1);
    assert.equal(lanRes.indexedDb.databases[0].name, 'st_v9_preset_mirror_v1');
    assert.equal(lanRes.indexedDb.databases[0].category, 'safe-cache');
    assert.equal(lanRes.indexedDb.databases[0].locked, false);

    // Case B: Full modern browser with estimate, caches, and indexedDB.databases()
    const fullWin = {
        navigator: {
            storage: {
                async estimate() {
                    return { usage: 1024 * 500, quota: 1024 * 1024 * 500 };
                },
            },
        },
        caches: {
            async keys() {
                return ['st-v9-assets-abc', 'st-v8-assets-old', 'st-lagfix-tok-v12', 'third-party-sw'];
            },
        },
        indexedDB: {
            async databases() {
                return [
                    { name: 'st_v9_preset_mirror_v1', version: 1 },
                    { name: 'SillyTavern_ChatCompletions', version: 2 },
                    { name: 'itemizedPrompts', version: 1 },
                    { name: 'localforage', version: 2 },
                    { name: 'keyval-store', version: 1 },
                    { name: 'custom_ext_db', version: 3 },
                ];
            },
        },
    };
    const fullRes = await mod.scanBrowserAdvancedCaches(fullWin);
    assert.deepEqual(fullRes.storageEstimate, { usageBytes: 512000, quotaBytes: 524288000 });
    assert.equal(fullRes.cacheStorage.supported, true);
    const byBucket = new Map(fullRes.cacheStorage.buckets.map((b) => [b.name, b]));
    assert.equal(byBucket.get('st-v9-assets-abc')?.isLagFix, true);
    assert.equal(byBucket.get('st-v9-assets-abc')?.safeToClear, true);
    assert.equal(byBucket.get('st-v8-assets-old')?.isLagFix, true);
    assert.equal(byBucket.get('st-lagfix-tok-v12')?.isLagFix, true);
    assert.equal(byBucket.get('third-party-sw')?.isLagFix, false);
    assert.equal(byBucket.get('third-party-sw')?.safeToClear, false);

    assert.equal(fullRes.indexedDb.enumerated, true);
    const byDb = new Map(fullRes.indexedDb.databases.map((d) => [d.name, d]));
    assert.equal(byDb.get('st_v9_preset_mirror_v1')?.category, 'safe-cache');
    assert.equal(byDb.get('st_v9_preset_mirror_v1')?.locked, false);
    for (const lockedName of [
        'SillyTavern_ChatCompletions',
        'itemizedPrompts',
        'localforage',
        'keyval-store',
        'custom_ext_db',
    ]) {
        assert.equal(byDb.get(lockedName)?.category, 'protected', `Expected ${lockedName} protected`);
        assert.equal(byDb.get(lockedName)?.locked, true, `Expected ${lockedName} locked`);
    }

    // Regression: Safari 14-15 WebKit lacks Array.prototype.toSorted
    const arrayProto = Object.getPrototypeOf([]);
    const origToSortedDesc = Object.getOwnPropertyDescriptor(arrayProto, 'toSorted');
    Reflect.defineProperty(arrayProto, 'toSorted', { value: undefined, configurable: true, writable: true });
    try {
        const safariRes = await mod.scanBrowserAdvancedCaches(fullWin);
        assert.equal(safariRes.cacheStorage.supported, true);
        assert.equal(safariRes.cacheStorage.buckets.length, 4);
        assert.equal(safariRes.indexedDb.enumerated, true);
        assert.equal(safariRes.indexedDb.databases.length, 6);
    } finally {
        if (origToSortedDesc) Reflect.defineProperty(arrayProto, 'toSorted', origToSortedDesc);
    }
});

test('V15.5-2.7: deleteIndexedDbSafe handles onsuccess, onerror, and onblocked gracefully', async () => {
    const mod = await import('../extensions/ST-SpeedBoost/browser-cache-manager.js');

    const okIdb = {
        deleteDatabase() {
            const req = {};
            queueMicrotask(() => req.onsuccess?.());
            return req;
        },
    };
    const okRes = await mod.deleteIndexedDbSafe(okIdb, 'st_v9_preset_mirror_v1');
    assert.equal(okRes.ok, true);

    const blockedIdb = {
        deleteDatabase() {
            const req = {};
            queueMicrotask(() => req.onblocked?.());
            return req;
        },
    };
    const blockedRes = await mod.deleteIndexedDbSafe(blockedIdb, 'st_v9_preset_mirror_v1');
    assert.equal(blockedRes.ok, false);
    assert.equal(blockedRes.blocked, true);
    assert.match(blockedRes.error || '', /tab|F5/i);

    const errIdb = {
        deleteDatabase() {
            const req = { error: new Error('Disk IO failure') };
            queueMicrotask(() => req.onerror?.());
            return req;
        },
    };
    const errRes = await mod.deleteIndexedDbSafe(errIdb, 'st_v9_preset_mirror_v1');
    assert.equal(errRes.ok, false);
    assert.match(errRes.error || '', /Disk IO failure/);
});

// ---------------------------------------------------------------------------
// 6. Interactive UI: mountBrowserCacheManager
// ---------------------------------------------------------------------------

test('V15.5-2.8: mountBrowserCacheManager renders quota/filters/groups, deletes card group + 1-click Undo, protects core keys with unlock + 2-click confirm, cleans safe cache, and cleans up on destroy()', async () => {
    const mod = await import('../extensions/ST-SpeedBoost/browser-cache-manager.js');
    const doc = createMockDom();
    const mount = doc.createElement('div');
    doc.body.appendChild(mount);

    const localStorage = createMockStorage({
        st_speedboost_prefs_v2: '{"enabled":true}',
        st_sb_floating_dock_v1: '{"edge":"right"}',
        NavLockOn: 'true',
        st_sb_laglog_session_v1: '[1,2]',
        st_v9_vibrant_cache_v1: '{"c":"#fff"}',
        'cardA-theme': '{"apiKey":"sk-secret1234567890abcd","mode":"dark"}',
        'cardA-pos': '{"x":20}',
        '<img src=x onerror=alert(1)>': 'xss-val',
    });
    const sessionStorage = createMockStorage({
        st_speedboost_host_ram_gb: '16',
        'extS_state': 'open',
    });

    let clearSwCalls = 0;
    const deletedBuckets = [];
    const deletedIdbs = [];
    let mutateCount = 0;

    const win = {
        navigator: {
            storage: {
                async estimate() {
                    return { usage: 2048000, quota: 104857600 };
                },
            },
        },
        caches: {
            async keys() {
                return ['st-v9-assets-123', 'st-lagfix-tok-v12'];
            },
            async delete(name) {
                deletedBuckets.push(name);
                return true;
            },
        },
        __stV8ClearSwCache() {
            clearSwCalls++;
        },
        indexedDB: {
            async databases() {
                return [
                    { name: 'st_v9_preset_mirror_v1', version: 1 },
                    { name: 'SillyTavern_ChatCompletions', version: 2 },
                ];
            },
            deleteDatabase(name) {
                deletedIdbs.push(name);
                const req = {};
                queueMicrotask(() => {
                    if (name === 'SillyTavern_ChatCompletions') req.onblocked?.();
                    else req.onsuccess?.();
                });
                return req;
            },
        },
    };

    const handle = mod.mountBrowserCacheManager(mount, {
        win,
        doc,
        localStorage,
        sessionStorage,
        onMutate: () => { mutateCount++; },
    });
    await handle.refresh();

    // Zero innerHTML anywhere in mount tree (strict XSS guarantee)
    assert.equal(mount._innerHtmlCalls, 0);
    const quotaText = mount.querySelector('#st_bc_quota_text');
    assert.ok(quotaText && quotaText.textContent.includes('8 khóa'));

    // Filter chip: card-ext shows cardA group & prefix:other (XSS key) but hides protected groups
    const cardChip = mount.querySelector('[data-bc-filter="card-ext"]');
    assert.ok(cardChip);
    cardChip.click();
    assert.ok(mount.querySelector('[data-group-id="prefix:carda"]'));
    assert.equal(mount.querySelector('[data-group-id="protected:st-lagfix"]'), null);

    // Expand cardA group & inspect redacted preview
    const cardToggle = mount.querySelector('[data-toggle-group="prefix:carda"]');
    assert.ok(cardToggle);
    cardToggle.click();
    const previewBtn = mount.querySelector('[data-preview-key="cardA-theme"]');
    assert.ok(previewBtn);
    previewBtn.click();
    const previewBox = mount.querySelector('.st-bc-preview');
    assert.ok(previewBox);
    assert.equal(previewBox.textContent.includes('sk-secret1234567890abcd'), false, 'Preview must redact secrets');
    assert.equal(previewBox.textContent.includes('[REDACTED]'), true);

    // Delete cardA group -> removes ONLY cardA keys, protected keys remain untouched
    const delGroupBtn = mount.querySelector('[data-delete-group="prefix:carda"]');
    assert.ok(delGroupBtn);
    delGroupBtn.click();
    assert.equal(localStorage.getItem('cardA-theme'), null);
    assert.equal(localStorage.getItem('cardA-pos'), null);
    assert.equal(localStorage.getItem('st_speedboost_prefs_v2'), '{"enabled":true}');
    assert.ok(mutateCount >= 1);

    // Undo banner visible -> 1-click Undo restores both cardA keys verbatim
    const undoBar = mount.querySelector('#st_bc_undo_bar');
    assert.ok(undoBar && undoBar.hidden === false);
    const undoBtn = mount.querySelector('#st_bc_undo_btn');
    assert.ok(undoBtn);
    undoBtn.click();
    assert.equal(localStorage.getItem('cardA-theme'), '{"apiKey":"sk-secret1234567890abcd","mode":"dark"}');
    assert.equal(localStorage.getItem('cardA-pos'), '{"x":20}');
    assert.equal(undoBar.hidden, true);

    // Switch back to 'all' and test Clean Safe ST-LagFix Cache button
    mount.querySelector('[data-bc-filter="all"]')?.click();
    const cleanSafeBtn = mount.querySelector('#st_bc_clean_safe_btn');
    assert.ok(cleanSafeBtn);
    cleanSafeBtn.click();
    assert.equal(localStorage.getItem('st_sb_laglog_session_v1'), null);
    assert.equal(localStorage.getItem('st_v9_vibrant_cache_v1'), null);
    assert.equal(localStorage.getItem('st_speedboost_prefs_v2'), '{"enabled":true}', 'Core prefs MUST NOT be touched');
    assert.equal(localStorage.getItem('st_sb_floating_dock_v1'), '{"edge":"right"}', 'Dock prefs MUST NOT be touched');
    assert.equal(localStorage.getItem('cardA-pos'), '{"x":20}', 'Card keys MUST NOT be touched by safe ST-LagFix clean');

    // Protected key deletion blocked by default
    const protToggle = mount.querySelector('[data-toggle-group="protected:st-lagfix"]');
    assert.ok(protToggle);
    protToggle.click();
    const protDelBtn = mount.querySelector('[data-delete-key="st_speedboost_prefs_v2"]');
    assert.ok(protDelBtn);
    assert.equal(protDelBtn.disabled, true, 'Protected key delete must be disabled by default');
    protDelBtn.click();
    assert.equal(localStorage.getItem('st_speedboost_prefs_v2'), '{"enabled":true}');

    // Unlock protected -> requires 2-step confirmation click
    const unlockCb = mount.querySelector('#st_bc_unlock_protected');
    assert.ok(unlockCb);
    unlockCb.click();
    const armedBtn1 = mount.querySelector('[data-delete-key="st_speedboost_prefs_v2"]');
    assert.ok(armedBtn1 && armedBtn1.disabled === false);
    armedBtn1.click(); // 1st click arms confirmation
    assert.equal(localStorage.getItem('st_speedboost_prefs_v2'), '{"enabled":true}', '1st click must ONLY arm confirmation');
    const armedBtn2 = mount.querySelector('[data-delete-key="st_speedboost_prefs_v2"]');
    assert.ok(armedBtn2 && armedBtn2.textContent.includes('Bấm lần nữa'));
    armedBtn2.click(); // 2nd click confirms deletion
    assert.equal(localStorage.getItem('st_speedboost_prefs_v2'), null);

    // Search filters down to matching key
    const searchInput = mount.querySelector('#st_bc_search');
    assert.ok(searchInput);
    searchInput.value = 'cardA-pos';
    searchInput.dispatchEvent({ type: 'input' });
    assert.ok(mount.querySelector('[data-key="cardA-pos"]'));
    assert.equal(mount.querySelector('[data-key="NavLockOn"]'), null);
    searchInput.value = '';
    searchInput.dispatchEvent({ type: 'input' });

    // Switch to sessionStorage sub-tab and delete a session key + Undo
    mount.querySelector('[data-bc-tab="session"]')?.click();
    assert.ok(mount.querySelector('[data-group-id="prefix:other"]') || mount.querySelector('[data-group-id="prefix:exts"]'));
    const sessToggle = mount.querySelector('[data-toggle-group="prefix:other"]') || mount.querySelector('[data-toggle-group="prefix:exts"]');
    sessToggle?.click();
    mount.querySelector('[data-delete-key="extS_state"]')?.click();
    assert.equal(sessionStorage.getItem('extS_state'), null);
    mount.querySelector('#st_bc_undo_btn')?.click();
    assert.equal(sessionStorage.getItem('extS_state'), 'open');

    // Switch to Cache SW/WASM sub-tab -> 1-click delete invokes __stV8ClearSwCache for st-v9-assets-*
    mount.querySelector('[data-bc-tab="caches"]')?.click();
    const swDelBtn = mount.querySelector('[data-delete-cache="st-v9-assets-123"]');
    assert.ok(swDelBtn);
    swDelBtn.click();
    await new Promise((r) => setTimeout(r, 10));
    assert.equal(clearSwCalls, 1);
    assert.deepEqual(deletedBuckets, ['st-v9-assets-123']);

    // Switch to IndexedDB sub-tab -> safe DB deletes 1-click; protected DB requires 2-click and reports onblocked
    mount.querySelector('[data-bc-tab="idb"]')?.click();
    const safeDbBtn = mount.querySelector('[data-delete-idb="st_v9_preset_mirror_v1"]');
    assert.ok(safeDbBtn && safeDbBtn.disabled === false);
    safeDbBtn.click();
    await new Promise((r) => setTimeout(r, 10));
    assert.ok(deletedIdbs.includes('st_v9_preset_mirror_v1'));

    // Protected IDB (unlock is already checked) requires 2 clicks and displays onblocked guidance
    const protDbBtn1 = mount.querySelector('[data-delete-idb="SillyTavern_ChatCompletions"]');
    assert.ok(protDbBtn1 && protDbBtn1.disabled === false);
    protDbBtn1.click();
    const protDbBtn2 = mount.querySelector('[data-delete-idb="SillyTavern_ChatCompletions"]');
    assert.ok(protDbBtn2 && protDbBtn2.textContent.includes('Bấm lần nữa'));
    protDbBtn2.click();
    await new Promise((r) => setTimeout(r, 10));
    const statusMsg = mount.querySelector('#st_bc_status_msg');
    assert.ok(statusMsg);
    assert.match(statusMsg.textContent, /tab|F5/i);

    // Destroy cleans up ALL listeners
    handle.destroy();
    assert.equal(doc._getActiveListenerCount(), 0, 'destroy() must remove all DOM event listeners');
});

test('V15.5-2.9: QuotaExceededError on Undo & JSON Import is handled cleanly without corrupting protected keys', async () => {
    const mod = await import('../extensions/ST-SpeedBoost/browser-cache-manager.js');
    const doc = createMockDom();
    const mount = doc.createElement('div');
    doc.body.appendChild(mount);

    const localStorage = createMockStorage({
        st_speedboost_prefs_v2: '{"keep":"original"}',
        'cardB-data': 'A'.repeat(200),
    });

    const handle = mod.mountBrowserCacheManager(mount, {
        win: { navigator: {}, caches: undefined, indexedDB: undefined },
        doc,
        localStorage,
        sessionStorage: createMockStorage(),
    });
    await handle.refresh();

    // Delete cardB-data, then shrink storage quota to trigger QuotaExceededError on Undo
    const toggle = mount.querySelector('[data-toggle-group="prefix:other"]') || mount.querySelector('[data-toggle-group="prefix:cardb"]');
    toggle?.click();
    mount.querySelector('[data-delete-key="cardB-data"]')?.click();
    assert.equal(localStorage.getItem('cardB-data'), null);

    localStorage._setQuotaMaxBytes(120);
    mount.querySelector('#st_bc_undo_btn')?.click();
    const statusMsg = mount.querySelector('#st_bc_status_msg');
    assert.ok(statusMsg);
    assert.match(statusMsg.textContent, /QuotaExceededError|đầy/i);
    // Undo bar remains visible so user can retry after freeing space
    assert.equal(mount.querySelector('#st_bc_undo_bar')?.hidden, false);

    // JSON Import: restore quota for small keys, verify protected key is NOT overwritten when locked & quota failure reported cleanly
    localStorage._setQuotaMaxBytes(180);
    const fileInput = mount.querySelector('#st_bc_import_file');
    assert.ok(fileInput);
    const backupJson = JSON.stringify({
        format: 'st-lagfix-storage-backup',
        version: 1,
        entries: {
            st_speedboost_prefs_v2: '{"keep":"overwritten-bad"}',
            'cardC-small': 'ok',
            'cardC-huge': 'Z'.repeat(300),
        },
    });
    fileInput.files = [{ text: async () => backupJson }];
    fileInput.dispatchEvent({ type: 'change' });
    await new Promise((r) => setTimeout(r, 15));

    assert.equal(localStorage.getItem('st_speedboost_prefs_v2'), '{"keep":"original"}', 'Import must NOT overwrite protected key while locked');
    assert.equal(localStorage.getItem('cardC-small'), 'ok');
    assert.equal(localStorage.getItem('cardC-huge'), null);
    assert.match(statusMsg.textContent, /QuotaExceededError|đầy/i);

    handle.destroy();
    assert.equal(doc._getActiveListenerCount(), 0);
});

test('V15.5-2.10: Help toggle, JSON Export download, HTTP LAN / WebKit tab notices, heavy filter chip, and re-mount idempotency', async () => {
    const mod = await import('../extensions/ST-SpeedBoost/browser-cache-manager.js');
    const doc = createMockDom();
    const mount = doc.createElement('div');
    doc.body.appendChild(mount);

    const localStorage = createMockStorage({
        st_speedboost_prefs_v2: '{"mode":"balanced"}',
        'heavyExt_cache': 'H'.repeat(6000),
        'smallExt_flag': '1',
    });

    const createdBlobs = [];
    const revokedUrls = [];
    const scheduledRevokes = [];
    const lanWin = {
        navigator: {},
        caches: undefined,
        indexedDB: {
            deleteDatabase() { return {}; },
        },
        __ST_V9_PRESET_MIRROR__: { active: true },
        setTimeout(fn) {
            scheduledRevokes.push(fn);
            return { unref() {} };
        },
        Blob: class MockBlob {
            constructor(parts, options) {
                this.parts = parts;
                this.options = options;
                createdBlobs.push(this);
            }
        },
        URL: {
            createObjectURL() { return 'blob:mock-backup'; },
            revokeObjectURL(u) { revokedUrls.push(u); },
        },
    };

    // First mount, then re-mount on same element -> previous listeners must be auto-cleaned
    mod.mountBrowserCacheManager(mount, { win: lanWin, doc, localStorage, sessionStorage: createMockStorage() });
    const handle = mod.mountBrowserCacheManager(mount, { win: lanWin, doc, localStorage, sessionStorage: createMockStorage() });
    await handle.refresh();

    // Help toggle
    const helpBtn = mount.querySelector('#st_bc_help_btn');
    const helpBox = mount.querySelector('#st_bc_help_box');
    assert.ok(helpBtn && helpBox && helpBox.hidden === true);
    helpBtn.click();
    assert.equal(helpBox.hidden, false);
    assert.equal(helpBtn.getAttribute('aria-expanded'), 'true');

    // Heavy filter chip shows only >= 10 KB key
    mount.querySelector('[data-bc-filter="heavy"]')?.click();
    assert.ok(mount.querySelector('[data-group-id="prefix:heavyext"]'));
    assert.equal(mount.querySelector('[data-group-id="prefix:other"]'), null);
    assert.equal(mount.querySelector('[data-group-id="protected:st-lagfix"]'), null);

    // Export JSON triggers download & defers URL revocation for WebKit safety
    mount.querySelector('#st_bc_export_btn')?.click();
    assert.equal(createdBlobs.length, 1);
    assert.deepEqual(revokedUrls, []);
    assert.equal(scheduledRevokes.length, 1);
    scheduledRevokes[0]();
    assert.deepEqual(revokedUrls, ['blob:mock-backup']);
    const exported = JSON.parse(createdBlobs[0].parts[0]);
    assert.equal(exported.count, 3);

    // Cache SW/WASM tab renders HTTP LAN unavailable notice cleanly
    mount.querySelector('[data-bc-tab="caches"]')?.click();
    const cacheNotice = mount.querySelector('.st-bc-notice');
    assert.ok(cacheNotice && /HTTP LAN|localhost|HTTPS/i.test(cacheNotice.textContent));

    // IndexedDB tab renders WebKit non-enumerated notice + active st_v9_preset_mirror_v1
    mount.querySelector('[data-bc-tab="idb"]')?.click();
    const idbNotice = mount.querySelector('.st-bc-notice');
    assert.ok(idbNotice && /không hỗ trợ liệt kê tự động/i.test(idbNotice.textContent));
    assert.ok(mount.querySelector('[data-idb-name="st_v9_preset_mirror_v1"]'));

    handle.destroy();
    assert.equal(doc._getActiveListenerCount(), 0, 'Re-mount + destroy must leave 0 leaked listeners');
});

test('V15.5-2.11: Third-party Cache Storage uses neutral badge + 2-click confirm, and locked JSON import skips unchanged existing protected keys without setItem', async () => {
    const mod = await import('../extensions/ST-SpeedBoost/browser-cache-manager.js');
    const doc = createMockDom();
    const mount = doc.createElement('div');
    doc.body.appendChild(mount);

    const localStorage = createMockStorage({
        st_speedboost_prefs_v2: '{"mode":"balanced"}',
        st_sb_floating_dock_v1: '{"edge":"left"}',
    });
    /** @type {string[]} */
    const setItemCalls = [];
    const origSetItem = localStorage.setItem;
    localStorage.setItem = (k, v) => {
        setItemCalls.push(String(k));
        return origSetItem(k, v);
    };

    /** @type {string[]} */
    const deletedBuckets = [];
    const win = {
        navigator: {},
        caches: {
            async keys() {
                return ['st-lagfix-tok-v12', 'third-party-sw-v1'];
            },
            async delete(name) {
                deletedBuckets.push(name);
                return true;
            },
        },
        indexedDB: undefined,
    };

    const handle = mod.mountBrowserCacheManager(mount, {
        win,
        doc,
        localStorage,
        sessionStorage: createMockStorage(),
    });
    await handle.refresh();

    // 1. JSON Import while locked: unchanged protected key & changed protected key both skip setItem; only normal key writes
    const fileInput = mount.querySelector('#st_bc_import_file');
    assert.ok(fileInput);
    fileInput.files = [{
        text: async () => JSON.stringify({
            format: 'st-lagfix-storage-backup',
            version: 1,
            entries: {
                st_speedboost_prefs_v2: '{"mode":"balanced"}',
                st_sb_floating_dock_v1: '{"edge":"right"}',
                'cardZ-ui': '{"open":true}',
            },
        }),
    }];
    fileInput.dispatchEvent({ type: 'change' });
    await new Promise((r) => setTimeout(r, 15));

    assert.deepEqual(setItemCalls, ['cardZ-ui'], 'Must NOT call setItem for existing protected keys (unchanged or changed) when locked');
    assert.equal(localStorage.getItem('st_sb_floating_dock_v1'), '{"edge":"left"}');
    const statusMsg = mount.querySelector('#st_bc_status_msg');
    assert.ok(statusMsg);
    assert.match(statusMsg.textContent, /Đã khôi phục 1 khóa/);
    assert.match(statusMsg.textContent, /bỏ qua 1 khóa bảo vệ/);

    // 2. Cache Storage tab: neutral badge & 2-click confirm on 3rd-party bucket, 1-click on LagFix bucket
    mount.querySelector('[data-bc-tab="caches"]')?.click();
    const lagfixRow = mount.querySelector('[data-cache-bucket="st-lagfix-tok-v12"]');
    const thirdPartyRow = mount.querySelector('[data-cache-bucket="third-party-sw-v1"]');
    assert.ok(lagfixRow && thirdPartyRow);

    const lagfixBadge = lagfixRow.querySelector('.st-bc-badge');
    const thirdPartyBadge = thirdPartyRow.querySelector('.st-bc-badge');
    assert.ok(lagfixBadge && lagfixBadge.classList.contains('is-safe-cache'));
    assert.equal(lagfixBadge.textContent, 'Cache ST-LagFix (an toàn)');
    assert.ok(thirdPartyBadge && thirdPartyBadge.classList.contains('is-card-ext'));
    assert.equal(thirdPartyBadge.classList.contains('is-protected'), false);
    assert.equal(thirdPartyBadge.textContent, 'Cache bên thứ 3');

    // 1st click on 3rd-party bucket arms confirmation without deleting
    mount.querySelector('[data-delete-cache="third-party-sw-v1"]')?.click();
    await new Promise((r) => setTimeout(r, 10));
    assert.deepEqual(deletedBuckets, [], '1st click on 3rd-party cache bucket must only arm confirmation');
    const armedCacheBtn = mount.querySelector('[data-delete-cache="third-party-sw-v1"]');
    assert.ok(armedCacheBtn && armedCacheBtn.textContent.includes('Bấm lần nữa'));

    // 2nd click confirms deletion
    armedCacheBtn.click();
    await new Promise((r) => setTimeout(r, 10));
    assert.deepEqual(deletedBuckets, ['third-party-sw-v1']);

    // ST-LagFix bucket still deletes on 1 click
    mount.querySelector('[data-delete-cache="st-lagfix-tok-v12"]')?.click();
    await new Promise((r) => setTimeout(r, 10));
    assert.deepEqual(deletedBuckets, ['third-party-sw-v1', 'st-lagfix-tok-v12']);

    handle.destroy();
    assert.equal(doc._getActiveListenerCount(), 0);
});

test('V15.5.2-UI: mobile column layout resets flex-basis on .st-bc-title-wrap/.st-bc-search and pads .st-cc-tablist focus ring', () => {
    const css = fs.readFileSync(path.join(REPO_ROOT, 'extensions/ST-SpeedBoost/style.css'), 'utf8');
    const mobileIdx = css.indexOf('@media (max-width: 768px)');
    assert.ok(mobileIdx > 0, 'mobile media query must exist');
    const mobileBlock = css.slice(mobileIdx);
    assert.match(
        mobileBlock,
        /\.st-bc-title-wrap,\s*\.st-bc-search\s*\{[^}]*flex:\s*0 0 auto;[^}]*width:\s*100%;/,
        'mobile column stack must reset flex-basis to auto so .st-bc-title-wrap/.st-bc-search do not inflate to 200-220px tall',
    );
    assert.match(
        mobileBlock,
        /\.st-cc-tablist\s*\{[^}]*padding:\s*3px 2px;/,
        'mobile horizontal tablist must reserve vertical padding so 2px focus outline is not clipped',
    );
});
