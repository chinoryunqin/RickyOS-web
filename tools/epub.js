import { render, decode, isSeparator } from './images.js';

const MiB = 1024 * 1024;
const elements = (doc, tag) => Array.from(doc.getElementsByTagNameNS('*', tag));
const serialized = (doc) => new XMLSerializer().serializeToString(doc);
const raster = /\.(png|jpe?g|bmp|webp|gif)$/i;
const webDoc = /\.(xhtml|html?|svg|ncx|smil|xml|css)$/i;
const localUrl = 'https://book.invalid/';
function resolve(path, href) {
  if (!href || /^(?:[a-z]+:|\/\/|#)/i.test(href)) return '';
  try {
    return decodeURIComponent(
      new URL(href, localUrl + path.split('/').map(encodeURIComponent).join('/')).pathname.slice(1),
    );
  } catch {
    return '';
  }
}
function xml(text) {
  const parser = new DOMParser();
  let doc = parser.parseFromString(text, 'application/xml');
  // Some EPUB 2 chapters use named HTML entities without an XHTML doctype.
  // Decode only individual names, never insert book markup into the live DOM.
  if (elements(doc, 'parsererror').length && /&[a-z]+;/i.test(text)) {
    const normalized = text.replace(/&([a-z][a-z0-9]+);/gi, (entity, name) => {
      if (['amp', 'lt', 'gt', 'quot', 'apos'].includes(name)) return entity;
      const decoded = parser.parseFromString(entity, 'text/html').body.textContent;
      if (decoded === entity) return entity;
      return Array.from(decoded, (c) => '&#' + c.codePointAt(0) + ';').join('');
    });
    doc = parser.parseFromString(normalized, 'application/xml');
  }
  if (elements(doc, 'parsererror').length) throw Error('xml');
  return doc;
}
async function read(zip, path) {
  const entry = zip.file(path);
  if (!entry) throw Error('invalid');
  return new TextDecoder('utf-8', { fatal: true }).decode(await entry.async('uint8array'));
}
// Preview order follows the spine. Keep images used by stylesheets or outside the
// spine in a final group, so a book-wide edit can still reach them.
async function readingOrder(zip, opf, path, items, images, cover) {
  const ordered = new Set(cover ? [cover] : []);
  const available = new Set(images);
  const byId = new Map(items.map((el) => [el.getAttribute('id'), el.getAttribute('href')]));
  for (const ref of elements(opf, 'itemref')) {
    if (ordered.size === images.length) break;
    const chapter = resolve(path, byId.get(ref.getAttribute('idref')));
    if (!chapter || !zip.file(chapter)) continue;
    try {
      const doc = xml(await read(zip, chapter));
      for (const el of doc.getElementsByTagName('*')) {
        if (el.localName !== 'image' && el.localName !== 'img') continue;
        const src = resolve(
          chapter,
          el.getAttribute('src') || el.getAttribute('href') || el.getAttribute('xlink:href'),
        );
        if (available.has(src)) ordered.add(src);
      }
    } catch {
      /* Preview is best effort. The exporter checks markup again. */
    }
  }
  for (const name of images) ordered.add(name);
  return [...ordered];
}
export async function openBook(file, preview = false) {
  if (!/\.epub$/i.test(file.name)) throw Error('type');
  if (file.size > 120 * MiB) throw Error('size');
  const zip = await JSZip.loadAsync(file);
  const entries = Object.values(zip.files).filter((e) => !e.dir);
  let total = 0;
  if (entries.length > 12000) throw Error('size');
  for (const entry of entries) {
    if (entry.unsafeOriginalName !== entry.name || /[\\\0]/.test(entry.name)) throw Error('invalid');
    // JSZip 3.10.1 provides sizes from the central directory before inflation.
    const bytes = entry._data.uncompressedSize ?? 0;
    total += bytes;
    if (bytes < 0 || bytes > 48 * MiB || total > 320 * MiB) throw Error('size');
  }
  if (zip.file('META-INF/signatures.xml')) throw Error('locked');
  if (zip.file('META-INF/encryption.xml')) {
    const security = xml(await read(zip, 'META-INF/encryption.xml'));
    const methods = elements(security, 'EncryptionMethod');
    if (
      !methods.length ||
      methods.some(
        (e) =>
          !['http://www.idpf.org/2008/embedding', 'http://ns.adobe.com/pdf/enc#RC'].includes(
            e.getAttribute('Algorithm'),
          ),
      )
    )
      throw Error('locked');
  }
  const container = xml(await read(zip, 'META-INF/container.xml'));
  const roots = elements(container, 'rootfile');
  if (roots.length > 1) throw Error('multiple');
  const path = roots[0]?.getAttribute('full-path');
  if (!path) throw Error('invalid');
  const opf = xml(await read(zip, path));
  const manifest = elements(opf, 'manifest')[0];
  if (!manifest || !elements(opf, 'spine').length) throw Error('invalid');
  const items = elements(manifest, 'item');
  const meta = elements(opf, 'meta').find((e) => e.getAttribute('name') === 'cover');
  const paths = new Map();
  let cover;
  for (const item of items) {
    const src = resolve(path, item.getAttribute('href'));
    if (!raster.test(src) || !zip.file(src)) continue;
    if (paths.has(src)) throw Error('invalid');
    paths.set(src, item);
    if (
      item.getAttribute('properties')?.split(/\s/).includes('cover-image') ||
      (meta && item.getAttribute('id') === meta.getAttribute('content'))
    )
      cover = src;
  }
  if (!cover) cover = [...paths.keys()].find((p) => /(^|\/)cover[._-]/i.test(p));
  const images =
    preview && paths.size > 1
      ? await readingOrder(zip, opf, path, items, [...paths.keys()], cover)
      : [...paths.keys()];
  const title = elements(opf, 'title')[0]?.textContent.trim();
  const author = elements(opf, 'creator')[0]?.textContent.trim();
  const fixed = elements(opf, 'meta').some((m) => m.textContent.trim() === 'pre-paginated');
  return { zip, entries, path, opf, paths, images, cover, title, author, fixed };
}
export function role(book, path, img) {
  if (path === book.cover || /(^|\/)cover[^/]*$/i.test(path)) return 'cover';
  if (book.fixed) return 'fixed';
  if (isSeparator(img, path) || /(^|\/)(thumb|icon|logo)[^/]*$/i.test(path)) return 'ornament';
  return '';
}
export async function source(book, path) {
  return new Blob([await book.zip.file(path).async('arraybuffer')], {
    type: 'image/' + path.split('.').pop().toLowerCase().replace(/^jpg$/, 'jpeg'),
  });
}
function changedLink(href, ext) {
  const end = href.search(/[?#]/);
  const base = end < 0 ? href : href.slice(0, end);
  const suffix = end < 0 ? '' : href.slice(end);
  return base.replace(/(?:\.|%2e)[^./]+$/i, ext) + suffix;
}
function updateCSS(text, path, changes) {
  return text.replace(/url\(\s*(['"]?)([^'")]+)\1\s*\)/gi, (all, quote, url) => {
    const change = changes.get(resolve(path, url));
    return change ? 'url(' + quote + changedLink(url, change.ext) + quote + ')' : all;
  });
}
function rewrite(text, path, changes, stats, uid) {
  if (/\.css$/i.test(path)) return updateCSS(text, path, changes);
  const doc = xml(text);
  let dirty = false;
  if (uid && /\.ncx$/i.test(path)) {
    const meta = elements(doc, 'meta').find((m) => m.getAttribute('name') === 'dtb:uid');
    if (meta && meta.getAttribute('content') !== uid) {
      meta.setAttribute('content', uid);
      dirty = true;
      stats.ncx++;
    }
  }
  // Flatten only a lone raster image wrapper. Keep real vector art, links and captions.
  for (const svg of elements(doc, 'svg')) {
    if (
      svg === doc.documentElement ||
      svg.children.length !== 1 ||
      svg.firstElementChild.localName !== 'image' ||
      svg.parentNode.namespaceURI !== 'http://www.w3.org/1999/xhtml'
    )
      continue;
    const child = svg.firstElementChild;
    const href = child.getAttribute('href') || child.getAttribute('xlink:href');
    if (!changes.has(resolve(path, href)) || child.hasAttribute('id') || child.hasAttribute('transform'))
      continue;
    const img = doc.createElementNS(svg.parentNode.namespaceURI, 'img');
    img.setAttribute('src', href);
    img.setAttribute('alt', svg.getAttribute('aria-label') || '');
    for (const a of ['class', 'id', 'style'])
      if (svg.hasAttribute(a)) img.setAttribute(a, svg.getAttribute(a));
    if (!img.hasAttribute('style')) img.setAttribute('style', 'max-width:100%;height:auto');
    svg.replaceWith(img);
    stats.svg++;
    dirty = true;
  }
  for (const elem of Array.from(doc.getElementsByTagName('*'))) {
    for (const attr of Array.from(elem.attributes)) {
      if (attr.localName === 'srcset') {
        const updated = attr.value.replace(/(^|,\s*)([^\s,]+)/g, (all, gap, url) => {
          const change = changes.get(resolve(path, url));
          return change ? gap + changedLink(url, change.ext) : all;
        });
        if (updated !== attr.value) {
          attr.value = updated;
          dirty = true;
        }
        continue;
      }
      if (attr.localName === 'style') {
        const css = updateCSS(attr.value, path, changes);
        if (attr.value !== css) {
          attr.value = css;
          dirty = true;
        }
        continue;
      }
      if (!['src', 'href', 'poster', 'data', 'background'].includes(attr.localName)) continue;
      const change = changes.get(resolve(path, attr.value));
      if (!change) continue;
      const link = attr.value;
      attr.value = changedLink(link, change.ext);
      dirty ||= attr.value !== link;
      if (elem.localName !== 'img' || attr.localName !== 'src') continue;
      if (change.turn || change.extra.length) {
        elem.removeAttribute('width');
        elem.removeAttribute('height');
        elem.setAttribute(
          'style',
          (elem.getAttribute('style') || '') + ';display:block;max-width:100%;height:auto',
        );
        dirty = true;
      }
      if (change.extra.length) {
        if (elem.parentNode.localName === 'picture') throw Error('split');
        elem.removeAttribute('srcset');
        let previous = elem;
        for (const extension of change.extra) {
          const next = elem.cloneNode(false);
          next.removeAttribute('id');
          next.setAttribute('src', changedLink(link, extension));
          previous.after(next);
          previous = next;
        }
        change.placed = true;
      }
    }
    if (elem.localName === 'style') {
      const css = updateCSS(elem.textContent, path, changes);
      if (css !== elem.textContent) {
        elem.textContent = css;
        dirty = true;
      }
    }
  }
  return dirty ? serialized(doc) : text;
}

export async function optimize(file, settings, progress, signal) {
  const book = await openBook(file);
  const { entries, zip, path, opf, paths, images, cover } = book;
  const out = new JSZip();
  out.file('mimetype', 'application/epub+zip', { compression: 'STORE' });
  const changes = new Map(),
    names = new Set(Object.keys(zip.files).map((s) => s.toLowerCase()));
  let serial = 0;
  const stats = { converted: 0, skipped: 0, svg: 0, split: 0, ncx: 0, images: [] };
  const idsInBook = elements(opf, 'identifier');
  const uid = (
    idsInBook.find((e) => e.getAttribute('id') === opf.documentElement.getAttribute('unique-identifier')) ??
    idsInBook[0]
  )?.textContent.trim();
  const ids = new Set(elements(opf, 'item').map((e) => e.getAttribute('id')));
  function reserve(src, stem) {
    let ext;
    do {
      ext = '.' + stem + ++serial + '.jpg';
    } while (names.has(changedLink(src, ext).toLowerCase()));
    names.add(changedLink(src, ext).toLowerCase());
    return ext;
  }
  function check() {
    if (signal.aborted) throw Error('cancelled');
  }
  for (const src of images) {
    check();
    const item = paths.get(src);
    const href = item.getAttribute('href');
    let img, rendered;
    const info = { path: src };
    stats.images.push(info);
    try {
      const blob = await source(book, src);
      info.bytes = blob.size;
      img = await decode(blob);
      info.original = img.naturalWidth + '×' + img.naturalHeight;
      const locked = role(book, src, img);
      const override = settings.overrides?.get(src);
      info.mode = locked || override || settings.mode;
      rendered = await render(img, settings, !!locked, override, signal);
    } catch (e) {
      check();
      if (e.message === 'panels') throw e;
      info.skipped = true;
      stats.skipped++;
      continue;
    } finally {
      if (img) img.src = '';
    }
    const { parts, turn, dw, dh } = rendered;
    info.output = dw + '×' + dh;
    info.count = parts.length;
    info.newBytes = parts.reduce((sum, b) => sum + b.size, 0);
    const ext = /\.jpe?g$/i.test(src) ? src.slice(src.lastIndexOf('.')) : reserve(src, 'optimized');
    const change = { ext, turn, extra: [] };
    changes.set(src, change);
    item.setAttribute('href', changedLink(href, ext));
    item.setAttribute('media-type', 'image/jpeg');
    out.file(changedLink(src, ext), parts[0], { compression: 'STORE', createFolders: false });
    if (parts.length > 1) stats.split++;
    for (const part of parts.slice(1)) {
      const extension = reserve(src, 'part');
      change.extra.push(extension);
      out.file(changedLink(src, extension), part, { compression: 'STORE', createFolders: false });
      const next = item.cloneNode(false);
      let id;
      do {
        id = 'ricky-image-' + ++serial;
      } while (ids.has(id));
      ids.add(id);
      next.setAttribute('id', id);
      next.setAttribute('href', changedLink(href, extension));
      item.after(next);
    }
    stats.converted++;
    progress((65 * (stats.converted + stats.skipped)) / images.length);
  }
  if (cover && !elements(opf, 'meta').some((m) => m.getAttribute('name') === 'cover')) {
    const metadata = elements(opf, 'metadata')[0],
      id = paths.get(cover).getAttribute('id');
    if (metadata && id) {
      const meta = opf.createElementNS(metadata.namespaceURI, 'meta');
      meta.setAttribute('name', 'cover');
      meta.setAttribute('content', id);
      metadata.append(meta);
    }
  }
  const manifestByPath = new Map(
    elements(opf, 'item').map((i) => [resolve(path, i.getAttribute('href')), i]),
  );
  for (const [index, entry] of entries.entries()) {
    check();
    const name = entry.name;
    if (name === 'mimetype' || changes.has(name)) continue;
    if (name === path) continue;
    else if ((changes.size || /\.ncx$/i.test(name)) && !name.startsWith('META-INF/') && webDoc.test(name)) {
      const original = await read(zip, name);
      const updated = rewrite(original, name, changes, stats, uid);
      out.file(name, updated, { createFolders: false });
      if (updated !== original && /\.x?html?$/i.test(name) && !/<(?:[\w-]+:)?svg[\s>]/i.test(updated)) {
        const item = manifestByPath.get(name);
        if (item?.hasAttribute('properties')) {
          const props = item
            .getAttribute('properties')
            .split(/\s+/)
            .filter((p) => p !== 'svg')
            .join(' ');
          if (props) item.setAttribute('properties', props);
          else item.removeAttribute('properties');
        }
      }
    } else
      out.file(name, await entry.async('uint8array'), {
        createFolders: false,
        compression: /\.(mp3|m4a|mp4|woff2?|jpe?g|png)$/i.test(name) ? 'STORE' : 'DEFLATE',
      });
    progress(65 + (15 * (index + 1)) / entries.length);
  }
  out.file(path, serialized(opf), { createFolders: false });
  if ([...changes.values()].some((c) => c.extra.length && !c.placed)) throw Error('split');
  check();
  const blob = await out.generateAsync(
    {
      type: 'blob',
      mimeType: 'application/epub+zip',
      compression: 'DEFLATE',
      compressionOptions: { level: 6 },
    },
    (m) => progress(80 + m.percent / 5),
  );
  check();
  return { blob, stats, title: book.title, author: book.author };
}
