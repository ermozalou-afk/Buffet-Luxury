const state = {
  menuItems: [],
  sauceOptions: [],
  activeCategory: 'all',
  activeTable: 'Table 04',
  tray: [],
  tableRounds: [],
  kitchenRounds: [],
  kitchenFilter: 'active',
  modalDish: null,
  lastPlating: {
    suggestedMenuItemId: 'wagyu-truffle',
    sauces: ['Black Truffle Sauce'],
    notes: 'Toasted Golden Brioche · Side: Triple-Cooked Potato Fries'
  }
};

const DISH_IMAGES = {
  'wagyu-truffle': '/assets/hero-wagyu.jpg',
  'maine-lobster': '/assets/dish-lobster.jpg',
  'buttermilk-chicken': '/assets/dish-chicken.jpg',
  'golden-tenders': '/assets/dish-sides.jpg',
  'sweet-potato-fries': '/assets/dish-sides.jpg',
  'potato-fries': '/assets/dish-sides.jpg',
  'sauce-truffle': '/assets/dish-sides.jpg',
  'sauce-aioli': '/assets/dish-sides.jpg',
  'sauce-spicy-mayo': '/assets/dish-sides.jpg',
  'sauce-bbq': '/assets/dish-sides.jpg'
};

const CATEGORY_LABELS = {
  beef: 'A5 Wagyu',
  lobster: 'Maine Lobster',
  chicken: 'Poultry',
  sides: 'Accompaniment',
  sauces: 'Sauce Vault'
};

const $ = (selector) => document.querySelector(selector);

function escapeHtml(value) {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

async function apiRequest(url, options = {}) {
  const response = await fetch(url, {
    headers: { 'Content-Type': 'application/json', ...(options.headers || {}) },
    ...options
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(data.error || `Request failed (${response.status})`);
  }
  return data;
}

function showToast(message, isError = false) {
  const region = $('#toast-region');
  const toast = document.createElement('div');
  toast.className = `toast${isError ? ' is-error' : ''}`;
  toast.textContent = message;
  region.appendChild(toast);
  setTimeout(() => {
    toast.remove();
  }, 3800);
}

function formatTimestamp(isoString) {
  if (!isoString) return '';
  const normalized = isoString.includes('T') ? isoString : `${isoString.replace(' ', 'T')}Z`;
  const date = new Date(normalized);
  if (Number.isNaN(date.getTime())) return isoString;
  return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

/* --- Health Check --- */
async function checkHealth() {
  const dot = $('#api-status-dot');
  const text = $('#api-status-text');
  try {
    await apiRequest('/api/health');
    dot.classList.add('is-online');
    text.textContent = 'Kitchen service online';
  } catch {
    dot.classList.remove('is-online');
    text.textContent = 'Kitchen service offline';
  }
}

/* --- Menu --- */
async function loadMenu(category = 'all') {
  state.activeCategory = category;
  const query = category === 'all' ? '' : `?category=${encodeURIComponent(category)}`;
  try {
    const data = await apiRequest(`/api/menu${query}`);
    if (category === 'all') {
      state.menuItems = data.items;
      state.sauceOptions = data.items.filter((item) => item.category === 'sauces');
    }
    renderMenu(data.items);
  } catch (err) {
    $('#menu-grid').innerHTML = `<div class="empty-state"><p>${escapeHtml(err.message)}</p></div>`;
  }
}

function renderMenu(items) {
  const grid = $('#menu-grid');
  if (!items.length) {
    grid.innerHTML = '<div class="empty-state"><p>No courses available in this category.</p></div>';
    return;
  }

  grid.innerHTML = items
    .map((item) => {
      const imgSrc = DISH_IMAGES[item.id] || '/assets/dish-sides.jpg';
      const label = CATEGORY_LABELS[item.category] || item.category;
      return `
        <article class="dish-card" data-item-id="${escapeHtml(item.id)}">
          <div class="dish-media">
            <img src="${escapeHtml(imgSrc)}" alt="${escapeHtml(item.name)}" class="dish-img" loading="lazy" />
            <span class="dish-cat-tag">${escapeHtml(label)}</span>
          </div>
          <div class="dish-body">
            <h3 class="dish-title">${escapeHtml(item.name)}</h3>
            <p class="dish-desc">${escapeHtml(item.description)}</p>
            <div class="dish-footer">
              <span class="dish-included">Included in Tasting</span>
              <button type="button" class="btn-secondary btn-sm add-dish-btn" data-id="${escapeHtml(item.id)}">
                + Add to Round
              </button>
            </div>
          </div>
        </article>
      `;
    })
    .join('');

  grid.querySelectorAll('.add-dish-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const dish = items.find((i) => i.id === btn.dataset.id) || state.menuItems.find((i) => i.id === btn.dataset.id);
      if (dish) openCourseModal(dish);
    });
  });
}

/* --- Course Configuration Modal --- */
function openCourseModal(dish) {
  state.modalDish = dish;
  $('#modal-dish-category').textContent = CATEGORY_LABELS[dish.category] || dish.category;
  $('#modal-dish-name').textContent = dish.name;
  $('#modal-dish-desc').textContent = dish.description;
  $('#modal-quantity').value = '1';
  $('#modal-notes').value = '';

  const saucesFieldset = $('#modal-sauces-fieldset');
  const saucesList = $('#modal-sauces-list');

  if (dish.category === 'sauces') {
    saucesFieldset.hidden = true;
    saucesList.innerHTML = '';
  } else {
    saucesFieldset.hidden = false;
    saucesList.innerHTML = state.sauceOptions
      .map(
        (sauce) => `
          <label class="check-chip">
            <input type="checkbox" name="modal-sauces" value="${escapeHtml(sauce.name)}" />
            <span>${escapeHtml(sauce.name)}</span>
          </label>
        `
      )
      .join('');
  }

  $('#course-modal').hidden = false;
  $('#modal-quantity').focus();
}

function closeCourseModal() {
  $('#course-modal').hidden = true;
  state.modalDish = null;
}

function addItemToTray({ menuItemId, name, quantity, sauces, notes }) {
  state.tray.push({
    key: `${Date.now()}-${Math.random().toString(16).slice(2)}`,
    menuItemId,
    name,
    quantity,
    sauces,
    notes
  });
  renderTray();
  showToast(`Added ${quantity}× ${name} to ${state.activeTable} tray.`);
}

/* --- Round Tray --- */
function renderTray() {
  const list = $('#round-tray-list');
  const countEl = $('#tray-item-count');
  const fireBtn = $('#fire-round-btn');
  const clearBtn = $('#clear-tray-btn');

  const totalQty = state.tray.reduce((sum, item) => sum + item.quantity, 0);
  countEl.textContent = `${totalQty} ${totalQty === 1 ? 'item' : 'items'}`;
  fireBtn.disabled = state.tray.length === 0;
  clearBtn.disabled = state.tray.length === 0;

  if (state.tray.length === 0) {
    list.innerHTML = `
      <div class="empty-state">
        <p>Your round tray is empty.</p>
        <a href="#menu-section" class="text-link">Choose a course from the Tasting Menu &uarr;</a>
      </div>
    `;
    return;
  }

  list.innerHTML = state.tray
    .map((item) => {
      const sauceText = item.sauces.length ? `Sauces: ${item.sauces.join(', ')}` : 'No extra sauces';
      const noteText = item.notes ? ` · Note: ${item.notes}` : '';
      return `
        <div class="tray-item" data-key="${escapeHtml(item.key)}">
          <div>
            <div class="tray-item-name">${escapeHtml(item.name)}</div>
            <div class="tray-item-meta">${escapeHtml(sauceText + noteText)}</div>
          </div>
          <div class="tray-item-controls">
            <button type="button" class="qty-btn tray-dec" data-key="${escapeHtml(item.key)}" aria-label="Decrease quantity">&minus;</button>
            <span class="mono-value">${item.quantity}</span>
            <button type="button" class="qty-btn tray-inc" data-key="${escapeHtml(item.key)}" aria-label="Increase quantity">+</button>
            <button type="button" class="btn-ghost btn-sm tray-remove" data-key="${escapeHtml(item.key)}" aria-label="Remove item">&times;</button>
          </div>
        </div>
      `;
    })
    .join('');

  list.querySelectorAll('.tray-dec').forEach((btn) => {
    btn.addEventListener('click', () => {
      const entry = state.tray.find((i) => i.key === btn.dataset.key);
      if (!entry) return;
      if (entry.quantity > 1) {
        entry.quantity -= 1;
      } else {
        state.tray = state.tray.filter((i) => i.key !== btn.dataset.key);
      }
      renderTray();
    });
  });

  list.querySelectorAll('.tray-inc').forEach((btn) => {
    btn.addEventListener('click', () => {
      const entry = state.tray.find((i) => i.key === btn.dataset.key);
      if (entry && entry.quantity < 12) {
        entry.quantity += 1;
        renderTray();
      }
    });
  });

  list.querySelectorAll('.tray-remove').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.tray = state.tray.filter((i) => i.key !== btn.dataset.key);
      renderTray();
    });
  });
}

async function fireCurrentRound() {
  if (state.tray.length === 0) return;
  const fireBtn = $('#fire-round-btn');
  fireBtn.disabled = true;
  fireBtn.textContent = 'Firing to Hearth…';

  try {
    const payload = {
      tableNumber: state.activeTable,
      items: state.tray.map(({ menuItemId, quantity, sauces, notes }) => ({
        menuItemId,
        quantity,
        sauces,
        notes
      }))
    };

    const result = await apiRequest('/api/rounds', {
      method: 'POST',
      body: JSON.stringify(payload)
    });

    state.tray = [];
    renderTray();
    showToast(`Round #${result.roundNumber} fired for ${state.activeTable}.`);
    await Promise.all([loadTableTimeline(), loadKitchenQueue()]);
  } catch (err) {
    showToast(err.message, true);
  } finally {
    fireBtn.textContent = 'Fire Round to Kitchen';
    fireBtn.disabled = state.tray.length === 0;
  }
}

/* --- Table Timeline --- */
async function loadTableTimeline() {
  const container = $('#table-timeline-list');
  try {
    const data = await apiRequest(`/api/rounds/${encodeURIComponent(state.activeTable)}`);
    state.tableRounds = data.rounds;

    if (!data.rounds.length) {
      container.innerHTML = `
        <div class="empty-state">
          <p>No rounds fired yet for ${escapeHtml(state.activeTable)}.</p>
        </div>
      `;
      return;
    }

    container.innerHTML = data.rounds.map((round) => renderRoundCard(round, false)).join('');
  } catch (err) {
    container.innerHTML = `<div class="empty-state"><p>${escapeHtml(err.message)}</p></div>`;
  }
}

function renderRoundCard(round, includeKitchenControls) {
  const itemsMarkup = (round.items || [])
    .map((item) => {
      const details = [];
      if (item.sauces?.length) details.push(`Sauces: ${item.sauces.join(', ')}`);
      if (item.notes) details.push(`Note: ${item.notes}`);
      return `
        <li>
          <strong>${item.quantity}&times;</strong> ${escapeHtml(item.name)}
          ${details.length ? `<span class="round-item-sub">${escapeHtml(details.join(' · '))}</span>` : ''}
        </li>
      `;
    })
    .join('');

  let actionsMarkup = '';
  if (includeKitchenControls) {
    const buttons = [];
    if (round.status === 'pending') {
      buttons.push(`<button type="button" class="btn-primary btn-sm kitchen-status-btn" data-id="${round.id}" data-status="preparing">Start Preparing</button>`);
    }
    if (round.status === 'pending' || round.status === 'preparing') {
      buttons.push(`<button type="button" class="btn-secondary btn-sm kitchen-status-btn" data-id="${round.id}" data-status="served">Mark Served</button>`);
      buttons.push(`<button type="button" class="btn-ghost btn-sm kitchen-status-btn" data-id="${round.id}" data-status="cancelled">Cancel</button>`);
    }
    if (buttons.length) {
      actionsMarkup = `<div class="kitchen-actions">${buttons.join('')}</div>`;
    }
  }

  return `
    <article class="round-card" data-round-id="${round.id}">
      <div class="round-card-head">
        <div>
          <span class="round-number">${includeKitchenControls ? `${escapeHtml(round.table_number)} · ` : ''}Round #${round.round_number}</span>
          <span class="round-time">${escapeHtml(formatTimestamp(round.created_at))}</span>
        </div>
        <span class="status-pill status-${escapeHtml(round.status)}">${escapeHtml(round.status)}</span>
      </div>
      <ul class="round-items-list">${itemsMarkup}</ul>
      ${actionsMarkup}
    </article>
  `;
}

/* --- Kitchen Pass Drawer --- */
async function loadKitchenQueue() {
  const list = $('#kitchen-queue-list');
  const badge = $('#kitchen-active-count');

  try {
    const allData = await apiRequest('/api/rounds');
    state.kitchenRounds = allData.rounds;

    const activeCount = allData.rounds.filter((r) => r.status === 'pending' || r.status === 'preparing').length;
    badge.textContent = String(activeCount);

    let visible = allData.rounds;
    if (state.kitchenFilter === 'active') {
      visible = allData.rounds.filter((r) => r.status === 'pending' || r.status === 'preparing');
    } else if (state.kitchenFilter === 'served') {
      visible = allData.rounds.filter((r) => r.status === 'served');
    }

    if (!visible.length) {
      list.innerHTML = '<div class="empty-state"><p>No rounds match this pass filter.</p></div>';
      return;
    }

    list.innerHTML = visible.map((round) => renderRoundCard(round, true)).join('');

    list.querySelectorAll('.kitchen-status-btn').forEach((btn) => {
      btn.addEventListener('click', () => updateRoundStatus(btn.dataset.id, btn.dataset.status));
    });
  } catch (err) {
    list.innerHTML = `<div class="empty-state"><p>${escapeHtml(err.message)}</p></div>`;
  }
}

async function updateRoundStatus(roundId, status) {
  try {
    await apiRequest(`/api/rounds/${encodeURIComponent(roundId)}/status`, {
      method: 'PATCH',
      body: JSON.stringify({ status })
    });
    showToast(`Round #${roundId} marked ${status}.`);
    await Promise.all([loadKitchenQueue(), loadTableTimeline()]);
  } catch (err) {
    showToast(err.message, true);
  }
}

function setKitchenDrawerOpen(open) {
  const drawer = $('#kitchen-drawer');
  const backdrop = $('#kitchen-drawer-backdrop');
  const trigger = $('#toggle-kitchen-pass');

  drawer.classList.toggle('is-open', open);
  drawer.setAttribute('aria-hidden', String(!open));
  backdrop.hidden = !open;
  trigger.setAttribute('aria-expanded', String(open));

  if (open) {
    loadKitchenQueue();
  }
}

/* --- AI Plating Studio --- */
async function handlePlatingSubmit(event) {
  event.preventDefault();
  const btn = $('#generate-plating-btn');
  const img = $('#plating-preview-img');
  const modeTag = $('#plating-mode-tag');
  const chefNote = $('#plating-chef-note');
  const promptText = $('#plating-prompt-text');

  const protein = $('#plating-protein').value;
  const bun = $('#plating-bun').value;
  const side = $('#plating-side').value;
  const sauces = Array.from(document.querySelectorAll('#plating-sauces-group input:checked')).map((el) => el.value);

  btn.disabled = true;
  btn.textContent = 'Composing Plating…';
  modeTag.textContent = 'Rendering…';

  try {
    const data = await apiRequest('/api/ai-plating', {
      method: 'POST',
      body: JSON.stringify({ protein, bun, side, sauces })
    });

    img.src = data.image || data.imageUrl;
    modeTag.textContent = data.mode === 'live' ? 'Live Imagen Render' : 'Studio Preview';
    chefNote.textContent = data.chefNote || 'Custom hearth composition ready for plating.';
    promptText.textContent = data.note ? `${data.note}` : data.prompt;

    state.lastPlating = {
      suggestedMenuItemId: data.suggestedMenuItemId || 'wagyu-truffle',
      sauces,
      notes: `${bun} · Side: ${side}`
    };

    showToast('Plating composition updated.');
  } catch (err) {
    modeTag.textContent = 'Unavailable';
    showToast(err.message, true);
  } finally {
    btn.disabled = false;
    btn.textContent = 'Render Plated Preview';
  }
}

function queueLastPlating() {
  const menuItem = state.menuItems.find((item) => item.id === state.lastPlating.suggestedMenuItemId)
    || state.menuItems[0];
  if (!menuItem) {
    showToast('Menu is still loading. Please try again.', true);
    return;
  }

  addItemToTray({
    menuItemId: menuItem.id,
    name: menuItem.name,
    quantity: 1,
    sauces: state.lastPlating.sauces,
    notes: state.lastPlating.notes
  });

  document.querySelector('#rounds-section').scrollIntoView({ behavior: 'smooth' });
}

/* --- Reservations & Lookup --- */
function setDefaultReservationTime() {
  const input = $('#res-time');
  const date = new Date(Date.now() + 24 * 60 * 60 * 1000);
  date.setHours(19, 30, 0, 0);
  const pad = (n) => String(n).padStart(2, '0');
  const formatted = `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
  input.value = formatted;
}

async function handleReservationSubmit(event) {
  event.preventDefault();
  const btn = $('#submit-reservation-btn');
  btn.disabled = true;
  btn.textContent = 'Securing Seating…';

  const payload = {
    guestName: $('#res-name').value.trim(),
    email: $('#res-email').value.trim(),
    phone: $('#res-phone').value.trim(),
    partySize: Number($('#res-party').value),
    seatingTier: $('#res-tier').value,
    reservationTime: $('#res-time').value
  };

  try {
    const data = await apiRequest('/api/reservations', {
      method: 'POST',
      body: JSON.stringify(payload)
    });

    $('#confirmed-booking-code').textContent = data.bookingCode;
    $('#confirmed-booking-meta').textContent =
      `${payload.guestName} · Party of ${payload.partySize} · ${payload.seatingTier} · ${payload.reservationTime.replace('T', ' ')}`;
    $('#reservation-confirmation').hidden = false;
    $('#lookup-code-input').value = data.bookingCode;

    showToast(`Reservation confirmed: ${data.bookingCode}`);
  } catch (err) {
    showToast(err.message, true);
  } finally {
    btn.disabled = false;
    btn.textContent = 'Confirm Reservation';
  }
}

async function handleLookupSubmit(event) {
  event.preventDefault();
  const code = $('#lookup-code-input').value.trim().toUpperCase();
  const container = $('#lookup-result');
  if (!code) return;

  try {
    const res = await apiRequest(`/api/reservations/${encodeURIComponent(code)}`);
    container.innerHTML = `
      <div class="lookup-card">
        <div class="confirmation-head">
          <span class="mono-value">${escapeHtml(res.booking_code)}</span>
          <span class="status-pill status-served">${escapeHtml(res.status)}</span>
        </div>
        <dl class="lookup-details">
          <div><dt>Guest</dt><dd>${escapeHtml(res.guest_name)}</dd></div>
          <div><dt>Seating Tier</dt><dd>${escapeHtml(res.seating_tier)}</dd></div>
          <div><dt>Party Size</dt><dd>${escapeHtml(res.party_size)} Guests</dd></div>
          <div><dt>Reservation Time</dt><dd>${escapeHtml(String(res.reservation_time).replace('T', ' '))}</dd></div>
          <div><dt>Email</dt><dd>${escapeHtml(res.email)}</dd></div>
          <div><dt>Telephone</dt><dd>${escapeHtml(res.phone)}</dd></div>
        </dl>
      </div>
    `;
  } catch (err) {
    container.innerHTML = `<div class="empty-state"><p>${escapeHtml(err.message)}</p></div>`;
  }
}

/* --- Wiring & Initialization --- */
function bindEvents() {
  // Menu category filters
  $('#menu-filter-bar').addEventListener('click', (event) => {
    const tab = event.target.closest('.filter-tab');
    if (!tab) return;
    document.querySelectorAll('.filter-tab').forEach((el) => {
      el.classList.toggle('is-active', el === tab);
      el.setAttribute('aria-selected', String(el === tab));
    });
    loadMenu(tab.dataset.category);
  });

  // Active table selector
  $('#active-table-select').addEventListener('change', (event) => {
    state.activeTable = event.target.value;
    $('#rounds-table-display').textContent = state.activeTable;
    $('#timeline-table-label').textContent = state.activeTable;
    loadTableTimeline();
  });

  // Round tray actions
  $('#clear-tray-btn').addEventListener('click', () => {
    state.tray = [];
    renderTray();
  });
  $('#fire-round-btn').addEventListener('click', fireCurrentRound);
  $('#refresh-timeline-btn').addEventListener('click', loadTableTimeline);

  // Modal controls
  $('#close-course-modal').addEventListener('click', closeCourseModal);
  $('#cancel-course-modal').addEventListener('click', closeCourseModal);
  $('#course-modal').addEventListener('click', (event) => {
    if (event.target === $('#course-modal')) closeCourseModal();
  });

  $('#modal-qty-dec').addEventListener('click', () => {
    const input = $('#modal-quantity');
    input.value = String(Math.max(1, Number(input.value || 1) - 1));
  });
  $('#modal-qty-inc').addEventListener('click', () => {
    const input = $('#modal-quantity');
    input.value = String(Math.min(12, Number(input.value || 1) + 1));
  });

  $('#course-config-form').addEventListener('submit', (event) => {
    event.preventDefault();
    if (!state.modalDish) return;
    const quantity = Math.max(1, Math.min(12, Number($('#modal-quantity').value || 1)));
    const sauces = Array.from(document.querySelectorAll('#modal-sauces-list input:checked')).map((el) => el.value);
    const notes = $('#modal-notes').value.trim();

    addItemToTray({
      menuItemId: state.modalDish.id,
      name: state.modalDish.name,
      quantity,
      sauces,
      notes
    });
    closeCourseModal();
  });

  // Kitchen Pass Drawer
  $('#toggle-kitchen-pass').addEventListener('click', () => {
    const isOpen = $('#kitchen-drawer').classList.contains('is-open');
    setKitchenDrawerOpen(!isOpen);
  });
  $('#close-kitchen-drawer').addEventListener('click', () => setKitchenDrawerOpen(false));
  $('#kitchen-drawer-backdrop').addEventListener('click', () => setKitchenDrawerOpen(false));
  $('#kitchen-refresh-btn').addEventListener('click', loadKitchenQueue);

  document.querySelectorAll('.drawer-tab').forEach((tab) => {
    tab.addEventListener('click', () => {
      state.kitchenFilter = tab.dataset.filter;
      document.querySelectorAll('.drawer-tab').forEach((el) => el.classList.toggle('is-active', el === tab));
      loadKitchenQueue();
    });
  });

  // AI Plating Studio
  $('#plating-form').addEventListener('submit', handlePlatingSubmit);
  $('#queue-plating-btn').addEventListener('click', queueLastPlating);

  // Reservations
  $('#reservation-form').addEventListener('submit', handleReservationSubmit);
  $('#lookup-form').addEventListener('submit', handleLookupSubmit);
  $('#copy-booking-code-btn').addEventListener('click', async () => {
    const code = $('#confirmed-booking-code').textContent.trim();
    try {
      await navigator.clipboard.writeText(code);
      showToast(`Copied ${code} to clipboard.`);
    } catch {
      showToast(`Booking code: ${code}`);
    }
  });

  // Escape key closes modal/drawer
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      if (!$('#course-modal').hidden) closeCourseModal();
      if ($('#kitchen-drawer').classList.contains('is-open')) setKitchenDrawerOpen(false);
    }
  });
}

async function init() {
  setDefaultReservationTime();
  bindEvents();
  await Promise.all([checkHealth(), loadMenu('all'), loadTableTimeline(), loadKitchenQueue()]);
}

init();
