import { role, source } from './epub.js';
import { decode } from './images.js';

const $ = (id) => document.getElementById(id);
const perPage = 12;
let generation = 0;
export function installGallery(t, getSettings, changed, jump) {
  const dialog = $('gallery'),
    grid = $('galleryGrid');
  let book, item, first;
  const labels = {
    cover: t('封面', 'Cover'),
    fixed: t('固定版式', 'Fixed layout'),
    ornament: t('分隔图或小图', 'Ornament or icon'),
  };
  $('bulkMode').add(new Option(t('跟随全局设置', 'Use main settings'), ''));
  for (const option of $('mode').options) {
    const copy = option.cloneNode(true);
    if (copy.value === 'rotate') copy.textContent = t('旋转 90°', 'Rotate 90°');
    $('bulkMode').add(copy);
  }
  function modes(select) {
    for (const opt of select.options)
      opt.disabled = !Number.isFinite(getSettings().width) && ['vertical', 'horizontal'].includes(opt.value);
  }
  async function draw() {
    const request = ++generation;
    const { images } = book;
    dialog.classList.toggle('few', images.length <= 2);
    $('galleryPage').parentElement.hidden = images.length <= perPage;
    $('backPage').disabled = first === 0;
    $('nextPage').disabled = first + perPage >= images.length;
    $('galleryPage').textContent = 1 + first / perPage + ' / ' + Math.ceil(images.length / perPage);
    grid.replaceChildren();
    grid.scrollTop = 0;
    for (let i = first; i < Math.min(images.length, first + perPage); i++) {
      const path = images[i];
      const tile = document.createElement('div');
      const thumb = document.createElement('button');
      thumb.title = path.split('/').pop();
      thumb.setAttribute('aria-label', t('预览第 ' + (i + 1) + ' 张', 'Preview image ' + (i + 1)));
      thumb.onclick = () => {
        dialog.close();
        jump(i);
      };
      const desc = document.createElement('small');
      desc.textContent = '#' + (i + 1);
      tile.append(thumb, desc);
      grid.append(tile);
      try {
        const img = await decode(await source(book, path));
        if (request !== generation) return;
        const w = img.naturalWidth,
          h = img.naturalHeight;
        const lock = role(book, path, img);
        const canvas = document.createElement('canvas');
        const scale = Math.min(1, 300 / w, 220 / h);
        canvas.width = Math.max(1, Math.round(w * scale));
        canvas.height = Math.max(1, Math.round(h * scale));
        canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
        img.src = '';
        thumb.append(canvas);
        desc.textContent += ' · ' + w + ' × ' + h;
        if (lock) {
          const label = document.createElement('span');
          label.textContent = labels[lock];
          tile.append(label);
        } else {
          const mode = $('bulkMode').cloneNode(true);
          mode.removeAttribute('id');
          mode.setAttribute(
            'aria-label',
            t('第 ' + (i + 1) + ' 张的处理方式', 'Image ' + (i + 1) + ' layout'),
          );
          mode.value = item.overrides.get(path) ?? '';
          mode.onchange = () => {
            if (mode.value) item.overrides.set(path, mode.value);
            else item.overrides.delete(path);
            changed();
          };
          tile.append(mode);
        }
      } catch {
        if (request !== generation) return;
        desc.textContent += t(' · 保留原图', ' · Original kept');
      }
    }
  }
  $('applyBook').onclick = () => {
    const value = $('bulkMode').value;
    item.overrides.clear();
    if (value) for (const path of book.images) item.overrides.set(path, value);
    changed();
    draw();
  };
  $('backPage').onclick = () => {
    first -= perPage;
    draw();
  };
  $('nextPage').onclick = () => {
    first += perPage;
    draw();
  };
  $('done').onclick = () => dialog.close();
  dialog.onclose = () => {
    ++generation;
    grid.replaceChildren();
    book = item = null;
  };
  return (current, opened, index) => {
    item = current;
    book = opened;
    $('bulkMode').value = '';
    modes($('bulkMode'));
    $('bookName').textContent = item.file.name;
    first = Math.floor(index / perPage) * perPage;
    dialog.showModal();
    draw();
  };
}
