const SECTOR_BYTES = 4096;
const FLASH_BYTES = 0x1000000;
const TABLE_OFFSET = 0x8000;
const OTA_OFFSET = 0xe000;

export function requireSlot(ok, message) {
  if (!ok) throw new Error(message);
}

export function activeOtaRecord(ota, otaCrc, label, allowBlank = false) {
  requireSlot(ota.length === SECTOR_BYTES * 2, `The ${label} boot record could not be read completely.`);
  const view = new DataView(ota.buffer, ota.byteOffset, ota.byteLength);
  const valid = [];
  for (const sector of [0, SECTOR_BYTES]) {
    const sequence = view.getUint32(sector, true);
    if (!sequence || sequence === 0xffffffff ||
        view.getUint32(sector + 28, true) !== otaCrc(ota.subarray(sector, sector + 4))) continue;
    const state = view.getUint32(sector + 24, true);
    requireSlot(state === 2 || state === 0xffffffff, `The ${label} boot slot state is unclear. Start the device normally first.`);
    valid.push({ sequence, sector, slot: (sequence - 1) % 2 });
  }
  // With no factory partition and both records erased the stock bootloader starts ota_0.
  if (allowBlank && valid.length === 0 && ota.every(byte => byte === 0xff)) {
    return { sequence: 1, sector: SECTOR_BYTES, slot: 0 };
  }
  valid.sort((a, b) => b.sequence - a.sequence);
  requireSlot(valid.length && valid[0].sequence !== valid[1]?.sequence, `No unique valid ${label} boot slot was found.`);
  return valid[0];
}

function replacementRecord(sequence, otaCrc, label) {
  requireSlot(sequence < 0xffffffff, `The ${label} boot sequence is full. The installer cannot switch slots safely.`);
  const record = new Uint8Array(SECTOR_BYTES).fill(255);
  const view = new DataView(record.buffer);
  view.setUint32(0, sequence, true);
  view.setUint32(24, 2, true);
  view.setUint32(28, otaCrc(record.subarray(0, 4)), true);
  return record;
}

export async function installSlotFirmware(session, firmware, plan, backup, progress, phase, checks, layout) {
  const { md5, otaCrc, equalBytes } = checks;
  const { label, apps, inspect, switchSlot } = layout;
  const adapter = session.adapter;
  const readTable = () => adapter.read(TABLE_OFFSET, SECTOR_BYTES);
  const readOta = () => adapter.read(OTA_OFFSET, SECTOR_BYTES * 2);
  const live = await inspect(await readTable(), await readOta(), (offset, size) => adapter.read(offset, size), checks);
  requireSlot(equalBytes(live.table, plan.table) && equalBytes(live.ota, plan.ota) &&
    live.board === plan.board && live.headerSha256 === plan.headerSha256,
  `The ${label} boot information changed. Check the device again.`);
  if (backup) {
    requireSlot(await adapter.digest(0, FLASH_BYTES) === await md5(backup), "Device contents changed after backup. Check the device again.");
  }

  const record = switchSlot ? replacementRecord(plan.active.sequence + 1, otaCrc, label) : null;
  const slot = switchSlot ? 1 - plan.active.slot : plan.active.slot;
  const target = apps[slot];
  const nextSector = SECTOR_BYTES - plan.active.sector;
  const expected = plan.ota.slice();
  if (record) expected.set(record, nextSector);
  const total = firmware.length + (record?.length ?? 0);
  requireSlot(session.plan === plan && session.ready && !session.writeStarted, "The connection is no longer valid. Check the device again.");
  session.writeStarted = true;
  session.ready = false;

  phase(`Writing the ${label} application partition.`);
  await adapter.write(firmware, target, done => progress(done, total));
  phase(`Verifying the ${label} application partition.`);
  requireSlot(await adapter.digest(target, firmware.length) === await md5(firmware) && session.plan === plan,
    `The ${label} firmware failed verification after writing.`);
  requireSlot(equalBytes(await readTable(), plan.table) && equalBytes(await readOta(), plan.ota) &&
    session.plan === plan, `The ${label} boot information failed verification.`);

  if (record) {
    phase("Verification passed. Switching boot slots.");
    await adapter.write(record, OTA_OFFSET + nextSector, done => progress(firmware.length + done, total));
    const selected = await readOta();
    requireSlot(equalBytes(selected, expected) && activeOtaRecord(selected, otaCrc, label).slot === slot &&
      session.plan === plan, `The ${label} boot slot switch failed verification.`);
  }
  phase("Verification passed. Requesting a restart.");
  return session.requestRestart();
}
