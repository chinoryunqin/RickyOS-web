// A small real book for testing the same flow without sharing a personal file.
export async function sampleBook(cover, en) {
  const zip = new JSZip();
  const title = en ? 'Tides' : '潮汐';
  zip.file('mimetype', 'application/epub+zip', { compression: 'STORE' });
  zip.file(
    'META-INF/container.xml',
    '<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>',
  );
  zip.file(
    'OEBPS/content.opf',
    '<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="uid"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:identifier id="uid">urn:rickyos:tides</dc:identifier><dc:title>' +
      title +
      '</dc:title><dc:creator>Ricky AI Studio</dc:creator><dc:language>' +
      (en ? 'en' : 'zh-CN') +
      '</dc:language><meta property="dcterms:modified">2026-01-01T00:00:00Z</meta></metadata><manifest><item id="a" href="cover.jpg" media-type="image/jpeg" properties="cover-image"/><item id="b" href="coast.png" media-type="image/png"/><item id="c" href="cover.xhtml" media-type="application/xhtml+xml" properties="svg"/><item id="d" href="chapter.xhtml" media-type="application/xhtml+xml"/><item id="e" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/></manifest><spine><itemref idref="c"/><itemref idref="d"/></spine></package>',
  );
  const page = (body) =>
    '<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops"><head><title>' +
    title +
    '</title></head><body>' +
    body +
    '</body></html>';
  zip.file(
    'OEBPS/cover.xhtml',
    page(
      '<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="0 0 1200 1600"><image width="1200" height="1600" xlink:href="cover.jpg"/></svg>',
    ),
  );
  const chapter = en ? 'First light' : '灯塔亮起时';
  zip.file(
    'OEBPS/nav.xhtml',
    page('<nav epub:type="toc"><ol><li><a href="chapter.xhtml">' + chapter + '</a></li></ol></nav>'),
  );
  zip.file(
    'OEBPS/chapter.xhtml',
    page(
      '<h1>' +
        chapter +
        '</h1><p>' +
        (en
          ? 'At dusk, the beam brushed the sail. For a moment the little boat looked like a folded letter, on its way home.'
          : '傍晚，灯塔的光扫过白帆。远看那条小船，像一封折好的信，正被潮水送回岸边。') +
        '</p><img alt="' +
        title +
        '" src="coast.png" style="width:100%"/>',
    ),
  );
  const c = document.createElement('canvas');
  c.width = 1200;
  c.height = 1600;
  const ctx = c.getContext('2d');
  ctx.drawImage(cover, 0, 0);
  zip.file('OEBPS/cover.jpg', await new Promise((r) => c.toBlob(r, 'image/jpeg', 0.98)));
  c.width = 1440;
  c.height = 1000;
  ctx.fillStyle = 'white';
  ctx.fillRect(0, 0, c.width, c.height);
  ctx.drawImage(cover, 0, 555, 1200, 800, 120, 100, 1200, 800);
  zip.file('OEBPS/coast.png', await new Promise((r) => c.toBlob(r)));
  return new File([await zip.generateAsync({ type: 'blob' })], title + '.epub', {
    type: 'application/epub+zip',
  });
}
