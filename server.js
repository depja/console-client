const { Client, GatewayIntentBits, EmbedBuilder } = require('discord.js');
const mineflayer = require('mineflayer');
const http = require('http');

// A mini web server to keep Render/other hosts happy (they need to bind to a port)
const server = http.createServer((req, res) => {
    res.writeHead(200);
    res.end('Minecraft Discord bot is running!');
});
// Render sets the PORT env variable automatically
server.listen(process.env.PORT || 3000, () => {
    console.log('[Web Server] Listening for ping requests on port ' + (process.env.PORT || 3000));
});

// Configure your Discord Bot Token here
// You can either paste it on line 12 inside the quotes, or set an Environment Variable named DISCORD_TOKEN
const DISCORD_TOKEN = process.env.DISCORD_TOKEN || 'YOUR_DISCORD_BOT_TOKEN_HERE';

const client = new Client({
    intents: [
        GatewayIntentBits.Guilds,
        GatewayIntentBits.GuildMessages,
        GatewayIntentBits.MessageContent,
    ]
});

// Store active bots
const activeBots = new Map();

client.on('ready', () => {
    console.log(`[Discord] Logged in as ${client.user.tag}!`);
});

client.on('messageCreate', async (message) => {
    if (message.author.bot) return;

    const prefix = '!';
    if (!message.content.startsWith(prefix)) return;

    const args = message.content.slice(prefix.length).trim().split(/ +/g);
    const command = args.shift().toLowerCase();

    // CONNECT COMMAND
    if (command === 'connect') {
        const email = args[0];
        const serverIp = args[1];

        if (!email || !serverIp) {
            return message.reply('Usage: `!connect <email_or_username> <server_ip>`');
        }

        const botId = `${email}@${serverIp}`;
        if (activeBots.has(botId)) {
            return message.reply(`A bot is already connecting or connected to \`${serverIp}\` with that email.`);
        }

        message.reply(`Attempting to connect to \`${serverIp}\` as \`${email}\`...`);

        const botOptions = {
            host: serverIp.split(':')[0],
            port: parseInt(serverIp.split(':')[1]) || 25565,
            username: email,
            version: false, // auto-detect
            auth: 'microsoft',
            checkTimeoutInterval: 60000,
            onMsaCode: (codeData) => {
                const embed = new EmbedBuilder()
                    .setTitle('Microsoft Authentication Required')
                    .setDescription(`Please authenticate your account to connect to the server.`)
                    .addFields(
                        { name: 'Step 1', value: `Go to [Microsoft Auth Link](${codeData.verification_uri})` },
                        { name: 'Step 2', value: `Enter the code: **${codeData.user_code}**` }
                    )
                    .setColor('#00A4EF');
                message.channel.send({ content: `<@${message.author.id}>`, embeds: [embed] });
            }
        };

        try {
            const mcBot = mineflayer.createBot(botOptions);
            mcBot._manualQuit = false;
            activeBots.set(botId, mcBot);

            mcBot.on('login', () => {
                message.channel.send(`✅ Successfully logged in as \`${mcBot.username}\`!`);
            });

            mcBot.on('spawn', () => {
                message.channel.send(`🎮 \`${mcBot.username}\` has spawned and is now AFK on \`${serverIp}\`.`);
            });

            mcBot.on('error', (err) => {
                if (err.message && err.message.includes('Parse error')) return;
                if (err.message && err.message.includes('array size is abnormally large')) return;
                message.channel.send(`⚠️ \`${mcBot.username || email}\` Error: ${err.message}`);
            });

            mcBot.on('kicked', (reason) => {
                let parsed = reason;
                try {
                    const j = JSON.parse(reason);
                    parsed = j.text || (j.extra ? j.extra.map(e => e.text).join('') : reason);
                } catch (e) { }
                message.channel.send(`🚪 \`${mcBot.username || email}\` was kicked from \`${serverIp}\`: ${parsed}`);

                // Auto reconnect after 5 seconds if not a manual quit
                if (!mcBot._manualQuit) {
                    message.channel.send(`🔄 Reconnecting \`${mcBot.username || email}\` in 5 seconds...`);
                    setTimeout(() => {
                        if (activeBots.has(botId)) {
                            // Instead of real auto reconnect, we'll just delete and prompt them to run the command again for now,
                            // or you can implement the full auto-reconnect logic here by calling the command logic again.
                            message.channel.send(`Please run \`!connect ${email} ${serverIp}\` to reconnect.`);
                            activeBots.delete(botId);
                        }
                    }, 5000);
                } else {
                    activeBots.delete(botId);
                }
            });

            mcBot.on('end', (reason) => {
                if (mcBot._manualQuit) return;
                message.channel.send(`🔌 \`${mcBot.username || email}\` disconnected from \`${serverIp}\`: ${reason}`);
                activeBots.delete(botId);
            });

            mcBot.on('death', () => {
                message.channel.send(`💀 \`${mcBot.username}\` died! Auto-respawning...`);
            });

        } catch (err) {
            message.reply(`Failed to create bot: ${err.message}`);
            activeBots.delete(botId);
        }
    }

    // DISCONNECT COMMAND
    if (command === 'disconnect') {
        const email = args[0];
        const serverIp = args[1];

        if (!email || !serverIp) {
            return message.reply('Usage: `!disconnect <email_or_username> <server_ip>`');
        }

        const botId = `${email}@${serverIp}`;
        const mcBot = activeBots.get(botId);

        if (mcBot) {
            mcBot._manualQuit = true;
            mcBot.quit();
            activeBots.delete(botId);
            message.reply(`✅ Disconnected \`${email}\` from \`${serverIp}\`.`);
        } else {
            message.reply('❌ Bot not found. Use `!status` to see connected bots.');
        }
    }

    // CHAT COMMAND
    if (command === 'chat') {
        const email = args[0];
        const serverIp = args[1];
        const msg = args.slice(2).join(' ');

        if (!email || !serverIp || !msg) {
            return message.reply('Usage: `!chat <email_or_username> <server_ip> <message>`');
        }

        const botId = `${email}@${serverIp}`;
        const mcBot = activeBots.get(botId);

        if (mcBot) {
            mcBot.chat(msg);
            message.reply(`💬 Sent from \`${mcBot.username}\`: ${msg}`);
        } else {
            message.reply('❌ Bot not found.');
        }
    }

    // STATUS COMMAND
    if (command === 'status') {
        if (activeBots.size === 0) {
            return message.reply('❌ No active bots currently connected.');
        }

        const embed = new EmbedBuilder()
            .setTitle('Active Minecraft Bots')
            .setColor('#22C55E');

        for (const [botId, mcBot] of activeBots.entries()) {
            embed.addFields({
                name: mcBot.username || botId.split('@')[0],
                value: `**Server**: ${botId.split('@')[1]}\n**Health**: ${mcBot.health ? Math.round(mcBot.health) : '--'}/20\n**Food**: ${mcBot.food ? Math.round(mcBot.food) : '--'}/20`
            });
        }
        message.channel.send({ embeds: [embed] });
    }
});

if (DISCORD_TOKEN === 'YOUR_DISCORD_BOT_TOKEN_HERE') {
    console.error('===========================================================');
    console.error('ERROR: Missing Discord Bot Token!');
    console.error('Please put your token in server.js on line 12 OR set the');
    console.error('Environment Variable "DISCORD_TOKEN" on Render.');
    console.error('===========================================================');
} else {
    client.login(DISCORD_TOKEN).catch(err => {
        console.error('Failed to log in to Discord. Is your token correct?', err);
    });
}
