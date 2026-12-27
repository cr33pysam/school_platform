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
