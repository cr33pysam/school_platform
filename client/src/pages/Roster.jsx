import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { api, apiSend } from '../api.js';

const LEVELS = [
  { value: 1, label: 'сильный' },
  { value: 2, label: 'средний' },
  { value: 3, label: 'слабый' },
];

function Roster() {
  const { id } = useParams();
  const [members, setMembers] = useState(null);
  const [locked, setLocked] = useState(null);
  const [names, setNames] = useState('');
  const [error, setError] = useState('');

  function load() {
    api('/api/classes/' + id + '/members')
      .then(setMembers)
      .catch((e) => setError(e.message));
  }

  function loadClass() {
    api('/api/classes')
      .then((list) => {
        const c = list.find((x) => x.id === Number(id));
        if (c) setLocked(Boolean(c.locked));
      })
      .catch((e) => setError(e.message));
  }

  useEffect(() => {
    load();
    loadClass();
  }, []);

  async function toggleLock() {
    setError('');
    try {
      await apiSend('/api/classes/' + id, 'PATCH', { locked: locked ? 0 : 1 });
      loadClass();
    } catch (e) {
      setError(e.message);
    }
  }

  async function add() {
    setError('');
    if (!names.trim()) return;
    try {
      await api('/api/classes/' + id + '/members', { names });
      setNames('');
      load();
    } catch (e) {
      setError(e.message);
    }
  }

  async function setLevel(member, level) {
    setError('');
    try {
      await apiSend('/api/members/' + member.id, 'PATCH', { level: Number(level) });
      load();
    } catch (e) {
      setError(e.message);
    }
  }

  async function remove(member) {
    if (!window.confirm('Удалить «' + member.display_name + '»?')) return;
    setError('');
    try {
      await apiSend('/api/members/' + member.id, 'DELETE');
      load();
    } catch (e) {
      setError(e.message);
    }
  }

  return (
    <div className="min-h-dvh bg-gray-50 p-6">
      <Link to="/" className="inline-block mb-3 text-blue-600">
        ← Назад
      </Link>
      <h1 className="text-2xl font-bold mb-4">Ростер</h1>
      {error && <p className="mb-3 text-red-600">{error}</p>}
      <button
        onClick={toggleLock}
        className={
          'min-h-[44px] px-4 mb-6 rounded-lg ' +
          (locked ? 'bg-red-500 text-white' : 'bg-gray-200')
        }
      >
        {locked ? 'Вход закрыт' : 'Вход открыт'}
      </button>
      <textarea
        placeholder="По одному имени в строке"
        value={names}
        onChange={(e) => setNames(e.target.value)}
        rows={4}
        className="w-full rounded-lg border border-gray-300 p-3 mb-3"
      />
      <button onClick={add} className="min-h-[44px] px-4 bg-blue-600 text-white rounded-lg mb-6">
        Добавить
      </button>
      <div className="space-y-3">
        {(members || []).map((m) => (
          <div key={m.id} className="bg-white rounded-xl p-4 shadow-sm">
            <div className="flex items-center justify-between gap-2">
              <div>
                <div className="text-lg font-semibold">{m.display_name}</div>
                <div className="text-sm text-gray-500">{m.user_id ? 'занято' : 'свободно'}</div>
              </div>
              <div className="flex items-center gap-2">
                <select
                  value={m.level}
                  onChange={(e) => setLevel(m, e.target.value)}
                  className="min-h-[44px] rounded-lg border border-gray-300 px-2 text-sm"
                >
                  {LEVELS.map((l) => (
                    <option key={l.value} value={l.value}>
                      {l.label}
                    </option>
                  ))}
                </select>
                <button
                  onClick={() => remove(m)}
                  className="min-h-[44px] px-3 rounded-lg border border-red-400 text-red-600"
                >
                  Удалить
                </button>
              </div>
            </div>
          </div>
        ))}
        {members && members.length === 0 && <p className="text-gray-500">Пока нет участников.</p>}
      </div>
    </div>
  );
}

export default Roster;
