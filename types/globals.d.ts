interface StLagFixGlobals {
    __ST_STREAM_ACTIVE__?: boolean;
    __ST_STREAM_EXTERNAL_DOM_COMPAT__?: boolean;
    __ST_IS_SCROLLING__?: boolean;
    __ST_HEAVY_SCROLL_BUSY__?: boolean;
    __ST_WAIT_SCROLL_IDLE__?: (maxWaitMs?: number) => Promise<void>;
    __ST_STREAM_SETTLED_HOOKS__?: Set<() => void>;
    __ST_SHIELD_HEAVY_PRE__?: (rootEl?: Element | Document | null) => any;
    __ST_CHAT_DOM_OWNER__?: string;
    __ST_HAS_ACTIVE_TH_GEN__?: () => boolean;

    __ST_WI_REGEX_CACHE__?: {
        setLimit?: (limit: number) => void;
        [key: string]: any;
    };
    __ST_WI_LRU_STATS__?: () => Record<string, any>;
    __ST_WI_VIRTUAL__?: {
        getStats?: () => Record<string, any>;
        [key: string]: any;
    };
    __ST_REGEX_VERBOSE_LOG__?: boolean;
    __ST_V9_TRIM_PROMPT_MEMO__?: () => void;
    __ST_V9_IFRAME_SCHED_STATS__?: Record<string, any>;
    __ST_PRE_DEFER_TH_IFRAME__?: (el: any, text: string, meta?: any) => boolean;
    __ST_V9_CANCEL_TH_IFRAME__?: (el: any) => void;
    __ST_V9_WRITE_TH_IFRAME_NOW__?: (el: any, html: string) => void;
    __ST_V9_DISABLE_MOBILE_TH_SCRIPT_GATE__?: boolean;
    __ST_V9_MOBILE_TH_GATE__?: Record<string, any>;
    __ST_V9_FLUSH_TH_IFRAMES__?: () => Record<string, any>;

    __ST_SERVER_RAM_BUS__?: {
        caches: Record<string, any>;
        [key: string]: any;
    };
    __ST_SERVER_RAM_CFG__?: Record<string, any> | null;
    __ST_INVALIDATE_SETTINGS_RESP_CACHE__?: () => void;
    __ST_INVALIDATE_WI_PLUGIN_CACHE__?: (filePath?: string) => void;
    __ST_INVALIDATE_CHAR_CHAT_STATS__?: (dir?: string) => void;
    __ST_SETTINGS_FILE_QUEUES__?: Map<string, Promise<any>>;
    __ST_SETTINGS_RESP_EPOCH__?: number;
    __ST_SQLITE_STATS__?: Record<string, any> | null;
    __ST_ENABLE_USER_ACCOUNTS__?: boolean;
    __ST_V8_DISABLE_SETTINGS_PATCH__?: boolean;
    __ST_V8_TRIM_SETTINGS_CACHE__?: () => void;
    __ST_V8_DISABLE_TOKEN_BATCH__?: boolean;
    __ST_TAB_RAM_GUARD__?: {
        installed?: boolean;
        [key: string]: any;
    };

    __ST_V12_DISABLE_COMPUTE_WORKER__?: boolean;
    __ST_V12_COMPUTE_WORKER__?: Record<string, any> | null;
    __ST_V12_DISABLE_WASM_CORE__?: boolean;
    __ST_V12_WASM_BRIDGE__?: {
        setEnabled?: (enabled: boolean) => void;
        [key: string]: any;
    };
    __ST_V12_DISABLE_TOKEN_WORKER__?: boolean;
    __ST_V12_TOKEN_WORKER_STATS__?: () => Record<string, any>;
    __ST_V12_DISABLE_REGEX_SIDECAR__?: boolean;

    __ST_V9_COMPAT_MODE__?: boolean;
    __ST_V9_CHAT_SWITCHING__?: boolean;
    __ST_LAG_PROFILER__?: {
        setEnabled?: (enabled: boolean) => void;
        setPreSendTracerEnabled?: (enabled: boolean) => void;
        [key: string]: any;
    };
    __ST_V9_TELEMETRY__?: Record<string, any>;
    __ST_CONSOLE_LOG_GUARD__?: {
        installed?: boolean;
        [key: string]: any;
    };
    __ST_MVU_STOP_GUARD_V906__?: {
        tryAttach?: () => void;
        [key: string]: any;
    };
    __ST_V10_PLUGIN_AVAIL__?: boolean | null;
    __ST_V10_PLUGIN_CLIENT__?: Record<string, any>;
    __ST_V8_DETACH_MEDIA_OBSERVER__?: () => void;
    __ST_V8_DISABLE_DELTA_SAVE__?: boolean;
    __ST_V8_DISABLE_MEDIA_LRU__?: boolean;
    __ST_V8_ENABLE_DELTA_SAVE__?: boolean;
    __ST_V8_SWEEP_MEDIA_BLOBS__?: (rootEl?: Element | Document | null, opts?: Record<string, any>) => any;
    __ST_V8_TRIM_MEDIA_LRU__?: () => number | void;
    __ST_V9_PRESET_MIRROR__?: Record<string, any>;
    __ST_MULTITAB_SYNC__?: Record<string, any>;
    __ST_SB_LOADED_VERSION__?: string;
    __ST_OBSERVER_COALESCER_V14__?: {
        installed?: boolean;
        flushNow?: () => void;
        getStats?: () => Record<string, any>;
        destroy?: () => void;
        [key: string]: any;
    };
    __ST_TAB_RESET_FORENSICS__?: {
        installed?: boolean;
        getReport?: () => Record<string, any>;
        [key: string]: any;
    };
    __ST_PIPELINE_PROFILER__?: Record<string, any>;
    __ST_IOS_THIN_CLIENT__?: boolean;
    __ST_IOS_THIN_TIER__?: 'off' | 'standard' | 'ultra';
    __ST_LOCAL_CHAT_TRUNCATION__?: number;
    __ST_IOS_EMERGENCY_TRIM__?: () => void;
    __ST_IOS_THIN_CONTROLLER__?: Record<string, any> | null;
    __ST_V8_EXT_LOADER_FILTER_ACTIVE__?: boolean;
    __ST_LOCAL_EXT_SKIPPED__?: Array<{ name: string; displayName: string; reason: string; hasInterceptor: boolean }>;
    __ST_LOCAL_EXT_AUTO_SLIM__?: boolean;
    __ST_LOCAL_EXT_STAGGERED__?: number;
    __ST_V8_DISABLE_MOBILE_EXT_STAGGER__?: boolean;
}

interface Window extends StLagFixGlobals {
    SillyTavern?: any;
    $?: any;
    jQuery?: any;
    toastr?: any;
    Vibrant?: any;
    showChatuSettingsPanel?: (...args: any[]) => any;
}

interface Navigator {
    readonly deviceMemory?: number;
}

interface Performance {
    readonly memory?: {
        jsHeapSizeLimit?: number;
        totalJSHeapSize?: number;
        usedJSHeapSize?: number;
    };
}

declare var __ST_STREAM_ACTIVE__: boolean | undefined;
declare var __ST_STREAM_EXTERNAL_DOM_COMPAT__: boolean | undefined;
declare var __ST_IS_SCROLLING__: boolean | undefined;
declare var __ST_HEAVY_SCROLL_BUSY__: boolean | undefined;
declare var __ST_WAIT_SCROLL_IDLE__: ((maxWaitMs?: number) => Promise<void>) | undefined;
declare var __ST_STREAM_SETTLED_HOOKS__: Set<() => void> | undefined;
declare var __ST_SHIELD_HEAVY_PRE__: ((rootEl?: Element | Document | null) => any) | undefined;
declare var __ST_CHAT_DOM_OWNER__: string | undefined;
declare var __ST_HAS_ACTIVE_TH_GEN__: (() => boolean) | undefined;

declare var __ST_WI_REGEX_CACHE__: ({ setLimit?: (limit: number) => void; [key: string]: any }) | undefined;
declare var __ST_WI_LRU_STATS__: (() => Record<string, any>) | undefined;
declare var __ST_WI_VIRTUAL__: ({ getStats?: () => Record<string, any>; [key: string]: any }) | undefined;
declare var __ST_REGEX_VERBOSE_LOG__: boolean | undefined;
declare var __ST_V9_TRIM_PROMPT_MEMO__: (() => void) | undefined;
declare var __ST_V9_IFRAME_SCHED_STATS__: Record<string, any> | undefined;
declare var __ST_PRE_DEFER_TH_IFRAME__: ((el: any, text: string, meta?: any) => boolean) | undefined;
declare var __ST_V9_CANCEL_TH_IFRAME__: ((el: any) => void) | undefined;
declare var __ST_V9_WRITE_TH_IFRAME_NOW__: ((el: any, html: string) => void) | undefined;
declare var __ST_V9_DISABLE_MOBILE_TH_SCRIPT_GATE__: boolean | undefined;
declare var __ST_V9_MOBILE_TH_GATE__: Record<string, any> | undefined;
declare var __ST_V9_FLUSH_TH_IFRAMES__: (() => Record<string, any>) | undefined;

declare var __ST_SERVER_RAM_BUS__: ({ caches: Record<string, any>; [key: string]: any }) | undefined;
declare var __ST_SERVER_RAM_CFG__: Record<string, any> | null | undefined;
declare var __ST_INVALIDATE_SETTINGS_RESP_CACHE__: (() => void) | undefined;
declare var __ST_INVALIDATE_WI_PLUGIN_CACHE__: ((filePath?: string) => void) | undefined;
declare var __ST_INVALIDATE_CHAR_CHAT_STATS__: ((dir?: string) => void) | undefined;
declare var __ST_SETTINGS_FILE_QUEUES__: Map<string, Promise<any>> | undefined;
declare var __ST_SETTINGS_RESP_EPOCH__: number | undefined;
declare var __ST_SQLITE_STATS__: Record<string, any> | null | undefined;
declare var __ST_ENABLE_USER_ACCOUNTS__: boolean | undefined;
declare var __ST_V8_DISABLE_SETTINGS_PATCH__: boolean | undefined;
declare var __ST_V8_TRIM_SETTINGS_CACHE__: (() => void) | undefined;
declare var __ST_V8_DISABLE_TOKEN_BATCH__: boolean | undefined;
declare var __ST_TAB_RAM_GUARD__: ({ installed?: boolean; [key: string]: any }) | undefined;

declare var __ST_V12_DISABLE_COMPUTE_WORKER__: boolean | undefined;
declare var __ST_V12_COMPUTE_WORKER__: Record<string, any> | null | undefined;
declare var __ST_V12_DISABLE_WASM_CORE__: boolean | undefined;
declare var __ST_V12_WASM_BRIDGE__: ({ setEnabled?: (enabled: boolean) => void; [key: string]: any }) | undefined;
declare var __ST_V12_DISABLE_TOKEN_WORKER__: boolean | undefined;
declare var __ST_V12_TOKEN_WORKER_STATS__: (() => Record<string, any>) | undefined;
declare var __ST_V12_DISABLE_REGEX_SIDECAR__: boolean | undefined;

declare var __ST_V9_COMPAT_MODE__: boolean | undefined;
declare var __ST_V9_CHAT_SWITCHING__: boolean | undefined;
declare var __ST_LAG_PROFILER__: ({ setEnabled?: (enabled: boolean) => void; setPreSendTracerEnabled?: (enabled: boolean) => void; [key: string]: any }) | undefined;
declare var __ST_V9_TELEMETRY__: Record<string, any> | undefined;
declare var __ST_CONSOLE_LOG_GUARD__: ({ installed?: boolean; [key: string]: any }) | undefined;
declare var __ST_MVU_STOP_GUARD_V906__: ({ tryAttach?: () => void; [key: string]: any }) | undefined;
declare var __ST_V10_PLUGIN_AVAIL__: boolean | null | undefined;
declare var __ST_V10_PLUGIN_CLIENT__: Record<string, any> | undefined;
declare var __ST_V8_DETACH_MEDIA_OBSERVER__: (() => void) | undefined;
declare var __ST_V8_DISABLE_DELTA_SAVE__: boolean | undefined;
declare var __ST_V8_DISABLE_MEDIA_LRU__: boolean | undefined;
declare var __ST_V8_ENABLE_DELTA_SAVE__: boolean | undefined;
declare var __ST_V8_SWEEP_MEDIA_BLOBS__: ((rootEl?: Element | Document | null, opts?: Record<string, any>) => any) | undefined;
declare var __ST_V8_TRIM_MEDIA_LRU__: (() => number | void) | undefined;
declare var __ST_V9_PRESET_MIRROR__: Record<string, any> | undefined;
declare var __ST_MULTITAB_SYNC__: Record<string, any> | undefined;
declare var __ST_SB_LOADED_VERSION__: string | undefined;
declare var __ST_OBSERVER_COALESCER_V14__: ({ installed?: boolean; flushNow?: () => void; getStats?: () => Record<string, any>; destroy?: () => void; [key: string]: any }) | undefined;
declare var __ST_TAB_RESET_FORENSICS__: ({ installed?: boolean; getReport?: () => Record<string, any>; [key: string]: any }) | undefined;
declare var __ST_PIPELINE_PROFILER__: Record<string, any> | undefined;
declare var __ST_IOS_THIN_CLIENT__: boolean | undefined;
declare var __ST_IOS_THIN_TIER__: 'off' | 'standard' | 'ultra' | undefined;
declare var __ST_LOCAL_CHAT_TRUNCATION__: number | undefined;
declare var __ST_IOS_EMERGENCY_TRIM__: (() => void) | undefined;
declare var __ST_IOS_THIN_CONTROLLER__: Record<string, any> | null | undefined;
declare var __ST_V8_EXT_LOADER_FILTER_ACTIVE__: boolean | undefined;
declare var __ST_LOCAL_EXT_SKIPPED__: Array<{ name: string; displayName: string; reason: string; hasInterceptor: boolean }> | undefined;
declare var __ST_LOCAL_EXT_AUTO_SLIM__: boolean | undefined;
declare var __ST_LOCAL_EXT_STAGGERED__: number | undefined;
declare var __ST_V8_DISABLE_MOBILE_EXT_STAGGER__: boolean | undefined;

declare var SillyTavern: any;
declare var $: any;
declare var jQuery: any;
declare var toastr: any;

declare var DATA_ROOT: string | undefined;
declare var tokenizers: { Tokenizer?: any; [key: string]: any } | undefined;

interface ExtendableEvent extends Event {
    waitUntil(f: Promise<any>): void;
}

interface ExtendableMessageEvent extends MessageEvent {
    waitUntil(f: Promise<any>): void;
}

interface FetchEvent extends ExtendableEvent {
    readonly request: Request;
    respondWith(r: Response | PromiseLike<Response>): void;
}

interface Clients {
    claim(): Promise<void>;
    matchAll(options?: Record<string, any>): Promise<readonly any[]>;
}

declare var clients: Clients;
declare function skipWaiting(): Promise<void>;
declare function importScripts(...urls: string[]): void;
