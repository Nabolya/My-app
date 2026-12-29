// Each user supplies their own key; it stays in this browser. Never commit keys.
let API_KEY = localStorage.getItem('skylife_api_key') || '';

let flightLog = JSON.parse(localStorage.getItem('skylife_log') || '[]');
let visitedCountries = JSON.parse(localStorage.getItem('skylife_countries') || '[]');
let rosterFlights = JSON.parse(localStorage.getItem('skylife_roster') || '[]');
let cityAlbums = JSON.parse(localStorage.getItem('skylife_albums') || '{}');
let currentAlbumCity = null;
let pendingRosterFlights = [];
let rosterImageBase64 = null;

const languages = [
  {code:'ar',name:'Arabic',flag:'🇸🇦'},{code:'fr',name:'French',flag:'🇫🇷'},
  {code:'es',name:'Spanish',flag:'🇪🇸'},{code:'zh',name:'Chinese',flag:'🇨🇳'},
  {code:'de',name:'German',flag:'🇩🇪'},{code:'ja',name:'Japanese',flag:'🇯🇵'},
  {code:'hi',name:'Hindi',flag:'🇮🇳'},{code:'tr',name:'Turkish',flag:'🇹🇷'},
];
let selectedLangs = ['ar','fr','es','zh'];

let packingItems = [];

function init() {
  document.getElementById('log-date').value = new Date().toISOString().split('T')[0];
  renderLangSelector();
  renderLog();
  updateStats();
  renderWorldMap();
  renderRosterUpcoming();
  renderAlbumsGrid();
  updateGreeting();
  updateNextFlight();
  initPWA();
}

function notify(msg, dur=3000) {
  const el = document.getElementById('notif');
  el.textContent = msg;
  el.classList.add('show');
  setTimeout(() => el.classList.remove('show'), dur);
}

function setLoading(id, on, txt='Thinking...') {
  const b = document.getElementById(id);
  if (!b) return;
  b.disabled = on;
  if (on) { b._orig = b.innerHTML; b.innerHTML = `<span class="loading-dots">${txt}</span>`; }
  else b.innerHTML = b._orig || b.innerHTML;
}

async function callAI(prompt, imageBase64=null, imageType="image/jpeg") {
  if (!API_KEY) {
    API_KEY = (prompt('Paste your Anthropic API key (saved only in this browser):') || '').trim();
    if (!API_KEY) throw new Error('An API key is needed for AI features.');
    localStorage.setItem('skylife_api_key', API_KEY);
  }
  try {
    let content;
    if (imageBase64) {
      content = [
        {type:'image',source:{type:'base64',media_type:imageType,data:imageBase64}},
        {type:'text',text:prompt}
      ];
    } else {
      content = prompt;
    }
    const res = await fetch('https://api.anthropic.com/v1/messages', {
      method:'POST',
      headers:{'Content-Type':'application/json','x-api-key':API_KEY,'anthropic-dangerous-direct-browser-access':'true','anthropic-version':'2023-06-01'},
      body:JSON.stringify({model:'claude-sonnet-4-6',max_tokens:2000,messages:[{role:'user',content}]})
    });
    const data = await res.json();
    if (data.error) throw new Error(data.error.message);
    return data.content[0].text;
  } catch(e) {
    notify('❌ AI error: ' + e.message);
    return null;
  }
}

// ===== TABS =====
function showTab(name) {
  document.querySelectorAll('.tab-content').forEach(t => t.classList.remove('active'));
  document.querySelectorAll('.nav-item').forEach(n => n.classList.remove('active'));
  document.getElementById('tab-' + name).classList.add('active');
  const tabMap = ['home','roster','briefing','layover','translator','jetlag','packing','logbook','albums','map'];
  const idx = tabMap.indexOf(name);
  const navItems = document.querySelectorAll('.nav-item');
  if (idx >= 0 && navItems[idx]) navItems[idx].classList.add('active');
  document.querySelectorAll('.bottom-nav-item').forEach(i => i.classList.toggle('active', i.dataset.tab === name));
}

// ===== GREETING =====
function updateGreeting() {
  const h = new Date().getHours();
  let g = h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening';
  const el = document.getElementById('home-greeting');
  if (el) el.textContent = g + ', Captain ✨';
}

// ===== NEXT FLIGHT =====
function updateNextFlight() {
  const today = new Date();
  today.setHours(0,0,0,0);
  const upcoming = rosterFlights
    .filter(f => { const d = new Date(f.date); d.setHours(0,0,0,0); return d >= today; })
    .sort((a,b) => new Date(a.date) - new Date(b.date));

  const noRoster = document.getElementById('no-roster-banner');
  const nfSection = document.getElementById('next-flight-section');

  if (upcoming.length === 0) {
    if (noRoster) noRoster.style.display = rosterFlights.length === 0 ? 'block' : 'none';
    if (nfSection) nfSection.style.display = 'none';
    return;
  }

  if (noRoster) noRoster.style.display = 'none';
  if (nfSection) nfSection.style.display = 'block';

  const next = upcoming[0];
  const nextDate = new Date(next.date);
  nextDate.setHours(0,0,0,0);
  const diffDays = Math.round((nextDate - today) / 86400000);

  document.getElementById('nf-route').textContent = next.from + ' → ' + next.to;
  document.getElementById('nf-date').textContent = nextDate.toLocaleDateString('en-GB',{weekday:'short',day:'numeric',month:'short'});
  document.getElementById('nf-flight').textContent = next.flight || '';
  document.getElementById('nf-std').textContent = next.std ? '🕐 ' + next.std : '';
  const cd = document.getElementById('nf-countdown');
  if (diffDays === 0) cd.textContent = '⚡ Today';
  else if (diffDays === 1) cd.textContent = '🌅 Tomorrow';
  else cd.textContent = '📅 In ' + diffDays + ' days';
}

// ===== ROSTER IMPORT =====
function handleRosterFile(e) {
  const file = e.target.files[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = ev => {
    const dataUrl = ev.target.result;
    document.getElementById('roster-preview-img').src = dataUrl;
    document.getElementById('roster-preview').style.display = 'block';
    rosterImageBase64 = dataUrl.split(',')[1];
  };
  reader.readAsDataURL(file);
}

async function readRoster() {
  if (!rosterImageBase64) return;
  setLoading('roster-read-btn', true, 'Reading your roster');

  const prompt = `This is a screenshot of an EgyptAir cabin crew flight roster from their intranet system.

Please extract ALL flight entries from this roster table. For each row that has flight information, extract:
- Date (in YYYY-MM-DD format)
- Day of week
- Route (e.g. CAI ALG or JED CAI)
- From city (3-letter code)
- To city (3-letter code)  
- Flight number (e.g. MS 845)
- STD (Scheduled Time of Departure, e.g. 0945)
- STA (Scheduled Time of Arrival, e.g. 1840)

Skip rows that are just days off (no route/flight info).

Return ONLY a JSON array, no other text. Example format:
[
  {"date":"2026-06-16","day":"TUE","from":"CAI","to":"ALG","flight":"MS845","std":"0945","sta":"1840"},
  {"date":"2026-06-18","day":"THU","from":"CAI","to":"JED","flight":"MS643","std":"2130","sta":""}
]`;

  const result = await callAI(prompt, rosterImageBase64);
  setLoading('roster-read-btn', false);

  if (!result) return;

  try {
    const clean = result.replace(/```json|```/g, '').trim();
    const flights = JSON.parse(clean);
    pendingRosterFlights = flights;
    renderParsedFlights(flights);
    document.getElementById('roster-result').style.display = 'block';
    notify('✅ Found ' + flights.length + ' flights in your roster!');
  } catch(e) {
    notify('⚠️ Could not parse roster — try a clearer screenshot');
  }
}

function renderParsedFlights(flights) {
  const list = document.getElementById('roster-flights-list');
  list.innerHTML = flights.map((f,i) => `
    <div class="flight-import-card">
      <div class="flight-import-check">✈️</div>
      <div style="flex:1">
        <div style="font-family:'Space Grotesk',sans-serif;font-weight:600">${f.from} → ${f.to}</div>
        <div style="font-size:12px;color:var(--text-secondary)">${f.date} · ${f.flight || ''} · ${f.std ? 'Dep '+f.std : ''} ${f.sta ? '· Arr '+f.sta : ''}</div>
      </div>
    </div>
  `).join('');
}

function importRosterFlights() {
  if (pendingRosterFlights.length === 0) return;
  rosterFlights = [...rosterFlights, ...pendingRosterFlights];
  // Deduplicate by date+from+to
  const seen = new Set();
  rosterFlights = rosterFlights.filter(f => {
    const key = f.date + f.from + f.to;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  localStorage.setItem('skylife_roster', JSON.stringify(rosterFlights));
  pendingRosterFlights = [];
  document.getElementById('roster-result').style.display = 'none';
  document.getElementById('roster-preview').style.display = 'none';
  rosterImageBase64 = null;
  renderRosterUpcoming();
  updateNextFlight();
  updateStats();
  notify('🎉 ' + rosterFlights.length + ' flights imported to your schedule!');
}

function renderRosterUpcoming() {
  const list = document.getElementById('roster-upcoming-list');
  if (!list) return;
  if (rosterFlights.length === 0) {
    list.innerHTML = '<div style="text-align:center;padding:30px;color:var(--text-muted);font-size:13px">No flights imported yet. Upload your roster above.</div>';
    return;
  }
  const sorted = [...rosterFlights].sort((a,b) => new Date(a.date) - new Date(b.date));
  list.innerHTML = sorted.map(f => {
    const d = new Date(f.date);
    const today = new Date(); today.setHours(0,0,0,0);
    const isPast = d < today;
    return `<div class="roster-flight-row" style="${isPast ? 'opacity:0.4' : ''}">
      <div class="roster-date">${d.toLocaleDateString('en-GB',{day:'numeric',month:'short'})}</div>
      <div class="roster-route">${f.from} → ${f.to}</div>
      <div style="display:flex;flex-direction:column;align-items:flex-end;gap:4px">
        ${f.flight ? `<span class="chip blue" style="font-size:11px">${f.flight}</span>` : ''}
        ${f.std ? `<span style="font-size:11px;color:var(--text-muted)">${f.std}</span>` : ''}
      </div>
      <button onclick="deleteRosterFlight('${f.date}','${f.from}','${f.to}')" style="background:none;border:none;color:var(--text-muted);cursor:pointer;font-size:14px;padding:4px">✕</button>
    </div>`;
  }).join('');
}

function deleteRosterFlight(date, from, to) {
  rosterFlights = rosterFlights.filter(f => !(f.date===date && f.from===from && f.to===to));
  localStorage.setItem('skylife_roster', JSON.stringify(rosterFlights));
  renderRosterUpcoming();
  updateNextFlight();
}

function clearRoster() {
  if (!confirm('Clear all imported flights?')) return;
  rosterFlights = [];
  localStorage.setItem('skylife_roster', JSON.stringify(rosterFlights));
  renderRosterUpcoming();
  updateNextFlight();
  notify('Roster cleared');
}

// ===== CAMERA =====
function openCamera(mode) {
  const input = document.createElement('input');
  input.type = 'file';
  input.accept = 'image/*';
  input.capture = 'environment';
  input.onchange = (e) => {
    if (mode === 'roster') {
      handleRosterFile(e);
    } else if (mode === 'album') {
      handleAlbumPhoto(e);
    }
  };
  input.click();
}

// ===== CITY ALBUMS =====
function renderAlbumsGrid() {
  const grid = document.getElementById('albums-grid');
  const empty = document.getElementById('albums-empty');
  const cities = Object.keys(cityAlbums);
  if (cities.length === 0) {
    grid.style.display = 'none';
    empty.style.display = 'block';
    return;
  }
  empty.style.display = 'none';
  grid.style.display = 'grid';
  grid.innerHTML = cities.map(city => {
    const photos = cityAlbums[city] || [];
    const cover = photos[0] || null;
    return `<div class="card" style="cursor:pointer;padding:0;overflow:hidden;border-radius:var(--radius)" onclick="openCityAlbum('${city}')">
      <div style="aspect-ratio:3/2;background:var(--sky-600);display:flex;align-items:center;justify-content:center;font-size:48px;overflow:hidden">
        ${cover ? `<img src="${cover}" style="width:100%;height:100%;object-fit:cover">` : '🌍'}
      </div>
      <div style="padding:12px 14px">
        <div style="font-family:'Space Grotesk',sans-serif;font-weight:600;margin-bottom:2px">${city}</div>
        <div style="font-size:12px;color:var(--text-secondary)">${photos.length} photo${photos.length!==1?'s':''}</div>
      </div>
    </div>`;
  }).join('');
}

function openCityAlbum(city) {
  currentAlbumCity = city;
  document.getElementById('albums-list-view').style.display = 'none';
  document.getElementById('albums-city-view').style.display = 'block';
  document.getElementById('album-city-title').textContent = city;
  renderAlbumPhotos();
}

function showAlbumsList() {
  currentAlbumCity = null;
  document.getElementById('albums-list-view').style.display = 'block';
  document.getElementById('albums-city-view').style.display = 'none';
  renderAlbumsGrid();
}

function renderAlbumPhotos() {
  const photos = cityAlbums[currentAlbumCity] || [];
  const grid = document.getElementById('album-photos-grid');
  const empty = document.getElementById('album-empty-msg');
  document.getElementById('album-city-count').textContent = photos.length + ' photo' + (photos.length!==1?'s':'');
  if (photos.length === 0) {
    grid.innerHTML = '';
    empty.style.display = 'block';
    return;
  }
  empty.style.display = 'none';
  grid.innerHTML = photos.map((src, i) => `
    <div class="photo-thumb">
      <img src="${src}" loading="lazy" onclick="openLightbox('${currentAlbumCity}',${i})">
      <button class="photo-delete" onclick="deletePhoto('${currentAlbumCity}',${i},event)">✕</button>
    </div>
  `).join('');
}

function handleAlbumPhoto(e) {
  const files = Array.from(e.target.files || [e.target.files[0]]).filter(Boolean);
  if (!files.length || !currentAlbumCity) return;
  let loaded = 0;
  files.forEach(file => {
    const reader = new FileReader();
    reader.onload = ev => {
      if (!cityAlbums[currentAlbumCity]) cityAlbums[currentAlbumCity] = [];
      cityAlbums[currentAlbumCity].push(ev.target.result);
      loaded++;
      if (loaded === files.length) {
        saveAlbums();
        renderAlbumPhotos();
        notify('📸 ' + files.length + ' photo' + (files.length>1?'s':'') + ' added to ' + currentAlbumCity + '!');
      }
    };
    reader.readAsDataURL(file);
  });
}

function handleAlbumGallery(e) {
  handleAlbumPhoto(e);
}

function deletePhoto(city, idx, event) {
  event.stopPropagation();
  cityAlbums[city].splice(idx, 1);
  saveAlbums();
  renderAlbumPhotos();
}

function saveAlbums() {
  try {
    localStorage.setItem('skylife_albums', JSON.stringify(cityAlbums));
  } catch(e) {
    notify('⚠️ Storage full — try deleting some photos');
  }
}

function openLightbox(city, idx) {
  const src = cityAlbums[city][idx];
  document.getElementById('lightboxImg').src = src;
  document.getElementById('photoLightbox').classList.add('show');
}

function closeLightbox() {
  document.getElementById('photoLightbox').classList.remove('show');
  document.getElementById('lightboxImg').src = '';
}

function promptNewAlbum() {
  const city = prompt('Enter city name for new album:');
  if (!city || !city.trim()) return;
  const name = city.trim();
  if (!cityAlbums[name]) cityAlbums[name] = [];
  saveAlbums();
  openCityAlbum(name);
  showTab('albums');
}

// ===== LOGBOOK =====
function addLogEntry() {
  const from = document.getElementById('log-from').value.trim();
  const to = document.getElementById('log-to').value.trim();
  const date = document.getElementById('log-date').value;
  const dur = document.getElementById('log-dur').value.trim();
  const notes = document.getElementById('log-notes').value.trim();
  if (!from || !to) { notify('Enter departure and arrival city'); return; }

  const entry = { from, to, date, dur, notes, id: Date.now() };
  flightLog.push(entry);
  localStorage.setItem('skylife_log', JSON.stringify(flightLog));

  // Auto-create album for destination city
  const cityName = to.replace(/\s*\(.*\)/, '').trim();
  if (cityName && !cityAlbums[cityName]) {
    cityAlbums[cityName] = [];
    saveAlbums();
  }

  document.getElementById('log-from').value = '';
  document.getElementById('log-to').value = '';
  document.getElementById('log-dur').value = '';
  document.getElementById('log-notes').value = '';
  document.getElementById('log-date').value = new Date().toISOString().split('T')[0];

  renderLog();
  updateStats();
  renderAlbumsGrid();
  notify('✈️ Flight logged! Album created for ' + cityName);
}

function renderLog() {
  const list = document.getElementById('log-entries');
  const count = document.getElementById('log-count');
  count.textContent = flightLog.length + ' flights';
  if (flightLog.length === 0) {
    list.innerHTML = '<div style="text-align:center;padding:40px;color:var(--text-muted);font-size:14px">No flights logged yet ✈️</div>';
    return;
  }
  const sorted = [...flightLog].sort((a,b) => new Date(b.date) - new Date(a.date));
  list.innerHTML = sorted.map(e => {
    const cityName = e.to.replace(/\s*\(.*\)/, '').trim();
    const hasAlbum = cityAlbums[cityName] && cityAlbums[cityName].length > 0;
    return `<div class="log-entry" onclick="goToAlbum('${cityName}')">
      <div style="font-size:22px">✈️</div>
      <div style="flex:1">
        <div class="log-route">${e.from} → ${e.to}</div>
        <div class="log-meta">${e.date || ''}${e.dur ? ' · ' + e.dur : ''}${e.notes ? ' · ' + e.notes.substring(0,60) + (e.notes.length>60?'...':'') : ''}</div>
      </div>
      ${hasAlbum ? `<span class="chip blue" style="font-size:11px">📸 ${cityAlbums[cityName].length}</span>` : '<span class="chip" style="font-size:11px">📷 Add photos</span>'}
      <button onclick="deleteLog(${e.id},event)" style="background:none;border:none;color:var(--text-muted);cursor:pointer;font-size:16px;padding:4px">✕</button>
    </div>`;
  }).join('');
}

function deleteLog(id, event) {
  event.stopPropagation();
  flightLog = flightLog.filter(e => e.id !== id);
  localStorage.setItem('skylife_log', JSON.stringify(flightLog));
  renderLog();
  updateStats();
}

function goToAlbum(city) {
  if (!cityAlbums[city]) cityAlbums[city] = [];
  showTab('albums');
  openCityAlbum(city);
}

// ===== STATS =====
function updateStats() {
  document.getElementById('stat-flights').textContent = flightLog.length + rosterFlights.length;
  document.getElementById('stat-countries').textContent = visitedCountries.length;
  let totalHours = 0;
  flightLog.forEach(e => {
    if (e.dur) { const m = e.dur.match(/(\d+)h/); if(m) totalHours += parseInt(m[1]); }
    else totalHours += 4;
  });
  rosterFlights.forEach(() => totalHours += 4);
  document.getElementById('stat-hours').textContent = totalHours + 'h';
}

// ===== BRIEFING =====
async function generateBriefing() {
  const from = document.getElementById('brief-from').value.trim();
  const to = document.getElementById('brief-to').value.trim();
  const pax = document.getElementById('brief-pax').value;
  if (!from || !to) { notify('Please fill in departure and destination'); return; }
  setLoading('brief-btn', true, 'Generating briefing');
  document.getElementById('briefing-result').style.display = 'block';
  document.getElementById('brief-ai-content').innerHTML = '<span class="loading-dots">Generating your briefing</span>';
  const prompt = `You are SkyLife, an AI assistant for EgyptAir flight attendants. Generate a concise, practical flight briefing.
Route: ${from} → ${to} | Passenger profile: ${pax}
Include: 🌍 Destination Overview · 🕐 Local Time & Timezone (vs Cairo) · 💱 Currency & Tipping · 🗣️ Language & 3 key greetings with pronunciation · ✈️ Passenger Notes for this profile · 🌤️ Typical Weather · ⚠️ Cultural Notes (dress, customs, taboos) · 🏥 Medical/Health notes
Keep each section 2-3 lines. Be specific and practical, not generic. You are talking to an Egyptian cabin crew member.`;
  const result = await callAI(prompt);
  if (result) {
    document.getElementById('brief-ai-content').textContent = result;
    document.getElementById('briefing-cards').innerHTML = `
      <div class="briefing-item"><div class="briefing-item-label">Route</div><div class="briefing-item-val">${from} → ${to}</div></div>
      <div class="briefing-item"><div class="briefing-item-label">Passenger Profile</div><div class="briefing-item-val">${pax}</div></div>
      <div class="briefing-item"><div class="briefing-item-label">Status</div><div class="briefing-item-val"><span class="chip green">✓ Ready to fly</span></div></div>
      <div class="briefing-item"><div class="briefing-item-label">Powered by</div><div class="briefing-item-val"><span class="chip blue">SkyLife AI</span></div></div>`;
  }
  setLoading('brief-btn', false);
}

// ===== LAYOVER =====
async function generateLayover() {
  const city = document.getElementById('layover-city').value.trim();
  const hours = document.getElementById('layover-hours').value;
  const prefs = document.getElementById('layover-prefs').value.trim();
  const budget = document.getElementById('layover-budget').value;
  if (!city || !hours) { notify('Enter city and layover duration'); return; }
  setLoading('layover-btn', true, 'Planning your layover');
  document.getElementById('layover-result').style.display = 'block';
  document.getElementById('layover-content').innerHTML = '<span class="loading-dots">Building your itinerary</span>';
  const prompt = `You are SkyLife, a layover AI for EgyptAir cabin crew.
City: ${city} | Duration: ${hours} hours | Interests: ${prefs||'general sightseeing and local food'} | Budget: ${budget}
Create a practical layover guide:
⏰ TIME BREAKDOWN — realistic time after airport transfer
🗺️ ITINERARY — hour-by-hour with specific places and neighborhoods
🍽️ MUST-EAT — 3 specific food recommendations with dish names
🚇 GETTING AROUND — best transport, apps to download, costs
💡 PRO TIPS — things a flight attendant should know
⚠️ AVOID — common tourist traps or safety notes
Keep it practical. The crew member is Egyptian and based in Cairo.`;
  const result = await callAI(prompt);
  if (result) document.getElementById('layover-content').textContent = result;
  setLoading('layover-btn', false);
}

// ===== TRANSLATOR =====
function renderLangSelector() {
  const el = document.getElementById('lang-selector');
  if (!el) return;
  el.innerHTML = languages.map(l => `
    <button onclick="toggleLang('${l.code}',this)" class="btn ${selectedLangs.includes(l.code)?'btn-primary':'btn-secondary'}" style="font-size:12px;padding:8px 14px">
      ${l.flag} ${l.name}
    </button>`).join('');
}

function toggleLang(code, btn) {
  if (selectedLangs.includes(code)) {
    if (selectedLangs.length === 1) return;
    selectedLangs = selectedLangs.filter(l => l !== code);
    btn.className = 'btn btn-secondary';
    btn.style.fontSize = '12px'; btn.style.padding = '8px 14px';
  } else {
    selectedLangs.push(code);
    btn.className = 'btn btn-primary';
    btn.style.fontSize = '12px'; btn.style.padding = '8px 14px';
  }
}

function setPhrase(btn) {
  document.getElementById('trans-phrase').value = btn.textContent.trim();
}

async function translatePhrase() {
  const phrase = document.getElementById('trans-phrase').value.trim();
  if (!phrase) { notify('Enter a phrase to translate'); return; }
  setLoading('trans-btn', true, 'Translating');
  const langs = languages.filter(l => selectedLangs.includes(l.code)).map(l => l.name).join(', ');
  const prompt = `Translate this cabin crew phrase into: ${langs}
Phrase: "${phrase}"
Return JSON only, no other text:
{"translations":{"French":"...","Spanish":"..."},"pronunciation":"Brief pronunciation tips for each language in 1 line each"}`;
  const result = await callAI(prompt);
  setLoading('trans-btn', false);
  if (!result) return;
  try {
    const clean = result.replace(/```json|```/g,'').trim();
    const data = JSON.parse(clean);
    const phrasesEl = document.getElementById('trans-phrases');
    phrasesEl.innerHTML = Object.entries(data.translations).map(([lang,text]) => {
      const l = languages.find(x => x.name===lang);
      return `<div class="phrase-item"><div class="phrase-lang">${l?l.flag+' ':''} ${lang}</div><div class="phrase-text">${text}</div></div>`;
    }).join('');
    document.getElementById('trans-pronunciation').textContent = data.pronunciation || '';
    document.getElementById('trans-result').style.display = 'block';
  } catch(e) {
    notify('Translation error — try again');
  }
}

// ===== JET LAG =====
async function generateJetlag() {
  const from = document.getElementById('jl-from').value.trim();
  const to = document.getElementById('jl-to').value.trim();
  const dep = document.getElementById('jl-dep').value;
  const dur = document.getElementById('jl-dur').value.trim();
  const type = document.getElementById('jl-type').value;
  if (!from || !to) { notify('Enter departure and arrival cities'); return; }
  setLoading('jl-btn', true, 'Calculating your plan');
  const prompt = `You are a sleep science expert for airline crew. Build a jet lag recovery plan.
From: ${from} | To: ${to} | Departure: ${dep} | Duration: ${dur} | Chronotype: ${type}
1. Calculate timezone difference and jet lag severity (0-10 scale)
2. Return JSON: {"score":7,"label":"Severe jet lag expected","hoursDiff":9,"plan":"Full hour-by-hour recovery plan with sleep timing, light exposure, meal timing, melatonin suggestions, exercise. Make it practical for a cabin crew member returning to duty."}
JSON only, no other text.`;
  const result = await callAI(prompt);
  setLoading('jl-btn', false);
  if (!result) return;
  try {
    const clean = result.replace(/```json|```/g,'').trim();
    const data = JSON.parse(clean);
    document.getElementById('jl-score-label').textContent = data.label || '';
    document.getElementById('jl-hours-diff').textContent = (data.hoursDiff||0) + 'h time shift';
    document.getElementById('jl-bar').style.width = Math.min(100,(data.score||5)*10) + '%';
    document.getElementById('jl-content').textContent = data.plan || '';
    document.getElementById('jl-result').style.display = 'block';
  } catch(e) {
    notify('Could not parse plan — try again');
  }
}

// ===== PACKING =====
async function generatePacking() {
  const dest = document.getElementById('pack-dest').value.trim();
  const season = document.getElementById('pack-season').value;
  const dur = document.getElementById('pack-dur').value;
  const plans = document.getElementById('pack-plans').value.trim();
  if (!dest) { notify('Enter a destination'); return; }
  setLoading('pack-btn', true, 'Building your list');
  const prompt = `Create a packing list for an EgyptAir cabin crew member.
Destination: ${dest} | Season: ${season} | Layover: ${dur} | Plans: ${plans||'general sightseeing'}
Return JSON only:
{"categories":[{"name":"Clothing","items":["Item 1","Item 2"]},{"name":"Toiletries","items":[]},{"name":"Documents & Cards","items":[]},{"name":"Tech & Gadgets","items":[]},{"name":"Cabin Crew Essentials","items":[]},{"name":"Destination Specific","items":[]}]}
Be specific. Include destination-appropriate items. No padding.`;
  const result = await callAI(prompt);
  setLoading('pack-btn', false);
  if (!result) return;
  try {
    const clean = result.replace(/```json|```/g,'').trim();
    const data = JSON.parse(clean);
    packingItems = [];
    data.categories.forEach(cat => cat.items.forEach(item => packingItems.push({text:item,cat:cat.name,checked:false,id:Math.random()})));
    renderPackingList(data.categories);
    document.getElementById('pack-result').style.display = 'block';
  } catch(e) {
    notify('Could not generate list — try again');
  }
}

function renderPackingList(categories) {
  const list = document.getElementById('pack-list');
  list.innerHTML = categories.map(cat => `
    <div style="margin-bottom:20px">
      <div style="font-size:12px;font-weight:600;text-transform:uppercase;letter-spacing:0.08em;color:var(--text-muted);margin-bottom:8px">${cat.name}</div>
      ${cat.items.map((item,i) => `
        <div class="pack-item" id="pi-${item.replace(/\s/g,'_')}" onclick="togglePack(this)">
          <div class="pack-checkbox"></div>
          <div class="pack-text">${item}</div>
        </div>`).join('')}
    </div>`).join('');
}

function togglePack(el) { el.classList.toggle('checked'); }
function uncheckAll() { document.querySelectorAll('.pack-item').forEach(el => el.classList.remove('checked')); }

// ===== WORLD MAP =====
const countriesData = [
  {name:'Egypt',d:'M 570 195 L 590 195 L 600 205 L 600 225 L 585 240 L 570 240 L 560 225 L 560 205 Z',id:'EG'},
  {name:'Saudi Arabia',d:'M 605 200 L 640 195 L 650 210 L 645 235 L 620 250 L 600 240 L 600 220 Z',id:'SA'},
  {name:'UAE',d:'M 645 215 L 660 210 L 665 225 L 650 232 L 640 228 Z',id:'AE'},
  {name:'United Kingdom',d:'M 475 120 L 485 115 L 490 130 L 480 140 L 470 135 Z',id:'GB'},
  {name:'France',d:'M 478 140 L 498 138 L 502 158 L 485 165 L 470 158 L 470 145 Z',id:'FR'},
  {name:'Germany',d:'M 498 128 L 515 125 L 520 145 L 505 150 L 498 138 Z',id:'DE'},
  {name:'Spain',d:'M 455 155 L 480 148 L 480 165 L 462 170 L 448 165 Z',id:'ES'},
  {name:'Italy',d:'M 500 150 L 512 148 L 518 165 L 512 178 L 505 172 L 500 160 Z',id:'IT'},
  {name:'Turkey',d:'M 540 155 L 575 150 L 580 165 L 565 172 L 538 170 Z',id:'TR'},
  {name:'India',d:'M 640 190 L 675 185 L 685 215 L 670 240 L 655 245 L 640 230 L 638 205 Z',id:'IN'},
  {name:'China',d:'M 700 150 L 760 145 L 765 185 L 745 195 L 710 195 L 695 175 Z',id:'CN'},
  {name:'Japan',d:'M 775 155 L 785 150 L 790 168 L 778 172 Z',id:'JP'},
  {name:'USA',d:'M 150 145 L 280 140 L 290 175 L 270 190 L 200 192 L 145 180 L 140 162 Z',id:'US'},
  {name:'Canada',d:'M 140 90 L 290 85 L 295 140 L 155 145 L 140 120 Z',id:'CA'},
  {name:'Brazil',d:'M 255 250 L 320 245 L 330 295 L 305 315 L 265 310 L 248 285 Z',id:'BR'},
  {name:'Australia',d:'M 730 290 L 800 285 L 810 335 L 785 350 L 740 345 L 725 320 Z',id:'AU'},
  {name:'South Africa',d:'M 530 295 L 565 290 L 570 330 L 550 342 L 528 328 Z',id:'ZA'},
  {name:'Russia',d:'M 530 80 L 800 75 L 805 130 L 775 140 L 530 135 Z',id:'RU'},
  {name:'Kenya',d:'M 570 248 L 590 245 L 595 270 L 578 278 L 563 270 Z',id:'KE'},
  {name:'Morocco',d:'M 455 175 L 478 172 L 480 192 L 462 195 L 452 187 Z',id:'MA'},
  {name:'Thailand',d:'M 710 218 L 722 215 L 726 235 L 715 242 L 708 232 Z',id:'TH'},
  {name:'Singapore',d:'M 722 252 L 728 250 L 730 256 L 724 258 Z',id:'SG'},
  {name:'Greece',d:'M 525 158 L 538 155 L 540 170 L 528 172 Z',id:'GR'},
  {name:'Netherlands',d:'M 488 128 L 498 126 L 500 135 L 490 136 Z',id:'NL'},
  {name:'Jordan',d:'M 592 192 L 602 188 L 605 200 L 595 205 Z',id:'JO'},
  {name:'Kuwait',d:'M 618 196 L 626 192 L 628 200 L 620 202 Z',id:'KW'},
  {name:'Qatar',d:'M 630 212 L 636 210 L 637 218 L 631 218 Z',id:'QA'},
  {name:'Indonesia',d:'M 740 258 L 800 255 L 805 272 L 778 278 L 742 275 Z',id:'ID'},
  {name:'South Korea',d:'M 768 158 L 778 155 L 780 168 L 770 170 Z',id:'KR'},
  {name:'Mexico',d:'M 155 185 L 215 182 L 218 210 L 195 218 L 158 210 Z',id:'MX'},
  {name:'Argentina',d:'M 255 315 L 285 312 L 288 365 L 268 372 L 252 355 Z',id:'AR'},
  {name:'Nigeria',d:'M 490 240 L 520 236 L 524 262 L 505 268 L 487 258 Z',id:'NG'},
  {name:'Ethiopia',d:'M 570 242 L 598 238 L 602 262 L 582 270 L 563 260 Z',id:'ET'},
  {name:'Sweden',d:'M 510 90 L 522 85 L 525 115 L 512 118 Z',id:'SE'},
  {name:'Pakistan',d:'M 638 182 L 658 178 L 662 200 L 645 205 L 636 195 Z',id:'PK'},
  {name:'Iraq',d:'M 592 172 L 612 168 L 617 188 L 600 195 L 588 185 Z',id:'IQ'},
  {name:'Iran',d:'M 612 162 L 648 158 L 652 182 L 630 190 L 608 180 Z',id:'IR'},
];

function renderWorldMap() {
  const svg = document.getElementById('mapSvg');
  svg.innerHTML = `<rect width="1000" height="500" fill="#111c35"/>`;
  countriesData.forEach(c => {
    const visited = visitedCountries.includes(c.id);
    const path = document.createElementNS('http://www.w3.org/2000/svg','path');
    path.setAttribute('d',c.d);
    path.setAttribute('class',visited?'country-visited':'country-default');
    path.setAttribute('stroke','#0d1425');
    path.setAttribute('stroke-width','1');
    path.addEventListener('click',()=>toggleCountry(c.id,c.name));
    svg.appendChild(path);
    if (['US','RU','CN','BR','AU','CA','IN'].includes(c.id)) {
      const nums = c.d.match(/[\d.]+/g).map(Number);
      let sx=0,sy=0,cnt=0;
      for(let i=0;i<nums.length-1;i+=2){sx+=nums[i];sy+=nums[i+1];cnt++;}
      const text = document.createElementNS('http://www.w3.org/2000/svg','text');
      text.setAttribute('x',sx/cnt); text.setAttribute('y',sy/cnt);
      text.setAttribute('text-anchor','middle'); text.setAttribute('fill','#8fa3c8');
      text.setAttribute('font-size','8'); text.setAttribute('pointer-events','none');
      text.textContent = c.id;
      svg.appendChild(text);
    }
  });
  updateVisitedList();
}

function toggleCountry(id,name) {
  if (visitedCountries.includes(id)) visitedCountries = visitedCountries.filter(c=>c!==id);
  else visitedCountries.push(id);
  localStorage.setItem('skylife_countries',JSON.stringify(visitedCountries));
  renderWorldMap(); updateStats();
  notify(visitedCountries.includes(id)?'✅ Visited: '+name:'Removed: '+name);
}

function updateVisitedList() {
  document.getElementById('visited-list').innerHTML = visitedCountries.map(id=>{
    const c=countriesData.find(c=>c.id===id);
    return c?`<span class="chip blue">✈️ ${c.name}</span>`:'';
  }).join('');
  document.getElementById('map-count').textContent = visitedCountries.length + ' countries visited';
}

function clearMap() {
  visitedCountries=[];
  localStorage.setItem('skylife_countries','[]');
  renderWorldMap(); updateStats(); notify('Map cleared');
}

// ===== PWA =====
let deferredInstall = null;
function initPWA() {
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('./sw.js').catch(()=>{});
  }
  window.addEventListener('beforeinstallprompt', e => {
    e.preventDefault(); deferredInstall = e;
    if (!localStorage.getItem('skylife_install_dismissed')) {
      setTimeout(()=>document.getElementById('installBanner').classList.add('show'), 3000);
    }
  });
  window.addEventListener('appinstalled',()=>{
    document.getElementById('installBanner').classList.remove('show');
    notify('🎉 SkyLife installed! Find it on your home screen.');
  });
  const isIos = /iphone|ipad|ipod/i.test(navigator.userAgent);
  const isStandalone = window.matchMedia('(display-mode: standalone)').matches || navigator.standalone;
  if (isIos && !isStandalone && !localStorage.getItem('skylife_install_dismissed')) {
    setTimeout(()=>document.getElementById('installBanner').classList.add('show'), 4000);
  }
}
function triggerInstall() {
  const isIos = /iphone|ipad|ipod/i.test(navigator.userAgent);
  if (isIos) { document.getElementById('iosOverlay').classList.add('show'); document.getElementById('installBanner').classList.remove('show'); }
  else if (deferredInstall) { deferredInstall.prompt(); deferredInstall.userChoice.then(()=>{ deferredInstall=null; document.getElementById('installBanner').classList.remove('show'); }); }
  else notify('📲 Use "Add to Home Screen" in your browser menu');
}
function dismissBanner() {
  document.getElementById('installBanner').classList.remove('show');
  localStorage.setItem('skylife_install_dismissed','1');
}

init();
