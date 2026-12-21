/** @deprecated Scheduled for removal in v11.9.0; import leaf patch modules directly. */
import { applyWave8Patches } from './wave-http-boot-patch.mjs';
import { applyWave9And10Patches } from './wave-network-plugin-patch.mjs';

export { applyWave8Patches } from './wave-http-boot-patch.mjs';
export { applyWave9And10Patches } from './wave-network-plugin-patch.mjs';

export async function applyWavePatches(ctx) {
    await applyWave8Patches(ctx);
    await applyWave9And10Patches(ctx);
}
