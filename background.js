const QUEUE_KEY = "downloadQueue";
const START_DELAY_MS = 800;
let operations = Promise.resolve();
let nextTimer;

// ทำให้เหตุการณ์ Chrome และคำสั่งจาก Popup แก้ไขคิวทีละรายการ
function serialize(operation) {
  const result = operations.then(operation);
  operations = result.catch(error => console.error("Download queue:", error));
  return result;
}

async function readQueue() {
  const data = await chrome.storage.local.get(QUEUE_KEY);
  return data[QUEUE_KEY] || null;
}

async function saveQueue(queue) {
  await chrome.storage.local.set({ [QUEUE_KEY]: queue });
}

function isActive(item) {
  return ["starting", "downloading"].includes(item.status);
}

function isBusy(queue) {
  return queue?.items.some(item => isActive(item) || item.status === "pending");
}

function validatedUrl(value) {
  try {
    const url = new URL(value);
    if (!["http:", "https:"].includes(url.protocol) || url.username || url.password) {
      return null;
    }
    url.hash = "";
    return url.href;
  } catch {
    return null;
  }
}

function filenameFromUrl(url) {
  try {
    return decodeURIComponent(new URL(url).pathname.split("/").pop());
  } catch {
    return "";
  }
}

function makeFilename(name, url) {
  let stem = (name.trim() || filenameFromUrl(url) || "document")
    .normalize("NFC")
    .replace(/\.pdf$/i, "")
    .replace(/[<>:"/\\|?*\u0000-\u001f\u007f]/g, "_")
    .replace(/\s+/g, " ")
    .replace(/^[. ]+|[. ]+$/g, "");
  // จำกัดความยาวด้วย UTF-16 โดยไม่ตัด surrogate pair กลางตัวอักษร
  let shortened = "";
  for (const character of stem) {
    if (shortened.length + character.length > 120) break;
    shortened += character;
  }
  stem = shortened.replace(/[. ]+$/g, "") || "document";
  if (/^(con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(?:\.|$)/i.test(stem)) {
    stem = "_" + stem;
  }
  return "Law Downloader/" + stem + ".pdf";
}

function createQueue(documents) {
  const items = new Map();
  for (const document of documents) {
    const rawUrl = typeof document.url === "string" ? document.url : "";
    const url = validatedUrl(rawUrl);
    const key = url || rawUrl;
    if (items.has(key)) continue;
    const name = typeof document.name === "string" ? document.name : "";
    items.set(key, {
      name: name.trim() || filenameFromUrl(rawUrl) || "เอกสาร",
      url: key,
      filename: makeFilename(name, rawUrl),
      status: url ? "pending" : "failed",
      error: url ? "" : "รองรับเฉพาะ URL แบบ HTTP หรือ HTTPS",
      retryable: Boolean(url),
      downloadId: null,
      startedAt: null
    });
  }
  return { items: [...items.values()], cancelRequested: false, nextStartAt: 0 };
}

function scheduleNext(queue) {
  clearTimeout(nextTimer);
  if (!queue.cancelRequested && queue.items.some(item => item.status === "pending")) {
    nextTimer = setTimeout(wake, Math.max(0, queue.nextStartAt - Date.now()));
  }
}

async function findDownload(item) {
  if (item.downloadId !== null) {
    const [download] = await chrome.downloads.search({ id: item.downloadId });
    return download;
  }

  // หาก Worker หยุดหลัง Chrome รับคำสั่ง แต่ก่อนบันทึก ID ให้ค้นหาจากประวัติจริง
  const matches = await chrome.downloads.search({
    url: item.url,
    startedAfter: new Date(item.startedAt - 1).toISOString(),
    orderBy: ["-startTime"]
  });
  return matches.find(download =>
    download.byExtensionId === chrome.runtime.id &&
    Date.parse(download.startTime) >= item.startedAt
  );
}

async function finishOrTrack(queue, item) {
  let download = await findDownload(item);
  if (!download) {
    item.status = "failed";
    item.error = "ไม่พบรายการในประวัติ Chrome จึงไม่สามารถยืนยันผลได้";
  } else {
    item.downloadId = download.id;
    if (queue.cancelRequested && download.state === "in_progress") {
      try {
        await chrome.downloads.cancel(download.id);
      } catch (error) {
        item.error = String(error.message || error);
      }
      const [latest] = await chrome.downloads.search({ id: download.id });
      if (latest) download = latest;
    }

    if (download.state === "complete") {
      item.status = "complete";
      item.error = "";
    } else if (download.state === "interrupted") {
      item.status = queue.cancelRequested && download.error === "USER_CANCELED" ? "canceled" : "failed";
      item.error = item.status === "failed" ? (download.error || "ดาวน์โหลดถูกขัดจังหวะ") : "";
    } else {
      item.status = "downloading";
      if (!queue.cancelRequested) item.error = "";
    }
  }

  if (!isActive(item)) queue.nextStartAt = Date.now() + START_DELAY_MS;
  await saveQueue(queue);
}

async function processQueue() {
  const queue = await readQueue();
  if (!queue) return;

  const active = queue.items.find(isActive);
  if (active) {
    await finishOrTrack(queue, active);
    if (isActive(active)) return;
  }

  if (queue.cancelRequested) return;
  const pending = queue.items.find(item => item.status === "pending");
  if (!pending) return;
  if (Date.now() < queue.nextStartAt) {
    scheduleNext(queue);
    return;
  }

  // บันทึกเจตนาก่อนเรียก API เพื่อป้องกันเริ่มซ้ำหลัง Worker ถูกพัก
  pending.status = "starting";
  pending.startedAt = Date.now();
  await saveQueue(queue);
  try {
    pending.downloadId = await chrome.downloads.download({
      url: pending.url,
      filename: pending.filename,
      conflictAction: "uniquify",
      saveAs: false
    });
  } catch (error) {
    pending.status = "failed";
    pending.error = String(error.message || error);
    queue.nextStartAt = Date.now() + START_DELAY_MS;
    await saveQueue(queue);
    scheduleNext(queue);
    return;
  }

  pending.status = "downloading";
  await saveQueue(queue);
  await finishOrTrack(queue, pending);
  if (!isActive(pending)) scheduleNext(queue);
}

function wake() {
  void serialize(processQueue);
}

async function handleMessage(message) {
  let queue = await readQueue();
  switch (message.action) {
    case "getQueue":
      await processQueue();
      break;
    case "startQueue":
      if (isBusy(queue)) throw new Error("มีคิวดาวน์โหลดกำลังทำงาน");
      if (!Array.isArray(message.documents) || !message.documents.length) {
        throw new Error("กรุณาเลือกเอกสาร");
      }
      queue = createQueue(message.documents);
      await saveQueue(queue);
      wake();
      break;
    case "cancelQueue":
      if (!isBusy(queue)) break;
      queue.cancelRequested = true;
      for (const item of queue.items) {
        if (item.status === "pending") item.status = "canceled";
      }
      await saveQueue(queue);
      wake();
      break;
    case "retryFailed":
      if (!queue || isBusy(queue)) throw new Error("กรุณารอให้คิวเดิมเสร็จ");
      for (const item of queue.items) {
        if (item.status === "failed" && item.retryable) {
          item.status = "pending";
          item.error = "";
          item.downloadId = null;
          item.startedAt = null;
        }
      }
      queue.cancelRequested = false;
      queue.nextStartAt = 0;
      await saveQueue(queue);
      wake();
      break;
    default:
      throw new Error("ไม่รู้จักคำสั่ง");
  }
  return { ok: true, queue: await readQueue() };
}

// ลงทะเบียนเหตุการณ์ตั้งแต่โหลด Worker เพื่อให้ Chrome ปลุก Worker เมื่อดาวน์โหลดเปลี่ยนสถานะ
chrome.runtime.onMessage.addListener((message, sender, respond) => {
  if (sender.id !== chrome.runtime.id || !message?.action) return false;
  serialize(() => handleMessage(message))
    .then(respond, error => respond({ ok: false, error: String(error.message || error) }));
  return true;
});
chrome.downloads.onChanged.addListener(delta => {
  if (delta.state || delta.error) wake();
});
chrome.downloads.onCreated.addListener(download => {
  if (download.byExtensionId === chrome.runtime.id) wake();
});
chrome.downloads.onErased.addListener(wake);
chrome.runtime.onStartup.addListener(wake);
chrome.runtime.onInstalled.addListener(wake);
wake();
