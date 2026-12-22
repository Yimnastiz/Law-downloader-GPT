const scanButton = document.getElementById("scan-button");
const scanStatus = document.getElementById("scan-status");
const version = document.getElementById("version");

// อ่านหมายเลขเวอร์ชันจากไฟล์ manifest.json ผ่าน Chrome
version.textContent = chrome.runtime.getManifest().version;

// ขั้นตอนที่ 1: แสดงข้อความตอบกลับเมื่อผู้ใช้กดปุ่ม
scanButton.addEventListener("click", () => {
  scanStatus.textContent = "ระบบสแกนเอกสารจะเปิดใช้งานในขั้นตอนถัดไป";
});
