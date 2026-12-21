import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

export default {
    id: '05-structural-patcher-real-st-drift',
    title: 'Nhánh dự phòng Structural Patcher vẫn vá trúng khi script.js đổi định dạng/thêm chú thích',
    group: 'optimizer',
    requiresRealSt: false,
    async run(ctx) {
        const { assert, repoRoot } = ctx;
        const { applyOptimizations } = await import(
            pathToFileURL(path.join(repoRoot, 'modules/patcher.mjs')).href
        );

        const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'st-bh-struct-'));
        try {
            fs.writeFileSync(path.join(tmp, 'server.js'), '// st\n');
            fs.writeFileSync(path.join(tmp, 'config.yaml'), 'port: 8000\n');
            fs.mkdirSync(path.join(tmp, 'data/default-user'), { recursive: true });
            fs.writeFileSync(path.join(tmp, 'data/default-user/settings.json'), '{}');
            fs.mkdirSync(path.join(tmp, 'src/endpoints'), { recursive: true });
            fs.mkdirSync(path.join(tmp, 'public'), { recursive: true });

            // Minimal stock chats.js compatible enough so patch_chats_buffer proceeds through script.js
            fs.writeFileSync(path.join(tmp, 'src/endpoints/chats.js'), [
                "import fs from 'node:fs';",
                "import { tryReadFileSync } from '../util.js';",
                'export const router = express.Router();',
                'async function trySaveChat(filePath, data) { return true; }',
                "router.post('/save', (req, res) => {});",
            ].join('\n'));

            // Reformatted ST v1.20+ style script.js ALREADY containing leading `let _stIsChatLoading = false;` & `setCharacterId(undefined)`
            const reformattedScript = [
                'let _stIsChatLoading = false;',
                'async function selectCharacterById(id) {',
                '    try {',
                '        if (  !is_send_press  ) {',
                '            /* ST v1.20 formatting shift */',
                '            setCharacterId(undefined);',
                '            setCharacterName(\'\');',
                '            resetSelectedGroup();',
                '            await clearChat( { clearData: true } );',
                '        }',
                '        _stIsChatLoading = true;',
                '        if (!chat_metadata.integrity) {',
                '            chat_metadata.integrity = uuidv4();',
                '        }',
                '        /* extra comment before getChatResult */',
                '        await   getChatResult( );',
                '    } finally {',
                '        _stIsChatLoading = false;',
                '    }',
                '}',
                'async function saveChat({ chatName, withFileId, force, chatData, metadata } = {}) {',
                '    if (!force && chatData === undefined && (',
                '        (typeof _stIsChatLoading !== \'undefined\' && _stIsChatLoading) ||',
                '        (trimmedChat.length === 0 && !metadata?.integrity)',
                '    )) {',
                '        return;',
                '    }',
                '}',
            ].join('\n');
            fs.writeFileSync(path.join(tmp, 'public/script.js'), reformattedScript, 'utf8');

            await applyOptimizations(tmp, 'default-user', ['patch_chats_buffer'], { isAndroid: false, platform: process.platform });

            const patchedScript = fs.readFileSync(path.join(tmp, 'public/script.js'), 'utf8');
            assert.match(
                patchedScript,
                /await clearChat\(\s*\{\s*clearData:\s*true\s*\}\s*\);\s*setCharacterId\(undefined\);/,
                'Structural fallback for selectCharacterById order did not run!',
            );
            assert.match(
                patchedScript,
                /_stIsChatLoading = false;\s*await getChatResult\(\);/,
                'Structural fallback for pre-getChatResult clear did not run!',
            );
            execFileSync(process.execPath, ['--check', path.join(tmp, 'public/script.js')]);
        } finally {
            try { fs.rmSync(tmp, { recursive: true, force: true }); } catch {}
        }
        return 'Cả 2 fallback cấu trúc trong chats-buffer-client-patch.mjs chạy thật trên script.js đổi định dạng';
    },
};
