// @ts-check
/**
 * @typedef {object} PerfMetricsInput
 * @property {number} [bootMs]
 * @property {number} [scrollFpsMed]
 * @property {number} [medFrameMs]
 * @property {number} [p95FrameMs]
 * @property {number} [tbtMs]
 * @property {number} [longTaskCount]
 * @property {number} [heapMB]
 * @property {number} [domNodes]
 * @property {string} [gpuType]
 */

export const GLOSSARY_TERMS = [
    {
        id: 'fps',
        term: 'FPS (Khung hình / giây)',
        shortTitle: 'Độ mượt chuyển động',
        category: 'perf',
        meaning: 'Số khung hình trình duyệt vẽ được mỗi giây khi bạn cuộn chuột hoặc mở bảng.',
        analogy: 'Giống như số tấm hình chiếu liên tiếp trong 1 giây của phim hoạt hình: càng nhiều hình thì chuyển động càng trơn.',
        goodRange: '≥ 60 FPS (màn 120Hz trở lên đạt ≥ 90–120 FPS là siêu mượt).',
        warnRange: '< 45 FPS (dưới 30 FPS là mắt thấy khựng/giật rõ rệt).',
        howToFix: 'Bật tăng tốc GPU trong trình duyệt, bật Scroll-Aware + Virtual Regex/CharList trong ST-LagFix và tắt bớt extension nặng ít dùng.',
    },
    {
        id: 'frame_time',
        term: 'Frame Time (ms/khung)',
        shortTitle: 'Thời gian vẽ 1 khung hình',
        category: 'perf',
        meaning: 'Thời gian tính bằng mili-giây để trình duyệt xử lý và vẽ xong 1 khung hình. Med là mức trung bình, P95/Max là cú khựng nặng nhất.',
        analogy: 'Nếu FPS là tốc độ xe (km/h), thì Frame Time là thời gian vượt qua 1 ổ gà — chỉ cần 1 khung bị khựng 150ms là tay cuộn thấy sượng ngay.',
        goodRange: '≤ 16.7 ms (chuẩn 60 FPS) hoặc ≤ 8.3 ms (chuẩn 120 FPS).',
        warnRange: '> 33 ms ở P95 hoặc cú giật Max > 100 ms.',
        howToFix: 'Dùng chế độ Đóng băng iframe ngoài khung nhìn + Chặn Popper ẩn + Virtualizer danh sách của ST-LagFix.',
    },
    {
        id: 'long_task',
        term: 'Long Task (Tác vụ dài > 50ms)',
        shortTitle: 'Lúc trình duyệt bị "đơ nhịp"',
        category: 'perf',
        meaning: 'Mỗi tác vụ JavaScript chạy liên tục quá 50 mili-giây làm trình duyệt không thể bấm nút hay cuộn chuột xen vào được.',
        analogy: 'Giống thu ngân tính một hóa đơn quá dài khiến cả hàng người phía sau phải đứng đợi.',
        goodRange: '0–2 lần ngắn trong lúc mở thẻ / cuộn.',
        warnRange: 'Nhiều lần > 100 ms hoặc 1 lần > 500 ms.',
        howToFix: 'Bật cắt nhịp Save Settings / Stream tăng dần O(T) và giãn nhịp Extension lúc chuyển thẻ.',
    },
    {
        id: 'tbt',
        term: 'TBT (Tổng thời gian đơ luồng chính)',
        shortTitle: 'Tổng thời gian bị nghẽn bấm không ăn',
        category: 'perf',
        meaning: 'Tổng phần thời gian vượt quá 50ms của tất cả Long Task cộng lại trong một thao tác (ví dụ lúc mở thẻ hoặc cuộn).',
        analogy: 'Tổng số giây bạn bấm chuột mà màn hình chưa kịp phản hồi ngay.',
        goodRange: '≤ 50 ms (bấm là ăn liền), ≤ 150 ms là ổn.',
        warnRange: '> 300 ms (bắt đầu thấy trễ rõ khi chuyển thẻ hoặc cuộn).',
        howToFix: 'Giảm số tin nhắn nạp cùng lúc, bật Aho-Corasick World Info và Batch Tokenizer.',
    },
    {
        id: 'boot_ms',
        term: 'Boot Time (Thời gian mở SillyTavern)',
        shortTitle: 'Độ nhanh khi mở web lần đầu',
        category: 'perf',
        meaning: 'Tổng thời gian từ lúc mở trang SillyTavern cho đến khi tải xong danh sách thẻ, cài đặt và khung chat sẵn sàng bấm được.',
        analogy: 'Thời gian chờ từ lúc mở app cho đến khi vào được màn hình chính.',
        goodRange: '≤ 3,000 ms (3 giây) trên máy cài ít ext, ≤ 6,000 ms với máy 30+ extension.',
        warnRange: '> 9,000 ms (9 giây) là quá chậm.',
        howToFix: 'Bật Extension Manifest Bundle + Nạp Extension song song + Service Worker Cache + Lazy OpenAI Settings.',
    },
    {
        id: 'js_heap',
        term: 'JS Heap (RAM trình duyệt đang dùng)',
        shortTitle: 'Lượng RAM tab SillyTavern ngốn',
        category: 'perf',
        meaning: 'Lượng bộ nhớ (MB) mà JavaScript của tab SillyTavern đang giữ cho tin nhắn, biến MVU, ảnh và extension.',
        analogy: 'Diện tích mặt bàn làm việc đang bày đồ: càng đầy thì máy càng dễ chậm hoặc văng trắng tab (Out Of Memory).',
        goodRange: '150–650 MB tùy số Extension và kích thước Save.',
        warnRange: '> 900 MB hoặc tăng vọt không giảm sau mỗi lần đổi thẻ; > 1,500 MB rất dễ tràn RAM tab Chrome.',
        howToFix: 'Gộp biến trùng (Variables Interning), chuyển ảnh Base64 sang Blob LRU, hoặc tách/làm sạch file Save quá 100 MB.',
    },
    {
        id: 'dom_nodes',
        term: 'DOM Nodes (Số thành phần giao diện)',
        shortTitle: 'Độ cồng kềnh của màn hình web',
        category: 'perf',
        meaning: 'Tổng số thẻ HTML mà trình duyệt đang phải quản lý trong trang hiện tại (khung chat, menu cài đặt, bảng World Info, Regex...).',
        analogy: 'Số món đồ nội thất trong một căn phòng: quá nhiều đồ thì mỗi lần dọn dẹp hay kéo màn đều nặng nề.',
        goodRange: '≤ 20,000 nodes.',
        warnRange: '> 35,000 nodes (mỗi thao tác đổi giao diện rất dễ lag).',
        howToFix: 'Bật Virtualizer (chỉ dựng phần đang nhìn thấy) cho khung chat, Tab Regex, Worldbook Editor và cô lập ngăn đóng ẩn.',
    },
    {
        id: 'iframes',
        term: 'Iframes (Cửa sổ con nhúng trong trang)',
        shortTitle: 'Số khung phụ đang chạy ngầm',
        category: 'perf',
        meaning: 'Các trang web con nhúng bên trong SillyTavern (thường dùng cho thẻ trạng thái MVU, TavernHelper script nền hoặc giao diện nhúng trong chat).',
        analogy: 'Mở nhiều màn hình TV nhỏ bên trong một TV lớn.',
        goodRange: 'Số lượng ổn định khi chuyển qua lại giữa các thẻ (không phình dần).',
        warnRange: 'Tăng thêm > 15 iframe sau mỗi vòng chuyển thẻ (dấu hiệu rò rỉ iframe mồ côi chưa được dọn).',
        howToFix: 'Bật Safe Offscreen Iframe Hibernation & Switch Cleanup để chỉ ngủ đông khung ngoài màn hình mà không làm hỏng script nền.',
    },
    {
        id: 'gpu_webgl',
        term: 'GPU WebGL (Bộ xử lý đồ họa trình duyệt)',
        shortTitle: 'Trình duyệt có đang dùng card đồ họa thật không',
        category: 'browser',
        meaning: 'Tên chip đồ họa thật mà Chrome/Edge đang dùng để vẽ giao diện. Nếu hiện NVIDIA/AMD/Intel là tốt; nếu hiện SwiftShader/Software Rendering là bị tụt về CPU vẽ thay rất lag.',
        analogy: 'Nhờ đầu bếp chuyên nghiệp (GPU) hay tự làm mọi việc bằng tay (CPU).',
        goodRange: 'Hiện đúng tên GPU rời (NVIDIA/AMD) hoặc GPU tích hợp Intel/Apple hợp lệ.',
        warnRange: 'Hiện SwiftShader, llvmpipe, Software Rendering hoặc Microsoft Basic Render Driver.',
        howToFix: 'Bật Hardware Acceleration trong cài đặt trình duyệt hoặc bấm nút Ép chạy GPU rời trong ST-LagFix.',
    },
    {
        id: 'delta_patch',
        term: 'Delta-Patch (Lưu chỉ phần thay đổi)',
        shortTitle: 'Chỉ gửi phần vừa sửa thay vì cả file 25MB',
        category: 'optimizer',
        meaning: 'Khi bạn sửa 1 cài đặt nhỏ, thay vì đóng gói và gửi lại toàn bộ file settings.json 25 MB, ST-LagFix chỉ gửi đúng mục vừa thay đổi.',
        analogy: 'Sửa 1 trang sách rồi chỉ in lại đúng trang đó, không in lại cả cuốn từ điển.',
        goodRange: 'Hoạt động tự động, F5 lại vẫn giữ nguyên 100% thay đổi.',
        warnRange: 'Nếu server lỗi hoặc cấu trúc đổi lớn sẽ tự động lùi về lưu đầy đủ an toàn (không bao giờ mất setting).',
        howToFix: 'Kiểm tra bằng bài 23 & 29 trong Bug Hunter.',
    },
    {
        id: 'service_worker',
        term: 'Service Worker Cache (Bộ nhớ đệm tệp tĩnh)',
        shortTitle: 'Lưu sẵn thư viện nặng trên máy để mở lại cực nhanh',
        category: 'optimizer',
        meaning: 'Trình duyệt giữ sẵn thư viện nặng (/lib.js, font, ảnh) ở máy để khi bấm F5 không phải tải lại 250 tệp từ đầu — riêng tệp cốt lõi /script.js và script tối ưu luôn tải bản mới.',
        analogy: 'Để sẵn nguyên liệu hay dùng ngay trên bàn bếp thay vì mỗi lần nấu lại chạy ra chợ.',
        goodRange: '0 tệp lõi (/script.js, st-v8-*, st-v9-*) bị cache cũ đè lên.',
        warnRange: 'Nếu có tệp lõi bị kẹt bản cũ sau khi nâng cấp tool.',
        howToFix: 'Chạy lại áp dụng bản mới hoặc bấm Ctrl+Shift+R / Xóa cache Service Worker.',
    },
    {
        id: 'zstd',
        term: 'Nén Zstd qua LAN / Điện thoại',
        shortTitle: 'Nén dữ liệu siêu nhanh khi chơi trên điện thoại qua Wi-Fi',
        category: 'optimizer',
        meaning: 'Khi mở SillyTavern từ máy khác hoặc điện thoại qua mạng LAN, server tự nén JSON/HTML bằng Zstd giúp nhẹ hơn ~3–4 lần và nhanh hơn Gzip nhiều lần.',
        analogy: 'Hút chân không hành lý trước khi gửi qua Wi-Fi.',
        goodRange: 'Trên localhost tắt nén để không tốn CPU; qua LAN tự trả Content-Encoding: zstd.',
        warnRange: 'Nếu dùng Node quá cũ chưa có zlib.zstdCompress sẽ tự lùi về Gzip.',
        howToFix: 'Dùng Node 22.15+ / Node 26 đi kèm hoặc bộ tăng tốc mạng LAN trong ST-LagFix.',
    },
    {
        id: 'regression_diff',
        term: 'Regression Diff (So sánh Trước / Sau)',
        shortTitle: 'Phát hiện cái gì mới bị hỏng sau khi cập nhật',
        category: 'bughunter',
        meaning: 'So sánh lần chạy Bug Hunter hiện tại với mốc trước đó: chỉ ra bài nào từ ĐẠT chuyển sang LỖI (Regression), bài nào đã được sửa xong, và FPS/RAM tăng giảm bao nhiêu.',
        analogy: 'Khám sức khỏe tổng quát định kỳ rồi đối chiếu ngay với hồ sơ tháng trước.',
        goodRange: '0 Regression, FPS không tụt, RAM ổn định.',
        warnRange: 'Có bất kỳ kịch bản nào đổi từ ĐẠT → LỖI hoặc FPS tụt > 20%.',
        howToFix: 'Xem chi tiết lỗi ở bài bị Regression và nút Gợi ý sửa ngay bên dưới.',
    },
    {
        id: 'permanent_backup',
        term: 'Backup Vĩnh Viễn (_st_permanent_backups)',
        shortTitle: 'Két sắt lưu dự phòng không bao giờ tự xóa',
        category: 'bughunter',
        meaning: 'Kho sao lưu settings, config, secrets và Save/Worldbook/Preset gần nhất (mặc định tối đa 500 MB hoặc tùy chỉnh/không giới hạn) trước khi sửa file hay test.',
        analogy: 'Két sắt khóa riêng: không một nút dọn dẹp hay công cụ nào được phép tự xóa nếu chính bạn chưa bấm Xóa + Xác nhận.',
        goodRange: 'Luôn có ít nhất 1 mốc gần nhất trước mọi lần nâng cấp lớn.',
        warnRange: 'Chú ý dung lượng ổ cứng nếu đặt trần 0 (Không giới hạn).',
        howToFix: 'Khôi phục 1 chạm ngay trong bảng Kho Backup Vĩnh Viễn nếu muốn quay lại trạng thái cũ.',
    },
    {
        id: 'sandbox_dataroot',
        term: 'Sandbox --dataRoot (Phòng thử nghiệm cách ly)',
        shortTitle: 'Môi trường test riêng không chạm vào dữ liệu thật của bạn',
        category: 'bughunter',
        meaning: 'Bug Hunter nhân bản SillyTavern ra thư mục tạm (%TEMP%) rồi chạy mọi thao tác nhập/xóa/phá trên bản sao đó. Dữ liệu thật trong thư mục data/ của bạn được khóa bảo vệ 100%.',
        analogy: 'Thử nghiệm trên nhà mô hình trước khi sửa vào nhà thật.',
        goodRange: 'Luôn bật mặc định ở mọi kịch bản Bug Hunter (có khóa chặn ghi vào data/ thật).',
        warnRange: 'Không chạy song song khi máy sắp hết ổ C (%TEMP%).',
        howToFix: 'Tất cả kịch bản đều tự dọn sạch thư mục tạm sau khi chạy xong.',
    },
];

/**
 * @param {PerfMetricsInput | null} [perf]
 * @returns {{ grade: string, label: string, metrics: Record<string, { status: string, detail: string }> }}
 */
export function gradePerformanceMetrics(perf = null) {
    if (!perf || typeof perf !== 'object') {
        return { grade: 'unknown', label: 'Chưa đo', metrics: {} };
    }
    /** @type {Record<string, { status: string, detail: string }>} */
    const metrics = {};
    let failCount = 0;
    let warnCount = 0;

    const record = (key, status, detail = '') => {
        metrics[key] = { status, detail };
        if (status === 'fail') failCount++;
        else if (status === 'warn') warnCount++;
    };

    if (typeof perf.bootMs === 'number') {
        record('bootMs', perf.bootMs <= 6000 ? 'pass' : (perf.bootMs <= 10000 ? 'warn' : 'fail'), `${perf.bootMs} ms`);
    }
    if (typeof perf.scrollFpsMed === 'number') {
        record('scrollFpsMed', perf.scrollFpsMed >= 55 ? 'pass' : (perf.scrollFpsMed >= 35 ? 'warn' : 'fail'), `${perf.scrollFpsMed} FPS`);
    }
    if (typeof perf.medFrameMs === 'number') {
        record('medFrameMs', perf.medFrameMs <= 18 ? 'pass' : (perf.medFrameMs <= 33 ? 'warn' : 'fail'), `${perf.medFrameMs} ms`);
    }
    if (typeof perf.p95FrameMs === 'number') {
        record('p95FrameMs', perf.p95FrameMs <= 34 ? 'pass' : (perf.p95FrameMs <= 90 ? 'warn' : 'fail'), `${perf.p95FrameMs} ms`);
    }
    if (typeof perf.tbtMs === 'number') {
        record('tbtMs', perf.tbtMs <= 150 ? 'pass' : (perf.tbtMs <= 350 ? 'warn' : 'fail'), `${perf.tbtMs} ms`);
    }
    if (typeof perf.heapMB === 'number') {
        record('heapMB', perf.heapMB <= 800 ? 'pass' : (perf.heapMB <= 1300 ? 'warn' : 'fail'), `${perf.heapMB} MB`);
    }
    if (typeof perf.domNodes === 'number') {
        record('domNodes', perf.domNodes <= 28000 ? 'pass' : (perf.domNodes <= 45000 ? 'warn' : 'fail'), `${perf.domNodes}`);
    }
    if (perf.gpuType) {
        const gStatus = perf.gpuType === 'software' ? 'fail' : (perf.gpuType === 'hardware' ? 'pass' : 'warn');
        record('gpuType', gStatus, perf.gpuType);
    }

    let grade = 'good';
    let label = 'Ổn định & Mượt';
    if (failCount > 0) {
        grade = 'poor';
        label = 'Có điểm nghẽn nặng';
    } else if (warnCount >= 2) {
        grade = 'warn';
        label = 'Hơi nặng / Cần tối ưu nhẹ';
    } else if (
        typeof perf.scrollFpsMed === 'number' && perf.scrollFpsMed >= 90 &&
        (perf.tbtMs === undefined || perf.tbtMs <= 120) &&
        perf.gpuType !== 'software'
    ) {
        grade = 'excellent';
        label = 'Siêu mượt (100+ FPS)';
    }

    return { grade, label, metrics };
}

/**
 * @param {{ perfMetrics?: PerfMetricsInput | null, results?: Array<Record<string, any>> }} [report]
 * @returns {Array<Record<string, any>>}
 */
export function buildAutoFixSuggestions(report = {}) {
    const suggestions = [];
    const perf = report.perfMetrics || null;
    const results = Array.isArray(report.results) ? report.results : [];
    const failedById = new Map(results.filter((r) => r && r.status === 'fail').map((r) => [r.id, r]));

    if (perf?.gpuType === 'software' || failedById.has('30-st-live-media-animation-and-gpu-probe')) {
        suggestions.push({
            severity: 'critical',
            title: 'Trình duyệt đang dùng Software Rendering (không có tăng tốc GPU)',
            reason: 'Chrome/Edge đang vẽ toàn bộ giao diện bằng CPU nên cuộn chat và hiệu ứng sẽ cực kỳ giật.',
            action: 'Mở ST-LagFix Optimizer → Kiểm tra mục "Trình duyệt & Tương thích CPU/GPU", bật Hardware Acceleration trong trình duyệt hoặc bấm "Ép chạy GPU rời".',
            optimizerOptionId: 'gpu_preference',
        });
    }

    if (typeof perf?.scrollFpsMed === 'number' && perf.scrollFpsMed < 45) {
        suggestions.push({
            severity: 'warn',
            title: `Tốc độ cuộn chat đang thấp (${perf.scrollFpsMed} FPS)`,
            reason: `Thời gian vẽ trung bình (${perf.medFrameMs ?? '?'} ms/khung) cao hơn ngưỡng 22ms — thường do chat quá dài, có nhiều iframe hoặc trình duyệt đang bị giới hạn.`,
            action: 'Mở ST-LagFix Optimizer → Bật trọn bộ "ST-SpeedBoost & Virtualizer" (nạp giãn tin nhắn, ngủ đông iframe ngoài màn hình, ẩn nútpopper dư).',
            optimizerOptionId: 'opt_mobile_boost_ext',
        });
    }

    if (typeof perf?.tbtMs === 'number' && perf.tbtMs > 300) {
        suggestions.push({
            severity: 'warn',
            title: `Luồng chính bị đơ nhịp cao (TBT ${perf.tbtMs} ms, ${perf.longTaskCount || 0} Long Tasks)`,
            reason: 'Một số tác vụ nặng (tính token, quét Worldbook hoặc plugin extension) đang chạy dồn trong 1 lượt khiến thao tác bấm/cuộn bị sượng.',
            action: 'Trong ST-LagFix Optimizer, bảo đảm đã bật Aho-Corasick World Info, Batch Tokenizer và Tách nhịp CHAT_CHANGED.',
            optimizerOptionId: 'patch_v10_server_plugin',
        });
    }

    const hasOomWarning = results.some((r) => /OOM|tràn RAM/i.test(String(r?.message || '')));
    if ((typeof perf?.heapMB === 'number' && perf.heapMB > 900) || hasOomWarning || failedById.has('31-st-live-memory-leak-and-orphan-iframe-stress')) {
        suggestions.push({
            severity: hasOomWarning ? 'critical' : 'warn',
            title: 'RAM trình duyệt cao hoặc có dấu hiệu phình bộ nhớ Save',
            reason: hasOomWarning
                ? 'Có ít nhất 1 thẻ/save cực nặng (100+ MB metadata hoặc ảnh Base64) khiến tab Chrome dễ tràn RAM.'
                : `Tab đang dùng ${perf?.heapMB || '?'} MB JS Heap.`,
            action: 'Dùng công cụ Dọn Rác Save / Tách Media Base64 trong ST-LagFix (tự sao lưu Backup Vĩnh Viễn trước khi dọn), hoặc giảm số tin nhắn hiển thị cùng lúc.',
            optimizerOptionId: 'opt_chat_cleaner',
        });
    }

    for (const [id, r] of failedById.entries()) {
        if (id.includes('save') || id.includes('settings') || id.includes('preset')) {
            suggestions.push({
                severity: 'critical',
                title: `Phát hiện lỗi bảo toàn dữ liệu / lưu cài đặt ở bài "${r.id}"`,
                reason: r.message || 'Thao tác lưu/đọc lại sau F5 không khớp.',
                action: 'Chưa nên chỉnh sửa Save thật vội — hãy mở mục Kho Backup Vĩnh Viễn để chắc chắn đã có bản sao lưu mới nhất rồi kiểm tra lại bản vá Save/Delta-Patch.',
                optimizerOptionId: 'patch_v10_server_plugin',
            });
        } else if (id.includes('extension') || id.includes('tavernhelper')) {
            suggestions.push({
                severity: 'warn',
                title: `Có trục trặc ở vòng đời Extension / Script ("${r.id}")`,
                reason: r.message || 'Kiểm tra mở/cài/cập nhật/xóa extension hoặc script bị lỗi.',
                action: 'Kiểm tra lại danh sách Extension đang bật ở bảng chi tiết và thử chạy chế độ "SillyTavern Trống (0 Extension)" để xác định xem lỗi do lõi ST hay do extension bên thứ ba.',
                optimizerOptionId: null,
            });
        } else if (id.includes('regex') || id.includes('card') || id.includes('lorebook') || id.includes('persona')) {
            suggestions.push({
                severity: 'warn',
                title: `Lỗi thao tác giao diện UI ở bài "${r.id}"`,
                reason: r.message || 'Nút/form trên giao diện SillyTavern chưa phản hồi hoặc lưu đúng sau khi F5.',
                action: 'Xem ảnh chụp màn hình đính kèm ngay tại dòng lỗi đó để kiểm tra nút bị che khuất hoặc xung đột CSS với giao diện đang dùng.',
                optimizerOptionId: null,
            });
        }
    }

    if (suggestions.length === 0) {
        suggestions.push({
            severity: 'info',
            title: 'Hệ thống đang hoạt động sạch lỗi và mượt mà',
            reason: typeof perf?.scrollFpsMed === 'number'
                ? `Mọi kịch bản đều ĐẠT (${perf.scrollFpsMed} FPS, TBT ${perf.tbtMs ?? 0} ms, RAM ${perf.heapMB ?? '?'} MB).`
                : 'Toàn bộ kịch bản đã chạy vượt qua không phát hiện lỗi.',
            action: 'Bạn có thể yên tâm sử dụng SillyTavern bình thường. Nhớ giữ ít nhất 1 mốc Backup Vĩnh Viễn trước khi cập nhật ST phiên bản mới.',
            optimizerOptionId: null,
        });
    }

    return suggestions;
}
