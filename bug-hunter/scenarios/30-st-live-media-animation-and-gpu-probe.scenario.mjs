export default {
    id: '30-st-live-media-animation-and-gpu-probe',
    title: 'Kiểm tra Ảnh/Avatar tải đủ + CSS Animation không bị đóng băng + Probe GPU WebGL thật',
    group: 'live-browser',
    requiresRealSt: true,
    requiresLiveServer: true,
    requiresBrowser: true,
    timeoutMs: 30000,
    async run(ctx) {
        const { assert, getLiveServer, getBrowser, ensurePageReady, filterFatalEvents } = ctx;
        const srv = await getLiveServer();
        const br = await getBrowser();
        if (!srv || !br) ctx.skip('Thiếu server sống hoặc trình duyệt thật');

        await ensurePageReady(br, srv);
        br.clearEvents();

        const probe = await br.evaluate(`(async () => {
            const isElementShown = (el) => {
                const cs = getComputedStyle(el);
                if (cs.display === 'none' || cs.visibility === 'hidden') return false;
                if (el.offsetParent === null && cs.position !== 'fixed') return false;
                return true;
            };
            // 1. Verify visible local images decoded cleanly (wait briefly for lazy/decoding images)
            const imgs = Array.from(document.querySelectorAll('img')).filter((img) => {
                const src = img.getAttribute('src') || '';
                if (!src || src.startsWith('data:') || /^https?:\\/\\//i.test(src)) return false;
                return isElementShown(img);
            });
            const waitDeadline = Date.now() + 2000;
            while (Date.now() < waitDeadline && imgs.some((img) => isElementShown(img) && !img.complete)) {
                await new Promise((r) => setTimeout(r, 100));
            }
            const brokenImgs = [];
            let checkedImgs = 0;
            for (const img of imgs) {
                if (!isElementShown(img)) continue;
                const src = img.getAttribute('src') || '';
                checkedImgs++;
                if (!img.complete || img.naturalWidth === 0) {
                    brokenImgs.push(src);
                }
            }

            // 2. Verify CSS keyframe animations are not globally frozen (duration=0 / paused)
            const styleEl = document.createElement('style');
            styleEl.textContent = '@keyframes bhSpinProbe { from { transform: rotate(0deg); } to { transform: rotate(360deg); } }';
            document.head.appendChild(styleEl);
            const spinner = document.createElement('div');
            spinner.style.cssText = 'position:fixed;top:-200px;left:-200px;width:20px;height:20px;animation:bhSpinProbe 1s linear infinite;';
            document.body.appendChild(spinner);
            const animStyle = getComputedStyle(spinner);
            const animInfo = {
                name: animStyle.animationName,
                duration: animStyle.animationDuration,
                playState: animStyle.animationPlayState,
                reducedMotion: window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches || false,
            };
            spinner.remove();
            styleEl.remove();

            // 3. WebGL GPU Renderer Probe
            let renderer = 'unavailable';
            let vendor = 'unavailable';
            try {
                const canvas = document.createElement('canvas');
                const gl = canvas.getContext('webgl2') || canvas.getContext('webgl') || canvas.getContext('experimental-webgl');
                if (gl) {
                    const ext = gl.getExtension('WEBGL_debug_renderer_info');
                    renderer = ext ? String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL)) : String(gl.getParameter(gl.RENDERER));
                    vendor = ext ? String(gl.getParameter(ext.UNMASKED_VENDOR_WEBGL)) : String(gl.getParameter(gl.VENDOR));
                    gl.getExtension('WEBGL_lose_context')?.loseContext?.();
                }
            } catch (e) {
                renderer = 'error:' + (e?.message || e);
            }

            return { checkedImgs, brokenImgs, animInfo, renderer, vendor };
        })()`);

        assert.equal(probe.brokenImgs.length, 0, `Broken local images found: ${probe.brokenImgs.slice(0, 5).join(', ')}`);
        assert.notEqual(probe.animInfo.playState, 'paused', `CSS animations globally paused: ${JSON.stringify(probe.animInfo)}`);
        assert.ok(probe.animInfo.name && probe.animInfo.name !== 'none', `CSS animations stripped globally: ${JSON.stringify(probe.animInfo)}`);
        assert.notEqual(probe.animInfo.duration, '0s', `CSS animationDuration forced to 0s: ${JSON.stringify(probe.animInfo)}`);

        const softwareRegex = /SwiftShader|Software|llvmpipe|Microsoft Basic Render/i;
        const isSoftware = softwareRegex.test(probe.renderer);
        ctx.recordPerfMetrics?.({
            gpuRenderer: probe.renderer,
            gpuType: isSoftware ? 'software' : (probe.renderer && probe.renderer !== 'unavailable' ? 'hardware' : 'unknown'),
        });
        assert.equal(
            isSoftware,
            false,
            `Trình duyệt đang chạy Software Rendering thay vì GPU thật! Renderer="${probe.renderer}"`,
        );

        const fatal = filterFatalEvents(br.getEvents());
        assert.equal(fatal.js.length, 0, `JS exceptions during Media/GPU probe:\n${fatal.js.join('\n')}`);

        return `Ảnh OK (${probe.checkedImgs} checked), Animation mượt (${probe.animInfo.duration}/${probe.animInfo.playState}), GPU WebGL="${probe.renderer}"`;
    },
};
