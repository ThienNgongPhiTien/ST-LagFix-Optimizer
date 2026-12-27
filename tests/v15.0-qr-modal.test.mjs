// @ts-check
/*! ST-LagFix Optimizer | Copyright Thiên Ngỗng Phi Tiên | PolyForm Strict License 1.0.0 (https://polyformproject.org/licenses/strict/1.0.0) */
import assert from 'node:assert/strict';
import test from 'node:test';
import { encodeQrMatrix, renderQrSvg } from '../public/js/qr-svg.mjs';
import * as qrWidget from '../extensions/ST-SpeedBoost/qr-lan-widget.js';

const GF_EXP = new Uint8Array(512);
const GF_LOG = new Uint8Array(256);
{
    let x = 1;
    for (let i = 0; i < 255; i++) {
        GF_EXP[i] = x;
        GF_LOG[x] = i;
        x <<= 1;
        if (x & 0x100) x ^= 0x11d;
    }
    for (let i = 255; i < 512; i++) {
        GF_EXP[i] = GF_EXP[i - 255];
    }
}

/**
 * @param {number} a
 * @param {number} b
 */
function gfMul(a, b) {
    if (a === 0 || b === 0) return 0;
    return GF_EXP[GF_LOG[a] + GF_LOG[b]];
}

/**
 * @param {number} mask
 * @param {number} r
 * @param {number} c
 */
function shouldMaskInvert(mask, r, c) {
    switch (mask) {
        case 0: return (r + c) % 2 === 0;
        case 1: return r % 2 === 0;
        case 2: return c % 3 === 0;
        case 3: return (r + c) % 3 === 0;
        case 4: return (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0;
        case 5: return ((r * c) % 2) + ((r * c) % 3) === 0;
        case 6: return (((r * c) % 2) + ((r * c) % 3)) % 2 === 0;
        case 7: return (((r + c) % 2) + ((r * c) % 3)) % 2 === 0;
        default: return false;
    }
}

/**
 * @param {number} mask
 */
function expectedFormatBitsM(mask) {
    const data = mask & 7;
    let rem = data << 10;
    for (let bit = 14; bit >= 10; bit--) {
        if ((rem >>> bit) & 1) rem ^= 0x537 << (bit - 10);
    }
    return ((data << 10) | rem) ^ 0x5412;
}

/**
 * Verifies ISO 18004 function patterns, Reed-Solomon syndromes, and decodes the Byte-mode UTF-8 payload.
 * @param {{ version: number, size: number, mask: number, modules: Uint8Array }} matrix
 * @param {{ version: number, size: number, alignCenter: number, dataCodewords: number, ecPerBlock: number, blocks: number, remainderBits: number }} spec
 */
function assertIsoQrMatrixValidAndDecode(matrix, spec) {
    const { size, modules, mask, version } = matrix;
    assert.equal(version, spec.version);
    assert.equal(size, spec.size);
    assert.equal(modules.length, size * size);
    assert.ok(mask >= 0 && mask <= 7);

    const isFn = new Uint8Array(size * size);
    const markFn = (/** @type {number} */ r, /** @type {number} */ c) => {
        isFn[r * size + c] = 1;
    };

    for (const [tr, tc] of [[0, 0], [0, size - 7], [size - 7, 0]]) {
        for (let dr = -1; dr <= 7; dr++) {
            for (let dc = -1; dc <= 7; dc++) {
                const r = tr + dr;
                const c = tc + dc;
                if (r < 0 || r >= size || c < 0 || c >= size) continue;
                let expected = 0;
                if (dr >= 0 && dr <= 6 && dc >= 0 && dc <= 6) {
                    const border = dr === 0 || dr === 6 || dc === 0 || dc === 6;
                    const inner = dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4;
                    expected = (border || inner) ? 1 : 0;
                }
                assert.equal(modules[r * size + c], expected, `Finder mismatch at (${r},${c})`);
                markFn(r, c);
            }
        }
    }

    for (let i = 8; i <= size - 9; i++) {
        const expected = i % 2 === 0 ? 1 : 0;
        assert.equal(modules[6 * size + i], expected, `Horizontal timing mismatch at (6,${i})`);
        assert.equal(modules[i * size + 6], expected, `Vertical timing mismatch at (${i},6)`);
        markFn(6, i);
        markFn(i, 6);
    }

    for (let dr = -2; dr <= 2; dr++) {
        for (let dc = -2; dc <= 2; dc++) {
            const dist = Math.max(Math.abs(dr), Math.abs(dc));
            const expected = (dist === 2 || dist === 0) ? 1 : 0;
            const r = spec.alignCenter + dr;
            const c = spec.alignCenter + dc;
            assert.equal(modules[r * size + c], expected, `Alignment mismatch at (${r},${c})`);
            markFn(r, c);
        }
    }

    assert.equal(modules[(size - 8) * size + 8], 1, 'Dark module must be 1');
    markFn(size - 8, 8);

    const strip1 = [
        [8, 0], [8, 1], [8, 2], [8, 3], [8, 4], [8, 5], [8, 7], [8, 8],
        [7, 8], [5, 8], [4, 8], [3, 8], [2, 8], [1, 8], [0, 8],
    ];
    const strip2 = [
        [size - 1, 8], [size - 2, 8], [size - 3, 8], [size - 4, 8], [size - 5, 8], [size - 6, 8], [size - 7, 8],
        [8, size - 8], [8, size - 7], [8, size - 6], [8, size - 5], [8, size - 4], [8, size - 3], [8, size - 2], [8, size - 1],
    ];
    const expectedFmt = expectedFormatBitsM(mask);
    for (let i = 0; i < 15; i++) {
        const bit = (expectedFmt >>> (14 - i)) & 1;
        const [r1, c1] = strip1[i];
        const [r2, c2] = strip2[i];
        assert.equal(modules[r1 * size + c1], bit, `Format strip1 mismatch at bit ${i}`);
        assert.equal(modules[r2 * size + c2], bit, `Format strip2 mismatch at bit ${i}`);
        markFn(r1, c1);
        markFn(r2, c2);
    }

    /** @type {number[]} */
    const rawBits = [];
    let upward = true;
    for (let rightCol = size - 1; rightCol >= 1; rightCol -= 2) {
        if (rightCol === 6) rightCol = 5;
        for (let step = 0; step < size; step++) {
            const r = upward ? (size - 1 - step) : step;
            for (let dx = 0; dx < 2; dx++) {
                const c = rightCol - dx;
                const idx = r * size + c;
                if (isFn[idx]) continue;
                const bit = modules[idx] ^ (shouldMaskInvert(mask, r, c) ? 1 : 0);
                rawBits.push(bit);
            }
        }
        upward = !upward;
    }

    const totalCodewords = spec.dataCodewords + spec.blocks * spec.ecPerBlock;
    assert.equal(rawBits.length, totalCodewords * 8 + spec.remainderBits);
    for (let i = totalCodewords * 8; i < rawBits.length; i++) {
        assert.equal(rawBits[i], 0, `Remainder bit ${i} must be 0 before masking`);
    }

    const interleaved = new Uint8Array(totalCodewords);
    for (let i = 0; i < totalCodewords; i++) {
        let byte = 0;
        for (let b = 0; b < 8; b++) {
            byte = (byte << 1) | rawBits[i * 8 + b];
        }
        interleaved[i] = byte;
    }

    const dataPerBlock = spec.dataCodewords / spec.blocks;
    const dataStream = new Uint8Array(spec.dataCodewords);
    for (let b = 0; b < spec.blocks; b++) {
        const codewordBlock = new Uint8Array(dataPerBlock + spec.ecPerBlock);
        for (let i = 0; i < dataPerBlock; i++) {
            const val = interleaved[i * spec.blocks + b];
            codewordBlock[i] = val;
            dataStream[b * dataPerBlock + i] = val;
        }
        for (let i = 0; i < spec.ecPerBlock; i++) {
            codewordBlock[dataPerBlock + i] = interleaved[spec.dataCodewords + i * spec.blocks + b];
        }
        for (let rootIdx = 0; rootIdx < spec.ecPerBlock; rootIdx++) {
            const root = GF_EXP[rootIdx];
            let acc = 0;
            for (let k = 0; k < codewordBlock.length; k++) {
                acc = gfMul(acc, root) ^ codewordBlock[k];
            }
            assert.equal(acc, 0, `RS syndrome non-zero for block ${b}, root ${rootIdx}`);
        }
    }

    const mode = (dataStream[0] >>> 4) & 0x0f;
    assert.equal(mode, 0b0100, 'Byte mode indicator must be 0100');
    const len = ((dataStream[0] & 0x0f) << 4) | ((dataStream[1] >>> 4) & 0x0f);
    const payloadBytes = new Uint8Array(len);
    for (let i = 0; i < len; i++) {
        payloadBytes[i] = ((dataStream[i + 1] & 0x0f) << 4) | ((dataStream[i + 2] >>> 4) & 0x0f);
    }
    return new TextDecoder().decode(payloadBytes);
}

class MockElement {
    /**
     * @param {string} tagName
     * @param {any} ownerDocument
     * @param {string} [id]
     */
    constructor(tagName, ownerDocument, id = '') {
        this.tagName = String(tagName || 'div').toUpperCase();
        this.ownerDocument = ownerDocument;
        this.id = id;
        /** @type {MockElement[]} */
        this.children = [];
        /** @type {MockElement | null} */
        this.parentNode = null;
        /** @type {Map<string, string>} */
        this.attributes = new Map();
        /** @type {Record<string, any>} */
        this.style = {
            /** @type {Map<string, string>} */
            _props: new Map(),
            setProperty(/** @type {string} */ k, /** @type {string} */ v) {
                this._props.set(String(k), String(v));
                this[k] = String(v);
            },
            getPropertyValue(/** @type {string} */ k) {
                return this._props.get(String(k)) ?? '';
            },
        };
        /** @type {Map<string, Function[]>} */
        this.listeners = new Map();
        this.disabled = false;
        this.selected = false;
        this.checked = false;
        this.hidden = false;
        this.className = '';
        this.type = '';
        this._value = '';
        this._textContent = '';
        this._innerHTML = '';
        this.classList = {
            add: (/** @type {string[]} */ ...cls) => {
                const set = new Set(this.className.split(/\s+/).filter(Boolean));
                for (const c of cls) set.add(c);
                this.className = [...set].join(' ');
            },
            remove: (/** @type {string[]} */ ...cls) => {
                const set = new Set(this.className.split(/\s+/).filter(Boolean));
                for (const c of cls) set.delete(c);
                this.className = [...set].join(' ');
            },
            toggle: (/** @type {string} */ c, /** @type {boolean | undefined} */ force) => {
                const set = new Set(this.className.split(/\s+/).filter(Boolean));
                const next = typeof force === 'boolean' ? force : !set.has(c);
                if (next) set.add(c);
                else set.delete(c);
                this.className = [...set].join(' ');
                return next;
            },
            contains: (/** @type {string} */ c) => this.className.split(/\s+/).filter(Boolean).includes(c),
        };
    }

    get firstElementChild() {
        return this.children[0] || null;
    }

    get value() {
        if (this.tagName === 'SELECT') {
            if (this._value) return this._value;
            const sel = this.children.find((c) => c.selected) || this.children[0];
            return sel ? sel.value : '';
        }
        return this._value;
    }

    set value(v) {
        this._value = String(v ?? '');
        if (this.tagName === 'SELECT') {
            for (const c of this.children) {
                c.selected = c.value === this._value;
            }
        }
    }

    get options() {
        return this.children.filter((c) => c.tagName === 'OPTION');
    }

    get textContent() {
        if (this.children.length > 0) {
            return this._textContent + this.children.map((c) => c.textContent).join('');
        }
        return this._textContent;
    }

    set textContent(val) {
        this.children = [];
        this._innerHTML = '';
        this._textContent = String(val ?? '');
    }

    get innerHTML() {
        return this._innerHTML;
    }

    set innerHTML(val) {
        this.children = [];
        this._textContent = '';
        this._innerHTML = String(val ?? '');
    }

    /**
     * @param {string} k
     * @param {string} v
     */
    setAttribute(k, v) {
        const str = String(v);
        this.attributes.set(k, str);
        if (k === 'id') this.id = str;
        if (k === 'class') this.className = str;
        if (k === 'type') this.type = str;
        if (k === 'hidden') this.hidden = true;
    }

    /** @param {string} k */
    removeAttribute(k) {
        this.attributes.delete(k);
        if (k === 'hidden') this.hidden = false;
    }

    /** @param {string} k */
    getAttribute(k) {
        return this.attributes.get(k) ?? null;
    }

    /** @param {MockElement} child */
    appendChild(child) {
        child.parentNode = this;
        this.children.push(child);
        if (this.tagName === 'SELECT' && child.selected) {
            this._value = child.value;
        }
        return child;
    }

    /** @param {MockElement} child */
    removeChild(child) {
        const idx = this.children.indexOf(child);
        if (idx >= 0) {
            this.children.splice(idx, 1);
            child.parentNode = null;
        }
        return child;
    }

    remove() {
        if (this.parentNode) this.parentNode.removeChild(this);
    }

    select() {}
    focus() {}

    /** @param {string} id */
    findById(id) {
        if (this.id === id) return this;
        for (const ch of this.children) {
            const hit = ch.findById(id);
            if (hit) return hit;
        }
        return null;
    }

    /** @param {(el: MockElement) => void} visitor */
    walk(visitor) {
        visitor(this);
        for (const ch of this.children) ch.walk(visitor);
    }

    /**
     * @param {string} type
     * @param {Function} fn
     */
    addEventListener(type, fn) {
        if (!this.listeners.has(type)) this.listeners.set(type, []);
        this.listeners.get(type)?.push(fn);
    }

    /**
     * @param {string} type
     * @param {Function} fn
     */
    removeEventListener(type, fn) {
        const list = this.listeners.get(type);
        if (!list) return;
        const idx = list.indexOf(fn);
        if (idx >= 0) list.splice(idx, 1);
    }

    /**
     * @param {string} type
     * @param {Record<string, any>} [evt]
     */
    async dispatchEvent(type, evt = {}) {
        const list = [...(this.listeners.get(type) || [])];
        const eventObj = { type, target: this, currentTarget: this, preventDefault() {}, stopPropagation() {}, ...evt };
        for (const fn of list) {
            await fn(eventObj);
        }
    }
}

function createMockEnv() {
    /** @type {Map<string, Function[]>} */
    const docListeners = new Map();
    /** @type {Map<string, Function[]>} */
    const winListeners = new Map();

    /** @type {any} */
    const doc = {
        body: null,
        /** @type {string[]} */
        execCommandCalls: [],
        createElement(/** @type {string} */ tag) {
            return new MockElement(tag, doc);
        },
        getElementById(/** @type {string} */ id) {
            return doc.body ? doc.body.findById(id) : null;
        },
        execCommand(/** @type {string} */ cmd) {
            doc.execCommandCalls.push(cmd);
            return true;
        },
        addEventListener(/** @type {string} */ type, /** @type {Function} */ fn) {
            if (!docListeners.has(type)) docListeners.set(type, []);
            docListeners.get(type)?.push(fn);
        },
        removeEventListener(/** @type {string} */ type, /** @type {Function} */ fn) {
            const list = docListeners.get(type);
            if (!list) return;
            const idx = list.indexOf(fn);
            if (idx >= 0) list.splice(idx, 1);
        },
        async dispatchEvent(/** @type {string} */ type, /** @type {Record<string, any>} */ evt = {}) {
            const list = [...(docListeners.get(type) || [])];
            const eventObj = { type, target: doc, preventDefault() {}, ...evt };
            for (const fn of list) {
                await fn(eventObj);
            }
        },
        listenerCount(/** @type {string} */ type) {
            return (docListeners.get(type) || []).length;
        },
    };
    doc.body = new MockElement('body', doc, 'mock_body');

    const win = {
        location: { origin: 'http://127.0.0.1:8000', hostname: '127.0.0.1', port: '8000', protocol: 'http:' },
        addEventListener(/** @type {string} */ type, /** @type {Function} */ fn) {
            if (!winListeners.has(type)) winListeners.set(type, []);
            winListeners.get(type)?.push(fn);
        },
        removeEventListener(/** @type {string} */ type, /** @type {Function} */ fn) {
            const list = winListeners.get(type);
            if (!list) return;
            const idx = list.indexOf(fn);
            if (idx >= 0) list.splice(idx, 1);
        },
        async dispatchEvent(/** @type {string} */ type, /** @type {Record<string, any>} */ evt = {}) {
            const list = [...(winListeners.get(type) || [])];
            const eventObj = { type, target: win, preventDefault() {}, ...evt };
            for (const fn of list) {
                await fn(eventObj);
            }
        },
        listenerCount(/** @type {string} */ type) {
            return (winListeners.get(type) || []).length;
        },
    };

    /** @type {string[]} */
    const copiedTexts = [];
    const nav = {
        clipboard: {
            async writeText(/** @type {string} */ txt) {
                copiedTexts.push(String(txt));
            },
        },
    };

    return { doc, win, nav, copiedTexts };
}

function createMockHost(initialStatus = {}) {
    /** @type {Set<Function>} */
    const subs = new Set();
    let tokenSeq = 1;
    let status = {
        state: 'idle',
        running: false,
        hostId: 'host-1',
        pairToken: '',
        pin: '',
        pinRequired: false,
        expiresAt: 0,
        epoch: 1,
        clientCount: 0,
        error: '',
        ...initialStatus,
    };

    /** @type {any[]} */
    const startCalls = [];
    let stopCalls = 0;
    /** @type {any[]} */
    const rotateCalls = [];
    let revokeCalls = 0;

    const emit = () => {
        const snapshot = { ...status };
        for (const cb of subs) cb(snapshot);
    };

    const host = {
        async start(opts = {}) {
            startCalls.push(opts);
            status = {
                ...status,
                state: 'standby',
                running: true,
                pairToken: `PairTokenInitial0000${tokenSeq++}`,
                pin: opts.pinRequired ? '482915' : '',
                pinRequired: Boolean(opts.pinRequired),
                expiresAt: Date.now() + 300_000,
                error: '',
            };
            emit();
            return { ...status };
        },
        stop() {
            stopCalls++;
            status = {
                ...status,
                state: 'idle',
                running: false,
                pairToken: '',
                pin: '',
                clientCount: 0,
            };
            emit();
        },
        isRunning: () => status.running,
        getStatus: () => ({ ...status }),
        subscribeStatus(/** @type {Function} */ cb) {
            subs.add(cb);
            return () => {
                subs.delete(cb);
            };
        },
        async rotatePairing(opts = {}) {
            rotateCalls.push(opts);
            const pinReq = typeof opts.pinRequired === 'boolean' ? opts.pinRequired : status.pinRequired;
            status = {
                ...status,
                pairToken: `PairTokenRotated0000${tokenSeq++}`,
                pinRequired: pinReq,
                pin: pinReq ? '482915' : '',
                expiresAt: Date.now() + 300_000,
            };
            emit();
            return { ok: true, pairToken: status.pairToken, pin: status.pin, pinRequired: status.pinRequired, expiresAt: status.expiresAt };
        },
        async revokeAll() {
            revokeCalls++;
            status = {
                ...status,
                epoch: status.epoch + 1,
                pairToken: `PairTokenRevoked0000${tokenSeq++}`,
                clientCount: 0,
                state: status.running ? 'standby' : 'idle',
                expiresAt: Date.now() + 300_000,
            };
            emit();
            return { ok: true, epoch: status.epoch, pairToken: status.pairToken, pin: status.pin, pinRequired: status.pinRequired, expiresAt: status.expiresAt };
        },
        destroy() {
            subs.clear();
        },
        _setStatus(/** @type {Record<string, any>} */ patch) {
            status = { ...status, ...patch };
            emit();
        },
        _stats() {
            return { startCalls, stopCalls, rotateCalls, revokeCalls, subscriberCount: subs.size };
        },
    };
    return host;
}

test('V15.0-T4-1 (QR V5–V6 Capacity & V1–V4 Bit Parity)', () => {
    assert.equal(typeof qrWidget.buildLiteCompanionQrUrl, 'function');
    assert.equal(typeof qrWidget.encodeCompactQrMatrix, 'function');
    assert.equal(typeof qrWidget.renderCompactQrSvg, 'function');

    const v1to4Samples = [
        'http://10.0:80',
        'http://198.51.100.42:8000',
        'http://198.51.100.200:8000/?v=150',
        'https://203.0.113.200:18000/?lan=1&v=15.00&mode=thin-client123',
    ];
    for (const s of v1to4Samples) {
        const ref = encodeQrMatrix(s);
        const actual = qrWidget.encodeCompactQrMatrix(s);
        assert.equal(actual.version, ref.version);
        assert.equal(actual.size, ref.size);
        assert.equal(actual.mask, ref.mask);
        assert.deepEqual(actual.modules, ref.modules);
        assert.equal(qrWidget.renderCompactQrSvg(s), renderQrSvg(s));
    }

    const v5Spec = { version: 5, size: 37, alignCenter: 30, dataCodewords: 86, ecPerBlock: 24, blocks: 2, remainderBits: 7 };
    const v6Spec = { version: 6, size: 41, alignCenter: 34, dataCodewords: 108, ecPerBlock: 16, blocks: 4, remainderBits: 7 };

    const url75 = 'http://198.51.100.250:8000/api/plugins/st-lagfix-server/lite#t=AbCdEfGhIjKl';
    assert.equal(new TextEncoder().encode(url75).length, 75);
    const m75 = qrWidget.encodeCompactQrMatrix(url75);
    assert.equal(assertIsoQrMatrixValidAndDecode(m75, v5Spec), url75);

    const url84 = 'a'.repeat(84);
    assert.equal(assertIsoQrMatrixValidAndDecode(qrWidget.encodeCompactQrMatrix(url84), v5Spec), url84);

    const url85 = 'http://198.51.100.250:8000/api/plugins/st-lagfix-server/lite#t=AbCdEfGhIjKlMnOpQrStUv';
    assert.equal(new TextEncoder().encode(url85).length, 85);
    const m85 = qrWidget.encodeCompactQrMatrix(url85);
    assert.equal(assertIsoQrMatrixValidAndDecode(m85, v6Spec), url85);

    const url86 = `${url85}W`;
    assert.equal(new TextEncoder().encode(url86).length, 86);
    const m86 = qrWidget.encodeCompactQrMatrix(url86);
    assert.equal(assertIsoQrMatrixValidAndDecode(m86, v6Spec), url86);

    const url106 = 'b'.repeat(106);
    assert.equal(assertIsoQrMatrixValidAndDecode(qrWidget.encodeCompactQrMatrix(url106), v6Spec), url106);

    const svg86 = qrWidget.renderCompactQrSvg(url86);
    assert.ok(svg86.startsWith('<svg '));
    assert.ok(svg86.includes('viewBox="0 0 49 49"'));

    assert.throws(() => qrWidget.encodeCompactQrMatrix('x'.repeat(107)), RangeError);
    assert.throws(() => qrWidget.renderCompactQrSvg('x'.repeat(107)), RangeError);
    assert.throws(() => qrWidget.encodeCompactQrMatrix('á'.repeat(54)), RangeError);

    const built = qrWidget.buildLiteCompanionQrUrl('http://198.51.100.250:8000///', 'AbCdEfGhIjKlMnOpQrStUv');
    assert.equal(built, 'http://198.51.100.250:8000/api/plugins/st-lagfix-server/lite#t=AbCdEfGhIjKlMnOpQrStUv');
    assert.equal(built.includes('#t='), true);
    assert.equal(built.includes('?t='), false);

    const encodedTokenUrl = qrWidget.buildLiteCompanionQrUrl('https://203.0.113.5:8443/', 'a+b/c=d');
    assert.equal(encodedTokenUrl, 'https://203.0.113.5:8443/api/plugins/st-lagfix-server/lite#t=a%2Bb%2Fc%3Dd');
    assert.equal(encodedTokenUrl.includes('?t='), false);
});

test('V15.0-T4-2 (2-Mode Modal Lifecycle, Auto-Host Start, PIN Toggle, Revoke & Tab Switch)', async () => {
    assert.equal(typeof qrWidget.createLanQrModal, 'function');
    const env = createMockEnv();
    const host = createMockHost();
    let fetchCount = 0;
    /** @type {any[]} */
    const stateChanges = [];

    const maliciousNic = '<img src=x onerror=alert(1)> Wi-Fi';
    const lanInfoPayload = {
        ok: true,
        hostPlatform: 'win32',
        listen: true,
        port: 8000,
        sslEnabled: false,
        whitelistMode: true,
        hasLanWhitelist: true,
        hasSubnetWhitelist: true,
        whitelistMatchesPrimarySubnet: true,
        hasLegacyWhitelistTxt: false,
        companionLiteSupported: true,
        enableUserAccounts: false,
        primary: {
            name: maliciousNic,
            address: '198.51.100.250',
            subnetCidr: '198.51.100.0/24',
            isVirtual: false,
            tag: 'Wi-Fi',
        },
        interfaces: [
            {
                name: maliciousNic,
                address: '198.51.100.250',
                subnetCidr: '198.51.100.0/24',
                isVirtual: false,
                tag: 'Wi-Fi',
            },
            {
                name: 'Ethernet',
                address: '203.0.113.10',
                subnetCidr: '203.0.113.0/24',
                isVirtual: false,
                tag: 'LAN',
            },
        ],
        urls: [
            {
                name: maliciousNic,
                address: '198.51.100.250',
                subnetCidr: '198.51.100.0/24',
                url: 'http://198.51.100.250:8000',
                isVirtual: false,
                tag: 'Wi-Fi',
            },
            {
                name: 'Ethernet',
                address: '203.0.113.10',
                subnetCidr: '203.0.113.0/24',
                url: 'http://203.0.113.10:8000',
                isVirtual: false,
                tag: 'LAN',
            },
        ],
    };

    const modal = qrWidget.createLanQrModal({
        doc: env.doc,
        win: env.win,
        nav: env.nav,
        fetchFn: async () => {
            fetchCount++;
            return /** @type {any} */ ({
                ok: true,
                status: 200,
                json: async () => lanInfoPayload,
            });
        },
        ensureCompanionHost: async () => host,
        onStateChange: (s) => stateChanges.push(s),
    });

    assert.equal(modal.isOpen(), false);
    await modal.open();

    assert.equal(modal.isOpen(), true);
    assert.equal(modal.getMode(), 'lite');
    assert.equal(fetchCount, 1);
    assert.equal(host._stats().startCalls.length, 1);
    assert.equal(host.isRunning(), true);

    const backdrop = env.doc.getElementById('st_sb_lan_qr_modal_backdrop');
    assert.ok(backdrop);
    assert.equal(backdrop.classList.contains('st-qr-modal-backdrop'), true);
    assert.equal(backdrop.getAttribute('role'), 'dialog');
    assert.equal(backdrop.getAttribute('aria-modal'), 'true');
    assert.equal(backdrop.getAttribute('aria-labelledby'), 'st_sb_qr_modal_title');

    const statusBadge = env.doc.getElementById('st_sb_qr_host_status');
    const svgBox = env.doc.getElementById('st_sb_qr_svg_box');
    const urlCode = env.doc.getElementById('st_sb_qr_url_code');
    const copyBtn = env.doc.getElementById('st_sb_qr_copy_btn');
    const pinToggle = env.doc.getElementById('st_sb_qr_pin_toggle');
    const pinCode = env.doc.getElementById('st_sb_qr_pin_code');
    const pinBox = env.doc.getElementById('st_sb_qr_pin_box');
    const revokeBtn = env.doc.getElementById('st_sb_qr_revoke_btn');
    const hostToggle = env.doc.getElementById('st_sb_qr_host_toggle');
    const nicSelect = env.doc.getElementById('st_sb_qr_nic_select');
    const fullTab = env.doc.getElementById('st_sb_qr_tab_full');
    const liteTab = env.doc.getElementById('st_sb_qr_tab_lite');
    const refreshBtn = env.doc.getElementById('st_sb_qr_modal_refresh');

    assert.ok(statusBadge && svgBox && urlCode && copyBtn && pinToggle && pinCode && pinBox && revokeBtn && hostToggle && nicSelect && fullTab && liteTab && refreshBtn);
    assert.match(statusBadge.textContent, /Đang chờ điện thoại/);
    assert.ok(svgBox.innerHTML.startsWith('<svg '));
    const initialUrl = urlCode.textContent;
    assert.equal(initialUrl, qrWidget.buildLiteCompanionQrUrl('http://198.51.100.250:8000', host.getStatus().pairToken));
    assert.equal(initialUrl.includes('#t='), true);
    assert.equal(initialUrl.includes('?t='), false);

    backdrop.walk((/** @type {MockElement} */ el) => {
        assert.equal(el.innerHTML.includes('<img'), false, `Raw <img found in #${el.id}`);
    });

    await copyBtn.dispatchEvent('click');
    assert.deepEqual(env.copiedTexts, [initialUrl]);

    host._setStatus({ state: 'active', clientCount: 2 });
    assert.match(statusBadge.textContent, /2 thiết bị đang kết nối/);

    assert.equal(pinBox.style.display, 'none');
    pinToggle.checked = true;
    await pinToggle.dispatchEvent('change');
    assert.equal(host._stats().rotateCalls.length, 1);
    assert.deepEqual(host._stats().rotateCalls[0], { pinRequired: true });
    assert.notEqual(pinBox.style.display, 'none');
    assert.equal(pinCode.textContent, '482 - 915');
    assert.notEqual(urlCode.textContent, initialUrl);

    const beforeRevokeUrl = urlCode.textContent;
    await revokeBtn.dispatchEvent('click');
    assert.equal(host._stats().revokeCalls, 1);
    assert.notEqual(urlCode.textContent, beforeRevokeUrl);
    assert.match(statusBadge.textContent, /Đang chờ điện thoại/);

    nicSelect.value = 'http://203.0.113.10:8000';
    await nicSelect.dispatchEvent('change');
    assert.equal(fetchCount, 1);
    assert.ok(urlCode.textContent.startsWith('http://203.0.113.10:8000/api/plugins/st-lagfix-server/lite#t='));

    await fullTab.dispatchEvent('click');
    assert.equal(modal.getMode(), 'full');
    assert.equal(fetchCount, 1, 'Switching to Full tab must reuse cached /lan-info');
    assert.equal(urlCode.textContent, 'http://203.0.113.10:8000');
    assert.ok(svgBox.innerHTML.startsWith('<svg '));

    await refreshBtn.dispatchEvent('click');
    assert.equal(fetchCount, 2, 'Refresh button must re-fetch /lan-info');

    await liteTab.dispatchEvent('click');
    assert.equal(modal.getMode(), 'lite');
    assert.equal(fetchCount, 2);

    host._setStatus({ state: 'other_tab', running: false, pairToken: '' });
    const takeoverBtn = env.doc.getElementById('st_sb_qr_takeover_btn');
    assert.ok(takeoverBtn);
    assert.notEqual(takeoverBtn.style.display, 'none');
    assert.match(statusBadge.textContent, /Tab PC khác/);
    await takeoverBtn.dispatchEvent('click');
    assert.deepEqual(host._stats().startCalls.at(-1), { force: true });
    assert.equal(host.isRunning(), true);
    assert.equal(takeoverBtn.style.display, 'none');

    await env.doc.dispatchEvent('keydown', { key: 'Escape' });
    assert.equal(modal.isOpen(), false);
    assert.equal(env.doc.listenerCount('keydown'), 0);
    assert.equal(env.win.listenerCount('keydown'), 0);
    assert.equal(host._stats().stopCalls, 0, 'Closing modal via Escape must NOT stop running PC Host');
    assert.equal(host.isRunning(), true);

    await modal.open('lite');
    assert.equal(modal.isOpen(), true);
    const closeBtn = env.doc.getElementById('st_sb_qr_modal_close');
    assert.ok(closeBtn);
    await closeBtn.dispatchEvent('click');
    assert.equal(modal.isOpen(), false);
    assert.equal(host._stats().stopCalls, 0, 'Closing modal via close button must NOT stop running PC Host');

    await modal.open('lite');
    assert.equal(modal.isOpen(), true);
    await backdrop.dispatchEvent('click', { target: backdrop });
    assert.equal(modal.isOpen(), false);
    assert.equal(host._stats().stopCalls, 0, 'Closing modal via backdrop click must NOT stop running PC Host');
    assert.equal(host.isRunning(), true);

    await modal.open('lite');
    host._setStatus({ state: 'replaced', running: false, pairToken: '' });
    assert.notEqual(takeoverBtn.style.display, 'none');
    await takeoverBtn.dispatchEvent('click');
    assert.deepEqual(host._stats().startCalls.at(-1), { force: true });
    assert.equal(host.isRunning(), true);

    hostToggle.checked = false;
    await hostToggle.dispatchEvent('change');
    assert.equal(host._stats().stopCalls, 1, 'Explicit toggle OFF must stop PC Host');
    assert.equal(host.isRunning(), false);
    assert.match(statusBadge.textContent, /Đã tắt/);

    assert.ok(stateChanges.length > 0);
    modal.destroy();
    assert.equal(modal.isOpen(), false);
    assert.equal(host._stats().subscriberCount, 0, 'destroy() must unsubscribe host status listener');
    assert.equal(env.doc.getElementById('st_sb_lan_qr_modal_backdrop'), null, 'destroy() must remove modal DOM');
});

test('V15.0-T4-3 (Graceful Fallbacks — Plugin Disabled 404, Legacy Plugin, Listen OFF, Multi-User)', async () => {
    {
        const env = createMockEnv();
        let hostRequested = 0;
        const modal = qrWidget.createLanQrModal({
            doc: env.doc,
            win: env.win,
            nav: env.nav,
            fetchFn: async () => /** @type {any} */ ({ ok: false, status: 404, json: async () => ({}) }),
            ensureCompanionHost: async () => {
                hostRequested++;
                return createMockHost();
            },
        });
        await modal.open('lite');
        assert.equal(hostRequested, 0, 'Must not start host when /lan-info returns 404');
        const fallbackEl = env.doc.getElementById('st_sb_qr_lite_fallback');
        const switchBtn = env.doc.getElementById('st_sb_qr_fallback_to_full');
        assert.ok(fallbackEl && switchBtn);
        assert.notEqual(fallbackEl.style.display, 'none');
        assert.match(fallbackEl.textContent, /st-lagfix-server|enableServerPlugins/i);
        await switchBtn.dispatchEvent('click');
        assert.equal(modal.getMode(), 'full');
        modal.destroy();
    }

    {
        const env = createMockEnv();
        let hostRequested = 0;
        const modal = qrWidget.createLanQrModal({
            doc: env.doc,
            win: env.win,
            nav: env.nav,
            fetchFn: async () => /** @type {any} */ ({
                ok: true,
                status: 200,
                json: async () => ({
                    ok: true,
                    listen: true,
                    port: 8000,
                    sslEnabled: false,
                    whitelistMode: true,
                    hasLanWhitelist: true,
                    hasLegacyWhitelistTxt: false,
                    primary: { name: 'Wi-Fi', address: '198.51.100.20', subnetCidr: '198.51.100.0/24', isVirtual: false, tag: 'Wi-Fi' },
                    interfaces: [{ name: 'Wi-Fi', address: '198.51.100.20', subnetCidr: '198.51.100.0/24', isVirtual: false, tag: 'Wi-Fi' }],
                    urls: [{ name: 'Wi-Fi', address: '198.51.100.20', subnetCidr: '198.51.100.0/24', url: 'http://198.51.100.20:8000', isVirtual: false, tag: 'Wi-Fi' }],
                }),
            }),
            ensureCompanionHost: async () => {
                hostRequested++;
                return createMockHost();
            },
        });
        await modal.open('lite');
        assert.equal(hostRequested, 0, 'Must not start host when server plugin lacks companionLiteSupported');
        const fallbackEl = env.doc.getElementById('st_sb_qr_lite_fallback');
        const switchBtn = env.doc.getElementById('st_sb_qr_fallback_to_full');
        assert.ok(fallbackEl && switchBtn);
        assert.notEqual(fallbackEl.style.display, 'none');
        assert.match(fallbackEl.textContent, /cập nhật|phiên bản cũ/i);
        await switchBtn.dispatchEvent('click');
        assert.equal(modal.getMode(), 'full');
        const urlCode = env.doc.getElementById('st_sb_qr_url_code');
        const svgBox = env.doc.getElementById('st_sb_qr_svg_box');
        assert.ok(urlCode && svgBox);
        assert.equal(urlCode.textContent, 'http://198.51.100.20:8000');
        assert.ok(svgBox.innerHTML.startsWith('<svg '));
        modal.destroy();
    }

    {
        const env = createMockEnv();
        const host = createMockHost();
        const modal = qrWidget.createLanQrModal({
            doc: env.doc,
            win: env.win,
            nav: env.nav,
            fetchFn: async () => /** @type {any} */ ({
                ok: true,
                status: 200,
                json: async () => ({
                    ok: true,
                    hostPlatform: 'win32',
                    listen: false,
                    port: 8000,
                    sslEnabled: false,
                    whitelistMode: true,
                    hasLanWhitelist: false,
                    hasLegacyWhitelistTxt: true,
                    companionLiteSupported: true,
                    enableUserAccounts: true,
                    primary: null,
                    interfaces: [],
                    urls: [],
                }),
            }),
            ensureCompanionHost: async () => host,
        });
        await modal.open('lite');
        const listenWarn = env.doc.getElementById('st_sb_qr_listen_warn');
        const legacyWarn = env.doc.getElementById('st_sb_qr_legacy_warn');
        const multiUserNote = env.doc.getElementById('st_sb_qr_multiuser_note');
        const urlCode = env.doc.getElementById('st_sb_qr_url_code');
        const svgBox = env.doc.getElementById('st_sb_qr_svg_box');
        assert.ok(listenWarn && legacyWarn && multiUserNote && urlCode && svgBox);
        assert.notEqual(listenWarn.style.display, 'none');
        assert.match(listenWarn.textContent, /listen: false/);
        assert.match(listenWarn.textContent, /ST-LagFix Optimizer/);
        assert.notEqual(legacyWarn.style.display, 'none');
        assert.notEqual(multiUserNote.style.display, 'none');
        assert.match(multiUserNote.textContent, /\/login/);
        assert.match(multiUserNote.textContent, /403/);
        assert.ok(urlCode.textContent.startsWith('http://127.0.0.1:8000/api/plugins/st-lagfix-server/lite#t='));
        assert.ok(svgBox.innerHTML.startsWith('<svg '));
        modal.destroy();
    }

    {
        const env = createMockEnv();
        let hostRequested = 0;
        const modal = qrWidget.createLanQrModal({
            doc: env.doc,
            win: env.win,
            nav: env.nav,
            fetchFn: async () => /** @type {any} */ ({
                ok: true,
                status: 200,
                json: async () => {
                    throw new SyntaxError('Unexpected token <');
                },
            }),
            ensureCompanionHost: async () => {
                hostRequested++;
                return createMockHost();
            },
        });
        await modal.open('lite');
        assert.equal(hostRequested, 0, 'Must not start host on non-JSON /lan-info response');
        const fallbackEl = env.doc.getElementById('st_sb_qr_lite_fallback');
        assert.ok(fallbackEl);
        assert.notEqual(fallbackEl.style.display, 'none');
        assert.match(fallbackEl.textContent, /st-lagfix-server|enableServerPlugins/i);
        modal.destroy();
    }

    {
        const env = createMockEnv();
        const host = createMockHost();
        const modal = qrWidget.createLanQrModal({
            doc: env.doc,
            win: env.win,
            nav: env.nav,
            fetchFn: async () => /** @type {any} */ ({
                ok: true,
                status: 200,
                json: async () => ({
                    ok: true,
                    listen: true,
                    port: 8123,
                    whitelistMode: true,
                    usesLegacyWhitelistTxt: true,
                    recommendedIp: '203.0.113.55',
                    nics: [
                        { name: 'Wi-Fi', ip: '203.0.113.55', family: 'IPv4', isPrivate: true },
                    ],
                    companionLiteSupported: true,
                    enableUserAccounts: false,
                }),
            }),
            ensureCompanionHost: async () => host,
        });
        await modal.open('full');
        assert.equal(modal.getMode(), 'full');
        assert.equal(host._stats().startCalls.length, 0, 'Opening directly in full mode must not auto-start host');
        const urlCode = env.doc.getElementById('st_sb_qr_url_code');
        const legacyWarn = env.doc.getElementById('st_sb_qr_legacy_warn');
        assert.ok(urlCode && legacyWarn);
        assert.equal(urlCode.textContent, 'http://203.0.113.55:8123');
        assert.notEqual(legacyWarn.style.display, 'none');
        modal.destroy();
    }
});

test('V15.0-T4-4 (Review Hardening — lastError, Action Errors, CSS Vars, Concurrent Acquire, 403 & Re-entrant Open)', async () => {
    const sampleLanInfo = {
        ok: true,
        hostPlatform: 'win32',
        listen: true,
        port: 8000,
        sslEnabled: false,
        whitelistMode: true,
        hasLanWhitelist: true,
        hasLegacyWhitelistTxt: false,
        companionLiteSupported: true,
        enableUserAccounts: false,
        primary: { name: 'Wi-Fi', address: '198.51.100.77', subnetCidr: '198.51.100.0/24', isVirtual: false, tag: 'Wi-Fi' },
        interfaces: [{ name: 'Wi-Fi', address: '198.51.100.77', subnetCidr: '198.51.100.0/24', isVirtual: false, tag: 'Wi-Fi' }],
        urls: [{ name: 'Wi-Fi', address: '198.51.100.77', subnetCidr: '198.51.100.0/24', url: 'http://198.51.100.77:8000', isVirtual: false, tag: 'Wi-Fi' }],
    };

    // 1. status.lastError parity + rotatePairing/revokeAll { ok: false, error } + --st-cc-* CSS custom properties + re-entrant open()
    {
        const env = createMockEnv();
        const host = createMockHost();
        let fetchCount = 0;

        host.rotatePairing = async () => ({ ok: false, error: 'CSRF expired' });
        host.revokeAll = async () => ({ ok: false, error: 'Host offline' });

        const modal = qrWidget.createLanQrModal({
            doc: env.doc,
            win: env.win,
            nav: env.nav,
            fetchFn: async () => {
                fetchCount++;
                return /** @type {any} */ ({ ok: true, status: 200, json: async () => sampleLanInfo });
            },
            ensureCompanionHost: async () => host,
        });

        await modal.open('lite');
        assert.equal(fetchCount, 1);

        const backdrop = env.doc.getElementById('st_sb_lan_qr_modal_backdrop');
        assert.ok(backdrop);
        for (const prop of ['--st-cc-bg', '--st-cc-surface', '--st-cc-surface-elev', '--st-cc-border', '--st-cc-text', '--st-cc-muted', '--st-cc-accent', '--st-cc-accent-hover']) {
            assert.ok(backdrop.style.getPropertyValue(prop), `Missing CSS custom property ${prop}`);
        }

        const errorEl = env.doc.getElementById('st_sb_qr_error');
        const pinToggle = env.doc.getElementById('st_sb_qr_pin_toggle');
        const revokeBtn = env.doc.getElementById('st_sb_qr_revoke_btn');
        const statusBadge = env.doc.getElementById('st_sb_qr_host_status');
        const svgBox = env.doc.getElementById('st_sb_qr_svg_box');
        assert.ok(errorEl && pinToggle && revokeBtn && statusBadge && svgBox);

        pinToggle.checked = true;
        await pinToggle.dispatchEvent('change');
        assert.notEqual(errorEl.style.display, 'none');
        assert.match(errorEl.textContent, /CSRF expired/);

        await revokeBtn.dispatchEvent('click');
        assert.notEqual(errorEl.style.display, 'none');
        assert.match(errorEl.textContent, /Host offline/);

        // Re-entrant open('full') while already open switches mode without redundant /lan-info fetch & clears actionError
        await modal.open('full');
        assert.equal(modal.getMode(), 'full');
        assert.equal(fetchCount, 1, 'Re-entrant open() while already open must not refetch /lan-info');
        assert.equal(errorEl.style.display, 'none');

        await modal.open('lite');
        assert.equal(fetchCount, 1);

        // status.lastError fallback when status.error is empty
        host._setStatus({ state: 'error', running: false, pairToken: '', error: '', lastError: 'SSE stream dropped' });
        assert.match(statusBadge.textContent, /SSE stream dropped/);
        assert.match(svgBox.textContent, /SSE stream dropped/);

        modal.destroy();
    }

    // 2. Concurrent acquireHost() coalescing: ensureCompanionHost & subscribeStatus invoked only once
    {
        const env = createMockEnv();
        const host = createMockHost();
        let ensureCalls = 0;
        let subscribeCalls = 0;
        const origSub = host.subscribeStatus.bind(host);
        host.subscribeStatus = (cb) => {
            subscribeCalls++;
            return origSub(cb);
        };

        const { promise: deferredHost, resolve: resolveHost } = Promise.withResolvers();

        const modal = qrWidget.createLanQrModal({
            doc: env.doc,
            win: env.win,
            nav: env.nav,
            fetchFn: async () => /** @type {any} */ ({ ok: true, status: 200, json: async () => sampleLanInfo }),
            ensureCompanionHost: () => {
                ensureCalls++;
                return deferredHost;
            },
        });

        const openPromise = modal.open('lite');
        // Allow fetchLanInfo() to resolve and enter acquireHost()
        await new Promise((r) => setTimeout(r, 10));
        const takeoverBtn = env.doc.getElementById('st_sb_qr_takeover_btn');
        assert.ok(takeoverBtn);
        const concurrentTakeover = takeoverBtn.dispatchEvent('click');

        resolveHost(host);
        await Promise.all([openPromise, concurrentTakeover]);

        assert.equal(ensureCalls, 1, 'Concurrent acquireHost() must call ensureCompanionHost only once');
        assert.equal(subscribeCalls, 1, 'Concurrent acquireHost() must subscribeStatus only once');
        assert.equal(host._stats().subscriberCount, 1);
        modal.destroy();
        assert.equal(host._stats().subscriberCount, 0);
    }

    // 3. HTTP 403 hides fallbackToFullBtn, while 404 restores inline-flex
    {
        const env = createMockEnv();
        let currentStatus = 403;
        const modal = qrWidget.createLanQrModal({
            doc: env.doc,
            win: env.win,
            nav: env.nav,
            fetchFn: async () => /** @type {any} */ ({ ok: false, status: currentStatus, json: async () => ({}) }),
        });

        await modal.open('lite');
        const fallbackEl = env.doc.getElementById('st_sb_qr_lite_fallback');
        const fallbackBtn = env.doc.getElementById('st_sb_qr_fallback_to_full');
        const refreshBtn = env.doc.getElementById('st_sb_qr_modal_refresh');
        assert.ok(fallbackEl && fallbackBtn && refreshBtn);
        assert.notEqual(fallbackEl.style.display, 'none');
        assert.equal(fallbackBtn.style.display, 'none', '403 loopback error must hide fallbackToFullBtn');

        currentStatus = 404;
        await refreshBtn.dispatchEvent('click');
        assert.equal(fallbackBtn.style.display, 'inline-flex', 'Non-403 error must restore fallbackToFullBtn');
        modal.destroy();
    }
});
