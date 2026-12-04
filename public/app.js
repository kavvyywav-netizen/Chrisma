(() => {
  // --- Application State ---
  const state = {
    groupCode: null,
    secretToken: null,
    group: null,
    me: null,
    assignedChild: null,
    participantTokens: null,
    draftParticipants: []
  };

  // --- DOM Helpers ---
  const $ = (id) => document.getElementById(id);

  function showView(viewId) {
    document.querySelectorAll('.view').forEach(v => v.classList.remove('active'));
    $(viewId).classList.add('active');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function showToast(msg) {
    const toast = $('toast');
    toast.textContent = msg;
    toast.classList.add('show');
    clearTimeout(toast._timer);
    toast._timer = setTimeout(() => toast.classList.remove('show'), 3400);
  }

  function copyToClipboard(text, successMsg = 'Copied to clipboard!') {
    navigator.clipboard.writeText(text).then(() => showToast(successMsg));
  }

  // --- Animated Snowfall Canvas ---
  function initSnowfall() {
    const canvas = $('snow-canvas');
    const ctx = canvas.getContext('2d');
    let width = (canvas.width = window.innerWidth);
    let height = (canvas.height = window.innerHeight);

    const flakes = Array.from({ length: 75 }, () => ({
      x: Math.random() * width,
      y: Math.random() * height,
      r: Math.random() * 3.2 + 1.2,
      speedY: Math.random() * 1.1 + 0.4,
      speedX: (Math.random() - 0.5) * 0.6,
      opacity: Math.random() * 0.65 + 0.25
    }));

    window.addEventListener('resize', () => {
      width = canvas.width = window.innerWidth;
      height = canvas.height = window.innerHeight;
    });

    function animate() {
      ctx.clearRect(0, 0, width, height);
      for (const f of flakes) {
        ctx.beginPath();
        ctx.arc(f.x, f.y, f.r, 0, Math.PI * 2);
        ctx.fillStyle = `rgba(255, 255, 255, ${f.opacity})`;
        ctx.fill();

        f.y += f.speedY;
        f.x += f.speedX;
        if (f.y > height) {
          f.y = -5;
          f.x = Math.random() * width;
        }
        if (f.x > width) f.x = 0;
        if (f.x < 0) f.x = width;
      }
      requestAnimationFrame(animate);
    }
    animate();
  }

  // --- URL Deep-Linking Support (?code=XMAS-XXXX&token=xxxx) ---
  async function handleInitialRoute() {
    const params = new URLSearchParams(window.location.search);
    const code = params.get('code');
    const token = params.get('token');

    // Default date to Dec 25 of current year
    const currentYear = new Date().getFullYear();
    $('exchange-date').value = `${currentYear}-12-25`;

    if (code && token) {
      state.groupCode = code.toUpperCase();
      state.secretToken = token;
      await loadPrivatePortal();
    } else if (code) {
      state.groupCode = code.toUpperCase();
      await loadGroupLobby();
    } else {
      showView('view-home');
    }
  }

  function updateBrowserUrl(code, token = null) {
    const url = new URL(window.location.href);
    url.searchParams.set('code', code);
    if (token) {
      url.searchParams.set('token', token);
    } else {
      url.searchParams.delete('token');
    }
    window.history.replaceState({}, '', url.toString());
  }

  // --- 1. Navigation Events ---
  $('nav-home-btn').addEventListener('click', () => {
    window.history.replaceState({}, '', window.location.pathname);
    showView('view-home');
  });

  $('nav-join-btn').addEventListener('click', () => showView('view-join'));
  $('btn-go-create').addEventListener('click', () => showView('view-create'));
  $('btn-go-join').addEventListener('click', () => showView('view-join'));

  document.querySelectorAll('.btn-back').forEach(btn => {
    btn.addEventListener('click', () => {
      const target = btn.dataset.target;
      if (target) showView(target);
    });
  });

  // --- 2. Create Group & Participant Chips ---
  function renderDraftChips() {
    const list = $('participant-chips');
    list.innerHTML = '';
    state.draftParticipants.forEach((name, idx) => {
      const li = document.createElement('li');
      li.className = 'chip';
      li.innerHTML = `<span>🎄 ${escapeHtml(name)}</span><button type="button" aria-label="Remove ${escapeHtml(name)}">×</button>`;
      li.querySelector('button').addEventListener('click', () => {
        state.draftParticipants.splice(idx, 1);
        renderDraftChips();
      });
      list.appendChild(li);
    });
  }

  function addDraftParticipant() {
    const input = $('new-participant-input');
    const name = input.value.trim();
    if (!name) return;

    if (state.draftParticipants.some(n => n.toLowerCase() === name.toLowerCase())) {
      showToast('That name is already on the list!');
      return;
    }

    state.draftParticipants.push(name);
    input.value = '';
    input.focus();
    renderDraftChips();
  }

  $('btn-add-participant').addEventListener('click', addDraftParticipant);
  $('new-participant-input').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      addDraftParticipant();
    }
  });

  $('create-group-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const payload = {
      groupName: $('group-name').value.trim(),
      organizerName: $('organizer-name').value.trim(),
      exchangeDate: $('exchange-date').value,
      budget: $('gift-budget').value.trim(),
      participants: state.draftParticipants
    };

    try {
      const res = await fetch('/api/groups', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Could not create group.');

      state.groupCode = data.groupCode;
      state.secretToken = data.organizerToken;
      state.draftParticipants = [];
      renderDraftChips();

      updateBrowserUrl(state.groupCode, state.secretToken);
      showToast('🎄 Chris-ma Chris Bowl Created!');
      await loadGroupLobby();
    } catch (err) {
      showToast(err.message);
    }
  });

  // --- 3. Join Group Form ---
  $('join-group-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const code = $('join-code').value.trim().toUpperCase();
    const token = $('join-token').value.trim();

    if (!code) {
      showToast('Please enter a Group Code.');
      return;
    }

    state.groupCode = code;
    state.secretToken = token || null;

    if (state.secretToken) {
      await loadPrivatePortal();
    } else {
      await loadGroupLobby();
    }
  });

  // --- 4. Load Group Lobby & Paper Bowl ---
  async function loadGroupLobby() {
    try {
      // If we have a secret token, fetch private data too so organizer controls unlock
      if (state.secretToken) {
        const res = await fetch(`/api/groups/${state.groupCode}/me/${state.secretToken}`);
        if (res.ok) {
          const data = await res.json();
          state.group = data.group;
          state.me = data.me;
          state.assignedChild = data.assignedChild;
          state.participantTokens = data.participantTokens;
          renderLobby();
          showView('view-lobby');
          return;
        }
      }

      const res = await fetch(`/api/groups/${state.groupCode}`);
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Group not found.');

      state.group = data.group;
      state.me = null;
      state.participantTokens = null;
      renderLobby();
      showView('view-lobby');
    } catch (err) {
      showToast(err.message);
      showView('view-join');
    }
  }

  function renderLobby() {
    const g = state.group;
    $('lobby-group-title').textContent = g.groupName;
    $('lobby-date').textContent = g.exchangeDate;
    $('lobby-budget').textContent = g.budget;
    $('lobby-code').textContent = g.code;

    $('lobby-status-badge').textContent = g.isShuffled
      ? '✨ Names Shuffled & Assigned!'
      : `🎟️ ${g.participants.length} Names in the Bowl`;

    // Render folded paper slips inside bowl
    const slipsContainer = $('paper-slips-container');
    slipsContainer.innerHTML = '';
    g.participants.forEach((p, i) => {
      const slip = document.createElement('div');
      slip.className = 'paper-slip';
      const angle = ((i % 5) - 2) * 4;
      slip.style.setProperty('--rot', `${angle}deg`);
      slip.textContent = g.isShuffled ? '📜 Secret Slip' : `📜 ${p.name}`;
      slipsContainer.appendChild(slip);
    });

    $('bowl-caption').textContent = g.isShuffled
      ? 'Every Chris Mom has been secretly matched with a Chris Child!'
      : 'Folded paper slips are resting in the bowl, waiting to be shuffled...';

    // Hide/Show Pre-Shuffle Add Box
    $('lobby-add-box').classList.toggle('hidden', g.isShuffled);

    // Organizer Shuffle Controls
    const isOrg = Boolean(state.me && state.me.isOrganizer);
    $('organizer-shuffle-panel').classList.toggle('hidden', !(isOrg && !g.isShuffled));

    // Secret Links Distribution Panel (for Organizer after shuffle)
    if (isOrg && g.isShuffled && state.participantTokens) {
      $('secret-links-panel').classList.remove('hidden');
      renderSecretLinksList();
    } else {
      $('secret-links-panel').classList.add('hidden');
    }

    // Action buttons
    $('btn-open-my-portal').classList.toggle('hidden', !(state.me && g.isShuffled));
    $('btn-go-reveal-page').classList.toggle('hidden', !g.isShuffled);
  }

  function renderSecretLinksList() {
    const container = $('secret-links-list');
    container.innerHTML = '';
    const baseUrl = `${window.location.origin}${window.location.pathname}`;

    state.participantTokens.forEach(p => {
      const personalLink = `${baseUrl}?code=${encodeURIComponent(state.group.code)}&token=${encodeURIComponent(p.secretToken)}`;
      const row = document.createElement('div');
      row.className = 'secret-link-row';
      row.innerHTML = `
        <div>
          <strong>${escapeHtml(p.name)}</strong>
          <div style="font-size:0.78rem; opacity:0.8;">Key: <code>${p.secretToken}</code></div>
        </div>
        <button class="btn btn-sm btn-gold">📋 Copy Secret Link</button>
      `;
      row.querySelector('button').addEventListener('click', () => {
        copyToClipboard(personalLink, `Copied secret link for ${p.name}!`);
      });
      container.appendChild(row);
    });
  }

  $('btn-copy-invite').addEventListener('click', () => {
    const inviteUrl = `${window.location.origin}${window.location.pathname}?code=${encodeURIComponent(state.group.code)}`;
    copyToClipboard(inviteUrl, 'Group invite link copied!');
  });

  // Add Participant inside Lobby
  $('btn-lobby-add').addEventListener('click', async () => {
    const input = $('lobby-new-name');
    const name = input.value.trim();
    if (!name) return;

    try {
      const res = await fetch(`/api/groups/${state.groupCode}/participants`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name })
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error);

      input.value = '';
      showToast(data.message);
      await loadGroupLobby();
    } catch (err) {
      showToast(err.message);
    }
  });

  // Shuffle Paper Bowl Animation + API Call
  $('btn-shuffle-bowl').addEventListener('click', async () => {
    const bowl = $('paper-bowl');
    const btn = $('btn-shuffle-bowl');
    btn.disabled = true;
    bowl.classList.add('shuffling');
    $('bowl-caption').textContent = '🎲 Shuffling paper slips in the bowl...';

    try {
      // Let animation play for 1.8 seconds for dramatic Chris-ma Chris excitement
      await new Promise(r => setTimeout(r, 1800));

      const res = await fetch(`/api/groups/${state.groupCode}/shuffle`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token: state.secretToken })
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error);

      bowl.classList.remove('shuffling');
      showToast('🎉 Names shuffled! Share the private links below.');
      await loadGroupLobby();
    } catch (err) {
      bowl.classList.remove('shuffling');
      btn.disabled = false;
      showToast(err.message);
    }
  });

  $('btn-open-my-portal').addEventListener('click', () => loadPrivatePortal());
  $('btn-go-reveal-page').addEventListener('click', () => loadRevealPage());

  // --- 5. Private Assignment Portal & Wishlist ---
  async function loadPrivatePortal() {
    try {
      const res = await fetch(`/api/groups/${state.groupCode}/me/${state.secretToken}`);
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Could not verify your secret link.');

      state.group = data.group;
      state.me = data.me;
      state.assignedChild = data.assignedChild;
      state.participantTokens = data.participantTokens;

      updateBrowserUrl(state.groupCode, state.secretToken);

      if (!state.group.isShuffled) {
        showToast('The organizer has not shuffled the bowl yet!');
        renderLobby();
        showView('view-lobby');
        return;
      }

      renderPrivatePortal();
      showView('view-private');
    } catch (err) {
      showToast(err.message);
      showView('view-join');
    }
  }

  function renderPrivatePortal() {
    const { group, me, assignedChild } = state;
    $('me-name-heading').textContent = me.name.toUpperCase();
    $('private-group-name').textContent = group.groupName;
    $('private-reveal-date').textContent = group.exchangeDate;

    // Gift box state
    const giftBox = $('gift-box-3d');
    const revealedCard = $('revealed-assignment-card');

    if (me.openedGift) {
      giftBox.classList.add('opened');
      revealedCard.classList.remove('hidden');
      $('gift-tap-hint').textContent = 'Your secret gift box is open!';
    } else {
      giftBox.classList.remove('opened');
      revealedCard.classList.add('hidden');
      $('gift-tap-hint').textContent = 'Tap the magical Christmas gift box to reveal who you are buying for!';
    }

    if (assignedChild) {
      $('assigned-child-name').textContent = assignedChild.name;
      $('child-wishlist-owner').textContent = assignedChild.name;
      $('child-likes').textContent = assignedChild.wishlist.likes || 'No preferences listed yet.';
      $('child-dislikes').textContent = assignedChild.wishlist.dislikes || 'None listed.';
      $('child-ideas').textContent = assignedChild.wishlist.ideas || 'No specific ideas yet.';
    }

    // Populate user's own wishlist form
    $('my-likes').value = me.wishlist.likes || '';
    $('my-dislikes').value = me.wishlist.dislikes || '';
    $('my-ideas').value = me.wishlist.ideas || '';
  }

  // Interactive Gift Box Unwrap
  async function unwrapGiftBox() {
    const giftBox = $('gift-box-3d');
    if (giftBox.classList.contains('opened')) return;

    giftBox.classList.add('opened');
    setTimeout(() => {
      $('revealed-assignment-card').classList.remove('hidden');
      $('gift-tap-hint').textContent = '🤫 Keep it a secret until Christmas!';
    }, 350);

    try {
      await fetch(`/api/groups/${state.groupCode}/me/${state.secretToken}/opened`, {
        method: 'POST'
      });
      if (state.me) state.me.openedGift = true;
    } catch {
      // Non-blocking
    }
  }

  $('gift-box-3d').addEventListener('click', unwrapGiftBox);
  $('gift-box-3d').addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      unwrapGiftBox();
    }
  });

  // Save Own Wishlist
  $('my-wishlist-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const payload = {
      likes: $('my-likes').value.trim(),
      dislikes: $('my-dislikes').value.trim(),
      ideas: $('my-ideas').value.trim()
    };

    try {
      const res = await fetch(`/api/groups/${state.groupCode}/me/${state.secretToken}/wishlist`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error);

      state.me.wishlist = data.wishlist;
      showToast('🎁 Wishlist saved for your secret Chris Mom!');
    } catch (err) {
      showToast(err.message);
    }
  });

  $('btn-private-to-lobby').addEventListener('click', () => loadGroupLobby());
  $('btn-private-to-reveal').addEventListener('click', () => loadRevealPage());

  // --- 6. Christmas Day Grand Reveal Page ---
  async function loadRevealPage() {
    showView('view-reveal');
    $('reveal-page-title').textContent = `${state.group.groupName} — Grand Reveal`;
    $('locked-reveal-date').textContent = state.group.exchangeDate;

    const isOrg = Boolean(state.me && state.me.isOrganizer);
    $('btn-organizer-force-reveal').classList.toggle('hidden', !isOrg);

    try {
      const res = await fetch(`/api/groups/${state.groupCode}/reveal`);
      const data = await res.json();

      if (!res.ok) {
        $('reveal-locked-state').classList.remove('hidden');
        $('reveal-unlocked-state').classList.add('hidden');
        return;
      }

      renderRevealPairs(data.pairs);
    } catch {
      $('reveal-locked-state').classList.remove('hidden');
      $('reveal-unlocked-state').classList.add('hidden');
    }
  }

  function renderRevealPairs(pairs) {
    $('reveal-locked-state').classList.add('hidden');
    $('reveal-unlocked-state').classList.remove('hidden');

    const grid = $('reveal-pairs-grid');
    grid.innerHTML = '';

    pairs.forEach((pair, idx) => {
      const card = document.createElement('div');
      card.className = 'pair-card';
      card.style.animationDelay = `${idx * 0.12}s`;
      card.innerHTML = `
        <div class="pair-mom">🎅 ${escapeHtml(pair.chrisMom)}</div>
        <div class="pair-arrow">was the secret Chris Mom for</div>
        <div class="pair-child">🎁 ${escapeHtml(pair.chrisChild)}</div>
      `;
      grid.appendChild(card);
    });
  }

  $('btn-organizer-force-reveal').addEventListener('click', async () => {
    try {
      const res = await fetch(`/api/groups/${state.groupCode}/reveal`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token: state.secretToken })
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error);

      showToast('🎄 Merry Christmas! All pairs unlocked!');
      renderRevealPairs(data.pairs);
    } catch (err) {
      showToast(err.message);
    }
  });

  $('btn-reveal-back').addEventListener('click', () => {
    if (state.me) {
      loadPrivatePortal();
    } else {
      loadGroupLobby();
    }
  });

  function escapeHtml(str) {
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  // Initialize App
  initSnowfall();
  handleInitialRoute();
})();
