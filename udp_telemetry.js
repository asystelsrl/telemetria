const dgram = require('dgram');
const fs = require('fs');
const express = require('express');
const http = require('http');
const WebSocket = require('ws');
const path = require('path');

const UDP_PORT = 30718;
const HTTP_PORT = 3000;

const udpServer = dgram.createSocket('udp4');
const app = express();
const server = http.createServer(app);
const wss = new WebSocket.Server({ server });

// Serve i file statici dalla cartella 'public'
app.use(express.static(path.join(__dirname, 'public')));
app.use(express.json());

let ultimoDM3 = 0; // DM[3] (utilizzato per la calibrazione)
let ultimoDM2 = 0; // DM[2]

let calibrazione = {
  m: 1,
  q: 0
};

// Carica calibrazione salvata
try {
  calibrazione = JSON.parse(fs.readFileSync('calibrazione.json', 'utf8'));
  console.log('Calibrazione caricata:', calibrazione);
} catch (e) {
  console.log('Nessuna calibrazione trovata, uso valori di default');
}

// Decodifica pacchetto binario UDM
function decodePacket(buffer) {
  if (buffer.length < 50) {
    return null;
  }

  const idcmd = (buffer[5] << 8) | buffer[6];
  if (idcmd !== 0 && idcmd !== 1) {
    return null;
  }

  const moduleId = buffer[3];

  const analogIn0 = (buffer[15] << 8) | buffer[16];
  const analogIn1 = (buffer[17] << 8) | buffer[18];

  const analog0 = (analogIn0 / 1024) * 20;
  const analog1 = (analogIn1 / 1024) * 20;

  const ID = [];
  const OD = [];
  for (let i = 0; i < 8; i++) {
    ID[i] = (buffer[12] & (1 << i)) !== 0;
    OD[i] = (buffer[14] & (1 << i)) !== 0;
  }

  const DM = [];
  for (let i = 0; i < 64; i++) {
    DM[i] = (buffer[(i * 2) + 47] << 8) | buffer[(i * 2) + 48];
  }

  return {
    moduleId,
    analog0,
    analog1,
    ID,
    OD,
    DM
  };
}

let lastUdpPacketTime = 0;
let udpActive = false;

// Monitoraggio stato connessione UDP per il client
setInterval(() => {
  const now = Date.now();
  if (udpActive && now - lastUdpPacketTime > 2000) {
    udpActive = false;
    console.log('[UDP] Nessun dato ricevuto per 2 secondi da 192.168.17.17. Stato: DISCONNESSO');
    broadcast({ type: 'UDP_STATUS', active: false });
  }
}, 1000);

function broadcast(data) {
  const msg = JSON.stringify(data);
  wss.clients.forEach((client) => {
    if (client.readyState === WebSocket.OPEN) {
      client.send(msg);
    }
  });
}

// Gestione connessioni WebSocket
wss.on('connection', (ws) => {
  ws.send(JSON.stringify({ type: 'STATUS', status: 'connected', message: 'Connessione stabilita con il server Motorsport' }));
  ws.send(JSON.stringify({ type: 'UDP_STATUS', active: udpActive }));
});

// Gestione ricezione pacchetti UDP
udpServer.on('message', (msg, rinfo) => {
  // Filtro IP mittente
  if (rinfo.address !== '192.168.17.17') {
    return;
  }

  lastUdpPacketTime = Date.now();
  if (!udpActive) {
    udpActive = true;
    console.log('[UDP] Ricezione dati telemetria attiva da 192.168.17.17');
    broadcast({ type: 'UDP_STATUS', active: true });
  }

  const data = decodePacket(msg);
  if (!data) {
    return;
  }

  ultimoDM2 = data.DM[2];
  ultimoDM3 = data.DM[3];

  const speedKmh = data.DM[0] / 10.0;
  const acceleration = data.DM[1];
  
  const rawForceLeft = data.DM[2];
  const rawForceRight = data.DM[3];

  // Calcola le forze calibrate (applicando la calibrazione a entrambi i canali)
  const forceLeftKg = (calibrazione.m * rawForceLeft) + calibrazione.q;
  const forceRightKg = (calibrazione.m * rawForceRight) + calibrazione.q;

  // Stampa su console (come da richiesta)
  console.clear();
  console.log('==============================');
  console.log('TELEMETRIA IN RICEZIONE (UDP)');
  console.log('==============================');
  console.log(`Velocità: ${speedKmh.toFixed(1)} Km/h`);
  console.log(`Accelerazione: ${acceleration} m/s²`);
  console.log(`Forza Sinistra: ${forceLeftKg.toFixed(1)} Kg (Raw: ${rawForceLeft})`);
  console.log(`Forza Destra: ${forceRightKg.toFixed(1)} Kg (Raw: ${rawForceRight})`);
  console.log('==============================');
  console.log('Digita "calibra" per avviare la procedura di calibrazione');

  // Payload trasmesso tramite WebSocket
  const telemetryPayload = {
    type: 'telemetry',
    speed: speedKmh,
    acceleration: acceleration,
    forceLeft: forceLeftKg,
    forceRight: forceRightKg,
    rawForceLeft: rawForceLeft,
    rawForceRight: rawForceRight,
    moduleId: data.moduleId,
    calibration: calibrazione
  };

  broadcast(telemetryPayload);
});

// Avvia ascolto UDP
udpServer.bind(UDP_PORT, '0.0.0.0', () => {
  console.log(`UDP in ascolto su porta ${UDP_PORT} per IP 192.168.17.17`);
});

// API HTTP per calibrazione via Web (opzionale/aggiuntiva)
app.post('/api/calibration/save', (req, res) => {
  const { m, q } = req.body;
  if (typeof m === 'number' && typeof q === 'number') {
    calibrazione.m = m;
    calibrazione.q = q;
    fs.writeFileSync('calibrazione.json', JSON.stringify(calibrazione, null, 2));
    broadcast({ type: 'STATUS', status: 'calibrated', message: 'Calibrazione aggiornata via Web API', calibration: calibrazione });
    return res.json({ ok: true, calibration: calibrazione });
  }
  res.status(400).json({ ok: false, error: 'Parametri non validi' });
});

app.post('/api/calibration/reset', (req, res) => {
  calibrazione.m = 1;
  calibrazione.q = 0;
  fs.writeFileSync('calibrazione.json', JSON.stringify(calibrazione, null, 2));
  broadcast({ type: 'STATUS', status: 'calibrated', message: 'Calibrazione resettata via Web API', calibration: calibrazione });
  res.json({ ok: true, calibration: calibrazione });
});

// Avvia server HTTP
server.listen(HTTP_PORT, () => {
  console.log(`Dashboard attiva su http://localhost:${HTTP_PORT}`);
});

// Gestione calibrazione da terminale (come nel tuo codice originale)
process.stdin.setEncoding('utf8');
process.stdin.on('data', (input) => {
  const cmd = input.trim().toLowerCase();

  if (cmd === 'calibra') {
    console.log('\n=== CALIBRAZIONE FORZA (Sensore Destro DM3) ===');
    console.log('Mettere peso ZERO e premere INVIO...');

    process.stdin.once('data', () => {
      const raw0 = ultimoDM3;
      console.log(`DM3 ZERO = ${raw0}`);
      console.log('\nInserire peso reale (kg):');

      process.stdin.once('data', (pesoInput) => {
        const pesoReale = parseFloat(pesoInput.toString().trim());
        console.log('\nApplicare il peso e premere INVIO...');

        process.stdin.once('data', () => {
          const raw1 = ultimoDM3;
          console.log(`DM3 PESO = ${raw1}`);

          if (raw1 === raw0) {
            console.log('\nERRORE: I valori DM3 sono identici. Calibrazione annullata.');
            return;
          }

          calibrazione.m = pesoReale / (raw1 - raw0);
          calibrazione.q = -(calibrazione.m * raw0);

          fs.writeFileSync('calibrazione.json', JSON.stringify(calibrazione, null, 2));

          console.log('\nCALIBRAZIONE SALVATA CON SUCCESSO!');
          console.log(`m = ${calibrazione.m}`);
          console.log(`q = ${calibrazione.q}`);
          
          // Notifica tutti i client del cambio di calibrazione
          broadcast({ type: 'STATUS', status: 'calibrated', message: 'Calibrazione completata da terminale', calibration: calibrazione });
        });
      });
    });
  }
});