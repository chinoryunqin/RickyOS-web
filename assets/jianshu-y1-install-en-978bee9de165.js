import { activeOtaRecord, installSlotFirmware } from "./ota-slot-install-en-bebb3d116387.js";
export const JIANSHU_Y1 = Object.freeze({
  board: "jianshu_y1",
  name: "JianShu Y1",
  label: "JianShu Y1 V1.2",
  model: "Y1 V1.2",
  file: "JianShu-Y1",
  chip: { name: "ESP32-S3", id: 9 },
  screen: "568 × 760",
  note: ["For JianShu Y1 V1.2 devices with a verified partition layout.", "Factory and third-party firmware can start RickyOS from the other app slot."],
});

const SECTOR_BYTES = 4096;
const FLASH_BYTES = 0x1000000;
const APPS = [0x10000, 0x710000];
const SLOT_BYTES = 0x700000;
const LAYOUT_SHA = "0520ef001e8aef198ebf081ea34af3b56aeca749335448360982bcdcf0a399d1";
const FACTORY_HEADER_SHA = "f5764f5a9b9b34cfb7f51babffdcac5517ca008cbdab402bead3b61fb6657d5d";

function requireY1(ok, message) {
  if (!ok) throw new Error(message);
}

export function looksLikeY1(table) {
  if (table.length < 128) return false;
  const view = new DataView(table.buffer, table.byteOffset, table.byteLength);
  return view.getUint16(96, true) === 0x50aa && view.getUint32(100, true) === APPS[1] &&
    view.getUint32(104, true) === SLOT_BYTES &&
    new TextDecoder().decode(table.subarray(108, 113)) === "app_b";
}

export function checkY1Release(release) {
  requireY1(release?.board === JIANSHU_Y1.board && release.approved === true &&
    release.hardwareAccepted === true && release.mode === "app-upgrade" &&
    release.chipId === JIANSHU_Y1.chip.id && release.flashBytes === FLASH_BYTES &&
    /^\d+\.\d+\.\d+$/.test(release.version) &&
    /^firmware\/[A-Za-z0-9._-]+\.bin$/.test(release.file) &&
    Number.isSafeInteger(release.bytes) && release.bytes >= 256 && release.bytes % 4 === 0 &&
    Math.ceil(release.bytes / SECTOR_BYTES) * SECTOR_BYTES <= SLOT_BYTES - 0x80000 &&
    /^[a-f0-9]{64}$/.test(release.sha256) &&
    /^[a-f0-9]{64}$/.test(release.appHeaderSha256),
  "This JianShu Y1 release cannot be installed from the web.");
  return release;
}

export async function loadY1Release() {
  const response = await fetch("./jianshu-y1/web-install.json", { cache: "no-store" });
  return response.ok ? checkY1Release(await response.json()) : null;
}

export function checkY1Plan(plan, release) {
  checkY1Release(release);
  requireY1(plan?.board === JIANSHU_Y1.board && (plan.kind === "factory" || plan.kind === "other"),
    "No supported JianShu Y1 partition layout and boot information were found.");
  if (plan.kind === "factory") return "factory";
  return plan.headerSha256 === release.appHeaderSha256 ? "upgrade" : "other";
}

export async function inspectY1(table, ota, readAt, { sha256, otaCrc }) {
  requireY1(looksLikeY1(table) && table.length === SECTOR_BYTES && await sha256(table) === LAYOUT_SHA,
    "The current flash layout differs from the verified JianShu Y1 V1.2 layout.");
  const active = activeOtaRecord(ota, otaCrc, "JianShu Y1");
  const header = await readAt(APPS[active.slot], 256);
  requireY1(header.length === 256 && header[0] === 0xe9 && header[12] === 9 && header[13] === 0,
    "The current JianShu Y1 app header is invalid.");
  const headerSha256 = await sha256(header);
  const factory = headerSha256 === FACTORY_HEADER_SHA;
  return { board: JIANSHU_Y1.board, kind: factory ? "factory" : "other", table, ota, active, headerSha256 };
}

export async function installY1(session, firmware, release, plan, backup, progress, phase, checks) {
  const { sha256 } = checks;
  const switchSlot = checkY1Plan(plan, release) !== "upgrade";
  requireY1(firmware.length === release.bytes && await sha256(firmware) === release.sha256 &&
    await sha256(firmware.subarray(0, 256)) === release.appHeaderSha256 &&
    firmware[0] === 0xe9 && firmware[12] === 9 && firmware[13] === 0,
  "JianShu Y1 firmware failed size, chip marker, or SHA-256 verification.");
  const identity = new TextDecoder("latin1").decode(firmware);
  const tags = [...identity.matchAll(/CROSSPOINT-BOARD-V1:([\w-]+);/g)];
  requireY1(tags.length && tags.every(match => match[1] === JIANSHU_Y1.board) &&
    identity.includes("RickyOS") && identity.includes(release.version + "\0"),
  "The firmware board or version does not match the JianShu Y1 release.");

  return installSlotFirmware(session, firmware, plan, backup, progress, phase, checks,
    { label: JIANSHU_Y1.name, apps: APPS, inspect: inspectY1, switchSlot });
}
