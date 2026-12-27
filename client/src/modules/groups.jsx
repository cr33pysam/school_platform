function Setup({ config, onChange }) {
  const mode = config?.mode ?? 'count';
  const value = config?.value ?? 4;
  const balanceBy = config?.balanceBy ?? 'random';
  const set = (patch) => onChange({ ...config, ...patch });
  const radio = (val, label) => (
    <label className="flex items-center gap-2 min-h-11 cursor-pointer">
      <input
        type="radio"
        name="groups-mode"
        value={val}
        checked={mode === val}
        onChange={() => set({ mode: val })}
        className="w-5 h-5 accent-blue-600"
      />
      {label}
    </label>
  );
  return (
    <div className="space-y-5">
      <div>
        <p className="text-sm text-gray-500 mb-2">Что задаём</p>
        <div className="flex flex-col gap-1">
          {radio('count', 'Количество групп')}
          {radio('size', 'Размер группы')}
        </div>
      </div>
      <div>
        <label className="block text-sm text-gray-500 mb-1">
          {mode === 'count' ? 'Сколько групп' : 'Человек в группе'}
        </label>
        <input
          type="number"
          min="2"
          max="10"
          value={value}
          onChange={(e) => set({ value: Math.max(2, Math.min(10, Number(e.target.value) || 2)) })}
          className="w-full min-h-11 px-3 rounded-lg border border-gray-300 text-lg"
        />
      </div>
      <div>
        <label className="block text-sm text-gray-500 mb-1">Балансировка</label>
        <select
          value={balanceBy}
          onChange={(e) => set({ balanceBy: e.target.value })}
          className="w-full min-h-11 px-3 rounded-lg border border-gray-300 text-lg bg-white"
        >
          <option value="random">Случайно</option>
          <option value="level">По уровню</option>
        </select>
      </div>
    </div>
  );
}

function names(members) {
  return (id) => members.find((m) => m.id === id)?.name ?? id;
}

function Student({ activity, result }) {
  const members = result?.members || activity?.members || [];
  const myId = activity?.myMemberId;
  const groups = result?.result?.groups || result?.groups || [];
  const idx = groups.findIndex((g) => g.includes(myId));
  if (idx === -1) return <p className="text-gray-500">Ждём результат...</p>;
  const name = names(members);
  return (
    <div className="space-y-3">
      <div className="bg-white rounded-xl p-4 shadow-sm ring-2 ring-blue-500">
        <p className="font-semibold mb-2">Моя группа — Группа {idx + 1}</p>
        <ul className="space-y-1 text-gray-700">
          {groups[idx].map((id) => (
            <li key={id} className={id === myId ? 'font-bold' : ''}>{name(id)}</li>
          ))}
        </ul>
      </div>
      {groups.map((g, i) =>
        i === idx ? null : (
          <p key={i} className="text-sm text-gray-500">Группа {i + 1}: {g.map(name).join(', ')}</p>
        ),
      )}
    </div>
  );
}

function Result({ result, members }) {
  const groups = result?.groups || [];
  const name = names(members || []);
  if (groups.length === 0) return <p className="text-gray-500">Ждём результат...</p>;
  return (
    <div className="grid gap-3">
      {groups.map((g, i) => (
        <div key={i} className="bg-white rounded-xl p-4 shadow-sm">
          <p className="font-semibold mb-2">Группа {i + 1}</p>
          <ul className="space-y-1 text-gray-700">
            {g.map((id) => (
              <li key={id}>{name(id)}</li>
            ))}
          </ul>
        </div>
      ))}
    </div>
  );
}

export default { Setup, Student, Result };
