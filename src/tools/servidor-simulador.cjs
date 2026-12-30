// SPDX-License-Identifier: GPL-3.0-only
// Serves the current simulator UI with the local firmware WASM build.
const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const { execFile } = require("node:child_process");

const project = path.resolve(__dirname, "..");
const ui = path.join(project, "build", "sim-site");
const wasm = path.join(ui, "lgs.wasm");
const firstPort = process.env.SMK_SIM_PORT ? Number(process.env.SMK_SIM_PORT) : 8738;
if (!Number.isInteger(firstPort) || firstPort < 1024 || firstPort > 65525) throw new Error("Invalid simulator port");
const routes = new Map([
  ["/", [path.join(ui, "index.html"), "text/html; charset=utf-8"]],
  ["/index.html", [path.join(ui, "index.html"), "text/html; charset=utf-8"]],
  ["/sim.js", [path.join(ui, "sim.js"), "text/javascript; charset=utf-8"]],
  ["/dx7.js", [path.join(ui, "dx7.js"), "text/javascript; charset=utf-8"]],
  ["/performance.js", [path.join(ui, "performance.js"), "text/javascript; charset=utf-8"]],
  ["/sim.css", [path.join(ui, "sim.css"), "text/css; charset=utf-8"]],
  ["/worklet.js", [path.join(ui, "worklet.js"), "text/javascript; charset=utf-8"]],
  ...["midi-device.js", "midi-editor.js", "midi-profile.js", "midi-protocol.js", "scene-transfer.js", "voice-library.js", "library-backup.js"].map((name) => ["/" + name, [path.join(ui, name), "text/javascript; charset=utf-8"]]),
  ["/lgs.wasm", [wasm, "application/wasm"]],
]);

for (const [file] of routes.values()) {
  if (!fs.existsSync(file)) {
    console.error(`Arquivo do simulador ausente: ${file}`);
    if (file === wasm) console.error("Gere o build em src com: powershell -NoProfile -ExecutionPolicy Bypass -File web/sim/build.ps1");
    process.exit(1);
  }
}

const server = http.createServer((req, res) => {
  const pathname = new URL(req.url, "http://127.0.0.1").pathname;
  if (pathname === "/diagnostico" && req.method === "POST") {
    const origin = `http://${req.headers.host}`;
    if (req.headers.origin !== origin || req.headers.host !== `127.0.0.1:${server.address().port}` ||
        !(req.headers["content-type"] || "").startsWith("application/json")) {
      res.writeHead(403); res.end(); return;
    }
    let text = "";
    req.setEncoding("utf8");
    req.on("data", (chunk) => { text += chunk; if (text.length > 16384) req.destroy(); });
    req.on("end", () => {
      try {
        const report = JSON.parse(text);
        if (report.formato !== "smk-fm-live-debug-1" || !Array.isArray(report.amostras) || !report.amostras.length || report.amostras.length > 12) throw Error("Relatório inválido");
        const folder = path.resolve(project, "..", "..", "diagnosticos_smk");
        fs.mkdirSync(folder, { recursive: true });
        const name = `diagnostico-${Date.now()}-${Math.random().toString(16).slice(2, 10)}.json`;
        fs.writeFileSync(path.join(folder, name), JSON.stringify(report, null, 2), { flag: "wx" });
        res.writeHead(200, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
        res.end(JSON.stringify({ arquivo: `diagnosticos_smk/${name}` }));
      } catch (err) { res.writeHead(400); res.end("Não foi possível salvar o diagnóstico."); }
    });
    return;
  }
  if (pathname === "/version.json") {
    const version = fs.readFileSync(path.join(project, "VERSION"), "utf8").trim();
    res.writeHead(200, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
    res.end(JSON.stringify({ version, built: "local simulator", file: "" }));
    return;
  }
  const entry = routes.get(pathname);
  if (!entry) { res.writeHead(404); res.end("Not found"); return; }
  res.writeHead(200, { "Content-Type": entry[1], "Cache-Control": "no-store" });
  if (req.method === "HEAD") { res.end(); return; }
  fs.createReadStream(entry[0]).on("error", () => {
    if (!res.headersSent) res.writeHead(500);
    res.end("Could not read simulator file");
  }).pipe(res);
});

function openBrowser(url) {
  execFile("cmd.exe", ["/d", "/s", "/c", "start", "", url], { windowsHide: true }, () => {});
}

function listen(port) {
  const onError = (err) => {
    server.removeListener("listening", onListening);
    if (err.code === "EADDRINUSE" && port < firstPort + 10) return listen(port + 1);
    console.error(`Não foi possível iniciar o servidor local: ${err.message}`);
    if (err.code === "EADDRINUSE") console.error(`As portas ${firstPort}–${firstPort + 10} estão ocupadas. Feche uma sessão antiga do simulador e tente novamente.`);
    process.exitCode = 1;
  };
  const onListening = () => {
    server.removeListener("error", onError);
    const url = `http://127.0.0.1:${port}/`;
    console.log(`Simulador: ${url}`);
    console.log("Sirvo a interface atual e o WASM local. Nenhuma conexão ou gravação no teclado é feita.");
    console.log("Mantenha esta janela aberta. Pressione Ctrl+C para encerrar.");
    if (process.env.SMK_SIM_NO_BROWSER !== "1") openBrowser(url);
  };
  server.once("error", onError);
  server.once("listening", onListening);
  server.listen(port, "127.0.0.1");
}

process.on("SIGINT", () => server.close(() => process.exit(0)));
listen(firstPort);
