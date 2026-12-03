/* 关闭由 CDP 启动的无头 Chrome */
const v = await (await fetch('http://127.0.0.1:9333/json/version')).json();
const ws = new WebSocket(v.webSocketDebuggerUrl);
ws.onopen = () => { ws.send(JSON.stringify({ id: 1, method: 'Browser.close' })); };
ws.onmessage = () => { console.log('closed'); ws.close(); };
ws.onerror = () => { console.error('close failed'); process.exit(1); };
setTimeout(() => process.exit(0), 3000);
