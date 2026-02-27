const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const mineflayer = require('mineflayer');
const path = require('path');

const app = express();
const server = http.createServer(app);
const io = new Server(server);

app.use(express.static(path.join(__dirname, 'static')));

// Per-socket: Map of botId -> { bot, info, logs }
const sessionBots = new Map();

let botIdCounter = 0;

function createBot(socket, botId, data, isReconnect = false) {
    const { email, serverIp } = data;
    const session = sessionBots.get(socket.id);
    if (!session) return;

    // Kill existing bot with same id if any
    if (session.has(botId)) {
        const entry = session.get(botId);
        if (entry.bot) {
            entry.bot._manualQuit = true;
            try { entry.bot.quit(); } catch (e) { }
        }
    }

    const entry = session.get(botId) || { bot: null, info: data, logs: [] };
    entry.info = data;
    session.set(botId, entry);

    const logMsg = (msg, type) => {
        entry.logs.push({ msg, type });
        if (entry.logs.length > 500) entry.logs.shift();
        socket.emit('botLog', { botId, msg, type });
    };

    if (!isReconnect) {
        logMsg(`Connecting to ${serverIp}...`, 'info');
    } else {
        logMsg(`Reconnecting to ${serverIp}...`, 'warn');
    }

    const botOptions = {
        host: serverIp.split(':')[0],
        port: parseInt(serverIp.split(':')[1]) || 25565,
        username: email,
        version: false,
        auth: 'microsoft',
        hideErrors: false,
        checkTimeoutInterval: 60000,
        onMsaCode: (codeData) => {
            socket.emit('msaCode', {
                botId,
                code: codeData.user_code,
                link: codeData.verification_uri
            });
            logMsg(`Microsoft Auth: Open ${codeData.verification_uri} and enter code ${codeData.user_code}`, 'info');
        }
    };

    try {
        const bot = mineflayer.createBot(botOptions);
        bot._manualQuit = false;
        entry.bot = bot;

        bot._client.on('error', (err) => {
            if (err.message && err.message.includes('Parse error')) return;
        });

        bot.on('login', () => {
            logMsg(`Logged in as ${bot.username}`, 'success');
            socket.emit('botStatus', { botId, status: 'connected', username: bot.username });
            socket.emit('dismissMsa', { botId });
        });

        bot.on('spawn', () => {
            logMsg('Spawned in world. AFK active.', 'success');
            socket.emit('botInfo', {
                botId,
                username: bot.username,
                health: bot.health,
                food: bot.food,
                position: bot.entity ? bot.entity.position : null
            });
        });

        bot.on('health', () => {
            socket.emit('botInfo', {
                botId,
                username: bot.username,
                health: bot.health,
                food: bot.food,
                position: bot.entity ? bot.entity.position : null
            });
        });

        bot.on('messagestr', (message) => {
            logMsg(message, 'chat');
        });

        bot.on('error', (err) => {
            if (err.message && err.message.includes('Parse error')) return;
            if (err.message && err.message.includes('array size is abnormally large')) return;
            logMsg(`Error: ${err.message}`, 'error');
        });

        bot.on('kicked', (reason) => {
            let parsed = reason;
            try {
                const j = JSON.parse(reason);
                parsed = j.text || (j.extra ? j.extra.map(e => e.text).join('') : reason);
            } catch (e) { }
            logMsg(`Kicked: ${parsed}`, 'error');
            socket.emit('botStatus', { botId, status: 'disconnected' });

            if (!bot._manualQuit && session.has(botId)) {
                logMsg('Auto-reconnecting in 5 seconds...', 'warn');
                setTimeout(() => {
                    if (session.has(botId) && !bot._manualQuit) {
                        createBot(socket, botId, data, true);
                    }
                }, 5000);
            }
        });

        bot.on('end', (reason) => {
            if (bot._manualQuit) return;
            logMsg(`Disconnected: ${reason}`, 'error');
            socket.emit('botStatus', { botId, status: 'disconnected' });

            if (session.has(botId)) {
                logMsg('Auto-reconnecting in 5 seconds...', 'warn');
                setTimeout(() => {
                    if (session.has(botId)) {
                        createBot(socket, botId, data, true);
                    }
                }, 5000);
            }
        });

        bot.on('death', () => {
            logMsg('You died! Auto-respawning...', 'warn');
            setTimeout(() => {
                try { bot.respawn(); } catch (e) { }
            }, 1000);
        });

        bot.on('playerJoined', (player) => {
            logMsg(`${player.username} joined`, 'sys');
        });

        bot.on('playerLeft', (player) => {
            logMsg(`${player.username} left`, 'sys');
        });

    } catch (err) {
        logMsg(`Failed to create bot: ${err.message}`, 'error');
    }
}

io.on('connection', (socket) => {
    console.log('[WEB] Client connected:', socket.id);
    sessionBots.set(socket.id, new Map());

    socket.on('addBot', (data) => {
        const botId = 'bot_' + (++botIdCounter);
        const session = sessionBots.get(socket.id);
        session.set(botId, { bot: null, info: data, logs: [] });
        socket.emit('botAdded', { botId, email: data.email, serverIp: data.serverIp });
        createBot(socket, botId, data);
    });

    socket.on('chat', ({ botId, msg }) => {
        const session = sessionBots.get(socket.id);
        if (!session || !session.has(botId)) return;
        const entry = session.get(botId);
        if (entry.bot) {
            try {
                entry.bot.chat(msg);
                const logEntry = { msg: `> ${msg}`, type: 'sent' };
                entry.logs.push(logEntry);
                socket.emit('botLog', { botId, ...logEntry });
            } catch (e) {
                socket.emit('botLog', { botId, msg: `Failed to send: ${e.message}`, type: 'error' });
            }
        }
    });

    socket.on('removeBot', (botId) => {
        const session = sessionBots.get(socket.id);
        if (!session || !session.has(botId)) return;
        const entry = session.get(botId);
        if (entry.bot) {
            entry.bot._manualQuit = true;
            try { entry.bot.quit(); } catch (e) { }
        }
        session.delete(botId);
        socket.emit('botRemoved', { botId });
    });

    socket.on('getLogs', (botId) => {
        const session = sessionBots.get(socket.id);
        if (!session || !session.has(botId)) return;
        const entry = session.get(botId);
        socket.emit('botLogs', { botId, logs: entry.logs });
    });

    socket.on('disconnect', () => {
        console.log('[WEB] Client disconnected:', socket.id);
        const session = sessionBots.get(socket.id);
        if (session) {
            for (const [, entry] of session) {
                if (entry.bot) {
                    entry.bot._manualQuit = true;
                    try { entry.bot.quit(); } catch (e) { }
                }
            }
        }
        sessionBots.delete(socket.id);
    });
});

const PORT = 3000;
server.listen(PORT, () => {
    console.log(`MC Web Console running at http://localhost:${PORT}`);
});
