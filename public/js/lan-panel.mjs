/*! ST-LagFix Optimizer | Copyright Thiên Ngỗng Phi Tiên | PolyForm Strict License 1.0.0 (https://polyformproject.org/licenses/strict/1.0.0) */
// @ts-check
import { api } from './api-client.mjs';
import { renderQrSvg } from './qr-svg.mjs';

/**
 * @typedef {import('./main.mjs').UiContext & {
 *   api?: typeof api,
 * }} LanPanelContext
 */

/**
 * @typedef {{
 *   tone: 'green' | 'amber' | 'red' | 'blue' | 'gray',
 *   text: string,
 * }} LanStatusPill
 */

/**
 * @typedef {{
 *   value: string,
 *   label: string,
 *   name: string,
 *   address: string,
 *   subnetCidr: string,
 *   url: string,
 *   isVirtual: boolean,
 *   isPrimary: boolean,
 *   tag: string,
 * }} LanAdapterOption
 */

/**
 * @typedef {{
 *   code: string,
 *   severity: 'high' | 'medium' | 'info',
 *   alertClass: 'alert-red' | 'alert-amber' | 'alert-blue',
 *   title: string,
 *   message: string,
 * }} LanWarningView
 */

/**
 * @typedef {{
 *   raw: string,
 *   valid: boolean,
 *   address: string,
 *   subnetCidr: string,
 *   error: string,
 *   showInput: boolean,
 * }} LanManualIpView
 */

/**
 * @typedef {{
 *   ok: boolean,
 *   port: number,
 *   scheme: 'http' | 'https',
 *   listen: boolean,
 *   whitelistMode: boolean,
 *   basicAuthMode: boolean,
 *   basicAuthIsDefault: boolean,
 *   stRunning: boolean | null,
 *   config: {
 *     hasLanWhitelist: boolean,
 *     listen: boolean,
 *     whitelistMode: boolean,
 *     basicAuthMode: boolean,
 *     basicAuthIsDefault: boolean,
 *     port: number,
 *     sslEnabled: boolean,
 *   },
 *   statusPills: LanStatusPill[],
 *   adapterOptions: LanAdapterOption[],
 *   activeAdapter: LanAdapterOption | null,
 *   activeSubnetCidr: string,
 *   activeUrl: string,
 *   usingManualIp: boolean,
 *   manualIp: LanManualIpView,
 *   canEnableLan: boolean,
 *   enableDisabledReason: string,
 *   qrSvg: string | null,
 *   qrError: string | null,
 *   warnings: LanWarningView[],
 *   firewall: {
 *     supported: boolean,
 *     isAndroid: boolean,
 *     networkCategory: 'private' | 'public' | 'domain' | 'unknown',
 *     networkName: string,
 *     hasRule: boolean,
 *     hasManagedRule: boolean,
 *     hasPortRule: boolean,
 *     statusText: string,
 *     manualAddCmd: string,
 *     manualRemoveCmd: string,
 *     platformHint: string,
 *     publicInterfaces: Array<{ name: string, interfaceAlias: string }>,
 *   },
 * }} LanPanelViewModel
 */

/**
 * @typedef {{
 *   initialized: boolean,
 *   lastStatus: LanSetupStatus | null,
 *   lastStPath: string,
 *   selectedAddress: string,
 *   manualIp: string,
 *   manualIpExpanded: boolean,
 *   activeUrl: string,
 * }} LanPanelState
 */

/** @type {WeakMap<object, LanPanelState>} */
const panelStates = new WeakMap();

/**
 * @param {LanPanelContext} ctx
 * @returns {LanPanelState}
 */
function getPanelState(ctx) {
    let st = panelStates.get(ctx);
    if (!st) {
        st = {
            initialized: false,
            lastStatus: null,
            lastStPath: '',
            selectedAddress: '',
            manualIp: '',
            manualIpExpanded: false,
            activeUrl: '',
        };
        panelStates.set(ctx, st);
    }
    return st;
}

/**
 * @param {string} str
 * @returns {boolean}
 */
function hasControlOrWhitespace(str) {
    for (let i = 0; i < str.length; i++) {
        const code = str.charCodeAt(i);
        if (code <= 0x20 || code === 0x7f) return true;
    }
    return /\s/.test(str);
}

/**
 * Validates a manual LAN IPv4 address client-side and computes its /24 subnet CIDR.
 * @param {unknown} rawIp
 * @returns {ManualLanIpv4Result}
 */
export function validateManualLanIpv4(rawIp) {
    if (typeof rawIp !== 'string') {
        return { ok: false, error: 'Địa chỉ IPv4 phải là chuỗi hợp lệ (ví dụ: 192.168.1.44).' };
    }
    if (hasControlOrWhitespace(rawIp)) {
        return { ok: false, error: 'Địa chỉ IPv4 không được chứa khoảng trắng, xuống dòng hoặc ký tự điều khiển.' };
    }
    if (!rawIp || rawIp.includes('*') || rawIp.includes('/')) {
        return { ok: false, error: 'Chỉ nhập 1 địa chỉ IPv4 cụ thể (ví dụ: 192.168.1.44), không nhập * hay CIDR.' };
    }
    const parts = rawIp.split('.');
    if (parts.length !== 4 || parts.some((p) => !/^(?:0|[1-9]\d{0,2})$/.test(p))) {
        return { ok: false, error: 'Địa chỉ IPv4 không đúng định dạng a.b.c.d (ví dụ: 192.168.1.44).' };
    }
    const octets = parts.map(Number);
    if (octets.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
        return { ok: false, error: 'Mỗi phần của địa chỉ IPv4 phải nằm trong khoảng 0–255.' };
    }
    const [a, b, c, d] = octets;
    if (a === 0 || a === 127 || (a === 169 && b === 254) || a >= 224) {
        return { ok: false, error: 'Địa chỉ IPv4 thuộc dải hệ thống, loopback hoặc link-local nên không dùng được cho LAN.' };
    }
    return {
        ok: true,
        address: `${a}.${b}.${c}.${d}`,
        subnetCidr: `${a}.${b}.${c}.0/24`,
    };
}

/**
 * @param {string} raw
 * @returns {boolean}
 */
function isLoopbackWhitelistEntry(raw) {
    const s = String(raw || '').trim().toLowerCase();
    if (!s) return true;
    if (
        s === '::1'
        || s === '127.0.0.1'
        || s === '::ffff:127.0.0.1'
        || s === 'localhost'
        || s === '127.0.0.0/8'
        || s === '127.0.0.1/32'
        || s === '::1/128'
    ) {
        return true;
    }
    const base = s.split('/')[0];
    const parts = base.split('.');
    if (parts.length === 4 && parts.every((p) => /^\d{1,3}$/.test(p)) && Number(parts[0]) === 127) {
        return true;
    }
    return false;
}

/**
 * @param {LanPanelContext} ctx
 * @returns {typeof api}
 */
function getApiFn(ctx) {
    return typeof ctx?.api === 'function' ? ctx.api : api;
}

/**
 * @param {unknown} port
 * @returns {number | null}
 */
function parseValidPort(port) {
    const n = typeof port === 'number' ? port : Number(port);
    if (Number.isInteger(n) && n >= 1024 && n <= 65535) return n;
    return null;
}

/**
 * @param {LanPanelContext} ctx
 * @returns {string}
 */
function getActiveStPath(ctx) {
    const scanPath = typeof ctx?.state?.scan?.stPath === 'string' ? ctx.state.scan.stPath.trim() : '';
    if (scanPath) return scanPath;
    const input = /** @type {HTMLInputElement | null} */ (ctx.$('stPathInput'));
    return typeof input?.value === 'string' ? input.value.trim() : '';
}

/**
 * @param {LanPanelContext} ctx
 * @returns {string}
 */
function getActiveUserHandle(ctx) {
    const handle = typeof ctx?.state?.scan?.userHandle === 'string' ? ctx.state.scan.userHandle.trim() : '';
    return handle;
}

/**
 * @param {LanInterfaceInfo} iface
 * @returns {string}
 */
function formatAdapterLabel(iface) {
    const name = String(iface.name || 'Adapter');
    const address = String(iface.address || '');
    const subnet = String(iface.subnetCidr || '');
    const tag = String(iface.tag || '').trim();
    if (iface.isVirtual) {
        const extraTag = tag && !/^vpn\s*\/\s*ảo$/i.test(tag) ? ` • ${tag}` : '';
        return `${name} — ${address} [Ảo / VPN${extraTag}]`;
    }
    const subnetPart = subnet ? ` (${subnet})` : '';
    const tagPart = tag ? ` [${tag}]` : '';
    return `${name} — ${address}${subnetPart}${tagPart}`;
}

/**
 * @param {string} severity
 * @returns {'alert-red' | 'alert-amber' | 'alert-blue'}
 */
function severityToAlertClass(severity) {
    if (severity === 'high') return 'alert-red';
    if (severity === 'medium') return 'alert-amber';
    return 'alert-blue';
}

/**
 * @param {string} url
 * @returns {{ qrSvg: string | null, qrError: string | null }}
 */
function buildQrPayload(url) {
    const trimmed = String(url || '').trim();
    if (!trimmed) {
        return {
            qrSvg: null,
            qrError: 'Chưa phát hiện địa chỉ IP mạng LAN trên máy tính.',
        };
    }
    try {
        const svg = renderQrSvg(trimmed, {
            quietZone: 4,
            ariaLabel: `Mã QR truy cập SillyTavern (${trimmed})`,
        });
        if (!svg.startsWith('<svg ') || !svg.endsWith('</svg>')) {
            return {
                qrSvg: null,
                qrError: 'Không tạo được mã QR hợp lệ. Hãy copy đường dẫn bên cạnh.',
            };
        }
        return { qrSvg: svg, qrError: null };
    } catch {
        return {
            qrSvg: null,
            qrError: 'Đường dẫn vượt quá 62 byte nên không tạo được mã QR. Hãy bấm Copy đường dẫn để mở trên điện thoại.',
        };
    }
}

/**
 * Builds a pure, XSS-free view model from a `/api/lan/status` payload and optional selected IP / manual IPv4 input.
 * @param {LanSetupStatus | null | undefined} status
 * @param {string} [selectedAddress]
 * @param {string} [manualIpRaw]
 * @param {{ isAndroid?: boolean }} [opts]
 * @returns {LanPanelViewModel}
 */
export function buildLanPanelViewModel(status, selectedAddress = '', manualIpRaw = '', opts = {}) {
    const cfg = status?.config;
    const port = parseValidPort(status?.port ?? cfg?.port) ?? 8000;
    const scheme = status?.scheme === 'https' || cfg?.sslEnabled ? 'https' : 'http';
    const listen = Boolean(cfg?.listen);
    const whitelistMode = cfg?.whitelistMode !== undefined ? Boolean(cfg.whitelistMode) : true;
    const basicAuthMode = Boolean(cfg?.basicAuthMode);
    const basicAuthIsDefault = Boolean(cfg?.basicAuthIsDefault);
    const stRunning = typeof status?.stRunning === 'boolean' ? status.stRunning : null;
    const whitelistArr = Array.isArray(cfg?.whitelist) ? cfg.whitelist : [];
    const hasLanWhitelist = typeof cfg?.hasLanWhitelist === 'boolean'
        ? cfg.hasLanWhitelist
        : whitelistArr.some((entry) => !isLoopbackWhitelistEntry(entry));

    const rawInterfaces = Array.isArray(status?.interfaces) ? status.interfaces : [];
    const rawUrls = Array.isArray(status?.urls) ? status.urls : [];
    /** @type {Map<string, LanUrlEntry>} */
    const urlByKey = new Map();
    for (const entry of rawUrls) {
        if (!entry || !entry.address) continue;
        urlByKey.set(`${entry.name || ''}::${entry.address}`, entry);
        if (!urlByKey.has(entry.address)) urlByKey.set(entry.address, entry);
    }

    const primaryAddr = status?.primaryInterface?.address
        || rawUrls.find((u) => u?.isPrimary)?.address
        || rawInterfaces.find((i) => !i.isVirtual)?.address
        || rawInterfaces[0]?.address
        || '';

    /** @type {LanAdapterOption[]} */
    const adapterOptions = rawInterfaces.map((iface) => {
        const matchedUrl = urlByKey.get(`${iface.name || ''}::${iface.address}`) || urlByKey.get(iface.address);
        const url = matchedUrl?.url || `${scheme}://${iface.address}:${port}`;
        const isPrimary = Boolean(
            (status?.primaryInterface
                && iface.address === status.primaryInterface.address
                && iface.name === status.primaryInterface.name)
            || (!status?.primaryInterface && iface.address === primaryAddr),
        );
        return {
            value: iface.address,
            label: formatAdapterLabel(iface),
            name: String(iface.name || ''),
            address: String(iface.address || ''),
            subnetCidr: String(iface.subnetCidr || ''),
            url,
            isVirtual: Boolean(iface.isVirtual),
            isPrimary,
            tag: String(iface.tag || ''),
        };
    });

    const trimmedSel = String(selectedAddress || '').trim();
    const activeAdapter = (trimmedSel ? adapterOptions.find((opt) => opt.value === trimmedSel) : null)
        || adapterOptions.find((opt) => opt.isPrimary)
        || adapterOptions[0]
        || null;

    const manualRawStr = typeof manualIpRaw === 'string' ? manualIpRaw : '';
    const manualCheck = manualRawStr.length > 0 ? validateManualLanIpv4(manualRawStr) : null;
    const validManual = manualCheck && manualCheck.ok ? manualCheck : null;
    const manualError = manualCheck && !manualCheck.ok ? manualCheck.error : '';
    const usingManualIp = Boolean(validManual);
    const activeUrl = validManual
        ? `${scheme}://${validManual.address}:${port}`
        : (activeAdapter?.url || (typeof status?.primaryUrl === 'string' ? status.primaryUrl : ''));
    const activeSubnetCidr = validManual
        ? validManual.subnetCidr
        : (activeAdapter?.subnetCidr || '');
    const canEnableLan = !manualError && (Boolean(activeSubnetCidr) || hasLanWhitelist);
    const enableDisabledReason = manualError || (canEnableLan
        ? ''
        : 'Chưa phát hiện địa chỉ IPv4 LAN và whitelist hiện chỉ có địa chỉ nội bộ (127.0.0.1 / ::1). Hãy nhập địa chỉ IPv4 LAN (ví dụ: 192.168.1.44) để thêm dải /24 trước khi bật LAN.');

    /** @type {LanManualIpView} */
    const manualIp = {
        raw: manualRawStr,
        valid: Boolean(validManual),
        address: validManual ? validManual.address : '',
        subnetCidr: validManual ? validManual.subnetCidr : '',
        error: manualError,
        showInput: adapterOptions.length === 0 || manualRawStr.length > 0,
    };

    const { qrSvg, qrError } = buildQrPayload(activeUrl);

    const fw = status?.firewall;
    const fwSupported = fw ? Boolean(fw.supported) : false;
    const networkCategory = fw?.networkCategory || 'unknown';
    const networkName = String(fw?.networkName || '').trim();
    const hasManagedRule = Boolean(fw?.hasManagedRule);
    const hasPortRule = Boolean(fw?.hasPortRule);
    const hasRule = hasManagedRule || hasPortRule;
    const manualAddCmd = String(fw?.manualAddCmd || '');
    const manualRemoveCmd = String(fw?.manualRemoveCmd || '');
    const platformHint = String(fw?.platformHint || '');
    const isAndroidHost = Boolean(status?.isAndroid || opts?.isAndroid || /android|termux/i.test(platformHint));
    const publicInterfaces = Array.isArray(fw?.publicInterfaces)
        ? fw.publicInterfaces
            .filter((p) => p && typeof p === 'object')
            .map((p) => ({
                name: String(p.name || ''),
                interfaceAlias: String(p.interfaceAlias || ''),
            }))
        : [];

    let firewallStatusText = '';
    if (!fwSupported) {
        if (platformHint) {
            firewallStatusText = (isAndroidHost && !/termux-wake-lock/i.test(platformHint))
                ? `${platformHint} Hãy chạy SillyTavern bằng bash start-fast.sh để giữ termux-wake-lock (tránh Android tự ngủ server khi tắt màn hình).`
                : platformHint;
        } else if (isAndroidHost) {
            firewallStatusText = 'Trên Android / Termux: không cần mở Windows Firewall, chỉ cần cùng mạng Wi-Fi. Hãy chạy SillyTavern bằng bash start-fast.sh để giữ termux-wake-lock (tránh Android tự ngủ server khi tắt màn hình).';
        } else {
            firewallStatusText = `Trên hệ điều hành này, hãy tự mở cổng TCP ${port} trong mạng cục bộ (LAN) nếu điện thoại không truy cập được.`;
        }
    } else {
        const catLabel = networkCategory === 'private'
            ? 'Private (Mạng gia đình)'
            : (networkCategory === 'public'
                ? 'Public (Mạng công cộng — Firewall có thể chặn)'
                : (networkCategory === 'domain' ? 'Domain' : 'Chưa xác định'));
        const netSuffix = networkName ? ` (${networkName})` : '';
        const ruleLabel = hasManagedRule
            ? `Đã mở cổng ${port} bằng rule của ST-LagFix (Private / LocalSubnet)`
            : (hasPortRule
                ? `Đã có quy tắc Firewall mở cổng ${port}`
                : `Chưa có quy tắc mở cổng ${port} trên Windows Firewall`);
        firewallStatusText = `Loại mạng Windows: ${catLabel}${netSuffix} • ${ruleLabel}.`;
    }

    /** @type {LanStatusPill[]} */
    const statusPills = [
        listen
            ? { tone: 'green', text: 'LAN: ĐANG BẬT' }
            : { tone: 'gray', text: 'LAN: ĐANG TẮT (chỉ PC)' },
        { tone: 'blue', text: `Cổng ST: ${port}` },
        whitelistMode
            ? { tone: 'green', text: 'Whitelist IP: BẬT' }
            : { tone: 'amber', text: 'Whitelist IP: TẮT' },
    ];

    if (basicAuthMode) {
        statusPills.push(
            basicAuthIsDefault
                ? { tone: 'red', text: 'Basic Auth: MẶC ĐỊNH' }
                : { tone: 'green', text: 'Basic Auth: BẬT' },
        );
    }

    if (fwSupported) {
        if (networkCategory === 'private') {
            statusPills.push({ tone: 'green', text: 'Mạng: Private' });
        } else if (networkCategory === 'public') {
            statusPills.push({ tone: 'red', text: 'Mạng: Public' });
        } else if (networkCategory === 'domain') {
            statusPills.push({ tone: 'blue', text: 'Mạng: Domain' });
        } else {
            statusPills.push({ tone: 'gray', text: 'Mạng: Chưa rõ' });
        }
        statusPills.push(
            hasRule
                ? { tone: 'green', text: `Firewall ${port}: Đã mở` }
                : { tone: 'amber', text: `Firewall ${port}: Chưa mở` },
        );
    } else {
        statusPills.push({ tone: 'gray', text: 'Firewall: Theo hệ điều hành' });
    }

    if (stRunning === true) {
        statusPills.push({ tone: 'green', text: 'SillyTavern: Đang chạy' });
    } else if (stRunning === false) {
        statusPills.push({ tone: 'gray', text: 'SillyTavern: Chưa mở' });
    }

    /** @type {Map<string, LanWarningView>} */
    const warningMap = new Map();

    if (networkCategory === 'public') {
        warningMap.set('public_wifi', {
            code: 'public_wifi',
            severity: 'high',
            alertClass: 'alert-red',
            title: 'Cảnh báo đỏ: Wi-Fi Windows đang ở chế độ Public',
            message: 'Windows Firewall có thể chặn điện thoại khi mạng là Public. Nếu đây là Wi-Fi ở nhà, hãy đổi Network Profile sang Private trong Windows Settings; nếu dùng Wi-Fi công cộng / nhiều người, hãy bật thêm mật khẩu Basic Auth (basicAuthMode).',
        });
    } else if (fwSupported && publicInterfaces.length > 0) {
        const ifaceLabels = publicInterfaces
            .map((p) => String(p.interfaceAlias || p.name || '').trim())
            .filter(Boolean);
        const ifaceListText = ifaceLabels.length > 0 ? ifaceLabels.join(', ') : 'LAN / USB Tethering';
        warningMap.set('public_secondary_nic', {
            code: 'public_secondary_nic',
            severity: 'medium',
            alertClass: 'alert-amber',
            title: `Card mạng ${ifaceListText} đang ở chế độ Public`,
            message: `Card mạng ${ifaceListText} đang đặt là Public nên quy tắc Windows Firewall chỉ mở cho Private (LocalSubnet) có thể chặn kết nối LAN hoặc USB Tethering qua card này. Hãy chuyển card mạng này sang Private trong Windows Settings nếu cần dùng.`,
        });
    }

    if (status?.hasLegacyWhitelistTxt) {
        warningMap.set('legacy_whitelist_txt', {
            code: 'legacy_whitelist_txt',
            severity: 'high',
            alertClass: 'alert-red',
            title: 'Phát hiện file whitelist.txt cũ đang ghi đè config.yaml',
            message: 'SillyTavern ưu tiên đọc file whitelist.txt cũ thay vì mục whitelist trong config.yaml. Hãy đổi tên/xóa whitelist.txt hoặc thêm dải mạng LAN vào đó để điện thoại không bị chặn lỗi 403.',
        });
    }

    if (basicAuthMode && basicAuthIsDefault) {
        warningMap.set('default_basic_auth', {
            code: 'default_basic_auth',
            severity: 'high',
            alertClass: 'alert-red',
            title: 'Basic Auth đang dùng tài khoản mặc định user / password',
            message: 'Đừng mở LAN khi Basic Auth vẫn giữ mặc định user / password hoặc để trống. Hãy đặt tên đăng nhập & mật khẩu riêng ở mục Basic Auth bên trên rồi bấm Lưu.',
        });
    }

    if (cfg?.hostWhitelistEnabled) {
        warningMap.set('host_whitelist_enabled', {
            code: 'host_whitelist_enabled',
            severity: 'medium',
            alertClass: 'alert-amber',
            title: 'hostWhitelist đang bật trong config.yaml',
            message: 'Nếu điện thoại truy cập IP LAN mà bị SillyTavern từ chối, hãy kiểm tra hostWhitelist.hosts trong config.yaml và bổ sung IP máy tính này.',
        });
    }

    if (status?.privateAddressWarning) {
        warningMap.set('private_address_whitelist_llm', {
            code: 'private_address_whitelist_llm',
            severity: 'info',
            alertClass: 'alert-blue',
            title: 'Nhắc nhẹ ST 1.20+: privateAddressWhitelist cho Ollama / LMStudio nội bộ',
            message: 'Nếu SillyTavern kết nối tới Ollama, LMStudio hoặc ComfyUI chạy trên máy khác trong LAN, hãy kiểm tra privateAddressWhitelist.allowedRanges trong config.yaml để không bị chặn kết nối nội bộ.',
        });
    }

    if (/^http:\/\//i.test(activeUrl.trim())) {
        warningMap.set('http_lan_https_first', {
            code: 'http_lan_https_first',
            severity: 'info',
            alertClass: 'alert-blue',
            title: 'Mẹo Wi-Fi LAN (HTTP / HTTPS-First)',
            message: 'Nếu trình duyệt điện thoại tự chuyển sang https:// hoặc báo không bảo mật (HTTPS-First), hãy chọn "Tiếp tục tới trang web (HTTP)" và giữ nguyên địa chỉ http://.',
        });
    }

    if (Array.isArray(status?.warnings)) {
        for (const item of status.warnings) {
            if (!item || !item.code || warningMap.has(item.code)) continue;
            const sev = item.severity === 'high' || item.severity === 'medium' ? item.severity : 'info';
            warningMap.set(item.code, {
                code: String(item.code),
                severity: sev,
                alertClass: severityToAlertClass(sev),
                title: String(item.title || 'Lưu ý mạng LAN'),
                message: String(item.message || ''),
            });
        }
    }

    return {
        ok: Boolean(status?.ok),
        port,
        scheme,
        listen,
        whitelistMode,
        basicAuthMode,
        basicAuthIsDefault,
        stRunning,
        config: {
            hasLanWhitelist,
            listen,
            whitelistMode,
            basicAuthMode,
            basicAuthIsDefault,
            port,
            sslEnabled: scheme === 'https',
        },
        statusPills,
        adapterOptions,
        activeAdapter,
        activeSubnetCidr,
        activeUrl,
        usingManualIp,
        manualIp,
        canEnableLan,
        enableDisabledReason,
        qrSvg,
        qrError,
        warnings: [...warningMap.values()],
        firewall: {
            supported: fwSupported,
            isAndroid: isAndroidHost,
            networkCategory,
            networkName,
            hasRule,
            hasManagedRule,
            hasPortRule,
            statusText: firewallStatusText,
            manualAddCmd,
            manualRemoveCmd,
            platformHint,
            publicInterfaces,
        },
    };
}

/**
 * @param {HTMLElement | null} el
 * @param {'green' | 'amber' | 'red' | 'blue'} tone
 * @param {string} message
 * @returns {void}
 */
function setInlineBanner(el, tone, message) {
    if (!el) return;
    const text = String(message || '').trim();
    if (!text) {
        el.className = 'alert hidden';
        el.textContent = '';
        return;
    }
    el.className = `alert alert-${tone}`;
    el.textContent = text;
}

/**
 * @param {HTMLElement | null} qrBox
 * @param {string | null} qrSvg
 * @param {string | null} qrError
 * @returns {void}
 */
function renderQrIntoBox(qrBox, qrSvg, qrError) {
    if (!qrBox) return;
    if (qrSvg && qrSvg.startsWith('<svg ') && qrSvg.endsWith('</svg>')) {
        qrBox.innerHTML = qrSvg;
        return;
    }
    qrBox.textContent = '';
    const doc = qrBox.ownerDocument || document;
    const fallback = doc.createElement('div');
    fallback.className = 'lan-qr-empty';
    fallback.textContent = qrError || 'Chưa có mã QR để hiển thị.';
    qrBox.appendChild(fallback);
}

/**
 * @param {string} text
 * @param {Document} doc
 * @returns {Promise<boolean>}
 */
async function copyTextSafe(text, doc) {
    if (!text) return false;
    try {
        if (typeof navigator !== 'undefined' && navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
            await navigator.clipboard.writeText(text);
            return true;
        }
    } catch {}
    try {
        if (doc && typeof doc.createElement === 'function' && doc.body) {
            const ta = doc.createElement('textarea');
            ta.value = text;
            ta.setAttribute('readonly', '');
            ta.style.position = 'fixed';
            ta.style.opacity = '0';
            doc.body.appendChild(ta);
            ta.focus?.();
            ta.select?.();
            const ok = typeof doc.execCommand === 'function' ? Boolean(doc.execCommand('copy')) : false;
            ta.remove?.();
            return ok;
        }
    } catch {}
    return false;
}

/**
 * @param {LanPanelContext} ctx
 * @param {LanWarningView[]} warnings
 * @returns {void}
 */
function renderLanWarnings(ctx, warnings) {
    const warningsEl = ctx.$('lanWarnings');
    if (!warningsEl) return;
    warningsEl.textContent = '';
    const doc = warningsEl.ownerDocument || document;
    for (const w of warnings) {
        const card = doc.createElement('div');
        card.className = `alert ${w.alertClass}`;
        const body = doc.createElement('div');
        const titleEl = doc.createElement('strong');
        titleEl.textContent = w.title;
        const descEl = doc.createElement('div');
        descEl.textContent = w.message;
        body.appendChild(titleEl);
        if (w.message) body.appendChild(descEl);
        card.appendChild(body);
        warningsEl.appendChild(card);
    }
}

/**
 * @param {LanPanelContext} ctx
 * @param {LanSetupStatus | null} status
 * @returns {{ isAndroid: boolean }}
 */
function resolveVmOpts(ctx, status) {
    return {
        isAndroid: Boolean(ctx?.state?.system?.isAndroid || status?.isAndroid),
    };
}

/**
 * Syncs manual IPv4 input row visibility, inline validation error, hint, and #btnLanEnable disabled state.
 * @param {LanPanelContext} ctx
 * @param {LanPanelViewModel} vm
 * @returns {void}
 */
function syncManualIpAndEnableUi(ctx, vm) {
    const inst = getPanelState(ctx);
    const manualWrap = ctx.$('lanManualIpWrap');
    const toggleBtn = ctx.$('btnLanManualIpToggle');
    const manualErrEl = ctx.$('lanManualIpError');
    const manualHintEl = ctx.$('lanManualIpHint');
    const btnEnable = /** @type {HTMLButtonElement | null} */ (ctx.$('btnLanEnable'));

    const showManual = vm.adapterOptions.length === 0 || inst.manualIpExpanded || vm.manualIp.raw.length > 0;
    manualWrap?.classList?.toggle('hidden', !showManual);
    toggleBtn?.classList?.toggle('hidden', vm.adapterOptions.length === 0);

    if (manualErrEl) {
        if (vm.manualIp.error) {
            manualErrEl.classList?.remove('hidden');
            manualErrEl.textContent = vm.manualIp.error;
        } else {
            manualErrEl.classList?.add('hidden');
            manualErrEl.textContent = '';
        }
    }

    if (manualHintEl) {
        if (vm.manualIp.valid) {
            manualHintEl.textContent = `Dải mạng sẽ thêm vào whitelist: ${vm.manualIp.subnetCidr} • QR đã cập nhật cho ${vm.activeUrl}.`;
        } else if (!vm.canEnableLan) {
            manualHintEl.textContent = vm.enableDisabledReason;
        } else {
            manualHintEl.textContent = 'Nhập địa chỉ IPv4 LAN (ví dụ: 192.168.1.44) để tạo mã QR và tự thêm dải /24 an toàn vào whitelist.';
        }
    }

    if (btnEnable) {
        btnEnable.disabled = !vm.canEnableLan;
        btnEnable.setAttribute?.('aria-disabled', vm.canEnableLan ? 'false' : 'true');
    }
}

/**
 * Updates only the active URL display, QR code box, manual IP preview & enable guard locally.
 * @param {LanPanelContext} ctx
 * @param {LanPanelViewModel} vm
 * @returns {void}
 */
function renderActiveUrlAndQr(ctx, vm) {
    const inst = getPanelState(ctx);
    inst.activeUrl = vm.activeUrl;
    const urlEl = ctx.$('lanUrlDisplay');
    if (urlEl) {
        urlEl.textContent = vm.activeUrl || 'Chưa có địa chỉ IP mạng LAN';
    }
    renderQrIntoBox(ctx.$('lanQrBox'), vm.qrSvg, vm.qrError);
    renderLanWarnings(ctx, vm.warnings);
    syncManualIpAndEnableUi(ctx, vm);
}

/**
 * Renders the full LAN Mobile panel strictly via safe DOM nodes / textContent (and trusted QR SVG only).
 * @param {LanPanelContext} ctx
 * @param {LanSetupStatus} status
 * @param {string} [selectedAddress]
 * @returns {LanPanelViewModel}
 */
function renderLanPanel(ctx, status, selectedAddress = '') {
    const inst = getPanelState(ctx);
    const manualInputEl = /** @type {HTMLInputElement | null} */ (ctx.$('lanManualIpInput'));
    if (manualInputEl) {
        inst.manualIp = manualInputEl.value;
    }
    const vm = buildLanPanelViewModel(status, selectedAddress, inst.manualIp, resolveVmOpts(ctx, status));
    inst.selectedAddress = vm.activeAdapter?.value || '';

    const summaryEl = ctx.$('lanStatusSummary');
    if (summaryEl) {
        summaryEl.textContent = '';
        const doc = summaryEl.ownerDocument || document;
        for (const pill of vm.statusPills) {
            const span = doc.createElement('span');
            span.className = `pill pill-${pill.tone}`;
            span.textContent = pill.text;
            summaryEl.appendChild(span);
        }
    }

    const selectEl = /** @type {HTMLSelectElement | null} */ (ctx.$('lanNicSelect'));
    if (selectEl) {
        selectEl.textContent = '';
        const doc = selectEl.ownerDocument || document;
        if (vm.adapterOptions.length === 0) {
            const emptyOpt = doc.createElement('option');
            emptyOpt.value = '';
            emptyOpt.textContent = 'Không tìm thấy card mạng LAN IPv4';
            emptyOpt.selected = true;
            selectEl.appendChild(emptyOpt);
            selectEl.disabled = true;
        } else {
            selectEl.disabled = false;
            for (const opt of vm.adapterOptions) {
                const optionEl = doc.createElement('option');
                optionEl.value = opt.value;
                optionEl.textContent = opt.label;
                if (vm.activeAdapter && opt.value === vm.activeAdapter.value) {
                    optionEl.selected = true;
                }
                selectEl.appendChild(optionEl);
            }
            if (vm.activeAdapter) {
                selectEl.value = vm.activeAdapter.value;
            }
        }
    }

    renderActiveUrlAndQr(ctx, vm);

    const fwTitleEl = ctx.$('lanFirewallTitle');
    if (fwTitleEl) {
        fwTitleEl.textContent = vm.firewall.supported
            ? 'Tường Lửa (Firewall) Cho Cổng SillyTavern'
            : (vm.firewall.isAndroid
                ? 'Hướng Dẫn Mạng LAN Trên Android / Termux'
                : 'Hướng Dẫn Mở Cổng LAN Theo Hệ Điều Hành');
    }

    const fwStatusEl = ctx.$('lanFirewallStatus');
    if (fwStatusEl) {
        fwStatusEl.textContent = vm.firewall.statusText;
        fwStatusEl.classList?.toggle('lan-platform-guide', !vm.firewall.supported);
    }

    const fwWinDesc = ctx.$('lanFwWinDesc');
    const fwWinActions = ctx.$('lanFwWinActions');
    const btnFwAdd = ctx.$('btnLanFirewallAdd');
    const btnFwRemove = ctx.$('btnLanFirewallRemove');
    const fwManualWrap = ctx.$('lanFwManualWrap');
    const fwCmdEl = ctx.$('lanFwManualCmd');

    fwWinDesc?.classList?.toggle('hidden', !vm.firewall.supported);
    fwWinActions?.classList?.toggle('hidden', !vm.firewall.supported);
    btnFwAdd?.classList?.toggle('hidden', !vm.firewall.supported);
    btnFwRemove?.classList?.toggle('hidden', !vm.firewall.supported);
    fwManualWrap?.classList?.toggle('hidden', !vm.firewall.supported);
    if (fwCmdEl) {
        fwCmdEl.textContent = vm.firewall.supported ? vm.firewall.manualAddCmd : '';
    }

    const basicUserEl = /** @type {HTMLInputElement | null} */ (ctx.$('lanBasicAuthUser'));
    if (basicUserEl && !basicUserEl.value && status?.config?.basicAuthUsername && status.config.basicAuthUsername !== 'user') {
        basicUserEl.value = status.config.basicAuthUsername;
    }

    return vm;
}

/**
 * Fetches `/api/lan/status` for the active SillyTavern directory and updates the LAN Mobile UI panel.
 * @param {LanPanelContext} ctx
 * @returns {Promise<LanSetupStatus | null>}
 */
export async function refreshLanPanel(ctx) {
    const stPath = getActiveStPath(ctx);
    const summaryEl = ctx.$('lanStatusSummary');
    const actionMsg = ctx.$('lanActionMsg');
    if (!stPath) {
        if (summaryEl) {
            summaryEl.textContent = '';
            const doc = summaryEl.ownerDocument || document;
            const pill = doc.createElement('span');
            pill.className = 'pill pill-gray';
            pill.textContent = 'Hãy chọn hoặc quét thư mục SillyTavern trước';
            summaryEl.appendChild(pill);
        }
        return null;
    }

    const inst = getPanelState(ctx);
    const apiFn = getApiFn(ctx);
    try {
        const res = /** @type {LanSetupStatus} */ (await apiFn('/api/lan/status', {
            method: 'POST',
            body: JSON.stringify({ stPath }),
        }));
        if (!res || !res.ok) {
            setInlineBanner(actionMsg, 'red', res?.error || 'Không đọc được trạng thái LAN của SillyTavern.');
            return null;
        }
        const keepAddr = inst.lastStPath === stPath ? inst.selectedAddress : '';
        inst.lastStatus = res;
        inst.lastStPath = stPath;
        renderLanPanel(ctx, res, keepAddr);
        return res;
    } catch (err) {
        setInlineBanner(actionMsg, 'red', err?.message || 'Lỗi kết nối khi kiểm tra cấu hình LAN.');
        return null;
    }
}

/**
 * Attaches all event listeners for the LAN + QR Mobile panel (idempotent per UiContext).
 * @param {LanPanelContext} ctx
 * @returns {void}
 */
export function initLanPanel(ctx) {
    const inst = getPanelState(ctx);
    if (inst.initialized) return;
    inst.initialized = true;

    const { $ } = ctx;
    const apiFn = getApiFn(ctx);

    const groupDetails = /** @type {HTMLDetailsElement | null} */ ($('groupLanMobile'));
    groupDetails?.addEventListener('toggle', () => {
        if (!groupDetails.open) return;
        const stPath = getActiveStPath(ctx);
        if (stPath && (!inst.lastStatus || inst.lastStPath !== stPath)) {
            refreshLanPanel(ctx);
        }
    });

    const manualIpInput = /** @type {HTMLInputElement | null} */ ($('lanManualIpInput'));
    const nicSelect = /** @type {HTMLSelectElement | null} */ ($('lanNicSelect'));
    nicSelect?.addEventListener('change', () => {
        inst.selectedAddress = nicSelect.value || '';
        inst.manualIp = '';
        if (manualIpInput) manualIpInput.value = '';
        if (!inst.lastStatus) return;
        const vm = buildLanPanelViewModel(inst.lastStatus, inst.selectedAddress, inst.manualIp, resolveVmOpts(ctx, inst.lastStatus));
        renderActiveUrlAndQr(ctx, vm);
    });

    const manualIpToggle = $('btnLanManualIpToggle');
    manualIpToggle?.addEventListener('click', () => {
        inst.manualIpExpanded = !inst.manualIpExpanded;
        if (inst.lastStatus) {
            const vm = buildLanPanelViewModel(inst.lastStatus, inst.selectedAddress, inst.manualIp, resolveVmOpts(ctx, inst.lastStatus));
            syncManualIpAndEnableUi(ctx, vm);
        } else {
            $('lanManualIpWrap')?.classList?.toggle('hidden', !inst.manualIpExpanded);
        }
    });

    const handleManualIpChange = () => {
        inst.manualIp = manualIpInput ? manualIpInput.value : '';
        if (!inst.lastStatus) {
            const errEl = $('lanManualIpError');
            if (errEl) {
                const check = inst.manualIp.length > 0 ? validateManualLanIpv4(inst.manualIp) : null;
                if (check && !check.ok) {
                    errEl.classList?.remove('hidden');
                    errEl.textContent = check.error;
                } else {
                    errEl.classList?.add('hidden');
                    errEl.textContent = '';
                }
            }
            return;
        }
        const vm = buildLanPanelViewModel(inst.lastStatus, inst.selectedAddress, inst.manualIp, resolveVmOpts(ctx, inst.lastStatus));
        renderActiveUrlAndQr(ctx, vm);
    };
    manualIpInput?.addEventListener('input', handleManualIpChange);
    manualIpInput?.addEventListener('change', handleManualIpChange);

    $('btnLanRefresh')?.addEventListener('click', async () => {
        const btn = /** @type {HTMLButtonElement | null} */ ($('btnLanRefresh'));
        if (btn) btn.disabled = true;
        try {
            await refreshLanPanel(ctx);
        } finally {
            if (btn) btn.disabled = false;
        }
    });

    $('btnLanCopyUrl')?.addEventListener('click', async () => {
        const urlEl = $('lanUrlDisplay');
        const targetUrl = inst.activeUrl || urlEl?.textContent?.trim() || '';
        const actionMsg = $('lanActionMsg');
        if (!targetUrl || targetUrl.startsWith('Chưa có')) {
            setInlineBanner(actionMsg, 'amber', 'Chưa có địa chỉ IP LAN để copy.');
            return;
        }
        const doc = urlEl?.ownerDocument || document;
        const copied = await copyTextSafe(targetUrl, doc);
        if (copied) {
            setInlineBanner(actionMsg, 'green', `Đã copy đường dẫn: ${targetUrl}`);
        } else {
            setInlineBanner(actionMsg, 'amber', `Không tự copy được — hãy bôi đen và copy thủ công: ${targetUrl}`);
        }
    });

    const authToggle = /** @type {HTMLInputElement | null} */ ($('lanBasicAuthToggle'));
    const authFields = $('lanBasicAuthFields');
    authToggle?.addEventListener('change', () => {
        authFields?.classList.toggle('hidden', !authToggle.checked);
    });

    const restoreActionButtons = () => {
        const btnEnable = /** @type {HTMLButtonElement | null} */ ($('btnLanEnable'));
        const btnDisable = /** @type {HTMLButtonElement | null} */ ($('btnLanDisable'));
        if (btnDisable) btnDisable.disabled = false;
        if (btnEnable) {
            if (inst.lastStatus) {
                const latestVm = buildLanPanelViewModel(inst.lastStatus, inst.selectedAddress, inst.manualIp, resolveVmOpts(ctx, inst.lastStatus));
                btnEnable.disabled = !latestVm.canEnableLan;
                btnEnable.setAttribute?.('aria-disabled', latestVm.canEnableLan ? 'false' : 'true');
            } else {
                btnEnable.disabled = false;
            }
        }
    };

    $('btnLanEnable')?.addEventListener('click', async () => {
        const stPath = getActiveStPath(ctx);
        const actionMsg = $('lanActionMsg');
        if (!stPath) {
            setInlineBanner(actionMsg, 'amber', 'Hãy chọn hoặc quét thư mục SillyTavern trước.');
            return;
        }

        const selectEl = /** @type {HTMLSelectElement | null} */ ($('lanNicSelect'));
        const selectedAddr = selectEl?.value || inst.selectedAddress;
        const currentManual = manualIpInput ? manualIpInput.value : inst.manualIp;
        inst.manualIp = currentManual;
        const vm = inst.lastStatus
            ? buildLanPanelViewModel(inst.lastStatus, selectedAddr, currentManual, resolveVmOpts(ctx, inst.lastStatus))
            : null;
        if (vm && !vm.canEnableLan) {
            setInlineBanner(actionMsg, 'amber', vm.enableDisabledReason);
            syncManualIpAndEnableUi(ctx, vm);
            return;
        }
        const subnetToAdd = vm?.activeSubnetCidr || '';
        const userHandle = getActiveUserHandle(ctx);

        /** @type {Record<string, any>} */
        const payload = {
            stPath,
            ...(userHandle ? { userHandle } : {}),
            listen: true,
            whitelistMode: true,
            ...(subnetToAdd ? { addWhitelistEntries: [subnetToAdd] } : {}),
        };

        if (authToggle?.checked) {
            const userInput = /** @type {HTMLInputElement | null} */ ($('lanBasicAuthUser'));
            const passInput = /** @type {HTMLInputElement | null} */ ($('lanBasicAuthPass'));
            const username = String(userInput?.value || '').trim();
            const password = String(passInput?.value || '').trim();
            if (!username || !password || (username === 'user' && password === 'password')) {
                setInlineBanner(
                    actionMsg,
                    'red',
                    'Tên đăng nhập và mật khẩu Basic Auth không được để trống và không được dùng mặc định user / password.',
                );
                return;
            }
            payload.basicAuthMode = true;
            payload.basicAuthUsername = username;
            payload.basicAuthPassword = password;
        }

        const btnEnable = /** @type {HTMLButtonElement | null} */ ($('btnLanEnable'));
        const btnDisable = /** @type {HTMLButtonElement | null} */ ($('btnLanDisable'));
        if (btnEnable) btnEnable.disabled = true;
        if (btnDisable) btnDisable.disabled = true;

        try {
            const res = await apiFn('/api/lan/apply', {
                method: 'POST',
                body: JSON.stringify(payload),
            });
            if (!res || !res.ok) {
                setInlineBanner(actionMsg, 'red', res?.error || 'Không thể bật cấu hình LAN trong config.yaml.');
                return;
            }
            const nextStatus = (res.status && typeof res.status === 'object')
                ? /** @type {LanSetupStatus} */ (res.status)
                : null;
            if (nextStatus?.ok) {
                inst.lastStatus = nextStatus;
                inst.lastStPath = stPath;
                renderLanPanel(ctx, nextStatus, inst.selectedAddress);
            } else {
                await refreshLanPanel(ctx);
            }
            if (res.needsStRestart) {
                setInlineBanner(
                    actionMsg,
                    'green',
                    'Đã lưu config.yaml (có bản sao lưu). Hãy khởi động lại SillyTavern để điện thoại kết nối được.',
                );
            } else {
                setInlineBanner(
                    actionMsg,
                    'green',
                    'Cấu hình LAN trong config.yaml đã sẵn sàng rồi (không cần ghi đè thêm).',
                );
            }
        } catch (err) {
            setInlineBanner(actionMsg, 'red', err?.message || 'Lỗi kết nối khi bật cấu hình LAN.');
        } finally {
            restoreActionButtons();
        }
    });

    $('btnLanDisable')?.addEventListener('click', async () => {
        const stPath = getActiveStPath(ctx);
        const actionMsg = $('lanActionMsg');
        if (!stPath) {
            setInlineBanner(actionMsg, 'amber', 'Hãy chọn hoặc quét thư mục SillyTavern trước.');
            return;
        }
        const userHandle = getActiveUserHandle(ctx);
        /** @type {Record<string, any>} */
        const payload = {
            stPath,
            ...(userHandle ? { userHandle } : {}),
            listen: false,
        };

        const btnEnable = /** @type {HTMLButtonElement | null} */ ($('btnLanEnable'));
        const btnDisable = /** @type {HTMLButtonElement | null} */ ($('btnLanDisable'));
        if (btnEnable) btnEnable.disabled = true;
        if (btnDisable) btnDisable.disabled = true;

        try {
            const res = await apiFn('/api/lan/apply', {
                method: 'POST',
                body: JSON.stringify(payload),
            });
            if (!res || !res.ok) {
                setInlineBanner(actionMsg, 'red', res?.error || 'Không thể tắt cấu hình LAN.');
                return;
            }
            const nextStatus = (res.status && typeof res.status === 'object')
                ? /** @type {LanSetupStatus} */ (res.status)
                : null;
            if (nextStatus?.ok) {
                inst.lastStatus = nextStatus;
                inst.lastStPath = stPath;
                renderLanPanel(ctx, nextStatus, inst.selectedAddress);
            } else {
                await refreshLanPanel(ctx);
            }
            if (res.needsStRestart) {
                setInlineBanner(
                    actionMsg,
                    'green',
                    'Đã tắt LAN trong config.yaml (chỉ máy tính truy cập được, có bản sao lưu). Hãy khởi động lại SillyTavern để áp dụng.',
                );
            } else {
                setInlineBanner(actionMsg, 'green', 'LAN đang tắt sẵn rồi (chỉ máy tính truy cập được).');
            }
        } catch (err) {
            setInlineBanner(actionMsg, 'red', err?.message || 'Lỗi kết nối khi tắt cấu hình LAN.');
        } finally {
            restoreActionButtons();
        }
    });

    /**
     * @param {'add' | 'remove'} action
     * @returns {Promise<void>}
     */
    async function runFirewallAction(action) {
        const fwMsg = $('lanFirewallMsg');
        const fwCmdEl = $('lanFwManualCmd');
        const port = parseValidPort(inst.lastStatus?.port ?? inst.lastStatus?.config?.port ?? ctx.state?.scan?.config?.port ?? 8000);
        if (!port) {
            setInlineBanner(fwMsg, 'red', 'Cổng TCP không hợp lệ (chỉ chấp nhận số nguyên từ 1024 đến 65535).');
            return;
        }

        const btnAdd = /** @type {HTMLButtonElement | null} */ ($('btnLanFirewallAdd'));
        const btnRemove = /** @type {HTMLButtonElement | null} */ ($('btnLanFirewallRemove'));
        if (btnAdd) btnAdd.disabled = true;
        if (btnRemove) btnRemove.disabled = true;

        try {
            const res = await apiFn('/api/lan/firewall', {
                method: 'POST',
                body: JSON.stringify({ port, action }),
            });
            if (typeof res?.manualCommand === 'string' && res.manualCommand && fwCmdEl) {
                fwCmdEl.textContent = res.manualCommand;
            }
            if (res?.ok) {
                setInlineBanner(
                    fwMsg,
                    'green',
                    action === 'add'
                        ? `Đã mở cổng ${port} trên Windows Firewall (chỉ cho mạng Private LAN).`
                        : `Đã gỡ quy tắc Windows Firewall (${res.ruleName || 'ST-LagFix-SillyTavern-LAN-Private'}).`,
                );
                await refreshLanPanel(ctx);
            } else if (res?.cancelled) {
                setInlineBanner(
                    fwMsg,
                    'amber',
                    'Bạn đã bấm Hủy ở hộp thoại xác nhận quyền Admin (UAC). Nếu muốn mở thủ công, hãy copy lệnh PowerShell bên dưới và chạy bằng quyền Administrator.',
                );
            } else {
                setInlineBanner(fwMsg, 'red', res?.error || 'Không thể cập nhật quy tắc Windows Firewall.');
            }
        } catch (err) {
            setInlineBanner(fwMsg, 'red', err?.message || 'Lỗi kết nối khi cấu hình Windows Firewall.');
        } finally {
            if (btnAdd) btnAdd.disabled = false;
            if (btnRemove) btnRemove.disabled = false;
        }
    }

    $('btnLanFirewallAdd')?.addEventListener('click', () => runFirewallAction('add'));
    $('btnLanFirewallRemove')?.addEventListener('click', () => runFirewallAction('remove'));

    $('btnLanCopyFwCmd')?.addEventListener('click', async () => {
        const fwCmdEl = $('lanFwManualCmd');
        const fwMsg = $('lanFirewallMsg');
        const cmd = fwCmdEl?.textContent?.trim() || inst.lastStatus?.firewall?.manualAddCmd || '';
        if (!cmd) {
            setInlineBanner(fwMsg, 'amber', 'Chưa có lệnh PowerShell để copy.');
            return;
        }
        const doc = fwCmdEl?.ownerDocument || document;
        const copied = await copyTextSafe(cmd, doc);
        if (copied) {
            setInlineBanner(fwMsg, 'green', 'Đã copy lệnh PowerShell. Hãy mở PowerShell (Run as Administrator) và dán để chạy.');
        } else {
            setInlineBanner(fwMsg, 'amber', 'Không tự copy được — hãy bôi đen và copy lệnh PowerShell ở ô trên.');
        }
    });
}
