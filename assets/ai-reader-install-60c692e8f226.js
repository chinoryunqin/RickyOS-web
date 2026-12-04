import { activeOtaRecord, installSlotFirmware, requireSlot } from "./ota-slot-install-4a3fe281adb0.js";

const label = "Opensor AI-Reader E39P1";
const FLASH_BYTES = 0x1000000;
const APPS = [0x10000, 0x7d0000];
const SLOT_BYTES = 0x7c0000;
const LAYOUT_SHA = "5842a7f1c251c3498203525b8e49b8f474410e1841a292d2496f1291f872c11f";
const HEADER_WINDOW = 0x4000;
const TAG_WINDOW = 0x20000;
const decoder = new TextDecoder("latin1");

function device(board, size, screen) {
  return Object.freeze({
    board, name: label, label: `${label} · ${size} 寸`, model: `E39P1 · ${size} 寸`,
    file: `E39P1-${size}`, screen, chip: { name: "ESP32-S3", id: 9 },
    note: ["请在设备标签上确认屏幕尺寸。", "原厂双 OTA 分区的设备可直接用 USB 安装。"],
  });
}

export const E39_DEVICES = Object.freeze({
  e39p1: device("e39p1", "3.98", "552 × 768"),
  e39p1_42: device("e39p1_42", "4.2", "480 × 800"),
});
export const isE39 = key => Object.hasOwn(E39_DEVICES, key);

export function looksLikeE39P1(table) {
  if (table.length < 160) return false;
  const view = new DataView(table.buffer, table.byteOffset, table.byteLength);
  return APPS.every((address, slot) => {
    const i = (3 + slot) * 32;
    return view.getUint16(i, true) === 0x50aa && table[i + 2] === 0 && table[i + 3] === 0x10 + slot &&
      view.getUint32(i + 4, true) === address && view.getUint32(i + 8, true) === SLOT_BYTES;
  });
}

function checkRelease(release) {
  const size = release?.board === "e39p1" ? "3.98" : "4.2";
  requireSlot(isE39(release?.board) && release.approved === true && release.mode === "ota-slot" &&
    release.chipId === 9 && release.flashBytes === FLASH_BYTES &&
    /^\d+\.\d+\.\d+$/.test(release.version) &&
    release.file === `firmware/RickyOS-E39P1-${size}-${release.version}.bin` &&
    Number.isSafeInteger(release.bytes) && release.bytes >= 256 && release.bytes % 4 === 0 &&
    Math.ceil(release.bytes / 4096) * 4096 <= SLOT_BYTES - 0x80000 &&
    /^[a-f0-9]{64}$/.test(release.sha256),
  "E39P1 发行记录无法用于网页安装。");
  return release;
}

export async function loadE39Releases() {
  const response = await fetch("./e39p1/web-install.json", { cache: "no-store" });
  if (!response.ok) return [];
  const catalog = await response.json();
  requireSlot(catalog?.schema === 1 && catalog.product === "RickyOS" && Array.isArray(catalog.releases),
    "E39P1 发行目录格式错误。");
  const releases = catalog.releases.map(checkRelease);
  requireSlot(releases.length === 2 && new Set(releases.map(release => release.board)).size === 2,
    "E39P1 发行目录必须包含两个不同屏幕尺寸。");
  return releases;
}

function boardTags(text) {
  return new Set([...text.matchAll(/CROSSPOINT-BOARD-V1:([a-z0-9_-]+);/gi)].map(match => match[1]));
}

function stockBoard(text) {
  // The device profile name and update platform are compiled into stock firmware.
  const matches = [...text.matchAll(/(?:^|\0)(e39p1(?:_[a-z0-9]+)?|device[01](?:_[a-z0-9]+)?)(?=\0)/g)];
  const ids = new Set(matches.map(match => match[1]));
  const platform42 = ids.has("device0_45") || ids.has("device1_45");
  const platform398 = ids.has("device0") || ids.has("device1");
  const is42 = ids.has("e39p1_42") || platform42;
  if ([...ids].some(id => !["e39p1", "e39p1_42", "device0", "device1", "device0_45", "device1_45"].includes(id)) ||
      (is42 && platform398)) return null;
  if (is42) return "e39p1_42";
  return ids.has("e39p1") ? "e39p1" : null;
}

export async function inspectE39(table, ota, readAt, checks, selected) {
  const { sha256, otaCrc } = checks;
  requireSlot(isE39(selected) && looksLikeE39P1(table) && table.length === 4096 && await sha256(table) === LAYOUT_SHA,
    "当前分区与 E39P1 原厂双 OTA 布局不一致。");
  const profile = E39_DEVICES[selected];
  const active = activeOtaRecord(ota, otaCrc, label, true);
  const offset = APPS[active.slot];
  const head = await readAt(offset, HEADER_WINDOW);
  requireSlot(head.length === HEADER_WINDOW && head[0] === 0xe9 && head[12] === 9 && head[13] === 0,
    "E39P1 当前应用头无效。");
  const view = new DataView(head.buffer, head.byteOffset, head.byteLength);
  const dromAddress = view.getUint32(24, true);
  const dromSize = view.getUint32(28, true);
  const dromEnd = dromSize + 32;
  requireSlot(dromAddress >= 0x3c000000 && dromAddress < 0x3e000000 && dromSize >= 256 && dromEnd <= SLOT_BYTES &&
    view.getUint32(32, true) === 0xabcd5432, "E39P1 当前应用描述或数据段无效。");

  const startText = decoder.decode(head.subarray(32, Math.min(head.length, dromEnd)));
  const project = decoder.decode(head.subarray(80, 112)).split("\0", 1)[0];
  const tags = boardTags(startText);
  let tailText = "";
  if (dromEnd > HEADER_WINDOW) {
    const tailOffset = Math.max(HEADER_WINDOW, dromEnd - TAG_WINDOW);
    const tail = await readAt(offset + tailOffset, dromEnd - tailOffset);
    requireSlot(tail.length === dromEnd - tailOffset, "E39P1 应用标识读取不完整。");
    tailText = decoder.decode(tail);
    for (const tag of boardTags(tailText)) tags.add(tag);
  }
  const kind = tags.size ? "upgrade" : "factory";
  const board = tags.size ? (tags.size === 1 ? [...tags][0] : null) :
    project === "rickyos-ai-reader" ? null : stockBoard(`${startText}\0${tailText}`);
  requireSlot(board, "无法确认 E39P1 的屏幕尺寸，请使用具有明确机型标识的原厂系统。");
  requireSlot(board === selected, `当前设备的固件机型与所选的 ${profile.label} 不一致。`);
  const headerSha256 = await sha256(head.subarray(0, 256));
  return { board, kind, table, ota, active, headerSha256 };
}

export function checkE39Plan(plan, release) {
  checkRelease(release);
  requireSlot(plan?.board === release.board && (plan.kind === "factory" || plan.kind === "upgrade"),
    "尚未确认所选 E39P1 的屏幕尺寸、分区和启动信息。");
  return plan.kind;
}

export async function installE39(session, firmware, release, plan, backup, progress, phase, checks) {
  const switchSlot = checkE39Plan(plan, release) === "factory";
  requireSlot(firmware.length === release.bytes && await checks.sha256(firmware) === release.sha256 &&
    firmware[0] === 0xe9 && firmware[12] === 9 && firmware[13] === 0,
  "E39P1 固件大小、芯片标记或 SHA-256 校验失败。");
  const identity = decoder.decode(firmware);
  const tags = boardTags(identity);
  requireSlot(tags.size === 1 && tags.has(plan.board) && identity.includes("RickyOS") &&
    identity.includes(`CrossPoint version: ${release.version}\0`), "固件机型或版本与 E39P1 发行记录不一致。");
  const inspect = (table, ota, read, helpers) => inspectE39(table, ota, read, helpers, plan.board);
  return installSlotFirmware(session, firmware, plan, backup, progress, phase, checks,
    { label: E39_DEVICES[plan.board].label, apps: APPS, inspect, switchSlot });
}
