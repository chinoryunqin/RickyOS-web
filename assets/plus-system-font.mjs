const siteRoot = new URL('../', import.meta.url);
const fileName = 'system-fonts.rkfont';
const directoryName = '.crosspoint';

export function verifyFontManifest(spec) {
  if (!spec || !/^[a-f0-9]{64}$/.test(spec.sha256) ||
      spec.file !== `system-fonts/plus-system-fonts-${spec.sha256.slice(0, 16)}.rkfont` ||
      !Number.isSafeInteger(spec.bytes) || spec.bytes <= 24 || spec.bytes > 32 * 1024 * 1024) {
    throw new Error('补充字库的发行信息有误。');
  }
  return spec;
}

async function verifiedBytes(content, spec) {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', content));
  const hex = Array.from(digest, byte => byte.toString(16).padStart(2, '0')).join('');
  return content.byteLength === spec.bytes && hex === spec.sha256;
}

export async function installSystemFont(root, spec, onProgress, request = fetch) {
  verifyFontManifest(spec);
  onProgress('正在下载并校验补充字库…');
  const response = await request(new URL(spec.file, siteRoot), { signal: AbortSignal.timeout(90000) });
  if (!response.ok) throw new Error('补充字库下载失败。');
  const content = await response.arrayBuffer();
  if (!await verifiedBytes(content, spec)) throw new Error('补充字库校验失败。');

  const directory = await root.getDirectoryHandle(directoryName, { create: true });
  const file = await directory.getFileHandle(fileName, { create: true });
  const previous = await file.getFile();
  if (previous.size === spec.bytes && await verifiedBytes(await previous.arrayBuffer(), spec)) return;

  onProgress('正在写入并回读校验 SD 卡…');
  const writer = await file.createWritable();
  try {
    await writer.write(content);
    await writer.close();
  } catch (error) {
    await writer.abort().catch(() => {});
    throw error;
  }
  if (!await verifiedBytes(await (await file.getFile()).arrayBuffer(), spec)) {
    throw new Error('SD 卡回读校验失败。');
  }
}

export async function chooseSystemFontDestination(browser = globalThis) {
  if (typeof browser.showDirectoryPicker !== 'function' || !browser.crypto?.subtle) return null;
  try {
    // Call from the original install click, before handing control to the flasher.
    return await browser.showDirectoryPicker({ mode: 'readwrite', id: 'rickyos-plus-sd' });
  } catch {
    return null;
  }
}

export async function installSystemFontForFlash(root, spec, onProgress, request = fetch) {
  const fallback = 'RickyOS 开机后会检查 SD 卡。缺少字库时会提供下载。';
  if (!root) return fallback;
  try {
    await installSystemFont(root, spec, onProgress, request);
    return '系统补充字库已安装到 SD 卡并通过回读校验。';
  } catch {
    return 'SD 卡字库安装未完成。' + fallback;
  }
}
