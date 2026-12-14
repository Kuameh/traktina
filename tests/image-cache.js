const assert = require("assert");
const fs = require("fs");
const http = require("http");
const os = require("os");
const path = require("path");
const { execFile } = require("child_process");

// Runs the real curl, base64, mkdir and rm against a local server and a
// temporary data folder, the way IINA's utils.exec would.
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
  "base64"
);

function makeRuntime(dataDir) {
  const resolvePath = function(p) { return p.replace(/^@data/, dataDir); };
  return {
    file: {
      exists(p) { return fs.existsSync(resolvePath(p)); },
      read(p) { return fs.readFileSync(resolvePath(p), "utf8"); },
      write(p, value) {
        fs.mkdirSync(path.dirname(resolvePath(p)), { recursive: true });
        fs.writeFileSync(resolvePath(p), String(value));
      }
    },
    utils: {
      resolvePath,
      exec(binary, args) {
        return new Promise(function(resolve) {
          execFile(binary, args, function(error, stdout, stderr) {
            resolve({ status: error ? (error.code || 1) : 0, stdout, stderr });
          });
        });
      }
    }
  };
}

function loadFreshCache(dataDir) {
  const modulePath = path.resolve(__dirname, "../image-cache.js");
  delete require.cache[modulePath];
  const imageCache = require(modulePath);
  imageCache.configure(makeRuntime(dataDir));
  return imageCache;
}

async function waitFor(check) {
  for (let i = 0; i < 100; i++) {
    if (await check()) return;
    await new Promise(function(resolve) { setTimeout(resolve, 20); });
  }
  throw new Error("timed out");
}

async function run() {
  const server = http.createServer(function(request, response) {
    if (request.url.indexOf("/missing") === 0) {
      response.writeHead(404);
      response.end();
      return;
    }
    response.writeHead(200, { "Content-Type": "image/png" });
    response.end(PNG);
  });
  await new Promise(function(resolve) { server.listen(0, "127.0.0.1", resolve); });
  const base = "http://127.0.0.1:" + server.address().port;
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "traktina-images-"));

  try {
    const imageCache = loadFreshCache(dataDir);
    const posterUrl = base + "/poster.png";
    imageCache.remember([posterUrl, base + "/missing.jpg", "", null]);

    // Unsaved pictures have no copy yet.
    assert.strictEqual(await imageCache.dataUri(base + "/other.png"), "");

    await waitFor(async function() { return (await imageCache.dataUri(posterUrl)) !== ""; });
    assert.strictEqual(await imageCache.dataUri(posterUrl), "data:image/png;base64," + PNG.toString("base64"));
    assert.strictEqual(await imageCache.dataUri(base + "/missing.jpg"), "", "a failed download is not saved");

    // A new session reads the saved copy without the server.
    await new Promise(function(resolve) { server.close(resolve); });
    const nextSession = loadFreshCache(dataDir);
    assert.strictEqual(await nextSession.dataUri(posterUrl), "data:image/png;base64," + PNG.toString("base64"));
  } finally {
    if (server.listening) server.close();
    fs.rmSync(dataDir, { recursive: true, force: true });
  }

  console.log("image cache tests passed");
}

run().catch(function(error) {
  console.error(error && error.stack ? error.stack : error);
  process.exit(1);
});
