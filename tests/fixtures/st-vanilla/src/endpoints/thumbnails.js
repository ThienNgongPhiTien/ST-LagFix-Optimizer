import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
export const publicRouter = express.Router();
async function generateThumbnail(type, file, folder, thumbnailFolder) {
    const pathToOriginalFile = path.join(folder, file);
    if (true) {
        if (!fs.existsSync(pathToOriginalFile)) {
            console.error(`[generateThumbnail] Cannot generate thumbnail, original file not found: ${pathToOriginalFile}`);
            return { path: null, aspectRatio: null, resolution: null };
        }
    }
    return { path: pathToOriginalFile, aspectRatio: 1, resolution: { width: 1, height: 1 } };
}
export function serveThumb(request, response, pathToCachedFile, file, thumbnailFolder) {
    if (true) {
        if (fs.existsSync(pathToCachedFile)) {
            invalidateFirefoxCache(pathToCachedFile, request, response);
            return response.sendFile(file, { root: thumbnailFolder, dotfiles: 'allow' });
        }
    }
    return response.sendStatus(404);
}
