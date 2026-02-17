const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const fs = require('fs');
const path = require('path');

const app = express();
const server = http.createServer(app);
const io = new Server(server);

// ─── Constants ────────────────────────────────────────────────────────
const DATA_FILE = path.join(__dirname, 'users.json');
const SECRET_PASSWORD = "zone01vibes2026";      // ← CHANGE THIS
const AUTO_LOGOUT_HOURS = 4;
const AUTO_LOGOUT_MS = AUTO_LOGOUT_HOURS * 60 * 60 * 1000;

// ─── Load users from disk on startup ──────────────────────────────────
let users = {};
if (fs.existsSync(DATA_FILE)) {
  try {
    const data = fs.readFileSync(DATA_FILE, 'utf8');
    users = JSON.parse(data);
    console.log(`Loaded ${Object.keys(users).length} users from ${DATA_FILE}`);
  } catch (err) {
    console.error('Error loading users.json → starting empty', err);
    users = {};
  }
} else {
  console.log('No users.json found → starting fresh');
}

// ─── Daily reset tracking ─────────────────────────────────────────────
let lastResetDate = new Date().toISOString().split('T')[0];

// ─── Helper functions ─────────────────────────────────────────────────
function saveUsers() {
  try {
    fs.writeFileSync(DATA_FILE, JSON.stringify(users, null, 2), 'utf8');
    console.log(`[SAVE OK] Wrote ${Object.keys(users).length} users to ${DATA_FILE}`);
  } catch (err) {
    console.error(`[SAVE FAILED] Cannot write to ${DATA_FILE}`);
    console.error(err.message);
    console.error('Full path attempted:', DATA_FILE);
    console.error('Current directory:', process.cwd());
  }
}

function getSortedUsers() {
  return Object.values(users).sort((a, b) => b.timestamp - a.timestamp);
}

function cleanOldUsers() {
  const now = Date.now();
  let cleaned = false;

  for (const username in users) {
    if (now - users[username].timestamp > AUTO_LOGOUT_MS) {
      delete users[username];
      cleaned = true;
    }
  }

  if (cleaned) {
    saveUsers();
    io.emit('update', getSortedUsers());
  }
}

function shouldResetToday() {
  const today = new Date().toISOString().split('T')[0];
  return today !== lastResetDate;
}

function performDailyReset() {
  if (!shouldResetToday()) return;

  const today = new Date().toISOString().split('T')[0];
  console.log(`Daily reset at ${new Date().toLocaleString()} — clearing check-ins for ${lastResetDate}`);

  users = {};
  saveUsers();
  lastResetDate = today;

  io.emit('update', []);
  io.emit('reset_happened', { message: 'New day! Everyone checked out automatically.' });
}

// ─── Run clean & reset checks ─────────────────────────────────────────
cleanOldUsers();
setTimeout(performDailyReset, 2000);
setInterval(performDailyReset, 60 * 1000);
setInterval(cleanOldUsers, 5 * 60 * 1000);

// ─── Express setup ────────────────────────────────────────────────────
app.set('view engine', 'ejs');
app.use(express.urlencoded({ extended: true }));
app.use(express.static('public'));

// Debug: log every request
app.use((req, res, next) => {
  console.log(`→ ${req.method} ${req.url}`);
  next();
});

// Safe authentication middleware
const checkAuth = (req, res, next) => {
  // Get password from query (GET) or body (POST only)
  let providedPass = req.query.pass;

  if (req.method === 'POST' && req.body && req.body.pass) {
    providedPass = providedPass || req.body.pass;
  }

  if (providedPass === SECRET_PASSWORD) {
    return next();
  }

  res.render('index', {
    users: [],
    total: 0,
    error: "Wrong or missing password",
    requirePassword: true,
    pass: SECRET_PASSWORD
  });
};

app.get('/', checkAuth, (req, res) => {
  cleanOldUsers();
  performDailyReset();
  const checkedIn = getSortedUsers();
  res.render('index', {
    users: checkedIn,
    total: checkedIn.length,
    error: null,
    requirePassword: false,
    pass: SECRET_PASSWORD
  });
});

app.post('/action', checkAuth, (req, res) => {
  console.log('[POST /action] Request received');
  console.log('Body:', req.body);

  const username = (req.body.username || '').trim().toLowerCase();
  if (!username) {
    console.log('[POST] No username provided');
    return res.redirect('/');
  }

  console.log(`[POST] Username: ${username}`);

  cleanOldUsers();
  performDailyReset();

  if (req.body.checkin) {
    console.log('[POST] Check-in requested');
    users[username] = {
      name: username.charAt(0).toUpperCase() + username.slice(1),
      time: new Date().toLocaleTimeString('en-GB', { hour12: false }).slice(0, 5),
      date: new Date().toISOString().split('T')[0],
      timestamp: Date.now(),
      checkedInAt: new Date().toISOString()
    };
    saveUsers();
    io.emit('update', getSortedUsers());
    io.emit('someone_checked_in', username);
  } else if (req.body.checkout) {
    console.log('[POST] Check-out requested');
    delete users[username];
    saveUsers();
    io.emit('update', getSortedUsers());
  } else {
    console.log('[POST] Neither checkin nor checkout in body');
  }

  console.log('[POST] Redirecting back to /');
  res.redirect('/');
});

io.on('connection', (socket) => {
  socket.emit('update', getSortedUsers());
});

const PORT = 3000;
server.listen(PORT, '0.0.0.0', () => {
  console.log(`zone01 check-in running → http://localhost:${PORT}`);
  console.log(`Local network → http://[your-ip]:${PORT}?pass=${SECRET_PASSWORD}`);
});