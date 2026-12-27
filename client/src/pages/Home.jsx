import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { api, apiSend } from '../api.js';

function Home() {
  const [me, setMe] = useState(null);
  const [classes, setClasses] = useState(null);
  const [title, setTitle] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const navigate = useNavigate();

  function loadClasses() {
    api('/api/classes')
      .then(setClasses)
      .catch((e) => setError(e.message));
  }

  useEffect(() => {
    api('/api/me')
      .then((u) => {
        setMe(u);
        if (u.role === 'teacher') loadClasses();
        if (u.role === 'student' && u.classId) navigate('/class/' + u.classId);
      })
      .catch(() => setMe(null));
  }, []);

  async function login() {
    setError('');
    try {
      const u = await api('/api/login', { password });
      setMe(u);
      setPassword('');
      loadClasses();
    } catch (e) {
      setError(e.message);
    }
  }

  async function createClass() {
    setError('');
    if (!title.trim()) return;
    try {
      await api('/api/classes', { title });
      setTitle('');
      loadClasses();
    } catch (e) {
      setError(e.message);
    }
  }

  async function removeClass(id) {
    if (!window.confirm('Удалить класс и всё в нём?')) return;
    setError('');
    try {
      await apiSend('/api/classes/' + id, 'DELETE');
      loadClasses();
    } catch (e) {
      setError(e.message);
    }
  }

  if (!me) {
    return (
      <div className="min-h-dvh bg-gray-50 p-6 flex flex-col justify-center">
        <h1 className="text-2xl font-bold mb-4">Вход для учителя</h1>
        <input
          type="password"
          placeholder="Пароль"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          className="min-h-[44px] rounded-lg border border-gray-300 px-3 mb-3"
          onKeyDown={(e) => e.key === 'Enter' && login()}
        />
        <button
          onClick={login}
          className="min-h-[44px] bg-blue-600 text-white text-lg rounded-lg"
        >
          Войти
        </button>
        {error && <p className="mt-3 text-red-600">{error}</p>}
      </div>
    );
  }

  if (me.role !== 'teacher') return null;

  return (
    <div className="min-h-dvh bg-gray-50 p-6">
      <h1 className="text-2xl font-bold mb-4">Классы</h1>
      {error && <p className="mb-3 text-red-600">{error}</p>}
      <div className="flex gap-2 mb-6">
        <input
          placeholder="Название класса"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          className="flex-1 min-h-[44px] rounded-lg border border-gray-300 px-3"
          onKeyDown={(e) => e.key === 'Enter' && createClass()}
        />
        <button
          onClick={createClass}
          className="min-h-[44px] px-4 bg-blue-600 text-white rounded-lg"
        >
          Создать
        </button>
      </div>
      <div className="space-y-3">
        {(classes || []).map((c) => (
          <div key={c.id} className="bg-white rounded-xl p-4 shadow-sm">
            <div className="text-lg font-semibold">{c.title}</div>
            <div className="text-gray-500 mb-3">Код: {c.join_code}</div>
            <div className="flex flex-wrap gap-2 text-sm">
              <Link
                to={'/join/' + c.join_code}
                className="px-3 py-2 min-h-[44px] rounded-lg bg-blue-600 text-white"
              >
                /join/{c.join_code}
              </Link>
              <Link to={'/roster/' + c.id} className="px-3 py-2 min-h-[44px] rounded-lg border border-gray-300">
                Ростер
              </Link>
              <button
                onClick={() => removeClass(c.id)}
                className="px-3 py-2 min-h-[44px] rounded-lg border border-red-400 text-red-600"
              >
                Удалить
              </button>
            </div>
          </div>
        ))}
        {classes && classes.length === 0 && (
          <p className="text-gray-500">Пока нет классов. Создай первый.</p>
        )}
      </div>
    </div>
  );
}

export default Home;
