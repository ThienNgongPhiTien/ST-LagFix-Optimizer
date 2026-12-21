/** @deprecated Scheduled for removal in v11.9.0; import leaf patch modules directly. */
import { patchChatsBufferServer } from './chats-buffer-server-patch.mjs';
import { patchChatsBufferClient } from './chats-buffer-client-patch.mjs';
import {
    applyTokenizerCachePatch,
    applyRamCachesPatch,
    applyOpenAiPresetsLazyPatch,
    applyMacros2PerfPatch,
} from './ram-caches-and-tokens-patch.mjs';

export async function applyChatsAndTokensPatches(ctx) {
    const { selected, results, incompatibleFiles } = ctx;
    if (selected.has('patch_chats_buffer')) {
        const r = await patchChatsBufferServer(ctx);
        const rChatClient = await patchChatsBufferClient(ctx);
        if (r.status === 'incompatible') incompatibleFiles.push({ checkId: 'patch_chats_buffer', rel: 'src/endpoints/chats.js', needle: 'getChatInfo' });
        const chatCombinedOk = (r.changed || rChatClient.changed);
        const chatIncompatParts = [];
        if (r.status === 'incompatible') chatIncompatParts.push('src/endpoints/chats.js');
        if (rChatClient.status === 'incompatible') chatIncompatParts.push('public/script.js');
        const chatCombinedFail = (r.status === 'failed'
            ? r.reason
            : (rChatClient.status === 'failed'
                ? rChatClient.reason
                : (chatIncompatParts.length > 0
                    ? `${chatIncompatParts.join(' & ')} không khớp anchor (cấu trúc phiên bản ST khác chuẩn)`
                    : null)));
        results.push({
            id: 'patch_chats_buffer',
            status: chatCombinedFail ? 'failed' : (chatCombinedOk ? 'applied' : 'skipped'),
            message: chatCombinedFail || (chatCombinedOk
                ? 'Đã bật Streaming Load/Save giữ nguyên vẹn (>500 MB) + Gộp lưu chat v9.1.1 + Quét Buffer 1 MB + Hot Chat RAM Cache.'
                : 'chats.js & script.js đã bật tối ưu Streaming >500 MB & Lá chắn an toàn save v9.1.1.'),
        });
    }
    await applyTokenizerCachePatch(ctx);
    await applyRamCachesPatch(ctx);
    await applyOpenAiPresetsLazyPatch(ctx);
    await applyMacros2PerfPatch(ctx);
}
