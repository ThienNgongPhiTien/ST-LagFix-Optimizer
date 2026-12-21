import fs from 'node:fs';
export async function readFirstLine(filePath) {
    return fs.existsSync(filePath) ? fs.readFileSync(filePath, 'utf8').split('\n')[0] : '';
}
