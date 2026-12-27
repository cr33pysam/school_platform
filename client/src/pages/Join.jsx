import { useEffect, useState } from 'react';
import { Link, useParams, useNavigate } from 'react-router-dom';
import { api } from '../api.js';

function Join() {
  const { code } = useParams();
  const navigate = useNavigate();
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [selected, setSelected] = useState(null);
  const [pin, setPin] = useState('');

  useEffect(() => {
    api('/api/join/' + code).then(setData).catch((e) => setError(e.message));
  }, [code]);

  async function submit(action) {
    if (!selected) return;
    setError('');
    try {
      const r = await api('/api/join/' + code + '/' + action, { memberId: selected.id, pin });
      navigate('/class/' + r.classId);
    } catch (e) {
      setError(e.message);
      setPin('');
    }
  }

  return (
    <div className="min-h-dvh bg-gray-50 p-6">
      <Link to="/" className="inline-block mb-3 text-blue-600">
        ← Назад
      </Link>
      <h1 className="text-2xl font-bold mb-4">{data ? data.title : 'Вход'}</h1>
      {data && data.locked && <p className="mb-3 text-red-600">Вход закрыт</p>}
      {error && <p className="mb-3 text-red-600">{error}</p>}
      {!data && !error && <p className="text-gray-500">Загрузка…</p>}

      {data && !selected && (
        <div className="grid grid-cols-2 gap-2">
          {data.members.map((m) => (
            <button
              key={m.id}
              onClick={() => {
                setSelected(m);
                setPin('');
                setError('');
              }}
              className="min-h-[44px] px-3 rounded-lg bg-white shadow-sm text-left"
            >
              <div className="font-semibold">{m.name}</div>
              {m.taken ? <div className="text-xs text-gray-500">занято</div> : null}
            </button>
          ))}
        </div>
      )}
      {data && data.members.length === 0 && <p className="text-gray-500">Пока нет участников.</p>}

      {selected && (
        <div className="bg-white rounded-xl p-4 shadow-sm">
          <div className="text-lg font-semibold mb-3">{selected.name}</div>
          <input
            inputMode="numeric"
            maxLength={4}
            placeholder="PIN"
            value={pin}
            onChange={(e) => setPin(e.target.value.replace(/\D/g, '').slice(0, 4))}
            className="min-h-[44px] w-full rounded-lg border border-gray-300 px-3 mb-3 text-center text-2xl tracking-widest"
          />
          <div className="flex gap-2">
            <button
              onClick={() => submit('claim')}
              disabled={pin.length !== 4}
              className="min-h-[44px] flex-1 bg-blue-600 text-white rounded-lg disabled:bg-gray-300"
            >
              Это я
            </button>
            <button
              onClick={() => submit('login')}
              disabled={pin.length !== 4}
              className="min-h-[44px] flex-1 rounded-lg border border-gray-300"
            >
              Войти
            </button>
          </div>
          <button onClick={() => setSelected(null)} className="min-h-[44px] w-full mt-2 text-gray-500">
            К списку
          </button>
        </div>
      )}
    </div>
  );
}

export default Join;
