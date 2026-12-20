const TOKEN = process.env.TELEGRAM_BOT_TOKEN;
const API = `https://api.telegram.org/bot${TOKEN}`;

export const enabled = Boolean(TOKEN);

async function call(method, body) {
    const res = await fetch(`${API}/${method}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
    });
    return res.json();
}

export function send(chatId, text, withButton = false) {
    return call("sendMessage", {
        chat_id: chatId,
        text,
        ...(withButton ? { reply_markup: { inline_keyboard: [[{ text: "I am okay", callback_data: "checkin" }]] } } : {}),
    });
}

export function answer(callbackId, text) {
    return call("answerCallbackQuery", { callback_query_id: callbackId, text });
}

export async function poll(handlers) {
    if (!enabled) return;
    let offset = 0;
    for (; ;) {
        try {
            const res = await fetch(`${API}/getUpdates?timeout=30&offset=${offset}`);
            const data = await res.json();
            for (const update of data.result ?? []) {
                offset = update.update_id + 1;
                if (update.message?.text) {
                    await handlers.onMessage(update.message.chat.id, update.message.text.trim());
                } else if (update.callback_query) {
                    await handlers.onCallback(update.callback_query.message.chat.id, update.callback_query.id, update.callback_query.data);
                }
            }
        } catch (err) {
            console.error("telegram poll error:", err.message);
            await new Promise((resolve) => setTimeout(resolve, 5000));
        }
    }
}
