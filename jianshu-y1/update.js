const status = document.querySelector("#release-status");
const download = document.querySelector("#firmware-download");

try {
  const response = await fetch("./ota.json", { cache: "no-cache" });
  if (!response.ok) throw new Error("Release manifest unavailable");
  const release = await response.json();
  if (
    release.schema !== 1 ||
    release.product !== "RickyOS" ||
    release.board !== "jianshu_y1" ||
    release.channel !== "stable" ||
    release.status !== "update_available" ||
    release.approved !== true ||
    release.hardwareAccepted !== true ||
    release.chipId !== 9 ||
    release.flashBytes !== 16 * 1024 * 1024 ||
    !Number.isSafeInteger(release.bytes) ||
    release.bytes < 24 ||
    release.bytes % 4 !== 0 ||
    release.bytes > 0x680000 ||
    !/^[a-f0-9]{64}$/.test(release.sha256) ||
    !/^\d+\.\d+\.\d+$/.test(release.version) ||
    !/^firmware\/[A-Za-z0-9._-]+\.bin$/.test(release.file)
  ) {
    throw new Error("No valid Y1 release");
  }
  status.textContent = "正式版 " + release.version;
  download.href = "../" + release.file;
  download.hidden = false;
} catch {
  status.textContent = "暂时无法读取固件版本，请稍后刷新。";
}
