import { activeOtaRecord, installSlotFirmware, requireSlot } from "./ota-slot-install-en-bebb3d116387.js";

const label = "Opensor AI-Reader E39P1";
const FLASH_BYTES = 0x1000000;
const APPS = [0x10000, 0x7d0000];
const SLOT_BYTES = 0x7c0000;
const LAYOUT_SHA = "5842a7f1c251c3498203525b8e49b8f474410e1841a292d2496f1291f872c11f";
const HEADER_WINDOW = 0x4000;
const TAG_WINDOW = 0x20000;
const decoder = new TextDecoder("latin1");

function device(board, model, screen) {
  const name = `Opensor AI-Reader ${model}`;
  return Object.freeze({
    board, name, label: name, model,
    file: model, screen, chip: { name: "ESP32-S3", id: 9 },
    note: ["Check the model on the device label.", "Devices with the original dual-OTA layout can be installed over USB."],
  });
}

export const E39_DEVICES = Object.freeze({
  e39p1: device("e39p1", "M3", "552 × 768"),
  e39p1_42: device("e39p1_42", "M4", "480 × 800"),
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
  "This E39P1 release cannot be installed from the web.");
  return release;
}

export async function loadE39Releases() {
  const response = await fetch("./e39p1/web-install.json", { cache: "no-store" });
  if (!response.ok) return [];
  const catalog = await response.json();
  requireSlot(catalog?.schema === 1 && catalog.product === "RickyOS" && Array.isArray(catalog.releases),
    "The E39P1 release catalog is invalid.");
  const releases = catalog.releases.map(checkRelease);
  requireSlot(releases.length === 2 && new Set(releases.map(release => release.board)).size === 2,
    "The release catalog must include both M3 and M4.");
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
  requireSlot(!(is42 && platform398), "The firmware contains conflicting M3 and M4 model markers.");
  if (is42) return "e39p1_42";
  return ids.has("e39p1") ? "e39p1" : null;
}

export async function inspectE39(table, ota, readAt, checks, selected) {
  const { sha256, otaCrc } = checks;
  requireSlot(isE39(selected) && looksLikeE39P1(table) && table.length === 4096 && await sha256(table) === LAYOUT_SHA,
    "The partition table does not match the E39P1 factory dual-OTA layout.");
  const profile = E39_DEVICES[selected];
  const active = activeOtaRecord(ota, otaCrc, label, true);
  const offset = APPS[active.slot];
  const head = await readAt(offset, HEADER_WINDOW);
  requireSlot(head.length === HEADER_WINDOW && head[0] === 0xe9 && head[12] === 9 && head[13] === 0,
    "The current E39P1 app header is invalid.");
  const view = new DataView(head.buffer, head.byteOffset, head.byteLength);
  const dromAddress = view.getUint32(24, true);
  const dromSize = view.getUint32(28, true);
  const dromEnd = dromSize + 32;
  requireSlot(dromAddress >= 0x3c000000 && dromAddress < 0x3e000000 && dromSize >= 256 && dromEnd <= SLOT_BYTES &&
    view.getUint32(32, true) === 0xabcd5432, "The E39P1 app descriptor or data segment is invalid.");

  const startText = decoder.decode(head.subarray(32, Math.min(head.length, dromEnd)));
  const project = decoder.decode(head.subarray(80, 112)).split("\0", 1)[0];
  const tags = boardTags(startText);
  let tailText = "";
  if (dromEnd > HEADER_WINDOW) {
    const tailOffset = Math.max(HEADER_WINDOW, dromEnd - TAG_WINDOW);
    const tail = await readAt(offset + tailOffset, dromEnd - tailOffset);
    requireSlot(tail.length === dromEnd - tailOffset, "The E39P1 app marker could not be read completely.");
    tailText = decoder.decode(tail);
    for (const tag of boardTags(tailText)) tags.add(tag);
  }
  const taggedBoards = [...tags].filter(isE39);
  requireSlot(taggedBoards.length <= 1, "The firmware contains conflicting M3 and M4 model markers.");
  const detectedBoard = taggedBoards[0] ?? stockBoard(`${startText}\0${tailText}`);
  if (detectedBoard && detectedBoard !== selected) {
    throw new Error(`The firmware identifies this device as ${E39_DEVICES[detectedBoard].model}. Select the correct model.`);
  }

  // Both models share the verified partition table. Fall back to the model confirmed in the workbench.
  let kind = "other";
  if (taggedBoards.length === 1 && tags.size === 1) kind = "upgrade";
  else if (tags.size === 0 && detectedBoard && project !== "rickyos-ai-reader") kind = "factory";
  const headerSha256 = await sha256(head.subarray(0, 256));
  return { board: profile.board, kind, table, ota, active, headerSha256 };
}

export function checkE39Plan(plan, release) {
  checkRelease(release);
  requireSlot(plan?.board === release.board && ["factory", "other", "upgrade"].includes(plan.kind),
    "The selected model, partition layout, and boot information have not been verified.");
  return plan.kind;
}

export async function installE39(session, firmware, release, plan, backup, progress, phase, checks) {
  const switchSlot = checkE39Plan(plan, release) !== "upgrade";
  requireSlot(firmware.length === release.bytes && await checks.sha256(firmware) === release.sha256 &&
    firmware[0] === 0xe9 && firmware[12] === 9 && firmware[13] === 0,
  "E39P1 firmware failed size, chip marker, or SHA-256 verification.");
  const identity = decoder.decode(firmware);
  const tags = boardTags(identity);
  requireSlot(tags.size === 1 && tags.has(plan.board) && identity.includes("RickyOS") &&
    identity.includes(`CrossPoint version: ${release.version}\0`), "The firmware model or version does not match the E39P1 release.");
  const inspect = async (table, ota, read, helpers) => {
    const live = await inspectE39(table, ota, read, helpers, plan.board);
    requireSlot(live.kind === plan.kind, "The current system changed. Check the device again.");
    return live;
  };
  return installSlotFirmware(session, firmware, plan, backup, progress, phase, checks,
    { label: E39_DEVICES[plan.board].label, apps: APPS, inspect, switchSlot });
}
