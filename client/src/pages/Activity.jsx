import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { api, useClassStream } from '../api.js';
import { MODULE_UI } from '../modules/index.js';

function Activity() {
  const { id } = useParams();
  const [me, setMe] = useState(null);
  const [data, setData] = useState(null);
  const [res, setRes] = useState(null);
  const [config, setConfig] = useState(null);
  const [members, setMembers] = useState(null);
  const [checked, setChecked] = useState(null);
  const [error, setError] = useState('');

  function load() {
    api('/api/activities/' + id)
      .then((d) => {
        setData(d);
        if (d.activity.status === 'draft') setConfig(JSON.parse(d.activity.config_json || '{}'));
        if (d.activity.status === 'published') loadResult();
      })
      .catch((e) => setError(e.message));
  }

  function loadResult() {
    api('/api/activities/' + id + '/result')
      .then(setRes)
      .catch((e) => setError(e.message));
  }

  useEffect(() => {
    api('/api/me')
      .then(setMe)
      .catch(() => setMe({ role: null }));
  }, []);

  useEffect(() => {
    if (me && me.role !== null) load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [me]);

  useEffect(() => {
    if (!data || me?.role !== 'teacher' || data.activity.status !== 'open' || checked) return undefined;
    api('/api/classes/' + data.activity.class_id + '/members')
      .then((rows) => {
        setMembers(rows);
        const manual = JSON.parse(data.activity.config_json || '{}').manualParticipants;
        setChecked(new Set((Array.isArray(manual) ? manual : []).map(Number)));
      })
      .catch((e) => setError(e.message));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data, me, checked]);

  const classId = data ? data.activity.class_id : null;
  useClassStream(classId, (type, payload) => {
    if (type === 'entries:count') {
      if (payload.activityId !== Number(id)) return;
      setData((d) => (d ? { ...d, entriesCount: payload.count } : d));
      return;
    }
    load();
  });

  async function openActivity() {
    setError('');
    try {
      await api('/api/activities/' + id + '/open');
      load();
    } catch (e) {
      setError(e.message);
    }
  }

  async function runActivity() {
    setError('');
    try {
      await api('/api/activities/' + id + '/run');
      load();
    } catch (e) {
      setError(e.message);
    }
  }

  function toggle(memberId) {
    setChecked((prev) => {
      const next = new Set(prev);
      if (next.has(memberId)) next.delete(memberId);
      else next.add(memberId);
      return next;
    });
  }

  async function saveAttendance() {
    if (!checked) return;
    setError('');
    try {
      await api('/api/activities/' + id + '/attendance', { memberIds: [...checked] });
      load();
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
        <p className="text-gray-500">Войди, чтобы открыть активность.</p>
      </div>
    );
  }

  if (!data) {
    return (
      <div className="min-h-dvh bg-gray-50 p-6">
        <p className="text-gray-500">Загрузка…</p>
      </div>
    );
  }

  const activity = data.activity;
  const ui = MODULE_UI[activity.module_type];
  if (!ui) {
    return (
      <div className="min-h-dvh bg-gray-50 p-6">
        <p className="text-gray-500">Модуль не найден</p>
      </div>
    );
  }

  const isTeacher = me.role === 'teacher';

  let view;
  if (activity.status === 'published') {
    view = res ? <ui.Result result={res.result} members={res.members} /> : <p className="text-gray-500">Загрузка…</p>;
  } else if (isTeacher) {
    view = (
      <div className="space-y-3">
        {activity.status === 'draft' && (
          <div className="bg-white rounded-xl p-4 shadow-sm">
            <ui.Setup config={config || {}} onChange={setConfig} />
          </div>
        )}
        {activity.status === 'draft' && (
          <button onClick={openActivity} className="min-h-[44px] w-full bg-blue-600 text-white rounded-lg">
            Открыть набор
          </button>
        )}
        {activity.status === 'open' && (
          <>
            <div className="bg-white rounded-xl p-4 shadow-sm text-lg">Участников: {data.entriesCount}</div>
            <div className="bg-white rounded-xl p-4 shadow-sm">
              <p className="text-lg font-semibold mb-2">Присутствуют</p>
              {checked === null ? (
                <p className="text-gray-500">Загрузка…</p>
              ) : (members || []).length ? (
                <>
                  <div className="space-y-1">
                    {(members || []).map((m) => (
                      <label key={m.id} className="flex items-center gap-3 min-h-11 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={checked.has(m.id)}
                          onChange={() => toggle(m.id)}
                          className="w-5 h-5 accent-blue-600"
                        />
                        <span className="text-lg">{m.display_name}</span>
                      </label>
                    ))}
                  </div>
                  <button onClick={saveAttendance} className="min-h-[44px] w-full mt-3 bg-blue-600 text-white rounded-lg">
                    Сохранить присутствие
                  </button>
                </>
              ) : (
                <p className="text-gray-500">В классе пока нет учеников</p>
              )}
            </div>
            <button onClick={runActivity} className="min-h-[44px] w-full bg-blue-600 text-white rounded-lg">
              Запустить
            </button>
          </>
        )}
        {activity.status === 'archived' && <p className="text-gray-500">В архиве</p>}
      </div>
    );
  } else {
    view = <ui.Student activity={activity} result={res} />;
  }

  return (
    <div className="min-h-dvh bg-gray-50 p-6">
      <Link to={'/class/' + activity.class_id} className="inline-block mb-3 text-blue-600">
        ← Класс
      </Link>
      <h1 className="text-2xl font-bold mb-4">{activity.title}</h1>
      {error && <p className="mb-3 text-red-600">{error}</p>}
      {view}
    </div>
  );
}

export default Activity;
