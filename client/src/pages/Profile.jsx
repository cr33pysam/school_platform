import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { api, apiSend } from '../api.js';

function Profile() {
  const [me, setMe] = useState(null);
  const [classTitle, setClassTitle] = useState(null);
  const [error, setError] = useState('');
  const navigate = useNavigate();

  useEffect(() => {
    api('/api/me')
      .then((u) => {
        setMe(u);
        if (u.role === 'student' && u.classId) {
          api('/api/classes/' + u.classId + '/activities')
            .then((d) => setClassTitle(d.class.title))
            .catch(() => {});
        }
      })
      .catch(() => setMe({ role: null }));
  }, []);

  async function logout() {
    setError('');
    try {
      await apiSend('/api/logout', 'POST');
      navigate('/');
    } catch (e) {
      setError(e.message);
    }
  }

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
        <h1 className="text-2xl font-bold mb-4">Профиль</h1>
        <p className="text-gray-500">Ты не вошёл в систему.</p>
      </div>
    );
  }

  return (
    <div className="app-header min-h-dvh bg-gray-50 p-6">
      <h1 className="text-2xl font-bold mb-4">Профиль</h1>
      {error && <p className="mb-3 text-red-600">{error}</p>}
      <div className="bg-white rounded-xl p-4 shadow-sm space-y-2 mb-4">
        <div>
          <div className="text-sm text-gray-500">Роль</div>
          <div className="text-lg font-semibold">{me.role === 'teacher' ? 'Учитель' : 'Ученик'}</div>
        </div>
        {me.role === 'student' && me.name && (
          <div>
            <div className="text-sm text-gray-500">Имя</div>
            <div className="text-lg font-semibold">{me.name}</div>
          </div>
        )}
        {me.role === 'student' && (
          <div>
            <div className="text-sm text-gray-500">Класс</div>
            <div className="text-lg font-semibold">{classTitle || '—'}</div>
          </div>
        )}
      </div>
      <button onClick={logout} className="min-h-[44px] w-full rounded-lg border border-red-400 text-red-600">
        Выйти
      </button>
    </div>
  );
}

export default Profile;
