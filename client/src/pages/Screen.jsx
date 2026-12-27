import { useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import QRCode from 'qrcode';
import { MODULE_UI } from '../modules/index.js';

const STATUS = { draft: 'Черновик', open: 'Идёт набор', running: 'Выполняется', published: 'Готово' };

function Screen() {
  const { code } = useParams();
  const [data, setData] = useState(null);
  const [notFound, setNotFound] = useState(false);
  const [qr, setQr] = useState('');

  useEffect(() => {
    let alive = true;
    const load = () => {
      fetch('/api/screen/' + code, { credentials: 'same-origin' })
        .then((r) => (r.ok ? r.json() : Promise.reject(new Error('404'))))
        .then((d) => {
          if (!alive) return;
          setNotFound(false);
          setData(d);
        })
        .catch(() => {
          if (alive) setNotFound(true);
        });
    };
    load();
    const t = setInterval(load, 3000);
    return () => {
      alive = false;
      clearInterval(t);
    };
  }, [code]);

  useEffect(() => {
    QRCode.toDataURL(window.location.origin + '/join/' + code)
      .then(setQr)
      .catch(() => {});
  }, [code]);

  if (notFound) {
    return (
      <div className="min-h-dvh bg-gray-50 p-8">
        <p className="text-3xl text-gray-500">Класс не найден</p>
      </div>
    );
  }
  if (!data) {
    return (
      <div className="min-h-dvh bg-gray-50 p-8">
        <p className="text-3xl text-gray-500">Загрузка…</p>
      </div>
    );
  }

  const ui = data.activity ? MODULE_UI[data.activity.module_type] : null;
  const showResult = data.activity && ui && data.activity.status === 'published';

  return (
    <div className="min-h-dvh bg-gray-50 p-8">
      <div className="max-w-6xl mx-auto grid grid-cols-1 md:grid-cols-2 gap-8">
        <div className="bg-white rounded-xl p-8 shadow-sm">
          <p className="text-4xl font-bold">{data.title}</p>
          <p className="text-gray-500 text-xl mt-6 mb-2">Открыть на телефоне</p>
          <p className="text-6xl font-mono font-bold tracking-widest mb-6">{code}</p>
          {qr && <img src={qr} alt="QR-код" className="w-64 h-64 border border-gray-200 rounded-lg p-2" />}
          <p className="text-2xl text-gray-500 mt-4">{data.joinUrl}</p>
        </div>
        <div className="space-y-8">
          <div className="bg-white rounded-xl p-8 shadow-sm">
            <p className="text-6xl font-bold">
              {data.count} <span className="text-3xl text-gray-500">участников</span>
            </p>
            <ul className="mt-4 text-3xl space-y-1">
              {(data.participants || []).map((n, i) => (
                <li key={n + i}>{n}</li>
              ))}
            </ul>
            {data.activity && (
              <p className="mt-4 text-2xl text-gray-500">
                {data.activity.title} — {STATUS[data.activity.status] || data.activity.status}
              </p>
            )}
          </div>
          {showResult && (
            <div className="bg-white rounded-xl p-8 shadow-sm">
              <p className="text-3xl font-bold mb-4">{data.activity.title}</p>
              <ui.Result result={data.activity.result} members={data.activity.members || []} />
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

export default Screen;
