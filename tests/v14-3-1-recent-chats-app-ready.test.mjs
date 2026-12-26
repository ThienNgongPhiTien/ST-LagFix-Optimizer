// @ts-check
import assert from 'node:assert/strict';
import test from 'node:test';
import {
    installEventLaneScheduler,
    isWelcomeScreenListener,
} from '../templates/st-v8-event-lanes.js';

function createMockEventSource(autoFireEvents = ['app_ready', 'app_initialized']) {
    const origEmitCalls = [];
    const emitter = {
        events: /** @type {Record<string, Function[]>} */ ({}),
        autoFireAfterEmit: new Set(autoFireEvents),
        autoFireLastArgs: new Map(),
        origEmitCalls,
        on(event, listener) {
            (this.events[event] ||= []).push(listener);
            if (this.autoFireLastArgs.has(event)) {
                return listener.apply(this, this.autoFireLastArgs.get(event));
            }
            return undefined;
        },
        makeFirst(event, listener) {
            (this.events[event] ||= []).unshift(listener);
            if (this.autoFireLastArgs.has(event)) {
                return listener.apply(this, this.autoFireLastArgs.get(event));
            }
            return undefined;
        },
        removeListener(event, listener) {
            const list = this.events[event];
            if (!Array.isArray(list)) return;
            const idx = list.indexOf(listener);
            if (idx !== -1) list.splice(idx, 1);
        },
        once(event, listener) {
            const self = this;
            function g(...args) {
                self.removeListener(event, g);
                return listener.apply(this, args);
            }
            return this.on(event, g);
        },
        async emit(event, ...args) {
            origEmitCalls.push({ event, args });
            const list = Array.isArray(this.events[event]) ? this.events[event].slice() : [];
            for (let i = 0; i < list.length; i++) {
                await list[i].apply(this, args);
            }
            if (this.autoFireAfterEmit.has(event)) {
                this.autoFireLastArgs.set(event, args);
            }
            return `orig:${event}`;
        },
    };
    return emitter;
}

function sendWelcomePanel(items) {
    return items;
}

function useGlobalSettingsStore() {
    return { app_ready: true };
}

function finalizeInit() {
    return '#qr--bar';
}

function openWelcomeScreenCustom() {
    return false;
}

const welcomeFixtures = {
    async openWelcomeScreen() {
        return true;
    },
    wrappedArrow: () => welcomeFixtures.openWelcomeScreen(),
    inlineSendPanel: async (recentChats) => {
        if (recentChats) {
            return sendWelcomePanel(recentChats);
        }
        return null;
    },
};

test('V14.3.1-RC1: isWelcomeScreenListener identifies welcome-screen listeners without false positives', () => {
    assert.equal(typeof isWelcomeScreenListener, 'function');

    assert.equal(isWelcomeScreenListener(welcomeFixtures.openWelcomeScreen), true);
    assert.equal(isWelcomeScreenListener(welcomeFixtures.openWelcomeScreen.bind(null)), true);
    assert.equal(isWelcomeScreenListener(welcomeFixtures.wrappedArrow), true);
    assert.equal(isWelcomeScreenListener(welcomeFixtures.inlineSendPanel), true);

    function g(...args) {
        this.removeListener('app_ready', g);
        return finalizeInit.apply(this, args);
    }
    const throwingToString = Object.assign(() => {}, {
        toString() {
            throw new Error('toString blocked');
        },
    });

    assert.equal(isWelcomeScreenListener(useGlobalSettingsStore), false);
    assert.equal(isWelcomeScreenListener(finalizeInit), false);
    assert.equal(isWelcomeScreenListener(g), false);
    assert.equal(isWelcomeScreenListener(openWelcomeScreenCustom), false);
    assert.equal(isWelcomeScreenListener(openWelcomeScreenCustom.bind(null)), false);
    assert.equal(isWelcomeScreenListener(throwingToString), false);
    assert.equal(isWelcomeScreenListener(null), false);
    assert.equal(isWelcomeScreenListener(undefined), false);
    assert.equal(isWelcomeScreenListener('openWelcomeScreen'), false);
    assert.equal(isWelcomeScreenListener(42), false);
    assert.equal(isWelcomeScreenListener({ name: 'openWelcomeScreen' }), false);
});

test('V14.3.1-RC2: APP_READY runs all core/extension listeners and sets autoFireLastArgs before openWelcomeScreen', async () => {
    const emitter = createMockEventSource(['app_ready', 'app_initialized']);
    const eventTypes = { APP_READY: 'app_ready', CHAT_CHANGED: 'chat_id_changed' };
    assert.equal(installEventLaneScheduler(emitter, eventTypes), true);

    /** @type {string[]} */
    const trace = [];
    /** @type {unknown} */
    let autoFireInsideWelcome;
    let lateOnArgs;
    let lateOnceArgs;

    emitter.on('app_ready', async function quickReplyFinalize(payload) {
        trace.push(`quickReply:start:${payload}`);
        await new Promise((resolve) => setTimeout(resolve, 10));
        trace.push(`quickReply:done:${payload}`);
    });
    emitter.once('app_ready', async function tavernHelperAppReady(payload) {
        trace.push(`thAppReady:start:${payload}`);
        await new Promise((resolve) => setTimeout(resolve, 5));
        trace.push(`thAppReady:done:${payload}`);
    });
    emitter.once('app_ready', function tavernHelperButtonMount(payload) {
        trace.push(`thButtonMount:${payload}`);
    });
    emitter.makeFirst('app_ready', async function openWelcomeScreen(payload) {
        autoFireInsideWelcome = emitter.autoFireLastArgs.get('app_ready');
        trace.push(`welcome:start:${payload}`);
        emitter.on('app_ready', function lateSubscriber(...args) {
            lateOnArgs = args;
            trace.push(`lateOn:${args[0]}`);
        });
        emitter.once('app_ready', function lateOnceSubscriber(...args) {
            lateOnceArgs = args;
            trace.push(`lateOnce:${args[0]}`);
        });
        await new Promise((resolve) => setTimeout(resolve, 5));
        trace.push(`welcome:done:${payload}`);
    });

    await emitter.emit('app_ready', 'boot-ok');

    assert.deepEqual(trace, [
        'quickReply:start:boot-ok',
        'quickReply:done:boot-ok',
        'thAppReady:start:boot-ok',
        'thAppReady:done:boot-ok',
        'thButtonMount:boot-ok',
        'welcome:start:boot-ok',
        'lateOn:boot-ok',
        'lateOnce:boot-ok',
        'welcome:done:boot-ok',
    ]);
    assert.deepEqual(autoFireInsideWelcome, ['boot-ok']);
    assert.deepEqual(lateOnArgs, ['boot-ok']);
    assert.deepEqual(lateOnceArgs, ['boot-ok']);
    assert.equal(emitter.origEmitCalls.length, 0);

    const remainingNames = (emitter.events.app_ready || []).map((fn) => fn.name);
    assert.equal(remainingNames.includes('g'), false, 'once wrappers must detach via this.removeListener');
});

test('V14.3.1-RC2b: APP_READY isolates listener exceptions so remaining core listeners and openWelcomeScreen still run', async () => {
    const emitter = createMockEventSource(['app_ready']);
    installEventLaneScheduler(emitter, { APP_READY: 'app_ready', CHAT_CHANGED: 'chat_id_changed' });

    /** @type {string[]} */
    const trace = [];
    /** @type {unknown[]} */
    const loggedErrors = [];
    const origConsoleError = console.error;
    console.error = (...args) => { loggedErrors.push(args[0]); };

    try {
        emitter.on('app_ready', function throwingReadyCore() {
            trace.push('core1:throw');
            throw new Error('simulated core failure');
        });
        emitter.on('app_ready', async function healthyReadyCore() {
            await Promise.resolve();
            trace.push('core2:ok');
        });
        emitter.makeFirst('app_ready', async function openWelcomeScreen() {
            trace.push(`welcome1:autoFire=${emitter.autoFireLastArgs.has('app_ready')}`);
            throw new Error('simulated welcome failure');
        });
        emitter.on('app_ready', () => {
            trace.push('welcome2:ok');
            return sendWelcomePanel('panel');
        });

        await emitter.emit('app_ready');
    } finally {
        console.error = origConsoleError;
    }

    assert.deepEqual(trace, ['core1:throw', 'core2:ok', 'welcome1:autoFire=true', 'welcome2:ok']);
    assert.equal(loggedErrors.length, 2);
    assert.match(String(loggedErrors[0]), /simulated core failure/);
    assert.match(String(loggedErrors[1]), /simulated welcome failure/);
});

test('V14.3.1-RC3: APP_READY delegates straight to origEmit when no welcome-screen listener is registered', async () => {
    const emitter = createMockEventSource(['app_ready']);
    installEventLaneScheduler(emitter, { APP_READY: 'app_ready', CHAT_CHANGED: 'chat_id_changed' });

    /** @type {string[]} */
    const trace = [];
    emitter.on('app_ready', function quickReplyFinalize(tag) {
        trace.push(`qr:${tag}`);
    });
    emitter.once('app_ready', function tavernHelperAppReady(tag) {
        trace.push(`th:${tag}`);
    });

    const result = await emitter.emit('app_ready', 'no-welcome');

    assert.equal(result, 'orig:app_ready');
    assert.equal(emitter.origEmitCalls.length, 1);
    assert.deepEqual(emitter.origEmitCalls[0], { event: 'app_ready', args: ['no-welcome'] });
    assert.deepEqual(trace, ['qr:no-welcome', 'th:no-welcome']);
    assert.deepEqual(emitter.autoFireLastArgs.get('app_ready'), ['no-welcome']);
});

test('V14.3.1-RC4: CHAT_CHANGED runs core resets before openWelcomeScreen and keeps openWelcomeScreen before Lane 1', async () => {
    const emitter = createMockEventSource(['app_ready']);
    installEventLaneScheduler(emitter, { APP_READY: 'app_ready', CHAT_CHANGED: 'chat_id_changed' });

    /** @type {string[]} */
    const trace = [];
    emitter.on('chat_id_changed', async function thCharacterSettingsReset(chatId) {
        await Promise.resolve();
        trace.push(`thCharReset:${String(chatId)}`);
    });
    emitter.on('chat_id_changed', function thChatSettingsReset(chatId) {
        trace.push(`thChatReset:${String(chatId)}`);
    });
    emitter.on('chat_id_changed', function onWordCountChanged(chatId) {
        trace.push(`lane1WordCount:${String(chatId)}`);
    });
    emitter.makeFirst('chat_id_changed', async function openWelcomeScreen(chatId) {
        await Promise.resolve();
        trace.push(`welcomeRender:${String(chatId)}`);
    });

    await emitter.emit('chat_id_changed', undefined);

    assert.deepEqual(trace, [
        'thCharReset:undefined',
        'thChatReset:undefined',
        'welcomeRender:undefined',
    ]);

    await new Promise((resolve) => setTimeout(resolve, 40));

    assert.deepEqual(trace, [
        'thCharReset:undefined',
        'thChatReset:undefined',
        'welcomeRender:undefined',
        'lane1WordCount:undefined',
    ]);
});

test('V14.3.1-RC5: __ST_V8_DISABLE_EVENT_LANES__ delegates both APP_READY and CHAT_CHANGED untouched to origEmit', async () => {
    const emitter = createMockEventSource(['app_ready']);
    installEventLaneScheduler(emitter, { APP_READY: 'app_ready', CHAT_CHANGED: 'chat_id_changed' });

    /** @type {string[]} */
    const trace = [];
    emitter.on('app_ready', function tavernHelperAppReady() {
        trace.push('appReady:th');
    });
    emitter.makeFirst('app_ready', function openWelcomeScreen() {
        trace.push('appReady:welcome');
    });
    emitter.on('chat_id_changed', function thChatSettingsReset() {
        trace.push('chatChanged:th');
    });
    emitter.on('chat_id_changed', function onWordCountChanged() {
        trace.push('chatChanged:wordCount');
    });
    emitter.makeFirst('chat_id_changed', function openWelcomeScreen() {
        trace.push('chatChanged:welcome');
    });

    const prevFlag = /** @type {any} */ (globalThis).__ST_V8_DISABLE_EVENT_LANES__;
    /** @type {any} */ (globalThis).__ST_V8_DISABLE_EVENT_LANES__ = true;
    try {
        const appRes = await emitter.emit('app_ready', 'opt-out');
        const chatRes = await emitter.emit('chat_id_changed', undefined);
        assert.equal(appRes, 'orig:app_ready');
        assert.equal(chatRes, 'orig:chat_id_changed');
    } finally {
        if (prevFlag === undefined) {
            delete /** @type {any} */ (globalThis).__ST_V8_DISABLE_EVENT_LANES__;
        } else {
            /** @type {any} */ (globalThis).__ST_V8_DISABLE_EVENT_LANES__ = prevFlag;
        }
    }

    assert.equal(emitter.origEmitCalls.length, 2);
    assert.deepEqual(trace, [
        'appReady:welcome',
        'appReady:th',
        'chatChanged:welcome',
        'chatChanged:th',
        'chatChanged:wordCount',
    ]);
});

test('V14.3.1-RC6: custom eventTypes and unrelated events route accurately without disturbing relative order', async () => {
    const emitter = createMockEventSource(['custom_ready']);
    installEventLaneScheduler(emitter, { APP_READY: 'custom_ready', CHAT_CHANGED: 'custom_chat' });

    /** @type {string[]} */
    const trace = [];
    emitter.on('custom_ready', () => { trace.push('coreA'); });
    emitter.on('custom_ready', () => { trace.push('coreB'); });
    emitter.makeFirst('custom_ready', () => {
        trace.push('welcomeArrow');
        return welcomeFixtures.openWelcomeScreen();
    });
    emitter.on('other_event', (val) => { trace.push(`other:${val}`); });

    await emitter.emit('custom_ready');
    const otherRes = await emitter.emit('other_event', 99);

    assert.equal(otherRes, 'orig:other_event');
    assert.equal(emitter.origEmitCalls.length, 1);
    assert.deepEqual(emitter.origEmitCalls[0], { event: 'other_event', args: [99] });
    assert.deepEqual(trace, ['coreA', 'coreB', 'welcomeArrow', 'other:99']);
});
