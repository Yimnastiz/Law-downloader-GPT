const scanButton = document.getElementById("scan-button");
const scanStatus = document.getElementById("scan-status");
const scanHint = document.getElementById("scan-hint");
const siteTitle = document.getElementById("site-title");
const siteUrl = document.getElementById("site-url");
const documentList = document.getElementById("document-list");
const resultCount = document.getElementById("result-count");
const results = document.getElementById("results");
const emptyIcon = document.querySelector(".document-icon");

document.getElementById("version").textContent = chrome.runtime.getManifest().version;

async function getActiveTab() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  return tab;
}

function showSite(title, url) {
  let hostname = "";
  if (url) {
    hostname = new URL(url).hostname;
  }
  siteTitle.textContent = title || hostname || "ไม่สามารถอ่านชื่อเว็บไซต์";
  siteUrl.textContent = url || "ไม่สามารถอ่าน URL ของแท็บนี้";
}

function showStatus(status, hint) {
  scanStatus.textContent = status;
  scanHint.textContent = hint;
}

function showDocuments(documents) {
  documentList.replaceChildren();
  resultCount.textContent = documents.length + " รายการ";
  emptyIcon.hidden = documents.length > 0;

  for (const item of documents) {
    const row = document.createElement("li");
    const name = document.createElement("span");
    name.className = "document-name";
    name.textContent = item.name;

    const link = document.createElement("a");
    link.className = "document-url";
    link.href = item.url;
    link.target = "_blank";
    link.rel = "noopener noreferrer";
    link.textContent = item.url;

    row.append(name, link);
    documentList.append(row);
  }
}

async function scanCurrentPage() {
  scanButton.disabled = true;
  results.setAttribute("aria-busy", "true");
  showDocuments([]);
  showStatus("กำลังสแกนเอกสาร…", "กำลังตรวจสอบลิงก์ในหน้าเว็บไซต์ปัจจุบัน");

  try {
    const tab = await getActiveTab();
    showSite(tab?.title, tab?.url);
    if (!tab?.url || tab.id === undefined || !/^(https?|file):$/i.test(new URL(tab.url).protocol)) {
      throw new Error("Unsupported tab");
    }

    const result = await scanTab(tab);
    showSite(result.title, result.pageUrl);
    showDocuments(result.documents);

    if (result.documents.length > 0) {
      showStatus("พบเอกสาร " + result.documents.length + " รายการ", "คลิกลิงก์เพื่อเปิดเอกสารในแท็บใหม่");
    } else {
      showStatus("ไม่พบเอกสาร PDF", "อาจยังไม่มีลิงก์ PDF ในหน้าเว็บ หรือลิงก์อาจถูกสร้างผ่าน JavaScript หรือ API");
    }
  } catch (error) {
    console.warn("PDF scan failed", error);
    showStatus("ไม่สามารถสแกนหน้านี้ได้", "ลองเปิดเว็บไซต์ทั่วไป หรืออนุญาตการเข้าถึง URL ของไฟล์หากกำลังทดสอบไฟล์ HTML ในเครื่อง");
  } finally {
    scanButton.disabled = false;
    results.setAttribute("aria-busy", "false");
  }
}

scanButton.addEventListener("click", scanCurrentPage);

// แสดงชื่อและ URL ของแท็บตั้งแต่เปิด Popup
scanButton.disabled = true;
getActiveTab()
  .then(tab => showSite(tab?.title, tab?.url))
  .catch(() => showSite())
  .finally(() => { scanButton.disabled = false; });
