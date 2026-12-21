import { renderTemplate, renderTemplateAsync } from './scripts/templates.js';

let chat = []; let characters = []; let this_chid = 0; let selected_group = null; let chat_metadata = {}; let isChatSaving = false; let isChatLoading = false; let chatLoadFailed = false;

export async function saveChat({ chatName, withMetadata, mesId, force = false, chatData = undefined, newChat = false } = {}) {
    if (chatLoadFailed) {
        return;
    }

    if (areChatSavesPaused) {
        console.warn('saveChat skipped: another character is selected for a moment');
        return;
    }

    if (selected_group) {
        toastr.error(t`Operation was aborted to prevent data corruption.`, t`saveChat called for a group chat`);
        throw new Error('saveChat called for a group chat');
    }

    if (arguments.length > 0 && typeof arguments[0] !== 'object') {
        console.trace('saveChat called with positional arguments. Please use an object instead.');
        [chatName, withMetadata, mesId, force] = arguments;
    }

    const metadata = { ...chat_metadata, ...(withMetadata || {}) };
    const fileName = chatName ?? characters[this_chid]?.chat;
    const characterId = this_chid;
    const chatId = getCurrentChatId();
    const isLoadStarted = watchChatLoads();

    if (!fileName && name2 === neutralCharacterName) {
        // TODO: Do something for a temporary chat with no character.
        return;
    }

    if (!fileName) {
        console.warn('saveChat called without chat_name and no chat file found');
        return;
    }

    // A chat snapshot passed in is saved as given. The chat in memory is incomplete while a chat loads.
    if (isChatLoading && !Array.isArray(chatData)) {
        console.warn('saveChat skipped: the chat is still loading');
        return;
    }

    characters[this_chid].date_last_chat = Date.now();

    const trimmedChat = Array.isArray(chatData)
        ? chatData
        : (mesId !== undefined && mesId >= 0 && mesId < chat.length)
            ? chat.slice(0, Number(mesId) + 1)
            : chat.slice();

    /** @type {ChatHeader} */
    const chatHeader = {
        chat_metadata: metadata,
        user_name: 'unused',
        character_name: 'unused',
    };

    try {
        const saveChatRequest = await compressRequest({
            method: 'POST',
            cache: 'no-cache',
            headers: getRequestHeaders(),
            body: JSON.stringify({
                ch_name: characters[this_chid].name,
                file_name: fileName,
                chat: [chatHeader, ...trimmedChat],
                avatar_url: characters[this_chid].avatar,
                force: force,
                new_chat: newChat,
            }),
        });
        const result = await fetch('/api/chats/save', saveChatRequest);

        if (result.ok) {
            return;
        }

        const errorData = await result.json();
        const isIntegrityError = errorData?.error === 'integrity' && !force;
        if (!isIntegrityError) {
            throw new Error(result.statusText);
        }

        // A new chat is refused when the chat file has messages that were not loaded.
        if (newChat) {
            return await reloadAfterChatLoadError(new Error('A new chat would replace an existing chat file'));
        }

        const popupResult = await Popup.show.input(
            t`ERROR: Chat integrity check failed while saving the file.`,
            t`<p>After you click OK, the page will be reloaded to prevent data corruption.</p>
              <p>To confirm an overwrite (and potentially <b>LOSE YOUR DATA</b>), enter <code>OVERWRITE</code> (in all caps) in the box below before clicking OK.</p>`,
            '',
            { okButton: 'OK', cancelButton: false },
        );

        const forceSaveConfirmed = popupResult === 'OVERWRITE';

        if (!forceSaveConfirmed) {
            console.warn('Chat integrity check failed, and user did not confirm the overwrite. Reloading the page.');
            window.location.reload();
            return;
        }

        // Another chat may have been opened, or this one reloaded, while the popup was up. The retry must not save over it.
        if (this_chid !== characterId || getCurrentChatId() !== chatId || isLoadStarted()) {
            console.warn('The chat changed before the overwrite was confirmed. Reloading the page.');
            window.location.reload();
            return;
        }

        await saveChat({ chatName: fileName, withMetadata: metadata, mesId, force: true, chatData: trimmedChat });
    } catch (error) {
        console.error(error);
        toastr.error(t`Check the server connection and reload the page to prevent data loss.`, t`Chat could not be saved`);
    }
}

export async function getChat() {
    // An open that was overtaken before its load started must not make the newer load look out of date.
    if (selected_group || this_chid === undefined) {
        return;
    }
    const isOutdated = startChatLoad();
    const characterId = this_chid;
    // A load that is answered after the user opened another chat must not fill that chat.
    const isStale = () => isOutdated() || selected_group || this_chid !== characterId;

    let data;
    try {
        await unshallowCharacter(characterId);
        const chatName = characters[characterId].chat;

        const response = await fetch('/api/chats/get', {
            method: 'POST',
            headers: getRequestHeaders(),
            cache: 'no-cache',
            body: JSON.stringify({
                ch_name: characters[characterId].name,
                file_name: chatName,
                avatar_url: characters[characterId].avatar,
            }),
        });

        if (!response.ok) {
            throw new Error('Chat could not be loaded');
        }

        data = await response.json();
    } catch (error) {
        if (isStale()) {
            console.warn('Ignored an error from a chat load that is out of date:', error);
            return;
        }
        return await reloadAfterChatLoadError(error);
    }

    if (isStale()) {
        console.warn('Ignored a chat load that is out of date');
        return;
    }

    try {
        if (Array.isArray(data) && data.length > 0) {
            /** @type {ChatHeader} */
            const chatHeader = data.shift();
            chat_metadata = chatHeader?.chat_metadata ?? {};
            chat.splice(0, chat.length, ...data);
            chat.forEach(ensureMessageMediaIsArray);
        } else {
            // An empty chat file
            chat.splice(0, chat.length);
            chat_metadata = {};
        }
        if (!chat_metadata.integrity) {
            chat_metadata.integrity = uuidv4();
        }
        isChatLoading = false;
        await getChatResult();
        eventSource.emit(event_types.CHAT_LOADED, { detail: { id: this_chid, character: characters[this_chid] } });

        // Focus on the textarea if not already focused on a visible text input
        delay(debounce_timeout.short).then(() => {
            if ($(document.activeElement).is('input:visible, textarea:visible')) {
                return;
            }
            $('#send_textarea').trigger('click').trigger('focus');
        });
    } catch (error) {
        if (isStale()) {
            console.warn('Ignored a display error from a chat load that is out of date:', error);
            return;
        }
        isChatLoading = false;
        await getChatResult();
        console.log(error);
    }
}

export async function clearChat({ clearData = false } = {}) {
    // Before any wait, so that a clear that finishes late can't empty a chat that was opened in the meantime.
    // A load of the chat before that is still running is out of date from here on, and must not fill the chat.
    if (clearData) {
        chat.length = 0;
        isChatLoading = true;
        chatLoadCount++;
    }
    cancelDebouncedChatSave();
    cancelDebouncedMetadataSave();
    closeMessageEditor();
    extension_prompts = {};
    if (is_delete_mode) {
        $('#dialogue_del_mes_cancel').trigger('click');
    }
    //This will also remove non '.mes' elements, e.g. '<div id="show_more_messages">Show more messages</div>'.
    chatElement.children().remove();
    chatElement.removeClass('chat_opened');
    if ($('.zoomed_avatar[forChar]').length) {
        console.debug('saw avatars to remove');
        $('.zoomed_avatar[forChar]').remove();
    } else { console.debug('saw no avatars'); }

    await saveItemizedPrompts(getCurrentChatId());
    itemizedPrompts.length = 0;
}

export async function doNewChat({ deleteCurrentChat = false } = {}) {
    //Make a new chat for selected character
    if ((!selected_group && this_chid == undefined) || menu_type == 'create') {
        return;
    }

    const isOpenOutdated = startChatOpen();

    //Fix it; New chat doesn't create while open create character menu
    await waitUntilCondition(() => !isChatSaving, debounce_timeout.extended, 10);
    if (isOpenOutdated()) {
        return;
    }
    await clearChat({ clearData: true });

    chat_file_for_del = getCurrentChatDetails()?.sessionName;

    // Make it easier to find in backups
    if (deleteCurrentChat) {
        await saveChatConditional();
    }

    if (isOpenOutdated()) {
        return;
    }

    if (selected_group) {
        await createNewGroupChat(selected_group);
        if (deleteCurrentChat) await deleteGroupChat(selected_group, chat_file_for_del, { jumpToNewChat: false }); // don't jump, new chat was already created and jumped to above
    } else {
        //RossAscends: added character name to new chat filenames and replaced Date.now() with humanizedDateTime;
        chat_metadata = {};
        characters[this_chid].chat = `${name2} - ${humanizedDateTime()}`;
        $('#selected_chat_pole').val(characters[this_chid].chat);
        await getChat();
        if (isOpenOutdated()) {
            return;
        }
        await createOrEditCharacter(new CustomEvent('newChat'));
        if (deleteCurrentChat) await delChat(chat_file_for_del + '.jsonl');
    }
}

export async function showMoreMessages(messagesToLoad = null) {
    const firstDisplayedMesId = chatElement.children('.mes').first().attr('mesid');
    let messageId = Number(firstDisplayedMesId);
    let count = messagesToLoad || power_user.chat_truncation || Number.MAX_SAFE_INTEGER;

    // If there are no messages displayed, or the message somehow has no mesid, we default to one higher than last message id,
    // so the first "new" message being shown will be the last available message
    if (isNaN(messageId)) {
        messageId = getLastMessageId() + 1;
    }

    console.debug('Inserting messages before', messageId, 'count', count, 'chat length', chat.length);
    const prevHeight = chatElement.prop('scrollHeight');
    const showMoreButton = $('#show_more_messages');
    const isButtonInView = isElementInViewport(showMoreButton[0]);

    const firstId = clamp(messageId - count, 0, Infinity);
    const messageElements = [];
    chat.slice(firstId, messageId).forEach((message, id) => {
        messageElements.push(updateMessageElement(message, { messageId: firstId + id }));
    });
    // This could be faster: https://developer.mozilla.org/en-US/docs/Web/API/Element/insertAdjacentElement
    // Fallback to chatElement if the button isn't where it's expected to be.
    if (showMoreButton[0]) {
        showMoreButton.after(messageElements);
    } else {
        chatElement.prepend(messageElements);
    }

    refreshSwipeButtons();

    if (firstId === 0) {
        showMoreButton.remove();
    }

    if (isButtonInView) {
        const newHeight = chatElement.prop('scrollHeight');
        chatElement.scrollTop(newHeight - prevHeight);
    }

    applyStylePins();
    await eventSource.emit(event_types.MORE_MESSAGES_LOADED);
}

export async function saveMetadata() {
    return await saveChatConditional();
}

/**
 * Hard ceiling on how long saveChatConditional() will hold the save lock, in ms.
 * Guards against an await inside saveChat() that never settles.
 * @type {number}
 */
const SAVE_CHAT_HARD_TIMEOUT = 60000;

/**
 * Saves the current chat after any save in progress has finished.
 * After a chat failed to load, it saves nothing and never settles, so that the caller doesn't go on with that chat.
 * @param {object} [options] Additional options
 * @param {boolean} [options.newChat] The chat was just started, so it must not replace a chat file that has messages
 */
export async function saveChatConditional({ newChat = false } = {}) {
    const chatId = getCurrentChatId();
    const characterId = this_chid;
    const groupId = selected_group;
    const isSameChat = () => getCurrentChatId() === chatId && this_chid === characterId && selected_group === groupId;
    try {
        // A chat that fails to load ends the wait, since nothing is saved after that.
        await waitUntilCondition(() => !isChatSaving || chatLoadFailed, DEFAULT_SAVE_EDIT_TIMEOUT, 100);
    } catch {
        if (!chatLoadFailed) {
            console.warn('Timeout waiting for chat to save');
            return;
        }
    }

    if (chatLoadFailed) {
        return new Promise(() => { });
    }

    // A save is only for the chat it was asked for. Another chat may have been opened while it waited.
    if (!isSameChat()) {
        return;
    }

    try {
        cancelDebouncedChatSave();

        isChatSaving = true;

        // saveChat() can await a promise that never settles - notably the chat
        // integrity Popup.show.input(), which waits on user input with no timeout.
        // If that never resolves, the finally block below never runs, isChatSaving
        // stays true for the life of the page, and every subsequent call bails out
        // at the guard above and silently returns without saving. Race it so the
        // lock is always released.
        const savePromise = selected_group ? saveGroupChat(selected_group, true, false, newChat) : saveChat({ newChat });
        let saveTimer;
        const saveTimeout = new Promise((_, reject) => {
            saveTimer = setTimeout(() => reject(new Error('saveChat did not settle within the timeout; releasing the save lock')), SAVE_CHAT_HARD_TIMEOUT);
        });
        try {
            await Promise.race([savePromise, saveTimeout]);
        } finally {
            clearTimeout(saveTimer);
        }

        // Save token and prompts cache to IndexedDB storage, but not under another chat or while a chat loads
        if (isSameChat() && !isChatLoading) {
            saveTokenCache();
            saveItemizedPrompts(chatId);
        }
    } catch (error) {
        console.error('Error saving chat', error);
    } finally {
        isChatSaving = false;
    }

    // The save can end in a load error, whose popup can outlast the timeout above.
    if (chatLoadFailed) {
        return new Promise(() => { });
    }
}
