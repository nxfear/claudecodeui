import { useLayoutEffect, useRef, useState } from 'react';
import type { DragEvent, ClipboardEvent, RefObject } from 'react';
import type { Terminal } from '@xterm/xterm';
import { Paperclip, X } from 'lucide-react';
import { api } from '@/shared/api';
import { attachmentPaths, uploadBatches } from '@/shared/uploadBatches';

export function useShellAttachments(
  enabled: boolean, terminal: RefObject<Terminal | null>, socket: RefObject<WebSocket | null>,
) {
  const picker = useRef<HTMLInputElement>(null);
  const pending = useRef<symbol | null>(null);
  const depth = useRef(0);
  const [dragging, setDragging] = useState(false);
  const [progress, setProgress] = useState('');
  const [receipt, setReceipt] = useState('');
  const [error, setError] = useState('');

  useLayoutEffect(() => {
    if (!receipt) return;
    const timeout = window.setTimeout(() => setReceipt(''), 4500);
    return () => window.clearTimeout(timeout);
  }, [receipt]);

  useLayoutEffect(() => {
    setReceipt('');
    setProgress('');
    setDragging(false);
    depth.current = 0;
    return () => { pending.current = null; };
  }, [enabled]);

  async function attach(files: File[]) {
    const term = terminal.current;
    const ws = socket.current;
    if (!enabled || !term || !ws || !files.length) return;
    if (pending.current) {
      setError('Дождитесь загрузки и добавьте новые файлы ещё раз.');
      return;
    }
    setReceipt('');
    const large = files.find(file => file.size > 10 * 1024 * 1024);
    if (large) {
      setError(large.name + ' больше 10 МБ. Загрузите через Files.');
      return;
    }
    const job = Symbol();
    pending.current = job;
    const current = () => pending.current === job && terminal.current === term &&
      socket.current === ws && ws.readyState === WebSocket.OPEN;
    const paths: string[] = [];
    setError('');
    try {
      await uploadBatches(files, 10, async batch => {
        if (!current()) throw new Error('Сессия изменилась');
        setProgress('Вложения · ' + paths.length + ' / ' + files.length);
        const form = new FormData();
        for (const file of batch) form.append('files', file);
        const response = await api.assets.uploadFiles(form);
        if (!response.ok) throw new Error('Ошибка загрузки HTTP ' + response.status);
        paths.push(...attachmentPaths((await response.json()).attachments, batch.length));
      });
      if (!current()) throw new Error('Сессия изменилась');
      term.paste(' ' + paths.join(' ') + ' ');
      term.focus();
      setReceipt('Вставлены пути к файлам · ' + paths.length);
      requestAnimationFrame(() => {
        if (terminal.current === term && socket.current === ws) term.refresh(0, term.rows - 1);
      });
    } catch (e) {
      if (pending.current === job) {
        setError((e instanceof Error ? e.message : 'Ошибка загрузки') +
          '. Загружено ' + paths.length + ' из ' + files.length + '. Пути не вставлены.');
      }
    } finally {
      if (pending.current === job) {
        pending.current = null;
        setProgress('');
      }
    }
  }

  const handlers = {
    onPasteCapture(event: ClipboardEvent<HTMLDivElement>) {
      if (!enabled) return;
      const data = event.clipboardData;
      const files = Array.from(data.files);
      if (!files.length) {
        for (const item of Array.from(data.items || [])) {
          const file = item.kind === 'file' && item.getAsFile();
          if (file) files.push(file);
        }
      }
      // Consume once in capture, before xterm can paste an empty string
      // or the HTML/text fallback supplied alongside a clipboard image.
      event.preventDefault();
      event.stopPropagation();
      if (files.length) {
        void attach(files);
        return;
      }
      const text = data.getData('text/plain');
      if (text && !Array.from(data.types || []).includes('Files')) {
        setError('');
        terminal.current?.paste(text);
        return;
      }
      setError('Браузер не передал файл или текст. Скопируйте снимок через ⌃⇧⌘4 или нажмите скрепку.');
    },
    onDragEnter(event: DragEvent<HTMLDivElement>) {
      if (!event.dataTransfer.types.includes('Files')) return;
      event.preventDefault();
      depth.current++;
      setDragging(enabled);
    },
    onDragOver(event: DragEvent<HTMLDivElement>) {
      if (!event.dataTransfer.types.includes('Files')) return;
      event.preventDefault();
      event.dataTransfer.dropEffect = enabled ? 'copy' : 'none';
    },
    onDragLeave() {
      depth.current = Math.max(0, depth.current - 1);
      if (!depth.current) setDragging(false);
    },
    onDrop(event: DragEvent<HTMLDivElement>) {
      depth.current = 0;
      setDragging(false);
      if (!event.dataTransfer.types.includes('Files')) return;
      event.preventDefault();
      event.stopPropagation();
      if (!enabled) return;
      if (Array.from(event.dataTransfer.items || []).some(item => item.webkitGetAsEntry?.()?.isDirectory)) {
        setError('Для загрузки папок используйте Files.');
        return;
      }
      void attach(Array.from(event.dataTransfer.files));
    },
  };

  const label = 'Прикрепить файлы · до 10 МБ каждый';
  const control = enabled && <>
    <input ref={picker} type="file" multiple hidden onChange={event => {
      const files = Array.from(event.currentTarget.files || []);
      event.currentTarget.value = '';
      void attach(files);
    }} />
    <button type="button" aria-label={label} title={label} disabled={!!progress}
      onClick={() => picker.current?.click()}
      className="inline-flex h-8 w-8 items-center justify-center rounded-md border border-input hover:bg-accent disabled:opacity-50">
      <Paperclip className="h-4 w-4" />
    </button>
  </>;
  const notice = enabled && <>
    {dragging && <div className="pointer-events-none absolute inset-2 z-20 grid place-items-center rounded-lg border-2 border-dashed border-primary bg-card/90">
      Отпустите файлы, чтобы прикрепить
    </div>}
    {(progress || error || receipt) && <div role="status" className="absolute right-3 top-2 z-30 flex max-w-[90%] items-center gap-2 rounded-md border bg-card px-3 py-2 text-sm shadow">
      {progress || error || receipt}
      {!progress && <button type="button" aria-label="Закрыть" onClick={() => { setError(''); setReceipt(''); }}><X size={16} /></button>}
    </div>}
  </>;
  return { handlers, control, notice };
}
