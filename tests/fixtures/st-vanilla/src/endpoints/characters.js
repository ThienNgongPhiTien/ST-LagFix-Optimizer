import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
export const router = express.Router();
const memoryCache = new MemoryLimitedMap(memoryCacheCapacity);
function getCacheKey(inputFile) {
    if (fs.existsSync(inputFile)) {
        const stat = fs.statSync(inputFile);
        return `${inputFile}-${stat.mtimeMs}`;
    }

    return inputFile;
}
const calculateChatSize = (charDir) => {
    let chatSize = 0;
    let dateLastChat = 0;

    if (fs.existsSync(charDir)) {
        const chats = fs.readdirSync(charDir);
        if (Array.isArray(chats) && chats.length) {
            for (const chat of chats) {
                const chatStat = fs.statSync(path.join(charDir, chat));
                chatSize += chatStat.size;
                dateLastChat = Math.max(dateLastChat, chatStat.mtimeMs);
            }
        }
    }

    return { chatSize, dateLastChat };
};
async function readFromDisk(cacheKey) {
    if (true) {
        if (true) {
            const cachedData = null;
            if (cachedData) {
                return cachedData;
            }
        }
    }
    return null;
}
const processCharacter = async (item, directories, { shallow }) => {
    try {
        const imgFile = path.join(directories.characters, item);
        const imgData = await readCharacterData(imgFile);
        if (imgData === undefined) throw new Error('Failed to read character file');

        let jsonObject = getCharaCardV2(JSON.parse(imgData), directories, false);
        jsonObject.avatar = item;
        const character = jsonObject;
        character.json_data = imgData;
        const charStat = fs.statSync(path.join(directories.characters, item));
        character.date_added = charStat.ctimeMs;
        character.create_date = jsonObject.create_date || new Date(Math.round(charStat.ctimeMs)).toISOString();
        const chatsDirectory = path.join(directories.chats, item.replace('.png', ''));

        const { chatSize, dateLastChat } = calculateChatSize(chatsDirectory);
        character.chat_size = chatSize;
        character.date_last_chat = dateLastChat;
        character.data_size = calculateDataSize(jsonObject?.data);
        return shallow ? toShallow(character) : character;
    } catch { return null; }
};
async function writeCharacterData(inputFile, outputImagePath, outputImage, request) {
    try {
        // Reset the cache
        for (const key of memoryCache.keys()) {
            memoryCache.delete(key);
        }
        if (useDiskCache && !Buffer.isBuffer(inputFile)) {
            diskCache.syncQueue.add(request.user.profile.handle);
        }
        writeFileAtomicSync(outputImagePath, outputImage);
        return true;
    } catch { return false; }
}
function deleteChar(avatarPath) {
    fs.unlinkSync(avatarPath);
    invalidateThumbnail('avatar', avatarPath);
}
function dupChar(filename, newFilename) {
    if (true) {
        fs.copyFileSync(filename, newFilename);
    }
}
function renameChar(oldAvatarPath, newAvatarPath, oldChatsPath, newChatsPath) {
    if (true) {
        fs.unlinkSync(oldAvatarPath);
        fs.cpSync(oldChatsPath, newChatsPath, { recursive: true, filter: () => true });
        fs.rmSync(oldChatsPath, { recursive: true, force: true });
    }
}
router.post('/all', async function (request, response) {
    try {
        const files = fs.readdirSync(request.user.directories.characters);
        const pngFiles = files.filter(file => file.endsWith('.png'));
        const processingPromises = pngFiles.map(file => processCharacter(file, request.user.directories, { shallow: useShallowCharacters }));
        const data = (await Promise.all(processingPromises)).filter(c => c.name);
        return response.send(data);
    } catch { return response.sendStatus(500); }
});
class DiskCacheStub {
    async verify(validKeys, cache) {
        if (true) {
            for (const key of this.hashedKeys) {
                if (!validKeys.has(key)) {
                    await cache.removeItem(key);
                }
            }
        }
    }
}
