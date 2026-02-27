const socket = io();

// State
const bots = {};     // botId -> { email, serverIp, status, username, health, food, position, lastLog }
let activeBotId = null;

// Elements
const botGrid = document.getElementById('bot-grid');
const emptyState = document.getElementById('empty-state');
const addModal = document.getElementById('add-modal');
const msaModal = document.getElementById('msa-modal');
const consolePanel = document.getElementById('console-panel');
const terminal = document.getElementById('terminal');

// --- Render bot cards ---
function renderCards() {
    // Remove all bot-card elements
    botGrid.querySelectorAll('.bot-card').forEach(el => el.remove());

    const ids = Object.keys(bots);
    if (ids.length === 0) {
        emptyState.classList.remove('hidden');
        return;
    }
    emptyState.classList.add('hidden');

    ids.forEach(botId => {
        const b = bots[botId];
        const card = document.createElement('div');
        card.className = 'bot-card';
        card.dataset.botId = botId;

        const dotClass = b.status === 'connected' ? 'dot-green' : (b.status === 'connecting' ? 'dot-yellow' : 'dot-red');
        const name = b.username || b.email;
        const hp = b.health != null ? `❤ ${Math.round(b.health)}` : '';
        const food = b.food != null ? `🍖 ${Math.round(b.food)}` : '';

        card.innerHTML = `
      <div class="bot-card-header">
        <div class="bot-card-title">
          <div class="${dotClass}"></div>
          <span>${name}</span>
        </div>
      </div>
      <div class="bot-card-server">${b.serverIp}</div>
      <div class="bot-card-stats"><span>${hp}</span><span>${food}</span></div>
      <div class="bot-card-footer">${b.lastLog || 'Waiting...'}</div>
    `;

        card.addEventListener('click', () => openConsole(botId));
        botGrid.appendChild(card);
    });
}

// --- Open console for a bot ---
function openConsole(botId) {
    activeBotId = botId;
    const b = bots[botId];
    if (!b) return;

    document.getElementById('player-name').textContent = b.username || b.email;
    document.getElementById('info-server').textContent = b.serverIp;
    document.getElementById('stat-health').textContent = b.health != null ? `${Math.round(b.health)} / 20` : '--';
    document.getElementById('stat-food').textContent = b.food != null ? `${Math.round(b.food)} / 20` : '--';
    document.getElementById('stat-pos').textContent = b.position
        ? `${Math.round(b.position.x)}, ${Math.round(b.position.y)}, ${Math.round(b.position.z)}`
        : '--';

    const dot = document.getElementById('status-dot');
    dot.style.background = b.status === 'connected' ? 'var(--accent)' : 'var(--danger)';

    terminal.innerHTML = '';
    consolePanel.classList.remove('hidden');

    // Request full logs from server
    socket.emit('getLogs', botId);
}

function closeConsole() {
    activeBotId = null;
    consolePanel.classList.add('hidden');
    renderCards();
}

function logToTerminal(msg, type) {
    const line = document.createElement('div');
    line.className = `log-${type}`;
    line.textContent = msg;
    terminal.appendChild(line);
    terminal.scrollTop = terminal.scrollHeight;
}

// --- Socket events ---
socket.on('botAdded', ({ botId, email, serverIp }) => {
    bots[botId] = { email, serverIp, status: 'connecting', username: null, health: null, food: null, position: null, lastLog: 'Connecting...' };
    renderCards();
});

socket.on('botLog', ({ botId, msg, type }) => {
    if (bots[botId]) bots[botId].lastLog = msg;
    if (activeBotId === botId) {
        logToTerminal(msg, type);
    }
    // Update card footer live
    const card = botGrid.querySelector(`.bot-card[data-bot-id="${botId}"]`);
    if (card) {
        const footer = card.querySelector('.bot-card-footer');
        if (footer) footer.textContent = msg;
    }
});

socket.on('botLogs', ({ botId, logs }) => {
    if (activeBotId !== botId) return;
    terminal.innerHTML = '';
    logs.forEach(l => logToTerminal(l.msg, l.type));
});

socket.on('botStatus', ({ botId, status, username }) => {
    if (!bots[botId]) return;
    bots[botId].status = status;
    if (username) bots[botId].username = username;

    if (activeBotId === botId) {
        const dot = document.getElementById('status-dot');
        dot.style.background = status === 'connected' ? 'var(--accent)' : 'var(--danger)';
        if (username) document.getElementById('player-name').textContent = username;
    }
    renderCards();
});

socket.on('botInfo', ({ botId, username, health, food, position }) => {
    if (!bots[botId]) return;
    if (username) bots[botId].username = username;
    if (health != null) bots[botId].health = health;
    if (food != null) bots[botId].food = food;
    if (position) bots[botId].position = position;

    if (activeBotId === botId) {
        if (username) document.getElementById('player-name').textContent = username;
        document.getElementById('stat-health').textContent = `${Math.round(health)} / 20`;
        document.getElementById('stat-food').textContent = `${Math.round(food)} / 20`;
        if (position) document.getElementById('stat-pos').textContent = `${Math.round(position.x)}, ${Math.round(position.y)}, ${Math.round(position.z)}`;
    }
    renderCards();
});

socket.on('botRemoved', ({ botId }) => {
    delete bots[botId];
    if (activeBotId === botId) closeConsole();
    renderCards();
});

socket.on('msaCode', ({ botId, code, link }) => {
    document.getElementById('msa-code').textContent = code;
    document.getElementById('msa-link').href = link;
    msaModal.classList.remove('hidden');
});

socket.on('dismissMsa', () => {
    msaModal.classList.add('hidden');
});

// --- UI interactions ---
document.getElementById('add-btn').addEventListener('click', () => {
    addModal.classList.remove('hidden');
    document.getElementById('email').focus();
});

document.getElementById('cancel-add').addEventListener('click', () => {
    addModal.classList.add('hidden');
});

document.getElementById('add-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const email = document.getElementById('email').value.trim();
    const serverIp = document.getElementById('server').value.trim();
    if (!email || !serverIp) return;

    socket.emit('addBot', { email, serverIp });
    addModal.classList.add('hidden');
    document.getElementById('email').value = '';
    document.getElementById('server').value = '';
});

document.getElementById('back-btn').addEventListener('click', closeConsole);

document.getElementById('remove-btn').addEventListener('click', () => {
    if (activeBotId) {
        socket.emit('removeBot', activeBotId);
    }
});

document.getElementById('chat-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const input = document.getElementById('chat-input');
    const msg = input.value.trim();
    if (!msg || !activeBotId) return;
    socket.emit('chat', { botId: activeBotId, msg });
    input.value = '';
});

document.getElementById('copy-btn').addEventListener('click', () => {
    const code = document.getElementById('msa-code').textContent;
    navigator.clipboard.writeText(code).then(() => {
        const btn = document.getElementById('copy-btn');
        const orig = btn.textContent;
        btn.textContent = 'Copied!';
        setTimeout(() => { btn.textContent = orig; }, 2000);
    });
});

// Close modals on overlay click
addModal.addEventListener('click', (e) => { if (e.target === addModal) addModal.classList.add('hidden'); });
msaModal.addEventListener('click', (e) => { if (e.target === msaModal) msaModal.classList.add('hidden'); });
