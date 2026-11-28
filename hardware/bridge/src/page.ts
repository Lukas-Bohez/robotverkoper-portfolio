/**
 * The web page of the bridge (http://localhost:4310): the node drawn with its LED, buzzer and button, live. With a real
 * ESP32 it shows what the real LED does; without one it is the node itself (the button can be pressed here), so the
 * whole chain can be shown on any computer. No libraries: plain HTML, CSS and a little script.
 */
export const PAGE = `<!doctype html>
<html lang="nl">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>ESP32-node van de robot</title>
<style>
  :root { --bg: #f8fafc; --card: #ffffff; --text: #0f172a; --muted: #475569; --border: #e2e8f0; --led-off: #cbd5e1; }
  @media (prefers-color-scheme: dark) {
    :root { --bg: #0f172a; --card: #1e293b; --text: #f8fafc; --muted: #cbd5e1; --border: #334155; --led-off: #334155; }
  }
  * { box-sizing: border-box; }
  body { margin: 0; padding: 24px 16px; background: var(--bg); color: var(--text); font: 16px/1.5 system-ui, sans-serif; }
  main { max-width: 760px; margin: 0 auto; display: grid; gap: 16px; }
  h1 { font-size: 24px; margin: 0; }
  .card { background: var(--card); border: 1px solid var(--border); border-radius: 16px; padding: 24px; }
  .muted { color: var(--muted); }
  .pill { display: inline-block; padding: 2px 12px; border-radius: 999px; font-size: 14px; border: 1px solid var(--border); }
  .pill.ok { background: #dcfce7; color: #14532d; border-color: #86efac; }
  .pill.wait { background: #fef3c7; color: #78350f; border-color: #fcd34d; }
  .pill.virtual { background: #e0e7ff; color: #312e81; border-color: #a5b4fc; }
  .board { display: flex; align-items: center; justify-content: space-around; gap: 16px; flex-wrap: wrap; }
  .part { display: grid; justify-items: center; gap: 8px; min-width: 120px; }
  .led { width: 96px; height: 96px; border-radius: 50%; background: var(--led-off); border: 4px solid var(--border); transition: background .15s, box-shadow .15s; }
  .led.on { box-shadow: 0 0 36px 8px var(--glow, transparent); }
  .led.slow { animation: slow 2s steps(1) infinite; }
  .led.fast { animation: fast .5s steps(1) infinite; }
  .led.pulse { animation: pulse 1s steps(1) infinite; }
  @keyframes slow { 50% { background: var(--led-off); box-shadow: none; } }
  @keyframes fast { 50% { background: var(--led-off); box-shadow: none; } }
  @keyframes pulse { 0%, 88% { opacity: 1; } 88.01%, 100% { background: var(--led-off); box-shadow: none; } }
  .buzzer { width: 72px; height: 72px; border-radius: 50%; border: 4px solid var(--border); display: grid; place-items: center; font-size: 28px; }
  .buzzer.sound { animation: shake .4s infinite; border-color: #ef4444; }
  @keyframes shake { 0%,100% { transform: translateX(0); } 25% { transform: translateX(-3px); } 75% { transform: translateX(3px); } }
  button { font: inherit; padding: 10px 20px; border-radius: 10px; border: 1px solid var(--border); background: var(--card); color: var(--text); cursor: pointer; min-height: 44px; }
  button:hover:not(:disabled) { border-color: #6366f1; }
  [hidden] { display: none !important; }
  button:disabled { opacity: .5; cursor: not-allowed; }
  button:focus-visible { outline: 3px solid #6366f1; outline-offset: 2px; }
  .level { position: relative; width: 160px; height: 160px; border-radius: 50%; border: 4px solid var(--border); background: var(--bg); }
  .level::before, .level::after { content: ''; position: absolute; background: var(--border); }
  .level::before { left: 50%; top: 8px; bottom: 8px; width: 1px; }
  .level::after { top: 50%; left: 8px; right: 8px; height: 1px; }
  .bubble { position: absolute; width: 28px; height: 28px; margin: -14px 0 0 -14px; border-radius: 50%; background: #22c55e; left: 50%; top: 50%; transition: left .1s, top .1s, background .1s; }
  .bubble.tilted { background: #ef4444; }
  .sliders { display: grid; gap: 8px; width: 100%; }
  .sliders label { display: grid; grid-template-columns: 90px 1fr 56px; gap: 8px; align-items: center; font-size: 14px; }
  ul { list-style: none; margin: 0; padding: 0; display: grid; gap: 4px; font-size: 14px; }
  dl { display: grid; grid-template-columns: max-content 1fr; gap: 4px 16px; margin: 0; }
  dt { color: var(--muted); } dd { margin: 0; overflow-wrap: anywhere; }
  button:disabled { opacity: .6; cursor: default; }
  input[type="range"] { width: 100%; min-width: 0; }
  @media (max-width: 380px) {
    .sliders label { grid-template-columns: minmax(0, 1fr) auto; }
    .sliders input { grid-row: 2; grid-column: 1 / -1; }
  }
  @media (prefers-reduced-motion: reduce) { .led.slow, .led.fast, .led.pulse, .buzzer.sound, .bubble { animation: none; transition: none; } }
</style>
</head>
<body>
<main>
  <header>
    <h1>ESP32-node van de robot</h1>
    <p class="muted">Toont wat de LED, de buzzer en de knop van de ESP32 doen. Groen is goed, rood is defect.</p>
  </header>

  <section class="card">
    <p><span id="mode" class="pill wait" role="status">Zoekt de ESP32…</span></p>
    <div class="board">
      <div class="part"><div id="led" class="led" role="img" aria-label="RGB-LED"></div><span class="muted">RGB-LED</span></div>
      <div class="part"><div id="buzzer" class="buzzer" role="img" aria-label="Buzzer">🔔</div><span class="muted">Buzzer</span></div>
      <div class="part">
        <button id="short" type="button" disabled>Knop (kort): opgelost</button>
        <button id="long" type="button" disabled>Knop (2 s): defect melden</button>
        <span id="realbutton" class="muted" hidden>Druk op de knop op het breadboard</span>
      </div>
    </div>
  </section>

  <p id="action-error" role="status" class="muted" hidden></p>
  <section id="sensor" class="card" hidden>
    <h2 style="margin-top:0;font-size:18px">Bewegingssensor (MPU-6050)</h2>
    <div class="board">
      <div class="part"><div class="level" role="img" aria-label="Waterpas van de sensor"><div id="bubble" class="bubble"></div></div><span class="muted">Waterpas</span></div>
      <dl>
        <dt>Kanteling</dt><dd id="tilt">–</dd>
        <dt>Versnelling</dt><dd id="accel">–</dd>
        <dt>Draaiing</dt><dd id="gyro">–</dd>
        <dt>Temperatuur</dt><dd id="temp">–</dd>
      </dl>
    </div>
    <p class="muted" style="margin-bottom:0">Bij meer dan 50° kanteling (0,6 s) of een schok loopt de robot in de app vast. <button id="zero" type="button" disabled>Nulpunt instellen</button></p>
    <div id="virtualsensor" class="sliders" hidden>
      <p class="muted" style="margin-bottom:0">Virtuele sensor: kantel hem zelf.</p>
      <label>Kantelen links/rechts <input id="roll" type="range" min="-90" max="90" value="0"><output id="rollout">0°</output></label>
      <label>Kantelen voor/achter <input id="pitch" type="range" min="-90" max="90" value="0"><output id="pitchout">0°</output></label>
      <label>Schudden <input id="shake" type="range" min="0" max="6" step="0.5" value="0"><output id="shakeout">0 g</output></label>
    </div>
  </section>

  <section class="card">
    <dl>
      <dt>Robot</dt><dd id="robot">–</dd>
      <dt>Toestand</dt><dd id="state">–</dd>
      <dt>Betekenis</dt><dd id="meaning">–</dd>
      <dt>Verbinding</dt><dd id="detail">–</dd>
      <dt>Firmware</dt><dd id="firmware">–</dd>
    </dl>
  </section>

  <section class="card">
    <h2 style="margin-top:0;font-size:18px">Laatste gebeurtenissen</h2>
    <ul id="log"><li class="muted">Nog niets</li></ul>
  </section>
</main>
<script>
  var COLOURS = { off: '', red: '#ef4444', green: '#22c55e', blue: '#3b82f6', yellow: '#facc15', magenta: '#d946ef', cyan: '#06b6d4', white: '#f8fafc' };
  var NAMES = { ok: 'In orde', charging: 'Laden', busy: 'Onderweg', waiting: 'Wacht op iemand', defect: 'Defect', alarm: 'Alarm', override: 'Handmatig gestopt', offline: 'Offline', none: 'Geen robot' };
  var $ = function (id) { return document.getElementById(id); };
  var online = false, pressing = false, zeroing = false, queuedTilt = null, sendingTilt = false;
  var sliders = ['roll', 'pitch', 'shake'];
  function updateControls() {
    $('short').disabled = $('long').disabled = !online || pressing;
    $('zero').disabled = !online || zeroing;
    sliders.forEach(function (id) { $(id).disabled = !online; });
  }
  async function post(path, body) {
    var feedback = $('action-error');
    try {
      var response = await fetch(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body || {}) });
      if (!response.ok) throw new Error('Bridge action failed');
      if (path !== '/tilt') feedback.hidden = true;
    } catch {
      feedback.textContent = 'De opdracht is niet uitgevoerd. Controleer de verbinding en probeer opnieuw.';
      feedback.hidden = false;
    }
  }
  function updateMode(className, text) {
    var mode = $('mode');
    mode.className = 'pill ' + className;
    if (mode.textContent !== text) mode.textContent = text;
  }
  function render(s) {
    var led = $('led'), look = s.look, colour = COLOURS[look.colour] || '';
    led.className = 'led' + (colour ? ' on' : '') + (look.rhythm === 'slow' ? ' slow' : look.rhythm === 'fast' ? ' fast' : look.rhythm === 'pulse' ? ' pulse' : '');
    led.style.background = colour || '';
    led.style.setProperty('--glow', colour || 'transparent');
    var sounding = (look.sound === 'defect' || look.sound === 'alarm') && !s.muted;
    $('buzzer').className = 'buzzer' + (sounding ? ' sound' : '');
    $('buzzer').textContent = s.muted ? '🔕' : '🔔';
    if (s.mode === 'serial' && s.connected) updateMode('ok', 'ESP32 verbonden op ' + s.port);
    else if (s.mode === 'virtual') updateMode('virtual', 'Virtuele node (geen ESP32 aangesloten)');
    else updateMode('wait', s.mode === 'serial' ? 'Wacht op antwoord van de ESP32 (' + s.port + ')' : 'Zoekt de ESP32…');
    $('robot').textContent = s.robot || '–';
    $('state').textContent = NAMES[s.state] || s.state;
    $('meaning').textContent = look.meaning;
    $('detail').textContent = s.detail;
    $('firmware').textContent = s.firmware || '–';
    var virtual = s.mode === 'virtual';
    $('short').hidden = !virtual; $('long').hidden = !virtual; $('realbutton').hidden = virtual;
    renderSensor(s, virtual);
    var log = $('log'); log.innerHTML = '';
    (s.log.length ? s.log : [{ at: '', text: 'Nog niets' }]).forEach(function (item) {
      var li = document.createElement('li');
      li.textContent = (item.at ? new Date(item.at).toLocaleTimeString('nl-BE') + '  ' : '') + item.text;
      if (!item.at) li.className = 'muted';
      log.appendChild(li);
    });
  }
  function renderSensor(s, virtual) {
    var imu = s.imu, card = $('sensor');
    card.hidden = !(imu || (s.capabilities && s.capabilities.indexOf('imu') >= 0));
    $('virtualsensor').hidden = !virtual;
    if (!imu) { $('tilt').textContent = 'geen meting'; return; }
    $('tilt').textContent = imu.tilt.toFixed(1) + '° van vlak';
    $('accel').textContent = imu.ax.toFixed(2) + ' / ' + imu.ay.toFixed(2) + ' / ' + imu.az.toFixed(2) + ' g';
    $('gyro').textContent = imu.gx.toFixed(0) + ' / ' + imu.gy.toFixed(0) + ' / ' + imu.gz.toFixed(0) + ' °/s';
    $('temp').textContent = imu.temperature.toFixed(1) + ' °C';
    var bubble = $('bubble');
    // The bubble moves to the side that is low: one g is the edge of the circle
    bubble.style.left = (50 + Math.max(-1, Math.min(1, imu.ay)) * 40) + '%';
    bubble.style.top = (50 + Math.max(-1, Math.min(1, imu.ax)) * 40) + '%';
    bubble.className = 'bubble' + (imu.tilt > 50 ? ' tilted' : '');
  }
  function sendTilt() {
    $('rollout').textContent = $('roll').value + '°'; $('pitchout').textContent = $('pitch').value + '°'; $('shakeout').textContent = $('shake').value + ' g';
    queuedTilt = { roll: Number($('roll').value), pitch: Number($('pitch').value), shake: Number($('shake').value) };
    void flushTilt();
  }
  async function flushTilt() {
    if (sendingTilt || !online || !queuedTilt) return;
    sendingTilt = true;
    var tilt = queuedTilt;
    queuedTilt = null;
    await post('/tilt', tilt);
    sendingTilt = false;
    void flushTilt();
  }
  async function press(kind) {
    if (!online || pressing) return;
    pressing = true;
    updateControls();
    await post('/press', { kind: kind });
    pressing = false;
    updateControls();
  }
  sliders.forEach(function (id) { $(id).oninput = sendTilt; });
  $('zero').onclick = async function () {
    if (!online || zeroing) return;
    zeroing = true;
    updateControls();
    await post('/zero');
    zeroing = false;
    updateControls();
  };
  $('short').onclick = function () { void press('short'); };
  $('long').onclick = function () { void press('long'); };
  function connect() {
    var source = new EventSource('/events');
    source.onmessage = function (event) {
      render(JSON.parse(event.data));
      if (!online) { online = true; updateControls(); }
    };
    source.onerror = function () {
      source.close();
      online = false;
      queuedTilt = null;
      updateControls();
      updateMode('wait', 'De brug is niet bereikbaar…');
      setTimeout(connect, 2000);
    };
  }
  connect();
</script>
</body>
</html>
`
