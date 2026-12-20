import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';

export default {
    id: '21-st-live-mid-stream-abort-and-corrupt-guard',
    title: 'Ngắt kết nối giữa chừng khi đang lưu Stream (Mid-Stream Abort): file save cũ còn nguyên 100%',
    group: 'save-lag',
    requiresRealSt: true,
    requiresLiveServer: true,
    timeoutMs: 30000,
    async run(ctx) {
        const { assert, getLiveServer } = ctx;
        const srv = await getLiveServer();
        if (!srv) ctx.skip('Server sống đang tắt');

        const chars = await (await srv.http.postJson('/api/characters/all', {})).json();
        const targetChar = Array.isArray(chars) ? chars.find((c) => c && c.avatar) : null;
        assert.ok(targetChar, 'No character found for mid-stream abort test');

        const chatName = `bh_abort_${Date.now()}`;
        const seedChat = [
            { chat_metadata: { integrity: `bh-abort-${chatName}` } },
            { name: 'User', is_user: true, mes: 'Tin gốc #1 phải còn nguyên vẹn sau khi đứt mạng.' },
            { name: targetChar.name, is_user: false, mes: 'Tin gốc #2 không được bị xóa.' },
            { name: 'User', is_user: true, mes: 'Tin gốc #3 bình an vô sự.' },
            { name: targetChar.name, is_user: false, mes: 'Tin gốc #4 đầy đủ.' },
            { name: 'User', is_user: true, mes: 'Tin gốc #5 chốt an toàn.' },
        ];

        try {
            const qs = new URLSearchParams({ avatar_url: targetChar.avatar, file_name: chatName });

            // 0a. Positive test: valid small stream save via /api/chats/st-save-stream MUST return HTTP 200 (regression guard for Node request.destroyed EOF trap)
            const smallNdjson = seedChat.map((line) => JSON.stringify(line)).join('\n');
            const smallStreamRes = await srv.http.postText(`/api/chats/st-save-stream?${qs.toString()}`, smallNdjson);
            assert.equal(smallStreamRes.status, 200, `Valid small /api/chats/st-save-stream failed with HTTP ${smallStreamRes.status}`);
            const smallStreamJson = await smallStreamRes.json();
            assert.equal(smallStreamJson.ok, true, 'Small stream save ok flag must be true');

            // 0b. Positive test: valid >1.5 MB multi-chunk stream save MUST return HTTP 200 & round-trip intact
            const largePad = 'Nội dung dài kiểm thử truyền stream nhiều gói (>1.5MB). '.repeat(30000);
            const largeChat = [
                ...seedChat.slice(0, 5),
                { name: targetChar.name, is_user: false, mes: largePad },
                seedChat[5],
            ];
            const largeNdjson = largeChat.map((line) => JSON.stringify(line)).join('\n');
            assert.ok(Buffer.byteLength(largeNdjson, 'utf8') > 1500000, 'Large NDJSON payload must exceed 1.5 MB');
            const largeStreamRes = await srv.http.postText(`/api/chats/st-save-stream?${qs.toString()}`, largeNdjson);
            assert.equal(largeStreamRes.status, 200, `Valid >1.5MB /api/chats/st-save-stream failed with HTTP ${largeStreamRes.status}`);
            const largeStreamJson = await largeStreamRes.json();
            assert.equal(largeStreamJson.ok, true);
            assert.ok(largeStreamJson.bytes > 1500000, `Expected bytes > 1.5MB, got ${largeStreamJson.bytes}`);

            const verifyLargeRes = await srv.http.postJson('/api/chats/get', {
                ch_name: targetChar.name,
                file_name: chatName,
                avatar_url: targetChar.avatar,
            });
            assert.equal(verifyLargeRes.status, 200);
            const verifyLargeChat = await verifyLargeRes.json();
            assert.equal(verifyLargeChat.length, 7, `Expected 7 lines after >1.5MB stream save, got ${verifyLargeChat.length}`);
            assert.equal(verifyLargeChat[6].mes, 'Tin gốc #5 chốt an toàn.');

            // Reset to canonical 6-line baseline via /api/chats/save
            const saveRes = await srv.http.postJson('/api/chats/save', {
                ch_name: targetChar.name,
                file_name: chatName,
                avatar_url: targetChar.avatar,
                chat: seedChat,
            });
            assert.equal(saveRes.status, 200);

            // 1. Send malformed JSON header -> must cleanly reject HTTP 400 without damaging disk file
            const badRes = await srv.http.postText(`/api/chats/st-save-stream?${qs.toString()}`, '{broken-json\n');
            assert.equal(badRes.status, 400, `Expected HTTP 400 on malformed JSON header, got ${badRes.status}`);

            // 2. Obtain fresh cookie + CSRF and abruptly destroy raw HTTP socket mid-upload
            const csrfRes = await srv.http.get('/csrf-token');
            const csrfJson = await csrfRes.json().catch(() => ({}));
            const setCookies = typeof csrfRes.headers.getSetCookie === 'function' ? csrfRes.headers.getSetCookie() : [];
            const cookieStr = setCookies.map((c) => String(c).split(';')[0]).join('; ');
            const headers = {
                'Content-Type': 'application/x-ndjson',
                'Transfer-Encoding': 'chunked',
            };
            if (cookieStr) headers.Cookie = cookieStr;
            if (csrfJson?.token && csrfJson.token !== 'disabled') headers['X-CSRF-Token'] = csrfJson.token;

            const u = new URL(`${srv.baseUrl}/api/chats/st-save-stream?${qs.toString()}`);
            await new Promise((resolve) => {
                const req = http.request({
                    hostname: u.hostname,
                    port: Number(u.port),
                    path: `${u.pathname}${u.search}`,
                    method: 'POST',
                    headers,
                });
                req.on('error', () => resolve());
                req.write(JSON.stringify(seedChat[0]) + '\n');
                req.write('{"name":"Broken","mes":"unfinished line without newline');
                setTimeout(() => {
                    req.destroy(new Error('Simulated network cut'));
                    resolve();
                }, 40);
            });
            await new Promise((r) => setTimeout(r, 350));

            // 3. Verify original 5-message chat is 100% untouched & no stale .stsave tmp files linger
            const checkRes = await srv.http.postJson('/api/chats/get', {
                ch_name: targetChar.name,
                file_name: chatName,
                avatar_url: targetChar.avatar,
            });
            assert.equal(checkRes.status, 200);
            const loaded = await checkRes.json();
            assert.equal(loaded.length, 6, `Original chat length changed after abort (got ${loaded.length})`);
            assert.equal(loaded[5].mes, 'Tin gốc #5 chốt an toàn.');

            if (srv.sandbox?.userDir) {
                const chatDir = path.join(srv.sandbox.userDir, 'chats', targetChar.avatar.replace(/\.png$/i, ''));
                if (fs.existsSync(chatDir)) {
                    const tmpFiles = fs.readdirSync(chatDir).filter((f) => f.includes('.stsave.') || f.includes('.sttmp.'));
                    assert.equal(tmpFiles.length, 0, `Leftover temp files found: ${tmpFiles.join(', ')}`);
                }
            }
        } finally {
            await srv.http.postJson('/api/chats/delete', {
                ch_name: targetChar.name,
                file_name: `${chatName}.jsonl`,
                avatar_url: targetChar.avatar,
            }).catch(() => {});
        }

        return 'Stream lưu >1.5MB trả HTTP 200 nguyên vẹn + đứt kết nối giữa chừng & JSON lỗi: save cũ còn nguyên 100% & 0 rác .tmp';
    },
};
