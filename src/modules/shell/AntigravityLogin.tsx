import { useEffect, useRef, useState } from 'react';
import { AGY_LOGIN, googleLoginUrl } from './utils/agy';
import { getShellWebSocketUrl, parseShellMessage, sendSocketMessage } from './utils/socket';

export default function AntigravityLogin({ projectPath, done }: {
  projectPath: string; done: (ok: boolean) => void;
}) {
  const submitCode = useRef<(() => void) | null>(null);
  const codeField = useRef<HTMLInputElement>(null);
  const linkField = useRef<HTMLInputElement>(null);
  const [url, setUrl] = useState('');
  const [text, setText] = useState('Ожидаем ссылку от agy…');
  const [sent, setSent] = useState(false);
  const [closed, setClosed] = useState(false);
  const [copy, setCopy] = useState('Копировать ссылку');
  useEffect(() => {
    const address = getShellWebSocketUrl();
    if (!address) { setText('Войдите в CloudCLI.'); setClosed(true); return; }
    const ws = new WebSocket(address);

    let raw = '';
    let submitted = false;
    let timer: ReturnType<typeof setTimeout>;
    ws.onopen = () => sendSocketMessage(ws, {
      type: 'init', provider: 'plain-shell', isPlainShell: true, sessionId: null,
      hasSession: false, initialCommand: AGY_LOGIN, projectPath, cols: 4096, rows: 24,
    });
    function finish(ok: boolean, reason: string) {
      clearTimeout(timer);
      raw = '';
      setUrl('');
      setClosed(true);
      setText(reason);
      ws.onclose = null;
      ws.onmessage = null;
      ws.close();
      if (ok) done(true);
    }
    ws.onmessage = event => {
      const frame = parseShellMessage(String(event.data));
      if (frame?.type === 'agy_login_exit') {
        finish(frame.success === true, 'Вход не завершён. Проверьте установку agy и повторите попытку.');
      } else if (frame?.type === 'error') {
        finish(false, 'Не удалось запустить agy. Проверьте установку и PATH на сервере.');
      } else if (frame?.type === 'output' && typeof frame.data === 'string' && !submitted) {
        raw = (raw + frame.data).slice(-65536);
        clearTimeout(timer);
        timer = setTimeout(() => {
          const value = googleLoginUrl(raw);
          if (value) {
            setUrl(value);
            setText('Скопируйте адрес, откройте его вручную и вставьте код Google ниже.');
          } else {
            setText(raw.replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, '').slice(-3000));
          }
        }, 300);
      }
    };
    ws.onclose = () => finish(false, 'Соединение прервано. Начните вход заново.');
    submitCode.current = () => {
      const input = codeField.current;
      if (!input) return;
      const code = input.value.trim();
      if (!code || submitted || ws.readyState !== WebSocket.OPEN || /[\x00-\x20\x7f]/.test(code)) return;
      submitted = true;
      clearTimeout(timer);
      input.value = '';
      raw = '';
      setSent(true);
      setUrl('');
      setText('Проверяем вход…');
      sendSocketMessage(ws, { type: 'input', data: code + '\r' });
    };
    return () => {
      submitCode.current = null;
      clearTimeout(timer);
      ws.onopen = ws.onmessage = ws.onclose = null;
      ws.close();

    };
  }, [projectPath, done]);
  return (
    <div className="mx-auto flex w-full max-w-xl flex-col gap-4 p-6">
      <h2 className="font-semibold">Google Antigravity</h2>
      <p role="status" className="whitespace-pre-wrap break-all text-sm">{text}</p>
      {url && <>
        <input aria-label="Адрес входа Google" ref={linkField} readOnly value={url}
          onFocus={e => e.currentTarget.select()} className="rounded border bg-background p-2" />
        <button className="rounded border p-2" onClick={async () => {
          try { await navigator.clipboard.writeText(url); setCopy('Скопировано'); }
          catch { linkField.current?.select(); setCopy('Скопируйте выделенный адрес вручную'); }
        }}>{copy}</button>
      </>}
      <form hidden={closed || sent} onSubmit={e => {
        e.preventDefault();
        submitCode.current?.();
      }}>
        <input type="password" autoComplete="off" ref={codeField} placeholder="Код авторизации Google"
          aria-label="Код авторизации Google" className="w-full rounded border bg-background p-2" />
        <button className="mt-2 rounded bg-primary px-4 py-2 text-primary-foreground">Подтвердить</button>
      </form>
      <button onClick={() => done(false)}>{closed ? 'Назад' : 'Отмена'}</button>
    </div>
  );
}
