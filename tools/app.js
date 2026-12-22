import { installGallery } from './gallery.js';
import { openBook, source, optimize, role } from './epub.js';
import { decode, render } from './images.js';
import { sampleBook } from './sample.js';

const $ = (id) => document.getElementById(id);
const en = document.documentElement.lang === 'en';
const t = (zh, eng) => (en ? eng : zh);
const sample = new Image();
sample.src = $('before').src;
const queue = [];
let active,
  page = 0,
  controller,
  previewVersion = 0,
  timer,
  downloadURL;
let previewURLs = [];
let previewBook;
const size = (n) => (n < 1048576 ? Math.ceil(n / 1024) + ' KB' : (n / 1048576).toFixed(2) + ' MB');
function message(error) {
  return (
    {
      size: t('文件过大，请查看下方大小限制。', 'This book exceeds the size limits below.'),
      invalid: t('书籍目录不完整，请检查原书。', 'Missing EPUB structure. Check your original.'),
      xml: t('书内标记无法解析，请修复原书后重试。', 'Invalid book markup. Repair the source and retry.'),
      locked: t('请改用未加密、未签名的 EPUB。', 'Choose an unsigned, unencrypted EPUB.'),
      split: t(
        '有横图无法安全分割，请改用完整显示。',
        'Some images cannot be split safely. Choose Fit to screen.',
      ),
      multiple: t('暂不支持内含多个版本的书。', 'Multiple renditions are not supported.'),
      panels: t(
        '单图切片超过 32 张，请改用完整显示。',
        'More than 32 panels for one image. Choose Fit to screen.',
      ),
      type: t('请选择 .epub 格式的书。', 'Select an .epub file.'),
    }[error.message] ||
    t('无法读取，请检查文件是否损坏或受保护。', 'Cannot read this EPUB. Check for damage or protection.')
  );
}
function notice(text = '') {
  $('notice').textContent = text;
  $('notice').hidden = !text;
}
function options() {
  const [width, height] = {
    plus: [684, 1216],
    pico: [684, 1216],
    a4: [552, 768],
    original: [Infinity, Infinity],
  }[$('device').value];
  return {
    width,
    height,
    quality: Number($('quality').value),
    gray: $('gray').checked,
    mode: $('mode').value,
    direction: $('direction').value,
    overlap: Number($('overlap').value),
    crop: $('crop').checked,
    rename: $('rename').checked,
  };
}
function clearPreview() {
  for (const url of previewURLs) URL.revokeObjectURL(url);
  previewURLs = [];
  $('after').replaceChildren();
}
function url(blob) {
  const u = URL.createObjectURL(blob);
  previewURLs.push(u);
  return u;
}
function showEmpty(text) {
  $('book').hidden = true;
  $('empty').hidden = false;
  $('empty').textContent = text;
}
function preview(delay = 0) {
  const version = ++previewVersion;
  $('edit').hidden = true;
  clearTimeout(timer);
  timer = setTimeout(async () => {
    const item = active;
    $('prev').hidden = $('next').hidden = true;
    $('caption').textContent = '';
    try {
      let blob,
        img = sample,
        protectImage = true,
        override;
      if (item) {
        // Retain only the selected book while paging, never the entire batch.
        previewBook ??= openBook(item.file, true);
        const book = await previewBook;
        if (version !== previewVersion) return;
        const n = book.images.length;
        if (!n) {
          clearPreview();
          showEmpty(t('没有可预览的位图插图', 'No supported raster images to preview'));
          return;
        }
        page = (page + n) % n;
        const path = book.images[page];
        $('prev').hidden = $('next').hidden = n < 2;
        $('caption').textContent =
          (book.cover === path ? t('封面', 'Cover') : t('插图', 'Image')) + ' · ' + (page + 1) + ' / ' + n;
        $('edit').hidden = false;
        $('edit').querySelector('span').textContent = t('逐图设置 · ' + n + ' 张', 'Edit images · ' + n);
        override = item.overrides.get(path);
        blob = await source(book, path);
        img = await decode(blob);
        protectImage = !!role(book, path, img);
      } else {
        await sample.decode();
        $('caption').textContent = t('示例封面 · 拖动滑块对比', 'Sample cover · Drag to compare');
      }
      if (version !== previewVersion) return;
      const { parts } = await render(img, options(), protectImage, override);
      if (version !== previewVersion) return;
      clearPreview();
      if (parts.length > 1)
        $('caption').textContent += t(' · 分为 ' + parts.length + ' 张', ' · ' + parts.length + ' panels');
      $('before').src = blob ? url(blob) : sample.src;
      $('book').classList.toggle('sample', !item);
      for (const part of parts) {
        const image = new Image();
        image.alt = t('处理后的插图', 'Optimized illustration');
        image.src = url(part);
        $('after').append(image);
      }
      $('book').hidden = false;
      $('empty').hidden = true;
    } catch (error) {
      if (version !== previewVersion) return;
      clearPreview();
      if (error.message === 'panels') return showEmpty(message(error));
      showEmpty(
        $('caption').textContent
          ? t('无法预览这张图片，将保留原图。', 'Preview unavailable. Original image will be kept.')
          : message(error),
      );
    }
  }, delay);
}
function invalidate() {
  if (downloadURL) URL.revokeObjectURL(downloadURL);
  downloadURL = null;
  if (!$('log').hidden) URL.revokeObjectURL($('log').href);
  $('log').hidden = true;
  $('log').removeAttribute('href');
  $('download').hidden = true;
  $('download').removeAttribute('href');
  $('feedback').textContent = '';
  for (const row of queue) {
    delete row.error;
    delete row.result;
    delete row.busy;
  }
  notice();
}
function select(item) {
  if (active !== item) previewBook = null;
  active = item;
  page = 0;
  setComparison(52);
  rows();
  preview();
}
function button(label, action, cls) {
  const el = document.createElement('button');
  el.className = cls;
  el.textContent = label;
  el.onclick = action;
  return el;
}
function rows() {
  const busy = !!controller;
  $('drop').hidden = !!queue.length;
  $('queue').hidden = $('run').hidden = !queue.length;
  $('count').textContent = t(
    queue.length + ' 本书',
    queue.length + (queue.length === 1 ? ' book' : ' books'),
  );
  $('edit').disabled = $('more').disabled = $('clear').disabled = $('options').disabled = busy;
  $('start').hidden = busy || !!downloadURL;
  $('cancel').hidden = $('run').querySelector('progress').hidden = !busy;
  $('rows').replaceChildren();
  for (const item of queue) {
    const row = document.createElement('div');
    row.className = 'row' + (item === active ? ' current' : '') + (item.error ? ' error' : '');
    const choose = button('', () => select(item), 'choose');
    choose.disabled = busy;
    choose.setAttribute('aria-pressed', String(item === active));
    const title = document.createElement('b'),
      detail = document.createElement('span');
    title.textContent = title.title = item.file.name;
    detail.textContent = item.error || (item.busy ? t('优化中…', 'Optimizing…') : size(item.file.size));
    if (item.result) {
      const { blob, stats } = item.result;
      detail.textContent +=
        ' → ' +
        size(blob.size) +
        ' · ' +
        t('已处理 ' + stats.converted + ' 张', stats.converted + ' optimized');
      if (stats.skipped)
        detail.textContent += t(
          '，保留原图 ' + stats.skipped + ' 张',
          ', ' + stats.skipped + ' kept unchanged',
        );
      if (stats.svg)
        detail.textContent += t('，修复 ' + stats.svg + ' 处 SVG', ', ' + stats.svg + ' SVG fixed');
      if (stats.split)
        detail.textContent += t('，分割 ' + stats.split + ' 张', ', ' + stats.split + ' split');
    }
    choose.append(title, detail);
    const remove = button(
      '×',
      () => {
        queue.splice(queue.indexOf(item), 1);
        invalidate();
        select(active === item ? queue[0] : active);
      },
      'remove',
    );
    remove.disabled = busy;
    remove.setAttribute('aria-label', t('移除 ', 'Remove ') + item.file.name);
    row.append(choose, remove);
    $('rows').append(row);
  }
}
function add(files) {
  if (controller || !files.length) return;
  let sum = queue.reduce((n, i) => n + i.file.size, 0);
  let warning = '',
    first;
  for (const file of files) {
    if (!/\.epub$/i.test(file.name)) {
      warning = t('已忽略非 EPUB 文件。', 'Non-EPUB files were ignored.');
      continue;
    }
    if (file.size > 120 * 1024 ** 2) {
      warning = message(Error('size'));
      continue;
    }
    if (sum + file.size > 200 * 1024 ** 2 || queue.length >= 20) {
      warning = t(
        '每批最多 20 本、共 200 MB，请将剩余文件分批处理。',
        'Up to 20 books and 200 MB per batch. Add the remaining files later.',
      );
      continue;
    }
    const item = { file, overrides: new Map() };
    first ??= item;
    queue.push(item);
    sum += file.size;
  }
  if (first) {
    invalidate();
    select(first);
  }
  notice(warning);
}
function outputName(item, rename, used) {
  const { title, author } = item.result;
  const name =
    rename && title ? [title, author].filter(Boolean).join(' - ') : item.file.name.replace(/\.epub$/i, '');
  const base =
    Array.from(name.replace(/[\\/:*?"<>|\x00-\x1f]/g, '_').replace(/^\.+/, ''))
      .slice(0, 55)
      .join('') || 'book';
  const stem = base + t(' - 优化版', ' - optimized');
  let result = stem + '.epub',
    n = 1;
  while (used.has(result.toLowerCase())) result = stem + ' (' + ++n + ').epub';
  used.add(result.toLowerCase());
  return result;
}
async function start() {
  invalidate();
  controller = new AbortController();
  const { signal } = controller;
  previewBook = null;
  const settings = options();
  const progress = $('run').querySelector('progress');
  progress.value = 0;
  const used = new Set();
  const good = [];
  try {
    for (const [i, item] of queue.entries()) {
      if (signal.aborted) break;
      $('feedback').textContent = t('正在优化 ', 'Optimizing ') + (i + 1) + ' / ' + queue.length;
      item.busy = true;
      rows();
      try {
        item.result = await optimize(
          item.file,
          { ...settings, overrides: item.overrides },
          (p) => (progress.value = (i * 100 + p) / queue.length),
          signal,
        );
        item.name = outputName(item, settings.rename, used);
        good.push(item);
      } catch (e) {
        if (!signal.aborted) item.error = message(e);
      } finally {
        item.busy = false;
      }
    }
    if (signal.aborted) return;
    makeLog(settings);
    if (!good.length) return;
    let result = good[0].result.blob;
    let name = good[0].name;
    if (good.length > 1) {
      $('feedback').textContent = t('正在打包…', 'Creating ZIP…');
      const zip = new JSZip();
      for (const item of good) zip.file(item.name, item.result.blob);
      result = await zip.generateAsync({ type: 'blob' });
      name = 'RickyOS-EPUB.zip';
    }
    if (signal.aborted) return;
    const download = $('download');
    download.href = downloadURL = URL.createObjectURL(result);
    download.download = name;
    download.textContent =
      t('下载 ', 'Download ') + (good.length > 1 ? 'ZIP' : 'EPUB') + ' · ' + size(result.size);
    download.hidden = false;
    $('feedback').textContent = t('已完成 ', 'Completed ') + good.length + ' / ' + queue.length;
  } catch {
    notice(t('打包失败，请减少文件数量后重试。', 'Could not create ZIP. Try a smaller batch.'));
  } finally {
    controller = null;
    if (signal.aborted) invalidate();
    if (!downloadURL) $('feedback').textContent = '';
    rows();
  }
}
$('start').onclick = start;
$('cancel').onclick = () => {
  controller.abort();
  $('feedback').textContent = t('正在取消…', 'Cancelling…');
};
$('clear').onclick = () => {
  queue.length = 0;
  invalidate();
  select();
};
$('files').onchange = (e) => {
  add(e.target.files);
  e.target.value = '';
};
$('more').onclick = () => $('files').click();
$('drop').onclick = (e) => {
  if (!e.target.closest('#sample,#files')) $('files').click();
};
$('sample').onclick = async () => {
  $('sample').disabled = true;
  try {
    await sample.decode();
    add([await sampleBook(sample, en)]);
  } catch {
    notice(t('样书加载失败，请刷新页面。', 'Sample unavailable. Reload this page.'));
  } finally {
    $('sample').disabled = false;
  }
};
$('prev').onclick = () => {
  page--;
  preview();
};
$('next').onclick = () => {
  page++;
  preview();
};
$('original').onclick = () => setComparison(100);
$('processed').onclick = () => setComparison(0);
function setComparison(value) {
  $('compare').value = value;
  $('book').style.setProperty('--cut', value + '%');
}
$('compare').oninput = (e) => setComparison(e.target.value);
const showGallery = installGallery(
  t,
  options,
  () => {
    invalidate();
    rows();
    preview(120);
  },
  (i) => {
    page = i;
    setComparison(52);
    preview();
  },
);
$('edit').onclick = async () => {
  const item = active;
  if (!item || controller) return;
  try {
    previewBook ??= openBook(item.file, true);
    const book = await previewBook;
    if (active === item && !controller && book.images.length) showGallery(item, book, page);
  } catch (e) {
    notice(message(e));
  }
};
$('options').oninput = (e) => {
  updateModes();
  save();
  if (['remember', 'autoLog'].includes(e.target.id)) return;
  $('percent').textContent = $('quality').value + '%';
  invalidate();
  rows();
  preview(120);
};
document.addEventListener('dragover', (e) => {
  e.preventDefault();
  if (!controller) $('workspace').classList.add('drag');
});
document.addEventListener('dragleave', (e) => {
  if (!e.relatedTarget) $('workspace').classList.remove('drag');
});
document.addEventListener('drop', (e) => {
  e.preventDefault();
  $('workspace').classList.remove('drag');
  if (!$('gallery').open) add(e.dataTransfer.files);
});
const prefKey = 'rickyos.epub.options.v1';
const fields = ['quality', 'gray', 'crop', 'mode', 'overlap', 'device', 'direction', 'rename', 'autoLog'];
function save() {
  try {
    if (!$('remember').checked) return localStorage.removeItem(prefKey);
    const prefs = {};
    for (const key of fields) prefs[key] = $(key).type === 'checkbox' ? $(key).checked : $(key).value;
    localStorage.setItem(prefKey, JSON.stringify(prefs));
  } catch {
    $('remember').checked = false;
    notice(t('浏览器未允许保存设置。', 'This browser blocked preference storage.'));
  }
}
function restore() {
  try {
    const prefs = JSON.parse(localStorage.getItem(prefKey));
    if (!prefs || typeof prefs !== 'object') return;
    for (const key of fields) {
      const control = $(key);
      if (control.type === 'checkbox') control.checked = prefs[key] === true;
      else if (control.type === 'range' || Array.from(control.options).some((o) => o.value === prefs[key]))
        control.value = prefs[key];
    }
    $('remember').checked = true;
  } catch {
    /* Private browsing can disable persistence. */
  }
}
function updateModes() {
  const original = $('device').value === 'original';
  for (const opt of $('mode').options) {
    if (['horizontal', 'vertical'].includes(opt.value)) opt.disabled = original;
  }
  if ($('mode').selectedOptions[0]?.disabled) $('mode').value = 'fit';
  $('overlap').disabled = original;
  $('percent').textContent = $('quality').value + '%';
}
function makeLog(settings) {
  const labels = new Map(Array.from($('mode').options, (o) => [o.value, o.textContent]));
  labels.set('ornament', t('分隔图或小图', 'Ornament or icon'));
  labels.set('cover', t('封面', 'Cover'));
  labels.set('fixed', t('固定版式', 'Fixed layout'));
  const lines = [
    'RickyOS EPUB',
    new Date().toISOString(),
    $('device').selectedOptions[0].textContent,
    'JPEG ' +
      settings.quality +
      '% · ' +
      $('direction').selectedOptions[0].textContent +
      ' · ' +
      t('最小重叠 ', 'Min. overlap ') +
      settings.overlap +
      '%',
    (settings.gray ? t('灰度', 'Grayscale') : t('彩色', 'Color')) +
      ' · ' +
      (settings.crop ? t('自动裁边', 'Trim margins') : t('保留边距', 'Keep margins')),
  ];
  for (const item of queue) {
    lines.push('', item.file.name);
    if (item.error) {
      lines.push(item.error);
      continue;
    }
    const { blob, stats } = item.result;
    lines.push(
      item.name,
      size(item.file.size) + ' → ' + size(blob.size),
      t('处理 / 保留 / 分割 / SVG 修复 / 目录标识修复', 'Optimized / Kept / Split / SVG fixes / NCX fixes'),
      [stats.converted, stats.skipped, stats.split, stats.svg, stats.ncx].join(' / '),
    );
    for (const row of stats.images) {
      lines.push(
        row.path +
          ' · ' +
          (row.skipped
            ? t('解码或转换失败，保留原图', 'Conversion failed, original kept')
            : [
                labels.get(row.mode),
                row.original + ' → ' + row.count + ' × (' + row.output + ')',
                row.bytes + ' → ' + row.newBytes + ' B',
              ].join(' · ')),
      );
    }
  }
  $('log').href = URL.createObjectURL(
    new Blob(['\uFEFF' + lines.join('\n')], { type: 'text/plain;charset=utf-8' }),
  );
  $('log').hidden = false;
  if ($('autoLog').checked) $('log').click();
}
restore();
updateModes();
preview();
