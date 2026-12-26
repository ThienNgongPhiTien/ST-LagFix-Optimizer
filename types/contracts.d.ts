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
    whitelistMode: boolean;
    whitelist: string[];
    basicAuthMode: boolean;
    basicAuthUsername: string;
    basicAuthIsDefault: boolean;
    sslEnabled: boolean;
    protocolIpv4: boolean;
    protocolIpv6: boolean;
    hostWhitelistEnabled: boolean;
    enableForwardedWhitelist: boolean;
}

type StConfigYamlInfo = ParsedStConfig;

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

interface RawNetworkInterfaceEntry {
    address?: string;
    netmask?: string;
    family?: 'IPv4' | 'IPv6' | 4 | 6 | string | number;
    mac?: string;
    internal?: boolean;
    cidr?: string | null;
}

type RawNetworkInterfaceMap = Record<string, RawNetworkInterfaceEntry[] | undefined>;

interface LanInterfaceInfo {
    name: string;
    address: string;
    netmask: string;
    cidr: string;
    subnetCidr: string;
    isVirtual: boolean;
    tag: string;
    score: number;
}

type LanDetectionSource = 'os' | 'termux-fallback' | 'none';

interface LanInterfacesResult {
    primary: LanInterfaceInfo | null;
    interfaces: LanInterfaceInfo[];
    detectionSource?: LanDetectionSource;
    error?: string;
}

type ManualLanIpv4Result =
    | { ok: true; address: string; subnetCidr: string }
    | { ok: false; error: string };

interface WindowsFirewallPublicInterface {
    name: string;
    interfaceAlias: string;
}

interface WindowsFirewallStatus {
    supported: boolean;
    networkCategory: 'private' | 'public' | 'domain' | 'unknown';
    networkName: string;
    hasPortRule: boolean;
    hasManagedRule: boolean;
    ruleName: string;
    manualAddCmd: string;
    manualRemoveCmd: string;
    platformHint?: string;
    publicInterfaces?: WindowsFirewallPublicInterface[];
}

interface WindowsFirewallCommandResult {
    ok: boolean;
    ruleName: string;
    psCommand: string;
    error?: string;
}

interface WindowsFirewallApplyResult {
    ok: boolean;
    action: string;
    ruleName: string;
    cancelled?: boolean;
    error?: string;
    manualCommand: string;
}

interface LanConfigUpdateOptions {
    listen?: boolean;
    whitelistMode?: boolean;
    addWhitelistEntries?: string[];
    removeWhitelistEntries?: string[];
    basicAuthMode?: boolean;
    basicAuthUsername?: string;
    basicAuthPassword?: string;
    enableUserAccounts?: boolean;
}

interface LanConfigUpdateResult {
    ok: boolean;
    content: string;
    changed: boolean;
    error?: string;
}

interface LanUrlEntry {
    name: string;
    address: string;
    url: string;
    subnetCidr: string;
    isVirtual: boolean;
    isPrimary: boolean;
    tag: string;
}

interface LanWarningItem {
    code: string;
    severity: 'high' | 'medium' | 'info';
    title: string;
    message: string;
}

interface LanSetupStatus {
    ok: boolean;
    error?: string;
    isAndroid?: boolean;
    stPath?: string;
    configPath?: string;
    configExists?: boolean;
    config?: ParsedStConfig & { hasLanWhitelist?: boolean };
    port?: number;
    scheme?: 'http' | 'https';
    stRunning?: boolean;
    interfaces?: LanInterfaceInfo[];
    primaryInterface?: LanInterfaceInfo | null;
    detectionSource?: LanDetectionSource;
    interfacesError?: string;
    firewall?: WindowsFirewallStatus;
    hasLegacyWhitelistTxt?: boolean;
    privateAddressWarning?: boolean;
    primaryUrl?: string | null;
    urls?: LanUrlEntry[];
    warnings?: LanWarningItem[];
    ready?: boolean;
}

interface LanApplyResult {
    ok: boolean;
    code?: string;
    changed: boolean;
    backupId: string | null;
    needsStRestart: boolean;
    status?: LanSetupStatus;
    error?: string;
}
