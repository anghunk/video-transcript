import type { SubtitleSegment } from '../types';

let counter = 0;

/** 生成稳定且唯一的一段字幕 ID。 */
export function createSegmentId(): string {
  counter += 1;
  const random = Math.random().toString(36).slice(2, 8);
  return `${Date.now().toString(36)}-${counter.toString(36)}-${random}`;
}

/** 在时间轴上找到与给定时间重叠的末段字幕。 */
export function findActiveSegment(
  segments: SubtitleSegment[],
  time: number,
): SubtitleSegment | null {
  for (let i = segments.length - 1; i >= 0; i -= 1) {
    const segment = segments[i];
    if (time >= segment.start && time < segment.end) return segment;
  }
  return null;
}

/** 把一段字幕夹在合法范围内，返回修正后的起止时间。 */
export function clampSegment(
  start: number,
  end: number,
  duration: number,
  minDuration = 0.08,
): { start: number; end: number } {
  const safeStart = Math.max(0, Math.min(start, Math.max(0, duration - minDuration)));
  const safeEnd = Math.min(duration, Math.max(end, safeStart + minDuration));
  return { start: safeStart, end: safeEnd };
}

/** 保证字幕列表按时序排列。 */
export function sortSegments(segments: SubtitleSegment[]): SubtitleSegment[] {
  return [...segments].sort((a, b) => a.start - b.start);
}

/** SRT 全文校验错误，使用错误代码与原文件行号展示本地化提示。 */
export class SrtParseError extends Error {
  /**
   * @param code 空文件或格式错误。
   * @param line 错误在原文件中的行号，从 1 开始。
   */
  constructor(public readonly code: 'empty' | 'invalid', public readonly line: number) {
    super(code === 'empty' ? 'SRT 文件没有字幕内容。' : `SRT 文件第 ${line} 行格式错误。`);
    this.name = 'SrtParseError';
  }
}

/**
 * 将 SRT 时间码转换为整数毫秒，拒绝溢出或超出合法范围的时分秒。
 * @param value 逗号或点分隔的时间码，支持 1 至 3 位小数秒。
 * @param line 时间码所在的原文件行号。
 * @returns 非负且为安全整数的毫秒数。
 * @throws {SrtParseError} 时间码非法时抛出。
 */
function parseSrtTimestamp(value: string, line: number): number {
  const match = value.match(/^(\d+):(\d{2}):(\d{2})[,.](\d{1,3})$/);
  if (!match) throw new SrtParseError('invalid', line);

  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  const seconds = Number(match[3]);
  const milliseconds = Number(match[4].padEnd(3, '0'));
  const totalMilliseconds = hours * 3_600_000 + minutes * 60_000 + seconds * 1000 + milliseconds;
  if (
    !Number.isSafeInteger(hours)
    || minutes >= 60
    || seconds >= 60
    || !Number.isSafeInteger(totalMilliseconds)
  ) {
    throw new SrtParseError('invalid', line);
  }
  return totalMilliseconds;
}

/**
 * 校验并解析 SRT 备份，支持 BOM、常见换行符及省略序号的字幕块。
 * @param content SRT 文件的文本内容。
 * @returns 按起始时间排序、使用全新 ID 的字幕；保留毫秒精度及多行文字。
 * @throws {SrtParseError} 空文件或任意字幕块格式非法时整份拒绝，不返回部分字幕。
 */
export function parseSrt(content: string): SubtitleSegment[] {
  const lines = content.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').split('\n');
  const segments: SubtitleSegment[] = [];
  let cursor = 0;

  while (cursor < lines.length) {
    if (!lines[cursor].trim()) {
      cursor += 1;
      continue;
    }
    if (/^\s*\d+\s*$/.test(lines[cursor])) cursor += 1;

    const timingLine = cursor + 1;
    const timing = lines[cursor]?.match(
      /^\s*(\d+:\d{2}:\d{2}[,.]\d{1,3})\s*-->\s*(\d+:\d{2}:\d{2}[,.]\d{1,3})\s*$/,
    );
    if (!timing) throw new SrtParseError('invalid', timingLine);

    const startMilliseconds = parseSrtTimestamp(timing[1], timingLine);
    const endMilliseconds = parseSrtTimestamp(timing[2], timingLine);
    if (endMilliseconds <= startMilliseconds) throw new SrtParseError('invalid', timingLine);

    cursor += 1;
    const textStart = cursor;
    while (cursor < lines.length && lines[cursor].trim()) {
      cursor += 1;
    }
    if (textStart === cursor) throw new SrtParseError('invalid', textStart + 1);

    segments.push({
      id: createSegmentId(),
      start: startMilliseconds / 1000,
      end: endMilliseconds / 1000,
      text: lines.slice(textStart, cursor).join('\n'),
    });
  }

  if (segments.length === 0) throw new SrtParseError('empty', 1);
  return sortSegments(segments);
}

/**
 * 将秒数转成 SRT 时间码；先取整到毫秒，避免四舍五入产生非法的 1000 毫秒。
 * @param seconds 非负且有限的秒数。
 * @returns HH:MM:SS,mmm 格式的时间码。
 */
function formatSrtTimestamp(seconds: number): string {
  const totalMilliseconds = Math.round(seconds * 1000);
  const hours = Math.floor(totalMilliseconds / 3_600_000);
  const minutes = Math.floor(totalMilliseconds / 60_000) % 60;
  const wholeSeconds = Math.floor(totalMilliseconds / 1000) % 60;
  const milliseconds = totalMilliseconds % 1000;
  return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}:${String(wholeSeconds).padStart(2, '0')},${String(milliseconds).padStart(3, '0')}`;
}

/**
 * 将字幕转换为可用于备份和播放器加载的 SRT 内容，不修改原字幕数组。
 * @param segments 字幕列表；空白文本、无效时间或取整到毫秒后无时长的片段会被忽略。
 * @returns 按开始时间排序的 SRT 文本；没有有效字幕时返回空字符串。
 */
export function serializeSrt(segments: SubtitleSegment[]): string {
  const cues = sortSegments(segments)
    .filter((segment) => (
      Number.isFinite(segment.start)
      && Number.isFinite(segment.end)
      && segment.start >= 0
      && Math.round(segment.end * 1000) > Math.round(segment.start * 1000)
    ))
    .map((segment) => ({
      ...segment,
      text: segment.text
        .replace(/\r\n?/g, '\n')
        .split('\n')
        .filter((line) => line.trim().length > 0)
        .join('\r\n')
        .trim(),
    }))
    .filter((segment) => segment.text.length > 0)
    .map((segment, index) => (
      `${index + 1}\r\n${formatSrtTimestamp(segment.start)} --> ${formatSrtTimestamp(segment.end)}\r\n${segment.text}`
    ));
  return cues.length > 0 ? `${cues.join('\r\n\r\n')}\r\n` : '';
}

/**
 * 将字幕备份为本机 UTF-8 SRT 文件，下载链接在浏览器接手后释放。
 * @param segments 要备份的字幕；没有有效内容时不创建文件。
 * @param projectName 用于文件名的项目名称，自动移除非法文件名字符。
 * @returns 已触发下载时返回 true，没有有效字幕时返回 false。
 */
export function downloadSubtitlesBackup(
  segments: SubtitleSegment[],
  projectName: string,
): boolean {
  const content = serializeSrt(segments);
  if (!content) return false;
  const name = projectName
    .replace(/\.srt$/i, '')
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_')
    .replace(/[. ]+$/g, '')
    .trim() || 'subtitles';
  const blob = new Blob(['\uFEFF', content], { type: 'application/x-subrip;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `${name}.srt`;
  link.hidden = true;
  try {
    document.body.appendChild(link);
    link.click();
  } finally {
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
  }
  return true;
}
