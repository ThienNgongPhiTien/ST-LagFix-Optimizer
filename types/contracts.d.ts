interface ParsedStConfig {
    exists: boolean;
    port: number;
    dataRoot: string;
    memoryCacheCapacity: string;
    lazyLoadCharacters: boolean;
    useDiskCache: boolean;
    numberOfBackups: number;
    maxTotalBackups: number;
    thumbnailQuality: number;
    listen: boolean;
    enableUserAccounts: boolean;
    enableKeepAlive?: boolean | null;
    privateAddressWhitelistMode: string | null;
    trustedProxies: string[];
    maxUploadFileSizeMb: number | null;
}

interface WorkspacePaths {
    stPath: string;
    configPath: string;
    config: ParsedStConfig;
    dataRootAbs: string;
    userHandles: string[];
    userHandle: string;
    userDir: string;
    settingsPath: string;
    chatsDir: string;
    charsDir: string;
    worldsDir: string;
    presetsDir: string;
    backupsDir: string;
    cacheDir: string;
}

interface ScanFactBundle {
    sysInfo: Record<string, any>;
    isAndroid: boolean;
    isMac: boolean;
    platform: string;
    config: ParsedStConfig | Record<string, any>;
    settingsStats: Record<string, any>;
    presetsStats: Record<string, any>;
    worldsStats: Record<string, any>;
    cardStats: Record<string, any>;
    duplicateExtensions: Array<Record<string, any>>;
    charCacheStats: Record<string, any>;
    backupsStats: Record<string, any>;
    recommendations: Record<string, any>;
    core: Record<string, any>;
    gitConflicts?: { count: number; files?: Array<{ relPath: string; markers?: boolean; unmerged?: boolean }> } | null;
    stVersion?: string;
    xray?: Record<string, any> | null;
    hasStartBunPrimary?: boolean;
    toolVersion?: string;
}

interface ScanChecklistItem {
    id: string;
    category: 'data' | 'config' | 'core' | 'optional';
    severity: 'critical' | 'high' | 'medium' | 'low' | 'info';
    status: 'needs_patch' | 'already_applied' | 'not_applicable' | 'incompatible' | 'info';
    defaultSelected?: boolean;
    title: string;
    impact?: string;
    description?: string;
    details?: string[];
}

interface ScanSummary {
    checks: ScanChecklistItem[];
    healthScore: number;
}

interface PatchUnitResult {
    status: 'already_applied' | 'needs_patch' | 'incompatible';
    details: string[];
}

interface PatchUnitSpec {
    id: string;
    statusKey: string;
    detailsKey: string;
    evaluate(ctx: {
        read(rel: string): string | null;
        sidecarUpToDate?: (tpl: string, dest: string) => boolean;
        [key: string]: any;
    }): PatchUnitResult;
}

interface PatchResult {
    id: string;
    status: 'applied' | 'skipped' | 'already_applied' | 'incompatible' | 'failed';
    message: string;
}

interface CoreHookSpec {
    patchId: string;
    rel: string;
    needle?: string;
    predicate?: (src: string | null) => boolean;
}

type CoreFileOwnershipPlan = Map<string, string[]>;

interface BackupEntry {
    action?: 'modified' | 'created' | 'moved' | string;
    relPath: string;
    backupRelPath?: string | null;
    isDir?: boolean;
    size?: number;
    mtimeMs?: number;
    targetAbs?: string;
}

interface BackupManifest {
    id: string;
    createdAt: string;
    stPath?: string;
    userHandle: string;
    selectedIds?: string[];
    permanent?: boolean;
    unlimited?: boolean;
    kind?: string;
    restoringFromBackupId?: string | null;
    source?: string;
    dataRootAbs?: string;
    fingerprint?: string;
    totalBytes?: number;
    totalMB?: number;
    capMB?: number;
    fileCount?: number;
    skippedOversizedCount?: number;
    entries: BackupEntry[];
}

interface ServerRamPolicy {
    isAndroid: boolean;
    ratios: {
        chats: number;
        worldinfo: number;
        thumbnails: number;
        presets: number;
        tokenizers: number;
    };
    minCaps: {
        chatsMB: number;
        worldinfoBooks: number;
        thumbnailsMB: number;
        presetsMB: number;
        tokenizersMax: number;
    };
    maxCaps: {
        chatsMB: number;
        worldinfoBooks: number;
        thumbnailsMB: number;
        presetsMB: number;
        tokenizersMax: number;
    };
    autoMaxCaps: {
        chatsMB: number;
        worldinfoBooks: number;
        thumbnailsMB: number;
        presetsMB: number;
        tokenizersMax: number;
    };
    steps: {
        chatsMB: number;
        worldinfoBooks: number;
        thumbnailsMB: number;
        presetsMB: number;
        tokenizersMax: number;
    };
    chatsBudgetRatio: number;
    chatsBudgetMinMB: number;
    customHeadroomDivisor: number;
}

interface NodeRuntimeInfo {
    version: string;
    major: number;
    minor?: number;
    patch?: number;
    isNode26Plus?: boolean;
    hasNode26JsonParseFix?: boolean;
    policyCode?: 'ok' | 'NODE_TOO_OLD' | 'NODE_SECURITY_HINT';
    policyMessage?: string;
    hasNativeCrc32?: boolean;
    hasNativeZstd?: boolean;
}

interface SystemInfoSnapshot {
    platform: string;
    arch?: string;
    isAndroid: boolean;
    isMac?: boolean;
    isWindows?: boolean;
    cpuModel?: string;
    cpuCores?: number;
    totalRamGB?: number;
    freeRamGB?: number;
    nodeVersion?: string;
    hasNativeCrc32?: boolean;
    node?: NodeRuntimeInfo;
    storage?: Array<Record<string, any>>;
    android?: {
        isTermux: boolean;
        model: string;
        soc: string;
        androidVersion: string;
    } | null;
    [key: string]: any;
}

interface SaveSafetyAuditResult {
    ok: boolean;
    status: 'pass' | 'warn' | 'fail';
    score: number;
    passedCount: number;
    totalCount: number;
    durationMs: number;
    error?: string;
    checks: Array<{
        id: string;
        title: string;
        status: 'pass' | 'warn' | 'fail';
        detail: string;
    }>;
}

interface DashboardState {
    system: SystemInfoSnapshot | null;
    scan: (ScanSummary & Record<string, any>) | null;
    backups: Array<Record<string, any>>;
    permanentBackups: Array<Record<string, any>>;
    browserAudit: Record<string, any> | null;
    browserProbe: Record<string, any> | null;
    toolVersion: string;
    isBusy: boolean;
}

interface TelemetrySnapshot {
    timestamp: number;
    surface: 'chat' | 'home' | '';
    toolVersion: string;
    stVersion: string;
    bootMs: number | null;
    appReadyMs: number | null;
    avgFps: number | null;
    p95FrameMs: number | null;
    maxLongTaskMs: number | null;
    domNodes: number | null;
    jsHeapMB: number | null;
    avgSaveMs: number | null;
    cdnHits: number | null;
    cdnDedups: number | null;
    abortedSwitches: number | null;
    blockedDupSaves: number | null;
}

interface PluginRouteSpec {
    method: 'GET' | 'POST';
    path: string;
    handler: (req: any, res: any, urlObj?: URL) => any;
}
