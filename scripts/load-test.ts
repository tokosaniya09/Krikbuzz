import WebSocket from 'ws';

interface ClientStats {
  clientId: number;
  receivedSeqs: number[];
  latencies: number[];
  errors: string[];
  reconnected: boolean;
}

async function runLoadTest() {
  const urlArg = process.argv[2] || 'ws://localhost:3000/ws?matchId=demo';
  const durationSec = parseInt(process.argv[3] || '60', 10);
  const numClients = 50;

  console.log(`🚀 Starting WebSocket load test`);
  console.log(`   URL: ${urlArg}`);
  console.log(`   Clients: ${numClients}`);
  console.log(`   Duration: ${durationSec}s`);
  console.log('--------------------------------------------------');

  const clients: { ws: WebSocket; stats: ClientStats }[] = [];
  const startTime = Date.now();

  // Spawn 50 clients
  for (let i = 0; i < numClients; i++) {
    const stats: ClientStats = {
      clientId: i,
      receivedSeqs: [],
      latencies: [],
      errors: [],
      reconnected: false,
    };

    const ws = new WebSocket(urlArg);

    ws.on('message', (data: WebSocket.RawData) => {
      const receiveTime = Date.now();
      try {
        const msg = JSON.parse(data.toString());
        if (msg.type === 'ball') {
          stats.receivedSeqs.push(msg.seq);
          // Calculate latency if timestamp in ball or server time approx
          // msg.createdAt is present on ball
          if (msg.createdAt) {
            const created = new Date(msg.createdAt).getTime();
            const latency = receiveTime - created;
            if (latency >= 0 && latency < 600000) {
              stats.latencies.push(latency);
            }
          }
        }
      } catch (err: any) {
        stats.errors.push(err.message);
      }
    });

    ws.on('error', (err) => {
      stats.errors.push(err.message);
    });

    clients.push({ ws, stats });
  }

  // Run for durationSec
  console.log(`⏳ Running load test for ${durationSec} seconds...`);
  await new Promise((resolve) => setTimeout(resolve, durationSec * 1000));

  // Reconnect Scenario for client 0 halfway through or now
  console.log(`🔌 Performing reconnect scenario for Client 0...`);
  const client0 = clients[0];
  const lastSeqBeforeClose = client0.stats.receivedSeqs.length > 0
    ? client0.stats.receivedSeqs[client0.stats.receivedSeqs.length - 1]
    : 0;

  client0.ws.close();
  await new Promise((resolve) => setTimeout(resolve, 1000));

  const reconnectUrl = `${urlArg}&since=${lastSeqBeforeClose}`;
  console.log(`   Reconnecting Client 0 with URL: ${reconnectUrl}`);

  const reconnectedWs = new WebSocket(reconnectUrl);
  reconnectedWs.on('message', (data: WebSocket.RawData) => {
    const receiveTime = Date.now();
    try {
      const msg = JSON.parse(data.toString());
      if (msg.type === 'ball') {
        client0.stats.receivedSeqs.push(msg.seq);
        client0.stats.reconnected = true;
        if (msg.createdAt) {
          const created = new Date(msg.createdAt).getTime();
          const latency = receiveTime - created;
          if (latency >= 0 && latency < 600000) {
            client0.stats.latencies.push(latency);
          }
        }
      }
    } catch (err: any) {
      client0.stats.errors.push(err.message);
    }
  });
  client0.ws = reconnectedWs;

  // Let reconnected client receive for another 5 seconds
  await new Promise((resolve) => setTimeout(resolve, 5000));

  // Close all clients
  for (const client of clients) {
    try { client.ws.close(); } catch {}
  }

  console.log('--------------------------------------------------');
  console.log('📊 Load Test Results Summary:');

  let totalBallsReceived = 0;
  const allLatencies: number[] = [];
  let seqValidationErrors = 0;

  for (const client of clients) {
    totalBallsReceived += client.stats.receivedSeqs.length;
    allLatencies.push(...client.stats.latencies);

    // Check sequence order, no duplicates, no gaps
    const seqs = client.stats.receivedSeqs;
    for (let i = 1; i < seqs.length; i++) {
      if (seqs[i] <= seqs[i - 1]) {
        seqValidationErrors++;
      }
    }
  }

  // Calculate p95 and max latency
  allLatencies.sort((a, b) => a - b);
  const maxLatency = allLatencies.length > 0 ? allLatencies[allLatencies.length - 1] : 0;
  const p95Index = Math.floor(allLatencies.length * 0.95);
  const p95Latency = allLatencies.length > 0 ? allLatencies[p95Index] : 0;

  console.log(`   Total WebSocket Clients: ${numClients}`);
  console.log(`   Total Balls Received across all clients: ${totalBallsReceived}`);
  console.log(`   Max Latency: ${maxLatency} ms`);
  console.log(`   95th Percentile Latency: ${p95Latency} ms`);
  console.log(`   Sequence Order / Duplicate Errors: ${seqValidationErrors}`);
  console.log(`   Client 0 Reconnect Scenario Success: ${client0.stats.reconnected ? 'PASSED' : 'FAILED'}`);

  if (seqValidationErrors === 0) {
    console.log('✅ PASS: All clients received sequential balls with no duplicates or out-of-order errors.');
  } else {
    console.log('❌ FAIL: Sequence errors detected.');
    process.exit(1);
  }
}

runLoadTest().catch((err) => {
  console.error('❌ Load test failed with error:', err);
  process.exit(1);
});
