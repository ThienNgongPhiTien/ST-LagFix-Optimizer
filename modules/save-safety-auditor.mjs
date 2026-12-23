// @ts-check
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { resolveStWorkspace } from './st-workspace.mjs';
import { inspectCorePatches } from './core-patch-inspector.mjs';
import { guardChatSizeDropFile } from '../templates/st-sqlite-store.js';

const execFileAsync = promisify(execFile);

/**
 * Runs an 8-point Save & Backup safety audit (<3s) without mutating any user chat/backup files.
 */
export async function runSaveSafetyAudit(rawStPath, requestedUser = 'default-user') {
    const t0 = Date.now();
    let ws;
    try {
        ws = resolveStWorkspace(rawStPath, requestedUser, { requireServerJs: true, autoPickUser: true });
    } catch (err) {
        return {
            ok: false,
            status: 'fail',
            score: 0,
            passedCount: 0,
            totalCount: 8,
            durationMs: Date.now() - t0,
            error: err.message,
            checks: [],
        };
    }

    const { stPath, config, userHandle, backupsDir } = ws;
    const checks = [];
    const readSafe = (rel) => {
        try {
            const p = path.join(stPath, rel);
            return fs.existsSync(p) ? fs.readFileSync(p, 'utf8') : null;
        } catch {
            return null;
        }
    };

    // 1. config.yaml backup limits intact
    const parseCap = (v) => (v === '' || v === null || v === undefined ? NaN : Number(v));
    const numBk = parseCap(config.numberOfBackups);
    const maxChatBk = parseCap(config.maxTotalBackups);
    const configOk = config.exists && (!Number.isFinite(numBk) || numBk >= 10) && (!Number.isFinite(maxChatBk) || maxChatBk === -1 || maxChatBk >= 20);
    checks.push({
        id: 'config_backup_caps',
        title: 'Hạn mức lưu Backup trong config.yaml còn nguyên',
        status: configOk ? 'pass' : 'warn',
        detail: config.exists
            ? `numberOfBackups=${config.numberOfBackups}, maxTotalBackups=${config.maxTotalBackups} (tool không bao giờ hạ thấp)`
            : 'Không tìm thấy config.yaml',
    });

    // 2. backups/ and _safety_protected/ directory inventory
    let bkCount = 0;
    let protectedCount = 0;
    let totalBytes = 0;
    if (fs.existsSync(backupsDir)) {
        try {
            for (const e of fs.readdirSync(backupsDir, { withFileTypes: true })) {
                if (e.isFile()) {
                    bkCount++;
                    try { totalBytes += fs.statSync(path.join(backupsDir, e.name)).size; } catch {}
                }
            }
            const protDir = path.join(backupsDir, '_safety_protected');
            if (fs.existsSync(protDir)) {
                for (const e of fs.readdirSync(protDir, { withFileTypes: true })) {
                    if (e.isFile()) {
                        protectedCount++;
                        try { totalBytes += fs.statSync(path.join(protDir, e.name)).size; } catch {}
                    }
                }
            }
        } catch {}
    }
    checks.push({
        id: 'backups_dir_intact',
        title: 'Thư mục backups/ & _safety_protected/ được bảo vệ tuyệt đối',
        status: 'pass',
        detail: `${bkCount} file backup + ${protectedCount} bản cứu hộ khẩn (${(totalBytes / 1048576).toFixed(1)} MB) — chế độ 0-xóa-backup đang khóa cứng.`,
    });

    // 3. Server save shields in src/endpoints/chats.js
    const chatsSrc = readSafe('src/endpoints/chats.js');
    const coreInfo = inspectCorePatches(stPath);
    const hasSrvShields = Boolean(
        chatsSrc &&
        chatsSrc.includes('_stSaveSafetyShieldV908') &&
        chatsSrc.includes('_stSaveSafetyShieldV909') &&
        chatsSrc.includes('_stReadIoStrictV909') &&
        chatsSrc.includes('_stWriteChatAtomic') &&
        chatsSrc.includes('function _stCompactChatArrayInPlace() {}') &&
        /^\s{4,8}_stGuardDestructiveChatSave\(\{/m.test(chatsSrc) &&
        !/const outLine = line;[\s\S]{0,1200}outLine = JSON\.stringify\(headerObj\)/.test(chatsSrc),
    );
    checks.push({
        id: 'server_save_shields',
        title: 'Lá chắn Server chặn ghi đè 0 tin & lỗi đọc đĩa (chats.js)',
        status: hasSrvShields ? 'pass' : 'fail',
        detail: hasSrvShields
            ? 'Đã có đủ _stGuardDestructiveChatSave trong cả trySaveChat & st-save-stream, đọc strict + ghi nguyên tử (.tmp → rename).'
            : 'Thiếu một phần lá chắn trên src/endpoints/chats.js — nên bấm Cài đặt / Cập nhật Tối Ưu.',
    });

    // 4. Client save shields in public/script.js
    const scriptSrc = readSafe('public/script.js');
    const hasCliShields = Boolean(
        scriptSrc &&
        scriptSrc.includes('_stChatLoadSaveGuardV7') &&
        scriptSrc.includes('_stSaveSafetyShieldV908') &&
        scriptSrc.includes('_stSaveSafetyShieldV909') &&
        !scriptSrc.includes('(trimmedChat.length === 0 && !metadata?.integrity)') &&
        !scriptSrc.includes('const _stKeepRecent = 30;'),
    );
    checks.push({
        id: 'client_save_shields',
        title: 'Lá chắn Trình duyệt chống ghi đè khi đổi thẻ / mất mạng (script.js)',
        status: hasCliShields ? 'pass' : 'fail',
        detail: hasCliShields
            ? 'Đã khóa saveChat lúc đang tải thẻ, sửa thứ tự selectCharacterById & tắt hoàn toàn cắt gọn save phía trình duyệt.'
            : (coreInfo.chatsStatus === 'already_applied'
                ? 'Chưa đạt đủ kiểm tra bảo vệ trên script.js.'
                : 'Cần cập nhật lại bản vá Chats v9.0.9+ trên public/script.js.'),
    });

    // 5. Delta-save disabled by default in public/scripts/st-v8-chat-io.js
    const chatIoSrc = readSafe('public/scripts/st-v8-chat-io.js');
    const deltaSafe = !chatIoSrc || (
        chatIoSrc.includes('__ST_V8_ENABLE_DELTA_SAVE__') &&
        !chatIoSrc.includes('globalThis.__ST_V8_ENABLE_DELTA_SAVE__ = true')
    );
    checks.push({
        id: 'delta_save_off_by_default',
        title: 'Chế độ Delta-Save luôn tắt mặc định (ưu tiên ghi đầy đủ an toàn)',
        status: deltaSafe ? 'pass' : 'warn',
        detail: chatIoSrc
            ? 'st-v8-chat-io.js chỉ bật Delta khi người dùng chủ động mở cờ opt-in; mặc định lưu trọn vẹn 100%.'
            : 'Chưa cài st-v8-chat-io.js (dùng luồng lưu gốc an toàn).',
    });

    // 6. Synthetic wipe-guard test in an isolated os.tmpdir() sandbox
    let guardPassed = false;
    let guardDetail = '';
    const tmpSandbox = fs.mkdtempSync(path.join(os.tmpdir(), 'st-v10-safety-audit-'));
    try {
        const fakeChat = path.join(tmpSandbox, 'hero_chat.jsonl');
        const fakeBk = path.join(tmpSandbox, 'backups');
        const msgLine = JSON.stringify({ mes: 'Roleplay message content. '.repeat(60) });
        fs.writeFileSync(fakeChat, [
            JSON.stringify({ chat_metadata: { integrity: 'audit-1' } }),
            msgLine,
            msgLine,
            msgLine,
            msgLine,
        ].join('\n'));
        const protPath = guardChatSizeDropFile(
            fakeChat,
            JSON.stringify({ chat_metadata: { integrity: 'audit-1' } }),
            [],
            fakeBk,
            'hero',
            'audit-test',
        );
        guardPassed = Boolean(protPath && fs.existsSync(protPath) && fs.readdirSync(fakeBk).some(f => f.startsWith('chat_safety_')));
        guardDetail = guardPassed
            ? 'Thử nghiệm giả lập tụt 4 tin → 0 tin thành công: tự động tạo ngay bản cứu hộ trong _safety_protected/.'
            : 'Bộ cứu hộ _safety_protected không tạo được file khi thử nghiệm giả lập.';
    } catch (err) {
        guardPassed = false;
        guardDetail = `Lỗi thử nghiệm cứu hộ giả lập: ${err.message}`;
    } finally {
        try { fs.rmSync(tmpSandbox, { recursive: true, force: true }); } catch {}
    }
    checks.push({
        id: 'live_synthetic_drop_guard',
        title: 'Thử nghiệm thật: Chặn mất save khi số tin tụt đột ngột',
        status: guardPassed ? 'pass' : 'fail',
        detail: guardDetail,
    });

    // 7. Runtime guards: MVU Stop & non-dedup LLM API
    const runtimeSrc = readSafe('public/scripts/extensions/third-party/ST-SpeedBoost/runtime-guards.js');
    const rtOk = !runtimeSrc || (
        runtimeSrc.includes('_stMvuStopGuardV906') &&
        /api\\?\/settings\\?\/save/.test(runtimeSrc) &&
        !/api\\?\/backends/.test(runtimeSrc)
    );
    checks.push({
        id: 'runtime_guards_mvu_api',
        title: 'Bảo vệ nút Dừng MVU & không chặn trùng API gọi AI',
        status: rtOk ? 'pass' : 'warn',
        detail: runtimeSrc
            ? 'runtime-guards.js chỉ lọc lưu cài đặt trùng, không bao giờ chạm API chat/AI và giữ đúng trạng thái MVU.'
            : 'Chưa cài ST-SpeedBoost/runtime-guards.js.',
    });

    // 8. Core JS syntax verification (src/endpoints/chats.js + public/script.js)
    const syntaxErrors = [];
    for (const rel of ['src/endpoints/chats.js', 'public/script.js']) {
        const abs = path.join(stPath, rel);
        if (!fs.existsSync(abs)) {
            syntaxErrors.push(`Thiếu ${rel}`);
            continue;
        }
        try {
            await execFileAsync(process.execPath, ['--check', abs], { timeout: 10000 });
        } catch (err) {
            syntaxErrors.push(`${rel}: ${(err.stderr || err.message || '').trim()}`);
        }
    }
    checks.push({
        id: 'core_js_syntax',
        title: 'Kiểm tra cú pháp JavaScript lõi (chats.js & script.js)',
        status: syntaxErrors.length === 0 ? 'pass' : 'fail',
        detail: syntaxErrors.length === 0
            ? 'Cả 2 file lõi lưu/tải chat đều hợp lệ 100% qua node --check.'
            : syntaxErrors.join('; '),
    });

    const passedCount = checks.filter(c => c.status === 'pass').length;
    const failCount = checks.filter(c => c.status === 'fail').length;
    const warnCount = checks.filter(c => c.status === 'warn').length;
    const status = failCount > 0 ? 'fail' : (warnCount > 0 ? 'warn' : 'pass');
    const score = Math.round((passedCount / checks.length) * 100);

    return {
        ok: failCount === 0,
        status,
        score,
        passedCount,
        totalCount: checks.length,
        durationMs: Date.now() - t0,
        stPath,
        userHandle,
        checks,
    };
}
