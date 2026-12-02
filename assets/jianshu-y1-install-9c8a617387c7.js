export const JIANSHU_Y1 = Object.freeze({
  board: "jianshu_y1",
  name: "简书 Y1",
  label: "简书 Y1 V1.2",
  model: "Y1 V1.2",
  file: "JianShu-Y1",
  chip: { name: "ESP32-S3", id: 9 },
  screen: "568 × 760",
  note: ["适用于已验证分区的简书 Y1 V1.2。", "原厂或第三方系统可从另一应用槽启动 RickyOS。"],
});

const TABLE_OFFSET = 0x8000;
const OTA_OFFSET = 0xe000;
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
  "简书 Y1 当前发行记录无法用于网页安装。");
  return release;
}

export async function loadY1Release() {
  const response = await fetch("./jianshu-y1/web-install.json", { cache: "no-store" });
  return response.ok ? checkY1Release(await response.json()) : null;
}

export function checkY1Plan(plan, release) {
  checkY1Release(release);
  requireY1(plan?.board === JIANSHU_Y1.board && (plan.kind === "factory" || plan.kind === "other"),
    "没有识别到受支持的简书 Y1 分区和启动信息。");
  if (plan.kind === "factory") return "factory";
  return plan.headerSha256 === release.appHeaderSha256 ? "upgrade" : "other";
}

function activeRecord(ota, otaCrc) {
  requireY1(ota.length === SECTOR_BYTES * 2, "简书 Y1 启动记录读取不完整。");
  const view = new DataView(ota.buffer, ota.byteOffset, ota.byteLength);
  const valid = [];
  for (const sector of [0, SECTOR_BYTES]) {
    const sequence = view.getUint32(sector, true);
    if (!sequence || sequence === 0xffffffff ||
        view.getUint32(sector + 28, true) !== otaCrc(ota.subarray(sector, sector + 4))) continue;
    const state = view.getUint32(sector + 24, true);
    requireY1(state === 2 || state === 0xffffffff, "简书 Y1 启动槽状态不明确，请先正常启动设备。");
    valid.push({ sequence, sector, slot: (sequence - 1) % APPS.length });
  }
  valid.sort((a, b) => b.sequence - a.sequence);
  requireY1(valid.length && valid[0].sequence !== valid[1]?.sequence, "未找到唯一有效的简书 Y1 启动槽。");
  return valid[0];
}

export async function inspectY1(table, ota, readAt, { sha256, otaCrc }) {
  requireY1(looksLikeY1(table) && table.length === SECTOR_BYTES && await sha256(table) === LAYOUT_SHA,
    "当前 Flash 分区与已验证的简书 Y1 V1.2 布局不一致。");
  const active = activeRecord(ota, otaCrc);
  const header = await readAt(APPS[active.slot], 256);
  requireY1(header.length === 256 && header[0] === 0xe9 && header[12] === 9 && header[13] === 0,
    "简书 Y1 当前应用头无效。");
  const headerSha256 = await sha256(header);
  const factory = headerSha256 === FACTORY_HEADER_SHA;
  return { board: JIANSHU_Y1.board, kind: factory ? "factory" : "other", table, ota, active, headerSha256 };
}

function replacementRecord(sequence, otaCrc) {
  requireY1(sequence < 0xffffffff, "简书 Y1 启动序号已满，无法安全切换。");
  const record = new Uint8Array(SECTOR_BYTES).fill(255);
  const view = new DataView(record.buffer);
  view.setUint32(0, sequence, true);
  view.setUint32(24, 2, true);
  view.setUint32(28, otaCrc(record.subarray(0, 4)), true);
  return record;
}

export async function installY1(session, firmware, release, plan, backup, progress, phase, checks) {
  const { sha256, md5, otaCrc, equalBytes } = checks;
  const switchSlot = checkY1Plan(plan, release) !== "upgrade";
  requireY1(firmware.length === release.bytes && await sha256(firmware) === release.sha256 &&
    await sha256(firmware.subarray(0, 256)) === release.appHeaderSha256 &&
    firmware[0] === 0xe9 && firmware[12] === 9 && firmware[13] === 0,
  "简书 Y1 固件大小、芯片标记或 SHA-256 校验失败。");
  const identity = new TextDecoder("latin1").decode(firmware);
  const tags = [...identity.matchAll(/CROSSPOINT-BOARD-V1:([\w-]+);/g)];
  requireY1(tags.length && tags.every(match => match[1] === JIANSHU_Y1.board) &&
    identity.includes("RickyOS") && identity.includes(release.version + "\0"),
  "固件板型或版本与简书 Y1 发行记录不一致。");

  const adapter = session.adapter;
  const readTable = () => adapter.read(TABLE_OFFSET, SECTOR_BYTES);
  const readOta = () => adapter.read(OTA_OFFSET, SECTOR_BYTES * 2);
  const live = await inspectY1(await readTable(), await readOta(), (at, size) => adapter.read(at, size), checks);
  requireY1(equalBytes(live.table, plan.table) && equalBytes(live.ota, plan.ota) &&
    live.headerSha256 === plan.headerSha256, "简书 Y1 启动信息已变化，请重新检查设备。");
  if (backup) {
    requireY1(await adapter.digest(0, FLASH_BYTES) === await md5(backup), "设备内容在备份后发生变化，请重新检查。");
  }

  const record = switchSlot ? replacementRecord(plan.active.sequence + 1, otaCrc) : null;
  const target = APPS[switchSlot ? 1 - plan.active.slot : plan.active.slot];
  const nextSector = SECTOR_BYTES - plan.active.sector;
  const expected = plan.ota.slice();
  if (record) expected.set(record, nextSector);
  const total = firmware.length + (record?.length ?? 0);
  requireY1(session.plan === plan && session.ready && !session.writeStarted, "连接已失效，请重新检查设备。");
  session.writeStarted = true;
  session.ready = false;

  phase("正在写入简书 Y1 应用分区");
  await adapter.write(firmware, target, done => progress(done, total));
  phase("正在校验简书 Y1 应用分区");
  requireY1(await adapter.digest(target, firmware.length) === await md5(firmware) && session.plan === plan,
    "简书 Y1 固件写入校验失败。");
  requireY1(equalBytes(await readTable(), plan.table) && equalBytes(await readOta(), plan.ota) &&
    session.plan === plan, "简书 Y1 启动信息校验失败。");

  if (record) {
    phase("校验通过，正在切换启动槽");
    await adapter.write(record, OTA_OFFSET + nextSector, done => progress(firmware.length + done, total));
    requireY1(equalBytes(await readOta(), expected) &&
      activeRecord(expected, otaCrc).slot === 1 - plan.active.slot && session.plan === plan,
    "简书 Y1 启动槽切换校验失败。");
  }
  phase("校验通过，正在请求设备重启");
  return session.requestRestart();
}
