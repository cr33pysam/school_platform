import { useEffect } from 'react';

export function useClassStream(classId, onEvent) {
  useEffect(() => {
    if (!classId) return undefined;
    const es = new EventSource('/api/class/' + classId + '/stream');
    for (const type of ['activity:created', 'activity:updated', 'entries:count', 'result:published']) {
      es.addEventListener(type, (e) => onEvent(type, JSON.parse(e.data)));
    }
    return () => es.close();
  }, [classId]);
}

export async function api(path, body) {
  const res = await fetch(path, {
    method: body ? 'POST' : 'GET',
    headers: { 'Content-Type': 'application/json' },
    credentials: 'same-origin',
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || 'Ошибка');
  return data;
}

export function apiSend(path, method, body) {
  const res = fetch(path, {
    method,
    headers: { 'Content-Type': 'application/json' },
    credentials: 'same-origin',
    body: body ? JSON.stringify(body) : undefined,
  });
  return res.then(async (r) => {
    const data = await r.json();
    if (!r.ok) throw new Error(data.error || 'Ошибка');
    return data;
  });
}
