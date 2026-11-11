import { useEffect, useRef, useState, type ChangeEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { FileUp, LoaderCircle } from 'lucide-react';
import type { SubtitleSegment } from '../types';
import { parseSrt, SrtParseError } from '../lib/subtitles';

interface SubtitleImportPanelProps {
  disabled: boolean;
  existingCount: number;
  onApply: (segments: SubtitleSegment[], mode: 'replace' | 'append') => void;
}

interface PendingImport {
  fileName: string;
  segments: SubtitleSegment[];
}

/** 读取并预览 SRT 字幕，由用户选择应用方式后才交给工作台。 */
export function SubtitleImportPanel({
  disabled,
  existingCount,
  onApply,
}: SubtitleImportPanelProps) {
  const { t } = useTranslation();
  const [reading, setReading] = useState(false);
  const [pending, setPending] = useState<PendingImport | null>(null);
  const [error, setError] = useState('');
  const inputRef = useRef<HTMLInputElement | null>(null);
  const readGenerationRef = useRef(0);

  useEffect(() => {
    if (disabled) setReading(false);
    return () => {
      // 离开面板或进入导出状态后，忽略此前尚未结束的文件读取。
      readGenerationRef.current += 1;
    };
  }, [disabled]);

  /** 打开文件选择器，先清空输入以允许再次选择同一个文件。 */
  function chooseFile(): void {
    if (disabled || reading || !inputRef.current) return;
    inputRef.current.value = '';
    inputRef.current.click();
  }

  /**
   * 读取所选 SRT 并生成待确认预览，格式不合法时保留工作台已有字幕。
   * @param event 文件输入框的变更事件，未选择文件时不改变当前预览。
   */
  async function readFile(event: ChangeEvent<HTMLInputElement>): Promise<void> {
    const file = event.currentTarget.files?.[0];
    event.currentTarget.value = '';
    if (!file || disabled) return;

    const generation = ++readGenerationRef.current;
    setPending(null);
    setError('');
    if (!/\.srt$/i.test(file.name)) {
      setError(t('subtitleImport.unsupported'));
      return;
    }

    setReading(true);
    try {
      const content = await file.text();
      if (generation !== readGenerationRef.current) return;
      const imported = parseSrt(content);
      setPending({ fileName: file.name, segments: imported });
    } catch (caughtError) {
      if (generation !== readGenerationRef.current) return;
      if (caughtError instanceof SrtParseError) {
        setError(caughtError.code === 'empty'
          ? t('subtitleImport.empty')
          : t('subtitleImport.invalid', { line: caughtError.line }));
      } else {
        setError(t('subtitleImport.readFailed'));
      }
    } finally {
      if (generation === readGenerationRef.current) setReading(false);
    }
  }

  /**
   * 将已校验的字幕交给工作台，追加时保留文件中的原始时间码。
   * @param mode replace 替换现有字幕，append 合并到现有字幕。
   */
  function applyImport(mode: 'replace' | 'append'): void {
    if (disabled || reading || !pending) return;
    onApply(pending.segments, mode);
    setPending(null);
    setError('');
  }

  /** 取消待确认的导入，不更改工作台字幕。 */
  function cancelImport(): void {
    readGenerationRef.current += 1;
    setReading(false);
    setPending(null);
    setError('');
  }

  return (
    <section className="subtitle-import">
      <p className="subtitle-import-description">{t('subtitleImport.description')}</p>
      <button
        type="button"
        className="secondary-button"
        onClick={chooseFile}
        disabled={disabled || reading}
      >
        {reading ? <LoaderCircle className="spin" size={17} /> : <FileUp size={17} />}
        {reading ? t('subtitleImport.reading') : t('subtitleImport.button')}
      </button>
      <input
        ref={inputRef}
        type="file"
        accept=".srt"
        aria-label={t('subtitleImport.button')}
        hidden
        disabled={disabled || reading}
        onChange={(event) => void readFile(event)}
      />

      {pending && (
        <div className="subtitle-import-preview" role="status" aria-live="polite">
          <p className="subtitle-import-summary">
            {t('subtitleImport.preview', { name: pending.fileName, count: pending.segments.length })}
          </p>
          {existingCount > 0 && <p className="subtitle-import-hint">{t('subtitleImport.appendHint')}</p>}
          <div className="subtitle-import-actions">
            <button
              type="button"
              className="primary-button compact"
              onClick={() => applyImport('replace')}
              disabled={disabled || reading}
            >
              {existingCount > 0 ? t('subtitleImport.replace') : t('subtitleImport.apply')}
            </button>
            {existingCount > 0 && (
              <button
                type="button"
                className="secondary-button compact"
                onClick={() => applyImport('append')}
                disabled={disabled || reading}
              >
                {t('subtitleImport.append')}
              </button>
            )}
            <button
              type="button"
              className="secondary-button compact"
              onClick={cancelImport}
              disabled={disabled}
            >
              {t('subtitleImport.cancel')}
            </button>
          </div>
        </div>
      )}
      {error && <div className="error-line" role="alert">{error}</div>}
    </section>
  );
}
