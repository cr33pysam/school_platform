import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api.js';

const STATUS_LABELS = { published: 'опубликована', archived: 'архив' };

function History() {
  const [me, setMe] = useState(null);
  const [items, setItems] = useState(null);
  const [error, setError] = useState('');

  async function loadForStudent(u) {
    if (!u.classId) return setItems([]);
    const d = await api('/api/classes/' + u.classId + '/activities');
    setItems(d.activities.filter((a) => a.status === 'published' || a.status === 'archived'));
  }

  async function loadForTeacher() {
    const classes = await api('/api/classes');
    const rows = [];
    for (const c of classes) {
      const d = await api('/api/classes/' + c.id + '/activities');
      rows.push(
        ...d.activities
          .filter((a) => a.status === 'published' || a.status === 'archived')
          .map((a) => ({ ...a, classTitle: c.title })),
      );
    }
    rows.sort((x, y) => y.id - x.id);
    setItems(rows);
  }

  useEffect(() => {
    api('/api/me')
      .then((u) => {
        setMe(u);
        (u.role === 'teacher' ? loadForTeacher() : loadForStudent(u)).catch((e) => setError(e.message));
      })
      .catch(() => setMe({ role: null }));
  }, []);

  if (!me) {
    return (
      <div className="app-header min-h-dvh bg-gray-50 p-6">
        <p className="text-gray-500">Загрузка…</p>
      </div>
    );
  }

  if (me.role === null) {
    return (
      <div className="app-header min-h-dvh bg-gray-50 p-6">
        <Link to="/" className="inline-block mb-3 text-blue-600">
          ← Назад
        </Link>
        <h1 className="text-2xl font-bold mb-4">История</h1>
        <p className="text-gray-500">Войди, чтобы увидеть историю.</p>
      </div>
    );
  }

  return (
    <div className="app-header min-h-dvh bg-gray-50 p-6">
      <h1 className="text-2xl font-bold mb-4">История</h1>
      {error && <p className="mb-3 text-red-600">{error}</p>}
      {items === null ? (
        <div className="space-y-3">
          <div className="skeleton h-20" />
          <div className="skeleton h-20" />
        </div>
      ) : (
        <div className="space-y-3">
          {items.map((a) => (
            <Link key={a.id} to={'/activity/' + a.id} className="block bg-white rounded-xl p-4 shadow-sm">
              <div className="text-lg font-semibold">{a.title}</div>
              {me.role === 'teacher' && a.classTitle && (
                <div className="text-sm text-gray-500">{a.classTitle}</div>
              )}
              <div className="text-sm text-gray-500">
                {STATUS_LABELS[a.status] || a.status} · {new Date(a.published_at || a.created_at).toLocaleDateString('ru-RU')}
              </div>
            </Link>
          ))}
          {items.length === 0 && <p className="text-gray-500">Пока нет результатов.</p>}
        </div>
      )}
    </div>
  );
}

export default History;
