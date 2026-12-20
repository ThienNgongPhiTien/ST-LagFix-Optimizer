import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

function copyTreeFiltered(srcDir, dstDir, skipDirNames = new Set(['node_modules', '.git', '_st_optimizer_backups'])) {
    if (!fs.existsSync(srcDir)) return;
    fs.mkdirSync(dstDir, { recursive: true });
    for (const ent of fs.readdirSync(srcDir, { withFileTypes: true })) {
        if (skipDirNames.has(ent.name)) continue;
        const srcAbs = path.join(srcDir, ent.name);
        const dstAbs = path.join(dstDir, ent.name);
        if (ent.isDirectory()) {
            copyTreeFiltered(srcAbs, dstAbs, skipDirNames);
        } else if (ent.isFile()) {
            fs.copyFileSync(srcAbs, dstAbs);
        }
    }
}

/**
 * Creates a lightweight ephemeral code-only clone of a real SillyTavern workspace (zero heavy chats/media,
 * zero writes back to the real SillyTavern folder).
 */
export function cloneRealStCode(realStPath, { userHandle = 'default-user', tempBaseDir = '' } = {}) {
    const srcRoot = path.resolve(String(realStPath || ''));
    if (!fs.existsSync(path.join(srcRoot, 'server.js'))) {
        throw new Error(`Invalid SillyTavern root: ${srcRoot}`);
    }

    const baseDir = tempBaseDir ? path.resolve(String(tempBaseDir)) : os.tmpdir();
    fs.mkdirSync(baseDir, { recursive: true });
    const tmpRoot = fs.mkdtempSync(path.join(baseDir, 'st-bughunter-clone-'));
    try {
        for (const f of ['server.js', 'package.json', 'config.yaml']) {
            const p = path.join(srcRoot, f);
            if (fs.existsSync(p)) {
                fs.copyFileSync(p, path.join(tmpRoot, f));
            }
        }

        const cfgDst = path.join(tmpRoot, 'config.yaml');
        if (fs.existsSync(cfgDst)) {
            const rawCfg = fs.readFileSync(cfgDst, 'utf8');
            if (/^dataRoot:/m.test(rawCfg)) {
                fs.writeFileSync(cfgDst, rawCfg.replace(/^dataRoot:.*$/m, 'dataRoot: ./data'), 'utf8');
            }
        }

        copyTreeFiltered(path.join(srcRoot, 'src'), path.join(tmpRoot, 'src'));
        copyTreeFiltered(path.join(srcRoot, 'plugins'), path.join(tmpRoot, 'plugins'));

        const pubDst = path.join(tmpRoot, 'public');
        fs.mkdirSync(pubDst, { recursive: true });
        for (const f of ['index.html', 'script.js', 'st-v8-sw.js']) {
            const p = path.join(srcRoot, 'public', f);
            if (fs.existsSync(p)) fs.copyFileSync(p, path.join(pubDst, f));
        }
        copyTreeFiltered(path.join(srcRoot, 'public', 'scripts'), path.join(pubDst, 'scripts'));

        const userDir = path.join(tmpRoot, 'data', userHandle);
        fs.mkdirSync(userDir, { recursive: true });
        const realSettings = path.join(srcRoot, 'data', userHandle, 'settings.json');
        if (fs.existsSync(realSettings) && fs.statSync(realSettings).size <= 128 * 1024 * 1024) {
            fs.copyFileSync(realSettings, path.join(userDir, 'settings.json'));
        } else {
            fs.writeFileSync(
                path.join(userDir, 'settings.json'),
                JSON.stringify({ power_user: {}, extension_settings: { disabledExtensions: [] } }),
                'utf8',
            );
        }

        return {
            root: tmpRoot,
            cleanup() {
                try { fs.rmSync(tmpRoot, { recursive: true, force: true, maxRetries: 3, retryDelay: 150 }); } catch {}
            },
        };
    } catch (err) {
        try { fs.rmSync(tmpRoot, { recursive: true, force: true, maxRetries: 3, retryDelay: 150 }); } catch {}
        throw err;
    }
}
