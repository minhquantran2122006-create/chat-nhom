// Chat nhóm realtime - Node.js thuần, không cần npm install
// Chạy: node server.js   rồi mở http://localhost:3000
const http = require('http');
const fs = require('fs');
const path = require('path');

const PORT = process.env.PORT || 3000;
const MAX_HISTORY = 100;
const DATA_FILE = process.env.DATA_FILE || path.join(__dirname, 'data', 'messages.jsonl');

// --- Lưu trữ: mỗi tin nhắn là 1 dòng JSON, ghi nối vào cuối file ---
fs.mkdirSync(path.dirname(DATA_FILE), { recursive: true });
const store = fs.createWriteStream(DATA_FILE, { flags: 'a' });
store.on('error', err => console.error('Lỗi ghi file lưu trữ:', err.message));

function loadHistory() {
  if (!fs.existsSync(DATA_FILE)) return [];
  const lines = fs.readFileSync(DATA_FILE, 'utf8').split('\n').filter(Boolean);
  const out = [];
  for (const line of lines.slice(-MAX_HISTORY)) {
    try { out.push(JSON.parse(line)); } catch { /* bỏ qua dòng hỏng */ }
  }
  return out;
}

const history = loadHistory(); // tin nhắn gần nhất (nạp lại từ file khi khởi động)
console.log(`Đã nạp ${history.length} tin nhắn từ ${DATA_FILE}`);
const clients = new Map();   // res -> tên người dùng

const PAGE = `<!doctype html>
<html lang="vi">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Chat nhóm</title>
<style>
  *{box-sizing:border-box}
  body{margin:0;font-family:system-ui,sans-serif;background:#f0f2f5;height:100vh;display:flex;justify-content:center}
  #app{width:100%;max-width:720px;display:flex;flex-direction:column;background:#fff;height:100vh}
  header{padding:12px 16px;background:#0a7cff;color:#fff;display:flex;justify-content:space-between;align-items:center}
  header h1{font-size:18px;margin:0}
  #online{font-size:13px;opacity:.9}
  #msgs{flex:1;overflow-y:auto;padding:16px;display:flex;flex-direction:column;gap:8px;background:#fafafa}
  .m{max-width:75%;padding:8px 12px;border-radius:14px;background:#e9ebee;word-wrap:break-word;white-space:pre-wrap}
  .m.me{align-self:flex-end;background:#0a7cff;color:#fff}
  .m .n{font-size:12px;font-weight:600;margin-bottom:2px;opacity:.75}
  .m .t{font-size:11px;opacity:.6;text-align:right;margin-top:2px}
  .sys{align-self:center;font-size:12px;color:#888}
  form{display:flex;gap:8px;padding:12px;border-top:1px solid #ddd}
  input{flex:1;padding:10px 14px;border:1px solid #ccc;border-radius:20px;font-size:15px;outline:none}
  button{padding:10px 18px;border:0;border-radius:20px;background:#0a7cff;color:#fff;font-size:15px;cursor:pointer}
  #login{position:fixed;inset:0;background:rgba(0,0,0,.5);display:flex;align-items:center;justify-content:center}
  #login form{background:#fff;border-radius:12px;padding:24px;flex-direction:column;border:0;width:300px}
  #login h2{margin:0 0 4px}
</style>
</head>
<body>
<div id="login">
  <form id="loginForm">
    <h2>Tham gia chat</h2>
    <input id="nameInput" placeholder="Nhập tên của bạn" maxlength="20" autofocus required>
    <button>Vào phòng</button>
  </form>
</div>
<div id="app">
  <header><h1>💬 Chat nhóm</h1><span id="online"></span></header>
  <div id="msgs"></div>
  <form id="sendForm">
    <input id="text" placeholder="Nhập tin nhắn..." maxlength="1000" autocomplete="off">
    <button>Gửi</button>
  </form>
</div>
<script>
let name = localStorage.getItem('chatName') || '';
const msgs = document.getElementById('msgs');
const $ = id => document.getElementById(id);

function addMsg(m){
  const d = document.createElement('div');
  if (m.system){ d.className='sys'; d.textContent=m.text; }
  else {
    d.className = 'm' + (m.name===name ? ' me' : '');
    const n = document.createElement('div'); n.className='n'; n.textContent=m.name;
    const t = document.createElement('div'); t.textContent=m.text;
    const tm = document.createElement('div'); tm.className='t';
    tm.textContent = new Date(m.time).toLocaleTimeString('vi-VN',{hour:'2-digit',minute:'2-digit'});
    if (m.name!==name) d.append(n);
    d.append(t, tm);
  }
  msgs.append(d);
  msgs.scrollTop = msgs.scrollHeight;
}

function connect(){
  const es = new EventSource('/events?name=' + encodeURIComponent(name));
  es.addEventListener('history', e => { msgs.innerHTML=''; JSON.parse(e.data).forEach(addMsg); });
  es.addEventListener('message', e => addMsg(JSON.parse(e.data)));
  es.addEventListener('online', e => { $('online').textContent = '🟢 ' + JSON.parse(e.data).length + ' người online'; });
}

function start(n){
  name = n.trim().slice(0,20);
  localStorage.setItem('chatName', name);
  $('login').style.display='none';
  connect();
  $('text').focus();
}

$('loginForm').onsubmit = e => { e.preventDefault(); if ($('nameInput').value.trim()) start($('nameInput').value); };
$('sendForm').onsubmit = async e => {
  e.preventDefault();
  const text = $('text').value.trim();
  if (!text) return;
  $('text').value='';
  await fetch('/send',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({name,text})});
};
if (name){ $('nameInput').value = name; start(name); }
</script>
</body>
</html>`;

function sse(res, event, data) {
  res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
}
function broadcast(event, data) {
  for (const res of clients.keys()) sse(res, event, data);
}
function pushMessage(msg) {
  history.push(msg);
  if (history.length > MAX_HISTORY) history.shift();
  if (!msg.system) store.write(JSON.stringify(msg) + '\n'); // chỉ lưu tin nhắn thật
  broadcast('message', msg);
}
function onlineList() { return [...clients.values()]; }

const server = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://localhost');

  if (req.method === 'GET' && url.pathname === '/') {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    return res.end(PAGE);
  }

  if (req.method === 'GET' && url.pathname === '/events') {
    const name = (url.searchParams.get('name') || 'Ẩn danh').slice(0, 20);
    res.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache',
      Connection: 'keep-alive',
    });
    clients.set(res, name);
    sse(res, 'history', history);
    pushMessage({ system: true, text: `${name} đã tham gia`, time: Date.now() });
    broadcast('online', onlineList());
    const ping = setInterval(() => res.write(': ping\n\n'), 25000);
    req.on('close', () => {
      clearInterval(ping);
      clients.delete(res);
      pushMessage({ system: true, text: `${name} đã rời đi`, time: Date.now() });
      broadcast('online', onlineList());
    });
    return;
  }

  if (req.method === 'POST' && url.pathname === '/send') {
    let body = '';
    req.on('data', c => { body += c; if (body.length > 5000) req.destroy(); });
    req.on('end', () => {
      try {
        const { name, text } = JSON.parse(body);
        if (!name || !text || !String(text).trim()) throw new Error('empty');
        pushMessage({
          name: String(name).slice(0, 20),
          text: String(text).slice(0, 1000),
          time: Date.now(),
        });
        res.writeHead(204); res.end();
      } catch {
        res.writeHead(400); res.end('Bad request');
      }
    });
    return;
  }

  res.writeHead(404); res.end('Not found');
});

process.on('SIGINT', () => store.end(() => process.exit(0)));
process.on('SIGTERM', () => store.end(() => process.exit(0)));

server.listen(PORT, () => console.log(`Chat đang chạy tại http://localhost:${PORT}`));
