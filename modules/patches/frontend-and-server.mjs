/** @deprecated Scheduled for removal in v11.9.0; import leaf patch modules directly. */
import { applyFrontendRenderPatch } from './frontend-render-patch.mjs';
import { applyServerMiscPatch, applyExtFetchHooksPatch } from './server-misc-patch.mjs';
import { applySqliteIndexPatch } from './sqlite-index-patch.mjs';

export async function applyFrontendAndServerPatches(ctx) {
    await applyFrontendRenderPatch(ctx);
    await applyServerMiscPatch(ctx);
    await applyExtFetchHooksPatch(ctx);
    await applySqliteIndexPatch(ctx);
}
