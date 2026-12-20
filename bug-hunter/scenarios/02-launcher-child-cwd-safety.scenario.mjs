import { execFileSync } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

export default {
    id: '02-launcher-child-cwd-safety',
    title: 'Launcher NODE_OPTIONS không làm sập tiến trình Node con ở thư mục khác',
    group: 'optimizer',
    requiresRealSt: false,
    async run(ctx) {
        const { assert, repoRoot } = ctx;
        const { buildStartFastNodeBat, buildStartFastSh } = await import(
            pathToFileURL(path.join(repoRoot, 'modules/server-ram-policy.mjs')).href
        );

        const bat = buildStartFastNodeBat(8, 4096);
        const sh = buildStartFastSh(4096, 8, { isMac: false, isAndroid: false });

        assert.equal(bat.includes('--import'), false, 'Start-Fast-Node.bat must not inject relative --import into NODE_OPTIONS');
        assert.equal(sh.includes('--import'), false, 'start-fast.sh must not inject relative --import into NODE_OPTIONS');

        const optsMatch = bat.match(/set NODE_OPTIONS=([^\r\n]+)/);
        assert.ok(optsMatch, 'Missing NODE_OPTIONS in Start-Fast-Node.bat');

        const childEnv = {
            ...process.env,
            NODE_ENV: 'production',
            NODE_OPTIONS: optsMatch[1].trim(),
        };
        const out = execFileSync(process.execPath, ['-e', "console.log('CHILD_OK:' + process.cwd())"], {
            cwd: os.tmpdir(),
            env: childEnv,
            encoding: 'utf8',
            timeout: 8000,
        });
        assert.ok(out.includes('CHILD_OK:'), `Unexpected child output: ${out}`);
        return `Node con chạy ở ${os.tmpdir()} an toàn với NODE_OPTIONS="${optsMatch[1].trim()}"`;
    },
};
