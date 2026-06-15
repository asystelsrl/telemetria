// ==========================================================================
// CONFIGURAZIONE E COLLEGAMENTO WEBSOCKET
// ==========================================================================
const WS_URL = `ws://${window.location.host}`;
let ws = null;
let wsReconnectTimer = null;

// Stato telemetria e calibrazione locale
let currentTelemetry = {
  speed: 0.0,
  acceleration: 0,
  forceLeft: 0.0,
  forceRight: 0.0,
  rawForceLeft: 0,
  rawForceRight: 0,
  moduleId: null
};

let activeCalibration = {
  m: 1,
  q: 0
};

// Punti di taratura temporanei nel client
let calPoint1 = null;
let calPoint2 = null;

// Elementi DOM - Stato
const elStatusWs = document.getElementById('status-websocket');
const elStatusUdp = document.getElementById('status-udp');
const elHeaderCalVal = document.getElementById('header-cal-val');

// Elementi DOM - Sidebar
const elSideSpeed = document.getElementById('side-speed');
const elSideAccel = document.getElementById('side-accel');
const elSideForceLeft = document.getElementById('side-force-left');
const elSideForceRight = document.getElementById('side-force-right');
const elSideRawLeft = document.getElementById('side-raw-left');
const elSideRawRight = document.getElementById('side-raw-right');
const elSystemLogs = document.getElementById('system-logs');

// Elementi DOM - Calibrazione
const elCalCurrentDm3 = document.getElementById('cal-current-dm3');
const elCalCurrentKg = document.getElementById('cal-current-kg');
const elCalP1Kg = document.getElementById('cal-p1-kg');
const elCalP2Kg = document.getElementById('cal-p2-kg');
const elCalP1Status = document.getElementById('cal-p1-status');
const elCalP2Status = document.getElementById('cal-p2-status');
const elBtnAcquireP1 = document.getElementById('btn-acquire-p1');
const elBtnAcquireP2 = document.getElementById('btn-acquire-p2');
const elBtnWebSaveCal = document.getElementById('btn-web-save-cal');
const elBtnWebResetCal = document.getElementById('btn-web-reset-cal');
const elCalFormulaText = document.getElementById('cal-formula-text');

// Elementi DOM - HUD Overlay
const elHudSpeedVal = document.getElementById('hud-speed-val');
const elHudAccBar = document.getElementById('hud-acc-bar');
const elHudAccVal = document.getElementById('hud-acc-val');
const elHudForceLeftBar = document.getElementById('hud-force-left-bar');
const elHudForceLeftVal = document.getElementById('hud-force-left-val');
const elHudForceRightBar = document.getElementById('hud-force-right-bar');
const elHudForceRightVal = document.getElementById('hud-force-right-val');
const elHudModuleId = document.getElementById('hud-module-id');

// Layout Video
const elVideoLayoutContainer = document.getElementById('video-layout-container');
const elLayoutSideBySide = document.getElementById('layout-side-by-side');
const elLayoutPip = document.getElementById('layout-pip');
const elLayoutSingle = document.getElementById('layout-single');

// Webcam & Fallback Canvas
const video1 = document.getElementById('video-cam1');
const video2 = document.getElementById('video-cam2');
const canvas1 = document.getElementById('canvas-cam1-fallback');
const canvas2 = document.getElementById('canvas-cam2-fallback');
const ctx1 = canvas1.getContext('2d');
const ctx2 = canvas2.getContext('2d');
const selectCam1 = document.getElementById('select-cam1');
const selectCam2 = document.getElementById('select-cam2');

// Limiti per la visualizzazione delle barre (scale grafiche)
const MAX_ACCEL = 300; // Valore massimo accelerazione
const MAX_FORCE_KG = 500; // Peso massimo visualizzabile sulle barre

// ==========================================================================
// LOGGER E INDICATORI DI STATO
// ==========================================================================
function logEvent(message, type = 'system') {
  const timeStr = new Date().toLocaleTimeString();
  const entry = document.createElement('div');
  entry.className = `log-entry ${type}`;
  entry.innerHTML = `[${timeStr}] ${message}`;
  elSystemLogs.appendChild(entry);
  elSystemLogs.scrollTop = elSystemLogs.scrollHeight;
}

function setWsOnline(online) {
  const dot = elStatusWs.querySelector('.status-dot');
  const text = elStatusWs.querySelector('.status-text');
  if (online) {
    dot.className = 'status-dot online';
    text.textContent = 'ONLINE';
  } else {
    dot.className = 'status-dot offline';
    text.textContent = 'OFFLINE';
    setUdpOnline(false);
  }
}

function setUdpOnline(online) {
  const dot = elStatusUdp.querySelector('.status-dot');
  const text = elStatusUdp.querySelector('.status-text');
  if (online) {
    dot.className = 'status-dot online';
    text.textContent = 'CONNESSO';
  } else {
    dot.className = 'status-dot offline';
    text.textContent = 'SCOLLEGATO';
  }
}

// ==========================================================================
// STRUMENTO DI ACQUISIZIONE DATI (WEBSOCKET CLIENT)
// ==========================================================================
function connectWebSocket() {
  if (ws) {
    ws.close();
  }

  logEvent('Connessione WebSocket in corso...', 'websocket');
  ws = new WebSocket(WS_URL);

  ws.onopen = () => {
    setWsOnline(true);
    logEvent('Connessione stabilita con il server di acquisizione.', 'websocket');
    if (wsReconnectTimer) {
      clearInterval(wsReconnectTimer);
      wsReconnectTimer = null;
    }
  };

  ws.onmessage = (event) => {
    try {
      const msg = JSON.parse(event.data);

      if (msg.type === 'STATUS') {
        logEvent(msg.message, 'websocket');
        if (msg.calibration) {
          updateCalibrationUI(msg.calibration);
        }
      } else if (msg.type === 'UDP_STATUS') {
        setUdpOnline(msg.active);
        logEvent(msg.active ? 'Flusso dati UDP Motorsport rilevato.' : 'Connessione UDP con la centralina persa.', msg.active ? 'udp' : 'error');
      } else if (msg.type === 'telemetry') {
        // La telemetria reale fa scattare l'online UDP per sicurezza
        setUdpOnline(true);
        updateTelemetryState(msg);
      }
    } catch (err) {
      console.error('Errore elaborazione dati WebSocket:', err);
    }
  };

  ws.onclose = () => {
    setWsOnline(false);
    logEvent('WebSocket disconnesso. Riconnessione tra 3 secondi...', 'error');
    if (!wsReconnectTimer) {
      wsReconnectTimer = setInterval(connectWebSocket, 3000);
    }
  };

  ws.onerror = (err) => {
    console.error('Errore WebSocket:', err);
  };
}

// Aggiorna l'interfaccia con i dati telemetrici
function updateTelemetryState(payload) {
  const { speed, acceleration, forceLeft, forceRight, rawForceLeft, rawForceRight, moduleId, calibration } = payload;

  currentTelemetry = { speed, acceleration, forceLeft, forceRight, rawForceLeft, rawForceRight, moduleId };

  if (calibration) {
    updateCalibrationUI(calibration);
  }

  // 1. Numeri Sidebar
  elSideSpeed.textContent = `${speed.toFixed(1)} Km/h`;
  elSideAccel.textContent = `${acceleration.toFixed(0)} m/s²`;
  elSideForceLeft.textContent = `${forceLeft.toFixed(1)} Kg`;
  elSideForceRight.textContent = `${forceRight.toFixed(1)} Kg`;
  elSideRawLeft.textContent = rawForceLeft;
  elSideRawRight.textContent = rawForceRight;

  // Sezione calibrazione real-time
  elCalCurrentDm3.textContent = rawForceRight; // DM3 è il sensore di calibrazione di riferimento
  elCalCurrentKg.textContent = `${forceRight.toFixed(1)} Kg`;

  // 2. HUD - Tachimetro e accelerometro
  elHudSpeedVal.textContent = speed.toFixed(1);
  elHudAccVal.textContent = `${acceleration.toFixed(0)} m/s²`;
  elHudModuleId.textContent = moduleId !== null ? moduleId : '-';

  // Barra di accelerazione (50% a riposo)
  // Mappa da -300 a +300
  let accPercent = (acceleration / MAX_ACCEL) * 50; 
  if (accPercent > 50) accPercent = 50;
  if (accPercent < -50) accPercent = -50;
  
  if (accPercent >= 0) {
    elHudAccBar.style.left = '50%';
    elHudAccBar.style.width = `${accPercent}%`;
  } else {
    elHudAccBar.style.left = `${50 + accPercent}%`;
    elHudAccBar.style.width = `${Math.abs(accPercent)}%`;
  }

  // 3. HUD - Barre LED verticali per Forza
  // Forza Sinistra (Freno)
  let fLeftPercent = (forceLeft / MAX_FORCE_KG) * 100;
  if (fLeftPercent < 0) fLeftPercent = 0;
  if (fLeftPercent > 100) fLeftPercent = 100;
  elHudForceLeftBar.style.height = `${fLeftPercent}%`;
  elHudForceLeftVal.textContent = `${forceLeft.toFixed(1)} kg`;

  // Forza Destra (Acceleratore/Sensore2)
  let fRightPercent = (forceRight / MAX_FORCE_KG) * 100;
  if (fRightPercent < 0) fRightPercent = 0;
  if (fRightPercent > 100) fRightPercent = 100;
  elHudForceRightBar.style.height = `${fRightPercent}%`;
  elHudForceRightVal.textContent = `${forceRight.toFixed(1)} kg`;
}

function updateCalibrationUI(calibration) {
  activeCalibration = calibration;
  elHeaderCalVal.textContent = `ATTIVA (m=${calibration.m.toFixed(4)})`;
  elCalFormulaText.innerHTML = `Kg = <span>${calibration.m.toFixed(6)}</span> * DM3 + <span>${calibration.q.toFixed(2)}</span>`;
}

// ==========================================================================
// LOGICA DI CALIBRAZIONE WEB INTERATTIVA
// ==========================================================================
elBtnAcquireP1.addEventListener('click', () => {
  const peso = parseFloat(elCalP1Kg.value) || 0;
  // Cattura il valore raw corrente di DM3 (rawForceRight)
  calPoint1 = {
    peso,
    dm3: currentTelemetry.rawForceRight
  };
  elCalP1Status.innerHTML = `Punto 1: <b>${calPoint1.dm3}</b> a <b>${peso} Kg</b>`;
  logEvent(`Acquisito Punto 1: DM3=${calPoint1.dm3} a peso=${peso}Kg`);
  checkCalibrationReady();
});

elBtnAcquireP2.addEventListener('click', () => {
  const peso = parseFloat(elCalP2Kg.value) || 0;
  calPoint2 = {
    peso,
    dm3: currentTelemetry.rawForceRight
  };
  elCalP2Status.innerHTML = `Punto 2: <b>${calPoint2.dm3}</b> a <b>${peso} Kg</b>`;
  logEvent(`Acquisito Punto 2: DM3=${calPoint2.dm3} a peso=${peso}Kg`);
  checkCalibrationReady();
});

function checkCalibrationReady() {
  if (calPoint1 && calPoint2 && calPoint1.dm3 !== calPoint2.dm3) {
    elBtnWebSaveCal.removeAttribute('disabled');
  } else {
    elBtnWebSaveCal.setAttribute('disabled', 'true');
  }
}

elBtnWebSaveCal.addEventListener('click', async () => {
  if (!calPoint1 || !calPoint2) return;
  
  // Calcolo coefficienti m e q lineari
  const m = (calPoint2.peso - calPoint1.peso) / (calPoint2.dm3 - calPoint1.dm3);
  const q = calPoint1.peso - m * calPoint1.dm3;

  try {
    const response = await fetch('/api/calibration/save', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ m, q })
    });

    const result = await response.json();
    if (result.ok) {
      logEvent('Calibrazione salvata sul server con successo!', 'udp');
      // Reset punti temporanei
      calPoint1 = null;
      calPoint2 = null;
      elCalP1Status.textContent = 'Punto 1: Non acquisito';
      elCalP2Status.textContent = 'Punto 2: Non acquisito';
      elBtnWebSaveCal.setAttribute('disabled', 'true');
    } else {
      logEvent(`Errore salvataggio calibrazione: ${result.error}`, 'error');
    }
  } catch (err) {
    logEvent(`Impossibile contattare il server per calibrazione: ${err.message}`, 'error');
  }
});

elBtnWebResetCal.addEventListener('click', async () => {
  if (!confirm('Resettare la calibrazione ai valori di fabbrica (m=1, q=0)?')) {
    return;
  }
  
  try {
    const response = await fetch('/api/calibration/reset', { method: 'POST' });
    const result = await response.json();
    if (result.ok) {
      logEvent('Calibrazione resettata.');
      calPoint1 = null;
      calPoint2 = null;
      elCalP1Status.textContent = 'Punto 1: Non acquisito';
      elCalP2Status.textContent = 'Punto 2: Non acquisito';
      elBtnWebSaveCal.setAttribute('disabled', 'true');
    }
  } catch (err) {
    logEvent(`Errore reset: ${err.message}`, 'error');
  }
});

// ==========================================================================
// GESTIONE WEBCAM REALI CON RICHIESTA DI AUTORIZZAZIONE PREVENTIVA
// ==========================================================================
async function setupWebcams() {
  try {
    logEvent('Richiesta autorizzazione fotocamere in corso...', 'system');
    
    // Forza il browser a mostrare la richiesta di consenso all'avvio
    try {
      const tempStream = await navigator.mediaDevices.getUserMedia({ video: true });
      tempStream.getTracks().forEach(track => track.stop()); // Rilasciamo subito la fotocamera
      logEvent('Autorizzazione fotocamere concessa.', 'system');
    } catch (e) {
      logEvent('Permesso fotocamera negato o nessuna webcam connessa.', 'error');
    }

    const devices = await navigator.mediaDevices.enumerateDevices();
    const videoDevices = devices.filter(device => device.kind === 'videoinput');

    selectCam1.innerHTML = '<option value="sim">Simulatore Pista (Fallback)</option>';
    selectCam2.innerHTML = '<option value="sim">Simulatore Abitacolo (Fallback)</option>';

    // Filtriamo solo i dispositivi che hanno un ID valido (sbloccati dal permesso)
    const validDevices = videoDevices.filter(d => d.deviceId);

    validDevices.forEach((device, index) => {
      const option1 = document.createElement('option');
      option1.value = device.deviceId;
      option1.textContent = device.label || `Webcam ${index + 1}`;
      selectCam1.appendChild(option1);

      const option2 = document.createElement('option');
      option2.value = device.deviceId;
      option2.textContent = device.label || `Webcam ${index + 1}`;
      selectCam2.appendChild(option2);
    });

    if (validDevices.length > 0) {
      selectCam1.value = validDevices[0].deviceId;
      startWebcamStream(validDevices[0].deviceId, video1, canvas1);
      logEvent(`Camera 1 associata a: ${validDevices[0].label || 'Webcam 1'}`);

      if (validDevices.length > 1) {
        selectCam2.value = validDevices[1].deviceId;
        startWebcamStream(validDevices[1].deviceId, video2, canvas2);
        logEvent(`Camera 2 associata a: ${validDevices[1].label || 'Webcam 2'}`);
      } else {
        logEvent('Una sola webcam rilevata. Cam 2 utilizzerà il simulatore.');
        startCanvasSimulator2();
      }
    } else {
      logEvent('Nessun dispositivo webcam fisica pronto. Avvio simulatori visivi.');
      startCanvasSimulator1();
      startCanvasSimulator2();
    }

  } catch (err) {
    console.error('Errore setup webcam:', err);
    logEvent('Errore rilevamento webcam. Uso dei simulatori.', 'error');
    startCanvasSimulator1();
    startCanvasSimulator2();
  }
}

let streamActive1 = null;
let streamActive2 = null;

async function startWebcamStream(deviceId, videoElement, canvasElement) {
  if (videoElement === video1 && streamActive1) {
    streamActive1.getTracks().forEach(t => t.stop());
  } else if (videoElement === video2 && streamActive2) {
    streamActive2.getTracks().forEach(t => t.stop());
  }

  if (deviceId === 'sim') {
    videoElement.style.display = 'none';
    canvasElement.style.display = 'block';
    if (videoElement === video1) startCanvasSimulator1();
    else startCanvasSimulator2();
    return;
  }

  const constraints = {
    video: {
      deviceId: { exact: deviceId },
      width: { ideal: 1280 },
      height: { ideal: 720 }
    }
  };

  try {
    const stream = await navigator.mediaDevices.getUserMedia(constraints);
    videoElement.srcObject = stream;
    videoElement.style.display = 'block';
    canvasElement.style.display = 'none';

    if (videoElement === video1) {
      streamActive1 = stream;
      stopCanvasSimulator1();
    } else {
      streamActive2 = stream;
      stopCanvasSimulator2();
    }
    logEvent(`Webcam attiva su ${videoElement.id === 'video-cam1' ? 'CAM 1' : 'CAM 2'}`);
  } catch (err) {
    console.error('Accesso webcam fallito:', err);
    logEvent(`Inizializzazione webcam fallita: ${err.message}`, 'error');
    videoElement.style.display = 'none';
    canvasElement.style.display = 'block';
    if (videoElement === video1) startCanvasSimulator1();
    else startCanvasSimulator2();
  }
}

selectCam1.addEventListener('change', (e) => startWebcamStream(e.target.value, video1, canvas1));
selectCam2.addEventListener('change', (e) => startWebcamStream(e.target.value, video2, canvas2));

// ==========================================================================
// SIMULATORI VIDEO DI FALLBACK (Pista e Abitacolo con Pedali)
// ==========================================================================
let sim1Anim = null;
let sim2Anim = null;

function startCanvasSimulator1() {
  if (sim1Anim) return;
  canvas1.width = 640;
  canvas1.height = 360;
  let frame = 0;

  function drawSim1() {
    frame++;
    // Asphalt dark road
    ctx1.fillStyle = '#11161d';
    ctx1.fillRect(0, 0, canvas1.width, canvas1.height);

    // Cordoli laterali oscillanti in base a velocità
    const speedFactor = currentTelemetry.speed > 0 ? currentTelemetry.speed : 10;
    const curveOffset = Math.sin(frame * 0.02) * 80;
    
    ctx1.strokeStyle = 'rgba(255,255,255,0.06)';
    ctx1.lineWidth = 2;
    
    // Disegna la strada
    ctx1.beginPath();
    ctx1.moveTo(canvas1.width/2 + curveOffset, 120);
    ctx1.lineTo(50, canvas1.height);
    ctx1.moveTo(canvas1.width/2 + curveOffset, 120);
    ctx1.lineTo(canvas1.width - 50, canvas1.height);
    ctx1.stroke();

    // Cordolo bianco rosso alternato in corsa
    const stripeLen = 30;
    const scroll = (frame * (speedFactor * 0.15)) % (stripeLen * 2);
    
    ctx1.fillStyle = '#ff1744';
    for (let y = 120; y < canvas1.height; y += stripeLen * 2) {
      let currentY = y + scroll;
      if (currentY > canvas1.height) continue;
      // Traccia sinistra
      let roadLeft = 50 + ((currentY - 120) / (canvas1.height - 120)) * (canvas1.width/2 + curveOffset - 50);
      ctx1.fillRect(roadLeft - 8, currentY, 8, stripeLen);
      // Traccia destra
      let roadRight = (canvas1.width - 50) - ((currentY - 120) / (canvas1.height - 120)) * ((canvas1.width - 50) - (canvas1.width/2 + curveOffset));
      ctx1.fillStyle = '#ffffff';
      ctx1.fillRect(roadRight, currentY, 8, stripeLen);
      ctx1.fillStyle = '#ff1744';
    }

    // Linee griglia HUD aggiuntive sulla pista
    ctx1.fillStyle = 'rgba(0, 229, 255, 0.4)';
    ctx1.font = '10px monospace';
    ctx1.fillText(`LIVE TRACK SIMULATOR | SPEED MATCH: ${speedFactor.toFixed(1)} KM/H`, 20, 30);

    sim1Anim = requestAnimationFrame(drawSim1);
  }
  drawSim1();
}

function stopCanvasSimulator1() {
  if (sim1Anim) {
    cancelAnimationFrame(sim1Anim);
    sim1Anim = null;
  }
}

// Simulatore 2: Abitacolo e pedaliera che risponde in tempo reale a SX (Freno) e DX (Acceleratore)
function startCanvasSimulator2() {
  if (sim2Anim) return;
  canvas2.width = 640;
  canvas2.height = 360;
  let frame = 0;

  function drawSim2() {
    frame++;
    // Dark metallic background
    ctx2.fillStyle = '#0a0d14';
    ctx2.fillRect(0, 0, canvas2.width, canvas2.height);

    ctx2.strokeStyle = 'rgba(255,255,255,0.04)';
    ctx2.lineWidth = 1;
    for (let x = 0; x < canvas2.width; x += 40) {
      ctx2.beginPath(); ctx2.moveTo(x, 0); ctx2.lineTo(x, canvas2.height); ctx2.stroke();
    }

    // Disegna due pedali 3D virtuali che affondano in base alla forza
    const pedalYBase = 80;
    const pedalHeight = 160;
    const pedalWidth = 50;

    // Pedale Freno (SX) - legato a forceLeft
    const brakeForce = currentTelemetry.forceLeft;
    const brakeTravel = Math.min((brakeForce / MAX_FORCE_KG) * 60, 60); // Max 60px di escursione
    
    ctx2.fillStyle = '#1b1b1b';
    ctx2.fillRect(180, pedalYBase, pedalWidth, pedalHeight); // Fondo pedale
    ctx2.fillStyle = brakeForce > 20 ? 'rgba(255, 23, 68, 0.8)' : '#333';
    ctx2.fillRect(180, pedalYBase + brakeTravel, pedalWidth, pedalHeight - brakeTravel); // Parte mobile pedale
    ctx2.strokeStyle = 'rgba(255, 23, 68, 0.6)';
    ctx2.strokeRect(180, pedalYBase + brakeTravel, pedalWidth, pedalHeight - brakeTravel);
    
    // Testo Freno
    ctx2.fillStyle = '#fff';
    ctx2.font = '12px "Orbitron"';
    ctx2.fillText("FRENO (SX)", 165, pedalYBase - 15);
    ctx2.font = '11px monospace';
    ctx2.fillText(`${brakeForce.toFixed(1)} Kg`, 185, pedalYBase + pedalHeight + 25);

    // Pedale Acceleratore (DX) - legato a forceRight
    const throttleForce = currentTelemetry.forceRight;
    const throttleTravel = Math.min((throttleForce / MAX_FORCE_KG) * 60, 60);
    
    ctx2.fillStyle = '#1b1b1b';
    ctx2.fillRect(400, pedalYBase, pedalWidth, pedalHeight); // Fondo pedale
    ctx2.fillStyle = throttleForce > 20 ? 'rgba(0, 230, 118, 0.8)' : '#333';
    ctx2.fillRect(400, pedalYBase + throttleTravel, pedalWidth, pedalHeight - throttleTravel); // Parte mobile
    ctx2.strokeStyle = 'rgba(0, 230, 118, 0.6)';
    ctx2.strokeRect(400, pedalYBase + throttleTravel, pedalWidth, pedalHeight - throttleTravel);

    // Testo Acceleratore
    ctx2.fillStyle = '#fff';
    ctx2.font = '12px "Orbitron"';
    ctx2.fillText("ACCEL (DX)", 385, pedalYBase - 15);
    ctx2.font = '11px monospace';
    ctx2.fillText(`${throttleForce.toFixed(1)} Kg`, 405, pedalYBase + pedalHeight + 25);

    // Overlay info
    ctx2.fillStyle = 'rgba(255,255,255,0.4)';
    ctx2.font = '10px "Share Tech Mono", monospace';
    ctx2.fillText("COCKPIT CAM SIMULATION | ACTIVE TELEMETRY INPUTS", 20, 30);

    sim2Anim = requestAnimationFrame(drawSim2);
  }
  drawSim2();
}

function stopCanvasSimulator2() {
  if (sim2Anim) {
    cancelAnimationFrame(sim2Anim);
    sim2Anim = null;
  }
}

// ==========================================================================
// DISPOSIZIONE LAYOUT VIDEO
// ==========================================================================
function handleLayoutChange(activeButton, layoutClass) {
  [elLayoutSideBySide, elLayoutPip, elLayoutSingle].forEach(btn => btn.classList.remove('active'));
  activeButton.classList.add('active');
  
  elVideoLayoutContainer.className = `video-grid ${layoutClass}`;
  logEvent(`Layout cambiato a: ${layoutClass.toUpperCase()}`);
  
  if (layoutClass === 'single' || layoutClass === 'pip') {
    document.getElementById('card-cam1').classList.add('active-hud');
    document.getElementById('card-cam2').classList.remove('active-hud');
  } else {
    document.getElementById('card-cam1').classList.add('active-hud');
  }
}

elLayoutSideBySide.addEventListener('click', () => handleLayoutChange(elLayoutSideBySide, 'side-by-side'));
elLayoutPip.addEventListener('click', () => handleLayoutChange(elLayoutPip, 'pip'));
elLayoutSingle.addEventListener('click', () => handleLayoutChange(elLayoutSingle, 'single'));

// Schermo intero card
function toggleFullscreen(element) {
  if (!document.fullscreenElement) {
    element.requestFullscreen().catch(err => {
      logEvent(`Errore Fullscreen: ${err.message}`, 'error');
    });
  } else {
    document.exitFullscreen();
  }
}

document.getElementById('btn-fullscreen-cam1').addEventListener('click', (e) => {
  e.stopPropagation();
  toggleFullscreen(document.getElementById('card-cam1'));
});

document.getElementById('btn-fullscreen-cam2').addEventListener('click', (e) => {
  e.stopPropagation();
  toggleFullscreen(document.getElementById('card-cam2'));
});

// Inizializzazione al caricamento
window.addEventListener('DOMContentLoaded', () => {
  setupWebcams();
  connectWebSocket();
  initVideoRecorder();
});

// ==========================================================================
// MODULO REGISTRAZIONE VIDEO SCHEDA (MediaRecorder API)
// ==========================================================================
let mediaRecorder = null;
let recordedChunks = [];
let recordingStream = null;
let recordingTimerInterval = null;
let recordingSeconds = 0;

function initVideoRecorder() {
  const btnStart = document.getElementById('btn-start-record');
  const btnStop = document.getElementById('btn-stop-record');
  const recStatus = document.getElementById('rec-status-text');

  if (!btnStart || !btnStop || !recStatus) return;

  btnStart.addEventListener('click', async () => {
    try {
      logEvent('Richiesta cattura schermo per la registrazione...', 'system');
      
      // Chiede all'utente di selezionare la scheda o lo schermo da registrare
      recordingStream = await navigator.mediaDevices.getDisplayMedia({
        video: {
          width: { ideal: 1920 },
          height: { ideal: 1080 },
          frameRate: { ideal: 30 }
        },
        audio: false // Disabilitato audio per evitare ritorni/rumori
      });

      recordedChunks = [];
      
      // Prova ad usare video/webm con codec VP9, altrimenti ripiega su default
      let options = { mimeType: 'video/webm;codecs=vp9' };
      if (!MediaRecorder.isTypeSupported(options.mimeType)) {
        options = { mimeType: 'video/webm' };
      }

      mediaRecorder = new MediaRecorder(recordingStream, options);

      mediaRecorder.ondataavailable = (event) => {
        if (event.data && event.data.size > 0) {
          recordedChunks.push(event.data);
        }
      };

      mediaRecorder.onstop = () => {
        clearInterval(recordingTimerInterval);
        recordingTimerInterval = null;
        
        // Creazione blob video e salvataggio
        const blob = new Blob(recordedChunks, { type: 'video/webm' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        document.body.appendChild(a);
        a.style = 'display: none';
        a.href = url;
        
        const dateStr = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '_');
        a.download = `sessione_telemetria_${dateStr}.webm`;
        a.click();
        
        window.URL.revokeObjectURL(url);
        document.body.removeChild(a);
        
        logEvent('Registrazione salvata con successo.', 'system');
        
        // Ripristina stato UI
        recStatus.textContent = '● STANDBY';
        recStatus.className = 'val font-mono';
        btnStart.removeAttribute('disabled');
        btnStop.setAttribute('disabled', 'true');
      };

      // Avvia la registrazione
      mediaRecorder.start();
      logEvent('Registrazione video avviata.', 'system');

      // Gestione disattivazione manuale dal banner del browser ("Interrompi condivisione")
      recordingStream.getVideoTracks()[0].addEventListener('ended', () => {
        if (mediaRecorder && mediaRecorder.state !== 'inactive') {
          mediaRecorder.stop();
        }
      });

      // Avvia Timer UI
      recordingSeconds = 0;
      recStatus.textContent = '● REC 00:00';
      recStatus.className = 'val font-mono rec-active';
      
      btnStart.setAttribute('disabled', 'true');
      btnStop.removeAttribute('disabled');

      recordingTimerInterval = setInterval(() => {
        recordingSeconds++;
        const minutes = Math.floor(recordingSeconds / 60);
        const seconds = recordingSeconds % 60;
        const mm = String(minutes).padStart(2, '0');
        const ss = String(seconds).padStart(2, '0');
        recStatus.textContent = `● REC ${mm}:${ss}`;
      }, 1000);

    } catch (err) {
      console.error('Errore avvio registrazione:', err);
      logEvent(`Registrazione annullata o fallita: ${err.message}`, 'error');
    }
  });

  btnStop.addEventListener('click', () => {
    if (mediaRecorder && mediaRecorder.state !== 'inactive') {
      logEvent('Arresto della registrazione e compilazione video...', 'system');
      mediaRecorder.stop();
      
      // Ferma tutte le tracce video dello schermo catturato
      if (recordingStream) {
        recordingStream.getTracks().forEach(track => track.stop());
      }
    }
  });
}
