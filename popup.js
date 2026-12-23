const scanButton = document.getElementById("scan-button");
const scanStatus = document.getElementById("scan-status");
const scanHint = document.getElementById("scan-hint");
const siteTitle = document.getElementById("site-title");
const siteUrl = document.getElementById("site-url");
const documentList = document.getElementById("document-list");
const resultCount = document.getElementById("result-count");
const selectedCount = document.getElementById("selected-count");
const visibleCount = document.getElementById("visible-count");
const controls = document.getElementById("document-controls");
const searchInput = document.getElementById("document-search");
const showAllButton = document.getElementById("show-all");
const showSelectedButton = document.getElementById("show-selected");
const selectVisibleButton = document.getElementById("select-visible");
const clearSelectionButton = document.getElementById("clear-selection");
const downloadButton = document.getElementById("download-selected");
const downloadStatus = document.getElementById("download-status");
const filterEmpty = document.getElementById("filter-empty");

// เก็บผลการสแกนและการเลือกแยกกัน เพื่อให้การเปลี่ยนตัวกรองไม่ทำให้การเลือกหาย
let allDocuments = [];
const selectedUrls = new Set();
let selectedOnly = false;

document.getElementById("version").textContent = chrome.runtime.getManifest().version;

async function getActiveTab() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  return tab;
}

function showSite(title, url) {
  const hostname = url ? new URL(url).hostname : "";
  siteTitle.textContent = title || hostname || "ไม่สามารถอ่านชื่อเว็บไซต์";
  siteUrl.textContent = url || "ไม่สามารถอ่าน URL ของแท็บนี้";
  siteTitle.title = siteTitle.textContent;
  siteUrl.title = siteUrl.textContent;
}

function showStatus(status, hint) {
  scanStatus.textContent = status;
  scanHint.textContent = hint;
}

function getVisibleDocuments() {
  const query = searchInput.value.trim().normalize("NFC").toLocaleLowerCase();
  return allDocuments.filter(item =>
    (!selectedOnly || selectedUrls.has(item.url))
    && item.name.normalize("NFC").toLocaleLowerCase().includes(query)
  );
}

function updateSelectionSummary(visibleDocuments = getVisibleDocuments()) {
  resultCount.textContent = "ทั้งหมด " + allDocuments.length + " รายการ";
  selectedCount.textContent = "เลือกแล้ว " + selectedUrls.size + " รายการ";
  visibleCount.textContent = "แสดง " + visibleDocuments.length + " รายการ";
  selectVisibleButton.disabled = !visibleDocuments.some(item => !selectedUrls.has(item.url));
  clearSelectionButton.disabled = selectedUrls.size === 0;
  downloadButton.disabled = selectedUrls.size === 0;
  downloadButton.textContent = "ดาวน์โหลดเอกสารที่เลือก (" + selectedUrls.size + ")";
  downloadStatus.textContent = "ระบบดาวน์โหลดจะเปิดใช้งานในขั้นตอนถัดไป";
}

function setView(onlySelected) {
  selectedOnly = onlySelected;
  showAllButton.setAttribute("aria-pressed", String(!onlySelected));
  showSelectedButton.setAttribute("aria-pressed", String(onlySelected));
  renderDocuments();
}

function createDocumentRow(item) {
  const row = document.createElement("li");
  const checkbox = document.createElement("input");
  checkbox.type = "checkbox";
  checkbox.checked = selectedUrls.has(item.url);

  const label = document.createElement("label");
  label.className = "document-selection";
  const name = document.createElement("span");
  name.className = "document-name";
  name.textContent = item.name;
  label.append(checkbox, name);

  const details = document.createElement("div");
  details.className = "document-details";
  const fileType = document.createElement("span");
  fileType.className = "file-type";
  fileType.textContent = item.type;

  const link = document.createElement("a");
  link.className = "document-url";
  link.href = item.url;
  link.target = "_blank";
  link.rel = "noopener noreferrer";
  link.textContent = item.url;
  link.title = "เปิดเอกสารต้นฉบับในแท็บใหม่ — " + item.url;

  details.append(fileType, link);
  row.append(label, details);
  row.classList.toggle("is-selected", checkbox.checked);

  checkbox.addEventListener("change", () => {
    if (checkbox.checked) {
      selectedUrls.add(item.url);
    } else {
      selectedUrls.delete(item.url);
    }
    if (selectedOnly) {
      // เอารายการที่ยกเลิกออกจากมุมมองทันที โดยรักษาตำแหน่งเลื่อน
      const scrollTop = documentList.scrollTop;
      renderDocuments();
      documentList.scrollTop = scrollTop;
    } else {
      row.classList.toggle("is-selected", checkbox.checked);
      updateSelectionSummary();
    }
  });
  return row;
}

function renderDocuments() {
  const visibleDocuments = getVisibleDocuments();
  const fragment = document.createDocumentFragment();
  for (const item of visibleDocuments) {
    fragment.append(createDocumentRow(item));
  }
  documentList.replaceChildren(fragment);
  documentList.scrollTop = 0;
  controls.hidden = allDocuments.length === 0;
  filterEmpty.hidden = allDocuments.length === 0 || visibleDocuments.length > 0;
  filterEmpty.textContent = selectedOnly && selectedUrls.size === 0
    ? "ยังไม่ได้เลือกเอกสาร"
    : "ไม่พบเอกสารตรงกับคำค้นหาหรือตัวกรอง";
  updateSelectionSummary(visibleDocuments);
}

function showDocuments(documents) {
  // เริ่มการเลือกใหม่เมื่อสแกนหน้าเว็บใหม่
  allDocuments = documents;
  selectedUrls.clear();
  searchInput.value = "";
  setView(false);
}

async function scanCurrentPage() {
  scanButton.disabled = true;
  documentList.setAttribute("aria-busy", "true");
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
      showStatus("", "");
    } else {
      showStatus("ไม่พบเอกสาร PDF", "อาจยังไม่มีลิงก์ PDF ในหน้าเว็บ หรือลิงก์อาจถูกสร้างผ่าน JavaScript หรือ API");
    }
  } catch (error) {
    console.warn("PDF scan failed", error);
    showStatus("ไม่สามารถสแกนหน้านี้ได้", "ลองเปิดเว็บไซต์ทั่วไป หรืออนุญาตการเข้าถึง URL ของไฟล์หากกำลังทดสอบไฟล์ HTML ในเครื่อง");
  } finally {
    scanButton.disabled = false;
    documentList.setAttribute("aria-busy", "false");
  }
}

scanButton.addEventListener("click", scanCurrentPage);
searchInput.addEventListener("input", renderDocuments);
showAllButton.addEventListener("click", () => setView(false));
showSelectedButton.addEventListener("click", () => setView(true));
selectVisibleButton.addEventListener("click", () => {
  for (const item of getVisibleDocuments()) {
    selectedUrls.add(item.url);
  }
  const scrollTop = documentList.scrollTop;
  renderDocuments();
  documentList.scrollTop = scrollTop;
});
clearSelectionButton.addEventListener("click", () => {
  selectedUrls.clear();
  renderDocuments();
});
downloadButton.addEventListener("click", () => {
  downloadStatus.textContent = "เลือก " + selectedUrls.size + " ไฟล์แล้ว ระบบดาวน์โหลดจะเปิดใช้งานในขั้นตอนถัดไป";
});

// แสดงชื่อและ URL ของแท็บตั้งแต่เปิด Popup
scanButton.disabled = true;
getActiveTab()
  .then(tab => showSite(tab?.title, tab?.url))
  .catch(() => showSite())
  .finally(() => { scanButton.disabled = false; });
