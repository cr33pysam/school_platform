import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { api, useClassStream } from '../api.js';

const MODULE_TYPES = [
  { value: 'picker', label: 'Случайный ученик' },
  { value: 'groups', label: 'Группы' },
  { value: 'timer', label: 'Таймер' },
  { value: 'poll', label: 'Опрос' },
];

const STATUS_LABELS = {
  draft: 'черновик',
  open: 'идёт набор',
  running: 'идёт',
  published: 'опубликована',
  archived: 'архив',
};

function ClassHome() {
  const { id } = useParams();
  const [me, setMe] = useState(null);
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [joined, setJoined] = useState({});
  const [newTitle, setNewTitle] = useState('');
  const [newType, setNewType] = useState('picker');

  const isTeacher = me && me.role === 'teacher';

  function load() {
    api('/api/classes/' + id + '/activities')
      .then(setData)
      .catch((e) => setError(e.message));
  }

  useEffect(() => {
    api('/api/me')
      .then(setMe)
      .catch(() => setMe({ role: null }));
  }, []);

  useEffect(() => {
    if (me && me.role !== null) load();
  }, [me]);

  useClassStream(me && me.role !== null ? id : null, (type, payload) => {
    if (type === 'entries:count') {
      setData((d) =>
        d
          ? {
              ...d,
              activities: d.activities.map((a) =>
                a.id === payload.activityId ? { ...a, entriesCount: payload.count } : a,
              ),
            }
          : d,
      );
      return;
    }
    load();
  });

  async function joinActivity(activityId) {
    if (joined[activityId]) return;
    setError('');
    setJoined((j) => ({ ...j, [activityId]: true }));
    try {
      await api('/api/activities/' + activityId + '/join');
    } catch (e) {
      setJoined((j) => ({ ...j, [activityId]: false }));
      setError(e.message);
    }
  }

  async function openActivity(activityId) {
    setError('');
    try {
      await api('/api/activities/' + activityId + '/open');
    } catch (e) {
      setError(e.message);
    }
  }

  async function createActivity() {
    setError('');
    if (!newTitle.trim()) return;
    try {
      await api('/api/classes/' + id + '/activities', {
        module_type: newType,
        title: newTitle,
        config: {},
      });
      setNewTitle('');
    } catch (e) {
      setError(e.message);
    }
  }

  if (!me) {
    return (
      <div className="min-h-dvh bg-gray-50 p-6">
        <p className="text-gray-500">Загрузка…</p>
      </div>
    );
  }

  if (me.role === null) {
    return (
      <div className="min-h-dvh bg-gray-50 p-6">
        <Link to="/" className="inline-block mb-3 text-blue-600">
          ← Назад
        </Link>
        <h1 className="text-2xl font-bold mb-4">Нужен вход</h1>
        <p className="text-gray-500">Войди, чтобы открыть класс.</p>
      </div>
    );
  }

  const visible = data ? (isTeacher ? data.activities : data.activities.filter((a) => a.status === 'open')) : null;

  return (
    <div className="min-h-dvh bg-gray-50 p-6">
      <h1 className="text-2xl font-bold mb-1">{data ? data.class.title : 'Класс'}</h1>
      {isTeacher && data && (
        <Link to={'/screen/' + data.class.join_code} target="_blank" className="inline-block mb-3 text-blue-600">
          Экран /screen/{data.class.join_code}
        </Link>
      )}
      {error && <p className="mb-3 text-red-600">{error}</p>}

      {isTeacher && (
        <div className="bg-white rounded-xl p-4 shadow-sm mb-4">
          <div className="text-lg font-semibold mb-3">Новая активность</div>
          <input
            placeholder="Название"
            value={newTitle}
            onChange={(e) => setNewTitle(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && createActivity()}
            className="min-h-[44px] w-full rounded-lg border border-gray-300 px-3 mb-3"
          />
          <select
            value={newType}
            onChange={(e) => setNewType(e.target.value)}
            className="min-h-[44px] w-full rounded-lg border border-gray-300 px-3 mb-3"
          >
            {MODULE_TYPES.map((m) => (
              <option key={m.value} value={m.value}>
                {m.label}
              </option>
            ))}
          </select>
          <button onClick={createActivity} className="min-h-[44px] w-full bg-blue-600 text-white rounded-lg">
            Создать
          </button>
        </div>
      )}

      <div className="space-y-3">
        {(visible || []).map((a) => (
          <div key={a.id} className="bg-white rounded-xl p-4 shadow-sm">
            <div className="flex items-center justify-between gap-2">
              <div>
                <div className="text-lg font-semibold">{a.title}</div>
                <div className="text-sm text-gray-500">
                  {STATUS_LABELS[a.status] || a.status} · участников: {a.entriesCount ?? 0}
                </div>
              </div>
              {isTeacher ? (
                a.status === 'draft' && (
                  <button
                    onClick={() => openActivity(a.id)}
                    className="min-h-[44px] px-3 rounded-lg bg-blue-600 text-white"
                  >
                    Открыть набор
                  </button>
                )
              ) : (
                <button
                  onClick={() => joinActivity(a.id)}
                  disabled={!!joined[a.id]}
                  className={
                    'min-h-[44px] px-3 rounded-lg ' +
                    (joined[a.id] ? 'bg-gray-200 text-gray-500' : 'bg-blue-600 text-white')
                  }
                >
                  {joined[a.id] ? 'Ты участвуешь' : 'Участвую'}
                </button>
              )}
            </div>
          </div>
        ))}
        {visible && visible.length === 0 && (
          <p className="text-gray-500">{isTeacher ? 'Пока нет активностей.' : 'Сейчас нет открытых активностей.'}</p>
        )}
      </div>
    </div>
  );
}

export default ClassHome;
