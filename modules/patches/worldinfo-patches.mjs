/** @deprecated Scheduled for removal in v11.9.0; import leaf patch modules directly. */
import { patchWorldInfoServer } from './worldinfo-server-patch.mjs';
import { patchWorldInfoClient } from './worldinfo-client-patch.mjs';

export async function applyWorldInfoPatches(ctx) {
    const { selected, results, incompatibleFiles } = ctx;
    if (selected.has('patch_worldinfo_perf')) {
        const rSrv = await patchWorldInfoServer(ctx);
        const wiServerReady = rSrv.changed || rSrv.status === 'already_applied';
        if (rSrv.status === 'incompatible') incompatibleFiles.push({ checkId: 'patch_worldinfo_perf', rel: 'src/endpoints/worldinfo.js', needle: 'Router' });
        const rCli = await patchWorldInfoClient(ctx, wiServerReady);
        const failed = [rSrv, rCli].find(r => r.status === 'failed');
        if (rCli.status === 'incompatible') incompatibleFiles.push({ checkId: 'patch_worldinfo_perf', rel: 'public/scripts/world-info.js', needle: 'worldInfoCache / displayWorldEntries' });
        if (failed) results.push({ id: 'patch_worldinfo_perf', status: 'failed', message: failed.reason });
        else if (rSrv.changed || rCli.changed) results.push({ id: 'patch_worldinfo_perf', status: 'applied', message: 'Đã vá World Info v6.3.0: Aho-Corasick O(Haystack) + Chống tải trùng song song loadWorldInfo() + Fast Clone & Cache Hash getSortedEntries() + Tách warmup + Quiet Hot-Loop Log + Virtualizer v4.7.' });
        else if (rSrv.status === 'incompatible' || rCli.status === 'incompatible') results.push({ id: 'patch_worldinfo_perf', status: 'incompatible', message: 'Phiên bản World Info khác chuẩn — cần đưa về bản gốc ST hoặc dùng nút Cài lại sạch.' });
        else results.push({ id: 'patch_worldinfo_perf', status: 'skipped', message: 'World Info đã được cập nhật lên bản tối ưu mới nhất sẵn rồi.' });
    }
}
