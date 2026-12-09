import zlib from 'node:zlib';

/**
 * 极简 .docx 文本提取（零依赖）。
 *
 * docx 本质是 zip，正文在 word/document.xml。这里只做两件事：
 *   1. 从 zip 中央目录里定位并解压 word/document.xml（store / deflate 两种压缩方式）
 *   2. 把 WordprocessingML 转成带换行的纯文本
 *
 * 不处理图片、批注、页眉页脚、脚注；旧版 .doc（OLE 复合文档）不支持。
 */

const EOCD_SIG = 0x06054b50;
const CEN_SIG = 0x02014b50;
const LOC_SIG = 0x04034b50;

function findEndOfCentralDirectory(buf) {
  const min = Math.max(0, buf.length - 65557);
  for (let i = buf.length - 22; i >= min; i--) {
    if (buf.readUInt32LE(i) === EOCD_SIG) return i;
  }
  return -1;
}

function readCentralDirectory(buf) {
  const eocd = findEndOfCentralDirectory(buf);
  if (eocd < 0) throw new Error('不是有效的 zip/docx 文件（未找到中央目录）');

  const total = buf.readUInt16LE(eocd + 10);
  const cdOffset = buf.readUInt32LE(eocd + 16);
  if (cdOffset === 0xffffffff) throw new Error('暂不支持 Zip64 格式的 docx');

  const entries = [];
  let pos = cdOffset;
  for (let i = 0; i < total; i++) {
    if (buf.readUInt32LE(pos) !== CEN_SIG) break;
    const method = buf.readUInt16LE(pos + 10);
    const compSize = buf.readUInt32LE(pos + 20);
    const nameLen = buf.readUInt16LE(pos + 28);
    const extraLen = buf.readUInt16LE(pos + 30);
    const commentLen = buf.readUInt16LE(pos + 32);
    const localOffset = buf.readUInt32LE(pos + 42);
    const name = buf.subarray(pos + 46, pos + 46 + nameLen).toString('utf8');
    entries.push({ name, method, compSize, localOffset });
    pos += 46 + nameLen + extraLen + commentLen;
  }
  return entries;
}

function extractZipEntry(buf, entry) {
  const off = entry.localOffset;
  if (buf.readUInt32LE(off) !== LOC_SIG) throw new Error('docx 局部文件头损坏');
  const nameLen = buf.readUInt16LE(off + 26);
  const extraLen = buf.readUInt16LE(off + 28);
  const dataStart = off + 30 + nameLen + extraLen;
  const raw = buf.subarray(dataStart, dataStart + entry.compSize);
  if (entry.method === 0) return raw;
  if (entry.method === 8) return zlib.inflateRawSync(raw);
  throw new Error(`docx 使用了不支持的压缩方式: ${entry.method}`);
}

function decodeXmlEntities(text) {
  return text
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec) => String.fromCodePoint(Number(dec)))
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&');
}

function wordXmlToText(xml) {
  return decodeXmlEntities(
    xml
      .replace(/<w:tab\b[^>]*\/>/g, '\t')
      .replace(/<w:br\b[^>]*\/>/g, '\n')
      .replace(/<w:cr\b[^>]*\/>/g, '\n')
      .replace(/<\/w:p>/g, '\n')
      .replace(/<\/w:tr>/g, '\n')
      .replace(/<\/w:tc>/g, '\t')
      .replace(/<[^>]+>/g, '')
  )
    .replace(/\r\n/g, '\n')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export function isDocxBuffer(buf) {
  return Buffer.isBuffer(buf) && buf.length > 4 && buf.readUInt32LE(0) === 0x04034b50;
}

export function extractDocxText(buf) {
  if (!isDocxBuffer(buf)) throw new Error('不是有效的 .docx 文件');
  const entries = readCentralDirectory(buf);
  const target = entries.find((e) => e.name === 'word/document.xml');
  if (!target) throw new Error('docx 里没有 word/document.xml，可能不是 Word 文档');
  const xml = extractZipEntry(buf, target).toString('utf8');
  const text = wordXmlToText(xml);
  if (!text.trim()) throw new Error('docx 正文为空，无法提取提示词内容');
  return text;
}

/** 把 docx 正文包装成可被 SkillManager 解析的 Markdown（带 frontmatter） */
export function docxToSkillMarkdown(rawName, text) {
  const stem = String(rawName || 'word_skill')
    .replace(/\.docx$/i, '')
    .replace(/[\r\n]/g, ' ')
    .trim();
  const safeStem = stem || 'word_skill';
  const body = String(text || '').trim();
  return [
    '---',
    `name: ${safeStem}`,
    'description: 从 Word 文档导入的提示词模板',
    'targets: t2v, i2v, t2i, edit',
    '---',
    `# ${safeStem}`,
    '',
    body,
    '',
  ].join('\n');
}
