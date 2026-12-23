// ตรวจสอบ URL จากแท็บหรือจากลิงก์ โดยใช้กฎเดียวกัน
function getPdfUrl(value, baseUrl) {
  try {
    const url = new URL(value, baseUrl);
    if (!["http:", "https:", "file:"].includes(url.protocol)) {
      return null;
    }
    if (!/\.pdf$/i.test(url.pathname)) {
      return null;
    }

    // ตัดตำแหน่งหน้าใน PDF ออก แต่เก็บ query string ที่อาจจำเป็นไว้
    url.hash = "";
    return url.href;
  } catch {
    return null;
  }
}

function getDocumentName(url) {
  const filename = new URL(url).pathname.split("/").pop();
  try {
    return decodeURIComponent(filename);
  } catch {
    return filename;
  }
}

// ฟังก์ชันนี้ทำงานในหน้าเว็บผ่าน chrome.scripting.executeScript
// จึงต้องใช้เฉพาะข้อมูลและฟังก์ชันที่อยู่ภายในตัวเอง
function collectPageLinks() {
  const links = [];
  const elements = document.querySelectorAll("a[href], area[href], iframe[src], embed[src], object[data]");

  for (const element of elements) {
    const value = element.getAttribute("href")
      ?? element.getAttribute("src")
      ?? element.getAttribute("data");
    if (!value || !value.trim()) {
      continue;
    }

    links.push({
      value,
      name: element.textContent.trim()
        || element.getAttribute("title")
        || element.getAttribute("aria-label")
        || element.getAttribute("alt")
        || ""
    });
  }

  return { baseUrl: document.baseURI, pageUrl: location.href, title: document.title, links };
}

// ข้อมูลจริงที่ตรวจพบ และพื้นที่ metadata สำหรับหมวดหมู่ วันที่ หรือรายละเอียดในอนาคต
function createPdfDocument(name, url, pageUrl) {
  return {
    name: name.trim().replace(/\s+/g, " ") || getDocumentName(url),
    url,
    type: "PDF",
    source: { pageUrl },
    metadata: {}
  };
}

// จุดรวมผลลัพธ์สำหรับตัวสแกนทั่วไปและ Site Adapter ในอนาคต
function collectPdfDocuments(links, baseUrl, pageUrl = baseUrl) {
  const documents = new Map();

  for (const link of links) {
    const url = getPdfUrl(link.value, baseUrl);
    if (!url || documents.has(url)) {
      continue;
    }

    documents.set(url, createPdfDocument(link.name, url, pageUrl));
  }

  return [...documents.values()];
}

async function scanTab(tab) {
  const directUrl = getPdfUrl(tab.url);
  if (directUrl) {
    return {
      title: tab.title,
      pageUrl: tab.url,
      documents: [createPdfDocument(tab.title || "", directUrl, tab.url)]
    };
  }

  // ในอนาคตสามารถเลือก Site Adapter ตาม hostname ได้ที่จุดนี้
  const [injection] = await chrome.scripting.executeScript({
    target: { tabId: tab.id },
    func: collectPageLinks
  });

  if (!injection?.result) {
    throw new Error("Unable to read page");
  }

  const page = injection.result;
  return {
    title: page.title,
    pageUrl: page.pageUrl,
    documents: collectPdfDocuments(page.links, page.baseUrl, page.pageUrl)
  };
}
