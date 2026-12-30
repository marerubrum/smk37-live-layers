// SPDX-License-Identifier: GPL-3.0-only
// Serve only the locally built test package and the existing installer on localhost.
const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const { createHash, webcrypto } = require("node:crypto");

async function main() {
  const root = path.resolve(__dirname, "..");
  const version = fs.readFileSync(path.join(root, "VERSION"), "utf8").trim();
  if (!/^\d+\.\d+\.\d+$/.test(version)) throw new Error("Invalid VERSION");
  const filename = `livegomezsynth-${version}-smk37.fwsc`;
  const raw = fs.readFileSync(path.join(root, "build", filename));
  const pin = { name: `SMK FM Live Pro ${version} (test)`, product: "SMK-37 Pro_20000", size: raw.length,
    sha256: createHash("sha256").update(raw).digest("hex"), version, url: `./firmware/${filename}` };
  globalThis.crypto ??= webcrypto;
  const { validatePackage } = await import("../web/install/service.js");
  await validatePackage(raw, pin);
  const installer = path.join(root, "web", "install");
  const files = new Map([
    ["/", ["index.html", "text/html; charset=utf-8"]],
    ...["app.js", "service.js", "protocol.js", "package.js"].map(f => [`/${f}`, [f, "text/javascript; charset=utf-8"]]),
    ["/style.css", ["style.css", "text/css; charset=utf-8"]],
    ["/JieLi-Apache-2.0.txt", ["JieLi-Apache-2.0.txt", "text/plain; charset=utf-8"]],
  ]);
  const server = http.createServer((req, res) => {
    if (req.method !== "GET" && req.method !== "HEAD") { res.writeHead(405); return res.end(); }
    const url = new URL(req.url, "http://127.0.0.1").pathname;
    let body, type;
    if (url === "/manifest.json") { body = Buffer.from(JSON.stringify(pin)); type = "application/json"; }
    else if (url === `/firmware/${filename}`) { body = raw; type = "application/octet-stream"; }
    else if (files.has(url)) { const [file, mime] = files.get(url); body = fs.readFileSync(path.join(installer, file)); type = mime; }
    else { res.writeHead(404); return res.end(); }
    res.writeHead(200, { "Content-Type": type, "Content-Length": body.length, "Cache-Control": "no-store" });
    res.end(req.method === "HEAD" ? undefined : body);
  });
  server.listen(8749, "127.0.0.1", () => {
    console.log(`Test installer: http://127.0.0.1:8749/ (version ${version})`);
    console.log(`Package SHA-256: ${pin.sha256}`);
    console.log("Keep this terminal open; Ctrl+C stops the server. No device is contacted automatically.");
  });
}
main().catch(err => { console.error(err.message); process.exitCode = 1; });
