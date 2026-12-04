const express = require('express');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const app = express();
const PORT = process.env.PORT || 3000;

app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

// --- Simple Persistent JSON Database ---
const DATA_DIR = path.join(__dirname, 'data');
const DB_FILE = path.join(DATA_DIR, 'db.json');

if (!fs.existsSync(DATA_DIR)) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
}

function readDB() {
  if (!fs.existsSync(DB_FILE)) {
    return { groups: {} };
  }
  try {
    return JSON.parse(fs.readFileSync(DB_FILE, 'utf8'));
  } catch {
    return { groups: {} };
  }
}

function writeDB(data) {
  fs.writeFileSync(DB_FILE, JSON.stringify(data, null, 2), 'utf8');
}

// --- Cryptographic Helpers ---
function generateGroupCode() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let code = 'XMAS-';
  for (let i = 0; i < 5; i++) {
    code += chars[crypto.randomInt(0, chars.length)];
  }
  return code;
}

function generateSecretToken() {
  return crypto.randomBytes(12).toString('hex');
}

// Guaranteed Derangement Shuffle (No self-assignments, 1-to-1 bijection)
function createDerangement(ids) {
  const n = ids.length;
  if (n < 3) {
    throw new Error('At least 3 participants are required for a secret gift exchange.');
  }

  let receivers = [...ids];
  let valid = false;

  while (!valid) {
    for (let i = n - 1; i > 0; i--) {
      const j = crypto.randomInt(0, i + 1);
      [receivers[i], receivers[j]] = [receivers[j], receivers[i]];
    }
    valid = true;
    for (let i = 0; i < n; i++) {
      if (ids[i] === receivers[i]) {
        valid = false;
        break;
      }
    }
  }

  const map = {};
  for (let i = 0; i < n; i++) {
    map[ids[i]] = receivers[i];
  }
  return map;
}

// --- API ROUTES ---

// 1. Create a new Chris-ma Chris Group
app.post('/api/groups', (req, res) => {
  const { groupName, organizerName, participants, exchangeDate, budget } = req.body;

  if (!groupName || !groupName.trim()) {
    return res.status(400).json({ error: 'Please enter a group name.' });
  }
  if (!organizerName || !organizerName.trim()) {
    return res.status(400).json({ error: 'Please enter the organizer name.' });
  }
  if (!exchangeDate) {
    return res.status(400).json({ error: 'Please select a gift exchange date.' });
  }

  // Combine organizer + unique participant names
  const rawNames = [organizerName.trim(), ...(Array.isArray(participants) ? participants : [])];
  const uniqueNames = [];
  const seen = new Set();

  for (const name of rawNames) {
    const clean = String(name || '').trim();
    if (clean && !seen.has(clean.toLowerCase())) {
      seen.add(clean.toLowerCase());
      uniqueNames.push(clean);
    }
  }

  if (uniqueNames.length < 3) {
    return res.status(400).json({
      error: 'You need at least 3 unique participants (including the organizer) to play.'
    });
  }

  const db = readDB();
  let groupCode = generateGroupCode();
  while (db.groups[groupCode]) {
    groupCode = generateGroupCode();
  }

  const participantRecords = uniqueNames.map((name, idx) => ({
    id: crypto.randomUUID(),
    name,
    isOrganizer: idx === 0,
    secretToken: generateSecretToken(),
    assignedToId: null,
    openedGift: false,
    wishlist: {
      likes: '',
      dislikes: '',
      ideas: ''
    }
  }));

  const newGroup = {
    code: groupCode,
    groupName: groupName.trim(),
    exchangeDate,
    budget: budget ? String(budget).trim() : 'No limit',
    isShuffled: false,
    isRevealed: false,
    createdAt: new Date().toISOString(),
    participants: participantRecords
  };

  db.groups[groupCode] = newGroup;
  writeDB(db);

  const organizer = participantRecords[0];
  res.status(201).json({
    message: 'Group created!',
    groupCode,
    organizerToken: organizer.secretToken,
    group: sanitizeGroupPublic(newGroup)
  });
});

// 2. Join / Fetch Group Public Info
app.get('/api/groups/:code', (req, res) => {
  const code = req.params.code.trim().toUpperCase();
  const db = readDB();
  const group = db.groups[code];

  if (!group) {
    return res.status(404).json({ error: 'Group not found. Check your invitation code.' });
  }

  res.json({ group: sanitizeGroupPublic(group) });
});

// 3. Add a late participant before shuffle
app.post('/api/groups/:code/participants', (req, res) => {
  const code = req.params.code.trim().toUpperCase();
  const { name } = req.body;

  const db = readDB();
  const group = db.groups[code];

  if (!group) return res.status(404).json({ error: 'Group not found.' });
  if (group.isShuffled) {
    return res.status(400).json({ error: 'Names have already been shuffled! No new participants can join.' });
  }

  const clean = String(name || '').trim();
  if (!clean) return res.status(400).json({ error: 'Participant name cannot be empty.' });

  const duplicate = group.participants.some(p => p.name.toLowerCase() === clean.toLowerCase());
  if (duplicate) {
    return res.status(400).json({ error: 'That name is already in the bowl!' });
  }

  const newParticipant = {
    id: crypto.randomUUID(),
    name: clean,
    isOrganizer: false,
    secretToken: generateSecretToken(),
    assignedToId: null,
    openedGift: false,
    wishlist: { likes: '', dislikes: '', ideas: '' }
  };

  group.participants.push(newParticipant);
  writeDB(db);

  res.status(201).json({
    message: `${clean} added to the bowl!`,
    participant: {
      id: newParticipant.id,
      name: newParticipant.name,
      secretToken: newParticipant.secretToken
    },
    group: sanitizeGroupPublic(group)
  });
});

// 4. Secret Name Shuffle (Organizer only)
app.post('/api/groups/:code/shuffle', (req, res) => {
  const code = req.params.code.trim().toUpperCase();
  const { token } = req.body;

  const db = readDB();
  const group = db.groups[code];

  if (!group) return res.status(404).json({ error: 'Group not found.' });

  const requester = group.participants.find(p => p.secretToken === token);
  if (!requester || !requester.isOrganizer) {
    return res.status(403).json({ error: 'Only the group organizer can shuffle the name bowl.' });
  }

  if (group.isShuffled) {
    return res.status(400).json({ error: 'The bowl has already been shuffled!' });
  }

  if (group.participants.length < 3) {
    return res.status(400).json({ error: 'At least 3 participants are required to shuffle.' });
  }

  const ids = group.participants.map(p => p.id);
  const assignmentMap = createDerangement(ids);

  group.participants.forEach(p => {
    p.assignedToId = assignmentMap[p.id];
  });
  group.isShuffled = true;

  writeDB(db);

  // Return private links ONLY for organizer distribution
  const privateLinks = group.participants.map(p => ({
    id: p.id,
    name: p.name,
    secretToken: p.secretToken
  }));

  res.json({
    message: 'The paper slips have been shuffled!',
    group: sanitizeGroupPublic(group),
    privateLinks
  });
});

// 5. Private Participant Portal (Strict Token Verification)
app.get('/api/groups/:code/me/:token', (req, res) => {
  const code = req.params.code.trim().toUpperCase();
  const token = req.params.token.trim();

  const db = readDB();
  const group = db.groups[code];

  if (!group) return res.status(404).json({ error: 'Group not found.' });

  const me = group.participants.find(p => p.secretToken === token);
  if (!me) {
    return res.status(403).json({ error: 'Invalid secret key. Access denied!' });
  }

  let assignedChild = null;
  if (group.isShuffled && me.assignedToId) {
    const child = group.participants.find(p => p.id === me.assignedToId);
    if (child) {
      assignedChild = {
        id: child.id,
        name: child.name,
        wishlist: child.wishlist
      };
    }
  }

  // Organizer gets shareable private tokens so they can send each person their secret link
  const participantTokens = me.isOrganizer
    ? group.participants.map(p => ({
        id: p.id,
        name: p.name,
        secretToken: p.secretToken,
        openedGift: p.openedGift
      }))
    : null;

  res.json({
    group: sanitizeGroupPublic(group),
    me: {
      id: me.id,
      name: me.name,
      isOrganizer: me.isOrganizer,
      openedGift: me.openedGift,
      wishlist: me.wishlist
    },
    assignedChild,
    participantTokens
  });
});

// 6. Mark Personal Gift Box as Opened
app.post('/api/groups/:code/me/:token/opened', (req, res) => {
  const code = req.params.code.trim().toUpperCase();
  const token = req.params.token.trim();

  const db = readDB();
  const group = db.groups[code];
  if (!group) return res.status(404).json({ error: 'Group not found.' });

  const me = group.participants.find(p => p.secretToken === token);
  if (!me) return res.status(403).json({ error: 'Unauthorized.' });

  me.openedGift = true;
  writeDB(db);
  res.json({ success: true });
});

// 7. Update Own Wishlist
app.put('/api/groups/:code/me/:token/wishlist', (req, res) => {
  const code = req.params.code.trim().toUpperCase();
  const token = req.params.token.trim();
  const { likes, dislikes, ideas } = req.body;

  const db = readDB();
  const group = db.groups[code];
  if (!group) return res.status(404).json({ error: 'Group not found.' });

  const me = group.participants.find(p => p.secretToken === token);
  if (!me) return res.status(403).json({ error: 'Unauthorized.' });

  me.wishlist = {
    likes: String(likes || '').slice(0, 500),
    dislikes: String(dislikes || '').slice(0, 500),
    ideas: String(ideas || '').slice(0, 800)
  };

  writeDB(db);
  res.json({ message: 'Wishlist saved!', wishlist: me.wishlist });
});

// 8. Christmas Day Grand Reveal (Unlock or Fetch)
app.post('/api/groups/:code/reveal', (req, res) => {
  const code = req.params.code.trim().toUpperCase();
  const { token } = req.body;

  const db = readDB();
  const group = db.groups[code];
  if (!group) return res.status(404).json({ error: 'Group not found.' });

  if (!group.isShuffled) {
    return res.status(400).json({ error: 'Names have not been shuffled yet!' });
  }

  const requester = group.participants.find(p => p.secretToken === token);
  if (!requester || !requester.isOrganizer) {
    return res.status(403).json({ error: 'Only the group organizer can trigger the Christmas Day Reveal!' });
  }

  group.isRevealed = true;
  writeDB(db);

  res.json({
    message: 'Merry Christmas! All pairs are now revealed!',
    pairs: buildRevealPairs(group)
  });
});

app.get('/api/groups/:code/reveal', (req, res) => {
  const code = req.params.code.trim().toUpperCase();
  const db = readDB();
  const group = db.groups[code];

  if (!group) return res.status(404).json({ error: 'Group not found.' });

  const today = new Date().toISOString().split('T')[0];
  const isDateReached = today >= group.exchangeDate;

  if (!group.isRevealed && !isDateReached) {
    return res.status(403).json({
      error: `Shhh! The grand reveal unlocks on ${group.exchangeDate} (or when the organizer unlocks it).`
    });
  }

  if (isDateReached && !group.isRevealed && group.isShuffled) {
    group.isRevealed = true;
    writeDB(db);
  }

  res.json({
    groupName: group.groupName,
    exchangeDate: group.exchangeDate,
    pairs: buildRevealPairs(group)
  });
});

// Helper: Never leak secret tokens or assignments publicly
function sanitizeGroupPublic(group) {
  return {
    code: group.code,
    groupName: group.groupName,
    exchangeDate: group.exchangeDate,
    budget: group.budget,
    isShuffled: group.isShuffled,
    isRevealed: group.isRevealed,
    participants: group.participants.map(p => ({
      id: p.id,
      name: p.name,
      isOrganizer: p.isOrganizer,
      openedGift: p.openedGift
    }))
  };
}

function buildRevealPairs(group) {
  return group.participants.map(mom => {
    const child = group.participants.find(p => p.id === mom.assignedToId);
    return {
      chrisMom: mom.name,
      chrisChild: child ? child.name : 'Unknown'
    };
  });
}

app.listen(PORT, () => {
  console.log(`🎄 CHRIS-MA CHRIS server running at http://localhost:${PORT}`);
});
