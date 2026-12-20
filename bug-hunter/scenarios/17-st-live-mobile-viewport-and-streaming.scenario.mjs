import path from 'node:path';
import { pathToFileURL } from 'node:url';

export default {
    id: '17-st-live-mobile-viewport-and-streaming',
    title: 'Kiểm tra giao diện điện thoại (390×844) không tràn/vỡ & AI Stream tăng dần O(T) chuẩn HTML',
    group: 'live-browser',
    requiresRealSt: true,
    requiresLiveServer: true,
    requiresBrowser: true,
    timeoutMs: 30000,
    async run(ctx) {
        const { assert, repoRoot, getLiveServer, getBrowser, ensurePageReady, filterFatalEvents } = ctx;

        // 1. Verify incremental block streaming parity on multi-chunk Vietnamese + Markdown + code fence
        const { splitSafeStreamBlocks, renderStreamIncremental } = await import(
            pathToFileURL(path.join(repoRoot, 'templates/st-v8-stream-renderer.js')).href
        );
        const fullMd = [
            'Đoạn 1: Chào bạn bằng Tiếng Việt có dấu. Đây là một đoạn văn bản dài mô phỏng phản hồi nhập vai tự nhiên với nhiều câu hoàn chỉnh, mô tả chi tiết khung cảnh buổi chiều tại quảng trường cổ kính để vượt xa ngưỡng 600 ký tự của chế độ stream tăng dần O(T) ngay từ khung hình cập nhật đầu tiên.',
            'Đoạn 2: **Chữ đậm**, *chữ nghiêng*, lời thoại nhân vật ("Cẩn thận phía trước!") và danh sách mô tả bối cảnh không bị rách thẻ HTML khi cắt khối giữa chừng trong lúc mô hình AI đang trả token liên tục từng nhịp rAF trên cả máy tính lẫn điện thoại.',
            '```js\nconst keepCode = true;\n// code block khép kín nhiều dòng\nconst checkFence = "Tiếng Việt nguyên vẹn không mất dấu";\n```',
            'Đoạn 3: Tiếp tục diễn biến nhân vật, giữ nguyên toàn bộ định dạng dấu câu, xuống dòng, thẻ trích dẫn và trạng thái MVU để kiểm tra bộ tách khối an toàn trước khi chốt tin nhắn cuối hoàn chỉnh.',
            'Đoạn cuối đang stream token...',
        ].join('\n\n');
        const fmt = (txt) => `<p>${txt.replace(/\n\n/g, '</p><p>')}</p>`;
        const split = splitSafeStreamBlocks(fullMd);
        assert.ok(split.committed.length >= 3 && split.tail.length > 0, 'Incremental streaming failed to freeze stable prefix blocks');

        const makeFakeEl = (tag) => ({
            tagName: tag.toUpperCase(),
            className: '',
            parentNode: null,
            children: [],
            _html: '',
            get innerHTML() { return this._html; },
            set innerHTML(v) { this._html = String(v); },
        });
        const fakeDoc = { createElement: (tag) => makeFakeEl(tag) };
        const fakeRoot = {
            ownerDocument: fakeDoc,
            dataset: {},
            children: [],
            innerHTML: '',
            appendChild(n) { n.parentNode = this; this.children.push(n); return n; },
            replaceChildren(...nodes) {
                for (const c of this.children) c.parentNode = null;
                this.children = nodes.map((n) => { n.parentNode = this; return n; });
            },
            insertBefore(newNode, refNode) {
                newNode.parentNode = this;
                const idx = this.children.indexOf(refNode);
                if (idx >= 0) this.children.splice(idx, 0, newNode);
                else this.children.push(newNode);
                return newNode;
            },
        };
        const inc1 = renderStreamIncremental({
            dom: fakeRoot,
            messageId: 'bh-stream-1',
            processedText: fullMd.slice(0, Math.floor(fullMd.length * 0.75)),
            formatFn: fmt,
            syncFlush: true,
        });
        assert.equal(inc1.mode, 'incremental', `Expected incremental stream mode, got ${inc1.mode}`);
        const inc2 = renderStreamIncremental({
            dom: fakeRoot,
            messageId: 'bh-stream-1',
            processedText: fullMd,
            formatFn: fmt,
            syncFlush: true,
        });
        assert.equal(inc2.mode, 'incremental', `Expected incremental update mode, got ${inc2.mode}`);
        const incFinal = renderStreamIncremental({
            dom: fakeRoot,
            messageId: 'bh-stream-1',
            processedText: fullMd,
            isFinal: true,
            formatFn: fmt,
            syncFlush: true,
        });
        assert.equal(incFinal.mode, 'full', 'Final flush must consolidate into canonical full HTML');
        assert.ok(fakeRoot.innerHTML.includes('Đoạn 1: Chào bạn') && fakeRoot.innerHTML.includes('Đoạn cuối đang stream token'));

        // 1b. Verify <content>-wrapped RPG prose also splits incrementally O(T) & consolidates losslessly
        const wrappedMd = `<content>\n${fullMd}\n</content>`;
        const wrappedSplit = splitSafeStreamBlocks(wrappedMd.slice(0, -10));
        assert.ok(wrappedSplit.committed.length >= 3, `Expected <content>-wrapped prose to commit >=3 blocks, got ${wrappedSplit.committed.length}`);
        assert.equal(
            wrappedSplit.committed.map((c) => c.text + c.sep).join('') + wrappedSplit.tail,
            wrappedMd.slice(0, -10),
            '<content>-wrapped splitSafeStreamBlocks must reconstruct losslessly',
        );

        // 2. Mobile 390x844 live SillyTavern viewport check
        const srv = await getLiveServer();
        const br = await getBrowser();
        if (!srv || !br) {
            return 'Stream tăng dần O(T) chuẩn HTML (bỏ qua viewport di động vì thiếu trình duyệt/server sống)';
        }

        await ensurePageReady(br, srv);
        br.clearEvents();
        await br.setViewport({ width: 390, height: 844, mobile: true, deviceScaleFactor: 2 });
        await new Promise((r) => setTimeout(r, 350));

        const mob = await br.evaluate(`(() => {
            const docW = document.documentElement.clientWidth;
            const sheld = document.getElementById('sheld');
            const sendBox = document.getElementById('send_textarea');
            const sr = sheld ? sheld.getBoundingClientRect() : null;
            const tr = sendBox ? sendBox.getBoundingClientRect() : null;
            return {
                docW,
                scrollW: document.documentElement.scrollWidth,
                sheldWidth: sr ? Math.round(sr.width) : 0,
                sendVisible: tr ? (tr.width > 100 && tr.height > 15 && tr.right <= docW + 12) : false,
            };
        })()`);

        await br.setViewport({ width: 1366, height: 900, mobile: false, deviceScaleFactor: 1 });

        // 3. Live DOM rAF streaming smoke + integrated Steady-Read toggle presence (default OFF)
        const liveStream = await br.evaluate(`(async () => {
            const mod = await import('/scripts/st-v8-stream-renderer.js');
            const host = document.createElement('div');
            host.className = 'mes_text';
            host.style.cssText = 'position:fixed;left:-9999px;top:0;width:640px;';
            document.body.appendChild(host);
            const paras = Array.from({ length: 12 }, (_, idx) =>
                'Đoạn ' + (idx + 1) + ': Giang Dật khẽ nhíu mày quan sát đại sảnh Long Môn Khách Sạn, từng làn gió mang hơi cát thổi qua hành lang gỗ lim.');
            const fullText = '<content>\\n' + paras.join('\\n\\n') + '\\n</content>';
            const fmt = (s) => '<p>' + s.replace(/\\n\\n/g, '</p><p>') + '</p>';
            const deltas = [];
            let lastTs = performance.now();
            for (let step = 1; step <= 18; step++) {
                const slice = fullText.slice(0, Math.round((fullText.length * step) / 18));
                mod.renderStreamIncremental({
                    dom: host,
                    messageId: 'bh-live-stream',
                    processedText: slice,
                    isFinal: false,
                    formatFn: fmt,
                    syncFlush: false,
                });
                await new Promise((r) => requestAnimationFrame((now) => {
                    deltas.push(now - lastTs);
                    lastTs = now;
                    r();
                }));
            }
            const blocksBeforeFinal = host.querySelectorAll('.st-v8-stream-block').length;
            const activeBeforeFinal = Boolean(window.__ST_STREAM_ACTIVE__);
            mod.renderStreamIncremental({
                dom: host,
                messageId: 'bh-live-stream',
                processedText: fullText,
                isFinal: true,
                formatFn: fmt,
                syncFlush: false,
            });
            const activeAfterFinal = Boolean(window.__ST_STREAM_ACTIVE__);
            const finalLen = host.textContent.length;
            host.remove();
            deltas.sort((a, b) => a - b);
            const medMs = deltas.length ? +deltas[Math.floor(deltas.length / 2)].toFixed(1) : 0;
            const steadyCb = document.getElementById('st_sb_stream_steady_read');
            return {
                blocksBeforeFinal,
                activeBeforeFinal,
                activeAfterFinal,
                finalLen,
                medMs,
                hasSteadyToggle: Boolean(steadyCb),
                steadyDefaultChecked: steadyCb ? Boolean(steadyCb.checked) : null,
            };
        })()`, 15000);

        const fatal = filterFatalEvents(br.getEvents());

        assert.equal(mob.sendVisible, true, `#send_textarea clipped/hidden on 390x844 mobile (${JSON.stringify(mob)})`);
        assert.ok(mob.sheldWidth <= mob.docW + 16, `#sheld overflowed mobile viewport (${mob.sheldWidth} > ${mob.docW})`);
        assert.ok(liveStream.blocksBeforeFinal >= 3, `Live rAF <content> streaming did not commit incremental blocks (${JSON.stringify(liveStream)})`);
        assert.equal(liveStream.activeBeforeFinal, true, '__ST_STREAM_ACTIVE__ must be true while streaming');
        assert.equal(liveStream.activeAfterFinal, false, '__ST_STREAM_ACTIVE__ must reset to false after isFinal');
        assert.equal(liveStream.hasSteadyToggle, true, 'Missing integrated #st_sb_stream_steady_read toggle in ST-SpeedBoost drawer');
        assert.equal(fatal.js.length, 0, `JS exceptions on mobile/streaming viewport:\n${fatal.js.join('\n')}`);

        return `Mobile 390×844 vừa khung (#sheld=${mob.sheldWidth}px), AI Stream rAF + <content> (${liveStream.blocksBeforeFinal} khối, med=${liveStream.medMs}ms), nút Đứng chữ OK, 0 lỗi JS`;
    },
};
