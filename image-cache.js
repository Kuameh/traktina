// Keeps copies of the Trakt pictures the sidebar shows (history posters,
// now-playing art) in the plugin's data folder, so they still show offline.
// The sidebar loads pictures from Trakt as usual; when one fails it asks for
// the saved copy, which comes back as a data URI.
var DIR = "@data/images";
var INDEX_PATH = "@data/images/index.json";
var MAX_IMAGES = 80;
var MAX_BYTES = 4 * 1024 * 1024;

var runtime = {
  file: null,
  utils: null,
  log: function () {},
  index: null,
  saving: {}
};

function configure(options) {
  runtime.file = options.file;
  runtime.utils = options.utils;
  if (typeof options.log === "function") runtime.log = options.log;
}

function loadIndex() {
  if (runtime.index) return runtime.index;
  try {
    var saved = runtime.file.exists(INDEX_PATH) ? JSON.parse(runtime.file.read(INDEX_PATH) || "{}") : {};
    runtime.index = saved && typeof saved === "object" ? saved : {};
  } catch (_error) {
    // A corrupt index only means the pictures are fetched again.
    runtime.index = {};
  }
  return runtime.index;
}

function saveIndex() {
  runtime.file.write(INDEX_PATH, JSON.stringify(runtime.index));
}

function fileNameFor(url) {
  var hash = 5381;
  for (var i = 0; i < url.length; i++) hash = ((hash * 33) ^ url.charCodeAt(i)) >>> 0;
  var ext = (url.split("?")[0].match(/\.(jpe?g|png|webp)$/i) || [".jpg"])[0].toLowerCase();
  return hash.toString(16) + ext;
}

function mimeFor(name) {
  if (/\.png$/.test(name)) return "image/png";
  if (/\.webp$/.test(name)) return "image/webp";
  return "image/jpeg";
}

function isRemote(url) {
  return /^https?:\/\//i.test(String(url || ""));
}

async function save(url) {
  var index = loadIndex();
  var name = fileNameFor(url);
  var target = runtime.utils.resolvePath(DIR + "/" + name);
  await runtime.utils.exec("/bin/mkdir", ["-p", runtime.utils.resolvePath(DIR)]);
  var result = await runtime.utils.exec("/usr/bin/curl", [
    "-sfL", "--max-time", "30", "--max-filesize", String(MAX_BYTES), "-o", target, url
  ]);
  if (result.status !== 0) return;

  index[url] = { file: name, savedAt: Date.now() };
  var urls = Object.keys(index).sort(function (a, b) { return index[a].savedAt - index[b].savedAt; });
  while (urls.length > MAX_IMAGES) {
    var oldest = urls.shift();
    await runtime.utils.exec("/bin/rm", ["-f", runtime.utils.resolvePath(DIR + "/" + index[oldest].file)]);
    delete index[oldest];
  }
  saveIndex();
}

// Saves any of these pictures not saved yet. Runs in the background; a
// picture that fails to download is tried again next time it is shown.
function remember(urls) {
  var index = loadIndex();
  (urls || []).forEach(function (url) {
    if (!isRemote(url) || index[url] || runtime.saving[url]) return;
    runtime.saving[url] = true;
    save(url).catch(function (error) {
      runtime.log("Saving picture failed: " + (error && error.message ? error.message : error));
    }).then(function () {
      delete runtime.saving[url];
    });
  });
}

// The saved copy of a picture as a data URI, or "" when there is none.
async function dataUri(url) {
  var entry = loadIndex()[url];
  if (!entry) return "";
  var result = await runtime.utils.exec("/usr/bin/base64", ["-i", runtime.utils.resolvePath(DIR + "/" + entry.file)]);
  var encoded = result.status === 0 ? String(result.stdout || "").replace(/\s+/g, "") : "";
  return encoded ? "data:" + mimeFor(entry.file) + ";base64," + encoded : "";
}

module.exports = {
  configure: configure,
  remember: remember,
  dataUri: dataUri
};
